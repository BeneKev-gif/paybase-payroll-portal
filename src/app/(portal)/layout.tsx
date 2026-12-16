"use client";

import { useEffect, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { useSession } from "@/lib/session";
import { Layout } from "@/components/Layout";

/** Every page except sign-in: needs a signed-in user, and shows the staff or client header. */
export default function PortalLayout({ children }: { children: ReactNode }) {
  const { user, loading } = useSession();
  const router = useRouter();
  useEffect(() => { if (!loading && !user) router.replace("/login"); }, [loading, user, router]);
  if (loading || !user) return <div className="flex h-screen items-center justify-center text-slate-400">Loading…</div>;
  return <Layout>{children}</Layout>;
}
