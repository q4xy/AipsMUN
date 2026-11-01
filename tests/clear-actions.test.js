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

// 2. Clearing one response does not affect other registrations
test("2. Clearing one response does not affect other registrations", () => {
  const harness = createHarness();
  harness.submitRow(2);
  harness.submitRow(3);
  const [first, second] = harness.registrations();

  assert.ok(first.responses["Essay Answer"]);
  assert.ok(second.responses["Essay Answer"]);

  const res = harness.post("clearResponse", { id: first.id, actor: "Secretariat Admin" });
  assert.equal(res.ok, true);

  const [afterFirst, afterSecond] = harness.registrations();
  // First has essay cleared, but name and email preserved
  assert.equal(afterFirst.responses["Essay Answer"], undefined);
  assert.equal(afterFirst.responses["Delegate name"], "Delegate One");
  assert.equal(afterFirst.responses["Email Address"], "one@example.test");

  // Second registration is completely unaffected
  assert.equal(afterSecond.responses["Essay Answer"], "Detailed policy paper response 2");
  assert.equal(afterSecond.responses["Phone Number"], "555-0102");
  assert.equal(afterSecond.responses["Delegate name"], "Delegate Two");
});

// 3. Registration identity, status and committee remain unchanged
test("3. Registration identity, status and committee remain unchanged after clear response", () => {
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

  const afterClear = harness.registrations()[0];
  assert.equal(afterClear.id, first.id);
  assert.equal(afterClear.committee, "UNSC");
  assert.equal(afterClear.status, "APPROVED");
  assert.equal(afterClear.approvedAt, approved.approvedAt);
  assert.equal(afterClear.approvedBy, approved.approvedBy);
  assert.equal(afterClear.submittedAt, first.submittedAt);
  assert.equal(afterClear.responseKey, first.responseKey);
});

// 4. Audit logging works
test("4. Audit logging works for clearResponse and clearSlots", () => {
  const harness = createHarness();
  harness.submitRow(2);
  const first = harness.registrations()[0];

  harness.post("clearResponse", { id: first.id, actor: "Test Admin" });
  const records = harness.registrations();
  const trail = records[0].auditTrail;
  assert.ok(trail.length >= 1);
  assert.equal(trail[trail.length - 1].action, "CLEAR_RESPONSE");
  assert.equal(trail[trail.length - 1].actor, "Test Admin");
  assert.ok(trail[trail.length - 1].at);

  // Check AuditLog sheet
  harness.post("clearSlots", { actor: "Test Admin" });
  const auditEntries = harness.auditLog();
  assert.ok(auditEntries.length >= 2);
  assert.ok(auditEntries.some(entry => entry.action === "CLEAR_SLOTS" && entry.actor === "Test Admin"));
  assert.ok(auditEntries.some(entry => entry.action === "CLEAR_RESPONSE" && entry.actor === "Test Admin"));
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
  const unsc = harness.post("availability").data.find(c => c.committee === "UNSC");
  assert.equal(unsc.approved, 2);
});

// 7. Remaining capacity is calculated correctly
test("7. Remaining capacity is calculated correctly", () => {
  const harness = createHarness();
  harness.submitRow(2);
  const first = harness.registrations()[0];
  harness.post("decide", { id: first.id, status: "APPROVED", actor: "Admin" });

  harness.post("clearSlots", {
    actor: "Admin",
    capacities: { UNSC: 20, ECOSOC: 20, CCC: 20, IPJ: 10, IPP: 6 }
  });

  const avail = harness.post("availability").data;
  const unsc = avail.find(c => c.committee === "UNSC");
  assert.equal(unsc.capacity, 20);
  assert.equal(unsc.approved, 1);
  assert.equal(unsc.available, 19);
  assert.equal(unsc.status, "OPEN");

  const ccc = avail.find(c => c.committee === "CCC");
  assert.equal(ccc.capacity, 20);
  assert.equal(ccc.approved, 0);
  assert.equal(ccc.available, 20);
});

// 8. Invalid capacity configurations are rejected
test("8. Invalid capacity configurations are rejected", () => {
  const harness = createHarness();
  harness.submitRow(2);
  harness.submitRow(3);
  const [first, second] = harness.registrations();

  harness.post("decide", { id: first.id, status: "APPROVED", actor: "Admin" });
  harness.post("decide", { id: second.id, status: "APPROVED", actor: "Admin" });

  // 2 approved in UNSC, trying to set capacity to 1 must be rejected with 409
  const conflict = harness.post("clearSlots", {
    actor: "Admin",
    capacities: { UNSC: 1 }
  });
  assert.equal(conflict.ok, false);
  assert.equal(conflict.code, 409);

  // Negative capacity must be rejected with 400
  const negative = harness.post("clearSlots", {
    actor: "Admin",
    capacities: { UNSC: -5 }
  });
  assert.equal(negative.ok, false);
  assert.equal(negative.code, 400);

  // Invalid registration ID on clearResponse
  const badId = harness.post("clearResponse", { id: "not-a-uuid", actor: "Admin" });
  assert.equal(badId.ok, false);
  assert.equal(badId.code, 400);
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

// 10. Both dashboard buttons work against the real backend
test("10. Both dashboard buttons work against the real backend", async () => {
  configureAuthentication();
  process.env.REGISTRATION_BACKEND_URL = "https://script.google.com/macros/s/test/exec";
  process.env.REGISTRATION_BACKEND_TOKEN = "test-only-backend-token";

  const { createSession } = require("../lib/secretariat-security");
  const decision = require("../api/registrations/[id]");
  const availability = require("../api/committee-availability");

  const sessionCookie = `aipsmun_session=${createSession()}`;
  const headers = {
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
          : { committees: [], ok: true }
      })
    };
  };

  try {
    // 1. Clear Response action
    const clearResponseRes = createResponse();
    await decision({
      method: "POST",
      headers,
      query: { id: "00000000-0000-4000-8000-000000000001" },
      body: { action: "clearResponse" }
    }, clearResponseRes);
    assert.equal(clearResponseRes.statusCode, 200);
    assert.equal(JSON.parse(clearResponseRes.body).ok, true);

    // 2. Clear Slots action
    const clearSlotsRes = createResponse();
    await availability({
      method: "POST",
      headers,
      body: { action: "clearSlots", capacities: { UNSC: 20, ECOSOC: 20, CCC: 20, IPJ: 10, IPP: 6 } }
    }, clearSlotsRes);
    assert.equal(clearSlotsRes.statusCode, 200);
    assert.equal(JSON.parse(clearSlotsRes.body).ok, true);

    assert.equal(backendCalls.length, 2);
    assert.equal(backendCalls[0].action, "clearResponse");
    assert.equal(backendCalls[0].actor, "Secretariat Administrator");
    assert.equal(backendCalls[1].action, "clearSlots");
    assert.equal(backendCalls[1].actor, "Secretariat Administrator");
  } finally {
    global.fetch = originalFetch;
  }
});
