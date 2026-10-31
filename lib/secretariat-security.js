const crypto = require("node:crypto");

const SESSION_COOKIE = "aipsmun_session";
const SESSION_DURATION_SECONDS = 8 * 60 * 60;
const SESSION_USERNAME = "Secretariat Administrator";

function isAuthConfigured() {
  return getAllowedPasswords() !== null &&
    typeof process.env.SECRETARIAT_SESSION_KEY === "string" &&
    process.env.SECRETARIAT_SESSION_KEY.length >= 32;
}

function getAllowedPasswords() {
  if (typeof process.env.SECRETARIAT_LOGIN_PASSWORDS !== "string") return null;
  try {
    const passwords = JSON.parse(process.env.SECRETARIAT_LOGIN_PASSWORDS);
    if (!Array.isArray(passwords) || passwords.length !== 2 ||
        passwords.some(password => typeof password !== "string" || !password)) {
      return null;
    }
    return passwords;
  } catch {
    return null;
  }
}

function safeEqual(left, right) {
  if (typeof left !== "string" || typeof right !== "string") return false;
  const leftBuffer = Buffer.from(left);
  const rightBuffer = Buffer.from(right);
  return leftBuffer.length === rightBuffer.length &&
    crypto.timingSafeEqual(leftBuffer, rightBuffer);
}

function createSession() {
  const payload = Buffer.from(JSON.stringify({
    username: SESSION_USERNAME,
    expiresAt: Math.floor(Date.now() / 1000) + SESSION_DURATION_SECONDS
  })).toString("base64url");
  return `${payload}.${sign(payload)}`;
}

function readSession(request) {
  const cookies = parseCookies(request.headers.cookie || "");
  const token = cookies[SESSION_COOKIE];
  if (!token || !process.env.SECRETARIAT_SESSION_KEY) return null;

  const [payload, signature, extra] = token.split(".");
  if (!payload || !signature || extra ||
      !safeEqual(signature, sign(payload))) return null;

  try {
    const session = JSON.parse(Buffer.from(payload, "base64url").toString("utf8"));
    if (typeof session.username !== "string" ||
        session.username !== SESSION_USERNAME ||
        !Number.isInteger(session.expiresAt) ||
        session.expiresAt <= Math.floor(Date.now() / 1000)) return null;
    return { username: session.username, expiresAt: session.expiresAt };
  } catch {
    return null;
  }
}

function setSessionCookie(response, token, maxAge) {
  const secure = process.env.NODE_ENV === "production" ? "; Secure" : "";
  response.setHeader(
    "Set-Cookie",
    `${SESSION_COOKIE}=${token}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${maxAge}${secure}`
  );
}

function requireSameOrigin(request) {
  const origin = request.headers.origin;
  const host = request.headers["x-forwarded-host"] || request.headers.host;
  if (!origin || !host) return false;
  try {
    const parsedOrigin = new URL(origin);
    const requestHost = String(host).split(",")[0].trim().toLowerCase();
    const localDevelopment = process.env.NODE_ENV !== "production" &&
      ["localhost", "127.0.0.1"].includes(parsedOrigin.hostname);
    return parsedOrigin.host.toLowerCase() === requestHost &&
      (parsedOrigin.protocol === "https:" || localDevelopment);
  } catch {
    return false;
  }
}

function getJsonBody(request) {
  const contentType = String(request.headers["content-type"] || "").toLowerCase();
  if (!contentType.startsWith("application/json")) return null;
  if (request.body && typeof request.body === "object") return request.body;
  if (typeof request.body === "string") {
    try {
      return JSON.parse(request.body);
    } catch {
      return null;
    }
  }
  return null;
}

function setPrivateHeaders(response) {
  response.setHeader("Cache-Control", "no-store, private");
  response.setHeader("Vary", "Cookie");
  response.setHeader("X-Content-Type-Options", "nosniff");
  response.setHeader("Referrer-Policy", "same-origin");
}

function sign(payload) {
  return crypto.createHmac("sha256", process.env.SECRETARIAT_SESSION_KEY)
    .update(payload)
    .digest("base64url");
}

function parseCookies(header) {
  return header.split(";").reduce((cookies, part) => {
    const separator = part.indexOf("=");
    if (separator > 0) {
      const key = part.slice(0, separator).trim();
      const value = part.slice(separator + 1).trim();
      try {
        cookies[key] = decodeURIComponent(value);
      } catch {
        cookies[key] = "";
      }
    }
    return cookies;
  }, {});
}

module.exports = {
  SESSION_COOKIE,
  SESSION_DURATION_SECONDS,
  createSession,
  getAllowedPasswords,
  getJsonBody,
  isAuthConfigured,
  readSession,
  requireSameOrigin,
  safeEqual,
  setPrivateHeaders,
  setSessionCookie,
  SESSION_USERNAME
};
