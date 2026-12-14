import { canonicalRef } from "./money";
/**
 * New starters from a spreadsheet (one row per person). Columns are matched by their heading, and a client's
 * confirmed matches are saved so their next sheet needs no setup. Each row then goes through the same
 * one-at-a-time check as a starter checklist PDF.
 */
import { normHeader } from "./mapping";
import { splitName } from "./names";
import { NI_PATTERN, ukDateToIso, type LoanPlan, type StarterChecklist } from "./starterChecklist";

export type StarterColumn =
  | "employeeRef" | "forename" | "surname" | "fullName" | "dateOfBirth" | "niNumber" | "startDate" | "gender"
  | "address1" | "address2" | "town" | "postcode" | "statement" | "studentLoan" | "sortCode" | "accountNumber";

export const STARTER_COLUMNS: { key: StarterColumn; label: string; syn: string[] }[] = [
  { key: "employeeRef", label: "Employee number", syn: ["personnelref", "personnelno", "paycode", "employeeno", "employeenumber", "empno", "employeeref", "employeereference", "payrollno", "payrollnumber", "worksnumber", "worksno", "candidateid", "workerid", "staffid", "employeeid", "ref", "reference", "id"] },
  { key: "forename", label: "First name(s)", syn: ["forename", "forenames", "firstname", "firstnames", "givenname"] },
  { key: "surname", label: "Last name", syn: ["surname", "lastname", "familyname"] },
  { key: "fullName", label: "Full name (if no separate first and last name)", syn: ["name", "fullname", "employeename", "candidate", "candidatename", "workername", "staffname", "employee"] },
  { key: "dateOfBirth", label: "Date of birth", syn: ["dateofbirth", "dob", "birthdate"] },
  { key: "niNumber", label: "NI number", syn: ["ninumber", "nino", "ni", "nationalinsurancenumber", "nationalinsurance", "nino"] },
  { key: "startDate", label: "Start date", syn: ["startdate", "starterdate", "employmentstart", "employmentstartdate", "datestarted", "workstartdate", "datejoined", "joiningdate"] },
  { key: "gender", label: "Gender", syn: ["gender", "sex"] },
  { key: "address1", label: "Address line 1", syn: ["address", "address1", "addressline1", "addressdetails", "homeaddress", "street"] },
  { key: "address2", label: "Address line 2", syn: ["address2", "addressline2"] },
  { key: "town", label: "Town", syn: ["town", "city", "towncity", "address3", "addressline3"] },
  { key: "postcode", label: "Postcode", syn: ["postcode", "postalcode", "zip"] },
  { key: "statement", label: "Starter statement (A, B or C)", syn: ["statement", "starterstatement", "starterdeclaration", "declaration", "p46", "employeestatement"] },
  { key: "studentLoan", label: "Student loan plan", syn: ["studentloan", "studentloanplan", "loanplan", "slplan", "plan"] },
  { key: "sortCode", label: "Sort code", syn: ["sortcode", "banksortcode"] },
  { key: "accountNumber", label: "Account number", syn: ["accountnumber", "accountno", "bankaccountnumber", "accno", "bankaccnmbr"] },
];

export type StarterColumnMap = Partial<Record<StarterColumn, number>>;

/** Match columns: saved heading names first (exact), then known synonyms. */
export function matchStarterColumns(headers: string[], saved?: Partial<Record<StarterColumn, string>>): StarterColumnMap {
  const norm = headers.map(normHeader);
  const used = new Set<number>();
  const m: StarterColumnMap = {};
  // One saved heading for both first and last name means the column holds the full name.
  const s = { ...saved };
  if (s.forename && s.surname && normHeader(s.forename) === normHeader(s.surname)) { s.fullName ??= s.forename; delete s.forename; delete s.surname; }
  for (const c of STARTER_COLUMNS) {
    const want = s[c.key];
    const i = want ? norm.indexOf(normHeader(want)) : -1;
    if (i >= 0 && !used.has(i)) { m[c.key] = i; used.add(i); }
  }
  for (const c of STARTER_COLUMNS) {
    if (m[c.key] !== undefined) continue;
    const i = norm.findIndex((h, k) => !used.has(k) && h && c.syn.includes(h));
    if (i >= 0) { m[c.key] = i; used.add(i); }
  }
  if (m.forename !== undefined && m.surname !== undefined) delete m.fullName;
  // A lone "name" column guessed as first name with no last name column is the full name.
  if (m.forename !== undefined && m.surname === undefined && m.fullName === undefined) { m.fullName = m.forename; delete m.forename; }
  return m;
}

