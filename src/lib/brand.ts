/**
 * The one place the bureau's name is set. Left neutral until Kevin chooses what clients should see; set
 * NEXT_PUBLIC_BUREAU_NAME at build time (or change the default here) to show a name.
 */
export const BUREAU_NAME: string = (process.env.NEXT_PUBLIC_BUREAU_NAME as string | undefined)?.trim() || "";
/** "your payroll team", or the bureau's name once set. */
export const bureau = (capital = false) => BUREAU_NAME || (capital ? "Your payroll team" : "your payroll team");
