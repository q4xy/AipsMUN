const REGISTRATION_HEADERS = [
  "id",
  "responseKey",
  "submittedAt",
  "committee",
  "responseJson",
  "status",
  "approvedAt",
  "approvedBy",
  "rejectedAt",
  "rejectedBy",
  "auditTrail",
  "deletedAt",
  "deletedBy",
  "notificationStatus",
  "notificationAt",
  "notificationError",
  "allocatedCountry",
  "allocationSlot",
  "allocationCommittee"
];

const AUDIT_HEADERS = [
  "timestamp",
  "actor",
  "action",
  "details"
];

const DEFAULT_CAPACITIES = {
  UNSC: 20,
  ECOSOC: 20,
  CCC: 20,
  IPJ: 6,
  IPP: 6
};

const COMMITTEE_NAMES = {
  UNSC: "United Nations Security Council",
  ECOSOC: "Economic and Social Council",
  CCC: "Continuous Crisis Committee",
  IPJ: "Investigative Print Journalism",
  IPP: "International Press Photography"
};
const OFFICIAL_CONTACT_EMAIL = "saravanan.1968@zionschool.ac.in";
const COUNTRY_MATRIX_COMMITTEES = ["ECOSOC", "UNSC", "CCC"];
const WORKBOOK_GREEN_EMAIL_APPROVALS = [
  ["UNSC", "K INIYAN SHREEKAR", "iniyanshreekar.1556@zionschool.ac.in", "South Africa"],
  ["UNSC", "TARUN VINAY", "tarunvinayn.20111042@zionschool.ac.in", "Russia"],
  ["UNSC", "Mohamed Haashir M", "mohammedhaashir.953@zionschool.ac.in", "France"],
  ["UNSC", "Viswalekshmi V", "viswalekshmi.2182@zionschool.ac.in", "USA"],
  ["UNSC", "D Anirudh", "anirudh.5792@zionschool.ac.in", "China"],
  ["UNSC", "Adrian Isaac", "adrianisaac.6966@zionschool.ac.in", "United Kingdom"],
  ["UNSC", "Prasannna Sachin E", "prasannasachine40920@zionschool.ac.in", "Japan"],
  ["UNSC", "Vithuchanth.D.K", "vithuchanthdk40146@zionschool.ac.in", "Israel"],
  ["UNSC", "Saarathy V.M", "saarathyvm40149@zionschool.ac.in", "Qatar"],
  ["UNSC", "ARLINE BESSIE GOLD B", "arlinebessiegold.1011@zionschool.ac.in", "Saudi Arabia"],
  ["UNSC", "NISHITHA", "nishithar.30110900@zionschool.ac.in", "Iran"],
  ["ECOSOC", "S S Tejasvin", "tejasvin.1679@zionschool.ac.in", "Colombia"],
  ["ECOSOC", "Shreevandhani", "shreevandhani.1936@zionschool.ac.in", "China"],
  ["ECOSOC", "Akshayaa KS", "akshayaa.1062@zionschool.ac.in", "India"],
  ["ECOSOC", "LEKSHAYA", "lekshayak.30110900@zionschool.ac.in", "Turkey"],
  ["CCC", "Vishwa.D", "vishwa.7266@zionschool.ac.in", "Australia"],
  ["CCC", "Raghunandhan Sureshbabu", "", "Gautemala"],
  ["CCC", "Sahasra.S", "sahasra.1921@zionschool.ac.in", "Indonesia"],
  ["CCC", "IMMACULATE CYNDRELLA.A", "immaculatecyndrella.5943@zionschool.ac.in", "Thailand"],
  ["CCC", "PRARTHANA PRASOON", "prathanaprasoon.6152@zionschool.ac.in", "India"],
  ["IPJ", "SYMONA ANDREA J", "symonaandrea.3980@zionschool.ac.in", ""],
  ["IPJ", "APARNA S", "aparna.6529@zionschool.ac.in", ""],
  ["IPP", "MERUSRI P", "merusri.1070@zionschool.ac.in", ""],
  ["IPP", "KOYEL", "koyel.5800@zionschool.ac.in", ""]
];
const HEALTH_STATE_PROPERTY = "REGISTRATION_HEALTH_STATE";
const HEALTH_EVENTS_PROPERTY = "REGISTRATION_HEALTH_EVENTS";
const HEALTH_INCIDENT_PROPERTY = "REGISTRATION_HEALTH_ACTIVE_INCIDENT";
const HEALTH_MONITOR_CONFIGURED_AT_PROPERTY = "REGISTRATION_HEALTH_MONITOR_CONFIGURED_AT";
const HEALTH_MONITOR_LAST_RUN_PROPERTY = "REGISTRATION_HEALTH_MONITOR_LAST_RUN_AT";
const HEALTH_EVENT_LIMIT = 20;
const DEFAULT_COUNTRY_MATRIX = {
  ECOSOC: [
    "South Africa", "Nigeria", "Kenya", "Egypt", "Rwanda", "Ethiopia", "India",
    "China", "Japan", "Singapore", "South Korea", "Indonesia", "Bangladesh",
    "Saudi Arabia", "Brazil", "Mexico", "Colombia", "Argentina", "North Korea",
    "United states of America", "Germany", "United Kingdom", "France", "Estonia",
    "Russian Federation", "Turkey"
  ],
  UNSC: [
    "United states of america", "United kingdom", "France", "Russian Federation",
    "China", "Iran", "Saudi Arabia", "Pakistan", "India", "Bahrain", "Egypt",
    "Turkiye", "Japan", "Germany", "United arab emirates", "Israel", "Qatar",
    "South Africa"
  ],
  CCC: [
    "United States", "China", "Russia", "United kingdom", "France", "India",
    "Brazil", "Indonesia", "Thailand", "Australia", "South Africa", "Ethiopia",
    "Egypt", "Somalia", "Kenya", "Iraq", "Gautemala", "Hondurus",
    "El salvador", "Nicaragua"
  ]
};

function doPost(event) {
  let request = null;
  try {
    request = JSON.parse(event.postData.contents || "{}");
    const expectedToken = PropertiesService.getScriptProperties()
      .getProperty("REGISTRATION_BACKEND_TOKEN");

    if (!expectedToken || !constantTimeEquals_(request.token, expectedToken)) {
      return jsonOutput_({ ok: false, code: 401, error: "Unauthorized." });
    }

    const result = withScriptLock_(function () {
      if (!["systemHealth", "syncNow"].includes(request.action)) ensureSchema_();
      return dispatchRequest_(request);
    });
    return jsonOutput_({ ok: true, data: result });
  } catch (error) {
    const healthAction = request && ["systemHealth", "syncNow"].includes(request.action);
    if (!healthAction && (!Number.isInteger(error.code) || error.code >= 500)) {
      console.error(error);
    }
    return jsonOutput_({
      ok: false,
      code: error.code || 500,
      error: healthAction
        ? request.action === "syncNow"
          ? "Registration synchronization failed. Review System Health and Apps Script Executions."
          : "System health diagnostics could not be completed."
        : error.message || "Registration backend error."
    });
  }
}

function installRegistrationSync() {
  return withScriptLock_(function () {
    const spreadsheet = SpreadsheetApp.getActive();
    ensureSchema_();
    const responseSheet = formResponseSheet_(spreadsheet);
    const triggers = ScriptApp.getProjectTriggers().filter(function (trigger) {
      return trigger.getHandlerFunction() === "onRegistrationFormSubmit";
    });
    let matchingTrigger = false;
    let removedTriggerCount = 0;
    triggers.forEach(function (trigger) {
      const matches = trigger.getEventType() === ScriptApp.EventType.ON_FORM_SUBMIT &&
        trigger.getTriggerSourceId() === spreadsheet.getId();
      if (matches && !matchingTrigger) {
        matchingTrigger = true;
      } else {
        ScriptApp.deleteTrigger(trigger);
        removedTriggerCount += 1;
      }
    });
    if (!matchingTrigger) {
      ScriptApp.newTrigger("onRegistrationFormSubmit")
        .forSpreadsheet(spreadsheet)
        .onFormSubmit()
        .create();
    }
    const monitorTriggers = ScriptApp.getProjectTriggers().filter(function (trigger) {
      return trigger.getHandlerFunction() === "monitorRegistrationSync";
    });
    monitorTriggers.forEach(function (trigger) {
      ScriptApp.deleteTrigger(trigger);
      removedTriggerCount += 1;
    });
    ScriptApp.newTrigger("monitorRegistrationSync")
      .timeBased()
      .everyMinutes(5)
      .create();
    PropertiesService.getScriptProperties()
      .setProperty(HEALTH_MONITOR_CONFIGURED_AT_PROPERTY, new Date().toISOString());
    PropertiesService.getScriptProperties()
      .deleteProperty(HEALTH_MONITOR_LAST_RUN_PROPERTY);
    console.log(JSON.stringify({
      event: "registration_sync_trigger_installed",
      sourceSheet: responseSheet.getName(),
      created: !matchingTrigger,
      removedDuplicateOrMisconfiguredTriggers: removedTriggerCount
    }));
    return verifyRegistrationSync_();
  });
}

function authorizeEmailNotifications() {
  GmailApp.getRemainingDailyQuota();
  const executingAccount = String(Session.getEffectiveUser().getEmail() || "").trim();
  return "Gmail notification service authorized for the Apps Script execution account" +
    (executingAccount ? " " + executingAccount : "") + ". Messages will use that account as sender.";
}

function authorizeRegistrationHealthAlerts() {
  MailApp.getRemainingDailyQuota();
  return "System health alert permissions are authorized for the Apps Script execution account.";
}

function onRegistrationFormSubmit(event) {
  if (!event || !event.range) {
    throw new Error("The spreadsheet form-submit event is missing its response row.");
  }
  try {
    return withScriptLock_(function () {
      const spreadsheet = SpreadsheetApp.getActive();
      const responseSheet = formResponseSheet_(spreadsheet);
      const source = event.range.getSheet();
      if (source.getSheetId() !== responseSheet.getSheetId()) {
        console.log(JSON.stringify({
          event: "registration_sync_ignored",
          reason: "unexpected_response_sheet"
        }));
        return false;
      }
      ensureSchema_();
      const imported = importResponseRow_(source, event.range.getRow());
      const summary = { examined: 1, imported: imported ? 1 : 0, alreadyPresent: imported ? 0 : 1, skipped: 0 };
      completeRegistrationSync_(summary, "form_submit");
      console.log(JSON.stringify({
        event: "registration_sync_form_submit",
        imported: imported,
        row: event.range.getRow()
      }));
      return imported;
    });
  } catch (error) {
    withScriptLock_(function () {
      recordRegistrationSyncFailure_("form_submit", error);
    });
    throw error;
  }
}

function syncExistingResponses() {
  return withScriptLock_(function () {
    ensureSchema_();
    return syncExistingResponsesLocked_();
  });
}

function syncExistingResponsesLocked_() {
  try {
    const spreadsheet = SpreadsheetApp.getActive();
    const source = formResponseSheet_(spreadsheet);
    const registrationsResult = inspectRegistrationsSheet_(spreadsheet);
    if (!registrationsResult.sheet) {
      throw new Error("The Registrations destination is unavailable or has an invalid schema.");
    }
    const knownResponses = readKnownResponses_();
    const lastRow = source.getLastRow();
    const lastColumn = source.getLastColumn();
    const summary = { sourceSheet: source.getName(), examined: 0, imported: 0, alreadyPresent: 0, skipped: 0 };
    if (lastRow < 2 || lastColumn < 1) {
      completeRegistrationSync_(summary, "backfill");
      console.log(JSON.stringify({ event: "registration_sync_backfill", ...summary }));
      return summary;
    }
    const headers = source.getRange(1, 1, 1, lastColumn).getDisplayValues()[0];
    const sourceRows = source.getRange(2, 1, lastRow - 1, lastColumn).getDisplayValues();
    const registrationSheet = spreadsheet.getSheetByName("Registrations");
    const registrationHeaders = registrationSheet.getRange(
      1, 1, 1, registrationSheet.getLastColumn()
    ).getDisplayValues()[0];
    const pendingRows = [];
    for (let row = 2; row <= lastRow; row += 1) {
      summary.examined += 1;
      const sourceValues = sourceRows[row - 2];
      if (sourceValues.every(function (value) { return value === ""; })) {
        summary.skipped += 1;
        continue;
      }
      const registrationRow = buildImportedRegistrationRow_(
        source,
        headers,
        sourceValues,
        knownResponses,
        registrationHeaders
      );
      if (registrationRow.row) {
        pendingRows.push(registrationRow.row);
        summary.imported += 1;
      } else if (registrationRow.skipReason.indexOf("duplicate_") === 0) {
        summary.alreadyPresent += 1;
      } else {
        summary.skipped += 1;
      }
    }
    if (pendingRows.length) {
      registrationSheet.getRange(
        registrationSheet.getLastRow() + 1,
        1,
        pendingRows.length,
        registrationHeaders.length
      ).setValues(pendingRows);
    }
    completeRegistrationSync_(summary, "backfill");
    console.log(JSON.stringify({ event: "registration_sync_backfill", ...summary }));
    return summary;
  } catch (error) {
    recordRegistrationSyncFailure_("backfill", error);
    throw error;
  }
}

function verifyRegistrationSync() {
  return withScriptLock_(function () {
    ensureSchema_();
    return verifyRegistrationSync_();
  });
}

