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
import { Consolidacao } from "./pages/Consolidacao";
import { CasosCertidao } from "./pages/CasosCertidao";
import { EmissaoCnpj } from "./pages/EmissaoCnpj";
import { Indicadores } from "./pages/Indicadores";
import { Provisionamento } from "./pages/Provisionamento";
import { TrocarSenha } from "./pages/TrocarSenha";
import { Feedback } from "./pages/Feedback";
import { Sobre } from "./pages/Sobre";
import { PublicCertidoesPage } from "./pages/PublicCertidoes";
import { ProvedorPiloto, usePiloto } from "./components/Piloto";
import type { CnpjResult, User } from "./types";
import "./styles/global.css";

// Rotas publicas (sem login): apenas a pagina de emissao de certidoes.
// As areas administrativas continuam atras do gate de autenticacao abaixo.
const PUBLIC_PATHS = ["/emissao-certidoes", "/certidoes", "/certidoes/pj"];

function isPublicPath(pathname: string): boolean {
  return PUBLIC_PATHS.some((path) => pathname === path || pathname === `${path}/`);
}

export default function App() {
  // A faixa do piloto envolve TUDO — inclusive login e emissao publica.
  return (
    <ProvedorPiloto>
      {isPublicPath(window.location.pathname) ? <PublicCertidoesPage /> : <AuthenticatedApp />}
    </ProvedorPiloto>
  );
}

/**
 * Tela de consolidação com a aba "Casos originados de pedido de certidão"
 * (ADR-025). O componente da consolidação não muda: a aba nova vive ao lado.
 */
function ConsolidacaoComCasos({ user, inicial }: { user: User; inicial: "entidades" | "casos" }) {
  const [aba, setAba] = useState<"entidades" | "casos">(inicial);
  useEffect(() => setAba(inicial), [inicial]);
  return (
    <div className="page-stack">
      <nav className="curadoria-abas" aria-label="Seções da consolidação">
        <button type="button" className={`nav-button ${aba === "entidades" ? "active" : ""}`} aria-current={aba === "entidades" ? "page" : undefined} onClick={() => setAba("entidades")}>
          Entidades consolidadas
        </button>
        <button type="button" className={`nav-button ${aba === "casos" ? "active" : ""}`} aria-current={aba === "casos" ? "page" : undefined} onClick={() => setAba("casos")}>
          Casos originados de pedido de certidão
        </button>
      </nav>
      {aba === "entidades" ? <Consolidacao user={user} /> : <CasosCertidao />}
    </div>
  );
}

function AuthenticatedApp() {
  const piloto = usePiloto();
  const [user, setUser] = useState<User | null>(null);
  const [activePage, setActivePage] = useState<PageKey>("dashboard");
  const [dashboard, setDashboard] = useState<any>(null);
  const [lastResult, setLastResult] = useState<CnpjResult | null>(null);
  const [loadingDashboard, setLoadingDashboard] = useState(false);
  const [booting, setBooting] = useState(true);
  const [abaConsolidacao, setAbaConsolidacao] = useState<"entidades" | "casos">("entidades");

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
    } catch {
      // No piloto real o dashboard nao existe (rota recusada): sem painel, sem erro.
      setDashboard(null);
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
    if (user && !piloto.ativo) void loadDashboard();
  }, [user, piloto.ativo]);

  // No piloto, a pagina inicial e a curadoria: o resto da aplicacao nao existe ali.
  useEffect(() => {
    if (piloto.ativo) setActivePage("curadoria");
  }, [piloto.ativo]);

  if (booting) return <div className="loading-screen">Carregando...</div>;
  if (!user) return <Login onLogin={setUser} />;

  /**
   * PORTA, e nao aviso.
   *
   * Quem ainda usa a senha inicial gerada pelo servidor nao chega a fila. Um
   * banner ignoravel deixaria os servidores da CP trabalhando com a senha que um
   * terceiro digitou e entregou — e a trilha diria que foi aquela pessoa quem
   * decidiu. A troca encerra todas as sessoes, entao a volta e pelo login.
   */
  if (user.deveTrocarSenha) {
    return (
      <TrocarSenha
        obrigatoria
        onConcluido={() => {
          setUser(null);
          setDashboard(null);
        }}
      />
    );
  }

  const sqlOk = Boolean(dashboard?.sqlServer?.ok);
  const demoMode = Boolean(dashboard?.demoMode);

  return (
    <Shell
      user={user}
      activePage={activePage}
      demoMode={demoMode}
      sqlOk={sqlOk}
      piloto={piloto.ativo}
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
      {activePage === "consolidacao" && piloto.ativo && <ConsolidacaoComCasos user={user} inicial={abaConsolidacao} />}
      {activePage === "emissao" && piloto.ativo && (
        <EmissaoCnpj onAbrirCasos={() => { setAbaConsolidacao("casos"); setActivePage("consolidacao"); }} />
      )}
      {activePage === "indicadores" && <Indicadores />}
      {activePage === "provisionamento" && <Provisionamento />}
      {activePage === "feedback" && <Feedback />}
      {activePage === "sobre" && <Sobre />}
    </Shell>
  );
}
