const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const vm = require("node:vm");

const source = fs.readFileSync(path.join(__dirname, "..", "secretariat-utils.js"), "utf8");
const context = { window: {}, Intl, Date };
vm.runInNewContext(source, context);
const { schoolName, formatTimestamp } = context.window.SecretariatUtils;

test("school mapping uses the supplied question header and never infers a school", () => {
  assert.equal(schoolName({ "School Name": "Alwin International Public School" }), "Alwin International Public School");
  assert.equal(schoolName({ "Q7. School Name": "A full school name" }), "A full school name");
  assert.equal(schoolName({ "School Name": "   " }), "");
  assert.equal(schoolName({ "Email Address": "student@school.test", "School address": "Example" }), "");
  assert.equal(schoolName({}), "");
});

test("timestamps with a timezone display in IST without modifying ambiguous raw values", () => {
  assert.equal(formatTimestamp("2026-11-03T16:04:18.000Z"), "3 Nov 2026, 9:34 PM IST");
  assert.equal(formatTimestamp("2026-11-03T21:34:18+05:30"), "3 Nov 2026, 9:34 PM IST");
  assert.equal(formatTimestamp("2026-10-01 09:00"), "2026-10-01 09:00");
  assert.equal(formatTimestamp("not a timestamp"), "not a timestamp");
  assert.equal(formatTimestamp(""), "Not provided");
});
