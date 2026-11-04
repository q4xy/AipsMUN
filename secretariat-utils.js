(function (global) {
  "use strict";

  function schoolName(responses) {
    const entry = Object.entries(responses || {}).find(([label]) =>
      /^(?:q(?:uestion)?\s*7[.\s:)-]*)?school\s+name\s*[?:]?\s*$/i.test(label.trim())
    );
    if (!entry || entry[1] === null || entry[1] === undefined) return "";
    return String(entry[1]).trim();
  }

  function formatTimestamp(value) {
    if (!value) return "Not provided";
    const raw = String(value);
    if (!/(?:z|[+-]\d{2}:\d{2})$/i.test(raw)) return raw;
    const date = new Date(raw);
    if (Number.isNaN(date.getTime())) return raw;
    return new Intl.DateTimeFormat("en-GB", {
      timeZone: "Asia/Kolkata",
      day: "numeric",
      month: "short",
      year: "numeric",
      hour: "numeric",
      minute: "2-digit",
      hour12: true
    }).format(date).replace(/\b(am|pm)\b/i, match => match.toUpperCase()) + " IST";
  }

  global.SecretariatUtils = { schoolName, formatTimestamp };
})(window);