function verifyRegistrationSync_() {
  const spreadsheet = SpreadsheetApp.getActive();
  const source = formResponseSheet_(spreadsheet);
  const matchingTriggers = ScriptApp.getProjectTriggers().filter(function (trigger) {
    return trigger.getHandlerFunction() === "onRegistrationFormSubmit" &&
      trigger.getEventType() === ScriptApp.EventType.ON_FORM_SUBMIT &&
      trigger.getTriggerSourceId() === spreadsheet.getId();
  });
  const knownResponses = readKnownResponses_();
  const lastRow = source.getLastRow();
  const lastColumn = source.getLastColumn();
  let pendingImportCount = 0;
  if (lastRow > 1 && lastColumn > 0) {
    const headers = source.getRange(1, 1, 1, lastColumn).getDisplayValues()[0];
    const rows = source.getRange(2, 1, lastRow - 1, lastColumn).getDisplayValues();
    rows.forEach(function (values, index) {
      if (values.every(function (value) { return value === ""; })) return;
      const response = responseFromRow_(headers, values);
      if (!response) return;
      const responseKey = responseKeyForRow_(source, response);
      const fingerprint = responseFingerprint_(response);
      if (!knownResponses.keys.has(responseKey) &&
          !knownResponses.fingerprints.has(fingerprint)) pendingImportCount += 1;
    });
  }
  const result = {
    sourceSheet: source.getName(),
    matchingTriggerCount: matchingTriggers.length,
    matchingMonitorTriggerCount: ScriptApp.getProjectTriggers().filter(function (trigger) {
      return trigger.getHandlerFunction() === "monitorRegistrationSync";
    }).length,
    pendingImportCount: pendingImportCount
  };
  console.log(JSON.stringify({ event: "registration_sync_verification", ...result }));
  return result;
}

function monitorRegistrationSync() {
  return withScriptLock_(function () {
    try {
      PropertiesService.getScriptProperties()
        .setProperty(HEALTH_MONITOR_LAST_RUN_PROPERTY, new Date().toISOString());
      const health = inspectRegistrationSync_();
      evaluateRegistrationHealth_(health);
      console.log(JSON.stringify({
        event: "registration_health_monitor",
        status: health.overallStatus,
        missing: health.missingRegistrations,
        sourceConnected: health.sourceConnection.status === "CONNECTED",
        registrationsConnected: health.registrationsConnection.status === "CONNECTED"
      }));
      return health;
    } catch (error) {
      PropertiesService.getScriptProperties()
        .setProperty(HEALTH_MONITOR_LAST_RUN_PROPERTY, new Date().toISOString());
      recordRegistrationSyncFailure_("health_monitor", error);
      throw error;
    }
  });
}

function propertiesDate_(key) {
  const value = PropertiesService.getScriptProperties().getProperty(key);
  if (!value) return null;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
}

function getRegistrationSyncHealth_() {
  const health = inspectRegistrationSync_();
  evaluateRegistrationHealth_(health);
  return health;
}

function inspectRegistrationSync_() {
  const spreadsheet = SpreadsheetApp.getActive();
  const previousState = readHealthState_();
  const sourceResult = inspectFormResponseSheet_(spreadsheet);
  const registrationsResult = inspectRegistrationsSheet_(spreadsheet);
  const syncTriggers = ScriptApp.getProjectTriggers().filter(function (trigger) {
    return trigger.getHandlerFunction() === "onRegistrationFormSubmit";
  });
  const matchingSyncTriggers = syncTriggers.filter(function (trigger) {
    return trigger.getEventType() === ScriptApp.EventType.ON_FORM_SUBMIT &&
      trigger.getTriggerSourceId() === spreadsheet.getId();
  });
  const monitorTriggers = ScriptApp.getProjectTriggers().filter(function (trigger) {
    return trigger.getHandlerFunction() === "monitorRegistrationSync";
  });
  const matchingMonitorTriggers = monitorTriggers.filter(function (trigger) {
    return trigger.getEventType() === ScriptApp.EventType.CLOCK;
  });

  let totalSourceResponses = 0;
  let missingRegistrations = 0;
  let totalSynchronizedRegistrations = 0;
  if (sourceResult.sheet && registrationsResult.sheet) {
    const knownResponses = readKnownResponses_();
    totalSynchronizedRegistrations = knownResponses.registrationCount;
    const lastRow = sourceResult.sheet.getLastRow();
    const lastColumn = sourceResult.sheet.getLastColumn();
    if (lastRow > 1 && lastColumn > 0) {
      const headers = sourceResult.sheet.getRange(1, 1, 1, lastColumn).getDisplayValues()[0];
      const values = sourceResult.sheet.getRange(2, 1, lastRow - 1, lastColumn).getDisplayValues();
      values.forEach(function (sourceValues) {
        if (sourceValues.every(function (value) { return value === ""; })) return;
        totalSourceResponses += 1;
        const response = responseFromRow_(headers, sourceValues);
        const fingerprint = responseFingerprint_(response);
        if (!knownResponses.fingerprints.has(fingerprint)) missingRegistrations += 1;
      });
    }
  }

  const sourceConnection = {
    status: sourceResult.sheet ? "CONNECTED" : "FAILED",
    sheetName: sourceResult.sheet ? sourceResult.sheet.getName() : sourceResult.error
  };
  const registrationsConnection = {
    status: registrationsResult.sheet ? "CONNECTED" : "FAILED",
    sheetName: registrationsResult.sheet ? registrationsResult.sheet.getName() : "Registrations",
    missingHeaders: registrationsResult.missingHeaders
  };
  const triggerStatus = matchingSyncTriggers.length === 1 && syncTriggers.length === 1
    ? "HEALTHY"
    : matchingSyncTriggers.length ? "WARNING" : "FAILED";
  const monitorTriggerStatus = matchingMonitorTriggers.length === 1 && monitorTriggers.length === 1
    ? "HEALTHY"
    : "FAILED";
  const monitorConfiguredAt = propertiesDate_(
    HEALTH_MONITOR_CONFIGURED_AT_PROPERTY
  );
  const monitorLastRunAt = propertiesDate_(HEALTH_MONITOR_LAST_RUN_PROPERTY);
  const monitorReferenceAt = monitorLastRunAt || monitorConfiguredAt;
  const monitorIsFresh = monitorReferenceAt &&
    Date.now() - monitorReferenceAt.getTime() <= 10 * 60 * 1000;
  const effectiveMonitorStatus = monitorTriggerStatus === "HEALTHY" && monitorIsFresh
    ? "HEALTHY"
    : "FAILED";
  const lastError = previousState.lastError || "";
  let overallStatus = "HEALTHY";
  if (sourceConnection.status !== "CONNECTED" ||
      registrationsConnection.status !== "CONNECTED" ||
      triggerStatus === "FAILED" ||
      effectiveMonitorStatus === "FAILED" ||
      lastError) {
    overallStatus = "FAILED";
  } else if (triggerStatus !== "HEALTHY" || missingRegistrations > 0 ||
      !healthAlertEmail_()) {
    overallStatus = "WARNING";
  }

  const state = {
    lastSuccessfulSyncAt: previousState.lastSuccessfulSyncAt || "",
    lastError: lastError
  };
  return {
    overallStatus: overallStatus,
    sourceConnection: sourceConnection,
    registrationsConnection: registrationsConnection,
    formSubmitTrigger: {
      status: triggerStatus,
      matchingCount: matchingSyncTriggers.length,
      totalHandlerCount: syncTriggers.length
    },
    monitorTrigger: {
      status: effectiveMonitorStatus,
      count: matchingMonitorTriggers.length,
      lastRunAt: monitorLastRunAt ? monitorLastRunAt.toISOString() : ""
    },
    lastSuccessfulSyncAt: state.lastSuccessfulSyncAt,
    totalSourceResponses: totalSourceResponses,
    totalSynchronizedRegistrations: totalSynchronizedRegistrations,
    missingRegistrations: missingRegistrations,
    lastError: state.lastError || "No synchronization errors recorded.",
    alertConfiguration: healthAlertEmail_() ? "CONFIGURED" : "NOT_CONFIGURED",
    recentEvents: readHealthEvents_()
  };
}

function inspectFormResponseSheet_(spreadsheet) {
  try {
    const sheet = formResponseSheet_(spreadsheet);
    if (sheet.getLastColumn() < 1 ||
        !sheet.getRange(1, 1, 1, sheet.getLastColumn()).getDisplayValues()[0]
          .some(function (header) { return String(header || "").trim(); })) {
      return { sheet: null, error: "Form response headers unavailable" };
    }
    return { sheet: sheet, error: "" };
  } catch (error) {
    return { sheet: null, error: "Form response sheet unavailable" };
  }
}

function inspectRegistrationsSheet_(spreadsheet) {
  const sheet = spreadsheet.getSheetByName("Registrations");
  if (!sheet || sheet.getLastColumn() < 1) {
    return { sheet: null, missingHeaders: REGISTRATION_HEADERS.slice() };
  }
  const headers = sheet.getRange(1, 1, 1, sheet.getLastColumn()).getDisplayValues()[0];
  const missingHeaders = REGISTRATION_HEADERS.filter(function (header) {
    return headers.indexOf(header) < 0;
  });
  return { sheet: missingHeaders.length ? null : sheet, missingHeaders: missingHeaders };
}

function completeRegistrationSync_(summary, source) {
  const properties = PropertiesService.getScriptProperties();
  const state = readHealthState_();
  const timestamp = new Date().toISOString();
  state.lastSuccessfulSyncAt = timestamp;
  state.lastError = "";
  properties.setProperty(HEALTH_STATE_PROPERTY, JSON.stringify(state));
  recordHealthEvent_(
    "SYNCHRONIZATION_COMPLETED",
    "HEALTHY",
    "Registration synchronization completed (" + source + "): " +
      summary.examined + " examined, " + summary.imported + " imported, " +
      summary.alreadyPresent + " already present, " + summary.skipped + " skipped.",
    "Completed"
  );
  evaluateRegistrationHealth_(inspectRegistrationSync_());
}

function recordRegistrationSyncFailure_(source, error) {
  const properties = PropertiesService.getScriptProperties();
  const state = readHealthState_();
  const errorType = error && typeof error.name === "string"
    ? error.name.replace(/[^A-Za-z0-9_]/g, "").slice(0, 40)
    : "Error";
  const safeError = "Synchronization failed (" + (errorType || "Error") +
    "). Review Apps Script Executions for technical details.";
  state.lastError = safeError;
  properties.setProperty(HEALTH_STATE_PROPERTY, JSON.stringify(state));
  recordHealthEvent_(
    "SYNCHRONIZATION_FAILED",
    "FAILED",
    "Registration synchronization failed during " + source + ".",
    "Failed"
  );
  notifyRegistrationHealthIncident_("registration_sync_degraded", safeError);
}

function evaluateRegistrationHealth_(health) {
  const issues = [];
  if (health.sourceConnection.status !== "CONNECTED") issues.push("source_unavailable");
  if (health.registrationsConnection.status !== "CONNECTED") issues.push("registrations_unavailable");
  if (health.formSubmitTrigger.status !== "HEALTHY") issues.push("form_trigger_unhealthy");
  if (health.monitorTrigger.status !== "HEALTHY") issues.push("monitor_trigger_unhealthy");
  if (health.missingRegistrations > 0) issues.push("responses_missing");
  if (health.overallStatus === "FAILED" && health.lastError !== "No synchronization errors recorded.") {
    issues.push("synchronization_error");
  }

  const properties = PropertiesService.getScriptProperties();
  const activeIncident = properties.getProperty(HEALTH_INCIDENT_PROPERTY) || "";
  if (issues.length) {
    const incidentKey = "registration_sync_degraded";
    if (activeIncident !== incidentKey) {
      properties.setProperty(HEALTH_INCIDENT_PROPERTY, incidentKey);
      recordHealthEvent_(
        "HEALTH_INCIDENT",
        health.overallStatus,
        "Registration synchronization requires attention: " + issues.join(", ") + ".",
        "Open System Health and use Sync Now after resolving configuration issues."
      );
      notifyRegistrationHealthIncident_(incidentKey, "Registration synchronization requires attention.");
    }
  } else if (activeIncident) {
    properties.deleteProperty(HEALTH_INCIDENT_PROPERTY);
    recordHealthEvent_(
      "HEALTH_RECOVERED",
      "HEALTHY",
      "Registration synchronization returned to normal.",
      "All source responses are synchronized and required triggers are present."
    );
    sendRegistrationHealthRecovery_();
  }
}

function notifyRegistrationHealthIncident_(incidentKey, description) {
  const properties = PropertiesService.getScriptProperties();
  const currentIncident = properties.getProperty(HEALTH_INCIDENT_PROPERTY) || "";
  if (currentIncident === incidentKey && properties.getProperty("REGISTRATION_HEALTH_ALERT_SENT") === incidentKey) {
    return;
  }
  properties.setProperty(HEALTH_INCIDENT_PROPERTY, incidentKey);
  const email = healthAlertEmail_();
  if (!email) return;
  try {
    MailApp.sendEmail({
      to: email,
      subject: "AIPS MUN 2026 registration synchronization alert",
      body: description + "\n\nOpen the authenticated Secretariat System Health page for diagnostics."
    });
    properties.setProperty("REGISTRATION_HEALTH_ALERT_SENT", incidentKey);
  } catch (error) {
    recordHealthEvent_(
      "ALERT_DELIVERY_FAILED",
      "WARNING",
      "A system health alert could not be delivered.",
      "Check Apps Script mail authorization and the configured administrator alert address."
    );
  }
}

