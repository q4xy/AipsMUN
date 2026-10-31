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
  "auditTrail"
];

const DEFAULT_CAPACITIES = {
  UNSC: 20,
  ECOSOC: 20,
  CCC: 20,
  IPJ: 10,
  IPP: 6
};

const COMMITTEE_NAMES = {
  UNSC: "United Nations Security Council",
  ECOSOC: "Economic and Social Council",
  CCC: "Continuous Crisis Committee",
  IPJ: "Investigative Print Journalism",
  IPP: "International Press Photography"
};

const BYPASS_RATE_LIMIT = {
  attempts: 5,
  windowMs: 15 * 60 * 1000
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
  ensureSchema_();
  const spreadsheet = SpreadsheetApp.getActive();
  ScriptApp.getProjectTriggers()
    .filter(function (trigger) {
      return trigger.getHandlerFunction() === "onRegistrationFormSubmit";
    })
    .forEach(function (trigger) {
      ScriptApp.deleteTrigger(trigger);
    });
  ScriptApp.newTrigger("onRegistrationFormSubmit")
    .forSpreadsheet(spreadsheet)
    .onFormSubmit()
    .create();
}

function onRegistrationFormSubmit(event) {
  if (!event || !event.range) {
    throw new Error("The spreadsheet form-submit event is missing its response row.");
  }
  withScriptLock_(function () {
    ensureSchema_();
    importResponseRow_(event.range.getSheet(), event.range.getRow());
  });
}

function syncExistingResponses() {
  const spreadsheet = SpreadsheetApp.getActive();
  const config = readConfig_();
  const sheetName = String(config.formResponsesSheetName || "").trim();
  if (!sheetName) {
    throw new Error(
      'Set "formResponsesSheetName" in the Config sheet to the exact linked form-response tab name before importing existing responses.'
    );
  }
  const source = spreadsheet.getSheetByName(sheetName);
  if (!source) {
    throw new Error('No response tab named "' + sheetName + '" was found.');
  }

  withScriptLock_(function () {
    ensureSchema_();
    const knownResponseKeys = readKnownResponseKeys_();
    const lastRow = source.getLastRow();
    if (lastRow < 2) return;
    for (let row = 2; row <= lastRow; row += 1) {
      importResponseRow_(source, row, knownResponseKeys);
    }
  });
}

function dispatchRequest_(request) {
  switch (request.action) {
    case "availability":
      return getAvailability_();
    case "registrations":
      return getRegistrationDashboard_(request.status);
    case "decide":
      return decideRegistration_(request);
    case "bypass-rate-limit":
      return consumeBypassAttempt_(request.rateLimitKey);
    default:
      throw backendError_(400, "Unsupported backend action.");
  }
}

function consumeBypassAttempt_(rateLimitKey) {
  if (typeof rateLimitKey !== "string" || !/^[0-9a-f]{64}$/i.test(rateLimitKey)) {
    throw backendError_(400, "Invalid access request.");
  }
  const sheet = SpreadsheetApp.getActive().getSheetByName("RateLimits");
  const now = Date.now();
  const lastRow = sheet.getLastRow();
  let matchRow = 0;
  let windowStart = now;
  let attempts = 0;

  if (lastRow >= 2) {
    const rows = sheet.getRange(2, 1, lastRow - 1, 3).getValues();
    for (let index = rows.length - 1; index >= 0; index -= 1) {
      const row = rows[index];
      const rowNumber = index + 2;
      const startedAt = Number(row[1]);
      if (row[0] === rateLimitKey) {
        if (now - startedAt < BYPASS_RATE_LIMIT.windowMs) {
          matchRow = rowNumber;
          windowStart = startedAt;
          attempts = Number(row[2]) || 0;
        } else {
          sheet.deleteRow(rowNumber);
        }
      } else if (now - startedAt >= BYPASS_RATE_LIMIT.windowMs) {
        sheet.deleteRow(rowNumber);
      }
    }
  }

  if (attempts >= BYPASS_RATE_LIMIT.attempts) {
    return { allowed: false };
  }

  attempts += 1;
  const values = [[rateLimitKey, windowStart, attempts]];
  if (matchRow) {
    sheet.getRange(matchRow, 1, 1, 3).setValues(values);
  } else {
    sheet.appendRow(values[0]);
  }
  return { allowed: true };
}

