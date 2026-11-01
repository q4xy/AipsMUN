const { callRegistrationBackend } = require("../lib/registration-backend");

const COMMITTEES = new Set(["UNSC", "ECOSOC", "CCC", "IPJ", "IPP"]);
const COMMITTEE_NAMES = {
  UNSC: "United Nations Security Council",
  ECOSOC: "Economic and Social Council",
  CCC: "Continuous Crisis Committee",
  IPJ: "Investigative Print Journalism",
  IPP: "International Press Photography"
};

module.exports = async function committeeAvailability(request, response) {
  if (request.method === "GET") {
    response.setHeader("Content-Type", "application/json; charset=utf-8");
    response.setHeader("Cache-Control", "no-store");
    response.setHeader("X-Content-Type-Options", "nosniff");
    try {
      const data = await callRegistrationBackend("availability");
      if (!Array.isArray(data) || data.length !== COMMITTEES.size ||
          new Set(data.map((entry) => entry?.committee)).size !== COMMITTEES.size ||
          data.some((entry) => !entry || !COMMITTEES.has(entry.committee) ||
            entry.name !== COMMITTEE_NAMES[entry.committee] ||
            !Number.isInteger(entry.capacity) || entry.capacity < 0 ||
            !Number.isInteger(entry.approved) || entry.approved < 0 ||
            !Number.isInteger(entry.available) || entry.available < 0 ||
            entry.available > entry.capacity ||
            entry.available !== Math.max(0, entry.capacity - entry.approved) ||
            !["OPEN", "FULL"].includes(entry.status) ||
            entry.status !== (entry.available === 0 ? "FULL" : "OPEN") ||
            !Number.isInteger(entry.progress) || entry.progress < 0 ||
            entry.progress > 100)) {
        throw Object.assign(new Error("The registration backend returned invalid availability data."), {
          statusCode: 502
        });
      }
      response.statusCode = 200;
      return response.end(JSON.stringify(data.map((entry) => ({
        committee: entry.committee,
        name: entry.name,
        capacity: entry.capacity,
        approved: entry.approved,
        available: entry.available,
        status: entry.status,
        progress: entry.progress
      }))));
    } catch (error) {
      response.statusCode = error.statusCode || 502;
      return response.end(JSON.stringify({ error: error.message }));
    }
  }

  response.setHeader("Allow", "GET");
  response.statusCode = 405;
  return response.end(JSON.stringify({ error: "Method not allowed." }));
};