function sendRegistrationHealthRecovery_() {
  const properties = PropertiesService.getScriptProperties();
  const email = healthAlertEmail_();
  if (email) {
    try {
      MailApp.sendEmail({
        to: email,
        subject: "AIPS MUN 2026 registration synchronization recovered",
        body: "Registration synchronization has returned to normal. All current form responses are synchronized."
      });
    } catch (error) {
      recordHealthEvent_(
        "RECOVERY_ALERT_FAILED",
        "WARNING",
        "The synchronization recovery notice could not be delivered.",
        "Check Apps Script mail authorization and the configured administrator alert address."
      );
    }
  }
  properties.deleteProperty("REGISTRATION_HEALTH_ALERT_SENT");
}

function healthAlertEmail_() {
  const email = String(
    PropertiesService.getScriptProperties().getProperty("REGISTRATION_HEALTH_ALERT_EMAIL") || ""
  ).trim();
  return /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email) ? email : "";
}

function readHealthState_() {
  const raw = PropertiesService.getScriptProperties().getProperty(HEALTH_STATE_PROPERTY);
  if (!raw) return { lastSuccessfulSyncAt: "", lastError: "" };
  try {
    const state = JSON.parse(raw);
    return {
      lastSuccessfulSyncAt: String(state.lastSuccessfulSyncAt || ""),
      lastError: String(state.lastError || "")
    };
  } catch (error) {
    return { lastSuccessfulSyncAt: "", lastError: "Health state could not be read." };
  }
}

function readHealthEvents_() {
  const raw = PropertiesService.getScriptProperties().getProperty(HEALTH_EVENTS_PROPERTY);
  if (!raw) return [];
  try {
    const events = JSON.parse(raw);
    return Array.isArray(events) ? events.slice(-HEALTH_EVENT_LIMIT).reverse() : [];
  } catch (error) {
    return [];
  }
}

function recordHealthEvent_(eventType, severity, description, recoveryResult) {
  const properties = PropertiesService.getScriptProperties();
  const events = readHealthEvents_().reverse();
  events.push({
    timestamp: new Date().toISOString(),
    eventType: String(eventType),
    severity: String(severity),
    description: String(description),
    recoveryResult: String(recoveryResult)
  });
  properties.setProperty(
    HEALTH_EVENTS_PROPERTY,
    JSON.stringify(events.slice(-HEALTH_EVENT_LIMIT))
  );
}

function dispatchRequest_(request) {
  switch (request.action) {
    case "availability":
      return getAvailability_();
    case "registrations":
      return getRegistrationDashboard_(request.status);
    case "systemHealth":
      return getRegistrationSyncHealth_();
    case "syncNow":
      return syncExistingResponsesLocked_();
    case "committeeDetails":
      return getCommitteeDetails_(request.committee);
    case "countryMatrix":
      return getCountryMatrix_();
    case "getRegistration":
      return getRegistrationById_(request.id);
    case "decide":
      return decideRegistration_(request);
    case "sendManualConfirmation":
      return sendManualConfirmation_(request);
    case "backfillManualConfirmations":
      return backfillManualConfirmations_(request);
    case "syncWorkbookGreenApprovals":
      return syncWorkbookGreenApprovals_(request);
    case "clearCountrySlots":
      return clearCountrySlots_(request);
    case "retryNotification":
      return retryDecisionNotification_(request);
    case "removeRegistration":
      return removeRegistration_(request);
    case "auditLog":
      return getAuditLog_();
    default:
      throw backendError_(400, "Unsupported backend action.");
  }
}

function retryDecisionNotification_(request) {
  const registrationId = String(request.id || "");
  const actor = String(request.actor || "").trim();
  if (!/^[0-9a-f-]{36}$/i.test(registrationId)) {
    throw backendError_(400, "Invalid registration id.");
  }
  if (!actor || actor.length > 120) {
    throw backendError_(400, "Invalid administrator identity.");
  }
  const sheet = SpreadsheetApp.getActive().getSheetByName("Registrations");
  const rows = readRegistrationRows_(sheet);
  const index = rows.findIndex(function (registration) {
    return registration.id === registrationId && !registration.deletedAt;
  });
  if (index < 0) throw backendError_(404, "Registration not found.");

  const registration = rows[index];
  if (!["APPROVED", "REJECTED"].includes(registration.status)) {
    throw backendError_(409, "Only approved or rejected registrations have decision notifications.");
  }
  if (registration.notificationStatus !== "FAILED") {
    throw backendError_(409, "Only failed email notifications can be retried.");
  }

  const timestamp = new Date().toISOString();
  recordAuditLogEntry_({
    timestamp: timestamp,
    actor: actor,
    action: "EMAIL_NOTIFICATION_RETRY",
    details: "Retrying failed " + registration.status + " email notification for registration " +
      registration.id + " (" + registration.committee + ")."
  });
  sendDecisionNotification_(sheet, index + 2, registration, registration.status, timestamp);
  return { registration: registration, retried: true };
}

function sendManualConfirmation_(request) {
  const actor = String(request.actor || "").trim();
  const name = String(request.name || "").trim();
  const recipient = String(request.email || "").trim();
  const committee = normalizeCommittee_(request.committee || "");
  const country = String(request.country || "").trim();
  if (!actor || actor.length > 120) {
    throw backendError_(400, "Invalid administrator identity.");
  }
  if (!name || name.length > 120) {
    throw backendError_(400, "Enter a delegate name of 1 to 120 characters.");
  }
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(recipient) || recipient.length > 254) {
    throw backendError_(400, "Enter a valid delegate email address.");
  }
  const sheet = SpreadsheetApp.getActive().getSheetByName("Registrations");
  const registrations = readRegistrationRows_(sheet);
  if (registrations.some(function (registration) {
    return registeredEmail_(registration).toLowerCase() === recipient.toLowerCase();
  })) {
    throw backendError_(409, "This email already has a registration. Use its registration decision instead.");
  }
  const usesCountryAllocation = COUNTRY_MATRIX_COMMITTEES.includes(committee);
  if (!usesCountryAllocation && !["IPJ", "IPP"].includes(committee)) {
    throw backendError_(400, "Select a valid committee.");
  }
  if (registrations.filter(function (registration) {
    return !registration.deletedAt &&
      registration.status === "APPROVED" &&
      registration.committee === committee;
  }).length >= getCapacities_()[committee]) {
    throw backendError_(409, "The selected committee is full.");
  }
  let allocationSlot = "";
  if (usesCountryAllocation) {
    const committeeMatrix = getCountryMatrix_(registrations).find(function (item) {
      return item.committee === committee;
    });
    const countryEntry = committeeMatrix && committeeMatrix.countries.find(function (entry) {
      return entry.country === country;
    });
    if (!countryEntry) {
      throw backendError_(400, "Select a country from the selected committee's country list.");
    }
    const availableSlot = countryEntry.slots.find(function (slot) {
      return slot.status === "AVAILABLE";
    });
    if (!availableSlot) {
      throw backendError_(409, "No available delegate slot remains for this country.");
    }
    allocationSlot = availableSlot.slot;
  } else if (country) {
    throw backendError_(400, "IPJ and IPP confirmations do not use country allocations.");
  }

  const timestamp = new Date().toISOString();
  const registration = {
    id: Utilities.getUuid(),
    committee: committee,
    allocatedCountry: country,
    allocationSlot: allocationSlot,
    allocationCommittee: usesCountryAllocation ? committee : "",
    responses: { "Email Address": recipient, "Delegate name": name },
    status: "APPROVED",
    approvedAt: timestamp,
    approvedBy: actor,
    auditTrail: [{
      from: "MANUAL",
      to: "APPROVED",
      actor: actor,
      at: timestamp,
      committee: committee,
      ...(usesCountryAllocation ? {
        country: country,
        allocationSlot: allocationSlot,
        allocationCommittee: committee
      } : {})
    }],
    notificationStatus: "SENT",
    notificationAt: timestamp,
    notificationError: ""
  };
  let deliveryError = "";
  const executingAccount = String(Session.getEffectiveUser().getEmail() || "").trim();
  try {
    GmailApp.sendEmail(
      recipient,
      decisionEmailSubject_("APPROVED"),
      buildDecisionEmailText_(registration, "APPROVED"),
      {
        htmlBody: buildDecisionEmailHtml_(registration, "APPROVED"),
        name: "AIPS MUN 2026 Secretariat"
      }
    );
  } catch (error) {
    deliveryError = String(error.message || "Email delivery failed.");
  }
  if (deliveryError) {
    recordAuditLogEntry_({
      timestamp: timestamp,
      actor: actor,
      action: "MANUAL_DELEGATE_CONFIRMATION_FAILED",
      details: "Manual slot confirmation for " + name + " (" + recipient +
        ") in " + committee + (country ? " / " + country : "") +
        " failed: " + deliveryError
    });
    throw backendError_(502, "The confirmation email could not be sent: " + deliveryError);
  }
  appendManualConfirmationRegistration_(sheet, registration, timestamp);
  recordAuditLogEntry_({
    timestamp: timestamp,
    actor: actor,
    action: "MANUAL_DELEGATE_CONFIRMATION_SENT",
    details: "Manual slot confirmation sent to " + recipient + " for " +
      name + " (" + committee + (country ? " / " + country : "") +
      "). Gmail accepted the send request; recipient delivery is not confirmed." +
      (executingAccount ? " Apps Script execution account: " + executingAccount : "")
  });
  return {
    sent: true,
    recipient: recipient,
    name: name,
    committee: committee,
    country: country,
    allocationSlot: allocationSlot
  };
}

function appendManualConfirmationRegistration_(sheet, registration, timestamp) {
  const values = {
    id: registration.id,
    responseKey: "manual-confirmation:" + registration.id,
    submittedAt: timestamp,
    committee: registration.committee,
    responseJson: JSON.stringify(registration.responses),
    status: "APPROVED",
    approvedAt: timestamp,
    approvedBy: registration.approvedBy,
    auditTrail: JSON.stringify(registration.auditTrail),
    notificationStatus: "SENT",
    notificationAt: timestamp,
    notificationError: registration.notificationError,
    allocatedCountry: registration.allocatedCountry,
    allocationSlot: registration.allocationSlot,
    allocationCommittee: registration.allocationCommittee
  };
  sheet.appendRow(REGISTRATION_HEADERS.map(function (header) {
    return Object.prototype.hasOwnProperty.call(values, header) ? values[header] : "";
  }));
}

function backfillManualConfirmations_(request) {
  const actor = String(request.actor || "").trim();
  if (!actor || actor.length > 120) {
    throw backendError_(400, "Invalid administrator identity.");
  }
  const spreadsheet = SpreadsheetApp.getActive();
  const auditSheet = spreadsheet.getSheetByName("AuditLog");
  if (!auditSheet || auditSheet.getLastRow() < 2) {
    return { imported: 0, skippedExisting: 0, skippedUnavailable: 0, skippedInvalid: 0 };
  }

  const sheet = spreadsheet.getSheetByName("Registrations");
  const registrations = readRegistrationRows_(sheet);
  const auditRows = auditSheet.getRange(
    2, 1, auditSheet.getLastRow() - 1, AUDIT_HEADERS.length
  ).getValues();
  const summary = { imported: 0, skippedExisting: 0, skippedUnavailable: 0, skippedInvalid: 0 };

  auditRows.forEach(function (row, index) {
    if (String(row[2] || "") !== "MANUAL_DELEGATE_CONFIRMATION_SENT") return;
    const parsed = parseManualConfirmationAudit_(String(row[3] || ""));
    if (!parsed) {
      summary.skippedInvalid += 1;
      return;
    }
    if (registrations.some(function (registration) {
      return registeredEmail_(registration).toLowerCase() === parsed.email.toLowerCase();
    })) {
      summary.skippedExisting += 1;
      return;
    }

    const usesCountryAllocation = COUNTRY_MATRIX_COMMITTEES.includes(parsed.committee);
    if (registrations.filter(function (registration) {
      return !registration.deletedAt &&
        registration.status === "APPROVED" &&
        registration.committee === parsed.committee;
    }).length >= getCapacities_()[parsed.committee]) {
      summary.skippedUnavailable += 1;
      return;
    }
    let allocationSlot = "";
    if (usesCountryAllocation) {
      const matrix = getCountryMatrix_(registrations).find(function (item) {
        return item.committee === parsed.committee;
      });
      const countryEntry = matrix && matrix.countries.find(function (entry) {
        return entry.country === parsed.country;
      });
      const availableSlot = countryEntry && countryEntry.slots.find(function (slot) {
        return slot.status === "AVAILABLE";
      });
      if (!availableSlot) {
        summary.skippedUnavailable += 1;
        return;
      }
      allocationSlot = availableSlot.slot;
    }

    const timestamp = timestampString_(row[0]) || new Date().toISOString();
    const registration = {
      id: Utilities.getUuid(),
      responseKey: "manual-confirmation-audit:" + (index + 2),
      submittedAt: timestamp,
      committee: parsed.committee,
      responses: { "Email Address": parsed.email, "Delegate name": parsed.name },
      status: "APPROVED",
      approvedAt: timestamp,
      approvedBy: String(row[1] || actor),
      auditTrail: [{
        from: "MANUAL",
        to: "APPROVED",
        actor: String(row[1] || actor),
        at: timestamp,
        committee: parsed.committee,
        ...(usesCountryAllocation ? {
          country: parsed.country,
          allocationSlot: allocationSlot,
          allocationCommittee: parsed.committee
        } : {})
      }],
      notificationStatus: "SENT",
      notificationAt: timestamp,
      notificationError: "",
      allocatedCountry: usesCountryAllocation ? parsed.country : "",
      allocationSlot: allocationSlot,
      allocationCommittee: usesCountryAllocation ? parsed.committee : ""
    };
    const values = {
      id: registration.id,
      responseKey: registration.responseKey,
      submittedAt: registration.submittedAt,
      committee: registration.committee,
      responseJson: JSON.stringify(registration.responses),
      status: registration.status,
      approvedAt: registration.approvedAt,
      approvedBy: registration.approvedBy,
      auditTrail: JSON.stringify(registration.auditTrail),
      notificationStatus: registration.notificationStatus,
      notificationAt: registration.notificationAt,
      notificationError: registration.notificationError,
      allocatedCountry: registration.allocatedCountry,
      allocationSlot: registration.allocationSlot,
      allocationCommittee: registration.allocationCommittee
    };
    sheet.appendRow(REGISTRATION_HEADERS.map(function (header) {
      return Object.prototype.hasOwnProperty.call(values, header) ? values[header] : "";
    }));
    registrations.push(registration);
    summary.imported += 1;
  });

  recordAuditLogEntry_({
    actor: actor,
    action: "MANUAL_CONFIRMATIONS_BACKFILLED",
    details: "Imported " + summary.imported +
      " past successful manual confirmations into approved registrations; skipped " +
      summary.skippedExisting + " existing delegates, " +
      summary.skippedUnavailable + " without an available country slot, and " +
      summary.skippedInvalid + " invalid audit entries."
  });
  return summary;
}

