const assert = require("node:assert/strict");
const test = require("node:test");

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

test("private portal APIs reject requests without a signed administrator session", async () => {
  configureAuthentication();

  const auth = require("../api/auth");
  const registrations = require("../api/registrations");
  const decision = require("../api/registrations/[id]");
  const committeeDetails = require("../api/committee-details");
  const systemHealth = require("../api/system-health");

  const authResponse = createResponse();
  auth({ method: "GET", headers: {} }, authResponse);
  assert.equal(authResponse.statusCode, 401);

  const listResponse = createResponse();
  await registrations({
    method: "GET",
    headers: {},
    query: { status: "PENDING" }
  }, listResponse);
  assert.equal(listResponse.statusCode, 401);
  assert.match(listResponse.headers["cache-control"], /no-store/);

  const decisionResponse = createResponse();
  await decision({
    method: "POST",
    headers: {},
    query: { id: "00000000-0000-4000-8000-000000000001" },
    body: { status: "APPROVED" }
  }, decisionResponse);
  assert.equal(decisionResponse.statusCode, 401);

  const committeeResponse = createResponse();
  await committeeDetails({
    method: "GET",
    headers: {},
    query: { committee: "UNSC" }
  }, committeeResponse);
  assert.equal(committeeResponse.statusCode, 401);
  assert.match(committeeResponse.headers["cache-control"], /no-store/);

  const healthResponse = createResponse();
  await systemHealth({ method: "GET", headers: {} }, healthResponse);
  assert.equal(healthResponse.statusCode, 401);
  assert.match(healthResponse.headers["cache-control"], /no-store/);

  const recoveryResponse = createResponse();
  await systemHealth({
    method: "POST",
    headers: {},
    body: { action: "syncNow", confirmed: true }
  }, recoveryResponse);
  assert.equal(recoveryResponse.statusCode, 401);
});

test("System Health API protects diagnostics and requires same-origin confirmed recovery", async () => {
  configureAuthentication();
  process.env.REGISTRATION_BACKEND_URL = "https://script.google.com/macros/s/test/exec";
  process.env.REGISTRATION_BACKEND_TOKEN = "test-only-backend-token";
  const { createSession } = require("../lib/secretariat-security");
  const systemHealth = require("../api/system-health");
  const originalFetch = global.fetch;
  const sessionCookie = `aipsmun_session=${createSession()}`;
  const backendCalls = [];
  global.fetch = async (_url, options) => {
    const request = JSON.parse(options.body);
    backendCalls.push(request);
    return {
      ok: true,
      json: async () => ({
        ok: true,
        data: request.action === "systemHealth"
          ? {
              overallStatus: "HEALTHY",
              sourceConnection: { status: "CONNECTED" },
              registrationsConnection: { status: "CONNECTED" },
              formSubmitTrigger: { status: "HEALTHY" },
              monitorTrigger: { status: "HEALTHY" },
              totalSourceResponses: 2,
              totalSynchronizedRegistrations: 2,
              missingRegistrations: 0,
              recentEvents: []
            }
          : { examined: 2, imported: 1, alreadyPresent: 1, skipped: 0 }
      })
    };
  };
  const sameOriginHeaders = {
    cookie: sessionCookie,
    origin: "https://aipsmun.vercel.app",
    host: "aipsmun.vercel.app",
    "content-type": "application/json"
  };

  try {
    const healthResponse = createResponse();
    await systemHealth({ method: "GET", headers: { cookie: sessionCookie } }, healthResponse);
    assert.equal(healthResponse.statusCode, 200);
    assert.match(healthResponse.headers["cache-control"], /no-store/);
    assert.equal(JSON.parse(healthResponse.body).overallStatus, "HEALTHY");

    const unconfirmedResponse = createResponse();
    await systemHealth({
      method: "POST",
      headers: sameOriginHeaders,
      body: { action: "syncNow", confirmed: false }
    }, unconfirmedResponse);
    assert.equal(unconfirmedResponse.statusCode, 400);

    const wrongOriginResponse = createResponse();
    await systemHealth({
      method: "POST",
      headers: { ...sameOriginHeaders, origin: "https://attacker.example" },
      body: { action: "syncNow", confirmed: true }
    }, wrongOriginResponse);
    assert.equal(wrongOriginResponse.statusCode, 403);

    const recoveryResponse = createResponse();
    await systemHealth({
      method: "POST",
      headers: sameOriginHeaders,
      body: { action: "syncNow", confirmed: true }
    }, recoveryResponse);
    assert.equal(recoveryResponse.statusCode, 200);
    assert.deepEqual(JSON.parse(recoveryResponse.body), {
      examined: 2,
      imported: 1,
      alreadyPresent: 1,
      skipped: 0
    });
    assert.deepEqual(backendCalls.map(({ action, actor }) => [action, actor]), [
      ["systemHealth", undefined],
      ["syncNow", "Secretariat Administrator"]
    ]);
    assert.equal(backendCalls[1].token, "test-only-backend-token");
  } finally {
    global.fetch = originalFetch;
  }
});

