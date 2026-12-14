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
  /** Rows whose employeeRef cell matches nothing numeric/alphanumeric are skipped (totals rows etc.). */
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
  mapping: ColumnMapping;
  paymentRefs: PaymentRefTable;
  holidayRule: HolidayRule;
  /** Warn when an employee works more than this many hours in the period. */
  maxHoursPerPeriod: number;
  /** Include the £ sign in the Sage Rate column (legacy behaviour). Default false. */
  sageRateWithPoundSign?: boolean;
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
  /** Bank details came from the client and nobody at the bureau has confirmed them with the employee yet. */
  bankUnverified?: boolean;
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
  clientStatedGross: number | null;
}
