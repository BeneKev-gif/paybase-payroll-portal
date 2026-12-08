import { useEffect, useState } from "react";
import { useParams } from "react-router";
import { api } from "../api";
import { useSession } from "../session";
import { ClientRun } from "./client/ClientRun";
import { StaffRun } from "./staff/StaffRun";

/** One URL per pay run; clients and bureau staff each get their own journey on it. */
export function RunPage() {
  const { id } = useParams();
  const { user } = useSession();
  const [d, setD] = useState<any>(null);
  const load = async () => { setD(await api(`/runs/${id}`)); };
  useEffect(() => { load(); }, [id]);
  if (!d) return null;
  return user?.role === "staff" ? <StaffRun d={d} reload={load} /> : <ClientRun d={d} reload={load} />;
}
