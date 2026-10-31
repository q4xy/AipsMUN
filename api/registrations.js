const { callRegistrationBackend } = require("../lib/registration-backend");
const {
  isAuthConfigured,
  readSession,
  setPrivateHeaders
} = require("../lib/secretariat-security");

module.exports = async function registrations(request, response) {
  setPrivateHeaders(response);
  response.setHeader("Content-Type", "application/json; charset=utf-8");
  if (request.method !== "GET") {
    response.setHeader("Allow", "GET");
    response.statusCode = 405;
    return response.end(JSON.stringify({ error: "Method not allowed." }));
  }
  if (!isAuthConfigured() || !readSession(request)) {
    response.statusCode = 401;
    return response.end(JSON.stringify({ error: "Authentication required." }));
  }

  const status = request.query.status || "PENDING";
  if (!["PENDING", "APPROVED", "REJECTED", "ALL"].includes(status)) {
    response.statusCode = 400;
    return response.end(JSON.stringify({ error: "Select a valid registration view." }));
  }

  try {
    const data = await callRegistrationBackend("registrations", { status });
    response.statusCode = 200;
    return response.end(JSON.stringify(data));
  } catch (error) {
    response.statusCode = error.statusCode || 502;
    return response.end(JSON.stringify({ error: error.message }));
  }
};
