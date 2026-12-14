/**
 * Reads a client's monthly "adjustment sheet": one workbook with a tab each for salaries, additions (expenses,
 * mileage, overtime...), deductions, leavers and changes of details. Built from a monthly security client's
 * layout, but it goes by tab names and column headings, not fixed positions, so similar sheets work too.
 *
 * Payments and deductions become pay lines with no hours (PayLine.extra). Leavers and changes become items
 * for the bureau to action. New starters are left to the starter reader.
 */
import { canonicalRef, parseNumber, round2 } from "./money";
import { normHeader, type Cell, type Sheet } from "./mapping";
import { toIsoDate } from "./sageReports";
import type { AdjustmentItem, Issue, PayLine } from "./types";

export interface AdjustmentLeaver { employeeRef: string; name: string; leaveDate: string | null; p45: string }
export interface AdjustmentChange { employeeRef: string; name: string; text: string; kind: "pensionOptOut" | "pensionRate" | "bank" | "other"; date: string | null }
export interface AdjustmentStarter { employeeRef: string; name: string; startDate: string | null }

export interface AdjustmentResult {
  lines: PayLine[];
  leavers: AdjustmentLeaver[];
  changes: AdjustmentChange[];
  starters: AdjustmentStarter[];
  /** Tabs read, with what was taken from each, for the upload screen. */
  read: { sheet: string; kind: string; items: number }[];
  issues: Issue[];
}

const REF_HEADINGS = ["eeeref", "eeref", "employeeref", "employeereference", "employee", "employeeno", "employeenumber", "worksnumber", "worksno", "personnelref", "payrollno", "ref"];
const SKIP_COLUMNS = ["forename", "surname", "firstname", "lastname", "name", "employeename", "notes", "comments", "comment", "date", "total"];
/** Job-connected deductions and penalties reduce pay for minimum wage purposes; advances of wages and loans don't. */
const REDUCES_NMW = /uniform|vetting|dbs|sia|licen[cs]e|list\s*99|failure|breach|training|fine|penalt|equipment|tools/i;

type Kind = "salaries" | "payments" | "deductions" | "holiday" | "leavers" | "changes" | "starters" | null;
function kindOf(name: string): Kind {
  const n = name.toLowerCase();
  if (/starter/.test(n)) return "starters";
  if (/leaver/.test(n)) return "leavers";
  if (/change of detail|amendment|changes$/.test(n) && !/to make/.test(n)) return "changes";
  if (/salar/.test(n)) return "salaries";
  if (/deduction/.test(n)) return "deductions";
  if (/holiday/.test(n)) return "holiday";
  if (/addition|payment|expense|bonus/.test(n)) return "payments";
  return null;
}

const str = (c: Cell) => (c === null || c === undefined ? "" : c instanceof Date ? c.toISOString().slice(0, 10) : String(c).trim());
const isRef = (c: Cell) => { const r = canonicalRef(str(c)); return /^\d+$/.test(r) || /^[A-Za-z]{0,3}\d{2,}$/.test(r) ? r : ""; };

/** Every header row in the sheet: a row whose cells include an employee-reference heading. */
function headerRows(sheet: Sheet): { row: number; refCol: number }[] {
  const out: { row: number; refCol: number }[] = [];
  sheet.forEach((row, i) => {
    const idx = (row ?? []).findIndex((c) => typeof c === "string" && REF_HEADINGS.includes(normHeader(c)));
    if (idx >= 0) out.push({ row: i, refCol: idx });
  });
  return out;
}

const nameOf = (row: Cell[], header: Cell[]) => {
  const col = (names: string[]) => header.findIndex((h) => names.includes(normHeader(h)));
  const f = col(["forename", "firstname"]), s = col(["surname", "lastname"]);
  return [f >= 0 ? str(row[f]) : "", s >= 0 ? str(row[s]) : ""].filter(Boolean).join(" ").replace(/\s+/g, " ");
};

