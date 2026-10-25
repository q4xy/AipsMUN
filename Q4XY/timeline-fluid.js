(() => {
  const canvas = document.getElementById("timelineFluidCanvas");
  if (!(canvas instanceof HTMLCanvasElement) || canvas.dataset.initialized === "true") return;
  canvas.dataset.initialized = "true";

  const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)");
  const saveData = Boolean(navigator.connection && navigator.connection.saveData);
  if (reducedMotion.matches || saveData) return;

  const gl = canvas.getContext("webgl", {
    alpha: true,
    antialias: false,
    depth: false,
    powerPreference: "low-power",
    stencil: false
  });
  if (!gl) return;

  const vertexSource = `
    attribute vec2 position;
    varying vec2 uv;
    void main() {
      uv = position * 0.5 + 0.5;
      gl_Position = vec4(position, 0.0, 1.0);
    }
  `;

  const fragmentSource = `
    precision mediump float;
    varying vec2 uv;
    uniform vec2 resolution;
    uniform vec2 pointer;
    uniform float time;
    uniform float energy;

    float hash(vec2 p) {
      return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453);
    }

    float noise(vec2 p) {
      vec2 i = floor(p);
      vec2 f = fract(p);
      f *= f * (3.0 - 2.0 * f);
      return mix(
        mix(hash(i), hash(i + vec2(1.0, 0.0)), f.x),
        mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), f.x),
        f.y
      );
    }

    void main() {
      vec2 centered = uv - 0.5;
      float aspect = resolution.x / max(resolution.y, 1.0);
      centered.x *= aspect;
      vec2 pointerDelta = uv - pointer;
      pointerDelta.x *= aspect;

      float t = time * 0.08;
      float broad = noise(centered * 2.3 + vec2(t, -t * 0.7));
      float detail = noise(centered * 4.4 + vec2(-t * 0.65, t * 0.8));
      float flow = sin(centered.x * 3.0 + broad * 4.2 + t)
                 * cos(centered.y * 3.7 - detail * 3.2 - t * 0.7);
      vec2 warped = centered + vec2(flow, detail - 0.5) * 0.08;

      float ambientA = exp(-length((warped - vec2(-0.27, 0.19)) * vec2(0.9, 1.15)) * 3.2);
      float ambientB = exp(-length((warped - vec2(0.32, -0.2)) * vec2(0.92, 1.0)) * 3.5);
      float pointerField = exp(-length(pointerDelta) * 7.0) * energy;
      float wave = 0.5 + 0.5 * sin(length(pointerDelta) * 37.0 - time * 3.2);
      float ripple = wave * pointerField;
      float density = clamp(
        ambientA * 0.25 + ambientB * 0.2 + pointerField * 0.48
          + ripple * 0.17 + max(broad - 0.5, 0.0) * 0.13,
        0.0,
        0.42
      );

      vec3 bronze = vec3(0.48, 0.31, 0.09);
      vec3 gold = vec3(0.78, 0.59, 0.25);
      vec3 champagne = vec3(0.94, 0.82, 0.55);
      float highlight = clamp(ambientB + pointerField * 0.75 + detail * 0.12, 0.0, 1.0);
      vec3 color = mix(bronze, gold, highlight);
      color = mix(color, champagne, smoothstep(0.4, 0.92, density) * 0.26);

      gl_FragColor = vec4(color * density, density);
    }
  `;

  function compileShader(type, source) {
    const shader = gl.createShader(type);
    if (!shader) throw new Error("Unable to create the timeline fluid shader.");
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
      const message = gl.getShaderInfoLog(shader) || "Timeline fluid shader compilation failed.";
      gl.deleteShader(shader);
      throw new Error(message);
    }
    return shader;
  }

  let vertexShader;
  let fragmentShader;
  let program;
  try {
    vertexShader = compileShader(gl.VERTEX_SHADER, vertexSource);
    fragmentShader = compileShader(gl.FRAGMENT_SHADER, fragmentSource);
    program = gl.createProgram();
    if (!program) throw new Error("Unable to create the timeline fluid program.");
    gl.attachShader(program, vertexShader);
    gl.attachShader(program, fragmentShader);
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
      throw new Error(gl.getProgramInfoLog(program) || "Timeline fluid program linking failed.");
    }
  } catch (error) {
    console.error("Timeline fluid background could not be initialized:", error);
    if (program) gl.deleteProgram(program);
    if (vertexShader) gl.deleteShader(vertexShader);
    if (fragmentShader) gl.deleteShader(fragmentShader);
    return;
  }

  const buffer = gl.createBuffer();
  if (!buffer) {
    console.error("Timeline fluid background could not allocate its vertex buffer.");
    gl.deleteProgram(program);
    gl.deleteShader(vertexShader);
    gl.deleteShader(fragmentShader);
    return;
  }

  gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
  gl.useProgram(program);

  const positionLocation = gl.getAttribLocation(program, "position");
  gl.enableVertexAttribArray(positionLocation);
  gl.vertexAttribPointer(positionLocation, 2, gl.FLOAT, false, 0, 0);
  const resolutionLocation = gl.getUniformLocation(program, "resolution");
  const pointerLocation = gl.getUniformLocation(program, "pointer");
  const timeLocation = gl.getUniformLocation(program, "time");
  const energyLocation = gl.getUniformLocation(program, "energy");

  const pointer = { x: 0.5, y: 0.5, velocity: 0 };
  let width = 0;
  let height = 0;
  let lastPointerX = 0;
  let lastPointerY = 0;
  let lastPointerTime = 0;
  let lastFrameTime = 0;
  let startTime = 0;
  let animationFrame = 0;
  let destroyed = false;
  let resizeObserver = null;

  function resize() {
    if (destroyed) return;
    width = window.innerWidth;
    height = window.innerHeight;
    const mobile = window.matchMedia("(max-width: 700px)").matches;
    const pixelRatio = Math.min(window.devicePixelRatio || 1, mobile ? 0.62 : 0.9);
    canvas.width = Math.max(1, Math.round(width * pixelRatio));
    canvas.height = Math.max(1, Math.round(height * pixelRatio));
    canvas.style.width = `${width}px`;
    canvas.style.height = `${height}px`;
    gl.viewport(0, 0, canvas.width, canvas.height);
    gl.uniform2f(resolutionLocation, canvas.width, canvas.height);
  }

  function trackPointer(event) {
    if (event.pointerType === "touch") return;
    const now = performance.now();
    const deltaX = event.clientX - lastPointerX;
    const deltaY = event.clientY - lastPointerY;
    const elapsed = Math.max(now - lastPointerTime, 1);
    const speed = Math.sqrt(deltaX * deltaX + deltaY * deltaY) / elapsed;
    pointer.x = event.clientX / Math.max(width, 1);
    pointer.y = 1 - event.clientY / Math.max(height, 1);
    pointer.velocity = Math.min(speed / 1.1, 1);
    lastPointerX = event.clientX;
    lastPointerY = event.clientY;
    lastPointerTime = now;
  }

  function render(timestamp) {
    animationFrame = 0;
    if (destroyed || document.hidden || gl.isContextLost()) return;
    const frameInterval = saveData ? 66 : 33;
    if (timestamp - lastFrameTime >= frameInterval) {
      if (!startTime) startTime = timestamp;
      pointer.velocity *= 0.94;
      gl.clear(gl.COLOR_BUFFER_BIT);
      gl.uniform2f(pointerLocation, pointer.x, pointer.y);
      gl.uniform1f(timeLocation, (timestamp - startTime) / 1000);
      gl.uniform1f(energyLocation, pointer.velocity);
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
      lastFrameTime = timestamp;
    }
    animationFrame = window.requestAnimationFrame(render);
  }

  function start() {
    if (!destroyed && !document.hidden && !animationFrame && !gl.isContextLost()) {
      animationFrame = window.requestAnimationFrame(render);
    }
  }

  function stop() {
    if (!animationFrame) return;
    window.cancelAnimationFrame(animationFrame);
    animationFrame = 0;
  }

  function handleVisibility() {
    if (document.hidden) stop();
    else start();
  }

  function handleContextLost(event) {
    event.preventDefault();
    stop();
    canvas.style.display = "none";
  }

  function handleMotionPreference(event) {
    if (event.matches) {
      stop();
      canvas.style.display = "none";
    } else {
      canvas.style.removeProperty("display");
      start();
    }
  }

  function cleanup() {
    if (destroyed) return;
    destroyed = true;
    stop();
    if (resizeObserver) resizeObserver.disconnect();
    window.removeEventListener("resize", resize);
    window.removeEventListener("pointermove", trackPointer);
    document.removeEventListener("visibilitychange", handleVisibility);
    canvas.removeEventListener("webglcontextlost", handleContextLost);
    if (typeof reducedMotion.removeEventListener === "function") {
      reducedMotion.removeEventListener("change", handleMotionPreference);
    }
    if (!gl.isContextLost()) {
      gl.deleteBuffer(buffer);
      gl.deleteProgram(program);
      gl.deleteShader(vertexShader);
      gl.deleteShader(fragmentShader);
    }
  }

  window.addEventListener("resize", resize, { passive: true });
  if ("ResizeObserver" in window) {
    resizeObserver = new ResizeObserver(resize);
    resizeObserver.observe(document.documentElement);
  }
  window.addEventListener("pointermove", trackPointer, { passive: true });
  document.addEventListener("visibilitychange", handleVisibility);
  canvas.addEventListener("webglcontextlost", handleContextLost, false);
  window.addEventListener("pagehide", cleanup, { once: true });
  if (typeof reducedMotion.addEventListener === "function") {
    reducedMotion.addEventListener("change", handleMotionPreference);
  }

  resize();
  gl.clearColor(0, 0, 0, 0);
  gl.enable(gl.BLEND);
  gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
  start();
})();
