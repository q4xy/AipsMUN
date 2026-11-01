const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const vm = require("node:vm");

const scriptSource = fs.readFileSync(
  path.join(__dirname, "..", "apps-script", "Code.gs"),
  "utf8"
);

class FakeSheet {
  constructor(name, id, rows = []) {
    this.name = name;
    this.id = id;
    this.rows = rows.map((row) => row.slice());
    this.frozenRows = 0;
  }

  getSheetId() { return this.id; }
  getLastRow() {
    for (let index = this.rows.length - 1; index >= 0; index -= 1) {
      if (this.rows[index].some((value) => value !== "" && value !== null)) return index + 1;
    }
    return 0;
  }
  getLastColumn() {
    return this.rows.reduce((max, row) => Math.max(max, row.length), 0);
  }
  setFrozenRows(count) { this.frozenRows = count; }
  appendRow(row) { this.rows.push(row.slice()); }
  getRange(row, column, rowCount = 1, columnCount = 1) {
    return new FakeRange(this, row, column, rowCount, columnCount);
  }
}

class FakeRange {
  constructor(sheet, row, column, rowCount, columnCount) {
    Object.assign(this, { sheet, row, column, rowCount, columnCount });
  }
  getValues() { return this.read(); }
  getDisplayValues() { return this.read().map((row) => row.map(String)); }
  setValues(values) {
    values.forEach((sourceRow, rowOffset) => {
      const targetRow = this.row - 1 + rowOffset;
      while (this.sheet.rows.length <= targetRow) this.sheet.rows.push([]);
      sourceRow.forEach((value, columnOffset) => {
        this.sheet.rows[targetRow][this.column - 1 + columnOffset] = value;
      });
    });
    return this;
  }
  read() {
    return Array.from({ length: this.rowCount }, (_, rowOffset) =>
      Array.from({ length: this.columnCount }, (_, columnOffset) =>
        this.sheet.rows[this.row - 1 + rowOffset]?.[this.column - 1 + columnOffset] ?? ""
      )
    );
  }
}

function createHarness() {
  const sheets = new Map();
  const registrationsSpreadsheet = {
    getId: () => "test-spreadsheet",
    getSheetByName: (name) => sheets.get(name) || null,
    insertSheet: (name) => {
      const sheet = new FakeSheet(name, sheets.size + 10);
      sheets.set(name, sheet);
      return sheet;
    }
  };
  const formSheet = new FakeSheet("Form Responses 1", 42, [
    ["Timestamp", "Email Address", "Committee", "Delegate name", "Phone Number", "Essay Answer"],
    ["2026-10-01 09:00", "one@example.test", "UNSC", "Delegate One", "555-0101", "Detailed policy paper response 1"],
    ["2026-10-01 09:01", "two@example.test", "UNSC", "Delegate Two", "555-0102", "Detailed policy paper response 2"],
    ["2026-10-01 09:02", "three@example.test", "ECOSOC", "Delegate Three", "555-0103", "Detailed policy paper response 3"],
    ["2026-10-01 09:03", "four@example.test", "CCC", "Delegate Four", "555-0104", "Detailed crisis response 4"]
  ]);
  sheets.set(formSheet.name, formSheet);
  let uuid = 0;
  let lockAcquisitions = 0;
  const context = {
    console,
    Date,
    JSON,
    Math,
    Number,
    Object,
    RegExp,
    Set,
    String,
    Utilities: {
      DigestAlgorithm: { SHA_256: "sha256" },
      computeDigest: (algorithm, value) =>
        [...crypto.createHash(algorithm).update(value).digest()]
          .map((byte) => byte > 127 ? byte - 256 : byte),
      getUuid: () => `00000000-0000-4000-8000-${String(++uuid).padStart(12, "0")}`
    },
    SpreadsheetApp: { getActive: () => registrationsSpreadsheet },
    PropertiesService: {
      getScriptProperties: () => ({ getProperty: () => "test-only-backend-token" })
    },
    LockService: {
      getScriptLock: () => ({
        waitLock: () => { lockAcquisitions += 1; },
        releaseLock: () => {}
      })
    },
    ContentService: {
      MimeType: { JSON: "application/json" },
      createTextOutput: (content) => ({
        content,
        setMimeType() { return this; },
        getContent() { return this.content; }
      })
    }
  };
  vm.createContext(context);
  vm.runInContext(scriptSource, context, { filename: "Code.gs" });
  vm.runInContext("ensureSchema_()", context);

  function submitRow(row) {
    context.onRegistrationFormSubmit({
      range: { getSheet: () => formSheet, getRow: () => row }
    });
  }

  function post(action, details = {}) {
    const output = context.doPost({
      postData: {
        contents: JSON.stringify({
          action,
          token: "test-only-backend-token",
          ...details
        })
      }
    });
    return JSON.parse(output.getContent());
  }

  return {
    context,
    sheets,
    formSheet,
    post,
    submitRow,
    getLockAcquisitions: () => lockAcquisitions,
    registrations: () => vm.runInContext(
      'readRegistrationRows_(SpreadsheetApp.getActive().getSheetByName("Registrations"))',
      context
    ),
    auditLog: () => vm.runInContext('getAuditLog_()', context),
    setCapacity(committee, capacity) {
      const config = sheets.get("Config");
      const keyRow = config.rows.findIndex((row) => row[0] === `capacity.${committee}`);
      config.getRange(keyRow + 1, 2).setValues([[capacity]]);
    }
  };
}

