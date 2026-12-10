/**
 * Reads an HMRC Starter Checklist that was filled in on a computer (a fillable PDF form).
 *
 * The PDF is opened in the browser (see src/client/components/starterPdf.ts), which hands this file two things:
 * the form fields with their values and positions, and the printed text with its positions. Tick boxes on these
 * forms usually have meaningless names (CustomField_7), so each tick box is identified by the printed words just to
 * its right ("Statement B applies to me", "Plan 2"). Text boxes are identified by their own name if it says what
 * they are, otherwise by the printed label to their left. That works for both the HMRC form and agency copies of it.
 *
 * Nothing read here is trusted on its own: the result goes on screen for a person to check before it is saved.
 */

export interface PdfField { page: number; name: string; value: string | boolean | null; rect: [number, number, number, number]; checkbox: boolean }
export interface PdfText { page: number; str: string; x: number; y: number; width: number }

export type Statement = "A" | "B" | "C";
export type LoanPlan = "Plan 1" | "Plan 2" | "Plan 4" | "Postgraduate";

export interface StarterChecklist {
  surname: string;
  forenames: string;
  gender: "Male" | "Female" | null;
  dateOfBirth: string | null; // ISO yyyy-mm-dd
  address: string[];
  postcode: string;
  country: string;
  niNumber: string;
  startDate: string | null; // ISO
  statement: Statement | null;
  /** Q9: true = one of the "no deductions" statements applies (they ticked Yes), false = they ticked No. */
  studentLoanExempt: boolean | null;
  loanPlans: LoanPlan[];
  declarationTicked: boolean;
  declarationName: string;
  declarationDate: string | null; // ISO
  /** Things a person must look at before saving. */
  warnings: string[];
}

/** What each statement means for the first tax code, in plain words. */
export const STATEMENT_TAX: Record<Statement, string> = {
  A: "First job since 6 April, no benefits or pension: 1257L on a cumulative basis",
  B: "Only job now, but had another job or benefits since 6 April: 1257L on a week 1 / month 1 basis",
  C: "Has another job or a pension: BR (basic rate on everything)",
};

const clean = (s: string) => s.replace(/\s+/g, " ").trim();

