"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { api } from "@/lib/api";
import { useSession } from "@/lib/session";
import { payWhen, timeLeft } from "@/components/journey";

interface Item { bucket: "needs_you" | "waiting" | "on_track"; kind: string; clientId: string; clientName: string; runId?: string; label?: string; payDate?: string; reason: string; due?: string | null; action: string; urgent?: boolean }

/** Bureau "Today": work by exception. Only what needs a person is loud; everything on track is a quiet list. */
export function StaffToday() {
  const { user } = useSession();
  const [items, setItems] = useState<Item[] | null>(null);
  useEffect(() => { api<{ items: Item[] }>("/work").then((r) => setItems(r.items)); }, []);
  if (!items) return null;
  const needs = items.filter((i) => i.bucket === "needs_you");
  const waiting = items.filter((i) => i.bucket === "waiting");
  const onTrack = items.filter((i) => i.bucket === "on_track");
  const in3 = new Date(Date.now() + 3 * 86400000).toISOString().slice(0, 10);
  const payingSoon = new Set(items.filter((i) => i.kind === "run" && i.bucket !== "on_track" && i.payDate && i.payDate <= in3).map((i) => i.runId)).size;
  const href = (i: Item) => (i.kind === "message" ? `/clients/${i.clientId}/messages` : i.kind === "setup" ? `/clients/${i.clientId}/setup` : `/runs/${i.runId}`);
  return (
    <div className="space-y-6">
      <div>
        <div className="eyebrow">{new Date().toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "long" })}</div>
        <h1 className="mt-1 text-[28px] font-bold tracking-tight">{needs.length ? `${needs.length} thing${needs.length > 1 ? "s" : ""} need${needs.length > 1 ? "" : "s"} you today` : `All clear, ${user?.name.split(" ")[0]}`}</h1>
        <p className="mt-1 text-slate-500">{items.filter((i) => i.kind === "run" && i.bucket !== "on_track").length} payrolls in progress · {payingSoon} pay day{payingSoon === 1 ? "" : "s"} in the next 3 days</p>
      </div>
      <div className="grid gap-5 lg:grid-cols-3">
        <Column title="Needs you" count={needs.length} tone="brand">
          {needs.length === 0 && <p className="px-1 text-sm text-slate-500">Nothing needs you. Good.</p>}
          {needs.map((i, k) => (
            <Link key={k} href={href(i)} className={`card block p-4 transition hover:border-brand-300 ${i.urgent ? "border-2 border-rose-300" : ""}`}>
              <div className="flex items-center justify-between gap-2"><span className="font-semibold">{i.clientName}</span>{i.payDate && <span className={`text-xs font-semibold ${i.urgent ? "text-rose-700" : "text-slate-500"}`}>{payWhen(i.payDate, i.bucket === "on_track")}</span>}</div>
              {i.label && <div className="text-xs text-slate-500">{i.label}</div>}
              <p className="mt-2 text-sm text-slate-700">{i.reason}</p>
              <span className="btn-primary mt-3 inline-flex">{i.action}</span>
            </Link>
          ))}
        </Column>
        <Column title="Waiting on client" count={waiting.length} tone="amber">
          {waiting.length === 0 && <p className="px-1 text-sm text-slate-500">No one to chase.</p>}
          {waiting.map((i, k) => {
            const overdue = i.due && new Date(i.due) < new Date();
            return (
              <Link key={k} href={href(i)} className="card block p-4 transition hover:border-brand-300">
                <div className="flex items-center justify-between gap-2"><span className="font-semibold">{i.clientName}</span>{i.due && <span className={`text-xs font-semibold ${overdue ? "text-rose-700" : "text-amber-700"}`}>Due {timeLeft(i.due)}</span>}</div>
                <p className="mt-1.5 text-sm text-slate-600">{i.reason}</p>
                <div className="mt-1 text-xs text-slate-500">{i.label} · {payWhen(i.payDate)}</div>
              </Link>
            );
          })}
        </Column>
        <Column title="On track, nothing to do" count={onTrack.length} tone="slate">
          <div className="card divide-y divide-slate-100">
            {onTrack.length === 0 && <p className="p-4 text-sm text-slate-500">Nothing here yet.</p>}
            {onTrack.map((i, k) => (
              <Link key={k} href={href(i)} className="flex items-center justify-between gap-2 px-4 py-3 text-sm hover:bg-slate-50"><span className="font-medium">{i.clientName}</span><span className="text-slate-500">{i.reason}</span></Link>
            ))}
          </div>
        </Column>
      </div>
      <p className="text-sm text-slate-500">Looking for a client? <Link href="/clients" className="font-semibold text-brand-600">All clients</Link> · New client? <Link href="/clients?new=1" className="font-semibold text-brand-600">Set one up</Link></p>
    </div>
  );
}

function Column({ title, count, tone, children }: { title: string; count: number; tone: "brand" | "amber" | "slate"; children: React.ReactNode }) {
  const c = { brand: "bg-brand-600 text-white", amber: "bg-amber-100 text-amber-800", slate: "bg-slate-200 text-slate-700" }[tone];
  return (
    <section className="space-y-3">
      <h2 className="flex items-center gap-2 px-1 text-sm font-semibold text-slate-700">{title}<span className={`rounded-full px-2 py-0.5 text-xs ${c}`}>{count}</span></h2>
      {children}
    </section>
  );
}
