/**
 * The "Employee Attendance Dashboard" workbook: one sheet per employee, laid
 * out like the HR team's own sheet (title, name / ID / month, two rows of
 * tiles, then the day-by-day table).
 *
 * The tiles are live formulas over the table, so HR can correct a day in Excel
 * and watch the totals follow; each also carries its computed value, so a
 * viewer that does not calculate (a phone preview, Google Drive) shows the
 * same numbers.
 *
 * Status colours are set on the cells themselves rather than as conditional
 * formats, so they survive every viewer. ExcelJS is loaded on demand: it is
 * only needed when someone exports.
 */

import type ExcelJS from "exceljs";

export type DashboardKind = "FULL" | "HALF" | "ABSENT" | "WEEK_OFF" | "HOLIDAY" | "OTHER";

export interface DashboardDay {
  /** "01 Dec 2026" */
  date: string;
  /** "Tue" */
  day: string;
  /** "10:10 am", or "" */
  inTime: string;
  outTime: string;
  /** "7h 59m", or "" */
  totalTime: string;
  /** "Full day", "Full day (late)", "Half day", "Absent", "Week off", "Holiday · Diwali", … */
  status: string;
  kind: DashboardKind;
  /** Worked minutes, when the day has them. */
  minutes: number | null;
  /** Check-in / check-out as minutes since midnight (IST), for the averages. */
  inMinutes: number | null;
  outMinutes: number | null;
  /** HR filled in or changed the check-out: the row's out time and total are shaded yellow. */
  hrCheckout: boolean;
}

export interface DashboardPerson {
  name: string;
  employeeCode: string;
  /** Shown under MONTH: "December 2026", or "01 Dec 2026 – 15 Dec 2026" for a part range. */
  period: string;
  days: DashboardDay[];
}

const NAVY = "FF1F3864";
const WHITE = "FFFFFFFF";
const GREY_TEXT = "FF7F7F7F";
const DATA_FONT = "Segoe UI";

const fill = (argb: string): ExcelJS.Fill => ({ type: "pattern", pattern: "solid", fgColor: { argb } });
const center: Partial<ExcelJS.Alignment> = { horizontal: "center", vertical: "middle" };
const side = (style: ExcelJS.BorderStyle, argb: string): Partial<ExcelJS.Border> => ({ style, color: { argb } });
/** Thick white edges separate the tiles; a cell draws only its own left edge, the next tile's does the rest. */
const WHITE_EDGE = side("thick", WHITE);
const HAIRLINE = side("thin", "FFD9D9D9");

/** Tile row 5/6: label colour, fill. */
const TOP_TILES: [string, string, string][] = [
  ["Total Working Days", "FF2F75B5", "FFDDEBF7"],
  ["Total Holidays", GREY_TEXT, "FFEDEDED"],
  ["Total Working Hours", "FF548235", "FFE2EFDA"],
  ["Average Working Hours", "FF548235", "FFE2EFDA"],
  ["Attendance %", "FF7030A0", "FFEADCF4"],
  ["Late Days", "FFC65911", "FFFCE4D6"],
];
/** Tile row 8/9: label, colour, fill (the value keeps the fill). */
const BOTTOM_TILES: [string, string, string][] = [
  ["Full Days", "FF375623", "FFE2EFDA"],
  ["Half Days", "FFC65911", "FFFDEBD9"],
  ["Absent Days", "FFC00000", "FFFCE4E4"],
  ["Week Offs", "FF595959", "FFE7E6E6"],
  ["Avg In Time", NAVY, "FFDDEBF7"],
  ["Avg Out Time", NAVY, "FFDDEBF7"],
];

/** Status cell: text colour and tint, as the sheet's conditional formats paint them. */
const STATUS_STYLE: Record<DashboardKind, [string, string] | null> = {
  FULL: ["FF375623", "FFE2EFDA"],
  HALF: ["FFC65911", "FFFDEBD9"],
  ABSENT: ["FFC00000", "FFFCE4E4"],
  WEEK_OFF: ["FF595959", "FFE7E6E6"],
  HOLIDAY: ["FF595959", "FFE7E6E6"],
  OTHER: null,
};

const HOURS_FMT = '[h]"h" mm"m"';