function createResponse() {
  return {
    headers: {},
    statusCode: 200,
    body: "",
    setHeader(name, value) { this.headers[name.toLowerCase()] = value; },
    end(body = "") { this.body = body; return this; }
  };
}

function configureAuthentication() {
  process.env.SECRETARIAT_LOGIN_PASSWORDS =
    JSON.stringify(["test-only-credential-alpha", "test-only-credential-beta"]);
  process.env.SECRETARIAT_SESSION_KEY =
    "test-only-signing-key-that-is-at-least-32-characters";
}

// 1. Unauthorized users cannot clear responses
test("1. Unauthorized users cannot clear responses", async () => {
  configureAuthentication();
  const decision = require("../api/registrations/[id]");
  const response = createResponse();
  await decision({
    method: "POST",
    headers: {},
    query: { id: "00000000-0000-4000-8000-000000000001" },
    body: { action: "clearResponse" }
  }, response);
  assert.equal(response.statusCode, 401);
});

// 2. Clearing one response removes only the selected active registration
test("2. Clear Response removes one registration without changing other records or the form response", () => {
  const harness = createHarness();
  harness.submitRow(2);
  harness.submitRow(3);
  const [first, second] = harness.registrations();

  assert.ok(first.responses["Essay Answer"]);
  assert.ok(second.responses["Essay Answer"]);

  const res = harness.post("clearResponse", { id: first.id, actor: "Secretariat Admin" });
  assert.equal(res.ok, true);
  assert.equal(res.data.deleted, true);

  const [afterFirst, afterSecond] = harness.registrations();
  assert.ok(afterFirst.deletedAt);
  assert.equal(afterFirst.responses["Essay Answer"], "Detailed policy paper response 1");
  assert.equal(harness.post("registrations", { status: "ALL" }).data.total, 1);
  assert.equal(
    harness.post("registrations", { status: "ALL" }).data.registrations[0].id,
    second.id
  );

  // The other active registration and original linked form response are unaffected.
  assert.equal(afterSecond.responses["Essay Answer"], "Detailed policy paper response 2");
  assert.equal(afterSecond.responses["Phone Number"], "555-0102");
  assert.equal(afterSecond.responses["Delegate name"], "Delegate Two");
  assert.equal(harness.formSheet.rows[1][5], "Detailed policy paper response 1");
});

// 3. Soft deletion preserves the decision and the record for sync deduplication
test("3. Clear Response preserves status and source identity while hiding the record from the dashboard", () => {
  const harness = createHarness();
  harness.submitRow(2);
  const first = harness.registrations()[0];

  // Approve first
  harness.post("decide", { id: first.id, status: "APPROVED", actor: "Secretariat Admin" });
  const approved = harness.registrations()[0];
  assert.equal(approved.status, "APPROVED");
  assert.ok(approved.approvedAt);

  // Clear response
  const clearRes = harness.post("clearResponse", { id: first.id, actor: "Secretariat Admin" });
  assert.equal(clearRes.ok, true);
  assert.equal(clearRes.data.deleted, true);

  const afterClear = harness.registrations()[0];
  assert.equal(afterClear.id, first.id);
  assert.equal(afterClear.committee, "UNSC");
  assert.equal(afterClear.status, "APPROVED");
  assert.equal(afterClear.approvedAt, approved.approvedAt);
  assert.equal(afterClear.approvedBy, approved.approvedBy);
  assert.equal(afterClear.submittedAt, first.submittedAt);
  assert.equal(afterClear.responseKey, first.responseKey);
  assert.ok(afterClear.deletedAt);
  assert.equal(afterClear.deletedBy, "Secretariat Admin");
  assert.equal(harness.post("registrations", { status: "ALL" }).data.total, 0);
  assert.equal(harness.post("getRegistration", { id: first.id }).code, 404);
  harness.submitRow(2);
  assert.equal(harness.registrations().length, 1);
  assert.equal(harness.post("registrations", { status: "ALL" }).data.total, 0);
});

