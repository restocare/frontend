/* eslint-disable @typescript-eslint/no-require-imports -- Node's CommonJS test runner loads the TypeScript compiler. */
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const ts = require("typescript");

function load(relativePath, imports = {}) {
  const filename = path.join(__dirname, "..", relativePath);
  const output = ts.transpileModule(fs.readFileSync(filename, "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
  }).outputText;
  const compiledModule = { exports: {} };
  new Function("require", "module", "exports", output)(
    (name) => {
      if (!(name in imports)) throw new Error(`Unexpected import: ${name}`);
      return imports[name];
    },
    compiledModule,
    compiledModule.exports,
  );
  return compiledModule.exports;
}

const slot = load("src/lib/booking-v2/slot-availability.ts");
const win = (key, available) => ({ band: { key, label: "" }, available });

test("minutes become a 24-hour clock, wrapping past midnight", () => {
  assert.equal(slot.minutesToClock(660), "11:00");
  assert.equal(slot.minutesToClock(1080), "18:00");
  assert.equal(slot.minutesToClock(1440 + 150), "02:30");
  assert.equal(slot.minutesToClock(5), "00:05");
});

test("3 or more free: the real number ('only 4 left')", () => {
  assert.deepEqual(slot.slotAvailabilityLine(win("some", 4), "chef"), {
    tone: "low",
    text: "Only 4 chefs left for this slot in your location.",
  });
  const many = slot.slotAvailabilityLine(win("many", 11), "waiter");
  assert.equal(many.tone, "good");
  assert.equal(many.text, "Only 11 waiters left for this slot in your location.");
});

test("under 3 free: 'few left', never the number", () => {
  for (const key of ["few", "some", "many"]) {
    const line = slot.slotAvailabilityLine(win(key, null), "chef");
    assert.equal(line.tone, "low");
    assert.equal(line.text, "Few chefs left for this slot in your location. Book soon.");
    assert.doesNotMatch(line.text, /\d/);
  }
});

test("nobody free: say so and point at another time", () => {
  assert.deepEqual(slot.slotAvailabilityLine(win("none", null), "electrician"), {
    tone: "none",
    text: "No electrician is free for this slot in your location. Try another time or date.",
  });
});