function parseManualConfirmationAudit_(details) {
  const match = details.match(
    /^Manual slot confirmation sent to ([^\s]+) for (.+) \((UNSC|ECOSOC|CCC|IPJ|IPP)(?: \/ ([^)]+))?\)\. Gmail accepted the send request; recipient delivery is not confirmed\./
  );
  if (!match) return null;
  return {
    email: match[1],
    name: match[2].trim(),
    committee: match[3],
    country: String(match[4] || "").trim()
  };
}

function syncWorkbookGreenApprovals_(request) {
  const actor = String(request.actor || "").trim();
  if (!actor || actor.length > 120) {
    throw backendError_(400, "Invalid administrator identity.");
  }
  const sheet = SpreadsheetApp.getActive().getSheetByName("Registrations");
  const now = new Date().toISOString();
  const duplicatesArchived = archiveSameDayApprovedDuplicates_(sheet, actor, now);
  const registrations = readRegistrationRows_(sheet);
  const knownEmails = new Map();
  registrations.forEach(function (registration, index) {
    const email = registeredEmail_(registration).toLowerCase();
    if (!email) return;
    if (!knownEmails.has(email)) knownEmails.set(email, []);
    knownEmails.get(email).push({
      registration: registration,
      sheetRow: index + 2
    });
  });

  const datasetEmails = new Set();
  const targets = [];
  const summary = {
    imported: 0,
    updated: 0,
    unchanged: 0,
    skippedMissingEmail: 0,
    skippedUnavailable: 0,
    skippedInvalid: 0,
    duplicatesArchived: duplicatesArchived
  };
  WORKBOOK_GREEN_EMAIL_APPROVALS.forEach(function (entry) {
    const committee = entry[0];
    const name = String(entry[1] || "").trim();
    const email = String(entry[2] || "").trim().toLowerCase();
    const requestedCountry = String(entry[3] || "").trim();
    if (!email) {
      summary.skippedMissingEmail += 1;
      return;
    }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || !name ||
        !Object.prototype.hasOwnProperty.call(DEFAULT_CAPACITIES, committee) ||
        datasetEmails.has(email)) {
      summary.skippedInvalid += 1;
      return;
    }
    datasetEmails.add(email);
    const matches = knownEmails.get(email) || [];
    const activeMatches = matches.filter(function (match) {
      return !match.registration.deletedAt;
    });
    if ((!activeMatches.length && matches.length) || activeMatches.length > 1) {
      summary.skippedInvalid += 1;
      return;
    }
    targets.push({
      committee: committee,
      name: name,
      email: email,
      requestedCountry: requestedCountry,
      existing: activeMatches[0] || null
    });
  });

  const targetIds = new Set(targets.filter(function (target) {
    return target.existing;
  }).map(function (target) { return target.existing.registration.id; }));
  const stagedRegistrations = registrations.filter(function (registration) {
    return !targetIds.has(registration.id);
  });
  targets.forEach(function (target) {
    const preserveExistingOnSkip = function () {
      if (target.existing) stagedRegistrations.push(target.existing.registration);
    };
    const approvedCount = stagedRegistrations.filter(function (registration) {
      return !registration.deletedAt &&
        registration.status === "APPROVED" &&
        registration.committee === target.committee;
    }).length;
    if (approvedCount >= getCapacities_()[target.committee]) {
      summary.skippedUnavailable += 1;
      preserveExistingOnSkip();
      return;
    }

    const usesCountryAllocation = COUNTRY_MATRIX_COMMITTEES.includes(target.committee);
    let allocatedCountry = "";
    let allocationSlot = "";
    if (usesCountryAllocation) {
      const countryMatrix = getCountryMatrix_(stagedRegistrations)
        .find(function (item) { return item.committee === target.committee; });
      const normalizedCountry = target.requestedCountry.toLowerCase();
      const countryAliases = {
        "russia": "russian federation",
        "usa": "united states of america",
        "united kingdom": "united kingdom"
      };
      const countryEntry = countryMatrix && countryMatrix.countries.find(function (entry) {
        const configured = entry.country.toLowerCase();
        return configured === normalizedCountry ||
          configured === (countryAliases[normalizedCountry] || normalizedCountry) ||
          (normalizedCountry === "ind" && configured === "india");
      });
      const availableSlot = countryEntry && countryEntry.slots.find(function (slot) {
        return slot.status === "AVAILABLE";
      });
      if (!availableSlot) {
        summary.skippedUnavailable += 1;
        preserveExistingOnSkip();
        return;
      }
      allocatedCountry = countryEntry.country;
      allocationSlot = availableSlot.slot;
    }

    const registration = target.existing
      ? target.existing.registration
      : {
        id: Utilities.getUuid(),
        responseKey: "workbook-green-email:" + target.email,
        submittedAt: now,
        responses: {}
      };
    const previousStatus = target.existing ? registration.status : "MANUAL";
    const responses = Object.assign({}, registration.responses || {});
    const nameKey = Object.keys(responses).find(function (key) {
      return /delegate name|student name|full name/i.test(key);
    }) || "Delegate name";
    responses[nameKey] = target.name;
    const emailKey = Object.keys(responses).find(function (key) {
      return /email/i.test(key);
    }) || "Email Address";
    if (!responses[emailKey]) responses[emailKey] = target.email;
    const unchanged = Boolean(
      target.existing &&
      registration.status === "APPROVED" &&
      registration.committee === target.committee &&
      registration.allocatedCountry === allocatedCountry &&
      registration.allocationSlot === allocationSlot &&
      registration.allocationCommittee === (usesCountryAllocation ? target.committee : "") &&
      registration.notificationStatus === "SENT" &&
      String(registration.responses[nameKey] || "").trim() === target.name
    );
    if (unchanged) {
      summary.unchanged += 1;
      stagedRegistrations.push(registration);
      return;
    }

    const auditTrail = (registration.auditTrail || []).slice();
    auditTrail.push({
      from: previousStatus,
      to: "APPROVED",
      actor: actor,
      at: now,
      committee: target.committee,
      source: "Workbook green email-sent row",
      ...(usesCountryAllocation ? {
        country: allocatedCountry,
        allocationSlot: allocationSlot,
        allocationCommittee: target.committee
      } : {})
    });
    Object.assign(registration, {
      committee: target.committee,
      responses: responses,
      status: "APPROVED",
      approvedAt: registration.approvedAt || now,
      approvedBy: registration.approvedBy || actor,
      auditTrail: auditTrail,
      notificationStatus: "SENT",
      notificationAt: registration.notificationAt || now,
      notificationError: "",
      allocatedCountry: allocatedCountry,
      allocationSlot: allocationSlot,
      allocationCommittee: usesCountryAllocation ? target.committee : ""
    });

    const values = {
      id: registration.id,
      responseKey: registration.responseKey,
      submittedAt: registration.submittedAt,
      committee: registration.committee,
      responseJson: JSON.stringify(registration.responses),
      status: registration.status,
      approvedAt: registration.approvedAt,
      approvedBy: registration.approvedBy,
      rejectedAt: registration.rejectedAt || "",
      rejectedBy: registration.rejectedBy || "",
      auditTrail: JSON.stringify(registration.auditTrail),
      deletedAt: registration.deletedAt || "",
      deletedBy: registration.deletedBy || "",
      notificationStatus: registration.notificationStatus,
      notificationAt: registration.notificationAt,
      notificationError: registration.notificationError,
      allocatedCountry: registration.allocatedCountry,
      allocationSlot: registration.allocationSlot,
      allocationCommittee: registration.allocationCommittee
    };
    const rowValues = REGISTRATION_HEADERS.map(function (header) {
      return Object.prototype.hasOwnProperty.call(values, header) ? values[header] : "";
    });
    if (target.existing) {
      sheet.getRange(target.existing.sheetRow, 1, 1, REGISTRATION_HEADERS.length)
        .setValues([rowValues]);
      summary.updated += 1;
    } else {
      sheet.appendRow(rowValues);
      summary.imported += 1;
    }
    stagedRegistrations.push(registration);
  });

  recordAuditLogEntry_({
    actor: actor,
    action: "WORKBOOK_GREEN_APPROVALS_SYNCED",
    details: "Workbook green email-sent rows: " + summary.imported +
      " imported, " + summary.updated + " updated, " + summary.unchanged +
      " already current, " + summary.skippedMissingEmail +
      " skipped for missing email, " + summary.skippedUnavailable +
      " skipped for full capacity or unavailable country slot, and " +
      summary.skippedInvalid + " skipped as invalid or ambiguous; " +
      summary.duplicatesArchived + " exact same-day duplicate approved records archived."
  });
  return summary;
}

function archiveSameDayApprovedDuplicates_(sheet, actor, now) {
  const registrations = readRegistrationRows_(sheet);
  const canonicalByIdentity = new Map();
  let archived = 0;
  registrations.forEach(function (registration, index) {
    if (registration.deletedAt || registration.status !== "APPROVED") return;
    const nameEntry = Object.entries(registration.responses || {}).find(function (entry) {
      return /delegate name|student name|full name/i.test(entry[0]);
    }) || Object.entries(registration.responses || {}).find(function (entry) {
      return /\bname\b/i.test(entry[0]);
    });
    const name = nameEntry
      ? String(nameEntry[1] || "").trim().replace(/\s+/g, " ").toLowerCase()
      : "";
    const email = registeredEmail_(registration).toLowerCase();
    const submittedAt = String(registration.submittedAt || "");
    const submittedDate = submittedAt.match(/^\d{4}-\d{2}-\d{2}/);
    if (!name || !email || !submittedDate) return;
    const identity = [
      submittedDate[0],
      registration.committee,
      name,
      email
    ].join("|");
    const canonical = canonicalByIdentity.get(identity);
    if (!canonical) {
      canonicalByIdentity.set(identity, registration);
      return;
    }

    const rowIndex = index + 2;
    const values = sheet.getRange(rowIndex, 1, 1, REGISTRATION_HEADERS.length)
      .getValues()[0];
    const auditTrail = (registration.auditTrail || []).slice();
    auditTrail.push({
      from: registration.status,
      to: registration.status,
      actor: actor,
      at: now,
      source: "Duplicate same-day approved registration",
      duplicateOf: canonical.id
    });
    values[10] = JSON.stringify(auditTrail);
    values[11] = now;
    values[12] = actor;
    sheet.getRange(rowIndex, 1, 1, REGISTRATION_HEADERS.length).setValues([values]);
    archived += 1;
  });
  if (archived) {
    recordAuditLogEntry_({
      timestamp: now,
      actor: actor,
      action: "DUPLICATE_APPROVALS_ARCHIVED",
      details: archived + " exact same-day duplicate approved registration(s) were archived from active views; their sheet rows and responses were retained."
    });
  }
  return archived;
}

function clearCountrySlots_(request) {
  const actor = String(request.actor || "").trim();
  if (!actor || actor.length > 120) {
    throw backendError_(400, "Invalid administrator identity.");
  }
  const sheet = SpreadsheetApp.getActive().getSheetByName("Registrations");
  const registrations = readRegistrationRows_(sheet);
  const now = new Date().toISOString();
  let cleared = 0;
  registrations.forEach(function (registration, index) {
    if (registration.deletedAt ||
        (!registration.allocatedCountry && !registration.allocationSlot &&
         !registration.allocationCommittee)) return;
    const values = sheet.getRange(index + 2, 1, 1, REGISTRATION_HEADERS.length)
      .getValues()[0];
    const previousAllocation = [
      registration.allocationCommittee || registration.committee,
      registration.allocatedCountry,
      registration.allocationSlot
    ].filter(Boolean).join(" / ");
    const auditTrail = (registration.auditTrail || []).slice();
    auditTrail.push({
      from: registration.status,
      to: registration.status,
      actor: actor,
      at: now,
      source: "Country slot reset",
      previousAllocation: previousAllocation
    });
    values[10] = JSON.stringify(auditTrail);
    values[16] = "";
    values[17] = "";
    values[18] = "";
    sheet.getRange(index + 2, 1, 1, REGISTRATION_HEADERS.length).setValues([values]);
    cleared += 1;
  });
  recordAuditLogEntry_({
    timestamp: now,
    actor: actor,
    action: "COUNTRY_SLOTS_CLEARED",
    details: cleared + " country slot allocation(s) cleared; registrations and approval statuses were preserved."
  });
  return { cleared: cleared };
}

