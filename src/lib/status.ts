export const STEPS = [
  { key: "awaiting_data", label: "Send payroll data", client: "Upload this period's hours and pay", staff: "Waiting for client data" },
  { key: "client_fixing", label: "Test run and fixes", client: "Fix or confirm the items we found", staff: "Client is reviewing issues" },
  { key: "bureau_review", label: "Bureau review", client: "We are checking your payroll", staff: "Review and sign off" },
  { key: "approved_for_processing", label: "Ready for Sage", client: "Approved and queued", staff: "Download the Sage file" },
  { key: "processing", label: "Processing", client: "We are running your payroll", staff: "Run in Sage, then record outputs" },
  { key: "awaiting_client_approval", label: "Your approval", client: "Check and approve your reports", staff: "Waiting for client approval" },
  { key: "completed", label: "Paid and filed", client: "Complete", staff: "Complete" },
] as const;
export type RunStatus = (typeof STEPS)[number]["key"];
export const stepIndex = (s: string) => STEPS.findIndex((x) => x.key === s);
export const statusTone: Record<string, string> = {
  awaiting_data: "bg-slate-100 text-slate-700", client_fixing: "bg-amber-100 text-amber-800", bureau_review: "bg-violet-100 text-violet-800",
  approved_for_processing: "bg-sky-100 text-sky-800", processing: "bg-brand-100 text-brand-700", awaiting_client_approval: "bg-orange-100 text-orange-800", completed: "bg-emerald-100 text-emerald-800",
};
export const statusLabel = (s: string) => STEPS.find((x) => x.key === s)?.label ?? s;