/** Monday of the Mon–Sun week an ISO date falls in. */
function weekKey(isoDate: string): string {
  const t = new Date(`${isoDate}T00:00:00Z`);
  t.setUTCDate(t.getUTCDate() - ((t.getUTCDay() + 6) % 7));
  return t.toISOString().slice(0, 10);
}

/**
 * The dashboard's week-off rule: one week off per Mon–Sun week. A week that
 * already has one (Sunday not worked) keeps it; otherwise the week's first
 * absence counts as the week off. Returns the dates of those absences.
 */
export function extraWeekOffs(days: ReadonlyArray<{ date: string; kind: string }>): Set<string> {
  const weeks = new Map<string, { date: string; kind: string }[]>();
  for (const d of days) {
    const key = weekKey(d.date);
    weeks.set(key, [...(weeks.get(key) ?? []), d]);
  }
  const out = new Set<string>();
  for (const week of weeks.values()) {
    if (week.some((d) => d.kind === "WEEK_OFF")) continue;
    const first = week.find((d) => d.kind === "ABSENT");
    if (first) out.add(first.date);
  }
  return out;
}

/** Minutes since midnight → "hh:mm am", as Excel's TEXT(…,"hh:mm AM/PM") lower-cased. */
function clock12(minutes: number): string {
  const m = ((Math.round(minutes) % 1440) + 1440) % 1440;
  const h24 = Math.floor(m / 60);
  const h12 = h24 % 12 === 0 ? 12 : h24 % 12;
  return `${String(h12).padStart(2, "0")}:${String(m % 60).padStart(2, "0")} ${h24 < 12 ? "am" : "pm"}`;
}

const avg = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null);

/** Excel sheet names: 31 chars, none of []:*?/\ , unique within the workbook. */
function sheetName(name: string, taken: Set<string>): string {
  const base = (name.replace(/[[\]:*?/\\]/g, " ").replace(/\s+/g, " ").trim() || "Employee").slice(0, 31);
  let candidate = base;
  for (let n = 2; taken.has(candidate.toLowerCase()); n += 1) {
    const suffix = ` (${n})`;
    candidate = base.slice(0, 31 - suffix.length) + suffix;
  }
  taken.add(candidate.toLowerCase());
  return candidate;
}

