"use client";

import { useEffect, useRef, useState } from "react";
import { STATEMENT_TAX, type StarterChecklist } from "@/lib/engine/starterChecklist";
import { Dropzone } from "./journey";
import { readStarterPdf } from "./starterPdf";

const dmy = (iso: string | null | undefined) => (iso ? iso.split("-").reverse().join("/") : "–");

export function loanText(c: Pick<StarterChecklist, "studentLoanExempt" | "loanPlans">, fromSheet = false) {
  if (c.studentLoanExempt === true) return fromSheet ? "No deductions" : "No deductions (they ticked Yes on question 9)";
  if (c.studentLoanExempt === null && fromSheet) return "Not in the sheet";
  if (c.studentLoanExempt === false) return c.loanPlans.length ? `Deduct: ${c.loanPlans.join(" and ")}` : "Has a loan, but no plan ticked";
  return "Not answered";
}

/** Drop a starter checklist PDF; it is read in the browser and nothing is sent anywhere until the form is saved. */
export function ChecklistDrop({ onRead, compact }: { onRead: (file: File, c: StarterChecklist) => void; compact?: boolean }) {
  const [state, setState] = useState<"idle" | "reading">("idle");
  const [err, setErr] = useState("");
  const take = async (files: File[]) => {
    setErr(""); setState("reading");
    try {
      const r = await readStarterPdf(files[0]);
      if (r.ok) onRead(files[0], r.checklist); else setErr(r.reason);
    } catch {
      setErr("Something went wrong reading that PDF. Type the details in instead.");
    } finally { setState("idle"); }
  };
  return (
    <div>
      {state === "reading" ? (
        <div className="rounded-2xl border-2 border-dashed border-brand-300 bg-brand-50/40 px-6 py-6 text-center text-sm text-slate-600">Reading the checklist…</div>
      ) : (
        <Dropzone accept="application/pdf,.pdf" onFiles={take} title={compact ? "Drop their HMRC starter checklist" : "Have their HMRC starter checklist? Drop the PDF here"} hint="We'll fill the details in for you to check. Forms filled in on a computer only; handwritten or scanned ones need typing." />
      )}
      {err && <p className="mt-2 rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-800">{err}</p>}
    </div>
  );
}

/** The answers that aren't plain form fields: shown for a person to check against the PDF. */
export function ChecklistAnswers({ c, fromSheet }: { c: StarterChecklist; fromSheet?: boolean }) {
  const rows: [string, string][] = [
    ["Statement", c.statement ? `${c.statement}. ${STATEMENT_TAX[c.statement]}` : fromSheet ? "Not in the sheet" : "None ticked"],
    ["Student loan", loanText(c, fromSheet)],
    ["Gender", c.gender ?? (fromSheet ? "Not in the sheet" : "Not ticked")],
    ["Address", [...c.address, c.postcode, c.country].filter(Boolean).join(", ") || "–"],
    ...(fromSheet ? [] : [["Declaration", c.declarationTicked ? `Ticked${c.declarationName ? `, signed ${c.declarationName}` : ""}${c.declarationDate ? ` on ${dmy(c.declarationDate)}` : ""}` : "Not ticked"] as [string, string]]),
  ];
  return (
    <div className="rounded-xl border border-slate-200 bg-slate-50/60 p-4 text-sm">
      <dl className="grid gap-x-4 gap-y-2 sm:grid-cols-[120px_1fr]">
        {rows.map(([k, v]) => <div key={k} className="contents"><dt className="text-slate-500">{k}</dt><dd className="font-medium text-ink">{v}</dd></div>)}
      </dl>
      {c.warnings.length > 0 && (
        <ul className="mt-3 space-y-1 rounded-lg bg-amber-50 px-3 py-2 text-amber-900">
          {c.warnings.map((w) => <li key={w}>⚠ {w}</li>)}
        </ul>
      )}
    </div>
  );
}

/** Shows a PDF's pages as images, using the same pdf.js that reads the form. */
export function PdfPages({ src, file }: { src?: string; file?: File }) {
  const box = useRef<HTMLDivElement>(null);
  const [err, setErr] = useState("");
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const pdfjs = await import("pdfjs-dist");
        pdfjs.GlobalWorkerOptions.workerSrc = new URL("pdfjs-dist/build/pdf.worker.min.mjs", import.meta.url).toString();
        const data = file ? await file.arrayBuffer() : await (await fetch(src!, { credentials: "same-origin" })).arrayBuffer();
        const doc = await pdfjs.getDocument({ data: new Uint8Array(data), verbosity: 0 }).promise;
        if (cancelled || !box.current) return;
        box.current.innerHTML = "";
        for (let p = 1; p <= doc.numPages; p++) {
          const page = await doc.getPage(p);
          const vp = page.getViewport({ scale: 1.6 });
          const canvas = document.createElement("canvas");
          canvas.width = vp.width; canvas.height = vp.height;
          canvas.className = "mb-3 w-full rounded-lg border border-slate-200 bg-white shadow-sm";
          await page.render({ canvas, canvasContext: canvas.getContext("2d")!, viewport: vp }).promise;
          if (cancelled) return;
          box.current?.appendChild(canvas);
        }
      } catch { if (!cancelled) setErr("Couldn't show the PDF."); }
    })();
    return () => { cancelled = true; };
  }, [src, file]);
  return <div>{err ? <p className="text-sm text-rose-600">{err}</p> : null}<div ref={box}><p className="text-sm text-slate-500">Loading the checklist…</p></div></div>;
}