// 4. Audit logging works
test("4. Audit logging records registration removal and clearSlots", () => {
  const harness = createHarness();
  harness.submitRow(2);
  const first = harness.registrations()[0];

  harness.post("clearResponse", { id: first.id, actor: "Test Admin" });
  const records = harness.registrations();
  assert.ok(records[0].deletedAt);

  // Check AuditLog sheet
  harness.post("clearSlots", { actor: "Test Admin" });
  const auditEntries = harness.auditLog();
  assert.ok(auditEntries.length >= 2);
  assert.ok(auditEntries.some(entry => entry.action === "CLEAR_SLOTS" && entry.actor === "Test Admin"));
  assert.ok(auditEntries.some(entry =>
    entry.action === "DELETE_REGISTRATION" &&
    entry.actor === "Test Admin" &&
    /form response was not modified/.test(entry.details)
  ));
});

// 5. Unauthorized users cannot reset slots
test("5. Unauthorized users cannot reset slots", async () => {
  configureAuthentication();
  const availability = require("../api/committee-availability");
  const response = createResponse();
  await availability({
    method: "POST",
    headers: {},
    body: { action: "clearSlots" }
  }, response);
  assert.equal(response.statusCode, 401);
});

// 6. Capacity reset preserves approved registrations
test("6. Capacity reset preserves approved registrations", () => {
  const harness = createHarness();
  harness.submitRow(2);
  harness.submitRow(3);
  const [first, second] = harness.registrations();

  harness.post("decide", { id: first.id, status: "APPROVED", actor: "Admin" });
  harness.post("decide", { id: second.id, status: "APPROVED", actor: "Admin" });

  assert.equal(harness.post("availability").data.find(c => c.committee === "UNSC").approved, 2);

  // Reset capacity
  const resetRes = harness.post("clearSlots", { actor: "Admin" });
  assert.equal(resetRes.ok, true);

  // Approved registrations are preserved
  const records = harness.registrations();
  assert.equal(records.filter(r => r.status === "APPROVED").length, 2);
  assert.deepEqual(records.map(r => r.status), ["APPROVED", "APPROVED"]);
  const unsc = harness.post("availability").data.find(c => c.committee === "UNSC");
  assert.equal(unsc.approved, 2);
  assert.equal(unsc.displayedApproved, 0);
  assert.equal(harness.post("registrations", { status: "ALL" }).data
    .committees.find(c => c.committee === "UNSC").displayedApproved, 0);
});

