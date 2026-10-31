async function callRegistrationBackend(action, details = {}) {
  const url = process.env.REGISTRATION_BACKEND_URL;
  const token = process.env.REGISTRATION_BACKEND_TOKEN;
  if (!url || !token) {
    const error = new Error("The registration backend has not been configured.");
    error.statusCode = 503;
    throw error;
  }

  let endpoint;
  try {
    endpoint = new URL(url);
  } catch {
    const error = new Error("The registration backend URL is invalid.");
    error.statusCode = 503;
    throw error;
  }
  if (endpoint.protocol !== "https:") {
    const error = new Error("The registration backend URL must use HTTPS.");
    error.statusCode = 503;
    throw error;
  }

  let response;
  try {
    response = await fetch(endpoint, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action, ...details, token }),
      signal: AbortSignal.timeout(12000),
      redirect: "follow"
    });
  } catch (cause) {
    const error = new Error("The registration backend could not be reached.");
    error.statusCode = 502;
    error.cause = cause;
    throw error;
  }

  let result;
  try {
    result = await response.json();
  } catch {
    const error = new Error("The registration backend returned an invalid response.");
    error.statusCode = 502;
    throw error;
  }
  if (!response.ok || !result || result.ok !== true) {
    const error = new Error(
      typeof result?.error === "string"
        ? result.error
        : "The registration backend rejected the request."
    );
    error.statusCode = Number.isInteger(result?.code)
      ? result.code
      : (response.status >= 400 ? response.status : 502);
    throw error;
  }
  return result.data;
}

module.exports = { callRegistrationBackend };
