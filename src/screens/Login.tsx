"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { api } from "@/lib/api";
import { useSession, type User } from "@/lib/session";
import { Logo } from "@/components/Layout";

export function Login() {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [err, setErr] = useState("");
  const { setUser } = useSession();
  const router = useRouter();
  return (
    <div className="grid min-h-screen lg:grid-cols-2">
      <div className="hidden flex-col justify-between bg-gradient-to-br from-ink via-[#13294f] to-brand-700 p-12 text-white lg:flex">
        <Logo />
        <div>
          <h1 className="text-4xl font-bold leading-tight">Payroll, checked before it's run.</h1>
          <p className="mt-4 max-w-md text-white/70">Upload your hours, fix anything we flag, and follow every step through to payday. Minimum wage, missing details and holiday pay are checked automatically.</p>
        </div>
        <p className="text-xs text-white/50">Your data is encrypted and stored in the UK and EU.</p>
      </div>
      <div className="flex items-center justify-center p-8">
        <form className="w-full max-w-sm space-y-4" onSubmit={async (e) => {
          e.preventDefault(); setErr("");
          try { const u = await api<User>("/login", { json: { email, password } }); setUser(u); router.push("/"); } catch (e) { setErr((e as Error).message); }
        }}>
          <div className="lg:hidden"><Logo /></div>
          <h2 className="text-2xl font-semibold">Sign in</h2>
          <div><label className="label">Email</label><input className="input" type="email" value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="username" required /></div>
          <div><label className="label">Password</label><input className="input" type="password" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="current-password" required /></div>
          {err && <p className="text-sm text-rose-600">{err}</p>}
          <button className="btn-primary w-full">Sign in</button>
        </form>
      </div>
    </div>
  );
}
