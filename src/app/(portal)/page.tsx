"use client";

import { useSession } from "@/lib/session";
import { StaffToday } from "@/screens/staff/StaffToday";
import { ClientHome } from "@/screens/ClientHome";

/** Staff land on today's work; clients on their own home page. */
export default function HomePage() {
  const { user } = useSession();
  return user?.role === "staff" ? <StaffToday /> : <ClientHome />;
}