/** The headings to remember for next time. */
export const savedColumns = (headers: string[], m: StarterColumnMap) =>
  Object.fromEntries(Object.entries(m).filter(([, i]) => i !== undefined && headers[i!]).map(([k, i]) => [k, headers[i!]])) as Partial<Record<StarterColumn, string>>;

type Cell = string | number | boolean | Date | null | undefined;

export function cellDate(v: Cell): string | null {
  if (v === null || v === undefined || v === "") return null;
  if (v instanceof Date) return isNaN(v.getTime()) ? null : v.toISOString().slice(0, 10);
  if (typeof v === "number") return v > 10000 && v < 80000 ? new Date(Math.round((v - 25569) * 864e5)).toISOString().slice(0, 10) : null; // Excel day number
  return ukDateToIso(String(v));
}

export interface StarterRow {
  values: { employeeRef: string; forename: string; surname: string; dateOfBirth: string; niNumber: string; startDate: string; sortCode: string; accountNumber: string };
  checklist: StarterChecklist;
}

/** One spreadsheet row to the same shape as a read checklist, with anything doubtful flagged for the person checking. */
export function rowToStarter(row: Cell[], m: StarterColumnMap): StarterRow {
  const raw = (k: StarterColumn): Cell => (m[k] === undefined ? null : row[m[k]!]);
  const str = (k: StarterColumn) => { const v = raw(k); return v === null || v === undefined ? "" : String(v).replace(/\s+/g, " ").trim(); };
  const w: string[] = [];
  let forename = str("forename"), surname = str("surname");
  const full = str("fullName");
  if (full && !forename && surname) forename = full.toLowerCase().endsWith(` ${surname.toLowerCase()}`) ? full.slice(0, -surname.length - 1) : full;
  else if (full && (!forename || !surname)) {
    const n = splitName(full);
    surname ||= n.surname; forename ||= n.forename;
    if (n.unsure) w.push(`"${full}" was split into first names "${n.forename}" and last name "${n.surname}". Check the split.`);
  }
  const date = (k: StarterColumn, label: string) => {
    const v = raw(k);
    if (v === null || v === undefined || v === "") return null;
    const d = cellDate(v);
    if (!d) w.push(`${label} "${String(v)}" isn't a date we can read.`);
    return d;
  };
  const dob = date("dateOfBirth", "Date of birth"), start = date("startDate", "Start date");
  const ni = str("niNumber").replace(/\s/g, "").toUpperCase();
  if (ni && !NI_PATTERN.test(ni)) w.push(`NI number "${ni}" isn't in the right format.`);
  const g = str("gender").toLowerCase();
  const gender = /^(f|female|woman)$/.test(g) ? "Female" : /^(m|male|man)$/.test(g) ? "Male" : null;
  if (g && !gender) w.push(`Gender "${str("gender")}" isn't one HMRC accepts (male or female, as on their HMRC record).`);
  const st = str("statement").toUpperCase().replace(/^STATEMENT\s*/, "");
  const statement = (["A", "B", "C"] as const).find((x) => st === x) ?? null;
  if (st && !statement) w.push(`Starter statement "${str("statement")}" should be A, B or C.`);
  const loanText = str("studentLoan").toLowerCase();
  const plans: LoanPlan[] = [];
  for (const [re, p] of [[/\b(plan\s*)?1\b/, "Plan 1"], [/\b(plan\s*)?2\b/, "Plan 2"], [/\b(plan\s*)?4\b/, "Plan 4"], [/post\s*grad|\bpgl?\b/, "Postgraduate"]] as const) if (re.test(loanText)) plans.push(p);
  const exempt = !loanText ? null : /^(no|none|n|n\/a|na|0|-)$/.test(loanText) ? true : plans.length ? false : null;
  if (loanText && exempt === null) w.push(`Student loan "${str("studentLoan")}" isn't a plan we recognise.`);
  const address = [str("address1"), str("address2"), str("town")].filter(Boolean);
  const sc = str("sortCode").replace(/\D/g, ""), acc = str("accountNumber").replace(/\D/g, "");
  if (!forename || !surname) w.push("No name found.");
  if (!dob && m.dateOfBirth !== undefined) w.push("No date of birth.");
  return {
    values: {
      employeeRef: canonicalRef(str("employeeRef")), forename, surname, dateOfBirth: dob ?? "", niNumber: ni, startDate: start ?? "",
      sortCode: sc ? sc.padStart(6, "0") : "", accountNumber: acc ? acc.padStart(8, "0") : "",
    },
    checklist: {
      surname, forenames: forename, gender, dateOfBirth: dob, address, postcode: str("postcode").toUpperCase(), country: "", niNumber: ni, startDate: start,
      statement, studentLoanExempt: exempt, loanPlans: plans, declarationTicked: false, declarationName: "", declarationDate: null, warnings: w,
    },
  };
}