function decideRegistration_(request) {
  const targetStatus = request.status;
  const registrationId = String(request.id || "");
  const actor = String(request.actor || "").trim();
  const requestedCommittee = String(request.committee || "").trim();
  if (!/^[0-9a-f-]{36}$/i.test(registrationId)) {
    throw backendError_(400, "Invalid registration id.");
  }
  if (!["PENDING", "APPROVED", "REJECTED"].includes(targetStatus)) {
    throw backendError_(400, "Invalid registration status.");
  }
  if (!actor || actor.length > 120) {
    throw backendError_(400, "Invalid administrator identity.");
  }

  const sheet = SpreadsheetApp.getActive().getSheetByName("Registrations");
  const rows = readRegistrationRows_(sheet);
  const index = rows.findIndex(function (registration) {
    return registration.id === registrationId && !registration.deletedAt;
  });
  if (index < 0) throw backendError_(404, "Registration not found.");

  const registration = rows[index];
  const notificationMethod = ["APPROVED", "REJECTED"].includes(targetStatus)
    ? String(request.notificationMethod || "AUTOMATED")
    : "AUTOMATED";
  if (!["AUTOMATED", "MANUAL"].includes(notificationMethod)) {
    throw backendError_(400, "Select a valid email notification method.");
  }
  let manualEmail;
  const registeredEmail = registeredEmail_(registration);
  const requestedRecipient = request.notificationRecipient === undefined
    ? ""
    : typeof request.notificationRecipient === "string"
      ? request.notificationRecipient.trim()
      : "";
  if (request.notificationRecipient !== undefined &&
      typeof request.notificationRecipient !== "string") {
    throw backendError_(400, "Enter a valid email address for the approval notification.");
  }
  const approvalRecipient = targetStatus === "APPROVED"
    ? request.notificationRecipient === undefined
      ? registeredEmail
      : requestedRecipient
    : registeredEmail;
  if (targetStatus === "APPROVED" && request.notificationRecipient !== undefined &&
      (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(approvalRecipient) ||
       approvalRecipient.length > 254)) {
    throw backendError_(400, "Enter a valid email address for the approval notification.");
  }
  const manualRecipient = targetStatus === "APPROVED"
    ? approvalRecipient
    : registeredEmail;
  const manualNotificationNote = "HTML Gmail draft created; email delivery is unconfirmed.";
  if (["APPROVED", "REJECTED"].includes(targetStatus) &&
      notificationMethod === "MANUAL") {
    const nameEntry = Object.entries(registration.responses || {}).find(function (entry) {
      return /delegate name|student name|full name/i.test(entry[0]);
    }) || Object.entries(registration.responses || {}).find(function (entry) {
      return /\bname\b/i.test(entry[0]);
    });
    const delegateName = nameEntry ? String(nameEntry[1] || "").trim() : "";
    if (!delegateName) {
      throw backendError_(400, "A delegate name is required for a manual decision email.");
    }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(manualRecipient) || manualRecipient.length > 254) {
      throw backendError_(400, "A valid email address is required for a manual decision email.");
    }
  }
  let finalCountry = "";
  let finalSlot = "";
  let finalAllocationCommittee = "";
  if (targetStatus === "APPROVED") {
    const selectedCommittee = normalizeCommittee_(requestedCommittee);
    if (!selectedCommittee ||
        !Object.prototype.hasOwnProperty.call(DEFAULT_CAPACITIES, selectedCommittee)) {
      throw backendError_(400, "Select a valid committee assignment.");
    }
    const usesCountryAllocation = COUNTRY_MATRIX_COMMITTEES.includes(selectedCommittee);
    if (usesCountryAllocation) {
      finalCountry = String(request.country || "").trim();
      finalSlot = String(request.allocationSlot || "").trim();
      finalAllocationCommittee = normalizeCommittee_(
        request.allocationCommittee || selectedCommittee
      );
      if (!finalCountry || !finalSlot) {
        throw backendError_(400, "Select an available country and allocation slot.");
      }
      if (!COUNTRY_MATRIX_COMMITTEES.includes(finalAllocationCommittee)) {
        throw backendError_(400, "Select a valid country allocation committee.");
      }
    } else if (!["IPJ", "IPP"].includes(selectedCommittee)) {
      throw backendError_(409, "Country allocation is not configured for this committee.");
    } else if (request.country || request.allocationSlot || request.allocationCommittee) {
      throw backendError_(400, "IPJ and IPP approvals do not use country allocation.");
    }
    if (registration.status === "APPROVED") {
      if (registration.committee !== selectedCommittee ||
          (usesCountryAllocation &&
            (registration.allocatedCountry !== finalCountry ||
             registration.allocationSlot !== finalSlot ||
             (registration.allocationCommittee || registration.committee) !==
               finalAllocationCommittee))) {
        throw backendError_(409, "This registration is already approved with a different allocation.");
      }
      if (notificationMethod === "MANUAL" &&
          !["SENT", "MANUAL_COMPOSE_OPENED"].includes(registration.notificationStatus)) {
        manualEmail = buildManualDecisionEmail_(registration, targetStatus, manualRecipient);
        manualEmail = createManualDecisionDraft_(
          sheet, index + 2, registration, targetStatus, manualEmail, manualNotificationNote
        );
      } else if (notificationMethod === "MANUAL") {
        manualEmail = null;
      }
      return {
        registration: registration,
        unchanged: true,
        ...(manualEmail ? { manualEmail: manualEmail } : {})
      };
    }
    if (usesCountryAllocation) {
      validateCountryAllocation_(finalAllocationCommittee, finalCountry, finalSlot, rows);
    }
    registration.committee = selectedCommittee;
    registration.allocatedCountry = finalCountry;
    registration.allocationSlot = finalSlot;
    registration.allocationCommittee = finalAllocationCommittee;
  } else if (!Object.prototype.hasOwnProperty.call(DEFAULT_CAPACITIES, registration.committee)) {
    throw backendError_(409, "This registration has no recognized committee assignment.");
  } else {
    registration.allocatedCountry = "";
    registration.allocationSlot = "";
    registration.allocationCommittee = "";
  }
  if (registration.status === targetStatus) {
    if (notificationMethod === "MANUAL") {
      if (["SENT", "MANUAL_COMPOSE_OPENED"].includes(registration.notificationStatus)) {
        return { registration: registration, unchanged: true };
      }
      manualEmail = buildManualDecisionEmail_(registration, targetStatus, manualRecipient);
      manualEmail = createManualDecisionDraft_(
        sheet, index + 2, registration, targetStatus, manualEmail, manualNotificationNote
      );
    }
    return {
      registration: registration,
      unchanged: true,
      ...(manualEmail ? { manualEmail: manualEmail } : {})
    };
  }

  if (targetStatus === "APPROVED" && registration.status !== "APPROVED") {
    const capacity = getCapacities_()[registration.committee];
    const approvedCount = rows.filter(function (candidate) {
      return candidate.committee === registration.committee &&
        candidate.status === "APPROVED" &&
        !candidate.deletedAt;
    }).length;
    if (approvedCount >= capacity) {
      throw backendError_(409, "The selected committee is full.");
    }
  }

  if (["APPROVED", "REJECTED"].includes(targetStatus) &&
      notificationMethod === "MANUAL") {
    manualEmail = buildManualDecisionEmail_(registration, targetStatus, manualRecipient);
  }

  const now = new Date().toISOString();
  const auditTrail = registration.auditTrail;
  auditTrail.push({
    from: registration.status,
    to: targetStatus,
    actor: actor,
    at: now,
    ...(targetStatus === "APPROVED" ? {
      committee: registration.committee,
      ...(COUNTRY_MATRIX_COMMITTEES.includes(registration.committee)
        ? {
          country: finalCountry,
          allocationSlot: finalSlot,
          allocationCommittee: finalAllocationCommittee
        }
        : {})
    } : {})
  });

  const row = index + 2;
  const values = sheet.getRange(row, 1, 1, REGISTRATION_HEADERS.length)
    .getValues()[0];
  values[5] = targetStatus;
  if (targetStatus === "APPROVED") {
    values[3] = registration.committee;
    values[16] = registration.allocatedCountry;
    values[17] = registration.allocationSlot;
    values[18] = registration.allocationCommittee;
  } else {
    values[16] = "";
    values[17] = "";
    values[18] = "";
  }
  if (targetStatus === "APPROVED") {
    values[6] = now;
    values[7] = actor;
  } else if (targetStatus === "REJECTED") {
    values[8] = now;
    values[9] = actor;
  }
  if (notificationMethod === "MANUAL") {
    values[13] = "MANUAL_COMPOSE_PENDING";
    values[14] = now;
    values[15] = manualNotificationNote;
  }
  values[10] = JSON.stringify(auditTrail);
  sheet.getRange(row, 1, 1, REGISTRATION_HEADERS.length).setValues([values]);

  registration.status = targetStatus;
  registration.auditTrail = auditTrail;
  if (targetStatus === "APPROVED") {
    registration.approvedAt = now;
    registration.approvedBy = actor;
  } else if (targetStatus === "REJECTED") {
    registration.rejectedAt = now;
    registration.rejectedBy = actor;
  }
  if (notificationMethod === "MANUAL") {
    registration.notificationStatus = "MANUAL_COMPOSE_PENDING";
    registration.notificationAt = now;
    registration.notificationError = manualNotificationNote;
  }
  if (["APPROVED", "REJECTED"].includes(targetStatus) &&
      notificationMethod === "MANUAL") {
    manualEmail = createManualDecisionDraft_(
      sheet, row, registration, targetStatus, manualEmail, manualNotificationNote
    );
  } else if (targetStatus === "APPROVED" || targetStatus === "REJECTED") {
    sendDecisionNotification_(
      sheet,
      row,
      registration,
      targetStatus,
      now,
      targetStatus === "APPROVED" ? approvalRecipient : ""
    );
  }
  recordAuditLogEntry_({
    timestamp: now,
    actor: actor,
    action: targetStatus === "APPROVED"
      ? "APPROVE_REGISTRATION"
      : targetStatus === "REJECTED" ? "REJECT_REGISTRATION" : "RESET_REGISTRATION_PENDING",
    details: "Changed registration " + registration.id + " (" + registration.committee +
      ") from " + registration.auditTrail[registration.auditTrail.length - 1].from +
      " to " + targetStatus +
      (targetStatus === "APPROVED"
        ? (COUNTRY_MATRIX_COMMITTEES.includes(registration.committee)
          ? " with final allocation " + registration.committee + " / " +
            registration.allocatedCountry + " / " + registration.allocationSlot +
            " from " + registration.allocationCommittee
          : " with final committee " + registration.committee)
        : "") +
      "."
  });
  return {
    registration: registration,
    unchanged: false,
    ...(manualEmail ? { manualEmail: manualEmail } : {})
  };
}

function buildManualDecisionEmail_(registration, status, recipient) {
  return {
    to: recipient,
    subject: decisionEmailSubject_(status),
    body: buildDecisionEmailText_(registration, status),
    htmlBody: buildDecisionEmailHtml_(registration, status)
  };
}

function createManualDecisionDraft_(sheet, row, registration, status, email, note) {
  let outcome = "MANUAL_COMPOSE_OPENED";
  let details = note;
  try {
    const draft = GmailApp.createDraft(email.to, email.subject, email.body, {
      htmlBody: email.htmlBody,
      name: "AIPS MUN 2026 Secretariat"
    });
    const account = String(Session.getEffectiveUser().getEmail() || "");
    email.draftUrl = "https://mail.google.com/mail/u/0/?authuser=" +
      encodeURIComponent(account) + "#drafts/" + encodeURIComponent(draft.getId());
  } catch (error) {
    outcome = "MANUAL_COMPOSE_FAILED";
    details = String(error.message || "The Gmail HTML draft could not be created.");
    email.draftError = details;
  }
  const timestamp = new Date().toISOString();
  registration.notificationStatus = outcome;
  registration.notificationAt = timestamp;
  registration.notificationError = outcome === "MANUAL_COMPOSE_OPENED" ? note : details;
  persistNotification_(sheet, row, registration);
  recordNotificationAudit_(registration, status, outcome, details, timestamp);
  return email;
}

function validateCountryAllocation_(committee, countryName, slotName, registrations) {
  const matrix = getCountryMatrix_(registrations);
  const committeeMatrix = matrix.find(function (item) {
    return item.committee === committee;
  });
  const country = committeeMatrix && committeeMatrix.countries.find(function (item) {
    return item.country === countryName;
  });
  const slot = country && country.slots.find(function (item) {
    return item.slot === slotName;
  });
  if (!slot) throw backendError_(400, "The selected country or allocation slot is not in this committee's matrix.");
  if (slot.status !== "AVAILABLE") {
    throw backendError_(409, "The selected country allocation slot is " + slot.status.toLowerCase() + ".");
  }
}