// 7. Clear Slots sets all 5 committees to 0 available, and Restore Slots calculates capacity minus approved
test("7. Clear Slots sets all 5 committees to 0 available, and Restore Slots calculates capacity minus approved", () => {
  const harness = createHarness();
  harness.submitRow(2);
  const first = harness.registrations()[0];
  harness.post("decide", { id: first.id, status: "APPROVED", actor: "Admin" });

  // Clear Slots sets all five committees to 0 available
  const clearResult = harness.post("clearSlots", { actor: "Admin" });
  assert.equal(clearResult.ok, true);
  assert.equal(clearResult.data.registrationClosed, true);

  // All 5 committees report available: 0 and status: FULL
  const closedAvail = harness.post("availability").data;
  assert.equal(closedAvail.length, 5);
  closedAvail.forEach(c => {
    assert.equal(c.available, 0, `${c.committee} must have 0 available slots`);
    assert.equal(c.status, "FULL");
  });

  // Approved count for UNSC is still preserved (1)
  const closedUnsc = closedAvail.find(c => c.committee === "UNSC");
  assert.equal(closedUnsc.approved, 1);
  assert.equal(closedUnsc.displayedApproved, 0);
  assert.equal(closedUnsc.capacity, 20);
  assert.equal(
    harness.post("registrations", { status: "ALL" }).data.committees
      .find(c => c.committee === "UNSC").displayedApproved,
    0
  );

  // Restore Slots reopens registration using configured baseline capacities minus approved registrations
  const restoreResult = harness.post("restoreSlots", {
    actor: "Admin",
    capacities: { UNSC: 20, ECOSOC: 20, CCC: 20, IPJ: 10, IPP: 6 }
  });
  assert.equal(restoreResult.ok, true);
  assert.equal(restoreResult.data.registrationClosed, false);

  const restoredAvail = harness.post("availability").data;
  const unsc = restoredAvail.find(c => c.committee === "UNSC");
  assert.equal(unsc.capacity, 20);
  assert.equal(unsc.approved, 1);
  assert.equal(unsc.displayedApproved, 1);
  assert.equal(unsc.available, 19);
  assert.equal(unsc.status, "OPEN");

  const ccc = restoredAvail.find(c => c.committee === "CCC");
  assert.equal(ccc.capacity, 20);
  assert.equal(ccc.approved, 0);
  assert.equal(ccc.available, 20);
  assert.equal(ccc.status, "OPEN");
});

// 8. Invalid capacity configurations and invalid IDs are rejected
test("8. Invalid capacity configurations and invalid IDs are rejected", () => {
  const harness = createHarness();

  harness.post("clearSlots", { actor: "Admin" });
  // Negative capacity on restoreSlots must be rejected with 400
  const negative = harness.post("restoreSlots", {
    actor: "Admin",
    capacities: { UNSC: -5 }
  });
  assert.equal(negative.ok, false);
  assert.equal(negative.code, 400);
  assert.ok(harness.post("availability").data.every(committee => committee.available === 0));

  // Invalid registration ID on clearResponse
  const badClearId = harness.post("clearResponse", { id: "not-a-uuid", actor: "Admin" });
  assert.equal(badClearId.ok, false);
  assert.equal(badClearId.code, 400);

  // Invalid registration ID on getRegistration
  const badGetId = harness.post("getRegistration", { id: "not-a-uuid" });
  assert.equal(badGetId.ok, false);
  assert.equal(badGetId.code, 400);
});

// 9. Concurrent operations do not corrupt data
test("9. Concurrent operations do not corrupt data", async () => {
  const harness = createHarness();
  harness.submitRow(2);
  harness.submitRow(3);
  harness.submitRow(4);
  const [r1, r2, r3] = harness.registrations();

  await Promise.all([
    Promise.resolve().then(() => harness.post("clearResponse", { id: r1.id, actor: "Admin 1" })),
    Promise.resolve().then(() => harness.post("decide", { id: r2.id, status: "APPROVED", actor: "Admin 2" })),
    Promise.resolve().then(() => harness.post("clearResponse", { id: r3.id, actor: "Admin 3" })),
    Promise.resolve().then(() => harness.post("clearSlots", { actor: "Admin 4" }))
  ]);

  const after = harness.registrations();
  assert.equal(after.length, 3);
  assert.equal(after[1].status, "APPROVED");
  assert.equal(after[0].responses["Delegate name"], "Delegate One");
  assert.equal(after[2].responses["Delegate name"], "Delegate Three");
  assert.ok(harness.getLockAcquisitions() >= 4);
});

