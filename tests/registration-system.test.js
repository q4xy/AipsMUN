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

function createHarness(options = {}) {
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
    ["Timestamp", "Email Address", "1st Committee Preference", "2nd Committee Preference", "Delegate name"],
    ["2026-10-01 09:00", "one@example.test", "UNSC", "Economic and Social Council", "Delegate One"],
    ["2026-10-01 09:01", "two@example.test", "UNSC", "Economic and Social Council", "Delegate Two"],
    ["2026-10-01 09:02", "three@example.test", "ECOSOC", "UNSC", "Delegate Three"],
    ["2026-10-01 09:03", "four@example.test", "CCC", "IPP", "Delegate Four"],
    ["2026-10-01 09:04", "five@example.test", "CCC", "UNSC", "Delegate Five"]
  ]);
  sheets.set(formSheet.name, formSheet);
  let uuid = 0;
  let lockAcquisitions = 0;
  const projectTriggers = [];
  const sentEmails = [];
  const createdDrafts = [];
  const executionLogs = [];
  const scriptProperties = new Map([
    ["REGISTRATION_BACKEND_TOKEN", "test-only-backend-token"]
  ]);
  const healthEmails = [];
  const context = {
    console: {
      log: (message) => executionLogs.push(String(message)),
      error: (message) => executionLogs.push(String(message))
    },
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
    MailApp: {
      getRemainingDailyQuota: () => 100,
      sendEmail: (message) => {
        if (options.alertFailure) throw new Error(options.alertFailure);
        healthEmails.push(message);
      }
    },
    Session: {
      getEffectiveUser: () => ({ getEmail: () => options.effectiveEmail || "saravanan.1968@zionschool.ac.in" })
    },
    GmailApp: {
      getRemainingDailyQuota: () => 100,
      sendEmail: (...email) => {
        if (options.emailFailure) throw new Error(options.emailFailure);
        sentEmails.push(email);
      },
      createDraft: (to, subject, body, draftOptions) => {
        if (options.draftFailure) throw new Error(options.draftFailure);
        const draft = { to, subject, body, options: draftOptions, id: `draft-${createdDrafts.length + 1}` };
        createdDrafts.push(draft);
        return { getId: () => draft.id };
      }
    },
    LockService: {
      getScriptLock: () => ({
        waitLock: () => { lockAcquisitions += 1; },
        releaseLock: () => {}
      })
    },
    ScriptApp: {
      EventType: { ON_FORM_SUBMIT: "ON_FORM_SUBMIT", CLOCK: "CLOCK" },
      getProjectTriggers: () => projectTriggers.slice(),
      deleteTrigger: (trigger) => {
        const index = projectTriggers.indexOf(trigger);
        if (index >= 0) projectTriggers.splice(index, 1);
      },
      newTrigger: (handler) => {
        let spreadsheet;
        let eventType;
        let intervalMinutes = null;
        return {
          forSpreadsheet(value) {
            spreadsheet = value;
            eventType = "ON_FORM_SUBMIT";
            return this;
          },
          onFormSubmit() { eventType = "ON_FORM_SUBMIT"; return this; },
          timeBased() { eventType = "CLOCK"; return this; },
          everyMinutes(value) { intervalMinutes = value; return this; },
          create() {
            const trigger = {
              getHandlerFunction: () => handler,
              getEventType: () => eventType,
              getTriggerSourceId: () => spreadsheet?.getId() || null,
              getEveryMinutes: () => intervalMinutes
            };
            projectTriggers.push(trigger);
            return trigger;
          }
        };
      }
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
    createdDrafts,
    healthEmails,
    getLockAcquisitions: () => lockAcquisitions,
    triggers: () => projectTriggers,
    executionLogs,
    setScriptProperty(key, value) { scriptProperties.set(key, value); },
    deleteTrigger(handler) {
      const trigger = projectTriggers.find((entry) => entry.getHandlerFunction() === handler);
      if (trigger) context.ScriptApp.deleteTrigger(trigger);
    },
    registrations: () => vm.runInContext(
      'readRegistrationRows_(SpreadsheetApp.getActive().getSheetByName("Registrations"))',
      context
    ),
    auditLog: () => vm.runInContext("getAuditLog_()", context),
    setCapacity(committee, capacity) {
      const config = sheets.get("Config");
      const keyRow = config.rows.findIndex((row) => row[0] === `capacity.${committee}`);
      config.getRange(keyRow + 1, 2).setValues([[capacity]]);
    }
  };
}

test("empty installation reports zero approved registrations and only aggregate data", () => {
  const harness = createHarness();
  const result = harness.post("availability");
  assert.equal(result.ok, true);
  assert.deepEqual(
    result.data.map(({ committee, name, capacity, approved, available, status, progress }) =>
      [committee, name, capacity, approved, available, status, progress]
    ),
    [
      ["UNSC", "United Nations Security Council", 20, 0, 20, "OPEN", 0],
      ["ECOSOC", "Economic and Social Council", 20, 0, 20, "OPEN", 0],
      ["CCC", "Continuous Crisis Committee", 20, 0, 20, "OPEN", 0],
      ["IPJ", "Investigative Print Journalism", 6, 0, 6, "OPEN", 0],
      ["IPP", "International Press Photography", 6, 0, 6, "OPEN", 0]
    ]
  );
  assert.deepEqual(
    Object.keys(result.data[0]).sort(),
    ["approved", "available", "capacity", "committee", "name", "progress", "status"].sort()
  );
});

test("registration sync installs one spreadsheet trigger and safely backfills Form Responses 1", () => {
  const harness = createHarness();
  const headers = harness.formSheet.rows[0].slice().reverse();
  harness.formSheet.rows = [
    headers,
    ...harness.formSheet.rows.slice(1).map((row) =>
      headers.map((header) => row[harness.formSheet.rows[0].indexOf(header)])
    )
  ];

  const installed = harness.context.installRegistrationSync();
  assert.equal(installed.sourceSheet, "Form Responses 1");
  assert.equal(installed.matchingTriggerCount, 1);
  assert.equal(installed.matchingMonitorTriggerCount, 1);
  assert.equal(harness.triggers().find((trigger) =>
    trigger.getHandlerFunction() === "monitorRegistrationSync"
  ).getEveryMinutes(), 5);
  assert.equal(installed.pendingImportCount, 5);
  harness.context.installRegistrationSync();
  assert.equal(harness.triggers().length, 2);

  const backfill = harness.context.syncExistingResponses();
  assert.equal(backfill.examined, 5);
  assert.equal(backfill.imported, 5);
  assert.equal(backfill.alreadyPresent, 0);
  assert.equal(harness.registrations().length, 5);
  assert.ok(harness.registrations().every((registration) => registration.status === "PENDING"));
  assert.equal(harness.registrations()[0].responses["Delegate name"], "Delegate One");
  assert.equal(harness.post("registrations", { status: "PENDING" }).data.registrations.length, 5);

  const repeatedBackfill = harness.context.syncExistingResponses();
  assert.equal(repeatedBackfill.imported, 0);
  assert.equal(repeatedBackfill.alreadyPresent, 5);
  assert.equal(harness.context.verifyRegistrationSync().pendingImportCount, 0);
});

test("school name survives form sync and both authorized registration response shapes", () => {
  const harness = createHarness();
  harness.formSheet.rows[0].push("School Name");
  harness.formSheet.rows[1].push("Alwin International Public School");
  harness.submitRow(2);
  const list = harness.post("registrations", { status: "PENDING" }).data.registrations;
  assert.equal(list.length, 1);
  assert.equal(list[0].responses["School Name"], "Alwin International Public School");
  const detail = harness.post("getRegistration", { id: list[0].id }).data.registration;
  assert.equal(detail.responses["School Name"], "Alwin International Public School");
});

test("system health monitors real sync state, logs safely, and alerts once until recovery", () => {
  const harness = createHarness();
  harness.setScriptProperty("REGISTRATION_HEALTH_ALERT_EMAIL", "admin@example.test");
  harness.context.installRegistrationSync();

  const initial = harness.post("systemHealth");
  assert.equal(initial.ok, true);
  assert.equal(initial.data.overallStatus, "WARNING");
  assert.equal(initial.data.sourceConnection.status, "CONNECTED");
  assert.equal(initial.data.registrationsConnection.status, "CONNECTED");
  assert.equal(initial.data.formSubmitTrigger.status, "HEALTHY");
  assert.equal(initial.data.monitorTrigger.status, "HEALTHY");
  assert.equal(initial.data.totalSourceResponses, 5);
  assert.equal(initial.data.totalSynchronizedRegistrations, 0);
  assert.equal(initial.data.missingRegistrations, 5);
  assert.equal(initial.data.alertConfiguration, "CONFIGURED");
  assert.equal(harness.healthEmails.length, 1);
  harness.context.monitorRegistrationSync();
  assert.equal(harness.healthEmails.length, 1);

  const firstSyncResponse = harness.post("syncNow");
  assert.equal(firstSyncResponse.ok, true);
  const firstSync = firstSyncResponse.data;
  assert.deepEqual(
    [firstSync.examined, firstSync.imported, firstSync.alreadyPresent, firstSync.skipped],
    [5, 5, 0, 0]
  );
  assert.equal(harness.healthEmails.length, 2);
  assert.match(harness.healthEmails[1].subject, /recovered/i);

  const repeatedSync = harness.post("syncNow");
  assert.equal(repeatedSync.ok, true);
  assert.deepEqual(
    [
      repeatedSync.data.imported,
      repeatedSync.data.alreadyPresent,
      repeatedSync.data.skipped
    ],
    [0, 5, 0]
  );
  assert.equal(harness.registrations().length, 5);

  const recovered = harness.post("systemHealth").data;
  assert.equal(recovered.overallStatus, "HEALTHY");
  assert.equal(recovered.totalSourceResponses, 5);
  assert.equal(recovered.totalSynchronizedRegistrations, 5);
  assert.equal(recovered.missingRegistrations, 0);
  assert.ok(recovered.lastSuccessfulSyncAt);
  assert.equal(JSON.stringify(recovered.recentEvents).includes("Delegate One"), false);
  assert.equal(JSON.stringify(recovered.recentEvents).includes("one@example.test"), false);
  assert.equal(harness.healthEmails.length, 2);
});

test("failed System Health recovery records a safe error and can recover once source access returns", () => {
  const harness = createHarness();
  harness.setScriptProperty("REGISTRATION_HEALTH_ALERT_EMAIL", "admin@example.test");
  harness.context.installRegistrationSync();
  const originalGetRange = harness.formSheet.getRange.bind(harness.formSheet);
  harness.formSheet.getRange = () => { throw new Error("private response data must not be logged"); };

  const failed = harness.post("syncNow");
  assert.equal(failed.ok, false);
  assert.match(failed.error, /synchronization failed/i);
  assert.equal(harness.healthEmails.length, 1);
  assert.equal(
    JSON.stringify(harness.context.readHealthEvents_()).includes("private response data"),
    false
  );
  assert.equal(
    harness.context.readHealthState_().lastError.includes("private response data"),
    false
  );

  harness.formSheet.getRange = originalGetRange;
  const recovered = harness.post("syncNow");
  assert.equal(recovered.ok, true);
  assert.equal(recovered.data.imported, 5);
  assert.equal(harness.healthEmails.length, 2);
  assert.match(harness.healthEmails[1].subject, /recovered/i);
});

test("system health detects a missing trigger and deduplicates the unresolved alert", () => {
  const harness = createHarness();
  harness.setScriptProperty("REGISTRATION_HEALTH_ALERT_EMAIL", "admin@example.test");
  harness.context.installRegistrationSync();
  harness.deleteTrigger("onRegistrationFormSubmit");

  const first = harness.post("systemHealth").data;
  assert.equal(first.formSubmitTrigger.status, "FAILED");
  assert.equal(first.overallStatus, "FAILED");
  assert.equal(harness.healthEmails.length, 1);
  harness.context.monitorRegistrationSync();
  assert.equal(harness.healthEmails.length, 1);
});

test("system health detects an overdue five-minute monitor and clears the alert after a successful check", () => {
  const harness = createHarness();
  harness.setScriptProperty("REGISTRATION_HEALTH_ALERT_EMAIL", "admin@example.test");
  harness.context.installRegistrationSync();
  harness.context.syncExistingResponses();
  harness.setScriptProperty(
    "REGISTRATION_HEALTH_MONITOR_CONFIGURED_AT",
    new Date(Date.now() - 11 * 60 * 1000).toISOString()
  );
  harness.setScriptProperty(
    "REGISTRATION_HEALTH_MONITOR_LAST_RUN_AT",
    new Date(Date.now() - 11 * 60 * 1000).toISOString()
  );

  const stale = harness.post("systemHealth").data;
  assert.equal(stale.monitorTrigger.status, "FAILED");
  assert.equal(stale.overallStatus, "FAILED");
  assert.equal(harness.healthEmails.length, 1);

  const recovered = harness.context.monitorRegistrationSync();
  assert.equal(recovered.monitorTrigger.status, "HEALTHY");
  assert.equal(recovered.overallStatus, "HEALTHY");
  assert.equal(harness.healthEmails.length, 2);
  assert.match(harness.healthEmails[1].subject, /recovered/i);
});

