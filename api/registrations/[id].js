const { callRegistrationBackend } = require("../../lib/registration-backend");
const {
  getJsonBody,
  isAuthConfigured,
  readSession,
  requireSameOrigin,
  setPrivateHeaders
} = require("../../lib/secretariat-security");

const COMMITTEES_WITHOUT_COUNTRY_ALLOCATION = new Set(["IPJ", "IPP"]);

module.exports = async function registrationHandler(request, response) {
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

  const id = request.query?.id;
  if (typeof id !== "string" || !/^[0-9a-f-]{36}$/i.test(id)) {
    response.statusCode = 400;
    return response.end(JSON.stringify({ error: "A valid registration id is required." }));
  }

  if (request.method === "GET") {
    try {
      const result = await callRegistrationBackend("getRegistration", { id });
      response.statusCode = 200;
      return response.end(JSON.stringify(result));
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
  if (!body) {
    response.statusCode = 400;
    return response.end(JSON.stringify({ error: "A request body is required." }));
  }

  if (body.action === "removeRegistration") {
    try {
      const result = await callRegistrationBackend("removeRegistration", {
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

  if (body.action === "retryNotification") {
    try {
      const result = await callRegistrationBackend("retryNotification", {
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
  const committee = typeof body.committee === "string" ? body.committee.trim() : "";
  const notificationMethod = body.notificationMethod === undefined
    ? "AUTOMATED"
    : body.notificationMethod;
  const usesCountryAllocation =
    !COMMITTEES_WITHOUT_COUNTRY_ALLOCATION.has(committee.toUpperCase());
  const allocationCommittee = typeof body.allocationCommittee === "string"
    ? body.allocationCommittee.trim().toUpperCase()
    : committee.toUpperCase();
  const notificationRecipient = typeof body.notificationRecipient === "string"
    ? body.notificationRecipient.trim()
    : "";
  if (["APPROVED", "REJECTED"].includes(body.status) &&
      !["AUTOMATED", "MANUAL"].includes(notificationMethod)) {
    response.statusCode = 400;
    return response.end(JSON.stringify({ error: "Select a valid email notification method." }));
  }
  if (body.status === "APPROVED" && !committee) {
    response.statusCode = 400;
    return response.end(JSON.stringify({ error: "Select a committee assignment." }));
  }
  if (body.status === "APPROVED" &&
      (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(notificationRecipient) ||
       notificationRecipient.length > 254)) {
    response.statusCode = 400;
    return response.end(JSON.stringify({ error: "Enter a valid email address for the approval notification." }));
  }
  if (body.status === "APPROVED" && usesCountryAllocation &&
      (typeof body.country !== "string" || !body.country.trim() ||
       typeof body.allocationSlot !== "string" || !body.allocationSlot.trim())) {
    response.statusCode = 400;
    return response.end(JSON.stringify({ error: "Select an available country and allocation slot." }));
  }
  if (body.status === "APPROVED" && usesCountryAllocation &&
      !["ECOSOC", "UNSC", "CCC"].includes(allocationCommittee)) {
    response.statusCode = 400;
    return response.end(JSON.stringify({ error: "Select a valid country allocation committee." }));
  }
  if (body.status === "APPROVED" && !usesCountryAllocation &&
      (body.country !== undefined || body.allocationSlot !== undefined)) {
    response.statusCode = 400;
    return response.end(JSON.stringify({ error: "IPJ and IPP approvals do not use country allocation." }));
  }

  try {
    const result = await callRegistrationBackend("decide", {
      id,
      status: body.status,
      ...(body.status === "APPROVED" ? { committee } : {}),
      ...(body.status === "APPROVED" ? { notificationRecipient } : {}),
      ...(body.status === "APPROVED" || body.status === "REJECTED"
        ? { notificationMethod }
        : {}),
      ...(body.status === "APPROVED" && usesCountryAllocation ? {
        country: body.country.trim(),
        allocationSlot: body.allocationSlot.trim(),
        allocationCommittee
      } : {}),
      actor: session.username
    });
    response.statusCode = 200;
    return response.end(JSON.stringify(result));
  } catch (error) {
    response.statusCode = error.statusCode || 502;
    return response.end(JSON.stringify({ error: error.message }));
  }
};
