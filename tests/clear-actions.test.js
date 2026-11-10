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

  getName() { return this.name; }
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
    ["Timestamp", "Email Address", "1st Committee Preference", "2nd Committee Preference", "Delegate name", "Phone Number", "Essay Answer"],
    ["2026-10-01 09:00", "one@example.test", "UNSC", "ECOSOC", "Delegate One", "555-0101", "Detailed policy paper response 1"],
    ["2026-10-01 09:01", "two@example.test", "UNSC", "CCC", "Delegate Two", "555-0102", "Detailed policy paper response 2"],
    ["2026-10-01 09:02", "three@example.test", "ECOSOC", "UNSC", "Delegate Three", "555-0103", "Detailed policy paper response 3"],
    ["2026-10-01 09:03", "four@example.test", "CCC", "IPP", "Delegate Four", "555-0104", "Detailed crisis response 4"]
  ]);
  sheets.set(formSheet.name, formSheet);
  let uuid = 0;
  let lockAcquisitions = 0;
  const sentEmails = [];
  const scriptProperties = new Map([
    ["REGISTRATION_BACKEND_TOKEN", "test-only-backend-token"]
  ]);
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
      getScriptProperties: () => ({
        getProperty: (key) => scriptProperties.get(key) || null,
        setProperty: (key, value) => {
          scriptProperties.set(key, String(value));
          return this;
        },
        deleteProperty: (key) => {
          scriptProperties.delete(key);
          return this;
        }
      })
    },
    MailApp: { sendEmail() {} },
    Session: {
      getEffectiveUser: () => ({ getEmail: () => "saravanan.1968@zionschool.ac.in" })
    },
    GmailApp: {
      sendEmail: (...email) => sentEmails.push(email)
    },
    LockService: {
      getScriptLock: () => ({
        waitLock: () => { lockAcquisitions += 1; },
        releaseLock: () => {}
      })
    },
    ScriptApp: {
      EventType: { ON_FORM_SUBMIT: "ON_FORM_SUBMIT", CLOCK: "CLOCK" },
      getProjectTriggers: () => []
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
    sentEmails,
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

test("slot mutation actions are decommissioned in Apps Script", () => {
  const harness = createHarness();
  harness.sheets.get("Config").appendRow(["registrationClosed", "true"]);
  harness.submitRow(2);
  const registration = harness.registrations()[0];
  const approval = harness.post("decide", {
    id: registration.id,
    status: "APPROVED",
    committee: "UNSC",
    country: "United states of america",
    allocationSlot: "Delegate A",
    actor: "Admin"
  });
  assert.equal(approval.ok, true);
  assert.equal(harness.post("availability").data[0].available, 19);

  for (const action of ["clearSlots", "restoreSlots"]) {
    const result = harness.post(action, { actor: "Admin" });
    assert.equal(result.ok, false);
    assert.equal(result.code, 400);
    assert.match(result.error, /unsupported backend action/i);
  }
});

// 1. Unauthorized users cannot remove registrations
test("1. Unauthorized users cannot remove registrations", async () => {
  configureAuthentication();
  const decision = require("../api/registrations/[id]");
  const response = createResponse();
  await decision({
    method: "POST",
    headers: {},
    query: { id: "00000000-0000-4000-8000-000000000001" },
    body: { action: "removeRegistration" }
  }, response);
  assert.equal(response.statusCode, 401);
});

// 2. Removing one registration preserves other records and the form response
test("2. Remove Registration removes only the selected active record", () => {
  const harness = createHarness();
  harness.submitRow(2);
  harness.submitRow(3);
  const [first, second] = harness.registrations();

  assert.ok(first.responses["Essay Answer"]);
  assert.ok(second.responses["Essay Answer"]);

  const res = harness.post("removeRegistration", { id: first.id, actor: "Secretariat Admin" });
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
  assert.equal(harness.formSheet.rows[1][6], "Detailed policy paper response 1");
});

// 3. Soft deletion preserves the decision and the record for sync deduplication
test("3. Remove Registration preserves status and source identity after refresh and sync", () => {
  const harness = createHarness();
  harness.submitRow(2);
  const first = harness.registrations()[0];

  // Approve first
  harness.post("decide", {
    id: first.id,
    status: "APPROVED",
    committee: "UNSC",
    country: "United states of america",
    allocationSlot: "Delegate A",
    actor: "Secretariat Admin"
  });
  const approved = harness.registrations()[0];
  assert.equal(approved.status, "APPROVED");
  assert.ok(approved.approvedAt);

  const clearRes = harness.post("removeRegistration", { id: first.id, actor: "Secretariat Admin" });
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

test("removing an approved record releases its active committee capacity", () => {
  const harness = createHarness();
  harness.setCapacity("UNSC", 1);
  harness.submitRow(2);
  harness.submitRow(3);
  const [removed, next] = harness.registrations();

  harness.post("decide", {
    id: removed.id,
    status: "APPROVED",
    committee: "UNSC",
    country: "United states of america",
    allocationSlot: "Delegate A",
    actor: "Admin"
  });
  harness.post("removeRegistration", { id: removed.id, actor: "Admin" });

  const approval = harness.post("decide", {
    id: next.id,
    status: "APPROVED",
    committee: "UNSC",
    country: "United kingdom",
    allocationSlot: "Delegate A",
    actor: "Admin"
  });
  assert.equal(approval.ok, true);
  assert.equal(harness.post("availability").data.find(item => item.committee === "UNSC").approved, 1);
});

// 4. Audit logging works
test("4. Audit logging records registration removal", () => {
  const harness = createHarness();
  harness.submitRow(2);
  const first = harness.registrations()[0];

  harness.post("removeRegistration", { id: first.id, actor: "Test Admin" });
  const records = harness.registrations();
  assert.ok(records[0].deletedAt);

  const auditEntries = harness.auditLog();
  assert.ok(auditEntries.length >= 1);
  assert.ok(auditEntries.some(entry =>
    entry.action === "REMOVE_REGISTRATION" &&
    entry.actor === "Test Admin" &&
    /form response was not modified/.test(entry.details)
  ));
});

// 5. Invalid registration IDs are rejected
test("5. Invalid registration IDs are rejected", () => {
  const harness = createHarness();
  const badRemoveId = harness.post("removeRegistration", { id: "not-a-uuid", actor: "Admin" });
  assert.equal(badRemoveId.ok, false);
  assert.equal(badRemoveId.code, 400);

  // Invalid registration ID on getRegistration
  const badGetId = harness.post("getRegistration", { id: "not-a-uuid" });
  assert.equal(badGetId.ok, false);
  assert.equal(badGetId.code, 400);
});

// 6. Concurrent operations do not corrupt data
test("6. Concurrent operations do not corrupt data", async () => {
  const harness = createHarness();
  harness.submitRow(2);
  harness.submitRow(3);
  harness.submitRow(4);
  const [r1, r2, r3] = harness.registrations();

  await Promise.all([
    Promise.resolve().then(() => harness.post("removeRegistration", { id: r1.id, actor: "Admin 1" })),
    Promise.resolve().then(() => harness.post("decide", {
      id: r2.id,
      status: "APPROVED",
      committee: "UNSC",
      country: "United states of america",
      allocationSlot: "Delegate A",
      actor: "Admin 2"
    })),
    Promise.resolve().then(() => harness.post("removeRegistration", { id: r3.id, actor: "Admin 3" }))
  ]);

  const after = harness.registrations();
  assert.equal(after.length, 3);
  assert.equal(after[1].status, "APPROVED");
  assert.equal(after[0].responses["Delegate name"], "Delegate One");
  assert.equal(after[2].responses["Delegate name"], "Delegate Three");
  assert.ok(harness.getLockAcquisitions() >= 3);
});

// 7. Dashboard removal, getRegistration auth, and dedicated response page integration
test("7. Dashboard removal and response-page API integration", async () => {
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
          data: request.action === "removeRegistration"
            ? { registration: { id: request.id, status: "PENDING" }, deleted: true, ok: true }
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

    // 3. Remove Registration action
    const removeRegistrationRes = createResponse();
    await decision({
      method: "POST",
      headers: authenticatedHeaders,
      query: { id: "00000000-0000-4000-8000-000000000001" },
      body: { action: "removeRegistration" }
    }, removeRegistrationRes);
    assert.equal(removeRegistrationRes.statusCode, 200);
    assert.equal(JSON.parse(removeRegistrationRes.body).deleted, true);

    // Slot mutation endpoints are no longer available.
    const slotsRes = createResponse();
    await availability({
      method: "POST",
      headers: authenticatedHeaders,
      body: { action: "clearSlots" }
    }, slotsRes);
    assert.equal(slotsRes.statusCode, 405);

    assert.equal(backendCalls.length, 2);
    assert.equal(backendCalls[0].action, "getRegistration");
    assert.equal(backendCalls[1].action, "removeRegistration");
  } finally {
    global.fetch = originalFetch;
  }
});

test("authenticated dashboard APIs execute decisions, details, and removal in Apps Script", async () => {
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
    const approvalBody = {
      status: "APPROVED",
      committee: "UNSC",
      country: "United states of america",
      allocationSlot: "Delegate A",
      notificationRecipient: "one@example.test"
    };
    const approved = await postDecision(approvedRegistration.id, approvalBody);
    assert.equal(approved.statusCode, 200);
    const approvalResult = JSON.parse(approved.body);
    assert.equal(approvalResult.registration.status, "APPROVED");
    assert.equal(approvalResult.registration.notificationStatus, "SENT");
    assert.equal(harness.sentEmails.length, 1);
    assert.equal(harness.sentEmails[0][0], "one@example.test");
    const duplicateApproval = await postDecision(approvedRegistration.id, approvalBody);
    assert.equal(JSON.parse(duplicateApproval.body).unchanged, true);
    assert.equal(harness.sentEmails.length, 1);
    const approvedAfterDecision = harness.registrations().find(
      registration => registration.id === approvedRegistration.id
    );
    assert.equal(approvedAfterDecision.approvedBy, "Secretariat Administrator");
    assert.ok(approvedAfterDecision.approvedAt);
    assert.equal(approvedAfterDecision.responses["Essay Answer"], "Detailed policy paper response 1");

    const additionalApproval = await postDecision(rejectedRegistration.id, {
      status: "APPROVED",
      committee: "UNSC",
      country: "United kingdom",
      allocationSlot: "Delegate A",
      notificationRecipient: "two@example.test"
    });
    assert.equal(additionalApproval.statusCode, 200);
    assert.equal(JSON.parse(additionalApproval.body).registration.status, "APPROVED");

    const rejected = await postDecision(rejectedRegistration.id, { status: "REJECTED" });
    assert.equal(rejected.statusCode, 200);
    assert.equal(JSON.parse(rejected.body).registration.status, "REJECTED");
    assert.ok(harness.registrations().find(
      registration => registration.id === rejectedRegistration.id
    ).rejectedAt);
    assert.ok(harness.auditLog().some(entry => entry.action === "REJECT_REGISTRATION"));
    assert.equal(JSON.parse(rejected.body).registration.notificationStatus, "SENT");
    assert.equal(harness.sentEmails.length, 3);
    assert.equal(harness.sentEmails[2][0], "two@example.test");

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
        assert.equal(details.approved[0].status, "APPROVED");
        assert.equal(details.rejected[0].status, "REJECTED");
        assert.equal(details.approved[0].responses["Delegate name"], "Delegate One");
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

    const publicAvailability = createResponse();
    await availabilityHandler({ method: "GET", headers: {} }, publicAvailability);
    assert.equal(publicAvailability.statusCode, 200);
    assert.equal(publicAvailability.headers["cache-control"], "no-store");
    const committees = JSON.parse(publicAvailability.body);
    assert.equal(committees.find(committee => committee.committee === "UNSC").approved, 1);
    assert.equal(committees.find(committee => committee.committee === "UNSC").available, 19);
    assert.equal("displayedApproved" in committees[0], false);
    const detailsAfterDecisions = createResponse();
    await committeeDetailsHandler({
      method: "GET",
      headers: { cookie: sessionCookie },
      query: { committee: "UNSC" }
    }, detailsAfterDecisions);
    assert.equal(JSON.parse(detailsAfterDecisions.body).approved.length, 1);
    assert.equal(JSON.parse(detailsAfterDecisions.body).rejected.length, 1);
    const approvedBeforeRemoval = harness.registrations().find(
      registration => registration.id === approvedRegistration.id
    );
    assert.equal(approvedBeforeRemoval.status, approvedAfterDecision.status);
    assert.equal(approvedBeforeRemoval.approvedAt, approvedAfterDecision.approvedAt);
    assert.equal(approvedBeforeRemoval.approvedBy, approvedAfterDecision.approvedBy);
    assert.deepEqual(approvedBeforeRemoval.responses, approvedAfterDecision.responses);

    const removeResponse = createResponse();
    await decision({
      method: "POST",
      headers,
      query: { id: approvedRegistration.id },
      body: { action: "removeRegistration", registrationId: approvedRegistration.id }
    }, removeResponse);
    assert.equal(removeResponse.statusCode, 200);
    assert.equal(JSON.parse(removeResponse.body).deleted, true);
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
    assert.equal(harness.formSheet.rows[1][6], "Detailed policy paper response 1");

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
    assert.equal(backendRequests, 16);
  } finally {
    global.fetch = originalFetch;
  }
});