test("System Health reports a missing destination without recreating or overwriting its sheet", () => {
  const harness = createHarness();
  harness.context.installRegistrationSync();
  const originalRegistrationsSheet = harness.sheets.get("Registrations");
  harness.sheets.delete("Registrations");

  const health = harness.post("systemHealth").data;
  assert.equal(health.overallStatus, "FAILED");
  assert.equal(health.registrationsConnection.status, "FAILED");
  assert.equal(harness.sheets.has("Registrations"), false);

  const recovery = harness.post("syncNow");
  assert.equal(recovery.ok, false);
  assert.equal(harness.sheets.has("Registrations"), false);
  assert.equal(originalRegistrationsSheet.getLastRow(), 1);
});

test("registration backfill preserves existing decisions, audit history, and allocations", () => {
  const harness = createHarness();
  harness.submitRow(2);
  const existingResponseKey = harness.registrations()[0].responseKey;
  const sheet = harness.sheets.get("Registrations");
  const headerIndex = (header) => sheet.rows[0].indexOf(header);
  const preservedValues = {
    status: "APPROVED",
    approvedAt: "2026-10-02T10:00:00.000Z",
    approvedBy: "Secretariat Administrator",
    auditTrail: '[{"action":"APPROVED"}]',
    allocatedCountry: "India",
    allocationSlot: "Delegate A",
    notificationStatus: "SENT"
  };
  Object.entries(preservedValues).forEach(([header, value]) => {
    sheet.rows[1][headerIndex(header)] = value;
  });

  const summary = harness.context.syncExistingResponses();
  assert.equal(summary.imported, 4);
  assert.equal(harness.registrations().length, 5);
  const existing = harness.registrations().find((registration) =>
    registration.responseKey === existingResponseKey
  );
  Object.entries(preservedValues).forEach(([key, value]) => {
    assert.deepEqual(existing[key], key === "auditTrail" ? JSON.parse(value) : value);
  });
  assert.equal(harness.registrations().filter((registration) =>
    registration.status === "PENDING"
  ).length, 4);
});

test("form submit row 20 imports despite a stale row-number responseKey and remains idempotent", () => {
  const harness = createHarness();
  const registrationSheet = harness.sheets.get("Registrations");
  const registrationHeaders = registrationSheet.rows[0];
  const oldResponse = {
    Timestamp: "2026-10-10 10:10",
    "Email Address": "previous@example.test",
    "1st Committee Preference": "UNSC",
    "2nd Committee Preference": "ECOSOC",
    "Delegate name": "Previous Delegate"
  };
  const existingRegistration = registrationHeaders.map((header) => ({
    id: "00000000-0000-4000-8000-000000000099",
    responseKey: "test-spreadsheet:42:20",
    submittedAt: oldResponse.Timestamp,
    committee: "UNSC",
    responseJson: JSON.stringify(oldResponse),
    status: "APPROVED",
    approvedAt: "2026-10-10T10:20:00.000Z",
    approvedBy: "Secretariat Administrator",
    auditTrail: "[]",
    allocatedCountry: "India",
    allocationSlot: "Delegate A"
  }[header] || ""));
  registrationSheet.appendRow(existingRegistration);

  while (harness.formSheet.rows.length < 19) {
    harness.formSheet.rows.push(["", "", "", "", ""]);
  }
  const submittedResponse = [
    "2026-11-02 22:00",
    "new@example.test",
    "IPP",
    "IPJ",
    "New Delegate"
  ];
  harness.formSheet.rows.push(submittedResponse);

  harness.submitRow(20);
  const imported = harness.registrations().find((registration) =>
    registration.responses["Delegate name"] === "New Delegate"
  );
  assert.ok(imported);
  assert.equal(imported.status, "PENDING");
  assert.notEqual(imported.responseKey, "test-spreadsheet:42:20");
  assert.equal(harness.registrations().length, 2);

  harness.submitRow(20);
  assert.equal(harness.registrations().length, 2);
  assert.equal(
    harness.registrations().filter((registration) =>
      registration.responses["Delegate name"] === "New Delegate"
    ).length,
    1
  );
  const skipLog = harness.executionLogs
    .map((entry) => {
      try { return JSON.parse(entry); } catch { return null; }
    })
    .find((entry) => entry?.event === "registration_sync_skipped" && entry.row === 20);
  assert.equal(skipLog.reason, "duplicate_response_key");
  assert.deepEqual(skipLog.sourceHeaders, [
    "Timestamp",
    "Email Address",
    "1st Committee Preference",
    "2nd Committee Preference",
    "Delegate name"
  ]);
  assert.equal(JSON.stringify(skipLog).includes("New Delegate"), false);
});

test("country matrix matches workbook countries and supports multiple delegates per country", () => {
  const harness = createHarness();
  const matrix = harness.post("registrations", { status: "ALL" }).data.countryMatrix;
  assert.deepEqual(matrix.map(item => [item.committee, item.countries.length]), [
    ["ECOSOC", 26],
    ["UNSC", 18],
    ["CCC", 20]
  ]);
  assert.deepEqual(
    matrix.find(item => item.committee === "ECOSOC").countries.map(item => item.country),
    [
      "South Africa", "Nigeria", "Kenya", "Egypt", "Rwanda", "Ethiopia", "India",
      "China", "Japan", "Singapore", "South Korea", "Indonesia", "Bangladesh",
      "Saudi Arabia", "Brazil", "Mexico", "Colombia", "Argentina", "North Korea",
      "United states of America", "Germany", "United Kingdom", "France", "Estonia",
      "Russian Federation", "Turkey"
    ]
  );
  assert.deepEqual(
    matrix.find(item => item.committee === "UNSC").countries.map(item => item.country),
    [
      "United states of america", "United kingdom", "France", "Russian Federation",
      "China", "Iran", "Saudi Arabia", "Pakistan", "India", "Bahrain", "Egypt",
      "Turkiye", "Japan", "Germany", "United arab emirates", "Israel", "Qatar",
      "South Africa"
    ]
  );
  assert.deepEqual(
    matrix.find(item => item.committee === "UNSC").countries[0].slots.map(slot => slot.slot),
    ["Delegate A", "Delegate B"]
  );
  assert.deepEqual(
    matrix.find(item => item.committee === "ECOSOC").countries[0].slots.map(slot => slot.slot),
    ["Delegate", "Delegate 2"]
  );
  assert.deepEqual(
    matrix.find(item => item.committee === "CCC").countries[0].slots.map(slot => slot.slot),
    ["Delegate", "Delegate 2"]
  );
  assert.deepEqual(
    matrix.find(item => item.committee === "CCC").countries.map(item => item.country),
    [
      "United States", "China", "Russia", "United kingdom", "France", "India",
      "Brazil", "Indonesia", "Thailand", "Australia", "South Africa", "Ethiopia",
      "Egypt", "Somalia", "Kenya", "Iraq", "Gautemala", "Hondurus",
      "El salvador", "Nicaragua"
    ]
  );
  assert.ok(matrix.every(committee =>
    committee.countries.every(country =>
      country.status === "AVAILABLE" &&
      country.slots.every(slot => slot.status === "AVAILABLE")
    )
  ));
});

test("existing country matrices gain a second delegate slot without overwriting states", () => {
  const harness = createHarness();
  const config = harness.sheets.get("Config");
  const ecosocRow = config.rows.findIndex(row => row[0] === "countryMatrix.ECOSOC");
  const cccRow = config.rows.findIndex(row => row[0] === "countryMatrix.CCC");
  const existingMatrix = JSON.parse(config.rows[ecosocRow][1])
    .filter(country => country.country !== "North Korea");
  existingMatrix.forEach(country => { country.slots = country.slots.slice(0, 1); });
  existingMatrix[0].slots[0].status = "RESERVED";
  config.getRange(ecosocRow + 1, 2).setValues([[JSON.stringify(existingMatrix)]]);
  config.getRange(cccRow + 1, 2).setValues([["[]"]]);

  harness.context.ensureSchema_();
  const savedEcosoc = JSON.parse(config.rows[ecosocRow][1]);
  const savedUnsc = JSON.parse(config.rows.find(row =>
    row[0] === "countryMatrix.UNSC")[1]);
  const savedCcc = JSON.parse(config.rows[cccRow][1]);
  const view = harness.post("registrations", { status: "ALL" }).data.countryMatrix;
  assert.deepEqual(
    [savedEcosoc.length, JSON.parse(config.rows.find(row =>
      row[0] === "countryMatrix.UNSC")[1]).length, savedCcc.length],
    [26, 18, 20]
  );
  assert.equal(savedEcosoc.filter(country => country.country === "North Korea").length, 1);
  assert.equal(savedEcosoc[0].slots[0].status, "RESERVED");
  assert.deepEqual(savedEcosoc[0].slots.map(slot => [slot.slot, slot.status]), [
    ["Delegate", "RESERVED"],
    ["Delegate 2", "AVAILABLE"]
  ]);
  assert.equal(savedUnsc[0].slots.length, 2);
  assert.equal(savedCcc[0].slots.length, 2);
  assert.equal(
    view.find(committee => committee.committee === "ECOSOC")
      .countries.find(country => country.country === "North Korea").status,
    "AVAILABLE"
  );
  assert.equal(
    view.find(committee => committee.committee === "ECOSOC").countries[0].status,
    "AVAILABLE"
  );
  assert.equal(view.find(committee => committee.committee === "CCC").countries.length, 20);
});

test("the same ECOSOC or CCC country can be assigned to two delegates", () => {
  for (const committee of ["ECOSOC", "CCC"]) {
    const harness = createHarness();
    [2, 3, 4].forEach(harness.submitRow);
    const [first, second, third] = harness.registrations();

    for (const [registration, allocationSlot] of [
      [first, "Delegate"],
      [second, "Delegate 2"]
    ]) {
      const result = harness.post("decide", {
        id: registration.id,
        status: "APPROVED",
        committee,
        country: "India",
        allocationSlot,
        actor: "Admin"
      });
      assert.equal(result.ok, true);
    }

    assert.equal(harness.sentEmails.length, 2);
    const repeatedSlot = harness.post("decide", {
      id: third.id,
      status: "APPROVED",
      committee,
      country: "India",
      allocationSlot: "Delegate",
      actor: "Admin"
    });
    assert.equal(repeatedSlot.ok, false);
    assert.equal(repeatedSlot.code, 409);

    const country = harness.post("registrations", { status: "ALL" }).data.countryMatrix
      .find(item => item.committee === committee).countries.find(item => item.country === "India");
    assert.deepEqual(country.slots.map(slot => slot.status), ["ALLOTTED", "ALLOTTED"]);
    assert.deepEqual(country.slots.map(slot => slot.delegateName), ["Delegate One", "Delegate Two"]);
    assert.equal(country.status, "ALLOTTED");
  }
});

test("country allocation preserves reserved states and rejects reserved countries", () => {
  const harness = createHarness();
  harness.submitRow(2);
  const config = harness.sheets.get("Config");
  const keyRow = config.rows.findIndex(row => row[0] === "countryMatrix.UNSC");
  const matrix = JSON.parse(config.rows[keyRow][1]);
  matrix[0].slots[0].status = "RESERVED";
  config.getRange(keyRow + 1, 2).setValues([[JSON.stringify(matrix)]]);

  const visible = harness.post("registrations", { status: "PENDING" }).data.countryMatrix;
  const reserved = visible.find(item => item.committee === "UNSC").countries[0];
  assert.equal(reserved.country, "United states of america");
  assert.equal(reserved.slots[0].status, "RESERVED");
  assert.equal(reserved.slots[1].status, "AVAILABLE");

  const result = harness.post("decide", {
    id: harness.registrations()[0].id,
    status: "APPROVED",
    committee: "UNSC",
    country: "United states of america",
    allocationSlot: "Delegate A",
    actor: "Admin"
  });
  assert.equal(result.ok, false);
  assert.equal(result.code, 409);
  assert.equal(harness.registrations()[0].status, "PENDING");
});

test("country allocation releases stale ALLOTTED matrix slots when approval is reset to pending", () => {
  const harness = createHarness();
  harness.submitRow(2);
  const registration = harness.registrations()[0];
  const approval = harness.post("decide", {
    id: registration.id,
    status: "APPROVED",
    committee: "UNSC",
    country: "France",
    allocationSlot: "Delegate A",
    actor: "Admin"
  });
  assert.equal(approval.ok, true);

  const config = harness.sheets.get("Config");
  const keyRow = config.rows.findIndex(row => row[0] === "countryMatrix.UNSC");
  const matrix = JSON.parse(config.rows[keyRow][1]);
  const france = matrix.find(country => country.country === "France");
  france.slots[0].status = "ALLOTTED";
  config.getRange(keyRow + 1, 2).setValues([[JSON.stringify(matrix)]]);

  const reset = harness.post("decide", {
    id: registration.id,
    status: "PENDING",
    actor: "Admin"
  });
  assert.equal(reset.ok, true);
  const country = harness.post("registrations", { status: "PENDING" }).data.countryMatrix
    .find(item => item.committee === "UNSC").countries.find(item => item.country === "France");
  assert.equal(country.slots[0].status, "AVAILABLE");
  assert.equal(country.slots[0].delegateName, "");
  assert.equal(country.slots[1].status, "AVAILABLE");
});

