/**
 * Regression test against real client sample files. The files are NOT in the repository (they contain personal data).
 * Run with: PAYBASE_SAMPLES=/path/to/folder npm test
 * Expects: payroll.xlsx (client fortnightly data) and sage.csv (the bureau's hand-made import for the same period).
 */
import { describe, expect, it } from "vitest";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import readXlsx from "read-excel-file/node";
import { applyMapping, buildSageLines, parseSageCsv, BEAST_PRESET } from "../src/engine";

const dir = process.env.PAYBASE_SAMPLES;
const run = dir && existsSync(join(dir, "payroll.xlsx")) ? describe : describe.skip;

run("Beast sample regression", () => {
  it("reproduces the hand-made Sage import line for line", async () => {
    const sheets = await readXlsx(readFileSync(join(dir!, "payroll.xlsx")));
    const { lines } = applyMapping(sheets[0].data as never, BEAST_PRESET.mapping);
    const ours = buildSageLines(lines, BEAST_PRESET).map((l) => `${l.employeeRef}|${l.paymentRef}|${l.hours}|${l.rate}`).sort();
    const theirs = parseSageCsv(readFileSync(join(dir!, "sage.csv"), "latin1")).map((l) => `${l.employeeRef}|${l.paymentRef}|${l.hours}|${l.rate}`).sort();
    expect(ours).toEqual(theirs);
  });
});
