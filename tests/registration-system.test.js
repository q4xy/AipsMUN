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
  const sentEmails = [];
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
    Session: {
      getEffectiveUser: () => ({ getEmail: () => options.effectiveEmail || "saravanan.dev77@gmail.com" })
    },
    GmailApp: {
      getAliases: () => options.aliases || [],
      sendEmail: (...email) => {
        if (options.emailFailure) throw new Error(options.emailFailure);
        sentEmails.push(email);
      }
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
    sentEmails,
    getLockAcquisitions: () => lockAcquisitions,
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
      ["UNSC", "United Nations Security Council", 30, 0, 30, "OPEN", 0],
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
  assert.equal(harness.registrations()[0].id, "00000000-0000-4000-8000-000000000001");
  assert.equal(harness.registrations()[0].responses["Delegate name"], "Delegate One");
});

test("approval notification sends one premium email and persists SENT", () => {
  const harness = createHarness();
  harness.submitRow(2);
  const registration = harness.registrations()[0];

  const approved = harness.post("decide", {
    id: registration.id,
    status: "APPROVED",
    committee: "UNSC",
    actor: "Secretariat Administrator"
  });
  const repeated = harness.post("decide", {
    id: registration.id,
    status: "APPROVED",
    committee: "UNSC",
    actor: "Secretariat Administrator"
  });

  assert.equal(approved.data.registration.notificationStatus, "SENT");
  assert.ok(approved.data.registration.notificationAt);
  assert.equal(approved.data.registration.notificationError, "");
  assert.equal(repeated.data.unchanged, true);
  assert.equal(harness.sentEmails.length, 1);
  assert.equal(harness.sentEmails[0][0], "one@example.test");
  assert.match(harness.sentEmails[0][1], /Registration Approved/);
  assert.match(harness.sentEmails[0][3].htmlBody, /APPROVED/);
  assert.match(harness.sentEmails[0][3].htmlBody, /United Nations Security Council/);
  assert.equal(approved.data.registration.committee, "UNSC");
  assert.equal(harness.registrations()[0].committee, "UNSC");
  assert.match(harness.sentEmails[0][3].htmlBody, /00000000-0000-4000-8000-000000000001/);
  assert.equal(harness.sentEmails[0][3].name, "AIPS MUN 2026 Secretariat");
  assert.equal(harness.sentEmails[0][3].from, undefined);
  assert.ok(harness.auditLog().some(entry => entry.action === "EMAIL_NOTIFICATION_SENT"));
  const persisted = harness.registrations()[0];
  assert.equal(persisted.notificationStatus, "SENT");
  assert.ok(persisted.notificationAt);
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
    actor: "Admin"
  });

  assert.equal(approved.ok, true);
  assert.equal(approved.data.registration.committee, "ECOSOC");
  assert.equal(harness.registrations()[0].committee, "ECOSOC");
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
    actor: "Admin"
  });
  assert.equal(capacityRejected.ok, false);
  assert.equal(capacityRejected.code, 409);
  assert.equal(harness.registrations()[1].status, "PENDING");
});

test("approval rejects missing or unsubmitted committee preferences without changing the registration", () => {
  for (const committee of [undefined, "CCC"]) {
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
    assert.match(result.error, /submitted committee preferences/i);
    assert.equal(harness.registrations()[0].status, "PENDING");
    assert.equal(harness.registrations()[0].committee, "UNSC");
    assert.equal(harness.sentEmails.length, 0);
  }
});

