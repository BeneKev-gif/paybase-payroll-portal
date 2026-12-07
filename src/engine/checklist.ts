/**
 * The bureau's Sage payroll processing checklist (V6), as data.
 * "auto" items are ticked only when the portal itself did or verified the step, and it records the evidence.
 * "manual" items happen inside Sage or HMRC; a named member of staff must tick them. The portal never ticks these.
 */
export type ChecklistMode = "auto" | "manual";
export interface ChecklistItemDef { id: string; section: string; text: string; mode: ChecklistMode; autoRule?: string }

export const CHECKLIST_V6: ChecklistItemDef[] = [
  { id: "protocol", section: "Before processing", text: "Change processing date (check the client's protocol)", mode: "manual" },
  { id: "prev-run", section: "Before processing", text: "Has the previous run been updated?", mode: "auto", autoRule: "previousRunFinalised" },
  { id: "prev-fps", section: "Before processing", text: "Has the previous period's FPS/EPS been sent?", mode: "manual" },
  { id: "audit-file", section: "Before processing", text: "Carry out health check and create an audit file", mode: "auto", autoRule: "auditTrail" },
  { id: "nmw-precheck", section: "Before processing", text: "NMW check on the client's data before you start processing", mode: "auto", autoRule: "nmwChecked" },
  { id: "hmrc-notices", section: "Before processing", text: "Check HMRC notifications in the secure mailbox and apply", mode: "manual" },
  { id: "starters", section: "Starters and leavers", text: "Check new starter details before import", mode: "auto", autoRule: "startersChecked" },
  { id: "starters-nmw-bank", section: "Starters and leavers", text: "Starters: check NMW flag and bank details against client's data", mode: "auto", autoRule: "bankChecked" },
  { id: "similar-names", section: "Starters and leavers", text: "Check employees with the same or similar surname", mode: "auto", autoRule: "namesChecked" },
  { id: "duplicates", section: "Starters and leavers", text: "Employee details report: run duplicate employees check", mode: "auto", autoRule: "namesChecked" },
  { id: "bank-checks", section: "Starters and leavers", text: "Bank account checks", mode: "auto", autoRule: "bankChecked" },
  { id: "postpone", section: "Starters and leavers", text: "Employee postponement: postpone all new starters", mode: "manual" },
  { id: "leavers", section: "Starters and leavers", text: "Leavers: outstanding and not to be included on this payroll", mode: "auto", autoRule: "leaversChecked" },
  { id: "changes", section: "Input", text: "Any changes in the file (pending file, emails, messages)?", mode: "auto", autoRule: "changesLogged" },
  { id: "reset", section: "Input", text: "Reset payments for all temporary payments/deductions", mode: "manual" },
  { id: "enter", section: "Input", text: "Enter payments (Sage import file produced)", mode: "auto", autoRule: "sageFileProduced" },
  { id: "pension", section: "Processing in Sage", text: "Run pension assessment, back up and save CSV copy", mode: "manual" },
  { id: "pre-update", section: "Processing in Sage", text: "Run pre-update reports and check payslip descriptions", mode: "manual" },
  { id: "aoe", section: "Processing in Sage", text: "Run AOE report if necessary", mode: "manual" },
  { id: "reconcile-input", section: "Processing in Sage", text: "Reconcile input against client payroll details given", mode: "auto", autoRule: "inputReconciled" },
  { id: "statutory", section: "Processing in Sage", text: "Statutory payments: state type and amount", mode: "auto", autoRule: "statutoryListed" },
  { id: "peer-check", section: "Approval", text: "Reports peer-checked (similar names)", mode: "manual" },
  { id: "client-approval", section: "Approval", text: "Reports sent to client and approved", mode: "auto", autoRule: "clientApproved" },
  { id: "payslips", section: "Approval", text: "Payslip totals checked, backgrounds and descriptions correct", mode: "manual" },
  { id: "backup", section: "Update", text: "Back up Sage", mode: "manual" },
  { id: "update", section: "Update", text: "Update records", mode: "manual" },
  { id: "bank-debit", section: "Payments", text: "Bank account details and debit account correct", mode: "auto", autoRule: "bankFileChecked" },
  { id: "bacs", section: "Payments", text: "Produce BACS file and CSV file; net pay matches", mode: "auto", autoRule: "bankFileReconciled" },
  { id: "bacs-names", section: "Payments", text: "BACS file: names, account holder names, client name and period on top line", mode: "manual" },
  { id: "nmw-health", section: "Payments", text: "NMW health check saved to audit file", mode: "auto", autoRule: "nmwChecked" },
  { id: "p32", section: "HMRC", text: "Prepare P32 report", mode: "manual" },
  { id: "p45", section: "HMRC", text: "Leavers' P45s saved to client folder", mode: "manual" },
  { id: "portal-upload", section: "HMRC", text: "Payslips and reports uploaded to client portal", mode: "auto", autoRule: "documentsPublished" },
  { id: "paye-recon", section: "HMRC", text: "PAYE reconciliation / apprenticeship levy before FPS", mode: "manual" },
  { id: "fps", section: "HMRC", text: "FPS checked and submitted", mode: "manual" },
  { id: "eps", section: "HMRC", text: "EPS submitted if required (by the 19th)", mode: "manual" },
  { id: "master-list", section: "Close", text: "Master client list updated", mode: "manual" },
];

