"use client";

import { useEffect, useState } from "react";
import { useParams } from "next/navigation";
import { api } from "@/lib/api";
import { useSession } from "@/lib/session";
import { ClientRun } from "@/screens/client/ClientRun";
import { StaffRun } from "@/screens/staff/StaffRun";

/** One URL per pay run; clients and bureau staff each get their own journey on it. */
export function RunPage() {
  const { id } = useParams<{ id: string }>();
  const { user } = useSession();
  const [d, setD] = useState<any>(null);
  const load = async () => { setD(await api(`/runs/${id}`)); };
  useEffect(() => { load(); }, [id]);
  if (!d) return null;
  return user?.role === "staff" ? <StaffRun d={d} reload={load} /> : <ClientRun d={d} reload={load} />;
}