test("admin login issues a secure session cookie and logout clears it", () => {
  configureAuthentication();
  const previousNodeEnv = process.env.NODE_ENV;
  process.env.NODE_ENV = "production";
  try {
    const auth = require("../api/auth");
    const headers = {
      origin: "https://aipsmun.vercel.app",
      host: "aipsmun.vercel.app",
      "content-type": "application/json"
    };
    const loginResponse = createResponse();
    auth({
      method: "POST",
      headers,
      body: {
        action: "login",
        username: "test-admin",
        password: "test-only-credential-alpha"
      }
    }, loginResponse);
    assert.equal(loginResponse.statusCode, 200);
    assert.equal(loginResponse.body.includes("test-only-credential-alpha"), false);
    assert.equal(JSON.parse(loginResponse.body).username, "Secretariat Administrator");
    const cookie = loginResponse.headers["set-cookie"];
    assert.match(cookie, /HttpOnly/);
    assert.match(cookie, /SameSite=Strict/);
    assert.match(cookie, /Secure/);

    const sessionResponse = createResponse();
    auth({ method: "GET", headers: { cookie: cookie.split(";")[0] } }, sessionResponse);
    assert.equal(sessionResponse.statusCode, 200);

    const logoutResponse = createResponse();
    auth({
      method: "POST",
      headers: { ...headers, cookie: cookie.split(";")[0] },
      body: { action: "logout" }
    }, logoutResponse);
    assert.equal(logoutResponse.statusCode, 200);
    assert.match(logoutResponse.headers["set-cookie"], /Max-Age=0/);
  } finally {
    if (previousNodeEnv === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = previousNodeEnv;
  }
});

test("both configured login passwords work; invalid passwords are rejected", () => {
  configureAuthentication();
  const auth = require("../api/auth");
  const headers = {
    origin: "https://aipsmun.vercel.app",
    host: "aipsmun.vercel.app",
    "content-type": "application/json"
  };
  for (const password of [
    "test-only-credential-alpha",
    "test-only-credential-beta"
  ]) {
    const response = createResponse();
    auth({
      method: "POST",
      headers,
      body: { action: "login", username: "any-admin-label", password }
    }, response);
    assert.equal(response.statusCode, 200);
    assert.equal(response.body.includes(password), false);
  }

  const invalid = createResponse();
  auth({
    method: "POST",
    headers,
    body: { action: "login", username: "any-admin-label", password: "not-an-allowed-password" }
  }, invalid);
  assert.equal(invalid.statusCode, 401);
  assert.equal(invalid.body.includes("not-an-allowed-password"), false);
});

test("authenticated dashboard loads registrations and submits individual decisions", async () => {
  configureAuthentication();
  process.env.REGISTRATION_BACKEND_URL = "https://script.google.com/macros/s/test/exec";
  process.env.REGISTRATION_BACKEND_TOKEN = "test-only-backend-token";
  const { createSession } = require("../lib/secretariat-security");
  const registrations = require("../api/registrations");
  const decision = require("../api/registrations/[id]");
  const originalFetch = global.fetch;
  const sessionCookie = `aipsmun_session=${createSession()}`;
  const registration = {
    id: "00000000-0000-4000-8000-000000000001",
    committee: "UNSC",
    status: "PENDING",
    responses: { "Delegate name": "Delegate Example", "Email Address": "delegate@example.test" }
  };
  const backendCalls = [];
  global.fetch = async (_url, options) => {
    const request = JSON.parse(options.body);
    backendCalls.push(request);
    const data = request.action === "registrations"
      ? {
          total: 1,
          pending: 1,
          approved: 0,
          rejected: 0,
          committees: [],
          registrations: [registration]
        }
      : request.action === "retryNotification"
        ? {
            registration: {
              ...registration,
              status: "REJECTED",
              notificationStatus: "SENT"
            },
            retried: true
          }
        : {
          registration: {
            ...registration,
            status: request.status,
            ...(request.committee ? { committee: request.committee } : {})
          },
          unchanged: false
        };
    return { ok: true, json: async () => ({ ok: true, data }) };
  };

  try {
    const loaded = createResponse();
    await registrations({
      method: "GET",
      headers: { cookie: sessionCookie },
      query: { status: "PENDING" }
    }, loaded);
    assert.equal(loaded.statusCode, 200);
    assert.equal(JSON.parse(loaded.body).registrations[0].responses["Delegate name"], "Delegate Example");

    const missingCommittee = createResponse();
    await decision({
      method: "POST",
      headers: {
        cookie: sessionCookie,
        origin: "https://aipsmun.vercel.app",
        host: "aipsmun.vercel.app",
        "content-type": "application/json"
      },
      query: { id: registration.id },
      body: { status: "APPROVED" }
    }, missingCommittee);
    assert.equal(missingCommittee.statusCode, 400);

    const missingRecipient = createResponse();
    await decision({
      method: "POST",
      headers: {
        cookie: sessionCookie,
        origin: "https://aipsmun.vercel.app",
        host: "aipsmun.vercel.app",
        "content-type": "application/json"
      },
      query: { id: registration.id },
      body: {
        status: "APPROVED",
        committee: "ECOSOC",
        country: "India",
        allocationSlot: "Delegate"
      }
    }, missingRecipient);
    assert.equal(missingRecipient.statusCode, 400);

    for (const status of ["APPROVED", "REJECTED"]) {
      const result = createResponse();
      const body = status === "APPROVED"
        ? {
            status,
            committee: "ECOSOC",
            country: "India",
            allocationSlot: "Delegate",
            allocationCommittee: "UNSC",
            notificationRecipient: "alternate@example.test",
            notificationMethod: "MANUAL"
          }
        : { status, notificationMethod: "MANUAL" };
      await decision({
        method: "POST",
        headers: {
          cookie: sessionCookie,
          origin: "https://aipsmun.vercel.app",
          host: "aipsmun.vercel.app",
          "content-type": "application/json"
        },
        query: { id: registration.id },
        body
      }, result);
      assert.equal(result.statusCode, 200);
      assert.equal(JSON.parse(result.body).registration.status, status);
      if (status === "APPROVED") {
        assert.equal(JSON.parse(result.body).registration.committee, "ECOSOC");
      }
    }

    for (const [status, committee] of [
      ["APPROVED", "IPJ"],
      ["APPROVED", "IPP"],
      ["REJECTED", "IPJ"],
      ["REJECTED", "IPP"]
    ]) {
      const result = createResponse();
      await decision({
        method: "POST",
        headers: {
          cookie: sessionCookie,
          origin: "https://aipsmun.vercel.app",
          host: "aipsmun.vercel.app",
          "content-type": "application/json"
        },
        query: { id: registration.id },
        body: {
          status,
          ...(status === "APPROVED"
            ? { committee, notificationRecipient: "alternate@example.test" }
            : {})
        }
      }, result);
      assert.equal(result.statusCode, 200);
      assert.equal(JSON.parse(result.body).registration.status, status);
      if (status === "APPROVED") {
        assert.equal(JSON.parse(result.body).registration.committee, committee);
      }
    }

    const retryResponse = createResponse();
    await decision({
      method: "POST",
      headers: {
        cookie: sessionCookie,
        origin: "https://aipsmun.vercel.app",
        host: "aipsmun.vercel.app",
        "content-type": "application/json"
      },
      query: { id: registration.id },
      body: { action: "retryNotification" }
    }, retryResponse);
    assert.equal(retryResponse.statusCode, 200);
    assert.equal(JSON.parse(retryResponse.body).retried, true);

    assert.deepEqual(backendCalls.map(({ action, status, actor }) => [action, status, actor]), [
      ["registrations", "PENDING", undefined],
      ["decide", "APPROVED", "Secretariat Administrator"],
      ["decide", "REJECTED", "Secretariat Administrator"],
      ["decide", "APPROVED", "Secretariat Administrator"],
      ["decide", "APPROVED", "Secretariat Administrator"],
      ["decide", "REJECTED", "Secretariat Administrator"],
      ["decide", "REJECTED", "Secretariat Administrator"],
      ["retryNotification", undefined, "Secretariat Administrator"]
    ]);
    assert.equal(backendCalls[1].committee, "ECOSOC");
    assert.equal(backendCalls[1].country, "India");
    assert.equal(backendCalls[1].allocationSlot, "Delegate");
    assert.equal(backendCalls[1].allocationCommittee, "UNSC");
    assert.equal(backendCalls[1].notificationMethod, "MANUAL");
    assert.equal(backendCalls[1].notificationRecipient, "alternate@example.test");
    assert.equal(backendCalls[2].notificationMethod, "MANUAL");
    assert.equal("committee" in backendCalls[2], false);
    for (const index of [3, 4]) {
      assert.equal(backendCalls[index].committee, index === 3 ? "IPJ" : "IPP");
      assert.equal(backendCalls[index].notificationRecipient, "alternate@example.test");
      assert.equal("country" in backendCalls[index], false);
      assert.equal("allocationSlot" in backendCalls[index], false);
    }
    assert.equal("committee" in backendCalls[5], false);
    assert.equal("committee" in backendCalls[6], false);
  } finally {
    global.fetch = originalFetch;
  }
});

test("manual confirmation API authenticates, validates, and submits the manual email request", async () => {
  configureAuthentication();
  process.env.REGISTRATION_BACKEND_URL = "https://script.google.com/macros/s/test/exec";
  process.env.REGISTRATION_BACKEND_TOKEN = "test-only-backend-token";
  const { createSession } = require("../lib/secretariat-security");
  const manualConfirmation = require("../api/manual-confirmation");
  const originalFetch = global.fetch;
  const sessionCookie = `aipsmun_session=${createSession()}`;
  const backendCalls = [];
  global.fetch = async (_url, options) => {
    const request = JSON.parse(options.body);
    backendCalls.push(request);
    return {
      ok: true,
      json: async () => ({
        ok: true,
        data: {
          sent: true,
          recipient: request.email,
          name: request.name,
          committee: request.committee,
          country: request.country
        }
      })
    };
  };
  const headers = {
    cookie: sessionCookie,
    origin: "https://aipsmun.vercel.app",
    host: "aipsmun.vercel.app",
    "content-type": "application/json"
  };

  try {
    const unauthorized = createResponse();
    await manualConfirmation({
      method: "POST",
      headers: { ...headers, cookie: "" },
      body: { name: "Delegate", email: "delegate@example.test", committee: "UNSC", country: "Qatar" }
    }, unauthorized);
    assert.equal(unauthorized.statusCode, 401);

    const invalidEmail = createResponse();
    await manualConfirmation({
      method: "POST",
      headers,
      body: { name: "Delegate", email: "not-an-email", committee: "UNSC", country: "Qatar" }
    }, invalidEmail);
    assert.equal(invalidEmail.statusCode, 400);

    const sent = createResponse();
    await manualConfirmation({
      method: "POST",
      headers,
      body: { name: "Delegate", email: "delegate@example.test", committee: "UNSC", country: "Qatar" }
    }, sent);
    assert.equal(sent.statusCode, 200);
    assert.equal(JSON.parse(sent.body).sent, true);
    assert.deepEqual(
      backendCalls.map(({ action, name, email, committee, country, actor }) =>
        [action, name, email, committee, country, actor]),
      [[
        "sendManualConfirmation",
        "Delegate",
        "delegate@example.test",
        "UNSC",
        "Qatar",
        "Secretariat Administrator"
      ]]
    );
    assert.equal(backendCalls[0].token, "test-only-backend-token");

    for (const committee of ["IPJ", "IPP"]) {
      const noCountry = createResponse();
      await manualConfirmation({
        method: "POST",
        headers,
        body: {
          name: "Delegate",
          email: "delegate@example.test",
          committee,
          country: ""
        }
      }, noCountry);
      assert.equal(noCountry.statusCode, 200);
      assert.equal(JSON.parse(noCountry.body).sent, true);
    }

    const countrylessAllocationCommittee = createResponse();
    await manualConfirmation({
      method: "POST",
      headers,
      body: {
        name: "Delegate",
        email: "delegate@example.test",
        committee: "UNSC",
        country: ""
      }
    }, countrylessAllocationCommittee);
    assert.equal(countrylessAllocationCommittee.statusCode, 400);

    const countryForIpj = createResponse();
    await manualConfirmation({
      method: "POST",
      headers,
      body: {
        name: "Delegate",
        email: "delegate@example.test",
        committee: "IPJ",
        country: "India"
      }
    }, countryForIpj);
    assert.equal(countryForIpj.statusCode, 400);

    const backfill = createResponse();
    await manualConfirmation({
      method: "POST",
      headers,
      body: { action: "backfill" }
    }, backfill);
    assert.equal(backfill.statusCode, 200);
    assert.deepEqual(backendCalls.at(-1), {
      action: "backfillManualConfirmations",
      actor: "Secretariat Administrator",
      token: "test-only-backend-token"
    });

    const workbookSync = createResponse();
    await manualConfirmation({
      method: "POST",
      headers,
      body: { action: "sync-workbook" }
    }, workbookSync);
    assert.equal(workbookSync.statusCode, 200);
    assert.deepEqual(backendCalls.at(-1), {
      action: "syncWorkbookGreenApprovals",
      actor: "Secretariat Administrator",
      token: "test-only-backend-token"
    });

    const clearSlots = createResponse();
    await manualConfirmation({
      method: "POST",
      headers,
      body: { action: "clear-slots" }
    }, clearSlots);
    assert.equal(clearSlots.statusCode, 200);
    assert.deepEqual(backendCalls.at(-1), {
      action: "clearCountrySlots",
      actor: "Secretariat Administrator",
      token: "test-only-backend-token"
    });
  } finally {
    global.fetch = originalFetch;
  }
});

test("public availability endpoint returns only the approved aggregate allowlist", async () => {
  process.env.REGISTRATION_BACKEND_URL = "https://script.google.com/macros/s/test/exec";
  process.env.REGISTRATION_BACKEND_TOKEN = "test-only-backend-token";
  const originalFetch = global.fetch;
  global.fetch = async (_url, options) => {
    const request = JSON.parse(options.body);
    assert.equal(request.action, "availability");
    assert.equal(request.token, process.env.REGISTRATION_BACKEND_TOKEN);
    return {
      ok: true,
      json: async () => ({
        ok: true,
        data: [
          { committee: "UNSC", name: "United Nations Security Council", capacity: 20, approved: 0, available: 20, status: "OPEN", progress: 0, delegates: ["private"] },
          { committee: "ECOSOC", name: "Economic and Social Council", capacity: 20, approved: 0, available: 20, status: "OPEN", progress: 0 },
          { committee: "CCC", name: "Continuous Crisis Committee", capacity: 20, approved: 0, available: 20, status: "OPEN", progress: 0 },
          { committee: "IPJ", name: "Investigative Print Journalism", capacity: 6, approved: 0, available: 6, status: "OPEN", progress: 0 },
          { committee: "IPP", name: "International Press Photography", capacity: 6, approved: 0, available: 6, status: "OPEN", progress: 0 }
        ]
      })
    };
  };

  try {
    const availability = require("../api/committee-availability");
    const response = createResponse();
    await availability({ method: "GET", headers: {} }, response);
    assert.equal(response.statusCode, 200);
    const data = JSON.parse(response.body);
    assert.equal(data.length, 5);
    assert.deepEqual(
      Object.keys(data[0]).sort(),
      ["approved", "available", "capacity", "committee", "name", "progress", "status"].sort()
    );
    assert.equal("delegates" in data[0], false);
  } finally {
    global.fetch = originalFetch;
  }
});
