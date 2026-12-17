// Core payroll-engine types. Pure TypeScript: runs in the browser, Node and Cloudflare Workers.

/** Pay elements the portal understands. Each maps to a Sage payment reference per site. */
export type PayElement = "basicHours" | "holidayHours" | "holidayPay" | "tronc" | "tips" | "ssp" | "bonus" | "overtimeHours";

export const PAY_ELEMENTS: { key: PayElement; label: string; kind: "hours" | "amount" }[] = [
  { key: "basicHours", label: "Basic hours", kind: "hours" },
  { key: "overtimeHours", label: "Overtime hours", kind: "hours" },
  { key: "holidayHours", label: "Holiday hours", kind: "hours" },
  { key: "holidayPay", label: "Holiday pay (amount)", kind: "amount" },
  { key: "tronc", label: "Tronc", kind: "amount" },
  { key: "tips", label: "Card tips", kind: "amount" },
  { key: "bonus", label: "Bonus", kind: "amount" },
  { key: "ssp", label: "SSP", kind: "amount" },
];

/** Fields a client's payroll spreadsheet can be mapped to. */
export type InputField =
  | "employeeRef" | "forename" | "surname" | "fullName" | "site" | "payType" | "comment"
  | "basicHours" | "basicRate" | "overtimeHours" | "overtimeRate"
  | "holidayHours" | "holidayRate" | "holidayPay" | "tronc" | "tips" | "bonus" | "ssp" | "deductions" | "total";

export const INPUT_FIELDS: { key: InputField; label: string; required?: boolean }[] = [
  { key: "employeeRef", label: "Employee number", required: true },
  { key: "forename", label: "Forename" },
  { key: "surname", label: "Surname" },
  { key: "fullName", label: "Full name (first and last name in one column)" },
  { key: "site", label: "Site / location" },
  { key: "payType", label: "Pay type or role (each one gets its own Sage payment code)" },
  { key: "comment", label: "Comments" },
  { key: "basicHours", label: "Basic hours" },
  { key: "basicRate", label: "Basic hourly rate" },
  { key: "overtimeHours", label: "Overtime hours" },
  { key: "overtimeRate", label: "Overtime rate" },
  { key: "holidayHours", label: "Holiday hours" },
  { key: "holidayRate", label: "Holiday hourly rate" },
  { key: "holidayPay", label: "Holiday pay (£ amount)" },
  { key: "tronc", label: "Tronc" },
  { key: "tips", label: "Card tips" },
  { key: "bonus", label: "Bonus" },
  { key: "ssp", label: "SSP" },
  { key: "deductions", label: "Deductions that reduce NMW pay (uniform, accommodation etc.)" },
  { key: "total", label: "Row total (used only to cross-check)" },
];

/** A saved, per-client mapping from the client's spreadsheet layout to portal fields. */
export interface ColumnMapping {
  /** Header text in the client's file for each field (matched case- and punctuation-insensitively). */
  columns: Partial<Record<InputField, string>>;
  /**
   * How to decide which site a row belongs to. Rules are tried in order against the site column
   * (or the comment column when there is no site column). First match wins; otherwise defaultSite.
   */
  siteRules: { contains: string; site: string }[];
  defaultSite: string;
  /** Pay types paid as holiday hours. Not set: any pay type whose name mentions holiday or annual leave. */
  holidayPayTypes?: string[];
  /** Rows whose employeeRef cell matches nothing numeric/alphanumeric are skipped (totals rows etc.). */
  /** Use the site column's own text as the site (the standard template). Otherwise the text is matched against siteRules. */
  siteFromColumn?: boolean;
  /**
   * Columns staff have seen in the client's file and chosen not to use. Once this list exists (set when the layout is
   * checked against a sample file, or by the standard template), any OTHER column holding figures stops the payroll
   * for a person to look at, so a new or renamed column is never silently left out of pay.
   */
  ignoredColumns?: string[];
}

/** Sage payment reference per site and pay element. */
export type PaymentRefTable = Record<string, Partial<Record<PayElement, number>>>;

export type HolidayRule =
  | { type: "notChecked" }
  | { type: "atLeastBasicRate" }
  | { type: "averageIncludingRegularPay"; includeTronc: boolean }
  | { type: "rolledUp"; percent: number }
  /** Irregular-hours / part-year workers: holiday accrues at a % of hours worked (12.07% = 5.6 weeks). */
  | { type: "accrual"; percent: number; rate: "atLeastBasicRate" | "averageIncludingRegularPay"; includeTronc?: boolean };

export interface ClientConfig {
  /** Column headings the client confirmed for new-starter spreadsheets (see engine/starterSheet). */
  starterColumns?: Record<string, string>;
  /** Same, for the extra starter details in the client's payroll (hours) file, when new people are added from it. */
  payrollFileStarterColumns?: Record<string, string>;
  /** Details asked for before someone is paid (date of birth, gender, address, start date, bank, NI number, starter statement). Default in employeeInfo. */
  requiredDetails?: string[];
  clientName: string;
  payFrequency: "weekly" | "fortnightly" | "four-weekly" | "monthly";
  /** First period and pay date; later payrolls open by themselves from the frequency (engine/payCalendar). */
  payCalendar?: import("./payCalendar").PayCalendar;
  mapping: ColumnMapping;
  paymentRefs: PaymentRefTable;
  holidayRule: HolidayRule;
  /** Warn when an employee works more than this many hours in the period. */
  maxHoursPerPeriod: number;
  /** Sage codes for the client's adjustment sheet (salaries, additions, deductions). */
  adjustments?: AdjustmentConfig;
  /**
   * Which number the Sage import file uses for each person. "employeeNumber" (default): the number in the client's files.
   * "sageReference": Sage's own employee reference, held per person (loaded from a Sage report that shows both).
   */
  sageEmployeeRef?: "employeeNumber" | "sageReference";
  /** Include the £ sign in the Sage Rate column (legacy behaviour). Default false. */
  sageRateWithPoundSign?: boolean;
  /**
   * The employer this payroll belongs to. One employer can have several payrolls (weekly, four-weekly, two monthly...),
   * each set up as its own client record with its own people, layout, codes, rules and cut-off, because Sage 50 gives
   * each employee one pay frequency. Their client login sees all of the employer's payrolls. Not set: a single payroll.
   */
  employer?: { id: string; name: string };
  /** This payroll's name within the employer, e.g. "Weekly staff" or "Monthly salaried". */
  payrollName?: string;
  /** Setting up a new client (see engine/onboarding). Clients set up before this existed have none and count as live. */
  onboarding?: OnboardingState;
}

