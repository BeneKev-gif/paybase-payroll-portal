import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { BrowserRouter, Navigate, Route, Routes } from "react-router";
import "./index.css";
import { SessionProvider, useSession } from "./session";
import { Layout } from "./components/Layout";
import { Login } from "./pages/Login";
import { StaffDashboard } from "./pages/StaffDashboard";
import { ClientPage } from "./pages/ClientPage";
import { RunPage } from "./pages/RunPage";
import { ClientHome } from "./pages/ClientHome";
import { StaffToday } from "./pages/staff/StaffToday";

function Protected() {
  const { user, loading } = useSession();
  if (loading) return <div className="flex h-screen items-center justify-center text-slate-400">Loading…</div>;
  if (!user) return <Navigate to="/login" replace />;
  return <Layout />;
}

function Home() {
  const { user } = useSession();
  return user?.role === "staff" ? <StaffToday /> : <ClientHome />;
}

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <SessionProvider>
      <BrowserRouter>
        <Routes>
          <Route path="/login" element={<Login />} />
          <Route element={<Protected />}>
            <Route path="/" element={<Home />} />
            <Route path="/clients" element={<StaffDashboard />} />
            <Route path="/clients/:id" element={<ClientPage />} />
            <Route path="/clients/:id/:tab" element={<ClientPage />} />
            <Route path="/runs/:id" element={<RunPage />} />
          </Route>
        </Routes>
      </BrowserRouter>
    </SessionProvider>
  </StrictMode>,
);
