const {
  SESSION_DURATION_SECONDS,
  SESSION_USERNAME,
  createSession,
  getAllowedPasswords,
  getJsonBody,
  isAuthConfigured,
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

  if (body.action === "logout") {
    setSessionCookie(response, "", 0);
    return send(response, 200, { ok: true });
  }
  if (body.action !== "login") {
    return send(response, 400, { error: "Unsupported authentication action." });
  }
  if (!isAuthConfigured()) {
    return send(response, 503, { error: "Sign-in is currently unavailable." });
  }
  if (typeof body.username !== "string" || !body.username.trim() ||
      typeof body.password !== "string" ||
      body.username.length > 200 || body.password.length > 500) {
    return send(response, 400, { error: "Enter a valid username and password." });
  }

  const validPassword = getAllowedPasswords()
    .some(password => safeEqual(body.password, password));
  if (!validPassword) {
    return send(response, 401, { error: "The username or password was not accepted." });
  }

  setSessionCookie(response, createSession(), SESSION_DURATION_SECONDS);
  return send(response, 200, { username: SESSION_USERNAME });
};

function send(response, status, body) {
  response.statusCode = status;
  return response.end(JSON.stringify(body));
}