test("reapproval with a new country replaces only that delegate's old allocation and emails the new one", () => {
  const harness = createHarness();
  harness.submitRow(2);
  harness.submitRow(3);
  const [movingDelegate, existingDelegate] = harness.registrations();

  for (const [registration, allocationSlot] of [
    [movingDelegate, "Delegate A"],
    [existingDelegate, "Delegate B"]
  ]) {
    const result = harness.post("decide", {
      id: registration.id,
      status: "APPROVED",
      committee: "UNSC",
      country: "India",
      allocationSlot,
      actor: "Admin"
    });
    assert.equal(result.ok, true);
  }

  const reset = harness.post("decide", {
    id: movingDelegate.id,
    status: "PENDING",
    actor: "Admin"
  });
  assert.equal(reset.ok, true);
  assert.equal(reset.data.registration.allocatedCountry, "");
  assert.equal(reset.data.registration.allocationSlot, "");
  assert.equal(reset.data.registration.allocationCommittee, "");

  const reapproved = harness.post("decide", {
    id: movingDelegate.id,
    status: "APPROVED",
    committee: "UNSC",
    country: "France",
    allocationSlot: "Delegate A",
    actor: "Admin"
  });
  assert.equal(reapproved.ok, true);
  assert.equal(reapproved.data.registration.allocatedCountry, "France");
  assert.equal(reapproved.data.registration.allocationSlot, "Delegate A");
  assert.equal(reapproved.data.registration.notificationStatus, "SENT");
  assert.match(harness.sentEmails[2][2], /France/);
  assert.match(harness.sentEmails[2][3].htmlBody, /France/);
  assert.equal(harness.sentEmails[2][0], "one@example.test");

  const matrix = harness.post("registrations", { status: "ALL" }).data.countryMatrix
    .find(item => item.committee === "UNSC").countries;
  const india = matrix.find(country => country.country === "India");
  const france = matrix.find(country => country.country === "France");
  assert.equal(india.status, "ALLOTTED");
  assert.deepEqual(india.slots.map(slot => slot.status), ["AVAILABLE", "ALLOTTED"]);
  assert.equal(india.slots[1].delegateName, "Delegate Two");
  assert.deepEqual(france.slots.map(slot => slot.status), ["ALLOTTED", "AVAILABLE"]);
  assert.equal(france.slots[0].delegateName, "Delegate One");
});

test("UNSC country can be allotted once to Delegate A and once to Delegate B, but not twice to one slot", () => {
  const harness = createHarness();
  [2, 3, 4].forEach(harness.submitRow);
  const [first, second, third] = harness.registrations();

  for (const [registration, allocationSlot] of [
    [first, "Delegate A"],
    [second, "Delegate B"]
  ]) {
    const result = harness.post("decide", {
      id: registration.id,
      status: "APPROVED",
      committee: "UNSC",
      country: "France",
      allocationSlot,
      actor: "Admin"
    });
    assert.equal(result.ok, true);
  }

  const repeatedSlot = harness.post("decide", {
    id: third.id,
    status: "APPROVED",
    committee: "UNSC",
    country: "France",
    allocationSlot: "Delegate A",
    actor: "Admin"
  });
  assert.equal(repeatedSlot.ok, false);
  assert.equal(repeatedSlot.code, 409);
  const country = harness.post("registrations", { status: "ALL" }).data.countryMatrix
    .find(item => item.committee === "UNSC").countries.find(item => item.country === "France");
  assert.deepEqual(country.slots.map(slot => slot.status), ["ALLOTTED", "ALLOTTED"]);
});

test("a country from another committee matrix is assigned, tracked, and emailed accurately", () => {
  const harness = createHarness();
  harness.submitRow(2);
  const registration = harness.registrations()[0];

  const result = harness.post("decide", {
    id: registration.id,
    status: "APPROVED",
    committee: "CCC",
    country: "India",
    allocationSlot: "Delegate",
    allocationCommittee: "ECOSOC",
    actor: "Admin"
  });

  assert.equal(result.ok, true);
  assert.equal(result.data.registration.committee, "CCC");
  assert.equal(result.data.registration.allocatedCountry, "India");
  assert.equal(result.data.registration.allocationSlot, "Delegate");
  assert.equal(result.data.registration.allocationCommittee, "ECOSOC");
  assert.match(harness.sentEmails[0][2], /COMMITTEE: Continuous Crisis Committee/);
  assert.match(harness.sentEmails[0][2], /ALLOCATED COUNTRY: India/);
  assert.match(harness.sentEmails[0][2], /DELEGATE SLOT: Delegate/);
  assert.match(harness.sentEmails[0][3].htmlBody, /Continuous Crisis Committee/);
  assert.match(harness.sentEmails[0][3].htmlBody, /India/);
  assert.match(harness.sentEmails[0][3].htmlBody, /Delegate Slot/);

  const matrix = harness.post("registrations", { status: "ALL" }).data.countryMatrix;
  assert.equal(
    matrix.find(item => item.committee === "ECOSOC")
      .countries.find(country => country.country === "India").slots[0].status,
    "ALLOTTED"
  );
  assert.equal(
    matrix.find(item => item.committee === "CCC")
      .countries.find(country => country.country === "India").slots[0].status,
    "AVAILABLE"
  );

  const manualHarness = createHarness();
  manualHarness.submitRow(2);
  const manualRegistration = manualHarness.registrations()[0];
  const manualResult = manualHarness.post("decide", {
    id: manualRegistration.id,
    status: "APPROVED",
    committee: "CCC",
    country: "Nigeria",
    allocationSlot: "Delegate",
    allocationCommittee: "ECOSOC",
    notificationMethod: "MANUAL",
    actor: "Admin"
  });
  assert.equal(manualResult.ok, true);
  assert.equal(manualResult.data.registration.allocationCommittee, "ECOSOC");
  assert.match(manualResult.data.manualEmail.body, /COMMITTEE: Continuous Crisis Committee/);
  assert.match(manualResult.data.manualEmail.body, /ALLOCATED COUNTRY: Nigeria/);
  assert.match(manualResult.data.manualEmail.htmlBody, /Nigeria/);
  assert.equal(manualHarness.sentEmails.length, 0);
});

test("schema upgrade migrates legacy UNSC and IPJ defaults to the current capacities", () => {
  const harness = createHarness();
  const config = harness.sheets.get("Config");
  const unscCapacityRow = config.rows.findIndex(row => row[0] === "capacity.UNSC");
  const ipjCapacityRow = config.rows.findIndex(row => row[0] === "capacity.IPJ");
  config.getRange(unscCapacityRow + 1, 2).setValues([[30]]);
  config.getRange(ipjCapacityRow + 1, 2).setValues([[10]]);

  harness.context.ensureSchema_();

  assert.equal(config.rows[unscCapacityRow][1], 20);
  assert.equal(config.rows[ipjCapacityRow][1], 6);
  const availability = harness.post("availability").data;
  assert.equal(availability.find(item => item.committee === "UNSC").capacity, 20);
  assert.equal(availability.find(item => item.committee === "UNSC").available, 20);
  assert.equal(availability.find(item => item.committee === "IPJ").capacity, 6);
  assert.equal(availability.find(item => item.committee === "IPJ").available, 6);
  assert.equal(availability.find(item => item.committee === "IPP").capacity, 6);
});

test("legacy spreadsheet registration headers are upgraded without changing existing records", () => {
  const harness = createHarness();
  harness.submitRow(2);
  const spreadsheet = harness.sheets.get("Registrations");
  spreadsheet.rows[0][11] = "";
  spreadsheet.rows[0][12] = "";

  harness.context.ensureSchema_();

  assert.equal(spreadsheet.rows[0][11], "deletedAt");
  assert.equal(spreadsheet.rows[0][12], "deletedBy");
  assert.equal(spreadsheet.rows[0][13], "notificationStatus");
  assert.equal(spreadsheet.rows[0][14], "notificationAt");
  assert.equal(spreadsheet.rows[0][15], "notificationError");
  assert.equal(spreadsheet.rows[0][16], "allocatedCountry");
  assert.equal(spreadsheet.rows[0][17], "allocationSlot");
  assert.equal(spreadsheet.rows[0][18], "allocationCommittee");
  assert.equal(harness.registrations()[0].id, "00000000-0000-4000-8000-000000000001");
  assert.equal(harness.registrations()[0].responses["Delegate name"], "Delegate One");
});

test("approval notification sends one premium email and persists SENT", () => {
  const executingAccount = "authorized-gmail-account@example.test";
  const harness = createHarness({ effectiveEmail: executingAccount });
  harness.submitRow(2);
  const registration = harness.registrations()[0];

  const approved = harness.post("decide", {
    id: registration.id,
    status: "APPROVED",
    committee: "UNSC",
    country: "United states of america",
    allocationSlot: "Delegate A",
    notificationRecipient: "alternate@example.test",
    actor: "Secretariat Administrator"
  });
  const repeated = harness.post("decide", {
    id: registration.id,
    status: "APPROVED",
    committee: "UNSC",
    country: "United states of america",
    allocationSlot: "Delegate A",
    actor: "Secretariat Administrator"
  });

  assert.equal(approved.data.registration.notificationStatus, "SENT");
  assert.ok(approved.data.registration.notificationAt);
  assert.equal(approved.data.registration.notificationError, "");
  assert.equal(repeated.data.unchanged, true);
  assert.equal(harness.sentEmails.length, 1);
  assert.equal(harness.sentEmails[0][0], "alternate@example.test");
  assert.equal(harness.sentEmails[0][1],
    "AIPS MUN 2026 | Registration Approval Confirmation");
  assert.match(harness.sentEmails[0][2], /ALLOCATED COUNTRY: United states of america/);
  assert.match(harness.sentEmails[0][2], /UNSC Role: Delegate A/);
  assert.match(harness.sentEmails[0][3].htmlBody, />APPROVED</);
  assert.match(harness.sentEmails[0][3].htmlBody, /United Nations Security Council/);
  assert.match(harness.sentEmails[0][3].htmlBody, /United states of america/);
  assert.match(harness.sentEmails[0][3].htmlBody, /Delegate A/);
  assert.match(harness.sentEmails[0][3].htmlBody, /Allocated Country/);
  assert.match(harness.sentEmails[0][2], /Saravanan\nChief Communication Officer & Web OPS\nAIPS MUN 2026 Secretariat\nsaravanan\.1968@zionschool\.ac\.in$/);
  assert.match(harness.sentEmails[0][3].htmlBody, /Saravanan[\s\S]*Chief Communication Officer &amp; Web OPS[\s\S]*AIPS MUN 2026 Secretariat[\s\S]*<a href="mailto:saravanan\.1968@zionschool\.ac\.in"[^>]*>saravanan\.1968@zionschool\.ac\.in<\/a>/);
  assert.doesNotMatch(harness.sentEmails[0][2], /Phone:|98408 57390/);
  assert.doesNotMatch(harness.sentEmails[0][3].htmlBody, /Phone:|98408 57390/);
  assert.equal(approved.data.registration.committee, "UNSC");
  assert.equal(harness.registrations()[0].committee, "UNSC");
  assert.equal(harness.registrations()[0].allocatedCountry, "United states of america");
  assert.equal(harness.registrations()[0].allocationSlot, "Delegate A");
  assert.equal(harness.registrations()[0].allocationCommittee, "UNSC");
  assert.match(harness.sentEmails[0][3].htmlBody, /00000000-0000-4000-8000-000000000001/);
  assert.match(harness.sentEmails[0][3].htmlBody, /background-color:#080d18/);
  assert.match(harness.sentEmails[0][3].htmlBody, /COMMITTEE ASSIGNMENT/);
  assert.match(harness.sentEmails[0][3].htmlBody, /Allocated Country/);
  assert.match(harness.sentEmails[0][3].htmlBody, /<table role="presentation"/);
  assert.match(harness.sentEmails[0][3].htmlBody, /style="[^"]*color:/);
  assert.equal(harness.sentEmails[0][3].name, "AIPS MUN 2026 Secretariat");
  assert.equal(harness.sentEmails[0][3].from, undefined);
  assert.ok(harness.auditLog().some(entry => entry.action === "EMAIL_NOTIFICATION_SENT"));
  const persisted = harness.registrations()[0];
  assert.equal(persisted.notificationStatus, "SENT");
  assert.ok(persisted.notificationAt);
  assert.match(
    harness.auditLog().find(entry => entry.action === "EMAIL_NOTIFICATION_SENT").details,
    new RegExp("from the Apps Script execution account " + executingAccount + "; recipient delivery is not confirmed")
  );
});

test("manual slot confirmation emails an unregistered delegate with the approval template", () => {
  const harness = createHarness();
  const before = harness.registrations();
  const result = harness.post("sendManualConfirmation", {
    name: "Manual Delegate",
    email: "manual@example.test",
    committee: "CCC",
    country: "India",
    actor: "Secretariat Administrator"
  });

  assert.equal(result.ok, true);
  assert.deepEqual(result.data, {
    sent: true,
    recipient: "manual@example.test",
    name: "Manual Delegate",
    committee: "CCC",
    country: "India",
    allocationSlot: "Delegate"
  });
  assert.equal(harness.sentEmails.length, 1);
  assert.equal(harness.sentEmails[0][0], "manual@example.test");
  assert.equal(harness.sentEmails[0][1], "AIPS MUN 2026 | Registration Approval Confirmation");
  assert.match(harness.sentEmails[0][2], /AIPS MUN 2026 \| Participation Confirmed/);
  assert.match(harness.sentEmails[0][2], /Dear Manual Delegate,/);
  assert.match(harness.sentEmails[0][2], /COMMITTEE: Continuous Crisis Committee/);
  assert.match(harness.sentEmails[0][2], /ALLOCATED COUNTRY: India/);
  assert.match(harness.sentEmails[0][2], /DELEGATE SLOT: Delegate/);
  assert.match(harness.sentEmails[0][3].htmlBody, /India/);
  assert.equal(harness.registrations().length, before.length + 1);
  assert.equal(harness.registrations().at(-1).status, "APPROVED");
  assert.equal(harness.registrations().at(-1).notificationStatus, "SENT");
  const country = harness.post("registrations", { status: "ALL" }).data.countryMatrix
    .find(item => item.committee === "CCC").countries.find(item => item.country === "India");
  assert.equal(country.slots[0].status, "ALLOTTED");
  assert.equal(country.slots[0].delegateName, "Manual Delegate");
  assert.ok(harness.auditLog().some(entry =>
    entry.action === "MANUAL_DELEGATE_CONFIRMATION_SENT" &&
    /manual@example\.test/.test(entry.details)
  ));

  const invalidCountry = harness.post("sendManualConfirmation", {
    name: "Manual Delegate",
    email: "invalid-country@example.test",
    committee: "UNSC",
    country: "Not a configured country",
    actor: "Secretariat Administrator"
  });
  assert.equal(invalidCountry.ok, false);
  assert.equal(invalidCountry.code, 400);
  assert.equal(harness.sentEmails.length, 1);

  const failedHarness = createHarness({ emailFailure: "Mail service unavailable." });
  const failed = failedHarness.post("sendManualConfirmation", {
    name: "Unsent Delegate",
    email: "unsent@example.test",
    committee: "UNSC",
    country: "India",
    actor: "Secretariat Administrator"
  });
  assert.equal(failed.ok, false);
  assert.equal(failed.code, 502);
  assert.equal(failedHarness.registrations().length, 0);
});

