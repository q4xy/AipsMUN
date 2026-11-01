const { callRegistrationBackend } = require("../lib/registration-backend");
const {
  isAuthConfigured,
  readSession,
  setPrivateHeaders
} = require("../lib/secretariat-security");

const COMMITTEES = new Set(["UNSC", "ECOSOC", "CCC", "IPJ", "IPP"]);

module.exports = async function committeeDetails(request, response) {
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

  const committee = request.query?.committee;
  if (typeof committee !== "string" || !COMMITTEES.has(committee)) {
    response.statusCode = 400;
    return response.end(JSON.stringify({ error: "Select a valid committee." }));
  }

  try {
    const data = await callRegistrationBackend("committeeDetails", { committee });
    if (!data || data.committee !== committee ||
        !Array.isArray(data.approved) || !Array.isArray(data.rejected) ||
        [...data.approved, ...data.rejected].some(registration =>
          registration.committee !== committee ||
          !["APPROVED", "REJECTED"].includes(registration.status) ||
          !registration.responses || typeof registration.responses !== "object"
        ) ||
        data.approved.some(registration => registration.status !== "APPROVED") ||
        data.rejected.some(registration => registration.status !== "REJECTED")) {
      throw Object.assign(new Error("The registration backend returned invalid committee details."), {
        statusCode: 502
      });
    }

    response.statusCode = 200;
    return response.end(JSON.stringify(data));
  } catch (error) {
    response.statusCode = error.statusCode || 502;
    return response.end(JSON.stringify({ error: error.message }));
  }
};
