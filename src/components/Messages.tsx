"use client";

import { useEffect, useRef, useState } from "react";
import { api, dateTime } from "@/lib/api";
import { useSession } from "@/lib/session";

export function Messages({ clientId, runId }: { clientId: string; runId?: string }) {
  const { user } = useSession();
  const [msgs, setMsgs] = useState<any[]>([]);
  const [body, setBody] = useState("");
  const [asRequest, setAsRequest] = useState(false);
  const end = useRef<HTMLDivElement>(null);
  const load = () => api(`/clients/${clientId}/messages${runId ? `?runId=${runId}` : ""}`).then(setMsgs);
  useEffect(() => { load(); }, [clientId, runId]);
  useEffect(() => { end.current?.scrollIntoView({ block: "nearest" }); }, [msgs.length]);
  const send = async () => {
    if (!body.trim()) return;
    await api(`/clients/${clientId}/messages`, { json: { body, payRunId: runId ?? null, kind: asRequest ? "request" : "message" } });
    setBody(""); setAsRequest(false); load();
  };
  return (
    <div className="card flex h-[520px] flex-col">
      <div className="border-b border-slate-100 px-5 py-3 font-semibold">Messages{runId ? " about this payroll" : ""}</div>
      <div className="flex-1 space-y-3 overflow-y-auto p-5">
        {msgs.length === 0 && <p className="text-center text-sm text-slate-400">No messages yet.</p>}
        {msgs.map((m) => {
          const mine = m.authorRole === user?.role;
          return (
            <div key={m.id} className={`flex ${mine ? "justify-end" : "justify-start"}`}>
              <div className={`max-w-[80%] rounded-2xl px-4 py-2 text-sm ${m.kind === "request" ? "bg-amber-50 ring-1 ring-amber-200" : mine ? "bg-brand-600 text-white" : "bg-slate-100"}`}>
                {m.kind === "request" && <div className="mb-1 text-[11px] font-bold uppercase tracking-wide text-amber-700">Request {m.requestDone ? "· done" : ""}</div>}
                <div className="whitespace-pre-wrap">{m.body}</div>
                <div className={`mt-1 text-[11px] ${mine && m.kind !== "request" ? "text-white/70" : "text-slate-500"}`}>{m.authorName} · {dateTime(m.createdAt)}</div>
                {m.kind === "request" && !m.requestDone && <button className="mt-2 text-xs font-semibold text-amber-800 underline" onClick={async () => { await api(`/messages/${m.id}/done`, { json: {} }); load(); }}>Mark as done</button>}
              </div>
            </div>
          );
        })}
        <div ref={end} />
      </div>
      <div className="border-t border-slate-100 p-3">
        <div className="flex gap-2">
          <input className="input" placeholder="Write a message…" value={body} onChange={(e) => setBody(e.target.value)} onKeyDown={(e) => e.key === "Enter" && send()} />
          <button className="btn-primary" onClick={send}>Send</button>
        </div>
        {user?.role === "staff" && <label className="mt-2 flex items-center gap-2 text-xs text-slate-600"><input type="checkbox" checked={asRequest} onChange={(e) => setAsRequest(e.target.checked)} />Send as a request for information (the client sees it as a to-do)</label>}
      </div>
    </div>
  );
}
