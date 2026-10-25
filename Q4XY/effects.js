(() => {
  const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  const finePointer = window.matchMedia("(hover: hover) and (pointer: fine)").matches;
  const saveData = Boolean(navigator.connection && navigator.connection.saveData);
  const canvas = document.getElementById("fluidCanvas");
  const context = canvas && canvas.getContext("2d", { alpha: true });
  const pointer = { x: -1000, y: -1000 };
  const cursor = finePointer
    ? { dot: createCursorPart("cursor-dot"), visible: false }
    : null;
  let width = 0;
  let height = 0;
  let pixelRatio = 1;
  let scrollPosition = window.scrollY;
  let animationFrame = 0;
  let lastFrameTime = 0;
  let elapsed = 0;

  function createCursorPart(className) {
    const element = document.createElement("span");
    element.className = className;
    element.setAttribute("aria-hidden", "true");
    document.body.appendChild(element);
    return element;
  }

  function resizeCanvas() {
    if (!canvas || !context) return;
    width = window.innerWidth;
    height = window.innerHeight;
    pixelRatio = Math.min(window.devicePixelRatio || 1, saveData ? 1 : 1.35);
    canvas.width = Math.round(width * pixelRatio);
    canvas.height = Math.round(height * pixelRatio);
    canvas.style.width = `${width}px`;
    canvas.style.height = `${height}px`;
    context.setTransform(pixelRatio, 0, 0, pixelRatio, 0, 0);
    drawFluid(0);
  }

  function drawFluid(time) {
    if (!context) return;
    context.clearRect(0, 0, width, height);

    const motion = reducedMotion ? 0 : time * 0.00016;
    const drift = reducedMotion ? 0 : Math.max(-22, Math.min(22, (scrollPosition / Math.max(height, 1)) * 3));
    const ambientX = width * (0.52 + Math.sin(motion * 0.75) * 0.12);
    const ambientY = height * (0.38 + Math.cos(motion * 0.6) * 0.09);
    const glow = context.createRadialGradient(ambientX, ambientY, 4, ambientX, ambientY, Math.max(width, height) * 0.62);
    glow.addColorStop(0, "rgba(142, 103, 36, 0.065)");
    glow.addColorStop(0.42, "rgba(72, 52, 24, 0.035)");
    glow.addColorStop(1, "rgba(3, 6, 17, 0)");
    context.fillStyle = glow;
    context.fillRect(0, 0, width, height);

    const pointerX = pointer.x < 0 ? width * 0.72 : pointer.x;
    const pointerY = pointer.y < 0 ? height * 0.35 : pointer.y;
    const pointerGlow = context.createRadialGradient(pointerX, pointerY, 0, pointerX, pointerY, Math.min(width, height) * 0.42);
    pointerGlow.addColorStop(0, "rgba(218, 176, 83, 0.075)");
    pointerGlow.addColorStop(0.35, "rgba(161, 119, 49, 0.032)");
    pointerGlow.addColorStop(1, "rgba(3, 6, 17, 0)");
    context.fillStyle = pointerGlow;
    context.fillRect(0, 0, width, height);

    context.save();
    context.lineWidth = 1;
    for (let line = 0; line < 5; line += 1) {
      const y = height * (0.26 + line * 0.16) + Math.sin(motion + line * 0.8) * 18 + drift;
      const influence = Math.max(0, 1 - Math.abs(y - pointerY) / Math.max(height * 0.72, 1));
      context.strokeStyle = `rgba(208, 167, 76, ${0.028 + influence * 0.035})`;
      context.beginPath();
      context.moveTo(-20, y);
      context.bezierCurveTo(
        width * 0.26,
        y + Math.sin(motion + line) * 48 + (pointerY - y) * influence * 0.055,
        width * 0.72,
        y - Math.cos(motion * 0.8 + line) * 42 + (pointerX - width * 0.5) * influence * 0.035,
        width + 20,
        y + Math.sin(motion * 0.65 + line * 0.9) * 30
      );
      context.stroke();
    }
    context.restore();

  }

  function setCursorVisible(visible) {
    if (!cursor || cursor.visible === visible) return;
    cursor.visible = visible;
    cursor.dot.classList.toggle("is-visible", visible);
  }

  function animate(timestamp) {
    animationFrame = 0;
    if (document.hidden) return;
    if (timestamp - lastFrameTime >= (saveData ? 66 : 40)) {
      elapsed += timestamp - lastFrameTime;
      drawFluid(elapsed);
      lastFrameTime = timestamp;
    }
    animationFrame = window.requestAnimationFrame(animate);
  }

  function startAnimation() {
    if (context && !animationFrame && !document.hidden && !reducedMotion) {
      animationFrame = window.requestAnimationFrame(animate);
    }
  }

  function stopAnimation() {
    if (!animationFrame) return;
    window.cancelAnimationFrame(animationFrame);
    animationFrame = 0;
  }

  window.addEventListener("resize", resizeCanvas, { passive: true });
  if ("ResizeObserver" in window) {
    const viewportObserver = new ResizeObserver(resizeCanvas);
    viewportObserver.observe(document.documentElement);
  }
  window.addEventListener("scroll", () => { scrollPosition = window.scrollY; }, { passive: true });
  window.addEventListener("pointermove", event => {
    if (event.pointerType === "touch") return;
    pointer.x = event.clientX;
    if (finePointer) {
      if (cursor) {
        const position = `translate3d(${event.clientX}px, ${event.clientY}px, 0) translate(-50%, -50%)`;
        cursor.dot.style.transform = position;
        setCursorVisible(true);
      }
    }
  }, { passive: true });

  window.addEventListener("pointerout", event => {
    if (event.relatedTarget || event.pointerType === "touch") return;
    setCursorVisible(false);
  });
  document.addEventListener("visibilitychange", () => {
    if (document.hidden) stopAnimation();
    else startAnimation();
  });

  document.querySelectorAll(".portal-box").forEach(card => {
    card.addEventListener("pointermove", event => {
      const bounds = card.getBoundingClientRect();
      card.style.setProperty("--light-x", `${event.clientX - bounds.left}px`);
      card.style.setProperty("--light-y", `${event.clientY - bounds.top}px`);
    }, { passive: true });
  });

  if ("IntersectionObserver" in window && !reducedMotion) {
    const observer = new IntersectionObserver(entries => {
      entries.forEach(entry => {
        if (!entry.isIntersecting) return;
        entry.target.classList.add("is-visible");
        observer.unobserve(entry.target);
      });
    }, { threshold: 0.12 });
    document.querySelectorAll(".reveal-on-scroll").forEach(element => {
      element.classList.add("reveal-section");
      observer.observe(element);
    });
  } else {
    document.querySelectorAll(".reveal-on-scroll").forEach(element => element.classList.add("is-visible"));
  }

  resizeCanvas();
  drawFluid(0);
  startAnimation();
})();
