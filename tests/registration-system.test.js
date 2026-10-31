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
  deleteRow(row) { this.rows.splice(row - 1, 1); }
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
    ["Timestamp", "Email Address", "Committee", "Delegate name"],
    ["2026-10-01 09:00", "one@example.test", "UNSC", "Delegate One"],
    ["2026-10-01 09:01", "two@example.test", "UNSC", "Delegate Two"],
    ["2026-10-01 09:02", "three@example.test", "ECOSOC", "Delegate Three"],
    ["2026-10-01 09:03", "four@example.test", "CCC", "Delegate Four"],
    ["2026-10-01 09:04", "five@example.test", "CCC", "Delegate Five"]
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
    formSheet,
    post,
    submitRow,
    getLockAcquisitions: () => lockAcquisitions,
    registrations: () => vm.runInContext(
      'readRegistrationRows_(SpreadsheetApp.getActive().getSheetByName("Registrations"))',
      context
    ),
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
      ["IPJ", "Investigative Print Journalism", 10, 0, 10, "OPEN", 0],
      ["IPP", "International Press Photography", 6, 0, 6, "OPEN", 0]
    ]
  );
  assert.deepEqual(
    Object.keys(result.data[0]).sort(),
    ["approved", "available", "capacity", "committee", "name", "progress", "status"].sort()
  );
});

test("website inline scripts and deployment configuration parse", () => {
  for (const filename of ["index.html", "secretariat.html"]) {
    const html = fs.readFileSync(path.join(__dirname, "..", filename), "utf8");
    const scripts = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)];
    assert.ok(scripts.length > 0, `${filename} should contain its inline application script`);
    scripts.forEach((script) => new vm.Script(script[1], { filename }));
  }
  JSON.parse(fs.readFileSync(path.join(__dirname, "..", "vercel.json"), "utf8"));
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
    actor: "secretariat"
  });
  assert.equal(firstApproval.ok, true);
  assert.equal(firstApproval.data.registration.approvedBy, "secretariat");
  assert.ok(firstApproval.data.registration.approvedAt);
  assert.equal(harness.post("availability").data[0].approved, 1);

  const duplicateApproval = harness.post("decide", {
    id: unscFirst.id,
    status: "APPROVED",
    actor: "secretariat"
  });
  assert.equal(duplicateApproval.data.unchanged, true);
  assert.equal(harness.registrations()[0].auditTrail.length, 1);

  const full = harness.post("decide", {
    id: unscSecond.id,
    status: "APPROVED",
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
      actor: "secretariat"
    })),
    Promise.resolve().then(() => harness.post("decide", {
      id: cccSecond.id,
      status: "APPROVED",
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

test("bypass rate limiting is shared, lock-protected, and resets after its window", () => {
  const harness = createHarness();
  const key = "a".repeat(64);
  const attempts = Array.from({ length: 6 }, () =>
    harness.post("bypass-rate-limit", { rateLimitKey: key })
  );
  assert.deepEqual(attempts.map((result) => result.data.allowed), [
    true, true, true, true, true, false
  ]);
  assert.equal(harness.getLockAcquisitions(), 6);
  assert.equal(harness.context.SpreadsheetApp.getActive()
    .getSheetByName("RateLimits").rows[1][0], key);

  vm.runInContext(
    'SpreadsheetApp.getActive().getSheetByName("RateLimits").getRange(2, 2).setValues([[Date.now() - 900001]])',
    harness.context
  );
  assert.equal(harness.post("bypass-rate-limit", { rateLimitKey: key }).data.allowed, true);
});