export function readAdjustmentWorkbook(sheets: { name: string; data: Sheet }[]): AdjustmentResult {
  const res: AdjustmentResult = { lines: [], leavers: [], changes: [], starters: [], read: [], issues: [] };
  const push = (sheetName: string, rowNumber: number, ref: string, name: string, item: Omit<AdjustmentItem, "sheet">) => {
    const [forename, ...rest] = name.split(" ");
    res.lines.push({
      rowNumber, employeeRef: ref, forename: forename ?? "", surname: rest.join(" "), site: "Adjustments", comment: item.notes ?? "",
      basicHours: 0, basicRate: 0, overtimeHours: 0, overtimeRate: 0, holidayHours: 0, holidayRate: 0, holidayPay: 0,
      tronc: 0, tips: 0, bonus: 0, ssp: 0, deductions: 0, total: null, extra: { ...item, amount: round2(item.amount), sheet: sheetName },
    });
  };

  for (const { name: sheetName, data } of sheets) {
    const kind = kindOf(sheetName);
    if (!kind) continue;
    const heads = headerRows(data);
    if (!heads.length) continue;
    let items = 0;
    heads.forEach((h, hi) => {
      const header = data[h.row];
      const end = hi + 1 < heads.length ? heads[hi + 1].row : data.length;
      // A second header further down the same tab (e.g. "These are all GROSS pay deductions") starts a new section.
      const above = data.slice(hi ? heads[hi - 1].row + 1 : 0, h.row).flat().map(str).join(" ");
      const beforeTax = /gross pay deduction|pre-?tax|before tax/i.test(above);
      // Section headings can be blank where the first section named the column: borrow the first header's label.
      const label = (col: number) => str(header[col]) || str(data[heads[0].row][col]);
      const col = (names: string[]) => header.findIndex((c) => names.includes(normHeader(c)));
      const notesCol = header.findIndex((c) => /^notes|comments?$/i.test(str(c)) || /notes for/i.test(str(c)));

      for (let r = h.row + 1; r < end; r++) {
        const row = data[r] ?? [];
        const ref = isRef(row[h.refCol]);
        if (!ref) continue;
        const name = nameOf(row, header);
        const notes = notesCol >= 0 ? str(row[notesCol]) : "";
        const rowNumber = r + 1;

        if (kind === "leavers") {
          const d = col(["workenddate", "leavedate", "leavingdate", "enddate", "lastday", "dateleft"]);
          const p = header.findIndex((c) => /p45/i.test(str(c)));
          res.leavers.push({ employeeRef: ref, name, leaveDate: d >= 0 ? toIsoDate(row[d]) : null, p45: p >= 0 ? str(row[p]) : "" });
          items++;
        } else if (kind === "changes") {
          const a = col(["amendment", "change", "details", "changeofdetails"]);
          const text = a >= 0 ? str(row[a]) : "";
          if (!text) continue;
          const dateCell = row.find((c, i) => i > a && c instanceof Date) ?? row.find((c, i) => i > a && /^\d{4}-\d{2}-\d{2}/.test(str(c)));
          const k: AdjustmentChange["kind"] = /opt(ed)?[\s-]*out/i.test(text) ? "pensionOptOut" : /pension|%|contribution/i.test(text) ? "pensionRate" : /bank|sort code|account/i.test(text) ? "bank" : "other";
          res.changes.push({ employeeRef: ref, name, text, kind: k, date: dateCell ? toIsoDate(dateCell) : null });
          items++;
        } else if (kind === "starters") {
          const d = col(["employmentstart", "startdate", "employmentstartdate", "datestarted"]);
          res.starters.push({ employeeRef: ref, name: name || [str(row[col(["forename"])]), str(row[col(["surname"])])].join(" ").trim(), startDate: d >= 0 ? toIsoDate(row[d]) : null });
          items++;
        } else if (kind === "salaries") {
          const s = col(["salary", "monthlysalary", "salarythismonth", "pm", "permonth"]);
          const amount = s >= 0 ? parseNumber(row[s]) : 0;
          if (amount > 0) { push(sheetName, rowNumber, ref, name, { label: "Salary", kind: "payment", amount, reducesNmw: false }); items++; }
        } else if (kind === "holiday") {
          const t = header.findIndex((c) => /total.*hol|hol.*pay|holiday pay/i.test(str(c)));
          const amount = t >= 0 ? parseNumber(row[t]) : 0;
          if (amount) { push(sheetName, rowNumber, ref, name, { label: "Holiday pay", kind: "payment", amount, reducesNmw: false, notes }); items++; }
        } else {
          // Additions and deductions: every money column that isn't a name, note or date.
          for (let c = 0; c < header.length; c++) {
            if (c === h.refCol || c === notesCol) continue;
            const lab = label(c);
            if (!lab || SKIP_COLUMNS.includes(normHeader(lab)) || /note/i.test(lab)) continue;
            const amount = parseNumber(row[c]);
            if (!amount || Number.isNaN(amount)) continue;
            let item = lab.replace(/\s+/g, " ").trim();
            // Mileage and fuel are claimed through the Expenses column, with the kind in the notes.
            if (kind === "payments" && /expense/i.test(item) && /mileage/i.test(notes)) item = "Mileage";
            push(sheetName, rowNumber, ref, name, kind === "deductions"
              ? { label: item, kind: "deduction", amount, reducesNmw: REDUCES_NMW.test(item), beforeTax, notes }
              : { label: item, kind: "payment", amount, reducesNmw: false, notes });
            items++;
          }
        }
      }
    });
    res.read.push({ sheet: sheetName, kind, items });
  }

  // The same deduction typed twice for one person is usually a copy-paste slip: ask the client.
  const seen = new Map<string, PayLine[]>();
  for (const l of res.lines) if (l.extra?.kind === "deduction") { const k = `${l.employeeRef}|${l.extra.label}|${l.extra.amount}|${l.extra.notes}`; seen.set(k, [...(seen.get(k) ?? []), l]); }
  for (const dup of seen.values()) if (dup.length > 1) {
    const l = dup[0];
    res.issues.push({ code: "DUPLICATE_ADJUSTMENT", severity: "warning", clearableBy: "client", employeeRef: l.employeeRef, rowNumbers: dup.map((d) => d.rowNumber),
      title: `${l.extra!.label} of £${l.extra!.amount.toFixed(2)} appears ${dup.length} times for ${l.employeeRef} (${`${l.forename} ${l.surname}`.trim()})`,
      detail: `Rows ${dup.map((d) => d.rowNumber).join(", ")} on the ${l.extra!.sheet} tab are the same. If there really were ${dup.length}, accept this; otherwise remove the copy and send the sheet again.` });
  }
  return res;
}

