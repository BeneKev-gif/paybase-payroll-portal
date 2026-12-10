import { parseNumber } from "./money";
import type { ColumnMapping, InputField, Issue, PayLine } from "./types";

export type Cell = string | number | boolean | Date | null | undefined;
export type Sheet = Cell[][];

export const normHeader = (s: unknown) => String(s ?? "").toLowerCase().replace(/[^a-z0-9]/g, "");

/** Finds the header row: the row (within the first 30) matching the most mapped header names. */
export function findHeaderRow(sheet: Sheet, mapping: ColumnMapping): number {
  const wanted = new Set(Object.values(mapping.columns).filter(Boolean).map(normHeader));
  let best = -1, bestScore = 0;
  sheet.slice(0, 30).forEach((row, i) => {
    const score = row.filter((c) => wanted.has(normHeader(c))).length;
    if (score > bestScore) { best = i; bestScore = score; }
  });
  return best;
}

/** Lists header candidates from a sheet so the mapping screen can offer them. */
export function guessHeaderRow(sheet: Sheet): number {
  let best = 0, bestScore = -1;
  sheet.slice(0, 30).forEach((row, i) => {
    const textCells = row.filter((c) => typeof c === "string" && c.trim().length > 1).length;
    if (textCells > bestScore) { best = i; bestScore = textCells; }
  });
  return best;
}

/** Suggests a mapping from header names using simple synonyms. Staff confirm it before it is saved. */
export function suggestColumns(headers: string[]): Partial<Record<InputField, string>> {
  const syn: Record<InputField, string[]> = {
    employeeRef: ["employeeno", "employeenumber", "empno", "employeeref", "employeereference", "payrollno", "staffno", "staffid", "employeeid", "ref"],
    forename: ["employeename", "forename", "firstname", "first", "givenname"],
    surname: ["surname", "lastname", "familyname"],
    site: ["site", "location", "venue", "branch", "store"],
    comment: ["comments", "comment", "notes", "note"],
    basicHours: ["basichours", "hours", "hrs", "hoursworked", "normalhours"],
    basicRate: ["basichourlyrate", "hourlyrate", "rate", "basicrate", "payrate"],
    overtimeHours: ["overtimehours", "othours", "overtime"],
    overtimeRate: ["overtimerate", "otrate"],
    holidayHours: ["holidayhours", "holhours", "holhrs", "annualleavehours"],
    holidayRate: ["holidayhourlyrate", "holidayrate", "holrate"],
    tronc: ["grosstronc", "tronc", "troncamount", "servicecharge"],
    tips: ["cctips", "cardtips", "tips"],
    bonus: ["bonus", "commission"],
    ssp: ["ssp", "statutorysickpay", "sickpay"],
    deductions: ["deductions", "uniform", "accommodationoffset"],
    total: ["total", "grosspay", "totalpay"],
  };
  const out: Partial<Record<InputField, string>> = {};
  const used = new Set<string>();
  for (const [field, names] of Object.entries(syn) as [InputField, string[]][]) {
    const hit = headers.find((h) => !used.has(h) && names.includes(normHeader(h)));
    if (hit) { out[field] = hit; used.add(hit); }
  }
  return out;
}

export interface MapResult { lines: PayLine[]; issues: Issue[]; headerRow: number }

/** Applies a saved mapping to a sheet, producing normalised pay lines plus any structural issues. */
export function applyMapping(sheet: Sheet, mapping: ColumnMapping): MapResult {
  const issues: Issue[] = [];
  const headerRow = findHeaderRow(sheet, mapping);
  if (headerRow < 0) {
    return { lines: [], headerRow, issues: [{
      code: "HEADER_NOT_FOUND", severity: "blocker", clearableBy: "bureau",
      title: "Could not find the column headings",
      detail: "None of the saved column names were found. The client's report layout may have changed; update the mapping.",
    }] };
  }
  const header = sheet[headerRow].map(normHeader);
  const colIndex: Partial<Record<InputField, number>> = {};
  for (const [field, name] of Object.entries(mapping.columns) as [InputField, string][]) {
    if (!name) continue;
    const idx = header.indexOf(normHeader(name));
    if (idx < 0) {
      issues.push({ code: "MAPPED_COLUMN_MISSING", severity: field === "employeeRef" ? "blocker" : "warning", clearableBy: "bureau",
        title: `Column "${name}" is missing`, detail: `The mapping expects "${name}" for ${field}, but this file does not have it.` });
    } else colIndex[field] = idx;
  }
  const get = (row: Cell[], f: InputField) => (colIndex[f] === undefined ? undefined : row[colIndex[f]!]);
  const num = (row: Cell[], f: InputField, rowNumber: number) => {
    const v = parseNumber(get(row, f));
    if (Number.isNaN(v)) {
      issues.push({ code: "NOT_A_NUMBER", severity: "blocker", clearableBy: "client", rowNumbers: [rowNumber],
        title: `Row ${rowNumber}: "${String(get(row, f))}" is not a number`, detail: `Expected a number in the ${f} column.` });
      return 0;
    }
    return v;
  };

  const lines: PayLine[] = [];
  for (let r = headerRow + 1; r < sheet.length; r++) {
    const row = sheet[r] ?? [];
    const refRaw = get(row, "employeeRef");
    const ref = String(refRaw ?? "").trim();
    if (!ref || !/^[A-Za-z0-9-]+$/.test(ref) || /^total$/i.test(ref)) continue; // blank or totals row
    const rowNumber = r + 1;
    const siteText = String(get(row, "site") ?? get(row, "comment") ?? "");
    const rule = mapping.siteRules.find((s) => siteText.toUpperCase().includes(s.contains.toUpperCase()));
    const totalCell = get(row, "total");
    lines.push({
      rowNumber,
      employeeRef: ref,
      forename: String(get(row, "forename") ?? "").trim(),
      surname: String(get(row, "surname") ?? "").trim(),
      site: rule ? rule.site : mapping.defaultSite,
      comment: String(get(row, "comment") ?? "").trim(),
      basicHours: num(row, "basicHours", rowNumber),
      basicRate: num(row, "basicRate", rowNumber),
      overtimeHours: num(row, "overtimeHours", rowNumber),
      overtimeRate: num(row, "overtimeRate", rowNumber),
      holidayHours: num(row, "holidayHours", rowNumber),
      holidayRate: num(row, "holidayRate", rowNumber),
      tronc: num(row, "tronc", rowNumber),
      tips: num(row, "tips", rowNumber),
      bonus: num(row, "bonus", rowNumber),
      ssp: num(row, "ssp", rowNumber),
      deductions: num(row, "deductions", rowNumber),
      total: typeof totalCell === "number" ? totalCell : null,
    });
  }
  return { lines, issues, headerRow };
}
