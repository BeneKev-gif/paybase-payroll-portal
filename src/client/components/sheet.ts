import readExcel from "read-excel-file/browser";
import Papa from "papaparse";

export type Cell = string | number | boolean | Date | null;
export interface ParsedWorkbook { sheets: { name: string; data: Cell[][] }[] }

/** Reads .xlsx or .csv in the browser. The file is also sent to the server so the original is kept. */
export async function readWorkbook(file: File): Promise<ParsedWorkbook> {
  if (/\.csv$/i.test(file.name)) {
    const buf = await file.arrayBuffer();
    let text = new TextDecoder("utf-8", { fatal: false }).decode(buf);
    if (text.includes("�")) text = new TextDecoder("windows-1252").decode(buf); // old Excel CSV exports
    const parsed = Papa.parse<string[]>(text.trim(), { skipEmptyLines: false });
    return { sheets: [{ name: file.name, data: parsed.data.map((r) => r.map((c) => { const n = Number(c); return c.trim() !== "" && Number.isFinite(n) ? n : c; })) }] };
  }
  const sheets = await readExcel(file);
  return { sheets: sheets.map((s: { sheet: string; data: unknown[][] }) => ({ name: s.sheet, data: s.data.map((r) => r.map((c) => (c instanceof Date ? c.toISOString().slice(0, 10) : (c as Cell)))) })) };
}