test("manual confirmation supports IPJ and IPP without country allocation", () => {
  const harness = createHarness();

  for (const [index, committee] of ["IPJ", "IPP"].entries()) {
    const result = harness.post("sendManualConfirmation", {
      name: "Manual Delegate",
      email: `manual${index}@example.test`,
      committee,
      country: "",
      actor: "Secretariat Administrator"
    });

    assert.equal(result.ok, true);
    assert.equal(result.data.committee, committee);
    assert.equal(result.data.country, "");
    assert.match(harness.sentEmails[index][2], /COMMITTEE ASSIGNMENT/);
    assert.match(
      harness.sentEmails[index][2],
      new RegExp(committee === "IPJ"
        ? "Investigative Print Journalism"
        : "International Press Photography")
    );
    assert.doesNotMatch(harness.sentEmails[index][2], /ALLOCATED COUNTRY:/);
  }
  assert.equal(harness.registrations().length, 2);
  assert.ok(harness.registrations().every(registration =>
    registration.status === "APPROVED" && !registration.allocatedCountry
  ));

  const countryForIpj = harness.post("sendManualConfirmation", {
    name: "Manual Delegate",
    email: "manual@example.test",
    committee: "IPJ",
    country: "India",
    actor: "Secretariat Administrator"
  });
  assert.equal(countryForIpj.ok, false);
  assert.equal(countryForIpj.code, 400);
  assert.equal(harness.sentEmails.length, 2);
});

test("backfill imports successful manual confirmation audits into available slots without replacing delegates", () => {
  const harness = createHarness();
  harness.submitRow(2);
  const existing = harness.registrations()[0];
  assert.equal(harness.post("decide", {
    id: existing.id,
    status: "APPROVED",
    committee: "UNSC",
    country: "India",
    allocationSlot: "Delegate A",
    actor: "Admin"
  }).ok, true);

  const audit = (email, name, committee, country, row) =>
    harness.context.recordAuditLogEntry_({
      timestamp: `2026-10-02T10:0${row}:00.000Z`,
      actor: "Admin",
      action: "MANUAL_DELEGATE_CONFIRMATION_SENT",
      details: `Manual slot confirmation sent to ${email} for ${name} (${committee}${country ? ` / ${country}` : ""}). Gmail accepted the send request; recipient delivery is not confirmed. Apps Script execution account: admin@example.test`
    });
  audit("one@example.test", "Delegate One", "UNSC", "India", 1);
  audit("manual-two@example.test", "Manual Two", "UNSC", "India", 2);
  audit("manual-photo@example.test", "Manual Photo", "IPP", "", 3);
  audit("manual-failed@example.test", "Invalid", "UNSC", "not a country", 4);

  const result = harness.post("backfillManualConfirmations", { actor: "Importer" });
  assert.equal(result.ok, true);
  assert.deepEqual(result.data, {
    imported: 2,
    skippedExisting: 1,
    skippedUnavailable: 1,
    skippedInvalid: 0
  });
  const registrations = harness.registrations();
  assert.equal(registrations.length, 3);
  assert.equal(registrations[0].id, existing.id);
  assert.equal(registrations[0].allocatedCountry, "India");
  const imported = registrations.find(registration =>
    registration.responses["Email Address"] === "manual-two@example.test"
  );
  assert.equal(imported.status, "APPROVED");
  assert.equal(imported.allocatedCountry, "India");
  assert.equal(imported.allocationSlot, "Delegate B");
  assert.equal(imported.notificationStatus, "SENT");
  assert.equal(harness.post("registrations", { status: "ALL" }).data.countryMatrix
    .find(item => item.committee === "UNSC").countries
    .find(country => country.country === "India").slots[1].delegateName, "Manual Two");

  const repeated = harness.post("backfillManualConfirmations", { actor: "Importer" });
  assert.equal(repeated.ok, true);
  assert.equal(repeated.data.imported, 0);
  assert.equal(repeated.data.skippedExisting, 3);
  assert.equal(harness.registrations().length, 3);
});

test("green workbook email-sent rows sync as approved allocations and are idempotent", () => {
  const harness = createHarness();
  const first = harness.post("syncWorkbookGreenApprovals", { actor: "Importer" });
  assert.equal(first.ok, true);
  assert.deepEqual(first.data, {
    imported: 23,
    updated: 0,
    unchanged: 0,
    skippedMissingEmail: 1,
    skippedUnavailable: 0,
    skippedInvalid: 0,
    duplicatesArchived: 0
  });
  assert.equal(harness.sentEmails.length, 0);

  const registrations = harness.registrations();
  assert.equal(registrations.length, 23);
  assert.ok(registrations.every(registration =>
    registration.status === "APPROVED" && registration.notificationStatus === "SENT"
  ));
  const southAfrica = harness.post("registrations", { status: "ALL" }).data.countryMatrix
    .find(item => item.committee === "UNSC").countries
    .find(country => country.country === "South Africa");
  assert.equal(southAfrica.slots[0].status, "ALLOTTED");
  assert.equal(southAfrica.slots[0].delegateName, "K INIYAN SHREEKAR");
  const russia = registrations.find(registration =>
    registration.responses["Email Address"] === "tarunvinayn.20111042@zionschool.ac.in"
  );
  assert.equal(russia.allocatedCountry, "Russian Federation");
  const usa = registrations.find(registration =>
    registration.responses["Email Address"] === "viswalekshmi.2182@zionschool.ac.in"
  );
  assert.equal(usa.allocatedCountry, "United states of america");

  const repeated = harness.post("syncWorkbookGreenApprovals", { actor: "Importer" });
  assert.equal(repeated.ok, true);
  assert.deepEqual(repeated.data, {
    imported: 0,
    updated: 0,
    unchanged: 23,
    skippedMissingEmail: 1,
    skippedUnavailable: 0,
    skippedInvalid: 0,
    duplicatesArchived: 0
  });
  assert.equal(harness.registrations().length, 23);
  assert.equal(harness.sentEmails.length, 0);
});

test("workbook sync archives exact same-day approved duplicates without deleting their rows", () => {
  const harness = createHarness();
  harness.post("syncWorkbookGreenApprovals", { actor: "Importer" });
  const sheet = harness.sheets.get("Registrations");
  const original = sheet.rows[1].slice();
  original[0] = "00000000-0000-4000-8000-999999999999";
  original[1] = "duplicate-response-key";
  sheet.appendRow(original);

  const result = harness.post("syncWorkbookGreenApprovals", { actor: "Importer" });
  assert.equal(result.ok, true);
  assert.equal(result.data.duplicatesArchived, 1);
  assert.equal(result.data.imported, 0);
  assert.equal(result.data.skippedInvalid, 0);
  const allRows = harness.registrations();
  assert.equal(allRows.length, 24);
  assert.equal(allRows.filter(registration => !registration.deletedAt).length, 23);
  assert.equal(allRows.filter(registration => registration.deletedAt).length, 1);
  const dashboard = harness.post("registrations", { status: "APPROVED" });
  assert.equal(dashboard.data.registrations.length, 23);
  assert.equal(dashboard.data.approved, 23);
  assert.equal(harness.sheets.get("Registrations").getLastRow(), 25);
});

test("green workbook sync updates a matching registration without replacing its response or ID", () => {
  const harness = createHarness();
  harness.submitRow(2);
  const configRow = harness.sheets.get("Registrations").rows[1];
  const responses = JSON.parse(configRow[4]);
  responses["Email Address"] = "iniyanshreekar.1556@zionschool.ac.in";
  responses["Phone Number"] = "preserve-this-response";
  configRow[4] = JSON.stringify(responses);
  const originalId = configRow[0];

  const result = harness.post("syncWorkbookGreenApprovals", { actor: "Importer" });
  assert.equal(result.ok, true);
  assert.equal(result.data.updated, 1);
  const updated = harness.registrations().find(registration => registration.id === originalId);
  assert.equal(updated.status, "APPROVED");
  assert.equal(updated.committee, "UNSC");
  assert.equal(updated.allocatedCountry, "South Africa");
  assert.equal(updated.responses["Delegate name"], "K INIYAN SHREEKAR");
  assert.equal(updated.responses["Phone Number"], "preserve-this-response");
});

test("clearing country slots preserves registrations and sync restores workbook assignments", () => {
  const harness = createHarness();
  harness.post("syncWorkbookGreenApprovals", { actor: "Importer" });
  const before = harness.registrations();
  const firstId = before[0].id;
  const firstResponses = JSON.stringify(before[0].responses);

  const cleared = harness.post("clearCountrySlots", { actor: "Importer" });
  assert.equal(cleared.ok, true);
  assert.equal(cleared.data.cleared, 19);
  const afterClear = harness.registrations();
  assert.equal(afterClear.length, before.length);
  assert.ok(afterClear.every(registration => registration.status === "APPROVED"));
  assert.ok(afterClear.every(registration =>
    !registration.allocatedCountry &&
    !registration.allocationSlot &&
    !registration.allocationCommittee
  ));
  assert.equal(afterClear[0].id, firstId);
  assert.equal(JSON.stringify(afterClear[0].responses), firstResponses);
  assert.equal(harness.post("registrations", { status: "ALL" }).data.approved, 23);
  assert.equal(harness.auditLog()[0].action, "COUNTRY_SLOTS_CLEARED");

  const synced = harness.post("syncWorkbookGreenApprovals", { actor: "Importer" });
  assert.equal(synced.ok, true);
  assert.equal(synced.data.updated, 19);
  assert.equal(synced.data.unchanged, 4);
  assert.equal(synced.data.imported, 0);
  assert.ok(harness.registrations().every(registration =>
    registration.status === "APPROVED" &&
    (registration.committee === "IPJ" || registration.committee === "IPP" ||
      Boolean(registration.allocatedCountry && registration.allocationSlot))
  ));
});

