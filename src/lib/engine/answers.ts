/**
 * Set answers a client picks for a flagged item, instead of free-text "accept with reason".
 * Structured answers are quicker for the client, easier for staff to act on, and harder to tick through blindly.
 *   effect "answer": records the answer; closes the item if the client may clear it.
 *   effect "resend": the client will fix their sheet and upload it again (nothing recorded).
 *   form: the answer needs details typed in (new starter, missing date of birth or NI number).
 */
export interface ClientAnswer { label: string; effect: "answer" | "resend"; form?: "starter" | "dob" | "ni" }

const RESEND: ClientAnswer = { label: "I'll fix my sheet and send it again", effect: "resend" };

const BY_CODE: Record<string, ClientAnswer[]> = {
  EMPLOYEES_NOT_IN_FILE: [{ label: "They have left", effect: "answer" }, { label: "No hours this period", effect: "answer" }, { label: "I missed them: I'll send the sheet again", effect: "resend" }],
  NAME_VARIES: [{ label: "Same person", effect: "answer" }, { label: "Different people: I'll fix my sheet", effect: "resend" }],
  NAME_MISMATCH: [{ label: "Same person, use the payroll record's name", effect: "answer" }, { label: "Wrong person: I'll fix my sheet", effect: "resend" }],
  NAME_SWAPPED: [{ label: "Same person", effect: "answer" }],
  HIGH_HOURS: [{ label: "The hours are correct", effect: "answer" }, RESEND],
  ROW_TOTAL_MISMATCH: [{ label: "Use the hours and rates", effect: "answer" }, RESEND],
  GROSS_MISMATCH: [{ label: "Use the hours and rates", effect: "answer" }, RESEND],
  LEAVER_PAID: [{ label: "Final pay owed after leaving", effect: "answer" }, { label: "They came back: please re-start them", effect: "answer" }, RESEND],
  HOLIDAY_OVER_ENTITLEMENT: [{ label: "Agreed: pay the holiday", effect: "answer" }, RESEND],
  HOLIDAY_RATE_LOW: [{ label: "The rate is correct", effect: "answer" }, RESEND],
  HOLIDAY_BELOW_AVERAGE: [{ label: "The rate is correct", effect: "answer" }, RESEND],
  NOT_IN_MASTER: [{ label: "New starter: add their details", effect: "answer", form: "starter" }, { label: "Wrong employee number: I'll fix my sheet", effect: "resend" }],
  MISSING_DOB: [{ label: "Add date of birth", effect: "answer", form: "dob" }],
  MISSING_NI: [{ label: "Add NI number", effect: "answer", form: "ni" }, { label: "They don't have one yet", effect: "answer" }],
  BAD_NI: [{ label: "Add the correct NI number", effect: "answer", form: "ni" }],
  NMW_BREACH: [RESEND],
  NMW_AGE_UNKNOWN: [{ label: "Add date of birth", effect: "answer", form: "dob" }],
};

/** Codes where the bureau contacts the employee directly; the client has nothing to do. */
export const BUREAU_ONLY = new Set(["MISSING_BANK", "BAD_BANK_FORMAT", "BANK_UNVERIFIED"]);

export function answersFor(code: string, clearableBy: "client" | "bureau"): ClientAnswer[] {
  if (BUREAU_ONLY.has(code)) return [];
  return BY_CODE[code] ?? (clearableBy === "client" ? [{ label: "This is correct", effect: "answer" }, RESEND] : [RESEND]);
}

/** Codes the client must deal with even though only the bureau can sign them off (we can't legally pay below minimum wage). */
const CLIENT_MUST_FIX = new Set(["NMW_BREACH"]);

/**
 * Is this item still waiting on the client? Used to lock "Send to the bureau" on screen and on the server.
 * Bureau items that only need a details form (new starter, date of birth) count until the client has filled them in.
 */
export function waitingOnClient(i: { status: string; severity: string; clearableBy: "client" | "bureau"; code: string; clientAnswer?: string | null }): boolean {
  if (i.status !== "open" || i.severity === "info") return false;
  if (i.clearableBy === "client") return true;
  if (CLIENT_MUST_FIX.has(i.code)) return true;
  return answersFor(i.code, i.clearableBy).some((a) => a.form) && !i.clientAnswer;
}
