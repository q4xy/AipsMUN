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

test("private portal APIs reject requests without a signed administrator session", async () => {
  process.env.SECRETARIAT_USERNAME = "test-admin";
  process.env.SECRETARIAT_PASSWORD = "not-a-production-password";
  process.env.SECRETARIAT_SESSION_SECRET = "test-only-session-secret-long-enough-123";

  const auth = require("../api/auth");
  const registrations = require("../api/registrations");
  const decision = require("../api/registrations/[id]");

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
});

test("admin login issues a secure session cookie and logout clears it", () => {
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
        username: process.env.SECRETARIAT_USERNAME,
        password: process.env.SECRETARIAT_PASSWORD
      }
    }, loginResponse);
    assert.equal(loginResponse.statusCode, 200);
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

test("hidden access uses the shared session, persistent rate limit, and generic denial", async () => {
  process.env.SECRETARIAT_BYPASS_CODE = "test-only-bypass-code-123456";
  process.env.REGISTRATION_BACKEND_URL = "https://script.google.com/macros/s/test/exec";
  process.env.REGISTRATION_BACKEND_TOKEN = "test-only-backend-token";
  const originalFetch = global.fetch;
  const auth = require("../api/auth");
  let allowed = true;
  global.fetch = async (_url, options) => {
    const body = JSON.parse(options.body);
    assert.equal(body.action, "bypass-rate-limit");
    assert.match(body.rateLimitKey, /^[0-9a-f]{64}$/);
    assert.equal(body.rateLimitKey.includes("203.0.113.42"), false);
    return {
      ok: true,
      json: async () => ({ ok: true, data: { allowed } })
    };
  };

  const headers = {
    origin: "https://aipsmun.vercel.app",
    host: "aipsmun.vercel.app",
    "content-type": "application/json"
  };
  try {
    const success = createResponse();
    await auth({
      method: "POST",
      ip: "203.0.113.42",
      headers,
      body: { action: "bypass-login", code: process.env.SECRETARIAT_BYPASS_CODE }
    }, success);
    assert.equal(success.statusCode, 200);
    assert.match(success.headers["set-cookie"], /HttpOnly/);

    const normalSessionCheck = createResponse();
    auth({
      method: "GET",
      headers: { cookie: success.headers["set-cookie"].split(";")[0] }
    }, normalSessionCheck);
    assert.equal(normalSessionCheck.statusCode, 200);

    const invalid = createResponse();
    await auth({
      method: "POST",
      ip: "203.0.113.42",
      headers,
      body: { action: "bypass-login", code: "incorrect-test-code" }
    }, invalid);
    assert.equal(invalid.statusCode, 401);
    assert.deepEqual(JSON.parse(invalid.body), { error: "Access code was not accepted." });
    assert.equal(invalid.body.includes(process.env.SECRETARIAT_BYPASS_CODE), false);

    delete process.env.SECRETARIAT_BYPASS_CODE;
    const unconfigured = createResponse();
    await auth({
      method: "POST",
      ip: "203.0.113.42",
      headers,
      body: { action: "bypass-login", code: "incorrect-test-code" }
    }, unconfigured);
    assert.equal(unconfigured.statusCode, invalid.statusCode);
    assert.deepEqual(
      JSON.parse(unconfigured.body),
      JSON.parse(invalid.body)
    );

    allowed = false;
    const limited = createResponse();
    await auth({
      method: "POST",
      ip: "203.0.113.42",
      headers,
      body: { action: "bypass-login", code: "incorrect-test-code" }
    }, limited);
    assert.equal(limited.statusCode, invalid.statusCode);
    assert.deepEqual(JSON.parse(limited.body), JSON.parse(invalid.body));

    const page = require("node:fs").readFileSync(
      require("node:path").join(__dirname, "..", "secretariat.html"),
      "utf8"
    );
    assert.equal(page.includes("test-only-bypass-code"), false);
  } finally {
    global.fetch = originalFetch;
    delete process.env.SECRETARIAT_BYPASS_CODE;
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
          { committee: "IPJ", name: "Investigative Print Journalism", capacity: 10, approved: 0, available: 10, status: "OPEN", progress: 0 },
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