function addSheet(wb: ExcelJS.Workbook, person: DashboardPerson, taken: Set<string>) {
  const ws = wb.addWorksheet(sheetName(person.name, taken), {
    views: [{ state: "frozen", ySplit: 12, showGridLines: false }],
  });
  ws.columns = Array.from({ length: 6 }, () => ({ width: 17.5 }));

  const FIRST = 13;
  const LAST = FIRST + Math.max(person.days.length, 1) - 1;
  const F = `F${FIRST}:F${LAST}`;
  const E = `E${FIRST}:E${LAST}`;
  const C = `C${FIRST}:C${LAST}`;
  const D = `D${FIRST}:D${LAST}`;
  const A = `A${FIRST}:A${LAST}`;

  // Figures, so every cell carries a value as well as its formula.
  const days = person.days;
  const count = (k: DashboardKind) => days.filter((d) => d.kind === k).length;
  const full = count("FULL");
  const half = count("HALF");
  const absent = count("ABSENT");
  const weekOff = count("WEEK_OFF");
  const holiday = count("HOLIDAY");
  const late = days.filter((d) => /late/i.test(d.status)).length;
  const timed = days.filter((d) => d.minutes != null);
  const totalMinutes = timed.reduce((a, d) => a + (d.minutes ?? 0), 0);
  const workingDays = full + half;
  const offDays = weekOff + holiday;
  const attendance = days.length - offDays > 0 ? workingDays / (days.length - offDays) : 0;
  const avgIn = avg(days.map((d) => d.inMinutes).filter((m): m is number => m != null));
  const avgOut = avg(days.map((d) => d.outMinutes).filter((m): m is number => m != null));

  // Row 1: title. Rows 2-3: name / id / month.
  ws.mergeCells("A1:F1");
  ws.getCell("A1").value = "EMPLOYEE ATTENDANCE DASHBOARD";
  ws.getCell("A1").font = { name: "Calibri", size: 18, bold: true, color: { argb: WHITE } };
  ws.getCell("A1").fill = fill(NAVY);
  ws.getCell("A1").alignment = center;

  const header: [string, string, string][] = [
    ["A2:B2", "EMPLOYEE NAME", person.name],
    ["C2:D2", "EMPLOYEE ID", person.employeeCode],
    ["E2:F2", "MONTH", person.period],
  ];
  for (const [range, label, value] of header) {
    const valueRange = range.replace(/2/g, "3");
    ws.mergeCells(range);
    ws.mergeCells(valueRange);
    const l = ws.getCell(range.split(":")[0]);
    l.value = label;
    l.font = { name: "Calibri", size: 8, bold: true, color: { argb: GREY_TEXT } };
    l.alignment = center;
    const v = ws.getCell(valueRange.split(":")[0]);
    v.value = value;
    v.font = { name: "Calibri", size: 13, bold: true, color: { argb: NAVY } };
    v.alignment = center;
  }
  // A blue rule under the header, across every column of the merged cells.
  for (let col = 1; col <= 6; col += 1) ws.getCell(3, col).border = { bottom: side("medium", "FF2F75B5") };

  // Rows 5-6 and 8-9: the tiles.
  const tile = (
    row: number,
    col: number,
    label: string,
    colour: string,
    labelFill: string,
    valueFill: string,
    valueSize: number,
    labelSize: number,
    edges: { label: Partial<ExcelJS.Borders>; value: Partial<ExcelJS.Borders> },
  ) => {
    const l = ws.getCell(row, col);
    l.value = label;
    l.font = { name: DATA_FONT, size: labelSize, bold: true, color: { argb: colour } };
    l.fill = fill(labelFill);
    l.alignment = { ...center, wrapText: true };
    l.border = edges.label;
    const v = ws.getCell(row + 1, col);
    v.font = { name: DATA_FONT, size: valueSize, bold: true, color: { argb: colour } };
    v.fill = fill(valueFill);
    v.alignment = center;
    v.border = edges.value;
  };
  // Top row: a thick bar in the tile's colour above each label; a hairline under each figure.
  TOP_TILES.forEach(([label, colour, bg], i) =>
    tile(5, i + 1, label, colour, bg, WHITE, 18, 9, {
      label: { top: side("thick", colour), left: WHITE_EDGE },
      value: { left: WHITE_EDGE, bottom: HAIRLINE },
    }),
  );
  BOTTOM_TILES.forEach(([label, colour, bg], i) =>
    tile(8, i + 1, label, colour, bg, bg, 14, 8, {
      label: { top: WHITE_EDGE, left: WHITE_EDGE },
      value: { left: WHITE_EDGE, bottom: WHITE_EDGE },
    }),
  );

  const array = (formula: string, result: number | string, ref: string): ExcelJS.CellFormulaValue =>
    ({ formula, result, shareType: "array", ref }) as ExcelJS.CellFormulaValue;

  ws.getCell("A6").value = { formula: `COUNTIF(${F},"Full day*")+COUNTIF(${F},"Half day*")`, result: workingDays };
  ws.getCell("B6").value = { formula: `COUNTIF(${F},"Week off*")+COUNTIF(${F},"Holiday*")`, result: offDays };
  ws.getCell("C6").value = array(
    `SUMPRODUCT(IFERROR(LEFT(${E},FIND("h",${E})-1)+MID(${E},FIND("h",${E})+2,2)/60,0))/24`,
    totalMinutes / 1440,
    "C6",
  );
  ws.getCell("C6").numFmt = HOURS_FMT;
  ws.getCell("D6").value = array(
    `IFERROR(C6/SUMPRODUCT(--ISNUMBER(FIND("h",${E}))),0)`,
    timed.length ? totalMinutes / timed.length / 1440 : 0,
    "D6",
  );
  ws.getCell("D6").numFmt = HOURS_FMT;
  ws.getCell("E6").value = { formula: `IFERROR(A6/(COUNTA(${A})-B6),0)`, result: attendance };
  ws.getCell("E6").numFmt = "0.0%";
  ws.getCell("F6").value = { formula: `COUNTIF(${F},"*late*")`, result: late };

  ws.getCell("A9").value = { formula: `COUNTIF(${F},"Full day*")`, result: full };
  ws.getCell("B9").value = { formula: `COUNTIF(${F},"Half day*")`, result: half };
  ws.getCell("C9").value = { formula: `COUNTIF(${F},"Absent*")`, result: absent };
  ws.getCell("D9").value = { formula: `COUNTIF(${F},"Week off*")`, result: weekOff };
  ws.getCell("E9").value = array(
    `IFERROR(LOWER(TEXT(SUMPRODUCT(IFERROR(TIMEVALUE(${C}),0))/COUNTIF(${C},"?*"),"hh:mm AM/PM")),"-")`,
    avgIn == null ? "-" : clock12(avgIn),
    "E9",
  );
  ws.getCell("F9").value = array(
    `IFERROR(LOWER(TEXT(SUMPRODUCT(IFERROR(TIMEVALUE(${D}),0))/COUNTIF(${D},"?*"),"hh:mm AM/PM")),"-")`,
    avgOut == null ? "-" : clock12(avgOut),
    "F9",
  );

  // Row 10: how the figures are counted.
  ws.mergeCells("A10:F10");
  ws.getCell("A10").value =
    "Working days = Full + Half  •  1 week off per week (Mon–Sun): Sunday when it is not worked, " +
    "otherwise the first absence of that week  •  Attendance % = Working days ÷ (Days − Week offs − Holidays)  •  " +
    "Yellow = check-out filled in or changed by HR";
  ws.getCell("A10").font = { name: "Calibri", size: 8, italic: true, color: { argb: "FF808080" } };
  ws.getCell("A10").alignment = { horizontal: "left", vertical: "middle", wrapText: true };
  ws.getCell("A10").border = { top: WHITE_EDGE };

  // Row 12: table header.
  ["Date", "Day", "In Time", "Out Time", "Total Time", "Status"].forEach((h, i) => {
    const c = ws.getCell(12, i + 1);
    c.value = h;
    c.font = { name: DATA_FONT, size: 10, bold: true, color: { argb: WHITE } };
    c.fill = fill(NAVY);
    c.alignment = center;
    c.border = { bottom: side("thin", NAVY) };
  });

  // Rows 13+: the days.
  const rule: Partial<ExcelJS.Borders> = { bottom: HAIRLINE };
  days.forEach((d, i) => {
    const r = FIRST + i;
    const zebra = i % 2 === 1 ? "FFF2F2F2" : WHITE;
    const values = [d.date, d.day, d.inTime, d.outTime, d.totalTime, d.status];
    values.forEach((v, col) => {
      const c = ws.getCell(r, col + 1);
      c.value = v;
      c.font = { name: DATA_FONT, size: 10 };
      c.alignment = col === 0 ? { horizontal: "left", vertical: "middle", indent: 1 } : center;
      c.border = rule;
      c.fill = fill(zebra);
      if (col === 3) c.numFmt = "@";
    });
    if (d.hrCheckout) {
      ws.getCell(r, 4).fill = fill("FFFFF2CC");
      ws.getCell(r, 5).fill = fill("FFFFF2CC");
    }
    const status = STATUS_STYLE[d.kind];
    if (status) {
      ws.getCell(r, 6).font = { name: DATA_FONT, size: 10, bold: true, color: { argb: status[0] } };
      ws.getCell(r, 6).fill = fill(status[1]);
    }
  });

  const heights: Record<number, number> = { 1: 42, 2: 18, 3: 26, 4: 10, 5: 30, 6: 40, 7: 7, 8: 21.6, 9: 28, 10: 24, 11: 8, 12: 26 };
  for (const [row, h] of Object.entries(heights)) ws.getRow(Number(row)).height = h;
  for (let r = FIRST; r <= LAST; r += 1) ws.getRow(r).height = 20;
}

/** The workbook, one sheet per person. */
export async function buildAttendanceWorkbook(people: DashboardPerson[]): Promise<ExcelJS.Workbook> {
  // The CommonJS build: bundlers expose the named exports, Node's ESM loader only `default`.
  const mod = await import("exceljs");
  const { Workbook } = ((mod as { default?: typeof ExcelJS }).default ?? mod) as typeof ExcelJS;
  const wb = new Workbook();
  wb.creator = "RestoCare";
  wb.calcProperties.fullCalcOnLoad = true;
  const taken = new Set<string>();
  for (const p of people) addSheet(wb, p, taken);
  return wb;
}

/** Builds the workbook and hands it to the browser as a download. */
export async function downloadAttendanceDashboard(people: DashboardPerson[], fileName: string): Promise<void> {
  const wb = await buildAttendanceWorkbook(people);
  const buffer = await wb.xlsx.writeBuffer();
  const blob = new Blob([buffer], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = fileName;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}