function decideRegistration_(request) {
  const targetStatus = request.status;
  const registrationId = String(request.id || "");
  const actor = String(request.actor || "").trim();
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
    return registration.id === registrationId;
  });
  if (index < 0) throw backendError_(404, "Registration not found.");

  const registration = rows[index];
  if (!Object.prototype.hasOwnProperty.call(DEFAULT_CAPACITIES, registration.committee)) {
    throw backendError_(409, "This registration has no recognized committee assignment.");
  }
  if (registration.status === targetStatus) {
    return { registration: registration, unchanged: true };
  }

  if (targetStatus === "APPROVED" && registration.status !== "APPROVED") {
    const capacity = getCapacities_()[registration.committee];
    const approvedCount = rows.filter(function (candidate) {
      return candidate.committee === registration.committee &&
        candidate.status === "APPROVED";
    }).length;
    if (approvedCount >= capacity) {
      throw backendError_(409, "The selected committee is full.");
    }
  }

  const now = new Date().toISOString();
  const auditTrail = registration.auditTrail;
  auditTrail.push({
    from: registration.status,
    to: targetStatus,
    actor: actor,
    at: now
  });

  const row = index + 2;
  const values = sheet.getRange(row, 1, 1, REGISTRATION_HEADERS.length)
    .getValues()[0];
  values[5] = targetStatus;
  if (targetStatus === "APPROVED") {
    values[6] = now;
    values[7] = actor;
  } else if (targetStatus === "REJECTED") {
    values[8] = now;
    values[9] = actor;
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
  return { registration: registration, unchanged: false };
}

function getRegistrationDashboard_(status) {
  if (!["PENDING", "APPROVED", "REJECTED", "ALL"].includes(status)) {
    throw backendError_(400, "Select a valid registration view.");
  }
  const registrations = readRegistrationRows_(
    SpreadsheetApp.getActive().getSheetByName("Registrations")
  );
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
    registrations: status === "ALL"
      ? registrations
      : registrations.filter(function (registration) {
        return registration.status === status;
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
    if (registration.status === "APPROVED" &&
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
  if (values.every(function (value) { return value === ""; })) return false;

  const responseKey = SpreadsheetApp.getActive().getId() + ":" +
    source.getSheetId() + ":" + rowNumber;
  const existingKeys = knownResponseKeys || readKnownResponseKeys_();
  if (existingKeys.has(responseKey)) return false;
  const registrationsSheet = SpreadsheetApp.getActive().getSheetByName("Registrations");

  const response = {};
  headers.forEach(function (header, index) {
    if (header) response[header] = values[index];
  });
  const committee = committeeFromResponse_(response);
  const submittedAt = Object.keys(response).find(function (key) {
    return /timestamp|submitted at|submission time/i.test(key);
  });
  const row = [
    Utilities.getUuid(),
    responseKey,
    submittedAt ? response[submittedAt] : "",
    committee,
    JSON.stringify(response),
    "PENDING",
    "",
    "",
    "",
    "",
    "[]"
  ];
  registrationsSheet.appendRow(row);
  existingKeys.add(responseKey);
  return true;
}

function readKnownResponseKeys_() {
  const sheet = SpreadsheetApp.getActive().getSheetByName("Registrations");
  const lastRow = sheet.getLastRow();
  if (lastRow < 2) return new Set();
  return new Set(sheet.getRange(2, 2, lastRow - 1, 1).getValues()
    .map(function (row) { return String(row[0] || ""); })
    .filter(Boolean));
}

function committeeFromResponse_(response) {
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
      auditTrail: auditTrail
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
    if (REGISTRATION_HEADERS.some(function (header, index) {
      return currentHeaders[index] !== header;
    })) {
      throw new Error("The Registrations sheet headers do not match the required schema.");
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
    { formResponsesSheetName: "" },
    Object.keys(DEFAULT_CAPACITIES).reduce(function (result, committee) {
      result["capacity." + committee] = DEFAULT_CAPACITIES[committee];
      return result;
    }, {})
  );
  Object.keys(defaults).forEach(function (key) {
    if (!Object.prototype.hasOwnProperty.call(configured, key)) {
      config.appendRow([key, defaults[key]]);
    }
  });

  let rateLimits = spreadsheet.getSheetByName("RateLimits");
  if (!rateLimits) rateLimits = spreadsheet.insertSheet("RateLimits");
  if (rateLimits.getLastRow() === 0) {
    rateLimits.getRange(1, 1, 1, 3)
      .setValues([["ipHash", "windowStartedAt", "attempts"]]);
    rateLimits.setFrozenRows(1);
  } else {
    const headers = rateLimits.getRange(1, 1, 1, 3).getDisplayValues()[0];
    if (headers[0] !== "ipHash" || headers[1] !== "windowStartedAt" ||
        headers[2] !== "attempts") {
      throw new Error("The RateLimits sheet headers do not match the required schema.");
    }
  }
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