test("rejection notification sends one respectful email and repeated rejection does not resend", () => {
  const harness = createHarness();
  harness.submitRow(2);
  const registration = harness.registrations()[0];

  harness.post("decide", { id: registration.id, status: "REJECTED", actor: "Admin" });
  const repeated = harness.post("decide", { id: registration.id, status: "REJECTED", actor: "Admin" });

  assert.equal(repeated.data.unchanged, true);
  assert.equal(harness.sentEmails.length, 1);
  assert.match(harness.sentEmails[0][1], /Registration Decision/);
  assert.match(harness.sentEmails[0][3].htmlBody, /REJECTED/);
  assert.match(harness.sentEmails[0][3].htmlBody, /Delegate One/);
  assert.match(harness.sentEmails[0][3].htmlBody, /United Nations Security Council/);
  assert.match(harness.sentEmails[0][3].htmlBody, /00000000-0000-4000-8000-000000000001/);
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
      ...(status === "APPROVED" ? { committee: "ECOSOC" } : {}),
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
    actor: "Admin"
  });
  const repeated = harness.post("decide", {
    id: registration.id,
    status: "APPROVED",
    committee: "UNSC",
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

test("preferred sender mismatch is not spoofed and notification is marked failed", () => {
  const harness = createHarness({ effectiveEmail: "another-account@example.test" });
  harness.submitRow(2);
  const registration = harness.registrations()[0];

  const result = harness.post("decide", {
    id: registration.id,
    status: "REJECTED",
    actor: "Admin"
  });

  assert.equal(result.data.registration.status, "REJECTED");
  assert.equal(result.data.registration.notificationStatus, "FAILED");
  assert.match(result.data.registration.notificationError, /must execute as saravanan\.dev77@gmail\.com/);
  assert.equal(harness.sentEmails.length, 0);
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
      assert.match(html, /\["Delegate", "Email", "Committee", "Submitted", "Status", "Details", "Actions"\]/);
      assert.match(
        html,
        /hiddenAccessTrigger\.addEventListener\("click", async \(\) => \{\s*try \{\s*await requestJson\("\/api\/auth"\);\s*window\.location\.assign\(DASHBOARD_PATH\)/
      );
      assert.match(html, /window\.location\.assign\(DASHBOARD_PATH\)/);
      assert.match(html, /const DASHBOARD_PATH = "\/aipsmun2026\/dashboard"/);
      assert.match(html, /window\.location\.assign\(LOGIN_PATH\)/);
      const stylesheet = fs.readFileSync(path.join(__dirname, "..", "secretariat.css"), "utf8");
      assert.match(stylesheet, /\.hidden-access-trigger\s*\{[^}]*width:\s*35px;[^}]*height:\s*35px;/s);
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

test("dashboard controls are wired and search and committee filters are present", () => {
  const html = fs.readFileSync(path.join(__dirname, "..", "secretariat.html"), "utf8");
  const stylesheet = fs.readFileSync(path.join(__dirname, "..", "secretariat.css"), "utf8");
  const script = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)][0][1];
  const requiredHandlers = [
    /approve\.addEventListener\("click"/,
    /reject\.addEventListener\("click"/,
    /removeRegistrationBtn\.addEventListener\("click"/,
    /viewLink\.target = "_blank"/,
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
  assert.match(script, /\/api\/committee-details\?committee=/);
  assert.match(script, /window\.location\.hash/);
  assert.match(script, /new Set\(\["UNSC", "ECOSOC", "CCC", "IPJ", "IPP"\]\)/);
  assert.doesNotMatch(script, /window\.open\(/);
  assert.match(script, /Registration ID/);
  assert.match(script, /Registration date/);
  assert.match(script, /body: JSON\.stringify\(\{ action: "removeRegistration"/);
  assert.match(script, /makeElement\("button", "Remove Registration"/);
  assert.match(script, /findResponse\(responses, \/email\/i\)/);
  assert.doesNotMatch(script, /clearSlots|restoreSlots|clearResponse/);
  assert.match(html, /result\?\.deleted !== true/);
  assert.match(stylesheet, /--bg-page:\s*#090909/i);
  assert.match(stylesheet, /--bg-card:\s*#171717/i);
  assert.match(stylesheet, /--bg-card-subtle:\s*#202020/i);
  assert.match(stylesheet, /backdrop-filter:\s*blur\(/);
  assert.match(stylesheet, /rgba\(23,\s*23,\s*23,\s*0\./);
});

test("approval popup presents the delegate's two actual preferences and requires one selection", () => {
  const html = fs.readFileSync(path.join(__dirname, "..", "secretariat.html"), "utf8");
  const script = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)][0][1];
  assert.match(script, /approve\.addEventListener\("click", \(\) => openApprovalDialog\(registration\)\)/);
  assert.match(script, /getCommitteePreferences\(registration\.responses\)/);
  assert.match(script, /label: index === 0 \? "1st Preference" : "2nd Preference"/);
  assert.match(script, /makeElement\("strong", preference\.display\)/);
  assert.match(script, /radio\.type = "radio"/);
  assert.match(script, /modalConfirmBtn\.disabled = true/);
  assert.match(script, /if \(!selectedCommittee\) return/);
  assert.match(script, /modalCancelBtn\.addEventListener\("click", closeModal\)/);
  const closeModal = script.match(/function closeModal\(\) \{([\s\S]*?)\n    \}/);
  assert.ok(closeModal);
  assert.doesNotMatch(closeModal[1], /requestJson|decide\(/);
  assert.match(script, /body: JSON\.stringify\(\{[\s\S]*?committee: assignedCommittee/);
  assert.match(script, /result\.registration\.committee !== assignedCommittee/);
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
    actor: "secretariat"
  });
  assert.equal(duplicateApproval.data.unchanged, true);
  assert.equal(harness.registrations()[0].auditTrail.length, 1);

  const full = harness.post("decide", {
    id: unscSecond.id,
    status: "APPROVED",
    committee: "UNSC",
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
      actor: "secretariat"
    })),
    Promise.resolve().then(() => harness.post("decide", {
      id: cccSecond.id,
      status: "APPROVED",
      committee: "CCC",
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
