import { readStarterChecklist, type PdfField, type PdfText, type StarterChecklist } from "@/lib/engine/starterChecklist";

/** The bits of a pdf.js document this file uses (so it can be tested with pdf.js in Node too). */
interface PdfDoc {
  numPages: number;
  getPage(n: number): Promise<{
    getAnnotations(): Promise<any[]>;
    getTextContent(): Promise<{ items: any[] }>;
  }>;
}

export async function extractFormAndText(doc: PdfDoc): Promise<{ fields: PdfField[]; text: PdfText[] }> {
  const fields: PdfField[] = [], text: PdfText[] = [];
  for (let p = 1; p <= doc.numPages; p++) {
    const page = await doc.getPage(p);
    for (const a of await page.getAnnotations()) {
      if (a.subtype !== "Widget" || !a.rect) continue;
      const checkbox = a.fieldType === "Btn" && (a.checkBox || a.radioButton);
      if (a.fieldType !== "Tx" && !checkbox) continue;
      const value = checkbox ? (a.radioButton ? a.fieldValue === a.buttonValue : a.fieldValue) : a.fieldValue;
      fields.push({ page: p, name: String(a.fieldName ?? ""), value: value ?? null, rect: a.rect as [number, number, number, number], checkbox });
    }
    for (const it of (await page.getTextContent()).items) {
      if (typeof it.str === "string" && it.str.trim()) text.push({ page: p, str: it.str, x: it.transform[4], y: it.transform[5], width: it.width });
    }
  }
  return { fields, text };
}

export type StarterRead = { ok: true; checklist: StarterChecklist } | { ok: false; reason: string };

/** Open a starter checklist PDF in the browser. Nothing leaves the browser here. */
export async function readStarterPdf(file: File): Promise<StarterRead> {
  if (!/\.pdf$/i.test(file.name) && file.type !== "application/pdf") return { ok: false, reason: "That isn't a PDF." };
  if (file.size > 15 * 1024 * 1024) return { ok: false, reason: "That PDF is over 15 MB." };
  // pdf.js is large, so it only loads when someone drops a checklist.
  const pdfjs = await import("pdfjs-dist");
  const workerUrl = new URL("pdfjs-dist/build/pdf.worker.min.mjs", import.meta.url).toString();
  pdfjs.GlobalWorkerOptions.workerSrc = workerUrl;
  let doc: PdfDoc;
  try {
    doc = await pdfjs.getDocument({ data: new Uint8Array(await file.arrayBuffer()), verbosity: 0 }).promise;
  } catch {
    return { ok: false, reason: "We couldn't open that PDF. It may be damaged or password protected." };
  }
  const { fields, text } = await extractFormAndText(doc);
  const all = text.map((t) => t.str).join(" ");
  if (!/starter\s*checklist|employee\s*statement/i.test(all)) return { ok: false, reason: "This doesn't look like an HMRC starter checklist." };
  if (!fields.some((f) => !f.checkbox && typeof f.value === "string" && f.value.trim()))
    return { ok: false, reason: "This checklist was printed and filled in by hand, or scanned, so there's nothing for us to read. Type the details in below." };
  return { ok: true, checklist: readStarterChecklist(fields, text) };
}