// 10. Dashboard actions, getRegistration auth, and dedicated response page integration
test("10. Dashboard actions, getRegistration auth, and dedicated response page integration", async () => {
  configureAuthentication();
  process.env.REGISTRATION_BACKEND_URL = "https://script.google.com/macros/s/test/exec";
  process.env.REGISTRATION_BACKEND_TOKEN = "test-only-backend-token";

  const { createSession } = require("../lib/secretariat-security");
  const decision = require("../api/registrations/[id]");
  const availability = require("../api/committee-availability");

  const sessionCookie = `aipsmun_session=${createSession()}`;
  const authenticatedHeaders = {
    cookie: sessionCookie,
    origin: "https://aipsmun.vercel.app",
    host: "aipsmun.vercel.app",
    "content-type": "application/json"
  };

  const originalFetch = global.fetch;
  const backendCalls = [];

  global.fetch = async (_url, options) => {
    const request = JSON.parse(options.body);
    backendCalls.push(request);
    return {
      ok: true,
      json: async () => ({
        ok: true,
        data: request.action === "clearResponse"
          ? { registration: { id: request.id, status: "PENDING" }, ok: true }
          : (request.action === "getRegistration"
            ? { registration: { id: request.id, status: "APPROVED", responses: { "Delegate name": "Alice", "Essay Answer": "Test" } }, ok: true }
            : { committees: [], ok: true })
      })
    };
  };

  try {
    // 1. Unauthorized getRegistration is rejected
    const unauthGetRes = createResponse();
    await decision({
      method: "GET",
      headers: {},
      query: { id: "00000000-0000-4000-8000-000000000001" }
    }, unauthGetRes);
    assert.equal(unauthGetRes.statusCode, 401);

    // 2. Authenticated getRegistration succeeds
    const authGetRes = createResponse();
    await decision({
      method: "GET",
      headers: authenticatedHeaders,
      query: { id: "00000000-0000-4000-8000-000000000001" }
    }, authGetRes);
    assert.equal(authGetRes.statusCode, 200);
    const getPayload = JSON.parse(authGetRes.body);
    assert.equal(getPayload.ok, true);
    assert.equal(getPayload.registration.responses["Delegate name"], "Alice");

    // 3. Clear Response action
    const clearResponseRes = createResponse();
    await decision({
      method: "POST",
      headers: authenticatedHeaders,
      query: { id: "00000000-0000-4000-8000-000000000001" },
      body: { action: "clearResponse" }
    }, clearResponseRes);
    assert.equal(clearResponseRes.statusCode, 200);
    assert.equal(JSON.parse(clearResponseRes.body).ok, true);

    // 4. Clear Slots action (POST /api/committee-availability)
    const clearSlotsRes = createResponse();
    await availability({
      method: "POST",
      headers: authenticatedHeaders,
      body: { action: "clearSlots" }
    }, clearSlotsRes);
    assert.equal(clearSlotsRes.statusCode, 200);
    assert.equal(JSON.parse(clearSlotsRes.body).ok, true);

    // 5. Restore Slots action (POST /api/committee-availability)
    const restoreSlotsRes = createResponse();
    await availability({
      method: "POST",
      headers: authenticatedHeaders,
      body: { action: "restoreSlots", capacities: { UNSC: 20, ECOSOC: 20, CCC: 20, IPJ: 10, IPP: 6 } }
    }, restoreSlotsRes);
    assert.equal(restoreSlotsRes.statusCode, 200);
    assert.equal(JSON.parse(restoreSlotsRes.body).ok, true);

    assert.equal(backendCalls.length, 4);
    assert.equal(backendCalls[0].action, "getRegistration");
    assert.equal(backendCalls[1].action, "clearResponse");
    assert.equal(backendCalls[2].action, "clearSlots");
    assert.equal(backendCalls[3].action, "restoreSlots");
  } finally {
    global.fetch = originalFetch;
  }
});

