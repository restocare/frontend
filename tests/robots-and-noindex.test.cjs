/* eslint-disable @typescript-eslint/no-require-imports -- Node's CommonJS test runner. */
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const read = (rel) => fs.readFileSync(path.join(__dirname, "..", rel), "utf8");

test("robots.ts disallows old and new private sections", () => {
  const src = read("app/robots.ts");
  const block = src.match(/disallow:\s*\[([\s\S]*?)\]/);
  assert.ok(block, "disallow array not found");
  const entries = [...block[1].matchAll(/"([^"]+)"/g)].map((m) => m[1]);
  for (const expected of [
    "/account/login",
    "/delete-account",
    "/payment/*",
    "/api/*",
    "/cart",
    "/checkout",
    "/account/",
  ]) {
    assert.ok(entries.includes(expected), `missing disallow ${expected}`);
  }
});

