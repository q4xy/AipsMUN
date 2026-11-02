const { callRegistrationBackend } = require("../lib/registration-backend");
const {
  getJsonBody,
  isAuthConfigured,
  readSession,
  requireSameOrigin,
  setPrivateHeaders
} = require("../lib/secretariat-security");

module.exports = async function systemHealth(request, response) {
  setPrivateHeaders(response);
  response.setHeader("Content-Type", "application/json; charset=utf-8");
  if (request.method !== "GET" && request.method !== "POST") {
    response.setHeader("Allow", "GET, POST");
    response.statusCode = 405;
    return response.end(JSON.stringify({ error: "Method not allowed." }));
  }
  const session = isAuthConfigured() && readSession(request);
  if (!session) {
    response.statusCode = 401;
    return response.end(JSON.stringify({ error: "Authentication required." }));
  }

  if (request.method === "GET") {
    try {
      const health = await callRegistrationBackend("systemHealth");
      response.statusCode = 200;
      return response.end(JSON.stringify(health));
    } catch (error) {
      response.statusCode = error.statusCode || 502;
      return response.end(JSON.stringify({ error: error.message }));
    }
  }

  if (!requireSameOrigin(request)) {
    response.statusCode = 403;
    return response.end(JSON.stringify({ error: "Request origin could not be verified." }));
  }
  const body = getJsonBody(request);
  if (!body || body.action !== "syncNow" || body.confirmed !== true) {
    response.statusCode = 400;
    return response.end(JSON.stringify({
      error: "Confirm the synchronization recovery action before continuing."
    }));
  }

  try {
    const result = await callRegistrationBackend("syncNow", { actor: session.username });
    response.statusCode = 200;
    return response.end(JSON.stringify(result));
  } catch (error) {
    response.statusCode = error.statusCode || 502;
    return response.end(JSON.stringify({ error: error.message }));
  }
};
