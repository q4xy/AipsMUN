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
  "allocationSlot"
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
    "Turkiye", "Japan", "Germany", "United arab emirates"
  ],
  CCC: [
    "United States", "China", "Russia", "United kingdom", "France", "India",
    "Brazil", "Indonesia", "Thailand", "Australia", "South Africa", "Ethiopia",
    "Egypt", "Somalia", "Kenya", "Iraq", "Gautemala", "Hondurus",
    "El salvador", "Nicaragua"
  ]
};

function doPost(event) {
  try {
    const request = JSON.parse(event.postData.contents || "{}");
    const expectedToken = PropertiesService.getScriptProperties()
      .getProperty("REGISTRATION_BACKEND_TOKEN");

    if (!expectedToken || !constantTimeEquals_(request.token, expectedToken)) {
      return jsonOutput_({ ok: false, code: 401, error: "Unauthorized." });
    }

    const result = withScriptLock_(function () {
      ensureSchema_();
      return dispatchRequest_(request);
    });
    return jsonOutput_({ ok: true, data: result });
  } catch (error) {
    if (!Number.isInteger(error.code) || error.code >= 500) console.error(error);
    return jsonOutput_({
      ok: false,
      code: error.code || 500,
      error: error.message || "Registration backend error."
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

function onRegistrationFormSubmit(event) {
  if (!event || !event.range) {
    throw new Error("The spreadsheet form-submit event is missing its response row.");
  }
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
    console.log(JSON.stringify({
      event: "registration_sync_form_submit",
      imported: imported,
      row: event.range.getRow()
    }));
    return imported;
  });
}

function syncExistingResponses() {
  return withScriptLock_(function () {
    const spreadsheet = SpreadsheetApp.getActive();
    ensureSchema_();
    const source = formResponseSheet_(spreadsheet);
    const knownResponseKeys = readKnownResponseKeys_();
    const lastRow = source.getLastRow();
    const lastColumn = source.getLastColumn();
    if (lastRow < 2 || lastColumn < 1) {
      const emptySummary = { sourceSheet: source.getName(), examined: 0, imported: 0, alreadyPresent: 0 };
      console.log(JSON.stringify({ event: "registration_sync_backfill", ...emptySummary }));
      return emptySummary;
    }
    const headers = source.getRange(1, 1, 1, lastColumn).getDisplayValues()[0];
    const sourceRows = source.getRange(2, 1, lastRow - 1, lastColumn).getDisplayValues();
    const registrationSheet = spreadsheet.getSheetByName("Registrations");
    const registrationHeaders = registrationSheet.getRange(
      1, 1, 1, registrationSheet.getLastColumn()
    ).getDisplayValues()[0];
    const pendingRows = [];
    let examined = 0;
    let responseCount = 0;
    for (let row = 2; row <= lastRow; row += 1) {
      examined += 1;
      if (sourceRows[row - 2].every(function (value) { return value === ""; })) continue;
      responseCount += 1;
      const registrationRow = buildImportedRegistrationRow_(
        source,
        row,
        headers,
        sourceRows[row - 2],
        knownResponseKeys,
        registrationHeaders
      );
      if (registrationRow) pendingRows.push(registrationRow);
    }
    if (pendingRows.length) {
      registrationSheet.getRange(
        registrationSheet.getLastRow() + 1,
        1,
        pendingRows.length,
        registrationHeaders.length
      ).setValues(pendingRows);
    }
    const summary = {
      sourceSheet: source.getName(),
      examined: examined,
      imported: pendingRows.length,
      alreadyPresent: responseCount - pendingRows.length
    };
    console.log(JSON.stringify({ event: "registration_sync_backfill", ...summary }));
    return summary;
  });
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
  const knownResponseKeys = readKnownResponseKeys_();
  const lastRow = source.getLastRow();
  const lastColumn = source.getLastColumn();
  let pendingImportCount = 0;
  if (lastRow > 1 && lastColumn > 0) {
    const rows = source.getRange(2, 1, lastRow - 1, lastColumn).getDisplayValues();
    rows.forEach(function (values, index) {
      if (values.every(function (value) { return value === ""; })) return;
      const responseKey = responseKeyForRow_(source, index + 2);
      if (!knownResponseKeys.has(responseKey)) pendingImportCount += 1;
    });
  }
  const result = {
    sourceSheet: source.getName(),
    matchingTriggerCount: matchingTriggers.length,
    pendingImportCount: pendingImportCount
  };
  console.log(JSON.stringify({ event: "registration_sync_verification", ...result }));
  return result;
}

function dispatchRequest_(request) {
  switch (request.action) {
    case "availability":
      return getAvailability_();
    case "registrations":
      return getRegistrationDashboard_(request.status);
    case "committeeDetails":
      return getCommitteeDetails_(request.committee);
    case "countryMatrix":
      return getCountryMatrix_();
    case "getRegistration":
      return getRegistrationById_(request.id);
    case "decide":
      return decideRegistration_(request);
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
  let manualRecipient = "";
  const manualNotificationNote = "HTML Gmail draft created; email delivery is unconfirmed.";
  if (["APPROVED", "REJECTED"].includes(targetStatus) &&
      notificationMethod === "MANUAL") {
    const emailEntry = Object.entries(registration.responses || {}).find(function (entry) {
      return /email/i.test(entry[0]);
    });
    manualRecipient = emailEntry ? String(emailEntry[1] || "").trim() : "";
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
      throw backendError_(400, "A valid registered email address is required for a manual decision email.");
    }
  }
  let finalCountry = "";
  let finalSlot = "";
  if (targetStatus === "APPROVED") {
    const selectedCommittee = normalizeCommittee_(requestedCommittee);
    const preferences = committeePreferencesFromResponse_(registration.responses);
    if (!selectedCommittee ||
        !Object.prototype.hasOwnProperty.call(DEFAULT_CAPACITIES, selectedCommittee) ||
        ![preferences.first, preferences.second].includes(selectedCommittee)) {
      throw backendError_(400, "Select one of this delegate's submitted committee preferences.");
    }
    const usesCountryAllocation = COUNTRY_MATRIX_COMMITTEES.includes(selectedCommittee);
    if (usesCountryAllocation) {
      finalCountry = String(request.country || "").trim();
      finalSlot = String(request.allocationSlot || "").trim();
      if (!finalCountry || !finalSlot) {
        throw backendError_(400, "Select an available country and allocation slot.");
      }
    } else if (!["IPJ", "IPP"].includes(selectedCommittee)) {
      throw backendError_(409, "Country allocation is not configured for this committee.");
    } else if (request.country || request.allocationSlot) {
      throw backendError_(400, "IPJ and IPP approvals do not use country allocation.");
    }
    if (registration.status === "APPROVED") {
      if (registration.committee !== selectedCommittee ||
          (usesCountryAllocation &&
            (registration.allocatedCountry !== finalCountry ||
             registration.allocationSlot !== finalSlot))) {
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
      validateCountryAllocation_(selectedCommittee, finalCountry, finalSlot, rows);
    }
    registration.committee = selectedCommittee;
    registration.allocatedCountry = finalCountry;
    registration.allocationSlot = finalSlot;
  } else if (!Object.prototype.hasOwnProperty.call(DEFAULT_CAPACITIES, registration.committee)) {
    throw backendError_(409, "This registration has no recognized committee assignment.");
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
        ? { country: finalCountry, allocationSlot: finalSlot }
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
    sendDecisionNotification_(sheet, row, registration, targetStatus, now);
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
            registration.allocatedCountry + " / " + registration.allocationSlot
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

function sendDecisionNotification_(sheet, row, registration, status, timestamp) {
  const emailEntry = Object.entries(registration.responses || {}).find(function (entry) {
    return /email/i.test(entry[0]);
  });
  const recipient = emailEntry ? String(emailEntry[1] || "").trim() : "";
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
      (registration.committee === "UNSC" && registration.allocationSlot
        ? emailDetailRow_("UNSC Role", escapeEmailHtml_(registration.allocationSlot))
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
  const slotLine = registration.committee === "UNSC"
    ? "UNSC Role: " + registration.allocationSlot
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
        : ["Delegate"];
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
            registration.committee === committee &&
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
          status: configuredSlot.status,
          registrationId: "",
          delegateName: ""
        };
      });
      return {
        country: configuredCountry.country.trim(),
        status: slots.some(function (slot) { return slot.status === "AVAILABLE"; })
          ? "AVAILABLE"
          : slots.some(function (slot) { return slot.status === "ALLOTTED"; })
            ? "ALLOTTED" : "RESERVED",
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
  if (rowNumber < 2 || lastColumn < 1) return false;
  const headers = source.getRange(1, 1, 1, lastColumn).getDisplayValues()[0];
  const values = source.getRange(rowNumber, 1, 1, lastColumn).getDisplayValues()[0];
  const existingKeys = knownResponseKeys || readKnownResponseKeys_();
  const registrationsSheet = SpreadsheetApp.getActive().getSheetByName("Registrations");
  const registrationHeaders = registrationsSheet.getRange(
    1, 1, 1, registrationsSheet.getLastColumn()
  ).getDisplayValues()[0];
  const row = buildImportedRegistrationRow_(
    source,
    rowNumber,
    headers,
    values,
    existingKeys,
    registrationHeaders
  );
  if (!row) return false;
  registrationsSheet.getRange(
    registrationsSheet.getLastRow() + 1,
    1,
    1,
    registrationHeaders.length
  ).setValues([row]);
  return true;
}

function buildImportedRegistrationRow_(
  source,
  rowNumber,
  sourceHeaders,
  sourceValues,
  knownResponseKeys,
  registrationHeaders
) {
  if (!sourceValues || sourceValues.every(function (value) { return value === ""; })) return null;
  if (!sourceHeaders.some(function (header) { return String(header || "").trim(); })) {
    throw new Error("The form-response sheet is missing its header row.");
  }
  const responseKey = responseKeyForRow_(source, rowNumber);
  if (knownResponseKeys.has(responseKey)) return null;
  const response = {};
  sourceHeaders.forEach(function (header, index) {
    if (header) response[header] = sourceValues[index];
  });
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
    throw new Error("The Registrations sheet is missing required registration headers.");
  }
  const row = registrationHeaders.map(function (header) {
    return Object.prototype.hasOwnProperty.call(registrationValues, header)
      ? registrationValues[header]
      : "";
  });
  knownResponseKeys.add(responseKey);
  return row;
}

function responseKeyForRow_(source, rowNumber) {
  const spreadsheet = source.getParent
    ? source.getParent()
    : SpreadsheetApp.getActive();
  return spreadsheet.getId() + ":" + source.getSheetId() + ":" + rowNumber;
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

function readKnownResponseKeys_() {
  const sheet = SpreadsheetApp.getActive().getSheetByName("Registrations");
  const lastRow = sheet.getLastRow();
  if (lastRow < 2) return new Set();
  const lastColumn = sheet.getLastColumn();
  const headers = sheet.getRange(1, 1, 1, lastColumn).getDisplayValues()[0];
  const responseKeyColumn = headers.indexOf("responseKey");
  if (responseKeyColumn < 0) {
    throw new Error("The Registrations sheet is missing the responseKey header.");
  }
  return new Set(sheet.getRange(2, responseKeyColumn + 1, lastRow - 1, 1).getValues()
    .map(function (row) { return String(row[0] || ""); })
    .filter(Boolean));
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
      allocationSlot: String(row[17] || "")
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
    const allocationHeadersBlank = allocationHeaders.every(function (_header, index) {
      return currentHeaders[allocationStart + index] === "";
    });
    if (allocationHeadersBlank) {
      registrations.getRange(
        1, allocationStart + 1, 1, allocationHeaders.length
      ).setValues([allocationHeaders]);
    } else if (allocationHeaders.some(function (header, index) {
      return currentHeaders[allocationStart + index] !== header;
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
  const committee = "ECOSOC";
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
  if (countries.some(function (country) {
    return country && country.country === "North Korea";
  })) return;

  const northKorea = defaultCountryMatrix_()[committee].find(function (country) {
    return country.country === "North Korea";
  });
  countries.push(northKorea);
  const rows = configSheet.getRange(2, 1, configSheet.getLastRow() - 1, 2).getValues();
  const rowIndex = rows.findIndex(function (row) {
    return String(row[0]) === key;
  });
  if (rowIndex < 0) throw new Error("Missing country matrix configuration for " + committee + ".");
  configSheet.getRange(rowIndex + 2, 2).setValues([[JSON.stringify(countries)]]);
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
