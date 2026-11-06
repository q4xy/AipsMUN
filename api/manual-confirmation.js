const { callRegistrationBackend } = require("../lib/registration-backend");
const {
  getJsonBody,
  isAuthConfigured,
  readSession,
  requireSameOrigin,
  setPrivateHeaders
} = require("../lib/secretariat-security");

const COUNTRY_ALLOCATION_COMMITTEES = new Set(["UNSC", "ECOSOC", "CCC"]);
const COMMITTEES_WITHOUT_COUNTRY_ALLOCATION = new Set(["IPJ", "IPP"]);

module.exports = async function manualConfirmation(request, response) {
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
  const body = getJsonBody(request);
  if (!body) {
    response.statusCode = 400;
    return response.end(JSON.stringify({ error: "A request body is required." }));
  }

  if (body.action === "backfill") {
    try {
      const result = await callRegistrationBackend("backfillManualConfirmations", {
        actor: session.username
      });
      response.statusCode = 200;
      return response.end(JSON.stringify(result));
    } catch (error) {
      response.statusCode = error.statusCode || 502;
      return response.end(JSON.stringify({ error: error.message }));
    }
  }

  if (body.action === "sync-workbook") {
    try {
      const result = await callRegistrationBackend("syncWorkbookGreenApprovals", {
        actor: session.username
      });
      response.statusCode = 200;
      return response.end(JSON.stringify(result));
    } catch (error) {
      response.statusCode = error.statusCode || 502;
      return response.end(JSON.stringify({ error: error.message }));
    }
  }

  if (body.action === "clear-slots") {
    try {
      const result = await callRegistrationBackend("clearCountrySlots", {
        actor: session.username
      });
      response.statusCode = 200;
      return response.end(JSON.stringify(result));
    } catch (error) {
      response.statusCode = error.statusCode || 502;
      return response.end(JSON.stringify({ error: error.message }));
    }
  }

  const name = typeof body.name === "string" ? body.name.trim() : "";
  const email = typeof body.email === "string" ? body.email.trim() : "";
  const committee = typeof body.committee === "string"
    ? body.committee.trim().toUpperCase()
    : "";
  const country = typeof body.country === "string" ? body.country.trim() : "";
  if (!name || name.length > 120) {
    response.statusCode = 400;
    return response.end(JSON.stringify({ error: "Enter a delegate name of 1 to 120 characters." }));
  }
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 254) {
    response.statusCode = 400;
    return response.end(JSON.stringify({ error: "Enter a valid delegate email address." }));
  }
  const requiresCountry = COUNTRY_ALLOCATION_COMMITTEES.has(committee);
  if ((!requiresCountry && !COMMITTEES_WITHOUT_COUNTRY_ALLOCATION.has(committee)) ||
      (requiresCountry && (!country || country.length > 120)) ||
      (!requiresCountry && country)) {
    response.statusCode = 400;
    return response.end(JSON.stringify({
      error: requiresCountry
        ? "Select a valid committee and country."
        : "Select a valid committee without a country allocation."
    }));
  }

  try {
    const result = await callRegistrationBackend("sendManualConfirmation", {
      name,
      email,
      committee,
      country,
      actor: session.username
    });
    response.statusCode = 200;
    return response.end(JSON.stringify(result));
  } catch (error) {
    response.statusCode = error.statusCode || 502;
    return response.end(JSON.stringify({ error: error.message }));
  }
};
