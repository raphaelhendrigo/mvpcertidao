import { Activity, BarChart3, BookOpen, ClipboardCheck, FileSearch, FileText, Gauge, Layers3, LogOut, MessageSquare, ShieldCheck, UserCog, Wrench } from "lucide-react";
import type { ReactNode } from "react";
import type { User } from "../types";

export type PageKey =
  | "dashboard"
  | "consulta"
  | "lote"
  | "nada-consta"
  | "detalhes"
  | "auditoria"
  | "saneamento"
  | "curadoria"
  | "consolidacao"
  | "emissao"
  | "indicadores"
  | "provisionamento"
  | "feedback"
  | "sobre";

type Props = {
  user: User;
  activePage: PageKey;
  demoMode: boolean;
  sqlOk: boolean;
  /** Piloto real restrito: so as paginas da curadoria e de administracao dela. */
  piloto?: boolean;
  onNavigate: (page: PageKey) => void;
  onLogout: () => void;
  children: ReactNode;
};

const nav = [
  { key: "dashboard", label: "Dashboard", icon: Gauge, minRole: "visualizador" },
  { key: "consulta", label: "Consulta", icon: FileSearch, minRole: "analista" },
  { key: "lote", label: "Lote", icon: Layers3, minRole: "analista" },
  { key: "nada-consta", label: "Nada Consta", icon: FileText, minRole: "analista" },
  { key: "detalhes", label: "Detalhes", icon: ClipboardCheck, minRole: "analista" },
  { key: "auditoria", label: "Auditoria", icon: ShieldCheck, minRole: "admin" },
  { key: "saneamento", label: "Saneamento", icon: Wrench, minRole: "admin" },
  // Curadoria e visivel a todos: a propria tela explica o nivel de acesso de
  // cada um. Esconde-la de um `analista` deixaria os dois servidores da CP sem
  // ver o modulo que existe para eles.
  { key: "curadoria", label: "Curadoria", icon: ClipboardCheck, minRole: "visualizador" },
  { key: "consolidacao", label: "Consolidação do robô", icon: Layers3, minRole: "visualizador" },
  // Emissao por CNPJ (ADR-025): a capacidade e checada no servidor; a tela explica quando falta.
  { key: "emissao", label: "Emitir certidão por CNPJ", icon: FileText, minRole: "visualizador" },
  { key: "indicadores", label: "Indicadores", icon: BarChart3, minRole: "visualizador" },
  // Provisionamento e ato administrativo: a rota tambem exige admin no SERVIDOR.
  { key: "provisionamento", label: "Usuários", icon: UserCog, minRole: "admin" },
  { key: "feedback", label: "Feedback", icon: MessageSquare, minRole: "visualizador" },
  { key: "sobre", label: "Sobre", icon: BookOpen, minRole: "visualizador" }
] as const;

const roleLevel = { visualizador: 1, analista: 2, admin: 3 };

/** Paginas que existem no piloto real (o servidor recusa as demais rotas). */
const PAGINAS_DO_PILOTO: readonly string[] = ["curadoria", "consolidacao", "emissao", "indicadores", "provisionamento", "auditoria", "sobre"];

export function Shell({ user, activePage, demoMode, sqlOk, piloto = false, onNavigate, onLogout, children }: Props) {
  return (
    <div className="app-shell">
      <header className="topbar">
        <div className="brand-block">
          <strong>MVP Certidões eTCM — Triagem Preliminar</strong>
          <span>{piloto ? "Piloto real restrito — snapshot congelado, sem efeito oficial" : "Base replicada / somente leitura"}</span>
        </div>
        <div className="status-row">
          <span className={`status-pill ${sqlOk ? "ok" : "warn"}`} title="Status da conexão SQL Server">
            <Activity size={15} />
            {piloto ? "piloto real (snapshot)" : sqlOk ? "SQL conectado" : demoMode ? "modo demonstração" : "SQL indisponível"}
          </span>
          <span className="user-chip">{user.username} · {user.role}</span>
          <button className="icon-button" onClick={onLogout} title="Sair" aria-label="Sair">
            <LogOut size={18} />
          </button>
        </div>
      </header>

      <div className="notice">Ferramenta de triagem preliminar. Não emite certidão automaticamente.</div>

      <div className="workspace">
        <nav className="side-nav" aria-label="Navegação principal">
          {nav
            .filter((item) => roleLevel[user.role] >= roleLevel[item.minRole])
            .filter((item) => !piloto || PAGINAS_DO_PILOTO.includes(item.key))
            .filter((item) => piloto || (item.key !== "consolidacao" && item.key !== "emissao"))
            .map((item) => {
              const Icon = item.icon;
              return (
                <button
                  key={item.key}
                  className={activePage === item.key ? "nav-button active" : "nav-button"}
                  onClick={() => onNavigate(item.key)}
                  title={item.label}
                >
                  <Icon size={18} />
                  <span>{item.label}</span>
                </button>
              );
            })}
        </nav>
        <main className="content">{children}</main>
      </div>
    </div>
  );
}
