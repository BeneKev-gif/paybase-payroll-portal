import { requiredDetails } from "./employeeInfo";
import { canonicalRef, gbp, round2 } from "./money";
import { applicableRate, ratesOn } from "./nmw";
import type { ClientConfig, Employee, Issue, PayLine, RunTotals } from "./types";
import { PAY_ELEMENTS } from "./types";

export interface CheckContext {
  config: ClientConfig;
  employees: Employee[];
  periodStart: string; // ISO date
  periodEnd: string;
  clientStatedGross?: number | null;
}

const norm = (s: string) => s.toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/[^a-z]/g, "");

/** Gross for one row, rounding each payment to the penny first, as Sage does (verified against WK35 payment summary). */
export function lineGross(l: PayLine) {
  if (l.extra) return l.extra.kind === "payment" ? round2(l.extra.amount) : 0;
  return round2(round2(l.basicHours * l.basicRate) + round2(l.overtimeHours * l.overtimeRate) + round2(l.holidayHours * l.holidayRate) + (l.holidayPay ?? 0) + l.tronc + l.tips + l.bonus + l.ssp);
}

/**
 * What Sage will pay, element by element, using the same rule as the Sage import file: hours rounded to 2dp and
 * added up per person, site, element and rate, then times the rate, rounded to the penny once; amounts in pence.
 * Used for the approved gross, the per-person tie-out and the import file, so all three always agree.
 */
export function payAmounts(lines: PayLine[]): { employeeRef: string; element: string; amount: number }[] {
  const g = new Map<string, { employeeRef: string; element: string; hours: number; rate: number; amount: number }>();
  const add = (l: PayLine, element: string, hours: number, rawRate: number, amount: number) => {
    const rate = round2(rawRate);
    if (!(hours && rate) && !amount) return;
    const k = `${l.employeeRef}|${l.site}|${element}|${hours ? rate : "amount"}`; // same grouping as the Sage file for hours
    const x = g.get(k) ?? { employeeRef: l.employeeRef, element, hours: 0, rate, amount: 0 };
    x.hours = round2(x.hours + round2(hours)); x.amount = round2(x.amount + round2(amount));
    g.set(k, x);
  };
  for (const l of lines) {
    if (l.extra) { if (l.extra.kind === "payment") add(l, `extra:${l.extra.label}`, 0, 0, l.extra.amount); continue; }
    add(l, "basicHours", l.basicHours, l.basicRate, 0);
    add(l, "overtimeHours", l.overtimeHours, l.overtimeRate, 0);
    add(l, "holidayHours", l.holidayHours, l.holidayRate, 0);
    add(l, "holidayPay", 0, 0, l.holidayPay ?? 0);
    add(l, "tronc", 0, 0, l.tronc); add(l, "tips", 0, 0, l.tips); add(l, "bonus", 0, 0, l.bonus); add(l, "ssp", 0, 0, l.ssp);
  }
  return [...g.values()].map((x) => ({ employeeRef: x.employeeRef, element: x.element, amount: x.hours ? round2(x.hours * x.rate) : x.amount }));
}

export function totals(lines: PayLine[], clientStatedGross: number | null = null): RunTotals {
  const amounts = payAmounts(lines);
  const sum = (els: string[]) => round2(amounts.filter((a) => els.includes(a.element)).reduce((t, a) => t + a.amount, 0));
  const basicPay = sum(["basicHours", "overtimeHours"]);
  const holidayPay = sum(["holidayHours", "holidayPay"]);
  const tronc = sum(["tronc"]);
  const tips = sum(["tips"]);
  const other = round2(sum(["bonus", "ssp"]) + amounts.filter((a) => a.element.startsWith("extra:")).reduce((t, a) => t + a.amount, 0));
  const deductions = round2(lines.reduce((t, l) => t + (l.extra?.kind === "deduction" ? l.extra.amount : 0), 0));
  return {
    employees: new Set(lines.map((l) => l.employeeRef)).size,
    lines: lines.length,
    basicPay, holidayPay, tronc, tips, other,
    gross: round2(basicPay + holidayPay + tronc + tips + other),
    ...(deductions ? { deductions } : {}),
    clientStatedGross,
  };
}