/** Items for the bureau from leavers, starters and changes of details: things to do in Sage or the pension portal. */
export function adjustmentActions(r: AdjustmentResult, ctx: { periodStart: string; periodEnd: string; startDates?: Map<string, string | null> }): Issue[] {
  const out: Issue[] = [];
  const fmt = (d: string | null) => (d ? new Date(`${d}T12:00:00Z`).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" }) : "no date given");
  const who = (x: { employeeRef: string; name: string }) => `${x.employeeRef}${x.name ? ` (${x.name})` : ""}`;
  for (const l of r.leavers) {
    out.push({ code: "LEAVER", severity: "info", clearableBy: "bureau", employeeRef: l.employeeRef,
      title: `Leaver: ${who(l)}, last day ${fmt(l.leaveDate)}`,
      detail: `Set the leaving date in Sage${/^y/i.test(l.p45) ? " and issue a P45" : ""}. Any deductions for them this month are checked against minimum wage.` });
    // A salaried leaver part-way through the month needs a part-month salary.
    const sal = r.lines.find((x) => x.employeeRef === l.employeeRef && x.extra?.label === "Salary");
    if (sal && l.leaveDate && l.leaveDate < ctx.periodEnd) out.push({ code: "SALARY_PART_PERIOD", severity: "warning", clearableBy: "client", employeeRef: l.employeeRef,
      title: `Full salary for a leaver: ${who(l)}`, detail: `Their last day is ${fmt(l.leaveDate)} but the sheet pays the full £${sal.extra!.amount.toFixed(2)}. Confirm the amount, or send the part-month figure.` });
  }
  for (const s of r.starters) {
    const held = ctx.startDates?.get(s.employeeRef);
    if (held && s.startDate && held !== s.startDate) out.push({ code: "STARTER_DATE_DIFFERS", severity: "warning", clearableBy: "bureau", employeeRef: s.employeeRef,
      title: `Start date differs for ${who(s)}`, detail: `The new starter tab says ${fmt(s.startDate)}; the payroll record says ${fmt(held)}. HMRC is told the payroll record's date: correct whichever is wrong.` });
  }
  for (const ch of r.changes) {
    const base = { employeeRef: ch.employeeRef, clearableBy: "bureau" as const };
    if (ch.kind === "pensionOptOut") out.push({ ...base, code: "PENSION_OPT_OUT", severity: "warning",
      title: `Pension opt-out: ${who(ch)}${ch.date ? `, ${fmt(ch.date)}` : ""}`, detail: `Stop pension deductions in Sage and refund any taken since they joined, if the opt-out is within the opt-out window. Client's note: "${ch.text}".` });
    else if (ch.kind === "pensionRate") out.push({ ...base, code: "PENSION_RATE_CHANGE", severity: "warning",
      title: `Pension contribution change: ${who(ch)}`, detail: `Update the contribution in Sage and the pension portal. Client's note: "${ch.text}".` });
    else if (ch.kind === "bank") out.push({ ...base, code: "BANK_CHANGE_REQUESTED", severity: "blocker",
      title: `New bank details for ${who(ch)}`, detail: `Phone the employee on a number you already hold to confirm before changing them in Sage (stops payment-diversion fraud). Client's note: "${ch.text}".` });
    else out.push({ ...base, code: "CHANGE_OF_DETAILS", severity: "info", title: `Change for ${who(ch)}`, detail: `Client's note: "${ch.text}".` });
  }
  return out;
}

export const isAmountExtra = (l: PayLine, kind: "payment" | "deduction") => l.extra?.kind === kind;