/** How a client sends their payroll: our standard template, their own layout matched once, or a layout that needs new code. */
export type Lane = "template" | "mapped" | "custom";

export interface StepTick { by: string; at: string; note?: string; skipped?: boolean }

export interface OnboardingState {
  lane: Lane;
  startedAt: string;
  startedBy: string;
  contactName?: string;
  contactEmail?: string;
  /** Steps a person confirmed (or skipped with a reason). Steps the portal can see for itself are not stored. */
  ticks: Record<string, StepTick>;
  /** A past payroll put through the portal and compared with what Sage produced. Never shown to the client, never paid. */
  proofRunId?: string;
  /** Name of the client whose file layout this one started from (a copy, not a link). */
  layoutFrom?: string;
  /** Custom lane only: what needs building and the setup fee agreed. */
  custom?: { description?: string; fee?: number };
  liveAt?: string;
  liveBy?: string;
}

/** One normalised input row (one employee at one site). */
export interface PayLine {
  rowNumber: number; // 1-based row in the source sheet
  employeeRef: string;
  forename: string;
  surname: string;
  site: string;
  comment: string;
  basicHours: number;
  basicRate: number;
  overtimeHours: number;
  overtimeRate: number;
  holidayHours: number;
  holidayRate: number;
  /** Holiday pay given as a money amount (files with no holiday hours). Older saved lines don't have it. */
  holidayPay?: number;
  tronc: number;
  tips: number;
  bonus: number;
  ssp: number;
  deductions: number;
  total: number | null;
  /**
   * A payment or deduction from the client's adjustment sheet (salary, expenses, mileage, pay advance, uniform...).
   * The line has no hours; its Sage code comes from config.adjustments.codes by label.
   */
  extra?: AdjustmentItem;
}

export interface AdjustmentItem {
  /** The column (or tab) it came from, e.g. "Salary", "Expenses", "Pay Advance". Mileage notes turn "Expenses" into "Mileage". */
  label: string;
  kind: "payment" | "deduction";
  amount: number;
  /** Deductions for things connected with the job (uniform, vetting, DBS, licences, penalties) lower pay for minimum wage. */
  reducesNmw: boolean;
  /** Deduction taken before tax ("gross pay deductions" on the sheet). Sage's own code decides the tax treatment. */
  beforeTax?: boolean;
  notes?: string;
  sheet: string;
}

/** Sage codes for the adjustment sheet: payment codes and deduction codes are numbered separately in Sage. */
export interface AdjustmentConfig {
  /** Sage payment code per payment label (e.g. "Salary": 1, "Expenses": 30, "Mileage": 31, "Overtime": 32). */
  paymentCodes: Record<string, number>;
  /** Sage deduction code per deduction label (e.g. "Pay Advance": 1, "Uniform": 2). */
  deductionCodes: Record<string, number>;
}

/** Employee master record (from onboarding or a Sage employee export). */
export interface Employee {
  employeeRef: string;
  forename: string;
  surname: string;
  dateOfBirth?: string | null; // ISO yyyy-mm-dd
  niNumber?: string | null;
  sortCode?: string | null;
  accountNumber?: string | null;
  isApprentice?: boolean;
  apprenticeStartDate?: string | null;
  startDate?: string | null;
  leaveDate?: string | null;
  /** Holiday hours accrued and not yet taken, at the start of this pay period. Null if unknown. */
  holidayBalanceHours?: number | null;
  /** Sage's own employee reference when it differs from the client's employee number (e.g. 17 for works number 100404). */
  sageRef?: string | null;
  /** Bank details came from the client and nobody at the bureau has confirmed them with the employee yet. */
  bankUnverified?: boolean;
  /** Already on the client's Sage payroll (loaded from a Sage report or a past payroll Sage paid): Sage holds their bank and HMRC details. */
  paidBySage?: boolean;
}

export type Severity = "blocker" | "warning" | "info";

export interface Issue {
  code: string;
  severity: Severity;
  employeeRef?: string;
  rowNumbers?: number[];
  title: string;
  detail: string;
  /** Who may clear it: blockers need bureau sign-off, warnings can be accepted by the client with a reason. */
  clearableBy: "bureau" | "client";
}

export interface SageLine {
  /** Present on deduction lines, which go in their own Sage import file. */
  deduction?: boolean;
  employeeRef: string;
  paymentRef: number;
  hours: number;
  rate: number;
  element: PayElement;
  site: string;
}

export interface RunTotals {
  employees: number;
  lines: number;
  basicPay: number;
  holidayPay: number;
  tronc: number;
  tips: number;
  other: number;
  gross: number;
  /** Deductions from the adjustment sheet (not part of gross). */
  deductions?: number;
  clientStatedGross: number | null;
}
