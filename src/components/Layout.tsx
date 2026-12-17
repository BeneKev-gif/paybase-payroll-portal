"use client";

import { useEffect, useState, type ReactNode } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useSession } from "@/lib/session";
import { BUREAU_NAME } from "@/lib/brand";
import { api } from "@/lib/api";

export function Logo({ dark }: { dark?: boolean }) {
  return (
    <div className="flex items-center gap-2.5">
      <div className={`flex h-8 w-8 items-center justify-center rounded-[9px] font-bold text-white ${dark ? "bg-brand-500" : "bg-brand-600"}`}>P</div>
      <span className={`text-[17px] font-bold ${dark ? "text-white" : "text-ink"}`}>Paybase</span>
    </div>
  );
}

/** Two looks on one system: a light header for clients, a dark one for bureau staff, so nobody mistakes which side they are on. */
/** A menu link that is highlighted on its own page (and, unless `end`, on the pages below it). */
function NavLink({ href, end, className, children }: { href: string; end?: boolean; className: (s: { isActive: boolean }) => string; children: ReactNode }) {
  const path = usePathname();
  const isActive = path === href || (!end && path.startsWith(href.endsWith("/") ? href : `${href}/`));
  return <Link href={href} className={className({ isActive })}>{children}</Link>;
}

export function Layout({ children }: { children: ReactNode }) {
  const { user, setUser } = useSession();
  const router = useRouter();
  const staff = user?.role === "staff";
  const [clientName, setClientName] = useState("");
  const [unread, setUnread] = useState(0);
  useEffect(() => {
    if (user?.role === "client" && user.clientId) {
      api(`/clients/${user.clientId}`).then((c) => setClientName(c.name));
      api(`/clients/${user.clientId}/messages`).then((ms: any[]) => { const last = ms[ms.length - 1]; setUnread(last && last.authorRole === "staff" ? 1 : 0); });
    }
  }, [user]);
  const signOut = async () => { await api("/logout", { json: {} }); setUser(null); router.push("/login"); };
  const link = ({ isActive }: { isActive: boolean }) =>
    staff
      ? `rounded-lg px-3 py-2.5 text-sm ${isActive ? "bg-white/15 font-semibold text-white" : "text-teal-100/80 hover:text-white"}`
      : `rounded-lg px-3 py-2.5 text-sm ${isActive ? "bg-brand-50 font-semibold text-brand-600" : "text-slate-700 hover:bg-slate-100"}`;
  const cid = user?.clientId;
  return (
    <div className={staff ? "theme-staff min-h-screen" : "min-h-screen"}>
      <header className={staff ? "bg-[#0b2a28]" : "border-b border-slate-200 bg-white"}>
        <div className="mx-auto flex max-w-[1240px] flex-wrap items-center gap-6 px-6 py-3.5">
          <div className="flex items-center gap-3">
            <Logo dark={staff} />
            {!staff && user?.payrolls && user.payrolls.length > 1 ? (
              <select className="rounded-lg border border-slate-200 bg-white px-2 py-1.5 text-sm text-slate-700" value={user.clientId ?? ""} title="Your payrolls"
                onChange={async (e) => { const u = await api("/switch-payroll", { json: { clientId: e.target.value } }); setUser(u); router.push("/"); }}>
                {user.payrolls.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
              </select>
            ) : <span className={`border-l pl-3 text-sm ${staff ? "border-white/20 text-teal-100/80" : "border-slate-200 text-slate-600"}`}>{staff ? (BUREAU_NAME || "Payroll bureau") : clientName}</span>}
          </div>
          <nav className="flex flex-grow flex-wrap gap-1">
            <NavLink href="/" end className={link}>{staff ? "Today" : "Home"}</NavLink>
            {staff && <NavLink href="/clients" end className={link}>Clients</NavLink>}
            {!staff && cid && (
              <>
                <NavLink href={`/clients/${cid}/runs`} className={link}>Pay history</NavLink>
                <NavLink href={`/clients/${cid}/employees`} className={link}>People</NavLink>
                <NavLink href={`/clients/${cid}/messages`} className={link}>Messages{unread > 0 && <span className="ml-1.5 rounded-full bg-brand-600 px-1.5 text-xs text-white">{unread}</span>}</NavLink>
                <NavLink href={`/clients/${cid}/invoices`} className={link}>Documents and invoices</NavLink>
              </>
            )}
          </nav>
          <div className="flex items-center gap-3">
            <span className={`text-sm ${staff ? "text-teal-50" : "text-slate-700"}`}>{user?.name}</span>
            <button className={staff ? "rounded-lg px-3 py-2 text-sm text-teal-100/80 hover:text-white" : "btn-ghost"} onClick={signOut}>Sign out</button>
          </div>
        </div>
      </header>
      <main className="mx-auto max-w-[1240px] px-6 py-8">{children}</main>
    </div>
  );
}