/** dd-mm-yyyy, dd/mm/yyyy, dd.mm.yy or yyyy-mm-dd to ISO. Day first, as on UK forms. */
export function ukDateToIso(s: string): string | null {
  const t = clean(s);
  let m = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(t);
  if (m) return valid(+m[1], +m[2], +m[3]);
  m = /^(\d{1,2})[-/. ](\d{1,2})[-/. ](\d{2}|\d{4})$/.exec(t);
  if (!m) return null;
  let y = +m[3];
  if (m[3].length === 2) y += y > 40 ? 1900 : 2000;
  return valid(y, +m[2], +m[1]);
}
function valid(y: number, mo: number, d: number): string | null {
  const dt = new Date(Date.UTC(y, mo - 1, d));
  if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== mo - 1 || dt.getUTCDate() !== d) return null;
  return `${y}-${String(mo).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
}

export const NI_PATTERN = /^[A-CEGHJ-PR-TW-Z]{2}\d{6}[A-D]$/;

const isTicked = (v: PdfField["value"]) => v === true || (typeof v === "string" && v !== "" && !/^off$/i.test(v));

/** Printed words on the same line just to the right of a box (within 40pt). */
function labelRightOf(f: PdfField, text: PdfText[]): string {
  const [, y1, x2, y2] = f.rect;
  const mid = (y1 + y2) / 2;
  const near = text
    .filter((t) => t.page === f.page && Math.abs(t.y + 3 - mid) <= 7 && t.x >= x2 - 2 && t.x <= x2 + 40 + 400 && t.str.trim() && t.str.trim() !== "☐")
    .sort((a, b) => a.x - b.x);
  if (!near.length || near[0].x > x2 + 40) return "";
  // Join the run of words that follow on, stopping at a big gap (the next box's label).
  const out = [near[0]];
  for (const t of near.slice(1)) {
    const prev = out[out.length - 1];
    if (t.x - (prev.x + prev.width) > 12) break;
    out.push(t);
  }
  return clean(out.map((t) => t.str).join(" ").replace(/\s+,/g, ","));
}

/** Printed words on the same line to the left of a box. Takes the nearest label column (within 260pt). */
function labelLeftOf(f: PdfField, text: PdfText[]): string {
  const [x1, y1, , y2] = f.rect;
  const near = text.filter((t) => t.page === f.page && t.y >= y1 - 8 && t.y <= y2 + 4 && t.x + t.width <= x1 + 2 && t.x >= x1 - 260 && t.str.trim() && !/^\d+\.$/.test(t.str.trim()) && t.str.trim() !== "☐");
  near.sort((a, b) => b.y - a.y || a.x - b.x);
  return clean(near.map((t) => t.str).join(" "));
}

type Key = "ip" | "surname" | "forenames" | "dob" | "address" | "postcode" | "country" | "ni" | "start" | "fullName" | "declDate" | "completedOn";

/** Order matters: the first rule that matches wins. */
const TEXT_RULES: [Key, RegExp][] = [
  ["surname", /last\s*name|surname|family\s*name/i],
  ["fullName", /full\s*name/i],
  ["forenames", /first\s*names?|forenames?|given\s*names?/i],
  ["dob", /date\s*of\s*birth|\bdob\b/i],
  ["start", /(employment\s*)?start\s*date|date\s*(you\s*)?start/i],
  ["ni", /national\s*insurance|\bni\s*(no|number)\b/i],
  ["postcode", /post\s*code/i],
  ["country", /country/i],
  ["ip", /\bip\s*address/i],
  ["address", /address/i],
  ["completedOn", /completed\s*digitally/i],
  ["declDate", /^date$/i],
];
const meaningful = (name: string) => !/^(custom\s*field|text|field|check\s*box|untitled)[\s_]*\d*$/i.test(name.trim());

function keyFor(f: PdfField, text: PdfText[]): Key | null {
  // A field name like "Male FemaleDate of birth" comes from a form builder joining labels: use its last rule match.
  const name = f.name.replace(/[_\s]*\d+$/, "").replace(/^Male Female/i, "");
  if (meaningful(f.name)) for (const [k, re] of TEXT_RULES) if (re.test(name)) return k;
  const left = labelLeftOf(f, text);
  for (const [k, re] of TEXT_RULES) if (re.test(left)) return k;
  return null;
}

export function readStarterChecklist(fields: PdfField[], text: PdfText[]): StarterChecklist {
  const r: StarterChecklist = {
    surname: "", forenames: "", gender: null, dateOfBirth: null, address: [], postcode: "", country: "", niNumber: "", startDate: null,
    statement: null, studentLoanExempt: null, loanPlans: [], declarationTicked: false, declarationName: "", declarationDate: null, warnings: [],
  };
  const w = r.warnings;
  const statements: Statement[] = [];
  let q9Yes = false, q9No = false;
  let sawStatementBoxes = false, sawLoanBoxes = false, sawDeclarationBox = false;
  let completedOn: string | null = null;
  let prevText: { key: Key | null; f: PdfField } | null = null;

  // Top to bottom, so two address lines come out in order.
  const ordered = [...fields].sort((a, b) => a.page - b.page || b.rect[3] - a.rect[3] || a.rect[0] - b.rect[0]);
  for (const f of ordered) {
    if (f.checkbox) {
      const label = labelRightOf(f, text);
      const on = isTicked(f.value);
      let m: RegExpExecArray | null;
      if (/^male\b/i.test(label)) { if (on) r.gender = r.gender ? null : "Male"; }
      else if (/^female\b/i.test(label)) { if (on) r.gender = r.gender ? null : "Female"; }
      else if ((m = /statement\s*([ABC])\b/i.exec(label))) { sawStatementBoxes = true; if (on) statements.push(m[1].toUpperCase() as Statement); }
      else if (/^if\s*no\b/i.test(label)) { sawLoanBoxes = true; q9No ||= on; }
      else if (/^if\s*yes\b/i.test(label)) { sawLoanBoxes = true; q9Yes ||= on; }
      else if ((m = /^plan\s*([124])\b/i.exec(label))) { if (on) r.loanPlans.push(`Plan ${m[1]}` as LoanPlan); }
      else if (/^postgraduate/i.test(label)) { if (on) r.loanPlans.push("Postgraduate"); }
      else if (/confirm|declar|information.*correct/i.test(label)) { sawDeclarationBox = true; r.declarationTicked ||= on; }
      continue;
    }
    let key = keyFor(f, text);
    // An unlabelled box straight under an address line is the next address line.
    if (!key && prevText?.key === "address" && prevText.f.page === f.page && Math.abs(prevText.f.rect[0] - f.rect[0]) < 5 && prevText.f.rect[1] - f.rect[3] < 20) key = "address";
    prevText = { key, f };
    const v = typeof f.value === "string" ? clean(f.value) : "";
    if (!v) continue;
    switch (key) {
      case "surname": r.surname = v; break;
      case "forenames": r.forenames = v; break;
      case "fullName": r.declarationName = v; break;
      case "dob": r.dateOfBirth = ukDateToIso(v); if (!r.dateOfBirth) w.push(`Date of birth "${v}" isn't a date we can read`); break;
      case "start": r.startDate = ukDateToIso(v); if (!r.startDate) w.push(`Start date "${v}" isn't a date we can read`); break;
      case "ni": r.niNumber = v.replace(/\s/g, "").toUpperCase(); break;
      case "postcode": r.postcode = v.toUpperCase(); break;
      case "country": r.country = v; break;
      case "address": r.address.push(v); break;
      case "declDate": r.declarationDate = ukDateToIso(v); break;
      case "completedOn": completedOn = ukDateToIso(v); break;
    }
  }
  r.declarationDate ??= completedOn;

  // Statement: exactly one.
  if (statements.length === 1) r.statement = statements[0];
  else if (statements.length > 1) w.push(`More than one statement is ticked (${statements.join(" and ")}). Ask the employee which applies.`);
  else w.push(sawStatementBoxes ? "No statement (A, B or C) is ticked. Without one they go on 0T week 1 / month 1." : "We couldn't find the A, B, C statement boxes on this form.");

  // Student loans (question 9 then 10).
  if (q9Yes && q9No) w.push("Both Yes and No are ticked on the student loan question.");
  else if (q9Yes) { r.studentLoanExempt = true; if (r.loanPlans.length) w.push("They ticked Yes on question 9 (no loan deductions) but also ticked a loan plan. Check with them."); }
  else if (q9No) { r.studentLoanExempt = false; if (!r.loanPlans.length) w.push("They ticked No on question 9 but no loan plan on question 10. Check which plan they have."); }
  else if (sawLoanBoxes) w.push("The student loan question isn't answered.");
  if (!sawLoanBoxes && r.loanPlans.length) r.studentLoanExempt = false;

  // Declaration.
  if (!r.declarationTicked) w.push(sawDeclarationBox ? "The declaration box isn't ticked." : "We couldn't find the declaration box on this form.");

  // Personal details.
  if (!r.surname) w.push("No last name found.");
  if (!r.forenames) w.push("No first names found.");
  if (!r.dateOfBirth && !w.some((x) => x.startsWith("Date of birth"))) w.push("No date of birth found.");
  if (r.niNumber && !NI_PATTERN.test(r.niNumber)) w.push(`NI number "${r.niNumber}" isn't in the right format (two letters, six numbers, A to D).`);
  if (!r.niNumber) w.push("No NI number. They can still be paid; HMRC will trace them from name, date of birth and address.");
  if (r.gender === null && fields.some((f) => f.checkbox && /^(fe)?male\b/i.test(labelRightOf(f, text)))) w.push("Gender isn't ticked (HMRC needs it on the first FPS).");
  if (r.dateOfBirth) {
    const age = ageOn(r.dateOfBirth, r.startDate ?? new Date().toISOString().slice(0, 10));
    if (age < 16) w.push(`They are ${age} at the start date. Check the date of birth; under-16s can't be put on payroll as normal workers.`);
    if (age > 90) w.push(`They would be ${age} at the start date. Check the date of birth.`);
  }
  if (r.declarationName && r.surname && !r.declarationName.toLowerCase().includes(r.surname.toLowerCase())) w.push(`The name signed (${r.declarationName}) doesn't include the last name ${r.surname}.`);
  return r;
}

export function ageOn(dob: string, on: string): number {
  const [y, m, d] = dob.split("-").map(Number), [Y, M, D] = on.split("-").map(Number);
  return Y - y - (M < m || (M === m && D < d) ? 1 : 0);
}
