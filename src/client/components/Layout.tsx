import { NavLink, Outlet, useNavigate } from "react-router";
import { useSession } from "../session";
import { api } from "../api";

export function Logo() {
  return (
    <div className="flex items-center gap-2">
      <div className="flex h-8 w-8 items-center justify-center rounded-xl bg-gradient-to-br from-brand-500 to-indigo-600 text-sm font-black text-white shadow">P</div>
      <span className="text-lg font-bold tracking-tight text-ink">Paybase</span>
    </div>
  );
}

export function Layout() {
  const { user, setUser } = useSession();
  const nav = useNavigate();
  const link = ({ isActive }: { isActive: boolean }) => `rounded-lg px-3 py-2 text-sm font-medium ${isActive ? "bg-brand-50 text-brand-700" : "text-slate-600 hover:bg-slate-100"}`;
  return (
    <div className="min-h-screen">
      <header className="sticky top-0 z-40 border-b border-slate-200 bg-white/80 backdrop-blur">
        <div className="mx-auto flex max-w-7xl items-center justify-between px-6 py-3">
          <div className="flex items-center gap-8">
            <Logo />
            <nav className="flex gap-1">
              <NavLink to="/" end className={link}>{user?.role === "staff" ? "Dashboard" : "Home"}</NavLink>
              {user?.role === "client" && user.clientId && (
                <>
                  <NavLink to={`/clients/${user.clientId}/messages`} className={link}>Messages</NavLink>
                  <NavLink to={`/clients/${user.clientId}/invoices`} className={link}>Invoices</NavLink>
                  <NavLink to={`/clients/${user.clientId}/employees`} className={link}>Employees</NavLink>
                </>
              )}
            </nav>
          </div>
          <div className="flex items-center gap-3">
            <div className="text-right">
              <div className="text-sm font-semibold">{user?.name}</div>
              <div className="text-xs text-slate-500">{user?.role === "staff" ? "Bureau staff" : "Client"}</div>
            </div>
            <button className="btn-ghost" onClick={async () => { await api("/logout", { json: {} }); setUser(null); nav("/login"); }}>Sign out</button>
          </div>
        </div>
      </header>
      <main className="mx-auto max-w-7xl px-6 py-8"><Outlet /></main>
    </div>
  );
}
