const {
  SESSION_DURATION_SECONDS,
  createSession,
  getJsonBody,
  isAuthConfigured,
  isSessionConfigured,
  readSession,
  requireSameOrigin,
  safeEqual,
  setPrivateHeaders,
  setSessionCookie
} = require("../lib/secretariat-security");

module.exports = function authHandler(request, response) {
  setPrivateHeaders(response);
  response.setHeader("Content-Type", "application/json; charset=utf-8");

  if (request.method === "GET") {
    if (!isAuthConfigured()) {
      return send(response, 503, { error: "Secretariat authentication is not configured." });
    }
    const session = readSession(request);
    if (!session) return send(response, 401, { error: "Authentication required." });
    return send(response, 200, { username: session.username });
  }

  if (request.method !== "POST") {
    response.setHeader("Allow", "GET, POST");
    return send(response, 405, { error: "Method not allowed." });
  }
  if (!requireSameOrigin(request)) {
    return send(response, 403, { error: "Request origin could not be verified." });
  }

  const body = getJsonBody(request);
  if (!body || typeof body.action !== "string") {
    return send(response, 400, { error: "A valid JSON action is required." });
  }

  if (body.action === "bypass-login") {
    return handleBypassLogin(request, response, body);
  }
  if (!isAuthConfigured()) {
    return send(response, 503, { error: "Secretariat authentication is not configured." });
  }
  if (body.action === "logout") {
    setSessionCookie(response, "", 0);
    return send(response, 200, { ok: true });
  }
  if (body.action !== "login") {
    return send(response, 400, { error: "Unsupported authentication action." });
  }
  if (typeof body.username !== "string" || typeof body.password !== "string" ||
      body.username.length > 200 || body.password.length > 500) {
    return send(response, 400, { error: "Enter a valid username and password." });
  }

  const validUsername = safeEqual(body.username, process.env.SECRETARIAT_USERNAME);
  const validPassword = safeEqual(body.password, process.env.SECRETARIAT_PASSWORD);
  if (!validUsername || !validPassword) {
    return send(response, 401, { error: "The username or password was not accepted." });
  }

  setSessionCookie(response, createSession(body.username), SESSION_DURATION_SECONDS);
  return send(response, 200, { username: body.username });
};

async function handleBypassLogin(request, response, body) {
  const deny = () => send(response, 401, {
    error: "Access code was not accepted."
  });
  if (typeof body.code !== "string" || body.code.length > 500) return deny();

  const ipAddress = request.ip ||
    (request.headers["x-real-ip"] && String(request.headers["x-real-ip"]).trim());
  if (!ipAddress) return deny();

  try {
    const { callRegistrationBackend } = require("../lib/registration-backend");
    const crypto = require("node:crypto");
    const rateLimitKey = crypto.createHash("sha256")
      .update(String(ipAddress))
      .digest("hex");
    const result = await callRegistrationBackend("bypass-rate-limit", { rateLimitKey });
    if (result?.allowed !== true) return deny();
  } catch {
    return deny();
  }

  if (!isSessionConfigured()) return deny();
  const expectedCode = process.env.SECRETARIAT_BYPASS_CODE;
  if (typeof expectedCode !== "string" || expectedCode.length < 16 ||
      !safeEqual(body.code, expectedCode)) return deny();

  const username = process.env.SECRETARIAT_USERNAME;
  setSessionCookie(response, createSession(username), SESSION_DURATION_SECONDS);
  return send(response, 200, { username });
}

function send(response, status, body) {
  response.statusCode = status;
  return response.end(JSON.stringify(body));
}
