import { useEffect, useState } from "react";
import { api } from "./api/client";
import { Shell, type PageKey } from "./components/Shell";
import { Login } from "./pages/Login";
import { Dashboard } from "./pages/Dashboard";
import { ConsultaCnpj } from "./pages/ConsultaCnpj";
import { NadaConsta } from "./pages/NadaConsta";
import { ProcessamentoLote } from "./pages/ProcessamentoLote";
import { DetalhesCnpj } from "./pages/DetalhesCnpj";
import { Auditoria } from "./pages/Auditoria";
import { Saneamento } from "./pages/Saneamento";
import { Curadoria } from "./pages/Curadoria";
import { Feedback } from "./pages/Feedback";
import { Sobre } from "./pages/Sobre";
import { PublicCertidoesPage } from "./pages/PublicCertidoes";
import type { CnpjResult, User } from "./types";
import "./styles/global.css";

// Rotas publicas (sem login): apenas a pagina de emissao de certidoes.
// As areas administrativas continuam atras do gate de autenticacao abaixo.
const PUBLIC_PATHS = ["/emissao-certidoes", "/certidoes", "/certidoes/pj"];

function isPublicPath(pathname: string): boolean {
  return PUBLIC_PATHS.some((path) => pathname === path || pathname === `${path}/`);
}

export default function App() {
  if (isPublicPath(window.location.pathname)) {
    return <PublicCertidoesPage />;
  }
  return <AuthenticatedApp />;
}

function AuthenticatedApp() {
  const [user, setUser] = useState<User | null>(null);
  const [activePage, setActivePage] = useState<PageKey>("dashboard");
  const [dashboard, setDashboard] = useState<any>(null);
  const [lastResult, setLastResult] = useState<CnpjResult | null>(null);
  const [loadingDashboard, setLoadingDashboard] = useState(false);
  const [booting, setBooting] = useState(true);

  async function loadMe() {
    try {
      const result = await api<{ user: User | null }>("/api/auth/me");
      setUser(result.user);
    } finally {
      setBooting(false);
    }
  }

  async function loadDashboard() {
    setLoadingDashboard(true);
    try {
      const data = await api<any>("/api/dashboard");
      setDashboard(data);
    } finally {
      setLoadingDashboard(false);
    }
  }

  async function logout() {
    await api("/api/auth/logout", { method: "POST", body: "{}" });
    setUser(null);
    setDashboard(null);
    setLastResult(null);
  }

  useEffect(() => {
    void loadMe();
  }, []);

  useEffect(() => {
    if (user) void loadDashboard();
  }, [user]);

  if (booting) return <div className="loading-screen">Carregando...</div>;
  if (!user) return <Login onLogin={setUser} />;

  const sqlOk = Boolean(dashboard?.sqlServer?.ok);
  const demoMode = Boolean(dashboard?.demoMode);

  return (
    <Shell
      user={user}
      activePage={activePage}
      demoMode={demoMode}
      sqlOk={sqlOk}
      onNavigate={setActivePage}
      onLogout={() => void logout()}
    >
      {activePage === "dashboard" && <Dashboard data={dashboard} loading={loadingDashboard} onRefresh={() => void loadDashboard()} />}
      {activePage === "consulta" && (
        <ConsultaCnpj
          onResult={(result) => {
            setLastResult(result);
            setActivePage("consulta");
          }}
        />
      )}
      {activePage === "detalhes" && <DetalhesCnpj result={lastResult} />}
      {activePage === "lote" && <ProcessamentoLote />}
      {activePage === "nada-consta" && <NadaConsta />}
      {activePage === "auditoria" && <Auditoria />}
      {activePage === "saneamento" && <Saneamento />}
      {activePage === "curadoria" && <Curadoria />}
      {activePage === "feedback" && <Feedback />}
      {activePage === "sobre" && <Sobre />}
    </Shell>
  );
}