function sendDecisionNotification_(sheet, row, registration, status, timestamp, recipientOverride) {
  const recipient = recipientOverride || registeredEmail_(registration);
  const emailError = !recipient
    ? "No email address was provided in the registration response."
    : !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(recipient) || recipient.length > 254
      ? "The registration email address is invalid."
      : "";

  registration.notificationStatus = emailError ? "SKIPPED" : "SENDING";
  registration.notificationAt = timestamp;
  registration.notificationError = emailError;
  persistNotification_(sheet, row, registration);

  if (emailError) {
    recordNotificationAudit_(registration, status, "SKIPPED", emailError, timestamp);
    return;
  }

  let deliveryError = "";
  const executingAccount = String(Session.getEffectiveUser().getEmail() || "").trim();
  try {
    const options = {
      htmlBody: buildDecisionEmailHtml_(registration, status),
      name: "AIPS MUN 2026 Secretariat"
    };

    GmailApp.sendEmail(
      recipient,
      decisionEmailSubject_(status),
      buildDecisionEmailText_(registration, status),
      options
    );
  } catch (error) {
    deliveryError = String(error.message || "Email delivery failed.");
  }

  registration.notificationStatus = deliveryError ? "FAILED" : "SENT";
  registration.notificationError = deliveryError;
  persistNotification_(sheet, row, registration);
  recordNotificationAudit_(
    registration,
    status,
    registration.notificationStatus,
    deliveryError
      ? deliveryError + (executingAccount ? " Apps Script execution account: " + executingAccount : "")
      : "Gmail accepted the send request for " + recipient +
        " from the Apps Script execution account" +
        (executingAccount ? " " + executingAccount : "") +
        "; recipient delivery is not confirmed",
    timestamp
  );
}

function persistNotification_(sheet, row, registration) {
  const values = sheet.getRange(row, 1, 1, REGISTRATION_HEADERS.length).getValues()[0];
  values[13] = registration.notificationStatus;
  values[14] = registration.notificationAt;
  values[15] = registration.notificationError;
  sheet.getRange(row, 1, 1, REGISTRATION_HEADERS.length).setValues([values]);
}

function registeredEmail_(registration) {
  const emailEntry = Object.entries(registration.responses || {}).find(function (entry) {
    return /email/i.test(entry[0]);
  });
  return emailEntry ? String(emailEntry[1] || "").trim() : "";
}

function recordNotificationAudit_(registration, decision, outcome, details, timestamp) {
  recordAuditLogEntry_({
    timestamp: timestamp,
    actor: "AIPS MUN 2026 Secretariat",
    action: "EMAIL_NOTIFICATION_" + outcome,
    details: "Registration " + registration.id + " (" + registration.committee +
      ") " + decision + " email notification: " + details + "."
  });
}

function buildDecisionEmailText_(registration, status) {
  if (status === "APPROVED" &&
      COUNTRY_MATRIX_COMMITTEES.includes(registration.committee)) {
    return buildAllocationConfirmationText_(registration);
  }
  const name = delegateName_(registration);
  const committee = COMMITTEE_NAMES[registration.committee] || registration.committee;
  const heading = status === "APPROVED" ? "APPROVED" : "REJECTED";
  const message = status === "APPROVED"
    ? "Congratulations, " + name + "! We are pleased to inform you that your registration for AIPS Modern United Nations 2026 has been approved."
    : "Thank you for your interest in AIPS Modern United Nations 2026. After review, your registration has not been approved.";
  return [
    "AIPS MUN 2026",
    "OFFICIAL DELEGATE NOTIFICATION",
    "",
    "YOUR APPLICATION STATUS",
    heading,
    "",
    message,
    "",
    "COMMITTEE ASSIGNMENT",
    committee,
    "",
    "REGISTRATION DETAILS",
    "Delegate Name: " + name,
    "Registration ID: " + registration.id,
    "Committee: " + committee,
    "Application Status: " + heading,
    "",
    status === "APPROVED"
      ? "We look forward to welcoming you to AIPS MUN 2026."
      : "We appreciate the time and effort you put into your application and wish you the very best.",
    "",
    "Saravanan",
    "Chief Communication Officer & Web OPS",
    "AIPS MUN 2026 Secretariat",
    OFFICIAL_CONTACT_EMAIL
  ].join("\n");
}

function buildDecisionEmailHtml_(registration, status) {
  const name = escapeEmailHtml_(delegateName_(registration));
  const committee = escapeEmailHtml_(
    COMMITTEE_NAMES[registration.committee] || registration.committee
  );
  const id = escapeEmailHtml_(registration.id);
  const approved = status === "APPROVED";
  const heading = approved ? "APPROVED" : "REJECTED";
  const accent = "#d8bc78";
  const message = approved
    ? "We are pleased to confirm that your registration for AIPS MUN 2026 has been approved by the Secretariat."
    : "After careful review, your registration for AIPS MUN 2026 has not been approved. We appreciate your interest and wish you the very best.";
  const welcome = approved
    ? "We look forward to welcoming you to AIPS MUN 2026."
    : "Thank you for the time and effort you put into your application.";
  const allocationRows = registration.allocatedCountry
    ? emailDetailRow_("Allocated Country", escapeEmailHtml_(registration.allocatedCountry)) +
      (registration.allocationSlot
        ? emailDetailRow_(
          registration.allocationCommittee === "UNSC" ? "UNSC Role" : "Delegate Slot",
          escapeEmailHtml_(registration.allocationSlot)
        )
        : "")
    : "";
  return [
    '<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"></head>',
    '<body style="width:100%;margin:0;padding:0;background-color:#080d18;color:#f4f1e9;font-family:Arial,Helvetica,sans-serif;">',
    '<table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="width:100%;background-color:#080d18;"><tr>',
    '<td align="center" style="padding:36px 14px;">',
    '<table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="width:100%;max-width:640px;background-color:#111827;border:1px solid #665a3e;border-radius:16px;">',
    '<tr><td style="padding:36px 34px;">',
    '<table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0">',
    '<tr><td style="padding:0 0 8px;color:#e8d7ad;font-family:Georgia,Times New Roman,serif;font-size:15px;font-weight:bold;letter-spacing:2px;">AIPS MUN 2026</td></tr>',
    '<tr><td style="padding:0 0 24px;color:#aab2c2;font-size:10px;font-weight:bold;letter-spacing:2px;">OFFICIAL DELEGATE NOTIFICATION</td></tr>',
    '<tr><td style="height:1px;background-color:#344052;font-size:1px;line-height:1px;">&nbsp;</td></tr>',
    '<tr><td style="padding:24px 0 6px;color:#aab2c2;font-size:11px;font-weight:bold;letter-spacing:2px;">YOUR APPLICATION STATUS</td></tr>',
    '<tr><td style="padding:0 0 18px;color:' + accent + ';font-family:Arial,Helvetica,sans-serif;font-size:38px;font-weight:bold;line-height:1.1;letter-spacing:2px;">' + heading + '</td></tr>',
    '<tr><td style="padding:0 0 10px;color:#f4f1e9;font-size:18px;font-weight:bold;">' + (approved ? "Congratulations, " + name + "!" : "Dear " + name + ",") + '</td></tr>',
    '<tr><td style="padding:0 0 24px;color:#c5cad3;font-size:14px;line-height:1.8;">' + message + '</td></tr>',
    '<tr><td style="padding:0 0 22px;">',
    '<table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="width:100%;background-color:#182235;border:1px solid #3a4351;border-radius:12px;">',
    '<tr><td style="padding:18px 20px 6px;color:#d8bc78;font-size:10px;font-weight:bold;letter-spacing:2px;">COMMITTEE ASSIGNMENT</td></tr>',
    '<tr><td style="padding:0 20px 18px;color:#ffffff;font-family:Georgia,Times New Roman,serif;font-size:20px;line-height:1.4;">' + committee + '</td></tr>',
    '</table></td></tr>',
    '<tr><td style="padding:0 0 8px;color:#d8bc78;font-size:10px;font-weight:bold;letter-spacing:2px;">REGISTRATION DETAILS</td></tr>',
    '<tr><td style="padding:0 0 22px;"><table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="width:100%;font-size:13px;">',
    emailDetailRow_("Delegate Name", name),
    emailDetailRow_("Registration ID", id),
    emailDetailRow_("Committee", committee),
    emailDetailRow_("Application Status", heading),
    allocationRows,
    '</table></td></tr>',
    '<tr><td style="padding:0 0 22px;color:#c5cad3;font-size:14px;line-height:1.8;">' + welcome + '</td></tr>',
    '<tr><td style="height:1px;background-color:#344052;font-size:1px;line-height:1px;">&nbsp;</td></tr>',
    '<tr><td style="padding:18px 0 10px;color:#8f99a9;font-size:11px;line-height:1.7;">With regards,<br>Official Delegate Notification</td></tr>',
    '<tr><td>',
    emailSignatureHtml_("#d8bc78"),
    '</td></tr></table></td></tr></table></td></tr></table></body></html>'
  ].join("");
}

function decisionEmailSubject_(status) {
  return status === "APPROVED"
    ? "AIPS MUN 2026 | Registration Approval Confirmation"
    : "AIPS MUN 2026 | Registration Rejection Notice";
}

function buildAllocationConfirmationText_(registration) {
  const committee = COMMITTEE_NAMES[registration.committee] || registration.committee;
  const slotLine = registration.allocationSlot
    ? (registration.allocationCommittee === "UNSC" ? "UNSC Role: " : "DELEGATE SLOT: ") +
      registration.allocationSlot
    : "";
  return [
    "AIPS MUN 2026 | Participation Confirmed",
    "",
    "Dear " + delegateName_(registration) + ",",
    "",
    "We are pleased to inform you that your participation in AIPS MUN 2026 has been officially confirmed by the Secretariat.",
    "",
    "SEAT STATUS: CONFIRMED",
    "COMMITTEE: " + committee,
    "ALLOCATED COUNTRY: " + registration.allocatedCountry,
    slotLine,
    "",
    "Registration ID: " + registration.id,
    "",
    "Regards,",
    "Saravanan",
    "Chief Communication Officer & Web OPS",
    "AIPS MUN 2026 Secretariat",
    OFFICIAL_CONTACT_EMAIL
  ].filter(Boolean).join("\n");
}

function emailSignatureHtml_(accent) {
  const email = escapeEmailHtml_(OFFICIAL_CONTACT_EMAIL);
  return '<p style="margin:0;color:#aaa99f;font-family:Arial,sans-serif;font-size:12px;line-height:1.8;">' +
    '<strong style="color:' + accent + ';">Saravanan</strong><br>' +
    'Chief Communication Officer &amp; Web OPS<br>' +
    'AIPS MUN 2026 Secretariat<br>' +
    '<a href="mailto:' + email + '" style="color:' + accent + ';text-decoration:underline;">' + email + '</a></p>';
}

function emailDetailRow_(label, value) {
  return '<tr><td class="detail-label" style="padding:8px 12px 8px 0;color:#9da7b7;">' +
    escapeEmailHtml_(label) + '</td><td class="detail-value" align="right" style="padding:8px 0;color:#f4f1e9;font-weight:bold;word-break:break-word;">' +
    value + '</td></tr>';
}

function delegateName_(registration) {
  const entry = Object.entries(registration.responses || {}).find(function (item) {
    return /delegate name|student name|full name/i.test(item[0]);
  }) || Object.entries(registration.responses || {}).find(function (item) {
    return /\bname\b/i.test(item[0]);
  });
  return entry ? String(entry[1] || "Delegate") : "Delegate";
}

function escapeEmailHtml_(value) {
  return String(value || "").replace(/[&<>"']/g, function (character) {
    return {
      "&": "&amp;",
      "<": "&lt;",
      ">": "&gt;",
      '"': "&quot;",
      "'": "&#39;"
    }[character];
  });
}

function removeRegistration_(request) {
  const registrationId = String(request.id || request.registrationId || "");
  const actor = String(request.actor || "").trim();
  if (!/^[0-9a-f-]{36}$/i.test(registrationId)) {
    throw backendError_(400, "Invalid registration id.");
  }
  if (!actor || actor.length > 120) {
    throw backendError_(400, "Invalid administrator identity.");
  }

  const sheet = SpreadsheetApp.getActive().getSheetByName("Registrations");
  const rows = readRegistrationRows_(sheet);
  const index = rows.findIndex(function (registration) {
    return registration.id === registrationId;
  });
  if (index < 0) throw backendError_(404, "Registration not found.");

  const registration = rows[index];
  if (registration.deletedAt) throw backendError_(404, "Registration not found.");

  const now = new Date().toISOString();
  const row = index + 2;
  const values = sheet.getRange(row, 1, 1, REGISTRATION_HEADERS.length).getValues()[0];
  values[11] = now;
  values[12] = actor;
  sheet.getRange(row, 1, 1, REGISTRATION_HEADERS.length).setValues([values]);

  registration.deletedAt = now;
  registration.deletedBy = actor;

  recordAuditLogEntry_({
    timestamp: now,
    actor: actor,
    action: "REMOVE_REGISTRATION",
    details: "Removed registration " + registration.id + " (" + registration.committee +
      ") from the active Secretariat dashboard. The linked form response was not modified."
  });

  return { registration: registration, deleted: true, ok: true };
}

function getRegistrationById_(id) {
  const registrationId = String(id || "");
  if (!/^[0-9a-f-]{36}$/i.test(registrationId)) {
    throw backendError_(400, "Invalid registration id.");
  }
  const sheet = SpreadsheetApp.getActive().getSheetByName("Registrations");
  const rows = readRegistrationRows_(sheet);
  const registration = rows.find(function (r) {
    return r.id === registrationId && !r.deletedAt;
  });
  if (!registration) throw backendError_(404, "Registration not found.");
  return { registration: registration, ok: true };
}

