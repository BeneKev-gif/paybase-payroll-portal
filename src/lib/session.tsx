"use client";

import { createContext, useContext, useEffect, useState, type ReactNode } from "react";
import { api } from "./api";

export interface User { id: string; name: string; email: string; role: "staff" | "client"; clientId: string | null; payrolls?: { id: string; name: string }[] }
const Ctx = createContext<{ user: User | null; loading: boolean; setUser: (u: User | null) => void }>({ user: null, loading: true, setUser: () => {} });

export function SessionProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [loading, setLoading] = useState(true);
  useEffect(() => { api<User>("/me").then(setUser).catch(() => setUser(null)).finally(() => setLoading(false)); }, []);
  return <Ctx.Provider value={{ user, loading, setUser }}>{children}</Ctx.Provider>;
}
export const useSession = () => useContext(Ctx);
