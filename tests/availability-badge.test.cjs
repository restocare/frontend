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

const badge = load("src/lib/availability-badge.ts");

// 2027-01-02 12:00 IST
const NOW = new Date("2027-01-02T06:30:00.000Z");

function row(instantKey, overrides = {}) {
  return {
    categoryId: 5,
    name: "Chef",
    hourly: true,
    instant: { slot: null, band: { key: instantKey, label: "" } },
    schedule: { date: "2027-01-03", start: "10:00", end: "17:00", band: { key: "many", label: "" } },
    nextFreeSlot: null,
    source: "AUTO",
    ...overrides,
  };
}

test("IST day key and 12-hour clock", () => {
  assert.equal(badge.istDateKey(NOW), "2027-01-02");
  // 22:00 UTC is already the next IST day.
  assert.equal(badge.istDateKey(new Date("2027-01-02T22:00:00.000Z")), "2027-01-03");
  assert.equal(badge.clock12("00:30"), "12:30 am");
  assert.equal(badge.clock12("12:05"), "12:05 pm");
  assert.equal(badge.clock12("17:45"), "5:45 pm");
  assert.equal(badge.clock12("garbage"), "garbage");
});

test("slot day reads today / tomorrow / a short date", () => {
  assert.equal(badge.slotDayLabel("2027-01-02", NOW), "today");
  assert.equal(badge.slotDayLabel("2027-01-03", NOW), "tomorrow");
  assert.match(badge.slotDayLabel("2027-01-05", NOW), /Tue/);
  assert.match(badge.slotDayLabel("2027-01-05", NOW), /5 Jan/);
});

test("bands map to the owner's wording, never a count", () => {
  assert.deepEqual(badge.availabilityBadge(row("many"), NOW), {
    tone: "good",
    text: "5+ available now",
    detail: null,
  });
  assert.equal(badge.availabilityBadge(row("some"), NOW).text, "Available now");
  const few = badge.availabilityBadge(
    row("few", { instant: { slot: { date: "2027-01-02", time: "15:30" }, band: { key: "few", label: "" } } }),
    NOW,
  );
  assert.equal(few.tone, "low");
  assert.equal(few.text, "Only a few left");
  assert.equal(few.detail, "Earliest start today 3:30 pm");
  for (const s of [few.text, few.detail]) assert.doesNotMatch(s, /\b[0-46-9]\d*\s+available/);
});

test("nobody free now: the next free slot leads, else scheduling, else fully booked", () => {
  const next = badge.availabilityBadge(
    row("none", { nextFreeSlot: { date: "2027-01-03", time: "10:00" } }),
    NOW,
  );
  assert.deepEqual(next, {
    tone: "none",
    text: "Next free tomorrow 10:00 am",
    detail: "Fully booked right now",
  });

  const later = badge.availabilityBadge(row("none"), NOW);
  assert.equal(later.text, "Book for a later date");

  // The instant slot is only the earliest possible start, not a free one:
  // with nobody free it must not be sold as "next free".
  const busy = badge.availabilityBadge(
    row("none", {
      instant: { slot: { date: "2027-01-02", time: "14:00" }, band: { key: "none", label: "" } },
      schedule: { date: "2027-01-03", start: "10:00", end: "17:00", band: { key: "none", label: "" } },
    }),
    NOW,
  );
  assert.deepEqual(busy, { tone: "none", text: "Fully booked right now", detail: null });

  const dead = badge.availabilityBadge(
    row("none", { schedule: { date: "2027-01-03", start: "10:00", end: "17:00", band: { key: "none", label: "" } } }),
    NOW,
  );
  assert.deepEqual(dead, { tone: "none", text: "Fully booked right now", detail: null });
});