function recordAuditLogEntry_(entry) {
  try {
    const spreadsheet = SpreadsheetApp.getActive();
    let auditSheet = spreadsheet.getSheetByName("AuditLog");
    if (!auditSheet) {
      auditSheet = spreadsheet.insertSheet("AuditLog");
      auditSheet.getRange(1, 1, 1, AUDIT_HEADERS.length).setValues([AUDIT_HEADERS]);
      auditSheet.setFrozenRows(1);
    }
    auditSheet.appendRow([
      entry.timestamp || new Date().toISOString(),
      entry.actor || "Secretariat Administrator",
      entry.action || "UNKNOWN",
      entry.details || ""
    ]);
  } catch (err) {
    console.error("Failed to append to AuditLog sheet: " + err.message);
    throw backendError_(500, "Failed to append to AuditLog sheet: " + err.message);
  }
}

function getAuditLog_() {
  const spreadsheet = SpreadsheetApp.getActive();
  const auditSheet = spreadsheet.getSheetByName("AuditLog");
  if (!auditSheet || auditSheet.getLastRow() < 2) return [];
  const rows = auditSheet.getRange(2, 1, auditSheet.getLastRow() - 1, AUDIT_HEADERS.length).getValues();
  return rows.map(function (row) {
    return {
      timestamp: timestampString_(row[0]),
      actor: String(row[1] || ""),
      action: String(row[2] || ""),
      details: String(row[3] || "")
    };
  }).reverse();
}

function getRegistrationDashboard_(status) {
  if (!["PENDING", "APPROVED", "REJECTED", "ALL"].includes(status)) {
    throw backendError_(400, "Select a valid registration view.");
  }
  const registrations = readRegistrationRows_(
    SpreadsheetApp.getActive().getSheetByName("Registrations")
  ).filter(function (registration) { return !registration.deletedAt; });
  const counts = { PENDING: 0, APPROVED: 0, REJECTED: 0 };
  registrations.forEach(function (registration) {
    if (Object.prototype.hasOwnProperty.call(counts, registration.status)) {
      counts[registration.status] += 1;
    }
  });
  const committees = getAvailability_(registrations);
  return {
    total: registrations.length,
    pending: counts.PENDING,
    approved: counts.APPROVED,
    rejected: counts.REJECTED,
    committees: committees,
    countryMatrix: getCountryMatrix_(registrations),
    registrations: status === "ALL"
      ? registrations
      : registrations.filter(function (registration) {
        return registration.status === status;
      }),
    auditLog: getAuditLog_()
  };
}

function defaultCountryMatrix_() {
  return COUNTRY_MATRIX_COMMITTEES.reduce(function (matrix, committee) {
    matrix[committee] = DEFAULT_COUNTRY_MATRIX[committee].map(function (country) {
      const slots = committee === "UNSC"
        ? ["Delegate A", "Delegate B"]
        : ["Delegate", "Delegate 2"];
      return {
        country: country.trim(),
        slots: slots.map(function (slot) {
          return { slot: slot, status: "AVAILABLE" };
        })
      };
    });
    return matrix;
  }, {});
}

function getCountryMatrix_(knownRegistrations) {
  const config = readConfig_();
  const registrations = knownRegistrations || readRegistrationRows_(
    SpreadsheetApp.getActive().getSheetByName("Registrations")
  );
  return COUNTRY_MATRIX_COMMITTEES.map(function (committee) {
    let configuredCountries;
    try {
      configuredCountries = JSON.parse(config["countryMatrix." + committee] || "[]");
    } catch (error) {
      throw backendError_(500, "Country matrix configuration is invalid for " + committee + ".");
    }
    if (!Array.isArray(configuredCountries)) {
      throw backendError_(500, "Country matrix configuration is invalid for " + committee + ".");
    }
    const countries = configuredCountries.map(function (configuredCountry) {
      if (!configuredCountry || typeof configuredCountry.country !== "string" ||
          !configuredCountry.country.trim() || !Array.isArray(configuredCountry.slots) ||
          !configuredCountry.slots.length) {
        throw backendError_(500, "A country matrix entry is incomplete for " + committee + ".");
      }
      const seenSlots = new Set();
      const slots = configuredCountry.slots.map(function (configuredSlot) {
        if (!configuredSlot || typeof configuredSlot.slot !== "string" ||
            !configuredSlot.slot.trim() ||
            !["AVAILABLE", "ALLOTTED", "RESERVED"].includes(configuredSlot.status) ||
            seenSlots.has(configuredSlot.slot)) {
          throw backendError_(500, "A country allocation slot is invalid for " + committee + ".");
        }
        seenSlots.add(configuredSlot.slot);
        const allocation = registrations.find(function (registration) {
          return !registration.deletedAt &&
            registration.status === "APPROVED" &&
            (registration.allocationCommittee || registration.committee) === committee &&
            registration.allocatedCountry === configuredCountry.country.trim() &&
            registration.allocationSlot === configuredSlot.slot;
        });
        if (allocation) {
          return {
            slot: configuredSlot.slot,
            status: "ALLOTTED",
            registrationId: allocation.id,
            delegateName: delegateName_(allocation)
          };
        }
        return {
          slot: configuredSlot.slot,
          status: configuredSlot.status === "RESERVED" ? "RESERVED" : "AVAILABLE",
          registrationId: "",
          delegateName: ""
        };
      });
      return {
        country: configuredCountry.country.trim(),
        status: slots.some(function (slot) { return slot.status === "ALLOTTED"; })
          ? "ALLOTTED"
          : slots.some(function (slot) { return slot.status === "AVAILABLE"; })
            ? "AVAILABLE" : "RESERVED",
        slots: slots
      };
    });
    return {
      committee: committee,
      name: COMMITTEE_NAMES[committee],
      countries: countries
    };
  });
}

function getCommitteeDetails_(committee) {
  if (!Object.prototype.hasOwnProperty.call(DEFAULT_CAPACITIES, committee)) {
    throw backendError_(400, "Select a valid committee.");
  }
  const registrations = readRegistrationRows_(
    SpreadsheetApp.getActive().getSheetByName("Registrations")
  ).filter(function (registration) {
    return registration.committee === committee &&
      !registration.deletedAt &&
      ["APPROVED", "REJECTED"].includes(registration.status);
  });
  return {
    committee: committee,
    approved: registrations.filter(function (registration) {
      return registration.status === "APPROVED";
    }),
    rejected: registrations.filter(function (registration) {
      return registration.status === "REJECTED";
    })
  };
}

function getAvailability_(knownRegistrations) {
  const registrations = knownRegistrations || readRegistrationRows_(
    SpreadsheetApp.getActive().getSheetByName("Registrations")
  );
  const capacities = getCapacities_();
  const counts = {};
  Object.keys(DEFAULT_CAPACITIES).forEach(function (committee) {
    counts[committee] = 0;
  });
  registrations.forEach(function (registration) {
    if (!registration.deletedAt && registration.status === "APPROVED" &&
        Object.prototype.hasOwnProperty.call(counts, registration.committee)) {
      counts[registration.committee] += 1;
    }
  });

  return Object.keys(DEFAULT_CAPACITIES).map(function (committee) {
    const capacity = capacities[committee];
    const approved = counts[committee];
    const available = Math.max(0, capacity - approved);
    return {
      committee: committee,
      name: COMMITTEE_NAMES[committee],
      capacity: capacity,
      approved: approved,
      available: available,
      status: available === 0 ? "FULL" : "OPEN",
      progress: capacity === 0 ? 100 : Math.min(100, Math.round(approved / capacity * 100))
    };
  });
}

function importResponseRow_(source, rowNumber, knownResponseKeys) {
  const lastColumn = source.getLastColumn();
  if (rowNumber < 2 || lastColumn < 1) {
    logRegistrationSyncSkip_(source, rowNumber, "invalid_source_row", []);
    return false;
  }
  const headers = source.getRange(1, 1, 1, lastColumn).getDisplayValues()[0];
  const values = source.getRange(rowNumber, 1, 1, lastColumn).getDisplayValues()[0];
  const existingResponses = knownResponseKeys || readKnownResponses_();
  const registrationsSheet = SpreadsheetApp.getActive().getSheetByName("Registrations");
  const registrationHeaders = registrationsSheet.getRange(
    1, 1, 1, registrationsSheet.getLastColumn()
  ).getDisplayValues()[0];
  const result = buildImportedRegistrationRow_(
    source,
    headers,
    values,
    existingResponses,
    registrationHeaders
  );
  if (!result.row) {
    logRegistrationSyncSkip_(source, rowNumber, result.skipReason, result.headers);
    return false;
  }
  registrationsSheet.getRange(
    registrationsSheet.getLastRow() + 1,
    1,
    1,
    registrationHeaders.length
  ).setValues([result.row]);
  return true;
}

function buildImportedRegistrationRow_(
  source,
  sourceHeaders,
  sourceValues,
  knownResponses,
  registrationHeaders
) {
  if (!sourceValues || sourceValues.every(function (value) { return value === ""; })) {
    return { row: null, skipReason: "empty_source_row", headers: [] };
  }
  if (!sourceHeaders.some(function (header) { return String(header || "").trim(); })) {
    throw new Error("The form-response sheet is missing its header row.");
  }
  const response = responseFromRow_(sourceHeaders, sourceValues);
  const responseKey = responseKeyForRow_(source, response);
  const fingerprint = responseFingerprint_(response);
  if (knownResponses.keys.has(responseKey)) {
    return { row: null, skipReason: "duplicate_response_key", headers: Object.keys(response) };
  }
  if (knownResponses.fingerprints.has(fingerprint)) {
    return {
      row: null,
      skipReason: "duplicate_response_content",
      headers: Object.keys(response)
    };
  }
  const submittedAt = Object.keys(response).find(function (key) {
    return /timestamp|submitted at|submission time/i.test(key);
  });
  const registrationValues = {
    id: Utilities.getUuid(),
    responseKey: responseKey,
    submittedAt: submittedAt ? response[submittedAt] : "",
    committee: committeeFromResponse_(response),
    responseJson: JSON.stringify(response),
    status: "PENDING",
    auditTrail: "[]"
  };
  const requiredHeaders = [
    "id", "responseKey", "submittedAt", "committee", "responseJson", "status", "auditTrail"
  ];
  const registrationHeaderSet = new Set(registrationHeaders);
  const missingHeaders = requiredHeaders.filter(function (header) {
    return !registrationHeaderSet.has(header);
  });
  if (missingHeaders.length) {
    console.error(JSON.stringify({
      event: "registration_sync_validation_failed",
      reason: "missing_destination_headers",
      missingHeaders: missingHeaders,
      availableHeaders: registrationHeaders
    }));
    throw new Error("The Registrations sheet is missing required registration headers.");
  }
  const row = registrationHeaders.map(function (header) {
    return Object.prototype.hasOwnProperty.call(registrationValues, header)
      ? registrationValues[header]
      : "";
  });
  knownResponses.keys.add(responseKey);
  knownResponses.fingerprints.add(fingerprint);
  return { row: row, skipReason: "", headers: Object.keys(response) };
}

function responseFromRow_(headers, values) {
  const response = {};
  headers.forEach(function (header, index) {
    if (header) response[header] = values[index];
  });
  return Object.keys(response).length ? response : null;
}

function responseKeyForRow_(source, response) {
  const spreadsheet = source.getParent
    ? source.getParent()
    : SpreadsheetApp.getActive();
  return spreadsheet.getId() + ":" + source.getSheetId() + ":" +
    responseFingerprint_(response);
}

function responseFingerprint_(response) {
  const canonicalResponse = {};
  Object.keys(response || {}).sort().forEach(function (header) {
    canonicalResponse[header] = response[header];
  });
  const digest = Utilities.computeDigest(
    Utilities.DigestAlgorithm.SHA_256,
    JSON.stringify(canonicalResponse)
  );
  return digest.map(function (byte) {
    return ("0" + ((byte + 256) % 256).toString(16)).slice(-2);
  }).join("");
}

function formResponseSheet_(spreadsheet) {
  const config = readConfig_();
  const sheetName = String(config.formResponsesSheetName || "Form Responses 1").trim();
  const source = spreadsheet.getSheetByName(sheetName);
  if (!source) {
    throw new Error('No form-response tab named "' + sheetName + '" was found.');
  }
  return source;
}

function readKnownResponses_() {
  const sheet = SpreadsheetApp.getActive().getSheetByName("Registrations");
  const lastRow = sheet.getLastRow();
  const knownResponses = { keys: new Set(), fingerprints: new Set(), registrationCount: 0 };
  if (lastRow < 2) return knownResponses;
  const lastColumn = sheet.getLastColumn();
  const headers = sheet.getRange(1, 1, 1, lastColumn).getDisplayValues()[0];
  const responseKeyColumn = headers.indexOf("responseKey");
  const responseJsonColumn = headers.indexOf("responseJson");
  if (responseKeyColumn < 0) {
    throw new Error("The Registrations sheet is missing the responseKey header.");
  }
  if (responseJsonColumn < 0) {
    throw new Error("The Registrations sheet is missing the responseJson header.");
  }
  const values = sheet.getRange(2, 1, lastRow - 1, lastColumn).getValues();
  values.forEach(function (row) {
    const responseKey = String(row[responseKeyColumn] || "");
    if (responseKey) {
      knownResponses.keys.add(responseKey);
      knownResponses.registrationCount += 1;
    }
    try {
      const response = JSON.parse(row[responseJsonColumn] || "{}");
      if (response && typeof response === "object" && !Array.isArray(response) &&
          Object.keys(response).length) {
        knownResponses.fingerprints.add(responseFingerprint_(response));
      }
    } catch (error) {
      throw new Error("Stored registration response data is invalid; synchronization was stopped.");
    }
  });
  return knownResponses;
}