export interface RunFacts {
  previousRunFinalised?: boolean;
  testRunDone: boolean;
  openBlockers: number;
  starters: number;
  sageFileProduced: boolean;
  inputReconciled: boolean;
  /** From the Sage Payment Summary reconciliation, when uploaded: employees whose Sage gross differs from approved data. */
  sageReconciliation?: { employees: number; grossDiffs: number; netDiffs: number } | null;
  statutoryPayments: string; // e.g. "SSP £0.00, SMP none"
  clientApproved: boolean;
  bankFileUploaded: boolean;
  bankFileErrors: number;
  bankFileMatchesNet: boolean;
  documentsPublished: boolean;
  changesLogged: number;
}

export interface ChecklistState { id: string; done: boolean; by: string; evidence: string }

/** Computes auto items from what the portal knows. Manual items are returned unticked unless already ticked by staff. */
export function evaluateChecklist(f: RunFacts, manual: Record<string, { by: string; at: string; note?: string }> = {}): ChecklistState[] {
  const auto: Record<string, [boolean, string]> = {
    previousRunFinalised: [!!f.previousRunFinalised, f.previousRunFinalised ? "Previous pay run is finalised in the portal" : "Previous pay run not finalised"],
    auditTrail: [f.testRunDone, "Every upload, check, decision and file is logged in the run's audit trail"],
    nmwChecked: [f.testRunDone && f.openBlockers === 0, f.testRunDone ? "Minimum wage check run on all employees; no open blockers" : "Test run not done yet"],
    startersChecked: [f.testRunDone, `${f.starters} new starter(s) checked for required details`],
    bankChecked: [f.testRunDone, "Sort code and account number format checked for every employee paid"],
    namesChecked: [f.testRunDone, "Duplicate and name-mismatch checks run"],
    leaversChecked: [f.testRunDone, "Employees with a leaving date flagged if paid"],
    changesLogged: [true, `${f.changesLogged} change(s) or correction(s) recorded against this run`],
    sageFileProduced: [f.sageFileProduced, f.sageFileProduced ? "Sage import file generated by the portal" : "Not generated yet"],
    inputReconciled: f.sageReconciliation
      ? [f.sageReconciliation.grossDiffs === 0 && f.sageReconciliation.netDiffs === 0,
         f.sageReconciliation.grossDiffs === 0 && f.sageReconciliation.netDiffs === 0
           ? `Sage payment summary matches approved data for all ${f.sageReconciliation.employees} employees, and net pay matches the bank file`
           : `${f.sageReconciliation.grossDiffs} employee(s) with gross different from approved data, ${f.sageReconciliation.netDiffs} with net different from the bank file`]
      : [false, f.inputReconciled ? "Sage import file produced; upload Sage's Payment Summary to reconcile employee by employee" : "Not reconciled"],
    statutoryListed: [f.testRunDone, f.statutoryPayments],
    clientApproved: [f.clientApproved, f.clientApproved ? "Client approved in the portal" : "Awaiting client approval"],
    bankFileChecked: [f.bankFileUploaded && f.bankFileErrors === 0, f.bankFileUploaded ? `${f.bankFileErrors} problem(s) found in the bank file` : "Bank file not uploaded yet"],
    bankFileReconciled: [f.bankFileMatchesNet, f.bankFileMatchesNet ? "Bank file total matches approved net pay" : "Bank file not reconciled"],
    documentsPublished: [f.documentsPublished, f.documentsPublished ? "Documents published to client" : "Not published"],
  };
  return CHECKLIST_V6.map((item) => {
    if (item.mode === "auto" && item.autoRule) {
      const [done, evidence] = auto[item.autoRule];
      return { id: item.id, done, by: done ? "Portal (automatic)" : "", evidence };
    }
    const m = manual[item.id];
    return { id: item.id, done: !!m, by: m ? `${m.by}, ${m.at}` : "", evidence: m?.note ?? "" };
  });
}
