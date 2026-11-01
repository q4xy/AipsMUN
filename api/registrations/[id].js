const { callRegistrationBackend } = require("../../lib/registration-backend");
const {
  getJsonBody,
  isAuthConfigured,
  readSession,
  requireSameOrigin,
  setPrivateHeaders
} = require("../../lib/secretariat-security");

module.exports = async function registrationDecision(request, response) {
  setPrivateHeaders(response);
  response.setHeader("Content-Type", "application/json; charset=utf-8");
  if (request.method !== "POST") {
    response.setHeader("Allow", "POST");
    response.statusCode = 405;
    return response.end(JSON.stringify({ error: "Method not allowed." }));
  }
  const session = isAuthConfigured() && readSession(request);
  if (!session) {
    response.statusCode = 401;
    return response.end(JSON.stringify({ error: "Authentication required." }));
  }
  if (!requireSameOrigin(request)) {
    response.statusCode = 403;
    return response.end(JSON.stringify({ error: "Request origin could not be verified." }));
  }
  const id = request.query.id;
  const body = getJsonBody(request);
  if (typeof id !== "string" || !/^[0-9a-f-]{36}$/i.test(id) || !body) {
    response.statusCode = 400;
    return response.end(JSON.stringify({ error: "A valid registration id is required." }));
  }

  if (body.action === "clearResponse") {
    try {
      const result = await callRegistrationBackend("clearResponse", {
        id,
        actor: session.username
      });
      response.statusCode = 200;
      return response.end(JSON.stringify(result));
    } catch (error) {
      response.statusCode = error.statusCode || 502;
      return response.end(JSON.stringify({ error: error.message }));
    }
  }

  if (!["PENDING", "APPROVED", "REJECTED"].includes(body.status)) {
    response.statusCode = 400;
    return response.end(JSON.stringify({ error: "A valid registration and status are required." }));
  }

  try {
    const result = await callRegistrationBackend("decide", {
      id,
      status: body.status,
      actor: session.username
    });
    response.statusCode = 200;
    return response.end(JSON.stringify(result));
  } catch (error) {
    response.statusCode = error.statusCode || 502;
    return response.end(JSON.stringify({ error: error.message }));
  }
};
