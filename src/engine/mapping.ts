import { parseNumber } from "./money";
import { splitName } from "./names";
import { INPUT_FIELDS, type ColumnMapping, type InputField, type Issue, type PayLine } from "./types";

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
    employeeRef: ["employeeno", "employeenumber", "empno", "employeeref", "employeereference", "payrollno", "worksnumber", "worksno", "staffno", "staffid", "employeeid", "candidateid", "workerid", "ref", "id"],
    forename: ["employeename", "forename", "firstname", "first", "givenname"],
    surname: ["surname", "lastname", "familyname"],
    fullName: ["name", "fullname", "candidate", "candidatename", "workername", "staffname", "employee"],
    site: ["site", "location", "venue", "branch", "store"],
    comment: ["comments", "comment", "notes", "note"],
    basicHours: ["basichours", "hours", "hrs", "hoursworked", "normalhours", "totalhours"],
    basicRate: ["basichourlyrate", "hourlyrate", "rate", "basicrate", "payrate"],
    overtimeHours: ["overtimehours", "othours", "overtime"],
    overtimeRate: ["overtimerate", "otrate"],
    holidayHours: ["holidayhours", "holhours", "holhrs", "annualleavehours"],
    holidayRate: ["holidayhourlyrate", "holidayrate", "holrate"],
    holidayPay: ["holidaypay", "holidaypayamount", "holidayamount", "holpay", "accruedholidaypay", "holidaypayaccrued"],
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
  // "Employee Name" with no surname column holds the whole name.
  if (out.forename && !out.surname && !out.fullName) { out.fullName = out.forename; delete out.forename; }
  if (out.fullName && out.forename && out.surname) delete out.fullName;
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
      title: "This file isn't in the usual layout",
      detail: "None of the usual column headings are in this file. Open the file and match its columns.",
    }] };
  }
  const header = sheet[headerRow].map(normHeader);
  const colIndex: Partial<Record<InputField, number>> = {};
  const missing: [InputField, string][] = [];
  for (const [field, name] of Object.entries(mapping.columns) as [InputField, string][]) {
    if (!name) continue;
    // Two columns with the same heading (e.g. "TOTAL (£)" before and after holiday pay): the row total is the last one.
    const idx = field === "total" ? header.lastIndexOf(normHeader(name)) : header.indexOf(normHeader(name));
    if (idx < 0) missing.push([field, name]);
    else colIndex[field] = idx;
  }
  // One item for the whole layout change, in plain words, rather than one per column.
  if (missing.length) {
    const label = (f: InputField) => INPUT_FIELDS.find((x) => x.key === f)?.label ?? f;
    const noRef = missing.some(([f]) => f === "employeeRef");
    issues.push({ code: "MAPPED_COLUMN_MISSING", severity: noRef ? "blocker" : "warning", clearableBy: "bureau",
      title: noRef ? "This file isn't in the usual layout" : `${missing.length === 1 ? "A usual column isn't" : `${missing.length} usual columns aren't`} in this file`,
      detail: `Not found: ${missing.map(([f, n]) => `${label(f).replace(/ \(.*\)$/, "")} ("${n}")`).join(", ")}. If the layout has changed, open the file and match its columns.` });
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

  // First and last name from their own columns, or split from one full-name column (also when both point at one column).
  const oneColumn = colIndex.fullName !== undefined ? "fullName" : colIndex.forename !== undefined && colIndex.forename === colIndex.surname ? "forename" : null;
  const names = (row: Cell[]) => {
    if (oneColumn && (colIndex.forename === undefined || colIndex.forename === colIndex.surname || colIndex.surname === undefined)) {
      const n = splitName(String(get(row, oneColumn) ?? ""));
      return { forename: n.forename, surname: n.surname };
    }
    return { forename: String(get(row, "forename") ?? "").trim(), surname: String(get(row, "surname") ?? "").trim() };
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
      ...names(row),
      site: rule ? rule.site : mapping.defaultSite,
      comment: String(get(row, "comment") ?? "").trim(),
      basicHours: num(row, "basicHours", rowNumber),
      basicRate: num(row, "basicRate", rowNumber),
      overtimeHours: num(row, "overtimeHours", rowNumber),
      overtimeRate: num(row, "overtimeRate", rowNumber),
      holidayHours: num(row, "holidayHours", rowNumber),
      holidayRate: num(row, "holidayRate", rowNumber),
      holidayPay: num(row, "holidayPay", rowNumber),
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