function logRegistrationSyncSkip_(source, rowNumber, reason, headers) {
  console.log(JSON.stringify({
    event: "registration_sync_skipped",
    sourceSheet: source.getName(),
    destinationSheet: "Registrations",
    row: rowNumber,
    reason: reason,
    sourceHeaders: headers
  }));
}

function committeeFromResponse_(response) {
  const preferences = committeePreferencesFromResponse_(response);
  if (preferences.first) return preferences.first;

  const committeeFields = Object.keys(response).filter(function (key) {
    return /committee|track|press corps/i.test(key);
  });
  for (let index = 0; index < committeeFields.length; index += 1) {
    const value = String(response[committeeFields[index]] || "");
    const normalized = normalizeCommittee_(value);
    if (normalized) return normalized;
  }
  return "UNASSIGNED";
}

function committeePreferencesFromResponse_(response) {
  const keys = Object.keys(response || {});
  const firstKey = keys.find(function (key) {
    return /preference|portfolio|choice/i.test(key) &&
      /(?:\b1st\b|\bfirst\b|\bpreference\s*#?\s*1\b)/i.test(key);
  });
  const secondKey = keys.find(function (key) {
    return /preference|portfolio|choice/i.test(key) &&
      /(?:\b2nd\b|\bsecond\b|\bpreference\s*#?\s*2\b)/i.test(key);
  });
  return {
    first: firstKey ? normalizeCommittee_(response[firstKey]) : "",
    second: secondKey ? normalizeCommittee_(response[secondKey]) : ""
  };
}

function normalizeCommittee_(value) {
  const text = String(value).toUpperCase();
  if (/\bIPJ\b|JOURNAL/.test(text)) return "IPJ";
  if (/\bIPP\b|PHOTOGRAPH/.test(text)) return "IPP";
  if (/\bUNSC\b|SECURITY COUNCIL/.test(text)) return "UNSC";
  if (/\bECOSOC\b|ECONOMIC AND SOCIAL COUNCIL/.test(text)) return "ECOSOC";
  if (/\bCCC\b|CONTINUOUS CRISIS/.test(text)) return "CCC";
  return "";
}

function readRegistrationRows_(sheet) {
  if (!sheet || sheet.getLastRow() < 2) return [];
  const values = sheet.getRange(
    2,
    1,
    sheet.getLastRow() - 1,
    REGISTRATION_HEADERS.length
  ).getValues();
  return values.map(function (row, index) {
    let responses;
    let auditTrail;
    try {
      responses = JSON.parse(row[4] || "{}");
    } catch (error) {
      throw backendError_(500, "Stored response data is invalid at registration row " + (index + 2) + ".");
    }
    try {
      auditTrail = JSON.parse(row[10] || "[]");
    } catch (error) {
      throw backendError_(500, "Stored audit history is invalid at registration row " + (index + 2) + ".");
    }
    const status = String(row[5] || "PENDING");
    const committee = String(row[3] || "UNASSIGNED");
    if (!responses || typeof responses !== "object" || Array.isArray(responses) ||
        !Array.isArray(auditTrail) ||
        !["PENDING", "APPROVED", "REJECTED"].includes(status) ||
        (status === "APPROVED" &&
          !Object.prototype.hasOwnProperty.call(DEFAULT_CAPACITIES, committee))) {
      throw backendError_(500, "Registration data is inconsistent at row " + (index + 2) + ".");
    }
    return {
      id: String(row[0] || ""),
      responseKey: String(row[1] || ""),
      submittedAt: timestampString_(row[2]),
      committee: committee,
      responses: responses,
      status: status,
      approvedAt: timestampString_(row[6]),
      approvedBy: String(row[7] || ""),
      rejectedAt: timestampString_(row[8]),
      rejectedBy: String(row[9] || ""),
      auditTrail: auditTrail,
      deletedAt: timestampString_(row[11]),
      deletedBy: String(row[12] || ""),
      notificationStatus: String(row[13] || ""),
      notificationAt: timestampString_(row[14]),
      notificationError: String(row[15] || ""),
      allocatedCountry: String(row[16] || ""),
      allocationSlot: String(row[17] || ""),
      allocationCommittee: String(row[18] || (row[16] ? committee : ""))
    };
  });
}

function timestampString_(value) {
  if (value instanceof Date) return value.toISOString();
  return String(value || "");
}

function ensureSchema_() {
  const spreadsheet = SpreadsheetApp.getActive();
  let registrations = spreadsheet.getSheetByName("Registrations");
  if (!registrations) registrations = spreadsheet.insertSheet("Registrations");
  if (registrations.getLastRow() === 0) {
    registrations.getRange(1, 1, 1, REGISTRATION_HEADERS.length)
      .setValues([REGISTRATION_HEADERS]);
    registrations.setFrozenRows(1);
  } else {
    const currentHeaders = registrations.getRange(
      1, 1, 1, REGISTRATION_HEADERS.length
    ).getDisplayValues()[0];
    const legacyHeaderCount = 11;
    if (REGISTRATION_HEADERS.slice(0, legacyHeaderCount).some(function (header, index) {
      return currentHeaders[index] !== header;
    })) {
      throw new Error("The Registrations sheet headers do not match the required schema.");
    }
    const deletionHeaders = REGISTRATION_HEADERS.slice(legacyHeaderCount, legacyHeaderCount + 2);
    if (currentHeaders[legacyHeaderCount] === "" &&
        currentHeaders[legacyHeaderCount + 1] === "") {
      registrations.getRange(
        1, legacyHeaderCount + 1, 1, 2
      ).setValues([deletionHeaders]);
    } else if (deletionHeaders.some(function (header, index) {
      return currentHeaders[legacyHeaderCount + index] !== header;
    })) {
      throw new Error("The Registrations sheet deletion columns do not match the required schema.");
    }
    const notificationStart = legacyHeaderCount + 2;
    const notificationHeaders = REGISTRATION_HEADERS.slice(notificationStart, notificationStart + 3);
    const notificationHeadersBlank = notificationHeaders.every(function (_header, index) {
      return currentHeaders[notificationStart + index] === "";
    });
    if (notificationHeadersBlank) {
      registrations.getRange(
        1, notificationStart + 1, 1, notificationHeaders.length
      ).setValues([notificationHeaders]);
    } else if (notificationHeaders.some(function (header, index) {
      return currentHeaders[notificationStart + index] !== header;
    })) {
      throw new Error("The Registrations sheet notification columns do not match the required schema.");
    }
    const allocationStart = notificationStart + notificationHeaders.length;
    const allocationHeaders = REGISTRATION_HEADERS.slice(allocationStart);
    if (allocationHeaders.slice(0, 2).some(function (header, index) {
      return currentHeaders[allocationStart + index] !== header;
    })) {
      throw new Error("The Registrations sheet allocation columns do not match the required schema.");
    }
    const additionalAllocationHeaders = allocationHeaders.slice(2);
    if (additionalAllocationHeaders.every(function (_header, index) {
      return currentHeaders[allocationStart + 2 + index] === "";
    })) {
      registrations.getRange(
        1, allocationStart + 3, 1, additionalAllocationHeaders.length
      ).setValues([additionalAllocationHeaders]);
    } else if (additionalAllocationHeaders.some(function (header, index) {
      return currentHeaders[allocationStart + 2 + index] !== header;
    })) {
      throw new Error("The Registrations sheet allocation columns do not match the required schema.");
    }
  }

  let config = spreadsheet.getSheetByName("Config");
  if (!config) config = spreadsheet.insertSheet("Config");
  if (config.getLastRow() === 0) {
    config.getRange(1, 1, 1, 2).setValues([["key", "value"]]);
    config.setFrozenRows(1);
  } else {
    const headers = config.getRange(1, 1, 1, 2).getDisplayValues()[0];
    if (headers[0] !== "key" || headers[1] !== "value") {
      throw new Error("The Config sheet must use the required key/value headers.");
    }
  }
  const configured = readConfig_();
  const defaults = Object.assign(
    { formResponsesSheetName: "Form Responses 1" },
    Object.keys(DEFAULT_CAPACITIES).reduce(function (result, committee) {
      result["capacity." + committee] = DEFAULT_CAPACITIES[committee];
      return result;
    }, {}),
    COUNTRY_MATRIX_COMMITTEES.reduce(function (result, committee) {
      const matrix = defaultCountryMatrix_()[committee];
      result["countryMatrix." + committee] = JSON.stringify(matrix);
      return result;
    }, {})
  );
  Object.keys(defaults).forEach(function (key) {
    if (!Object.prototype.hasOwnProperty.call(configured, key)) {
      config.appendRow([key, defaults[key]]);
    }
  });
  ensureDefaultCountriesInConfig_();
  const legacyCapacityDefaults = { UNSC: 30, IPJ: 10 };
  Object.keys(legacyCapacityDefaults).forEach(function (committee) {
    const key = "capacity." + committee;
    if (Number(configured[key]) !== legacyCapacityDefaults[committee]) return;
    const configLastRow = config.getLastRow();
    const configRows = config.getRange(2, 1, configLastRow - 1, 2).getValues();
    const capacityIndex = configRows.findIndex(function (row) {
      return String(row[0]) === key &&
        Number(row[1]) === legacyCapacityDefaults[committee];
    });
    if (capacityIndex >= 0) {
      config.getRange(capacityIndex + 2, 2)
        .setValues([[DEFAULT_CAPACITIES[committee]]]);
    }
  });

  let audit = spreadsheet.getSheetByName("AuditLog");
  if (!audit) audit = spreadsheet.insertSheet("AuditLog");
  if (audit.getLastRow() === 0) {
    audit.getRange(1, 1, 1, AUDIT_HEADERS.length).setValues([AUDIT_HEADERS]);
    audit.setFrozenRows(1);
  }

}

function ensureDefaultCountriesInConfig_() {
  const configSheet = SpreadsheetApp.getActive().getSheetByName("Config");
  const configured = readConfig_();
  const defaultMatrix = defaultCountryMatrix_();
  const rows = configSheet.getRange(2, 1, configSheet.getLastRow() - 1, 2).getValues();

  COUNTRY_MATRIX_COMMITTEES.forEach(function (committee) {
    const key = "countryMatrix." + committee;
    let countries;
    try {
      countries = JSON.parse(configured[key] || "[]");
    } catch (error) {
      throw new Error("Country matrix configuration is invalid for " + committee + ".");
    }
    if (!Array.isArray(countries)) {
      throw new Error("Country matrix configuration is invalid for " + committee + ".");
    }

    const knownCountries = new Set(countries.map(function (country) {
      return country && typeof country.country === "string"
        ? country.country.trim().toLowerCase()
        : "";
    }));
    let updated = false;
    defaultMatrix[committee].forEach(function (defaultCountry) {
      if (knownCountries.has(defaultCountry.country.toLowerCase())) return;
      countries.push(defaultCountry);
      knownCountries.add(defaultCountry.country.toLowerCase());
      updated = true;
    });
    if (committee !== "UNSC") {
      countries.forEach(function (country) {
        if (!country || !Array.isArray(country.slots) || country.slots.length !== 1) return;
        country.slots.push({ slot: "Delegate 2", status: "AVAILABLE" });
        updated = true;
      });
    }
    if (!updated) return;

    const rowIndex = rows.findIndex(function (row) {
      return String(row[0]) === key;
    });
    if (rowIndex < 0) {
      throw new Error("Missing country matrix configuration for " + committee + ".");
    }
    configSheet.getRange(rowIndex + 2, 2).setValues([[JSON.stringify(countries)]]);
  });
}

function readConfig_() {
  const sheet = SpreadsheetApp.getActive().getSheetByName("Config");
  if (!sheet || sheet.getLastRow() < 2) return {};
  const rows = sheet.getRange(2, 1, sheet.getLastRow() - 1, 2).getValues();
  return rows.reduce(function (result, row) {
    if (row[0] !== "") result[String(row[0])] = row[1];
    return result;
  }, {});
}

function getCapacities_() {
  const config = readConfig_();
  return Object.keys(DEFAULT_CAPACITIES).reduce(function (capacities, committee) {
    const value = Number(config["capacity." + committee]);
    if (!Number.isInteger(value) || value < 0) {
      throw new Error("Config capacity." + committee + " must be a non-negative integer.");
    }
    capacities[committee] = value;
    return capacities;
  }, {});
}

function withScriptLock_(callback) {
  const lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    return callback();
  } finally {
    lock.releaseLock();
  }
}

function constantTimeEquals_(actual, expected) {
  if (typeof actual !== "string" || typeof expected !== "string") return false;
  const left = Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, actual);
  const right = Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, expected);
  let difference = 0;
  for (let index = 0; index < left.length; index += 1) {
    difference |= left[index] ^ right[index];
  }
  return difference === 0;
}

function backendError_(code, message) {
  const error = new Error(message);
  error.code = code;
  return error;
}

function jsonOutput_(value) {
  return ContentService.createTextOutput(JSON.stringify(value))
    .setMimeType(ContentService.MimeType.JSON);
}