/** The Sage code for an adjustment label: exact heading first, then ignoring case, spaces and punctuation. */
export function codeFor(codes: Record<string, number> | undefined, label: string): number | undefined {
  if (!codes) return undefined;
  if (codes[label]) return codes[label];
  const n = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, "");
  const hit = Object.entries(codes).find(([k]) => n(k) === n(label));
  return hit?.[1] || undefined;
}

/** Runs every test-run check. Deterministic rules only: no AI decides anything here. */
export function runChecks(lines: PayLine[], ctx: CheckContext): Issue[] {
  const issues: Issue[] = [];
  const master = new Map(ctx.employees.map((e) => [canonicalRef(e.employeeRef), e]));
  const required = requiredDetails(ctx.config);
  const byEmp = new Map<string, PayLine[]>();
  for (const l of lines) byEmp.set(l.employeeRef, [...(byEmp.get(l.employeeRef) ?? []), l]);

  // 1. Structural / per-line checks
  const adj = ctx.config.adjustments;
  const missingCodes = new Map<string, PayLine[]>();
  for (const l of lines) {
    if (l.extra) {
      const codes = l.extra.kind === "payment" ? adj?.paymentCodes : adj?.deductionCodes;
      if (!codeFor(codes, l.extra.label)) { const k = `${l.extra.kind}|${l.extra.label}`; missingCodes.set(k, [...(missingCodes.get(k) ?? []), l]); }
      if (l.extra.amount < 0) issues.push({ code: "NEGATIVE_VALUE", severity: "warning", clearableBy: "client", employeeRef: l.employeeRef, rowNumbers: [l.rowNumber],
        title: `Negative ${l.extra.label.toLowerCase()}`, detail: `Row ${l.rowNumber} on the ${l.extra.sheet} tab shows ${l.extra.amount}. Confirm this is a deliberate correction.` });
      continue;
    }
    const rows = [l.rowNumber];
    for (const el of PAY_ELEMENTS) {
      const v = el.key === "basicHours" ? l.basicHours : el.key === "overtimeHours" ? l.overtimeHours : el.key === "holidayHours" ? l.holidayHours : (l as unknown as Record<string, number>)[el.key];
      const refs = ctx.config.paymentRefs[l.site];
      if (v && !(refs?.[el.key] || (el.key === "holidayPay" && refs?.holidayHours))) {
        issues.push({ code: "NO_PAYMENT_REF", severity: "blocker", clearableBy: "bureau", employeeRef: l.employeeRef, rowNumbers: rows,
          title: `No Sage payment code for ${el.label} at ${l.site}`,
          detail: `Row ${l.rowNumber} has ${el.label.toLowerCase()} at site "${l.site}", but no Sage payment reference is set up for that combination.` });
      }
      if (v < 0) issues.push({ code: "NEGATIVE_VALUE", severity: "warning", clearableBy: "client", employeeRef: l.employeeRef, rowNumbers: rows,
        title: `Negative ${el.label.toLowerCase()}`, detail: `Row ${l.rowNumber} shows ${v}. Confirm this is a deliberate correction.` });
    }
    if (l.basicHours > 0 && l.basicRate <= 0) issues.push({ code: "RATE_MISSING", severity: "blocker", clearableBy: "client", employeeRef: l.employeeRef, rowNumbers: rows,
      title: "Hours with no hourly rate", detail: `Row ${l.rowNumber}: ${l.basicHours} hours but no rate.` });
    if (l.holidayHours > 0 && l.holidayRate <= 0) issues.push({ code: "HOLIDAY_RATE_MISSING", severity: "blocker", clearableBy: "client", employeeRef: l.employeeRef, rowNumbers: rows,
      title: "Holiday hours with no holiday rate", detail: `Row ${l.rowNumber}: ${l.holidayHours} holiday hours but no rate.` });
    if (l.total !== null) {
      const diff = round2(l.total - lineGross(l));
      if (Math.abs(diff) >= 0.05) issues.push({ code: "ROW_TOTAL_MISMATCH", severity: "warning", clearableBy: "client", employeeRef: l.employeeRef, rowNumbers: rows,
        title: "Row total does not add up", detail: `Row ${l.rowNumber}: the file says ${gbp(l.total)}, the items add up to ${gbp(lineGross(l))} (difference ${gbp(diff)}).` });
    }
    const hasPay = lineGross(l) !== 0;
    if (!hasPay) issues.push({ code: "ZERO_PAY_ROW", severity: "info", clearableBy: "client", employeeRef: l.employeeRef, rowNumbers: rows,
      title: "Row with no pay", detail: `Row ${l.rowNumber} has no hours or amounts.` });
  }

  // One item per missing code, not per person: staff set it up once in the client's settings.
  for (const [k, ls] of missingCodes) {
    const [kind, label] = k.split("|");
    issues.push({ code: "NO_PAYMENT_REF", severity: "blocker", clearableBy: "bureau", rowNumbers: ls.map((l) => l.rowNumber),
      title: `No Sage ${kind} code for "${label}"`,
      detail: `${ls.length} ${ls.length === 1 ? "entry" : "entries"} on the adjustment sheet (${gbp(round2(ls.reduce((t, l) => t + l.extra!.amount, 0)))} in total). Add the Sage ${kind} code for "${label}" in this client's settings.` });
  }

  // 2. Per-employee checks
  for (const [ref, empLines] of byEmp) {
    const rows = empLines.map((l) => l.rowNumber);
    const emp = master.get(ref);
    // Names are checked on the pay rows; the adjustment sheet spells names its own way (middle names in the first-name column).
    const named = empLines.some((l) => !l.extra) ? empLines.filter((l) => !l.extra) : empLines;
    const name = `${named[0].forename} ${named[0].surname}`.trim();

    // Name consistency between rows
    const names = new Set(named.map((l) => norm(l.forename) + "|" + norm(l.surname)));
    if (names.size > 1) issues.push({ code: "NAME_VARIES", severity: "warning", clearableBy: "client", employeeRef: ref, rowNumbers: rows,
      title: `Employee ${ref} appears under different names`,
      detail: `Rows ${rows.join(", ")} use: ${[...new Set(named.map((l) => `${l.forename} ${l.surname}`.trim()))].join(" / ")}. Confirm these are the same person.` });

    if (!emp) {
      issues.push({ code: "NOT_IN_MASTER", severity: "blocker", clearableBy: "bureau", employeeRef: ref, rowNumbers: rows,
        title: `Employee ${ref} (${name}) is not set up`, detail: "This employee is not on the payroll. If they are a new starter, complete the starter details so the bureau can set them up." });
    } else {
      const first = named[0];
      const fileName = norm(first.forename) + "|" + norm(first.surname);
      const swapped = norm(first.surname) + "|" + norm(first.forename);
      const masterName = norm(emp.forename) + "|" + norm(emp.surname);
      // Middle and second surnames differ between client sheets and Sage (e.g. "Alba Vazquez" vs "Alba Vazquez Rivas").
      // If every name the client used appears in the payroll record, treat it as the same person.
      const toks = (s: string) => s.split(/[\s-]+/).map(norm).filter(Boolean);
      const fileToks = toks(`${first.forename} ${first.surname}`), masterToks = new Set(toks(`${emp.forename} ${emp.surname}`));
      const subset = fileToks.length > 0 && fileToks.every((t) => masterToks.has(t));
      if (first.forename && first.surname && fileName !== masterName && (!subset || swapped === masterName)) {
        issues.push({ code: swapped === masterName ? "NAME_SWAPPED" : "NAME_MISMATCH", severity: swapped === masterName ? "info" : "warning", clearableBy: "client",
          employeeRef: ref, rowNumbers: rows,
          title: swapped === masterName ? `Forename and surname swapped for ${ref}` : `Name differs from payroll record for ${ref}`,
          detail: `File: ${first.forename} ${first.surname}. Payroll record: ${emp.forename} ${emp.surname}.` });
      }
      if (ctx.config.sageEmployeeRef === "sageReference" && !emp.sageRef) issues.push({ code: "NO_SAGE_REF", severity: "blocker", clearableBy: "bureau", employeeRef: ref,
        title: `No Sage employee reference for ${ref} (${name})`, detail: "This client's Sage numbers people differently from the client's files. Load a Sage report showing both numbers, or add Sage's reference on the person's record." });
      if (!emp.niNumber) issues.push({ code: "MISSING_NI", severity: required.includes("niNumber") ? "warning" : "info", clearableBy: "client", employeeRef: ref, title: `No NI number for ${ref} (${name})`, detail: "Payroll can run, but HMRC needs the NI number. Please supply it." });
      else if (!/^[A-CEGHJ-PR-TW-Z]{2}\d{6}[A-D]$/i.test(emp.niNumber.replace(/\s/g, ""))) issues.push({ code: "BAD_NI", severity: "warning", clearableBy: "client", employeeRef: ref, title: `NI number for ${ref} looks wrong`, detail: `"${emp.niNumber}" is not a valid NI number format.` });
      // Someone Sage already pays has their bank details in Sage (the bank file comes from Sage), so none are needed here.
      if ((!emp.sortCode || !emp.accountNumber) && emp.paidBySage) { /* held in Sage */ }
      else if (!emp.sortCode || !emp.accountNumber) issues.push({ code: "MISSING_BANK", severity: "blocker", clearableBy: "bureau", employeeRef: ref, title: `No bank details for ${ref} (${name})`, detail: "The employee cannot be paid by BACS. Bank details must be verified by the bureau before they are used." });
      else {
        const sc = emp.sortCode.replace(/\D/g, ""), acc = emp.accountNumber.replace(/\D/g, "");
        if (sc.length !== 6 || acc.length !== 8) issues.push({ code: "BAD_BANK_FORMAT", severity: "blocker", clearableBy: "bureau", employeeRef: ref,
          title: `Bank details for ${ref} are the wrong length`, detail: `Sort code has ${sc.length} digits (needs 6), account number has ${acc.length} (needs 8). Often caused by a spreadsheet dropping leading zeros.` });
        else if (emp.bankUnverified) issues.push({ code: "BANK_UNVERIFIED", severity: "blocker", clearableBy: "bureau", employeeRef: ref,
          title: `Confirm bank details for ${name}`, detail: "Supplied through the portal, not yet confirmed with the employee. Call them on a number you already hold before paying (stops payment-diversion fraud)." });
      }
      if (!emp.dateOfBirth) issues.push(emp.paidBySage
        ? { code: "MISSING_DOB", severity: "info", clearableBy: "bureau", employeeRef: ref, title: `No date of birth for ${ref} (${name}) in the portal`, detail: "Sage holds it. Load Sage's Employee Details report on the client's People page so minimum wage is checked at the right age band (until then they're taken as 21 or over)." }
        : { code: "MISSING_DOB", severity: required.includes("dateOfBirth") ? "warning" : "info", clearableBy: "client", employeeRef: ref, title: `No date of birth for ${ref} (${name})`, detail: "Needed to check the correct minimum wage band and for pension assessment." });
      if (emp.leaveDate && emp.leaveDate < ctx.periodStart) issues.push({ code: "LEAVER_PAID", severity: "warning", clearableBy: "client", employeeRef: ref, rowNumbers: rows, title: `${ref} (${name}) left on ${emp.leaveDate}`, detail: "This employee has a leaving date before this pay period but has pay in this file." });
    }

    // Hours sanity
    const hours = empLines.reduce((a, l) => a + l.basicHours + l.overtimeHours, 0);
    if (hours > ctx.config.maxHoursPerPeriod) issues.push({ code: "HIGH_HOURS", severity: "warning", clearableBy: "client", employeeRef: ref, rowNumbers: rows,
      title: `${ref} (${name}) worked ${round2(hours)} hours`, detail: `More than the ${ctx.config.maxHoursPerPeriod} hours expected in a ${ctx.config.payFrequency} period. Check for a typo and Working Time limits.` });

    // NMW: whole pay reference period, all sites combined. Tronc, tips, holiday pay and SSP do not count.
    if (hours > 0) {
      // Job-connected deductions on the adjustment sheet (uniform, vetting, DBS, penalties) lower minimum wage pay.
      const nmwDed = empLines.filter((l) => l.extra?.kind === "deduction" && l.extra.reducesNmw);
      const nmwDeductions = round2(nmwDed.reduce((a, l) => a + l.extra!.amount, 0));
      const advances = empLines.filter((l) => l.extra?.kind === "deduction" && !l.extra.reducesNmw);
      const payBefore = round2(empLines.reduce((a, l) => a + l.basicHours * l.basicRate + l.overtimeHours * l.overtimeRate + l.bonus - l.deductions, 0));
      const nmwPay = payBefore - nmwDeductions;
      const effective = round2(nmwPay / hours);
      const band = applicableRate({ periodStart: ctx.periodStart, dob: emp?.dateOfBirth, isApprentice: emp?.isApprentice, apprenticeStartDate: emp?.apprenticeStartDate });
      const top = ratesOn(ctx.periodStart).age21Plus;
      // With no date of birth, a breach caused by deductions is still flagged, on the 21-and-over rate: say so.
      const assumed = !band && nmwDeductions > 0 ? { rate: top, band: "National Living Wage (21 and over)" } : null;
      const use = band ?? assumed;
      if (use && effective < use.rate) {
        const shortfall = round2(use.rate * hours - nmwPay);
        const h = round2(hours);
        const parts = [
          `${gbp(payBefore)} of pay counts towards minimum wage for ${h} hours worked (holiday pay, tronc, tips, expenses and mileage don't count).`,
          nmwDeductions ? `These deductions are taken from it: ${nmwDed.map((l) => `${l.extra!.label} ${gbp(l.extra!.amount)}`).join(", ")}. The law treats deductions for things connected with the job (uniform, vetting, DBS checks, licences, training) and penalties as reducing pay, so they can't take someone below minimum wage.` : "",
          `That leaves ${gbp(round2(nmwPay))}, or ${gbp(effective)} an hour, against the ${use.band} of ${gbp(use.rate)}${assumed ? " (we've assumed they're 21 or over, as there is no date of birth on record)" : ""}. Short by ${gbp(shortfall)}.`,
          advances.length ? `Pay advances (${gbp(round2(advances.reduce((a, l) => a + l.extra!.amount, 0)))}) are repaying wages already paid, so they don't count.` : "",
          nmwDeductions ? (payBefore - use.rate * hours > 0.005 ? `To fix it: take no more than ${gbp(Math.floor(round2(payBefore - use.rate * hours) * 100 + 1e-6) / 100)} of these deductions this payroll, or none, and send the sheet again.` : `To fix it: don't take these deductions this payroll, and send the sheet again.`) : "To fix it: correct the hours or rate and send the sheet again.",
        ];
        issues.push({ code: "NMW_BREACH", severity: "blocker", clearableBy: "bureau", employeeRef: ref, rowNumbers: rows,
          title: nmwDeductions ? `Below minimum wage after deductions: ${ref} (${name})` : `Below minimum wage: ${ref} (${name})`,
          detail: parts.filter(Boolean).join(" ") });
      } else if (!band && effective < top) {
        issues.push({ code: "NMW_AGE_UNKNOWN", severity: "blocker", clearableBy: "bureau", employeeRef: ref, rowNumbers: rows,
          title: `Cannot confirm minimum wage for ${ref} (${name})`, detail: `Effective rate ${gbp(effective)} is below the National Living Wage of ${gbp(top)}, and there is no date of birth to confirm a lower age band applies.` });
      } else if (use && (nmwDeductions > 0 || empLines.some((l) => l.deductions > 0)) && effective - use.rate < 0.25) {
        issues.push({ code: "NMW_LOW_HEADROOM", severity: "info", clearableBy: "client", employeeRef: ref, rowNumbers: rows,
          title: `Minimum wage headroom is thin for ${ref}`, detail: `After deductions the effective rate is ${gbp(effective)} against ${gbp(use.rate)}.` });
      }
    }

    // Holiday pay rule
    const hol = ctx.config.holidayRule;
    if (hol.type === "accrual") {
      const worked = empLines.reduce((a, x) => a + x.basicHours + x.overtimeHours, 0);
      const taken = empLines.reduce((a, x) => a + x.holidayHours, 0);
      const accrued = round2((worked * hol.percent) / 100);
      const balance = emp?.holidayBalanceHours;
      if (taken > 0 && (balance === null || balance === undefined)) {
        issues.push({ code: "HOLIDAY_BALANCE_UNKNOWN", severity: "info", clearableBy: "client", employeeRef: ref, rowNumbers: rows,
          title: `No holiday balance on record for ${ref} (${name})`, detail: `${round2(taken)} holiday hours taken. Load an opening balance so we can check entitlement. This period accrues ${accrued} hours at ${hol.percent}%.` });
      } else if (taken > 0 && balance !== null && balance !== undefined && taken > round2(balance + accrued) + 0.01) {
        issues.push({ code: "HOLIDAY_OVER_ENTITLEMENT", severity: "warning", clearableBy: "client", employeeRef: ref, rowNumbers: rows,
          title: `${ref} (${name}) has taken more holiday than accrued`,
          detail: `${round2(taken)} hours taken. Balance ${round2(balance)} hours plus ${accrued} accrued this period (${hol.percent}% of ${round2(worked)} hours worked) = ${round2(balance + accrued)} hours.` });
      }
    }
    for (const l of empLines.filter((x) => x.holidayHours > 0)) {
      const rateRule = hol.type === "accrual" ? hol.rate : hol.type;
      const includeTronc = hol.type === "accrual" ? !!hol.includeTronc : hol.type === "averageIncludingRegularPay" ? hol.includeTronc : false;
      if (rateRule === "atLeastBasicRate" && l.holidayRate < l.basicRate) {
        issues.push({ code: "HOLIDAY_RATE_LOW", severity: "warning", clearableBy: "client", employeeRef: ref, rowNumbers: [l.rowNumber],
          title: `Holiday rate below basic rate for ${ref}`, detail: `Holiday paid at ${gbp(l.holidayRate)}, basic rate is ${gbp(l.basicRate)}.` });
      }
      if (rateRule === "averageIncludingRegularPay") {
        const workedHours = empLines.reduce((a, x) => a + x.basicHours + x.overtimeHours, 0);
        const regular = empLines.reduce((a, x) => a + x.basicHours * x.basicRate + x.overtimeHours * x.overtimeRate + x.bonus + (includeTronc ? x.tronc + x.tips : 0), 0);
        if (workedHours > 0) {
          const avg = round2(regular / workedHours);
          if (l.holidayRate + 0.005 < avg) issues.push({ code: "HOLIDAY_BELOW_AVERAGE", severity: "warning", clearableBy: "client", employeeRef: ref, rowNumbers: [l.rowNumber],
            title: `Holiday pay may be too low for ${ref} (${name})`,
            detail: `Holiday paid at ${gbp(l.holidayRate)}/hr. This period's average including regular pay${includeTronc ? " and tronc" : ""} is ${gbp(avg)}/hr. Under this client's rule holiday pay should reflect normal pay (normally a 52-week average, so treat this as an indicator). Possible underpayment ${gbp(round2((avg - l.holidayRate) * l.holidayHours))}.` });
        }
      }
    }
  }

  // 3. Whole-run checks
  const t = totals(lines, ctx.clientStatedGross ?? null);
  if (ctx.clientStatedGross != null) {
    const diff = round2(ctx.clientStatedGross - t.gross);
    if (Math.abs(diff) >= 0.01) issues.push({ code: "GROSS_MISMATCH", severity: Math.abs(diff) < 1 ? "info" : "warning", clearableBy: "client",
      title: `Your total differs from the lines by ${gbp(diff)}`, detail: `Your file total is ${gbp(ctx.clientStatedGross)}; the lines add up to ${gbp(t.gross)} after rounding each item to the penny.` });
  }
  const paidRefs = new Set(byEmp.keys());
  const missing = ctx.employees.filter((e) => !paidRefs.has(canonicalRef(e.employeeRef)) && (!e.leaveDate || e.leaveDate >= ctx.periodStart) && (!e.startDate || e.startDate <= ctx.periodEnd));
  // One item per person, so the client can answer for each ("has left", "no hours").
  for (const e of missing) issues.push({ code: "EMPLOYEES_NOT_IN_FILE", severity: "warning", clearableBy: "client", employeeRef: e.employeeRef,
    title: `${e.forename} ${e.surname} isn't in this payroll`,
    detail: `${e.forename} ${e.surname} (${e.employeeRef}) is a current employee but has no pay in this file. Tell us why, so nobody is missed by mistake.` });

  return issues;
}
