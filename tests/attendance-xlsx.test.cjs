/* eslint-disable @typescript-eslint/no-require-imports -- Node's CommonJS test runner loads the TypeScript compiler. */
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const ts = require("typescript");

// Use the project's TypeScript compiler without adding a test runtime.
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
    }, compiledModule, compiledModule.exports,
  );
  return compiledModule.exports;
}

const { extraWeekOffs, buildAttendanceWorkbook } = load("src/lib/attendance-xlsx.ts", { exceljs: require("exceljs") });

// December 2026 as the HR team's sheet has it: Sundays worked on the 6th, 20th
// and 27th, not worked on the 13th; absences on the 1st, 8th, 19th, 25th, 26th, 28th.
const december = () => {
  const worked = new Set([2, 3, 4, 5, 6, 7, 9, 10, 11, 12, 14, 15, 16, 17, 18, 20, 21, 22, 23, 24, 27, 29, 30]);
  return Array.from({ length: 30 }, (_, i) => {
    const day = i + 1;
    const date = `2026-12-${String(day).padStart(2, "0")}`;
    const sunday = new Date(`${date}T00:00:00Z`).getUTCDay() === 0;
    return { date, kind: worked.has(day) ? "FULL" : sunday ? "WEEK_OFF" : "ABSENT" };
  });
};

test("one week off per Mon–Sun week: Sunday when it is off, else the first absence", () => {
  const offs = extraWeekOffs(december());
  // 1 Dec (Sunday the 6th was worked), 19 Dec (20th worked), 25 Dec (27th worked), 28 Dec (week still open).
  assert.deepEqual([...offs].sort(), ["2026-12-01", "2026-12-19", "2026-12-25", "2026-12-28"]);
  // 8 Dec stays absent: its week has Sunday the 13th off. 26 Dec stays absent: the 25th took the week off.
  assert.ok(!offs.has("2026-12-08"));
  assert.ok(!offs.has("2026-12-26"));
});

test("a week with no absence and a worked Sunday gets no week off", () => {
  const days = ["2026-12-14", "2026-12-15", "2026-12-16", "2026-12-17", "2026-12-18", "2026-12-19", "2026-12-20"].map((date) => ({ date, kind: "FULL" }));
  assert.equal(extraWeekOffs(days).size, 0);
});

const day = (over) => ({
  date: "01 Dec 2026", day: "Tue", inTime: "", outTime: "", totalTime: "", status: "Week off", kind: "WEEK_OFF",
  minutes: null, inMinutes: null, outMinutes: null, hrCheckout: false, ...over,
});

const person = (name, code, days) => ({ name, employeeCode: code, period: "December 2026", days });

test("one sheet per employee, in the dashboard layout, with live formulas and their values", async () => {
  const wb = await buildAttendanceWorkbook([
    person("Sahil Sharma", "EMP-0041", [
      day({}),
      day({ date: "02 Dec 2026", day: "Wed", inTime: "10:10 am", outTime: "06:10 pm", totalTime: "7h 59m", status: "Full day", kind: "FULL", minutes: 479, inMinutes: 610, outMinutes: 1090 }),
      day({ date: "03 Dec 2026", day: "Thu", inTime: "10:21 am", outTime: "06:21 pm", totalTime: "8h 00m", status: "Full day (late)", kind: "FULL", minutes: 480, inMinutes: 621, outMinutes: 1101, hrCheckout: true }),
      day({ date: "04 Dec 2026", day: "Fri", status: "Absent", kind: "ABSENT" }),
    ]),
    // A second person with the same name gets a distinct sheet; the slash is not allowed in a sheet name.
    person("Sahil Sharma", "EMP-0042", [day({})]),
    person("A/B: very long name that Excel would refuse as a tab", "EMP-0043", [day({})]),
  ]);
  assert.deepEqual(wb.worksheets.map((w) => w.name), ["Sahil Sharma", "Sahil Sharma (2)", "A B very long name that Excel w"]);

  const ws = wb.worksheets[0];
  assert.equal(ws.getCell("A1").value, "EMPLOYEE ATTENDANCE DASHBOARD");
  assert.equal(ws.getCell("A3").value, "Sahil Sharma");
  assert.equal(ws.getCell("C3").value, "EMP-0041");
  assert.equal(ws.getCell("E3").value, "December 2026");
  assert.equal(ws.getCell("A12").value, "Date");
  assert.equal(ws.getCell("F16").value, "Absent");

  // Formulas cover exactly the four day rows, and carry the figures computed here.
  assert.equal(ws.getCell("A6").value.formula, 'COUNTIF(F13:F16,"Full day*")+COUNTIF(F13:F16,"Half day*")');
  assert.equal(ws.getCell("A6").value.result, 2);
  assert.equal(ws.getCell("B6").value.result, 1);
  assert.ok(Math.abs(ws.getCell("C6").value.result - 959 / 1440) < 1e-9, "total hours as an Excel time");
  assert.equal(ws.getCell("C6").value.shareType, "array");
  assert.equal(ws.getCell("E6").value.result, 2 / 3); // 2 working days of (4 days - 1 week off)
  assert.equal(ws.getCell("F6").value.result, 1);
  assert.equal(ws.getCell("C9").value.result, 1);
  assert.equal(ws.getCell("E9").value.result, "10:16 am"); // mean of 10:10 and 10:21 (615.5 min), to the nearest minute as Excel shows it
  assert.equal(ws.getCell("F9").value.result, "06:16 pm");

  // Status colours and the HR check-out tint.
  assert.equal(ws.getCell("F14").fill.fgColor.argb, "FFE2EFDA");
  assert.equal(ws.getCell("F16").font.color.argb, "FFC00000");
  assert.equal(ws.getCell("D15").fill.fgColor.argb, "FFFFF2CC");
  assert.equal(ws.getCell("D14").fill.fgColor.argb, "FFF2F2F2");
  assert.deepEqual(ws.getCell("A1").isMerged, true);
});

test("an employee with no days still gets a readable sheet", async () => {
  const wb = await buildAttendanceWorkbook([person("New Joiner", "EMP-0099", [])]);
  const ws = wb.worksheets[0];
  // ExcelJS keeps no cached value for a zero result; Excel computes it on open.
  assert.equal(ws.getCell("A6").value.result ?? 0, 0);
  assert.equal(ws.getCell("E9").value.result, "-");
  assert.equal(ws.getCell("A6").value.formula, 'COUNTIF(F13:F13,"Full day*")+COUNTIF(F13:F13,"Half day*")');
});