test("manual approval saves the allocation, returns a populated email, and never sends automatically", () => {
  const harness = createHarness();
  harness.submitRow(2);
  const registration = harness.registrations()[0];
  const approval = {
    id: registration.id,
    status: "APPROVED",
    committee: "UNSC",
    country: "United states of america",
    allocationSlot: "Delegate A",
    notificationRecipient: "alternate@example.test",
    notificationMethod: "MANUAL",
    actor: "Secretariat Administrator"
  };

  const result = harness.post("decide", approval);
  const repeated = harness.post("decide", approval);

  assert.equal(result.data.unchanged, false);
  assert.equal(result.data.registration.status, "APPROVED");
  assert.equal(result.data.registration.notificationStatus, "MANUAL_COMPOSE_OPENED");
  assert.equal(result.data.registration.notificationError,
    "HTML Gmail draft created; email delivery is unconfirmed.");
  assert.equal(result.data.manualEmail.to, "alternate@example.test");
  assert.equal(result.data.manualEmail.subject,
    "AIPS MUN 2026 | Registration Approval Confirmation");
  assert.match(result.data.manualEmail.body, /Dear Delegate One,/);
  assert.match(result.data.manualEmail.body, /COMMITTEE: United Nations Security Council/);
  assert.match(result.data.manualEmail.body, /ALLOCATED COUNTRY: United states of america/);
  assert.match(result.data.manualEmail.body, /UNSC Role: Delegate A/);
  assert.doesNotMatch(result.data.manualEmail.body, /\[(?:Delegate|Country|Committee)/i);
  assert.match(result.data.manualEmail.htmlBody, /background-color:#080d18/);
  assert.match(result.data.manualEmail.htmlBody, /ALLOCATED COUNTRY/i);
  assert.match(result.data.manualEmail.htmlBody, /United states of america/);
  assert.match(result.data.manualEmail.draftUrl, /#drafts\/draft-1$/);
  assert.equal(repeated.data.unchanged, true);
  assert.equal(repeated.data.manualEmail, undefined);
  assert.equal(harness.createdDrafts.length, 1);
  assert.equal(harness.createdDrafts[0].to, "alternate@example.test");
  assert.equal(harness.createdDrafts[0].subject,
    "AIPS MUN 2026 | Registration Approval Confirmation");
  assert.equal(harness.createdDrafts[0].options.htmlBody, result.data.manualEmail.htmlBody);
  assert.equal(harness.registrations()[0].notificationStatus, "MANUAL_COMPOSE_OPENED");
  assert.equal(harness.sentEmails.length, 0);
  assert.ok(harness.auditLog().some(entry =>
    entry.action === "EMAIL_NOTIFICATION_MANUAL_COMPOSE_OPENED"
  ));
});

test("manual rejection records an unconfirmed Gmail compose and never sends automatically", () => {
  const harness = createHarness();
  harness.submitRow(2);
  const registration = harness.registrations()[0];
  const result = harness.post("decide", {
    id: registration.id,
    status: "REJECTED",
    notificationMethod: "MANUAL",
    actor: "Secretariat Administrator"
  });

  assert.equal(result.data.registration.status, "REJECTED");
  assert.equal(result.data.registration.notificationStatus, "MANUAL_COMPOSE_OPENED");
  assert.equal(result.data.manualEmail.to, "one@example.test");
  assert.equal(result.data.manualEmail.subject,
    "AIPS MUN 2026 | Registration Rejection Notice");
  assert.match(result.data.manualEmail.htmlBody, /background-color:#080d18/);
  assert.match(result.data.manualEmail.htmlBody, />REJECTED</);
  assert.match(result.data.manualEmail.htmlBody, /Dear Delegate One,/);
  assert.match(result.data.manualEmail.htmlBody, /Chief Communication Officer &amp; Web OPS/);
  assert.equal(harness.createdDrafts.length, 1);
  assert.equal(harness.createdDrafts[0].options.htmlBody, result.data.manualEmail.htmlBody);
  assert.match(result.data.manualEmail.body, /YOUR APPLICATION STATUS\nREJECTED/);
  assert.match(result.data.manualEmail.body, /not been approved/i);
  assert.match(result.data.manualEmail.body, /Delegate One/);
  assert.match(result.data.manualEmail.body, /00000000-0000-4000-8000-000000000001/);
  assert.equal(harness.sentEmails.length, 0);
  assert.ok(harness.auditLog().some(entry =>
    entry.action === "EMAIL_NOTIFICATION_MANUAL_COMPOSE_OPENED" &&
    entry.details.includes("REJECTED")
  ));
});

test("manual HTML draft failure does not undo the saved approval", () => {
  const harness = createHarness({ draftFailure: "Gmail draft quota exceeded." });
  harness.submitRow(2);
  const registration = harness.registrations()[0];
  const result = harness.post("decide", {
    id: registration.id,
    status: "APPROVED",
    committee: "UNSC",
    country: "United states of america",
    allocationSlot: "Delegate A",
    notificationMethod: "MANUAL",
    actor: "Secretariat Administrator"
  });

  assert.equal(result.data.registration.status, "APPROVED");
  assert.equal(result.data.registration.notificationStatus, "MANUAL_COMPOSE_FAILED");
  assert.equal(result.data.manualEmail.draftError, "Gmail draft quota exceeded.");
  assert.equal(harness.registrations()[0].status, "APPROVED");
  assert.equal(harness.sentEmails.length, 0);
  assert.ok(harness.auditLog().some(entry =>
    entry.action === "EMAIL_NOTIFICATION_MANUAL_COMPOSE_FAILED"
  ));
});

test("IPJ and IPP approvals use committee capacity without country allocations", () => {
  const harness = createHarness();
  harness.setCapacity("IPJ", 1);
  harness.setCapacity("IPP", 1);
  [
    ["six@example.test", "IPJ", "IPP", "Delegate Six"],
    ["seven@example.test", "IPP", "IPJ", "Delegate Seven"],
    ["eight@example.test", "IPJ", "UNSC", "Delegate Eight"],
    ["nine@example.test", "IPP", "ECOSOC", "Delegate Nine"]
  ].forEach(([email, first, second, name], index) => {
    harness.formSheet.appendRow([
      `2026-10-01 09:${String(index + 5).padStart(2, "0")}`,
      email,
      first,
      second,
      name
    ]);
  });
  [7, 8, 9, 10].forEach(harness.submitRow);
  const registrations = harness.registrations();

  for (const [index, committee] of [[0, "IPJ"], [1, "IPP"]]) {
    const result = harness.post("decide", {
      id: registrations[index].id,
      status: "APPROVED",
      committee,
      actor: "Secretariat Administrator"
    });
    assert.equal(result.ok, true);
    assert.equal(result.data.registration.status, "APPROVED");
    assert.equal(result.data.registration.committee, committee);
    assert.equal(result.data.registration.allocatedCountry, "");
    assert.equal(result.data.registration.allocationSlot, "");
    assert.ok(result.data.registration.approvedAt);
    assert.equal(result.data.registration.approvedBy, "Secretariat Administrator");
    assert.equal(result.data.registration.auditTrail[0].committee, committee);
    assert.equal("country" in result.data.registration.auditTrail[0], false);
    assert.equal(result.data.registration.notificationStatus, "SENT");
    const expectedCommittee = committee === "IPJ"
      ? "Investigative Print Journalism"
      : "International Press Photography";
    assert.match(harness.sentEmails[index][2], /YOUR APPLICATION STATUS\nAPPROVED/);
    assert.match(
      harness.sentEmails[index][2],
      new RegExp(`COMMITTEE ASSIGNMENT\\n${expectedCommittee}`)
    );
    assert.doesNotMatch(harness.sentEmails[index][2], /ALLOCATED COUNTRY|UNSC Role/);
    assert.match(harness.sentEmails[index][3].htmlBody, /APPROVED/);
    assert.match(harness.sentEmails[index][3].htmlBody, new RegExp(expectedCommittee));
    assert.doesNotMatch(harness.sentEmails[index][3].htmlBody, /Allocated country|UNSC role/i);
  }

  const invalidAllocation = harness.post("decide", {
    id: registrations[2].id,
    status: "APPROVED",
    committee: "IPJ",
    country: "France",
    allocationSlot: "Delegate",
    actor: "Secretariat Administrator"
  });
  assert.equal(invalidAllocation.ok, false);
  assert.equal(invalidAllocation.code, 400);
  assert.equal(harness.registrations()[2].status, "PENDING");

  const fullCommittee = harness.post("decide", {
    id: registrations[2].id,
    status: "APPROVED",
    committee: "IPJ",
    actor: "Secretariat Administrator"
  });
  assert.equal(fullCommittee.ok, false);
  assert.equal(fullCommittee.code, 409);
  assert.equal(harness.registrations()[2].status, "PENDING");
  assert.equal(harness.sentEmails.length, 2);

  for (const [index, committee] of [[2, "IPJ"], [3, "IPP"]]) {
    const rejected = harness.post("decide", {
      id: registrations[index].id,
      status: "REJECTED",
      actor: "Secretariat Administrator"
    });
    assert.equal(rejected.data.registration.committee, committee);
    assert.equal(rejected.data.registration.status, "REJECTED");
    assert.equal(rejected.data.registration.rejectedBy, "Secretariat Administrator");
    assert.ok(rejected.data.registration.rejectedAt);
    assert.equal(rejected.data.registration.notificationStatus, "SENT");
    assert.match(harness.sentEmails[index][3].htmlBody, /REJECTED/);
    assert.ok(harness.auditLog().some(entry =>
      entry.action === "REJECT_REGISTRATION" &&
      entry.details.includes(registrations[index].id)
    ));
  }

  const availability = harness.post("availability").data;
  assert.equal(availability.find(item => item.committee === "IPJ").approved, 1);
  assert.equal(availability.find(item => item.committee === "IPP").approved, 1);
  assert.equal(availability.find(item => item.committee === "IPJ").available, 0);
  assert.equal(availability.find(item => item.committee === "IPP").available, 0);
  assert.equal(harness.post("registrations", { status: "ALL" }).data.countryMatrix.length, 3);
  assert.deepEqual(
    harness.post("registrations", { status: "ALL" }).data.countryMatrix.map(item => item.committee),
    ["ECOSOC", "UNSC", "CCC"]
  );
});

test("second submitted preference can be selected, saved, emailed, and listed only under its final committee", () => {
  const harness = createHarness();
  harness.setCapacity("ECOSOC", 1);
  harness.submitRow(2);
  harness.submitRow(3);
  const registration = harness.registrations()[0];

  const approved = harness.post("decide", {
    id: registration.id,
    status: "APPROVED",
    committee: "Economic and Social Council",
    country: "India",
    allocationSlot: "Delegate",
    actor: "Admin"
  });

  assert.equal(approved.ok, true);
  assert.equal(approved.data.registration.committee, "ECOSOC");
  assert.equal(harness.registrations()[0].committee, "ECOSOC");
  assert.equal(harness.registrations()[0].allocatedCountry, "India");
  assert.equal(harness.registrations()[0].allocationSlot, "Delegate");
  assert.equal(approved.data.registration.auditTrail[0].committee, "ECOSOC");
  assert.match(harness.sentEmails[0][3].htmlBody, /Economic and Social Council/);
  assert.equal(harness.post("availability").data.find(item => item.committee === "ECOSOC").approved, 1);
  assert.equal(harness.post("availability").data.find(item => item.committee === "UNSC").approved, 0);
  assert.equal(harness.post("committeeDetails", { committee: "ECOSOC" }).data.approved[0].id, registration.id);
  assert.equal(harness.post("committeeDetails", { committee: "UNSC" }).data.approved.length, 0);

  const capacityRejected = harness.post("decide", {
    id: harness.registrations()[1].id,
    status: "APPROVED",
    committee: "ECOSOC",
    country: "India",
    allocationSlot: "Delegate",
    actor: "Admin"
  });
  assert.equal(capacityRejected.ok, false);
  assert.equal(capacityRejected.code, 409);
  assert.equal(harness.registrations()[1].status, "PENDING");
});

test("approval rejects missing or unknown committee assignments without changing the registration", () => {
  for (const committee of [undefined, "NOT-A-COMMITTEE"]) {
    const harness = createHarness();
    harness.submitRow(2);
    const registration = harness.registrations()[0];
    const result = harness.post("decide", {
      id: registration.id,
      status: "APPROVED",
      ...(committee ? { committee } : {}),
      actor: "Admin"
    });

    assert.equal(result.ok, false);
    assert.equal(result.code, 400);
    assert.match(result.error, /valid committee assignment/i);
    assert.equal(harness.registrations()[0].status, "PENDING");
    assert.equal(harness.registrations()[0].committee, "UNSC");
    assert.equal(harness.sentEmails.length, 0);
  }
});

test("approval can assign committees outside the submitted preferences and includes them in both email methods", () => {
  const automatedHarness = createHarness();
  automatedHarness.submitRow(2);
  const automatedRegistration = automatedHarness.registrations()[0];
  const automated = automatedHarness.post("decide", {
    id: automatedRegistration.id,
    status: "APPROVED",
    committee: "IPJ",
    actor: "Admin"
  });

  assert.equal(automated.ok, true);
  assert.equal(automated.data.registration.committee, "IPJ");
  assert.match(automatedHarness.sentEmails[0][2], /Investigative Print Journalism/);
  assert.match(automatedHarness.sentEmails[0][3].htmlBody, /Investigative Print Journalism/);

  const manualHarness = createHarness();
  manualHarness.submitRow(2);
  const manualRegistration = manualHarness.registrations()[0];
  const manual = manualHarness.post("decide", {
    id: manualRegistration.id,
    status: "APPROVED",
    committee: "IPP",
    notificationMethod: "MANUAL",
    actor: "Admin"
  });

  assert.equal(manual.ok, true);
  assert.equal(manual.data.registration.committee, "IPP");
  assert.match(manual.data.manualEmail.body, /Committee: International Press Photography/);
  assert.match(manual.data.manualEmail.htmlBody, /International Press Photography/);
  assert.equal(manualHarness.sentEmails.length, 0);
});

test("rejection notification sends one respectful email and repeated rejection does not resend", () => {
  const harness = createHarness();
  harness.submitRow(2);
  const registration = harness.registrations()[0];

  harness.post("decide", { id: registration.id, status: "REJECTED", actor: "Admin" });
  const repeated = harness.post("decide", { id: registration.id, status: "REJECTED", actor: "Admin" });

  assert.equal(repeated.data.unchanged, true);
  assert.equal(harness.sentEmails.length, 1);
  assert.equal(harness.sentEmails[0][1],
    "AIPS MUN 2026 | Registration Rejection Notice");
  assert.match(harness.sentEmails[0][3].htmlBody, /REJECTED/);
  assert.match(harness.sentEmails[0][3].htmlBody, /background-color:#080d18/);
  assert.match(harness.sentEmails[0][3].htmlBody, /COMMITTEE ASSIGNMENT/);
  assert.match(harness.sentEmails[0][3].htmlBody, /REGISTRATION DETAILS/);
  assert.match(harness.sentEmails[0][3].htmlBody, /Delegate One/);
  assert.match(harness.sentEmails[0][3].htmlBody, /United Nations Security Council/);
  assert.match(harness.sentEmails[0][3].htmlBody, /00000000-0000-4000-8000-000000000001/);
  assert.match(harness.sentEmails[0][2], /Saravanan\nChief Communication Officer & Web OPS\nAIPS MUN 2026 Secretariat\nsaravanan\.1968@zionschool\.ac\.in$/);
  assert.match(harness.sentEmails[0][3].htmlBody, /Saravanan[\s\S]*Chief Communication Officer &amp; Web OPS[\s\S]*AIPS MUN 2026 Secretariat[\s\S]*<a href="mailto:saravanan\.1968@zionschool\.ac\.in"[^>]*>saravanan\.1968@zionschool\.ac\.in<\/a>/);
  assert.doesNotMatch(harness.sentEmails[0][2], /Phone:|98408 57390/);
  assert.doesNotMatch(harness.sentEmails[0][3].htmlBody, /Phone:|98408 57390/);
  assert.doesNotMatch(harness.sentEmails[0][3].htmlBody, /reason for rejection/i);
  assert.equal(harness.registrations()[0].notificationStatus, "SENT");
});

test("a genuine decision change sends the notification for the new status", () => {
  const harness = createHarness();
  harness.submitRow(2);
  const registration = harness.registrations()[0];

  for (const status of ["APPROVED", "REJECTED", "APPROVED"]) {
    harness.post("decide", {
      id: registration.id,
      status,
      ...(status === "APPROVED" ? {
        committee: "ECOSOC",
        country: "India",
        allocationSlot: "Delegate"
      } : {}),
      actor: "Admin"
    });
  }
  assert.equal(harness.sentEmails.length, 3);
  assert.match(harness.sentEmails[0][3].htmlBody, />APPROVED</);
  assert.match(harness.sentEmails[1][3].htmlBody, />REJECTED</);
  assert.match(harness.sentEmails[2][3].htmlBody, />APPROVED</);
  assert.equal(harness.registrations()[0].notificationStatus, "SENT");
  assert.equal(harness.auditLog().filter(entry => entry.action === "EMAIL_NOTIFICATION_SENT").length, 3);
});

test("invalid or missing delegate email is safely skipped and audited", () => {
  for (const email of ["invalid-email", null]) {
    const harness = createHarness();
    harness.submitRow(2);
    const registration = harness.registrations()[0];
    const response = { ...registration.responses };
    if (email === null) delete response["Email Address"];
    else response["Email Address"] = email;
    const sheet = harness.sheets.get("Registrations");
    sheet.getRange(2, 5).setValues([[JSON.stringify(response)]]);

    const result = harness.post("decide", {
      id: registration.id,
      status: "APPROVED",
      committee: "UNSC",
      country: "United states of america",
      allocationSlot: "Delegate A",
      actor: "Admin"
    });
    assert.equal(result.data.registration.status, "APPROVED");
    assert.equal(result.data.registration.notificationStatus, "SKIPPED");
    assert.ok(result.data.registration.notificationAt);
    assert.match(result.data.registration.notificationError, /email address/i);
    assert.equal(harness.sentEmails.length, 0);
    assert.ok(harness.auditLog().some(entry => entry.action === "EMAIL_NOTIFICATION_SKIPPED"));
  }
});

test("email service failure preserves decision and records FAILED without a duplicate retry", () => {
  const harness = createHarness({ emailFailure: "Gmail quota exceeded" });
  harness.submitRow(2);
  const registration = harness.registrations()[0];

  const result = harness.post("decide", {
    id: registration.id,
    status: "APPROVED",
    committee: "UNSC",
    country: "United states of america",
    allocationSlot: "Delegate A",
    actor: "Admin"
  });
  const repeated = harness.post("decide", {
    id: registration.id,
    status: "APPROVED",
    committee: "UNSC",
    country: "United states of america",
    allocationSlot: "Delegate A",
    actor: "Admin"
  });

  assert.equal(result.data.registration.status, "APPROVED");
  assert.equal(result.data.registration.notificationStatus, "FAILED");
  assert.match(result.data.registration.notificationError, /Gmail quota exceeded/);
  assert.ok(result.data.registration.notificationAt);
  assert.equal(repeated.data.unchanged, true);
  assert.equal(harness.sentEmails.length, 0);
  assert.equal(harness.registrations()[0].status, "APPROVED");
  assert.equal(harness.registrations()[0].notificationStatus, "FAILED");
  assert.ok(harness.auditLog().some(entry =>
    entry.action === "EMAIL_NOTIFICATION_FAILED" && /Gmail quota exceeded/.test(entry.details)
  ));
});

test("rejection notification uses the Apps Script execution account without a custom From", () => {
  const executingAccount = "existing-gmail-account@example.test";
  const harness = createHarness({ effectiveEmail: executingAccount });
  harness.submitRow(2);
  const registration = harness.registrations()[0];

  const result = harness.post("decide", {
    id: registration.id,
    status: "REJECTED",
    actor: "Admin"
  });

  assert.equal(result.data.registration.status, "REJECTED");
  assert.equal(result.data.registration.notificationStatus, "SENT");
  assert.equal(harness.sentEmails.length, 1);
  assert.equal(harness.sentEmails[0][3].from, undefined);
  assert.match(
    harness.auditLog().find(entry => entry.action === "EMAIL_NOTIFICATION_SENT").details,
    new RegExp("from the Apps Script execution account " + executingAccount)
  );
});

test("email authorization reports the effective Apps Script sender identity", () => {
  const harness = createHarness({ effectiveEmail: "existing-gmail-account@example.test" });
  assert.match(
    harness.context.authorizeEmailNotifications(),
    /existing-gmail-account@example\.test.*use that account as sender/
  );
});

test("notification retry is restricted to failed approved or rejected decisions", () => {
  const harness = createHarness();
  harness.submitRow(2);
  const registration = harness.registrations()[0];

  assert.equal(harness.post("retryNotification", {
    id: registration.id,
    actor: "Admin"
  }).code, 409);

  harness.post("decide", {
    id: registration.id,
    status: "REJECTED",
    actor: "Admin"
  });
  const alreadySent = harness.post("retryNotification", {
    id: registration.id,
    actor: "Admin"
  });
  assert.equal(alreadySent.ok, false);
  assert.equal(alreadySent.code, 409);
  assert.equal(harness.sentEmails.length, 1);
});

test("UNSC, ECOSOC, and CCC background guides are downloadable from public resources and dossiers", () => {
  const html = fs.readFileSync(path.join(__dirname, "..", "index.html"), "utf8");
  assert.match(html, /href="AIPS_MUN_2026_UNSC_Background_Guide_Double_Delegation\.pdf" download="AIPS MUN 2026 UNSC Background Guide\.pdf"/);
  assert.match(html, /href="ECOSOC%20Background%20Guide%20-%20Official%20Dossier%20\(2\)\.pdf" download="AIPS MUN 2026 ECOSOC Background Guide\.pdf"/);
  assert.match(html, /href="ccc\.pdf" download="AIPS MUN 2026 CCC Background Guide\.pdf"/);
  assert.match(html, /committeeBackgroundGuides[\s\S]*?UNSC:[\s\S]*?ECOSOC:[\s\S]*?CCC:/);
  assert.match(html, /downloadLink\.download = guide\.filename/);
  for (const filename of [
    "AIPS_MUN_2026_UNSC_Background_Guide_Double_Delegation.pdf",
    "ECOSOC Background Guide - Official Dossier (2).pdf",
    "ccc.pdf"
  ]) {
    const pdf = fs.readFileSync(path.join(__dirname, "..", filename));
    assert.equal(pdf.subarray(0, 5).toString("ascii"), "%PDF-");
  }
});

test("website inline scripts and deployment configuration parse", () => {
  for (const filename of ["index.html", "secretariat.html", "delegate-response.html"]) {
    const html = fs.readFileSync(path.join(__dirname, "..", filename), "utf8");
    const scripts = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)];
    assert.ok(scripts.length > 0, `${filename} should contain its inline application script`);
    scripts.forEach((script) => new vm.Script(script[1], { filename }));
    if (filename === "secretariat.html") {
      assert.match(html, /class="hidden-access-trigger"/);
      assert.doesNotMatch(html, /<dialog|bypass-login|access code/i);
      assert.match(html, /AIPS MUN 2026 — SECRETARIAT/);
      assert.match(html, /className = "registrations-table"/);
      assert.match(
        html,
        /\[\s*"Delegate",\s*"First Portfolio Preference",\s*"Second Portfolio Preference",\s*"Submitted",\s*"Status",\s*"Actions"\s*\]/
      );
      assert.doesNotMatch(html, /"Final Committee \/ Allocation"/);
      assert.match(html, /preferenceCell\("1st Preference"\)/);
      assert.match(html, /preferenceCell\("2nd Preference"\)/);
      assert.match(html, /preference\?\.display && preference\.display\.trim\(\) && preference\.display !== "—"[\s\S]*"Not provided"/);
      assert.match(html, /viewResponseButton\.addEventListener\("click", \(\) => openRegistrationResponse\(registration\)\)/);
      assert.doesNotMatch(html, /viewLink\.href = `\/delegate-response\.html/);
      assert.match(html, /Object\.entries\(responses\)\.forEach\(\(\[label, value\]\) => \{/);
      assert.match(html, /appendResponseField\(sections\.get\(sectionName\)\.fields, label, value\)/);
      assert.match(html, /description = makeElement\("dd", responseValueForDisplay\(value\)\)/);
      assert.match(html, /modalOverlay\.classList\.add\("response-modal-active"\)/);
      assert.match(html, /managementView\.inert = true/);
      assert.match(html, /document\.body\.style\.overflow = "hidden"/);
      assert.match(html, /document\.body\.style\.overflow = modalPreviousBodyOverflow/);
      assert.match(html, /window\.scrollTo\(0, modalPreviousScrollY\)/);
      assert.match(html, /currentTrigger\.focus\(\{ preventScroll: true \}\)/);
      assert.match(html, /button\.dataset\.registrationId === modalReturnFocusRegistrationId/);
      assert.match(html, /event\.key === "Escape"/);
      assert.match(html, /document\.addEventListener\("focusin"/);
      assert.match(html, /event\.key === "Tab"/);
      assert.match(html, /modalOverlay\.addEventListener\("click", event => \{\s*if \(event\.target === modalOverlay\) closeModal\(\)/);
      assert.match(html, /id="monochromeModalOverlay" role="dialog" aria-modal="true"/);
      assert.match(
        html,
        /hiddenAccessTrigger\.addEventListener\("click", async \(\) => \{\s*try \{\s*await requestJson\("\/api\/auth"\);\s*window\.location\.assign\(DASHBOARD_PATH\)/
      );
      assert.match(html, /window\.location\.assign\(DASHBOARD_PATH\)/);
      assert.match(html, /const DASHBOARD_PATH = "\/aipsmun2026\/dashboard"/);
      assert.match(html, /window\.location\.assign\(LOGIN_PATH\)/);
      const stylesheet = fs.readFileSync(path.join(__dirname, "..", "secretariat.css"), "utf8");
      assert.match(stylesheet, /\.hidden-access-trigger\s*\{[^}]*width:\s*35px;[^}]*height:\s*35px;/s);
      assert.match(stylesheet, /\.response-modal-active \.modal-footer\s*\{\s*display:\s*none;/);
      assert.doesNotMatch(stylesheet, /\.submitted-preferences-cell|\.registration-allocation|\.committee-label/);
      assert.match(stylesheet, /\.registrations-table th:nth-child\(2\) \{ width: 16%; \}/);
      assert.match(stylesheet, /white-space:\s*pre-wrap/);
      assert.match(stylesheet, /env\(safe-area-inset-bottom\)/);
      assert.match(stylesheet, /@media \(prefers-reduced-motion: reduce\)/);
    }
    if (filename === "delegate-response.html") {
      assert.doesNotMatch(html, /<dialog|bypass-login|access code/i);
      assert.match(html, /Back to Dashboard/);
      assert.match(html, /printBtn/);
    }
  }
  const vercel = JSON.parse(fs.readFileSync(path.join(__dirname, "..", "vercel.json"), "utf8"));
  assert.ok(vercel.rewrites.some(route =>
    route.source === "/aipsmun2026/dashboard" &&
    route.destination === "/secretariat.html"
  ));
  assert.ok(vercel.rewrites.some(route =>
    route.source === "/aipsmun2026/response" &&
    route.destination === "/delegate-response.html"
  ));
  assert.ok(vercel.rewrites.every(route => !route.source.includes("/committee")));
});

test("all first-party HTML pages include Vercel Web Analytics exactly once", () => {
  const pages = [
    "index.html",
    "timeline.html",
    "secretariat.html",
    "delegate-response.html"
  ];
  pages.forEach(filename => {
    const html = fs.readFileSync(path.join(__dirname, "..", filename), "utf8");
    assert.equal(
      (html.match(/src="\/_vercel\/insights\/script\.js"/g) || []).length,
      1,
      `${filename} should load the Vercel Analytics script once`
    );
    assert.equal(
      (html.match(/window\.va = window\.va \|\| function/g) || []).length,
      1,
      `${filename} should initialize the Vercel Analytics queue once`
    );
    assert.match(html, /window\.va\("beforeSend", \(event\) => \{\s*const url = new URL\(event\.url\);\s*url\.searchParams\.delete\("id"\);/);
  });
});

test("dashboard serializes status loads and ignores stale responses", async () => {
  const html = fs.readFileSync(path.join(__dirname, "..", "secretariat.html"), "utf8");
  const script = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)][1][1];
  const loadRegistrations = script.match(
    /function loadRegistrations\(status\) \{([\s\S]*?)\n    \}\n\n    function isRegistrationDashboardResponse/
  );
  assert.ok(loadRegistrations);
  const pendingResponses = [];
  let activeRequests = 0;
  let maximumConcurrentRequests = 0;
  const renderedStatuses = [];
  const listMessages = [];
  const refreshStatus = { textContent: "" };
  const retryButton = { hidden: true, disabled: false };
  const feedback = { textContent: "" };
  const queueCount = { textContent: "" };
  const dataFor = status => ({
    total: 1,
    pending: status === "PENDING" ? 1 : 0,
    approved: status === "APPROVED" ? 1 : 0,
    rejected: 0,
    committees: [],
    countryMatrix: [],
    auditLog: [],
    registrations: [{ id: `${status.toLowerCase()}-registration`, status }]
  });
  const context = {
    activeStatus: "PENDING",
    registrationLoadSequence: 0,
    registrationLoadQueue: Promise.resolve(),
    registrationViews: new Map(),
    currentRegistrations: [],
    currentCountryMatrix: [],
    workspaceFeedback: feedback,
    retryRegistrationsBtn: retryButton,
    registrationList: { replaceChildren(message) { listMessages.push(message); } },
    makeMessage: text => text,
    requestJson: () => {
      activeRequests += 1;
      maximumConcurrentRequests = Math.max(maximumConcurrentRequests, activeRequests);
      return new Promise((resolve, reject) => {
        pendingResponses.push({
          resolve: data => resolve(data),
          reject
        });
      }).finally(() => { activeRequests -= 1; });
    },
    isRegistrationDashboardResponse(data, status) {
      return Boolean(data &&
        Array.isArray(data.registrations) &&
        data.registrations.every(registration => registration.status === status));
    },
    document: {
      querySelector: () => ({ classList: { add() {}, remove() {} } }),
      getElementById: id => id === "refreshStatus" ? refreshStatus : id === "queueCount" ? queueCount : { textContent: "" }
    },
    renderSummary() {},
    renderRegistrations(registrations) {
      renderedStatuses.push(registrations.map(registration => registration.status));
    },
    showRegistrationData(data) {
      context.renderSummary(data);
      context.currentRegistrations = data.registrations || [];
      context.currentCountryMatrix = data.countryMatrix || [];
      context.renderRegistrations(context.currentRegistrations);
      if (Array.isArray(data.auditLog)) context.syncBackendAuditLog(data.auditLog);
    },
    syncBackendAuditLog() {},
    Date,
    console
  };
  const load = vm.runInNewContext(`(function loadRegistrations(status) {${loadRegistrations[1]}})`, context);
  const waitForQueuedWork = () => new Promise(resolve => setImmediate(resolve));

  const pendingLoad = load("PENDING");
  await waitForQueuedWork();
  assert.equal(pendingResponses.length, 1);
  context.activeStatus = "APPROVED";
  const approvedLoad = load("APPROVED");
  pendingResponses[0].resolve(dataFor("PENDING"));
  assert.equal(await pendingLoad, false);
  await waitForQueuedWork();
  assert.equal(pendingResponses.length, 2);
  pendingResponses[1].resolve(dataFor("APPROVED"));
  assert.equal(await approvedLoad, true);
  assert.equal(maximumConcurrentRequests, 1);
  assert.deepEqual(renderedStatuses, [["APPROVED"]]);
  assert.equal(context.currentRegistrations[0].status, "APPROVED");

  context.activeStatus = "PENDING";
  const latestPendingLoad = load("PENDING");
  await waitForQueuedWork();
  pendingResponses[2].resolve(dataFor("PENDING"));
  assert.equal(await latestPendingLoad, true);
  assert.deepEqual(renderedStatuses, [["APPROVED"], ["PENDING"]]);
  assert.equal(context.currentRegistrations[0].status, "PENDING");

  const lastDisplayed = context.currentRegistrations;
  const refreshFailure = load("PENDING");
  await waitForQueuedWork();
  pendingResponses[3].reject(new Error("network unavailable"));
  assert.equal(await refreshFailure, false);
  assert.equal(context.currentRegistrations, lastDisplayed);
  assert.equal(retryButton.hidden, false);
  assert.match(feedback.textContent, /last successfully loaded pending records/i);
  assert.deepEqual(renderedStatuses, [["APPROVED"], ["PENDING"], ["PENDING"]]);

  const retry = load("PENDING");
  await waitForQueuedWork();
  pendingResponses[4].resolve(dataFor("PENDING"));
  assert.equal(await retry, true);
  assert.equal(retryButton.hidden, true);

  context.activeStatus = "REJECTED";
  const unavailableView = load("REJECTED");
  await waitForQueuedWork();
  pendingResponses[5].reject(new Error("The server returned an unreadable response."));
  assert.equal(await unavailableView, false);
  assert.match(feedback.textContent, /not empty/i);
  assert.match(listMessages.at(-1), /not an empty queue/i);
  assert.equal(queueCount.textContent, "Registration data unavailable");
  assert.equal(context.currentRegistrations, null);
});

test("dashboard auto-refreshes every 45 seconds and exposes a retry control", () => {
  const html = fs.readFileSync(path.join(__dirname, "..", "secretariat.html"), "utf8");
  const script = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)][1][1];
  assert.match(html, /id="retryRegistrationsBtn"[^>]*>Retry<\/button>/);
  assert.match(script, /window\.setInterval\([\s\S]*?loadRegistrations\(activeStatus\)[\s\S]*?,\s*45000\)/);
  assert.match(script, /retryRegistrationsBtn\.addEventListener\("click", async \(\) => \{\s*retryRegistrationsBtn\.disabled = true/);
  assert.match(script, /AbortSignal\.timeout\(15000\)/);
});

test("System Health is a separate responsive portal view backed by live diagnostics and confirmed recovery", () => {
  const html = fs.readFileSync(path.join(__dirname, "..", "secretariat.html"), "utf8");
  const stylesheet = fs.readFileSync(path.join(__dirname, "..", "secretariat.css"), "utf8");
  const script = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)][1][1];
  assert.match(html, /Committee Capacity<\/a>\s*<a href="#systemHealthSection"><span aria-hidden="true">⌁<\/span>System Health<\/a>\s*<a href="#auditSection"/);
  assert.match(html, /<div class="console-page system-health-page" id="systemHealthPage" hidden>/);
  for (const id of [
    "healthOverallStatus",
    "healthSourceStatus",
    "healthRegistrationsStatus",
    "healthFormTrigger",
    "healthLastSync",
    "healthSourceTotal",
    "healthSyncedTotal",
    "healthMissingTotal",
    "healthLastError",
    "healthActivityList",
    "syncNowButton"
  ]) {
    assert.match(html, new RegExp(`id="${id}"`));
  }
  assert.match(script, /requestJson\("\/api\/system-health"/);
  assert.match(script, /value === "CONNECTED" \|\| value === "HEALTHY" \|\| value === "CONFIGURED"/);
  assert.match(script, /active form-submit trigger[\s\S]*Five-minute monitor \$\{health\.monitorTrigger\.status\}/);
  assert.match(script, /window\.setInterval\([\s\S]*?loadSystemHealth\(false\)[\s\S]*?,\s*300000\)/);
  assert.match(script, /openSystemSyncConfirmation/);
  assert.match(script, /confirmed: true/);
  assert.match(stylesheet, /\.health-connection-grid\s*\{[^}]*repeat\(4,/);
  assert.match(stylesheet, /@media \(max-width: 900px\)[\s\S]*?\.health-connection-grid/);
  assert.match(stylesheet, /@media \(max-width: 580px\)[\s\S]*?\.health-activity-table/);
});

test("homepage shows the required responsive Grade 9 and Grade 11 eligibility notice", () => {
  const html = fs.readFileSync(path.join(__dirname, "..", "index.html"), "utf8");
  const stylesheet = fs.readFileSync(path.join(__dirname, "..", "atelier.css"), "utf8");
  assert.match(html, /<p class="registration-eligibility">ELIGIBILITY: ONLY STUDENTS OF GRADES 9 AND 11<\/p>/);
  assert.match(stylesheet, /#register \.registration-eligibility\s*\{[^}]*#f3d78a/s);
  assert.match(stylesheet, /registration-eligibility\s*\{[^}]*font-size:\s*clamp\(/s);
});

test("dashboard controls are wired and search and committee filters are present", () => {
  const html = fs.readFileSync(path.join(__dirname, "..", "secretariat.html"), "utf8");
  const stylesheet = fs.readFileSync(path.join(__dirname, "..", "secretariat.css"), "utf8");
  const script = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)][1][1];
  const requiredHandlers = [
    /approve\.addEventListener\("click"/,
    /reject\.addEventListener\("click"/,
    /removeRegistrationBtn\.addEventListener\("click"/,
    /viewResponseButton\.addEventListener\("click", \(\) => openRegistrationResponse\(registration\)\)/,
    /allCommitteesButton"\)\.addEventListener\("click"/,
    /window\.addEventListener\("hashchange", handleCommitteeSelection\)/,
    /modalCloseBtn\.addEventListener\("click"/,
    /modalCancelBtn\.addEventListener\("click"/,
    /modalConfirmBtn\.addEventListener\("click"/,
    /logoutButton"\)\.addEventListener\("click"/,
    /statusTabs\.forEach\(tab => tab\.addEventListener\("click"/,
    /queueSearch\.addEventListener\("input"/,
    /committeeFilter\.addEventListener\("change"/
  ];
  requiredHandlers.forEach(handler => assert.match(script, handler));
  assert.match(html, /id="queueSearch" type="search"/);
  assert.match(html, /id="committeeFilter"/);
  assert.match(html, /card\.href = `#committee=/);
  assert.doesNotMatch(html, /Clear Slots|Restore Slots|clearSlots|restoreSlots|card\.target\s*=/);
  assert.match(html, /id="allCommitteesButton"[^>]*>All Committees/);
  assert.match(html, /id="approvedDelegates"/);
  assert.match(html, /id="rejectedDelegates"/);
  assert.match(html, /<a href="#auditSection"><span aria-hidden="true">≡<\/span>Audit Log<\/a>/);
  assert.match(html, /<div class="console-page" id="dashboardPage">[\s\S]*?<\/div>\s*<div class="console-page" id="auditPage" hidden>\s*<section class="audit-panel" id="auditSection"/);
  assert.match(script, /if \(window\.location\.hash === "#auditSection"\) \{\s*setConsolePage\("audit"\)/);
  assert.match(script, /dashboardPage\.hidden = showingAudit \|\| showingHealth;\s*auditPage\.hidden = !showingAudit;\s*systemHealthPage\.hidden = !showingHealth/);
  assert.match(html, /Committee Capacity<\/a>\s*<a href="#systemHealthSection"><span aria-hidden="true">⌁<\/span>System Health<\/a>\s*<a href="#auditSection"/);
  assert.match(script, /window\.setInterval\([\s\S]*?loadSystemHealth\(false\)[\s\S]*?,\s*300000\)/);
  assert.match(script, /requestJson\("\/api\/system-health"/);
  assert.match(script, /confirmed: true/);
  assert.match(script, /\/api\/committee-details\?committee=/);
  assert.match(script, /window\.location\.hash/);
  assert.match(script, /new Set\(\["UNSC", "ECOSOC", "CCC", "IPJ", "IPP"\]\)/);
  assert.match(script, /window\.open\("about:blank", "_blank"\)/);
  assert.match(script, /new URL\(email\.draftUrl\)/);
  assert.match(script, /Registration ID/);
  assert.match(script, /Registration date/);
  assert.match(script, /body: JSON\.stringify\(\{ action: "removeRegistration"/);
  assert.match(script, /makeElement\("button", "Remove Registration"/);
  assert.match(script, /registration\.notificationStatus === "FAILED"/);
  assert.match(script, /body: JSON\.stringify\(\{ action: "retryNotification" \}\)/);
  assert.match(script, /retryEmail\.addEventListener\("click", \(\) => retryNotification/);
  assert.match(script, /findResponse\(responses, \/email\/i\)/);
  assert.doesNotMatch(script, /clearSlots|restoreSlots|clearResponse/);
  assert.match(html, /result\?\.deleted !== true/);
  assert.match(stylesheet, /--bg-page:\s*#090909/i);
  assert.match(stylesheet, /--bg-card:\s*#171717/i);
  assert.match(stylesheet, /--bg-card-subtle:\s*#202020/i);
  assert.match(stylesheet, /backdrop-filter:\s*blur\(/);
  assert.match(stylesheet, /rgba\(23,\s*23,\s*23,\s*0\./);
});

test("registration preference fields map to the submitted first and second form answers", () => {
  const html = fs.readFileSync(path.join(__dirname, "..", "secretariat.html"), "utf8");
  const script = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)][1][1];
  const helperSource = script.match(/function getCommitteePreferences\(responses\) \{[\s\S]*?\n    \}/)?.[0];
  assert.ok(helperSource, "the verified committee-preference mapper should be available");
  const getCommitteePreferences = vm.runInNewContext(`(${helperSource})`, {
    formatValue: value => value === null || value === undefined || value === "" ? "—" : String(value),
    committeeCodeFromPreference: value => value
  });
  const preferences = JSON.parse(JSON.stringify(getCommitteePreferences({
    "1st Committee Preference": "UNSC",
    "2nd Committee Preference": "Economic and Social Council"
  })));
  assert.deepEqual(
    preferences.map(({ label, sourceLabel, display }) => [label, sourceLabel, display]),
    [
      ["1st Preference", "1st Committee Preference", "UNSC"],
      ["2nd Preference", "2nd Committee Preference", "Economic and Social Council"]
    ]
  );
  assert.equal(getCommitteePreferences({
    "1st Committee Preference": "UNSC"
  }).some(preference => preference.label === "2nd Preference"), false);
});

test("response values remain complete text and are safely rendered as text", () => {
  const html = fs.readFileSync(path.join(__dirname, "..", "secretariat.html"), "utf8");
  const script = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)][1][1];
  const formatterSource = script.match(/function responseValueForDisplay\(value\) \{[\s\S]*?\n    \}/)?.[0];
  assert.ok(formatterSource, "the response formatter should be available");
  const responseValueForDisplay = vm.runInNewContext(`(${formatterSource})`);
  assert.equal(responseValueForDisplay("<script>alert(1)</script>"), "<script>alert(1)</script>");
  assert.equal(responseValueForDisplay("First line\nSecond line"), "First line\nSecond line");
  assert.equal(responseValueForDisplay(""), "Not provided");
  assert.equal(responseValueForDisplay([null, ""]), "Not provided, Not provided");
  assert.match(script, /element\.textContent = text/);
  assert.match(script, /description = makeElement\("dd", responseValueForDisplay\(value\)\)/);
});

test("approval popup offers every configured committee and marks submitted preferences", () => {
  const html = fs.readFileSync(path.join(__dirname, "..", "secretariat.html"), "utf8");
  const script = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)][1][1];
  assert.match(script, /approve\.addEventListener\("click", \(\) => openApprovalDialog\(registration\)\)/);
  assert.match(script, /reject\.addEventListener\("click", \(\) => openRejectionNotificationDialog\(registration\)\)/);
  assert.match(script, /getCommitteePreferences\(registration\.responses\)/);
  assert.match(script, /label: "1st Preference"/);
  assert.match(script, /label: "2nd Preference"/);
  assert.match(script, /const COMMITTEES = new Set\(\["UNSC", "ECOSOC", "CCC", "IPJ", "IPP"\]\)/);
  assert.match(script, /COMMITTEE_DISPLAY_NAMES/);
  assert.match(script, /committeeSelect\.append\(option\)/);
  assert.match(script, /preferenceLabel \? `\$\{label\} — \$\{preferenceLabel\}` : `\$\{label\} — Other committee`/);
  assert.match(script, /committeeSelect\.addEventListener\("change"/);
  assert.match(script, /modalConfirmBtn\.disabled = true/);
  assert.match(script, /const needsAllocation = committee =>\s*!COMMITTEES_WITHOUT_COUNTRY_ALLOCATION\.has\(committee\)/);
  assert.match(script, /allocationControls\.hidden = !requiresAllocation/);
  assert.match(script, /modalConfirmBtn\.disabled = !selectedCommittee \|\|\s*!hasValidRecipient\(\) \|\|\s*\(needsAllocation\(selectedCommittee\) && !\(selectedCountry && selectedSlot\)\)/);
  assert.match(script, /if \(!selectedCommittee \|\|\s*!hasValidRecipient\(\) \|\|\s*\(needsAllocation\(selectedCommittee\) && \(!selectedCountry \|\| !selectedSlot\)\)\) return/);
  assert.match(script, /!COMMITTEES_WITHOUT_COUNTRY_ALLOCATION\.has\(committee\) &&\s*!currentCountryMatrix\.some\(item => item\.committee === committee\)/);
  assert.match(script, /fillCountryOptions\(selectedCommittee\)/);
  assert.match(script, /allocationCountryEntries = currentCountryMatrix\.flatMap\(committeeData =>/);
  assert.match(script, /allocationCountryEntries\.forEach\(\(\{ committeeData, country \}, index\) =>/);
  assert.match(script, /committeeData\.committee\} · \$\{countryStatus/);
  assert.match(script, /const allottedSlots = country\.slots\.filter\(slot => slot\.status === "ALLOTTED"\)/);
  assert.match(script, /option\.className = "approval-country-status-allocated"/);
  assert.match(script, /option\.style\.color = "#ff9f0a"/);
  assert.match(script, /option\.style\.backgroundColor = "#3b2a13"/);
  assert.match(script, /option\.className = "approval-country-status-available"/);
  assert.match(script, /option\.style\.color = "#30d158"/);
  assert.match(script, /option\.disabled = availableSlots\.length === 0/);
  assert.match(script, /countrySelect\.classList\.toggle\("has-allocated-country", allottedCount > 0\)/);
  assert.match(script, /countryAllocationStatus\.classList\.toggle\("is-allocated", allottedCount > 0\)/);
  assert.match(script, /fillSlotOptions\(country\)/);
  assert.match(script, /Choose Email Notification Method/);
  assert.match(script, /Manual Email \(Open Gmail\)/);
  assert.match(script, /createGmailDraftUrl/);
  assert.match(script, /email\.draftUrl/);
  assert.match(script, /notificationMethod/);
  assert.match(script, /notificationRecipientInput\.type = "email"/);
  assert.match(script, /\{ notificationRecipient \}/);
  assert.match(script, /notificationRecipientInput\.value\.trim\(\)/);
  assert.doesNotMatch(script, /navigator\.clipboard/);
  assert.match(script, /modalCancelBtn\.addEventListener\("click", closeModal\)/);
  const closeModal = script.match(/function closeModal\(\) \{([\s\S]*?)\n    \}/);
  assert.ok(closeModal);
  assert.doesNotMatch(closeModal[1], /requestJson|decide\(/);
  assert.match(script, /body: JSON\.stringify\(\{[\s\S]*?committee: assignedCommittee/);
  assert.match(script, /allocationCommittee\s*\n\s*\} : \{\}\)/);
  assert.match(script, /result\.registration\.allocationCommittee !== allocationCommittee/);
  assert.match(script, /result\.registration\.committee !== assignedCommittee/);
  assert.match(
    fs.readFileSync(path.join(__dirname, "..", "secretariat.css"), "utf8"),
    /\.approval-country-allocation-status\.is-allocated,[\s\S]*?color:\s*#FF9F0A/
  );
});

test("dashboard provides a manual unregistered-delegate confirmation form", () => {
  const html = fs.readFileSync(path.join(__dirname, "..", "secretariat.html"), "utf8");
  const script = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)][1][1];
  assert.match(html, /MANUALLY SEND TO UNREGISTERED DELEGATES/);
  assert.match(script, /function openManualConfirmationDialog\(\)/);
  assert.match(script, /nameInput\.required = true/);
  assert.match(script, /emailInput\.required = true/);
  assert.match(script, /emailInput\.type = "text"/);
  assert.match(script, /function isValidManualEmail\(value\)/);
  assert.match(script, /committeeSelect\.required = true/);
  assert.match(script, /countrySelect\.required = true/);
  assert.match(script, /\["IPJ", "IPP"\]\.forEach\(committee =>/);
  assert.match(script, /countrySelect\.required = requiresCountry/);
  assert.match(script, /countrySelect\.disabled = true/);
  assert.match(script, /country: requiresCountry \? countrySelect\.value : ""/);
  assert.match(script, /currentCountryMatrix\s*\.find\(item => item\.committee === committeeSelect\.value\)/);
  assert.match(script, /\.countries\.map\(country => country\.country\)/);
  assert.match(script, /requestJson\("\/api\/manual-confirmation"/);
  assert.match(script, /backfillManualConfirmationsButton\.addEventListener\("click"/);
  assert.match(script, /body: JSON\.stringify\(\{ action: "backfill" \}\)/);
  assert.match(html, /SYNC GREEN EMAIL ROWS FROM WORKBOOK/);
  assert.match(script, /syncWorkbookGreenApprovalsButton\.addEventListener\("click"/);
  assert.match(script, /body: JSON\.stringify\(\{ action: "sync-workbook" \}\)/);
  assert.match(html, /CLEAR COUNTRY SLOTS/);
  assert.match(script, /clearCountrySlotsButton\.addEventListener\("click"/);
  assert.match(script, /body: JSON\.stringify\(\{ action: "clear-slots" \}\)/);
  assert.match(script, /registration records, responses, and approval statuses will be preserved/);
  assert.match(script, /hideSameDayApprovedDuplicates\(registrations\)/);
  assert.match(html, /IMPORT PAST MANUAL CONFIRMATIONS/);
  assert.match(script, /MANUAL_DELEGATE_CONFIRMATION_SENT|result\?\.sent !== true/);
});

test("Approved view hides only exact same-day delegate duplicates", () => {
  const html = fs.readFileSync(path.join(__dirname, "..", "secretariat.html"), "utf8");
  const script = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)][1][1];
  const helper = script.match(
    /function hideSameDayApprovedDuplicates\(registrations\) \{[\s\S]*?\n    \}(?=\n\n    function createRegistrationRow)/
  )?.[0];
  assert.ok(helper, "approved duplicate filter should be present");
  const context = {
    findResponse(responses, pattern) {
      return Object.entries(responses).find(([label]) => pattern.test(label))?.[1] || "";
    }
  };
  vm.createContext(context);
  vm.runInContext(helper, context);
  const records = [
    {
      id: "first",
      committee: "UNSC",
      submittedAt: "2026-11-07T04:00:00.000Z",
      responses: { "Delegate name": "Delegate One", "Email Address": "one@example.test" }
    },
    {
      id: "duplicate",
      committee: "UNSC",
      submittedAt: "2026-11-07T08:00:00.000Z",
      responses: { "Delegate name": "Delegate One", "Email Address": "one@example.test" }
    },
    {
      id: "different-date",
      committee: "UNSC",
      submittedAt: "2026-11-08T04:00:00.000Z",
      responses: { "Delegate name": "Delegate One", "Email Address": "one@example.test" }
    }
  ];
  context.records = records;
  assert.deepEqual(
    JSON.parse(JSON.stringify(vm.runInContext(
      "hideSameDayApprovedDuplicates(records)", context
    ))).map(record => record.id),
    ["first", "different-date"]
  );
});

test("dashboard removes the country allocations panel without dropping approval allocation data", () => {
  const html = fs.readFileSync(path.join(__dirname, "..", "secretariat.html"), "utf8");
  const script = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)][1][1];
  assert.doesNotMatch(html, /countryAllocationSection|countryMatrix(Search|Filter|View|Note)/);
  assert.doesNotMatch(script, /function renderCountryMatrix|renderCountryMatrix\(/);
  assert.match(script, /currentCountryMatrix = data\.countryMatrix \|\| \[\]/);
  assert.match(script, /allocationCountryEntries = currentCountryMatrix\.flatMap/);
});

test("form rows sync once as pending; decisions, corrections, and capacity stay consistent", async () => {
  const harness = createHarness();
  harness.setCapacity("UNSC", 1);
  harness.setCapacity("CCC", 1);
  [2, 3, 4, 5, 6].forEach(harness.submitRow);
  harness.submitRow(2);
  let records = harness.registrations();
  assert.equal(records.length, 5);
  assert.ok(records.every((record) => record.status === "PENDING"));
  assert.equal(records[0].responses["Email Address"], "one@example.test");
  assert.equal(records[0].committee, "UNSC");

  const pending = harness.post("registrations", { status: "PENDING" });
  assert.equal(pending.data.pending, 5);
  assert.equal(pending.data.approved, 0);
  assert.equal(harness.post("availability").data[0].approved, 0);

  const [unscFirst, unscSecond, ecosoc, cccFirst, cccSecond] = records;
  const firstApproval = harness.post("decide", {
    id: unscFirst.id,
    status: "APPROVED",
    committee: "UNSC",
    country: "United states of america",
    allocationSlot: "Delegate A",
    actor: "secretariat"
  });
  assert.equal(firstApproval.ok, true);
  assert.equal(firstApproval.data.registration.approvedBy, "secretariat");
  assert.ok(firstApproval.data.registration.approvedAt);
  assert.equal(harness.post("availability").data[0].approved, 1);

  const duplicateApproval = harness.post("decide", {
    id: unscFirst.id,
    status: "APPROVED",
    committee: "UNSC",
    country: "United states of america",
    allocationSlot: "Delegate A",
    actor: "secretariat"
  });
  assert.equal(duplicateApproval.data.unchanged, true);
  assert.equal(harness.registrations()[0].auditTrail.length, 1);

  const full = harness.post("decide", {
    id: unscSecond.id,
    status: "APPROVED",
    committee: "UNSC",
    country: "United states of america",
    allocationSlot: "Delegate B",
    actor: "secretariat"
  });
  assert.equal(full.ok, false);
  assert.equal(full.code, 409);

  const rejection = harness.post("decide", {
    id: ecosoc.id,
    status: "REJECTED",
    actor: "secretariat"
  });
  assert.equal(rejection.ok, true);
  assert.ok(rejection.data.registration.rejectedAt);
  assert.equal(harness.post("availability").data[1].approved, 0);

  const correction = harness.post("decide", {
    id: unscFirst.id,
    status: "REJECTED",
    actor: "secretariat"
  });
  assert.equal(correction.ok, true);
  assert.equal(correction.data.registration.auditTrail.length, 2);
  assert.equal(harness.post("availability").data[0].approved, 0);

  const simultaneousApprovals = await Promise.all([
    Promise.resolve().then(() => harness.post("decide", {
      id: cccFirst.id,
      status: "APPROVED",
      committee: "CCC",
      country: "China",
      allocationSlot: "Delegate",
      actor: "secretariat"
    })),
    Promise.resolve().then(() => harness.post("decide", {
      id: cccSecond.id,
      status: "APPROVED",
      committee: "CCC",
      country: "China",
      allocationSlot: "Delegate",
      actor: "secretariat"
    }))
  ]);
  assert.equal(simultaneousApprovals.filter((result) => result.ok).length, 1);
  assert.equal(simultaneousApprovals.filter((result) => result.code === 409).length, 1);
  assert.equal(harness.post("availability").data[2].approved, 1);
  assert.equal(harness.post("availability").data[2].available, 0);
  assert.equal(harness.post("availability").data[2].status, "FULL");
  assert.ok(harness.getLockAcquisitions() >= 10);

  records = harness.registrations();
  assert.equal(records.filter((record) => record.status === "APPROVED").length, 1);
});
