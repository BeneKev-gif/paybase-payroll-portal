"use client";

import writeXlsxFile from "write-excel-file/browser";
import { TEMPLATE_COLUMNS, TEMPLATE_SHEET } from "@/lib/engine/onboarding";

export interface TemplatePerson { employeeRef: string; forename: string; surname: string; leaveDate?: string | null }

/**
 * The standard payroll template as an Excel file, with the client's current people already in it, so each period
 * the client only types hours and amounts. Headings must stay exactly as they are: that's what makes it need no setup.
 */
export async function downloadTemplate(clientName: string, people: TemplatePerson[] = []) {
  const head = TEMPLATE_COLUMNS.map((c) => ({ value: c.heading, fontWeight: "bold" as const, backgroundColor: "#DCEFEC" }));
  const current = people.filter((p) => !p.leaveDate).sort((a, b) => (Number(a.employeeRef) - Number(b.employeeRef)) || a.employeeRef.localeCompare(b.employeeRef));
  const rows = current.map((p) => TEMPLATE_COLUMNS.map((c) => {
    const v = c.field === "employeeRef" ? p.employeeRef : c.field === "forename" ? p.forename : c.field === "surname" ? p.surname : null;
    return v === null ? null : { value: c.field === "employeeRef" && /^\d+$/.test(v) ? Number(v) : v };
  }));
  // A few spare rows for anyone new: they then show up as new starters to add when the file is sent.
  for (let i = 0; i < 5; i++) rows.push(TEMPLATE_COLUMNS.map(() => null));
  const help = [
    [{ value: `Payroll template for ${clientName}`, fontWeight: "bold" as const }],
    [null],
    [{ value: "Fill in the Payroll tab each pay period and send it through the portal. Please don't rename, move or add columns: if you need something that isn't here, tell your payroll team and we'll add it." }],
    [{ value: "Leave a cell blank if it doesn't apply. Amounts are plain numbers, no £ sign needed." }],
    [{ value: "New starter? Add a row with their name. The portal will ask you for their details when you send the file." }],
    [null],
    [{ value: "Column", fontWeight: "bold" as const }, { value: "What to put in it", fontWeight: "bold" as const }],
    ...TEMPLATE_COLUMNS.map((c) => [{ value: c.heading }, { value: c.help }]),
  ];
  const safe = clientName.replace(/[^\w ]+/g, "").trim() || "Client";
  await writeXlsxFile([
    { sheet: TEMPLATE_SHEET, data: [head, ...rows] as any, columns: TEMPLATE_COLUMNS.map((c) => ({ width: c.width })), stickyRowsCount: 1 },
    { sheet: "How to fill this in", data: help as any, columns: [{ width: 22 }, { width: 90 }] },
  ]).toFile(`${safe} payroll template.xlsx`);
}
