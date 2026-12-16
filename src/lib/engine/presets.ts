import type { ClientConfig } from "./types";

/** The mapping inferred from the Beast sample files. It reproduces the bureau's hand-made WK33 import exactly. */
export const BEAST_PRESET: ClientConfig = {
  clientName: "Beast",
  payFrequency: "fortnightly",
  maxHoursPerPeriod: 120,
  holidayRule: { type: "accrual", percent: 12.07, rate: "atLeastBasicRate", includeTronc: false }, // Kevin 2026-12-07: 12.07% accrual on hours worked, paid at the hourly rate, tronc excluded.
  mapping: {
    columns: {
      employeeRef: "Employee No:", forename: "Employee Name:", surname: "Surname:", comment: "Comments",
      basicHours: "Basic Hours", basicRate: "Basic Hourly Rate", holidayHours: "Holiday hours", holidayRate: "Holiday Hourly Rate",
      tronc: "Gross Tronc", tips: "CC Tips", ssp: "SSP", total: "Total",
    },
    siteRules: [
      { contains: "MADDOX", site: "Maddox" },
      { contains: "CITY", site: "City" },
      { contains: "MULTIPLE ROLES", site: "Second role" },
    ],
    defaultSite: "Main",
  },
  paymentRefs: {
    Main: { basicHours: 1, holidayHours: 2, tronc: 3, tips: 4 },
    Maddox: { basicHours: 5, tronc: 9, tips: 13 },
    City: { basicHours: 7, tronc: 10, holidayHours: 19 },
    "Second role": { basicHours: 15, tronc: 17 },
  },
};