test("authenticated dashboard APIs execute decisions and slot changes in Apps Script", async () => {
  configureAuthentication();
  process.env.REGISTRATION_BACKEND_URL = "https://script.google.com/macros/s/test/exec";
  process.env.REGISTRATION_BACKEND_TOKEN = "test-only-backend-token";
  const { createSession } = require("../lib/secretariat-security");
  const decision = require("../api/registrations/[id]");
  const registrationHandler = require("../api/registrations");
  const availabilityHandler = require("../api/committee-availability");
  const committeeDetailsHandler = require("../api/committee-details");
  const authHandler = require("../api/auth");
  const originalFetch = global.fetch;
  const harness = createHarness();
  harness.setCapacity("UNSC", 1);
  harness.submitRow(2);
  harness.submitRow(3);
  const [approvedRegistration, rejectedRegistration] = harness.registrations();
  const sessionCookie = `aipsmun_session=${createSession()}`;
  const headers = {
    cookie: sessionCookie,
    origin: "https://aipsmun.vercel.app",
    host: "aipsmun.vercel.app",
    "content-type": "application/json"
  };
  let backendRequests = 0;
  global.fetch = async (_url, options) => {
    backendRequests += 1;
    const output = harness.context.doPost({
      postData: { contents: options.body }
    });
    return { ok: true, json: async () => JSON.parse(output.getContent()) };
  };

  async function postDecision(id, body, requestHeaders = headers) {
    const response = createResponse();
    await decision({
      method: "POST",
      headers: requestHeaders,
      query: { id },
      body
    }, response);
    return response;
  }

  try {
    const approved = await postDecision(approvedRegistration.id, { status: "APPROVED" });
    assert.equal(approved.statusCode, 200);
    assert.equal(JSON.parse(approved.body).registration.status, "APPROVED");
    const approvedAfterDecision = harness.registrations().find(
      registration => registration.id === approvedRegistration.id
    );
    assert.equal(approvedAfterDecision.approvedBy, "Secretariat Administrator");
    assert.ok(approvedAfterDecision.approvedAt);
    assert.equal(approvedAfterDecision.responses["Essay Answer"], "Detailed policy paper response 1");

    const fullCommittee = await postDecision(rejectedRegistration.id, { status: "APPROVED" });
    assert.equal(fullCommittee.statusCode, 409);
    assert.match(JSON.parse(fullCommittee.body).error, /full/i);

    const rejected = await postDecision(rejectedRegistration.id, { status: "REJECTED" });
    assert.equal(rejected.statusCode, 200);
    assert.equal(JSON.parse(rejected.body).registration.status, "REJECTED");
    assert.ok(harness.registrations().find(
      registration => registration.id === rejectedRegistration.id
    ).rejectedAt);
    assert.ok(harness.auditLog().some(entry => entry.action === "REJECT_REGISTRATION"));

    const unauthorizedDetails = createResponse();
    await committeeDetailsHandler({
      method: "GET",
      headers: {},
      query: { committee: "UNSC" }
    }, unauthorizedDetails);
    assert.equal(unauthorizedDetails.statusCode, 401);

    for (const committee of ["UNSC", "ECOSOC", "CCC", "IPJ", "IPP"]) {
      const detailsResponse = createResponse();
      await committeeDetailsHandler({
        method: "GET",
        headers: { cookie: sessionCookie },
        query: { committee }
      }, detailsResponse);
      assert.equal(detailsResponse.statusCode, 200);
      const details = JSON.parse(detailsResponse.body);
      assert.equal(details.committee, committee);
      assert.ok([...details.approved, ...details.rejected]
        .every(registration => registration.committee === committee));
      if (committee === "UNSC") {
        assert.equal(details.approved.length, 1);
        assert.equal(details.approved[0].id, approvedRegistration.id);
        assert.equal(details.rejected.length, 1);
        assert.equal(details.rejected[0].id, rejectedRegistration.id);
        assert.equal(details.approved[0].responses["Email Address"], "one@example.test");
        assert.equal(details.approved[0].submittedAt, "2026-10-01 09:00");
      } else {
        assert.equal(details.approved.length, 0);
        assert.equal(details.rejected.length, 0);
      }
    }

    const unauthorized = await postDecision(
      approvedRegistration.id,
      { status: "REJECTED" },
      { origin: headers.origin, host: headers.host, "content-type": "application/json" }
    );
    assert.equal(unauthorized.statusCode, 401);

    const clearSlots = createResponse();
    await availabilityHandler({
      method: "POST",
      headers,
      body: { action: "clearSlots" }
    }, clearSlots);
    assert.equal(clearSlots.statusCode, 200);
    assert.equal(JSON.parse(clearSlots.body).registrationClosed, true);

    const closedApproval = await postDecision(rejectedRegistration.id, { status: "APPROVED" });
    assert.equal(closedApproval.statusCode, 409);
    assert.equal(JSON.parse(closedApproval.body).error, "Registration is currently closed and all slots are locked.");
    assert.equal(harness.registrations().find(
      registration => registration.id === rejectedRegistration.id
    ).status, "REJECTED");

    const publicAvailability = createResponse();
    await availabilityHandler({ method: "GET", headers: {} }, publicAvailability);
    assert.equal(publicAvailability.statusCode, 200);
    assert.equal(publicAvailability.headers["cache-control"], "no-store");
    const closedCommittees = JSON.parse(publicAvailability.body);
    assert.deepEqual(closedCommittees.map(committee => committee.available), [0, 0, 0, 0, 0]);
    assert.equal(closedCommittees.find(committee => committee.committee === "UNSC").approved, 1);
    assert.equal(closedCommittees.find(committee => committee.committee === "UNSC").displayedApproved, 0);
    const closedDetails = createResponse();
    await committeeDetailsHandler({
      method: "GET",
      headers: { cookie: sessionCookie },
      query: { committee: "UNSC" }
    }, closedDetails);
    assert.equal(JSON.parse(closedDetails.body).approved.length, 1);
    assert.equal(JSON.parse(closedDetails.body).rejected.length, 1);
    const recordsAfterClearSlots = harness.registrations();
    assert.equal(recordsAfterClearSlots.filter(
      registration => registration.status === "APPROVED"
    ).length, 1);
    const approvedAfterClearSlots = recordsAfterClearSlots.find(
      registration => registration.id === approvedRegistration.id
    );
    assert.equal(approvedAfterClearSlots.status, approvedAfterDecision.status);
    assert.equal(approvedAfterClearSlots.approvedAt, approvedAfterDecision.approvedAt);
    assert.equal(approvedAfterClearSlots.approvedBy, approvedAfterDecision.approvedBy);
    assert.deepEqual(approvedAfterClearSlots.responses, approvedAfterDecision.responses);

    const restored = createResponse();
    await availabilityHandler({
      method: "POST",
      headers,
      body: {
        action: "restoreSlots",
        capacities: { UNSC: 20, ECOSOC: 20, CCC: 20, IPJ: 10, IPP: 6 }
      }
    }, restored);
    assert.equal(restored.statusCode, 200);
    assert.equal(JSON.parse(restored.body).registrationClosed, false);

    const reopenedAvailability = createResponse();
    await availabilityHandler({ method: "GET", headers: {} }, reopenedAvailability);
    assert.equal(JSON.parse(reopenedAvailability.body).find(
      committee => committee.committee === "UNSC"
    ).available, 19);

    const clearResponse = createResponse();
    await decision({
      method: "POST",
      headers,
      query: { id: approvedRegistration.id },
      body: { action: "clearResponse", registrationId: approvedRegistration.id }
    }, clearResponse);
    assert.equal(clearResponse.statusCode, 200);
    assert.equal(JSON.parse(clearResponse.body).deleted, true);
    const clearedRecord = harness.registrations().find(
      registration => registration.id === approvedRegistration.id
    );
    assert.equal(clearedRecord.status, "APPROVED");
    assert.ok(clearedRecord.deletedAt);
    assert.equal(clearedRecord.responses["Essay Answer"], "Detailed policy paper response 1");
    assert.equal(clearedRecord.responses["Delegate name"], "Delegate One");
    assert.equal(harness.registrations().find(
      registration => registration.id === rejectedRegistration.id
    ).responses["Essay Answer"], "Detailed policy paper response 2");
    assert.equal(harness.formSheet.rows[1][5], "Detailed policy paper response 1");

    const refreshedDashboard = createResponse();
    await registrationHandler({
      method: "GET",
      headers: { cookie: sessionCookie },
      query: { status: "ALL" }
    }, refreshedDashboard);
    assert.equal(JSON.parse(refreshedDashboard.body).total, 1);
    assert.ok(JSON.parse(refreshedDashboard.body).registrations.every(
      registration => registration.id !== approvedRegistration.id
    ));

    const refreshedCommitteeDetails = createResponse();
    await committeeDetailsHandler({
      method: "GET",
      headers: { cookie: sessionCookie },
      query: { committee: "UNSC" }
    }, refreshedCommitteeDetails);
    assert.equal(JSON.parse(refreshedCommitteeDetails.body).approved.length, 0);

    const viewResponse = createResponse();
    await decision({
      method: "GET",
      headers: { cookie: sessionCookie },
      query: { id: approvedRegistration.id }
    }, viewResponse);
    assert.equal(viewResponse.statusCode, 404);

    const logout = createResponse();
    authHandler({
      method: "POST",
      headers,
      body: { action: "logout" }
    }, logout);
    assert.equal(logout.statusCode, 200);
    assert.match(logout.headers["set-cookie"], /Max-Age=0/);

    const dashboard = createResponse();
    await registrationHandler({
      method: "GET",
      headers: { cookie: sessionCookie },
      query: { status: "ALL" }
    }, dashboard);
    assert.equal(dashboard.statusCode, 200);
    assert.equal(backendRequests, 19);
  } finally {
    global.fetch = originalFetch;
  }
});
