import { useEffect, useRef, useState } from "react";
import { api } from "../api/client";
import type {
  PjBuscaAmpliada,
  PjCertidaoCriterioBusca,
  PjCertidaoResponse,
  PjOrigemMatch
} from "../types";
import "../styles/public-certidoes.css";
import { AvisoEmissaoNoPiloto, usePiloto } from "../components/Piloto";

/**
 * Pagina PUBLICA (sem login) de Emissao de Certidoes, com layout inspirado no
 * portal do TCM-SP. Recriada localmente: sem CDN, sem scripts do portal
 * oficial, sem assets externos. Toda saida e PREVIA de MVP sem validade
 * oficial; casos com vinculo/irregularidade vao para analise manual.
 */

function formatCnpjInput(value: string): string {
  // Aceita o formato NUMERICO historico e o novo ALFANUMERICO da RFB
  // (12 posicoes A-Z/0-9 + 2 digitos). Mascara posicional 00.000.000/0000-00.
  const chars = value.toUpperCase().replace(/[^0-9A-Z]/g, "").slice(0, 14);
  let out = chars.slice(0, 2);
  if (chars.length > 2) out += "." + chars.slice(2, 5);
  if (chars.length > 5) out += "." + chars.slice(5, 8);
  if (chars.length > 8) out += "/" + chars.slice(8, 12);
  if (chars.length > 12) out += "-" + chars.slice(12, 14);
  return out;
}

function isCnpjShapeValid(value: string): boolean {
  return value.replace(/[^0-9A-Z]/gi, "").length === 14;
}

function DocIcon() {
  return (
    <svg width="34" height="34" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" aria-hidden="true">
      <rect x="6" y="3" width="13" height="16" rx="1.5" />
      <rect x="3.5" y="5.5" width="13" height="16" rx="1.5" fill="#f3f3f3" />
      <line x1="6.5" y1="10" x2="13.5" y2="10" />
      <line x1="6.5" y1="13" x2="13.5" y2="13" />
      <line x1="6.5" y1="16" x2="11" y2="16" />
    </svg>
  );
}

/** Marca TCMSP recriada localmente em SVG (sem asset externo). */
function TcmspLogo({ className }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 212 64" role="img" aria-label="TCMSP" fill="currentColor">
      <text x="0" y="58" fontFamily="Arial, Helvetica, sans-serif" fontSize="48" fontWeight="900" textLength="102" lengthAdjust="spacingAndGlyphs">
        TCM
      </text>
      <text x="104" y="58" fontFamily="Arial, Helvetica, sans-serif" fontSize="48" fontWeight="300" textLength="48" lengthAdjust="spacingAndGlyphs">
        SP
      </text>
      <polyline points="114,28 160,5 208,28" fill="none" stroke="currentColor" strokeWidth="5" strokeLinejoin="round" />
      <line x1="150" y1="34" x2="206" y2="34" stroke="currentColor" strokeWidth="3" />
      <line x1="172" y1="40" x2="172" y2="58" stroke="currentColor" strokeWidth="5" />
      <line x1="192" y1="40" x2="192" y2="58" stroke="currentColor" strokeWidth="5" />
    </svg>
  );
}

/** Icones das redes (apenas visuais, sem links externos). */
function RedesSociais({ className }: { className?: string }) {
  const comum = { width: 22, height: 22, viewBox: "0 0 24 24", "aria-hidden": true as const };
  return (
    <div className={className}>
      <span title="Instagram">
        <svg {...comum} fill="none" stroke="currentColor" strokeWidth="2">
          <rect x="3" y="3" width="18" height="18" rx="5" />
          <circle cx="12" cy="12" r="4" />
          <circle cx="17.5" cy="6.5" r="1" fill="currentColor" stroke="none" />
        </svg>
      </span>
      <span title="YouTube">
        <svg {...comum} fill="currentColor">
          <rect x="2" y="5" width="20" height="14" rx="4" />
          <polygon points="10,9 15,12 10,15" fill="#fff" />
        </svg>
      </span>
      <span title="LinkedIn">
        <svg {...comum} fill="currentColor">
          <rect x="2.5" y="2.5" width="19" height="19" rx="3" />
          <rect x="6" y="10" width="2.6" height="8" fill="#fff" />
          <circle cx="7.3" cy="7" r="1.5" fill="#fff" />
          <path d="M11 10h2.5v1.2c.5-.8 1.4-1.4 2.7-1.4 2 0 2.8 1.2 2.8 3.4V18h-2.6v-4.3c0-1-.3-1.7-1.3-1.7s-1.5.7-1.5 1.7V18H11z" fill="#fff" />
        </svg>
      </span>
      <span title="Facebook">
        <svg {...comum} fill="currentColor">
          <rect x="2.5" y="2.5" width="19" height="19" rx="3" />
          <path d="M15.5 21.5v-7h2.3l.4-2.8h-2.7V10c0-.8.3-1.4 1.4-1.4h1.4V6.1c-.3 0-1.1-.1-2-.1-2 0-3.4 1.2-3.4 3.5v2.2H10.6v2.8h2.3v7z" fill="#fff" />
        </svg>
      </span>
      <span title="X">
        <svg {...comum} fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round">
          <line x1="4" y1="3.5" x2="20" y2="20.5" />
          <line x1="20" y1="3.5" x2="4" y2="20.5" />
        </svg>
      </span>
    </div>
  );
}

export function TcmspHeaderMock({ onGoToCards }: { onGoToCards: () => void }) {
  const menu = [
    "Institucional",
    "Sessões Plenárias",
    "Fiscalização",
    "Serviços",
    "Transparência",
    "Visite o TCMSP",
    "Biblioteca",
    "Comunicação",
    "Escola de Gestão e Contas"
  ];
  const servicos = [
    "Carta de Serviços\nao Cidadão",
    "Consulta\na Processos",
    "Prazos\nProcessuais",
    "Protocolo\nEletrônico",
    "Cartório",
    "Emissão\nde Certidões /\nAtestados",
    "Ofícios e\nIntimações",
    "Multas e\nProcedimentos",
    "Ouvidoria"
  ];

  return (
    <>
      <div className="pc-container pc-topbar">
        <div className="pc-topbar-a11y">
          <span>
            <svg width="14" height="16" viewBox="0 0 14 16" fill="currentColor" aria-hidden="true">
              <circle cx="7" cy="2" r="2" />
              <path d="M0 4.5h14v1.8H9.2V16H7.6v-5H6.4v5H4.8V6.3H0z" />
            </svg>
            Acessibilidade
          </span>
          <span>
            <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true">
              <circle cx="8" cy="8" r="7" fill="none" stroke="currentColor" strokeWidth="1.6" />
              <path d="M8 1a7 7 0 0 1 0 14z" fill="currentColor" />
            </svg>
            Contraste
          </span>
          <span>A−</span>
          <span>A+</span>
        </div>
        <div className="pc-topbar-links">
          <span>Início</span>
          <span>Portal do Servidor</span>
          <span>Fale Conosco</span>
          <span>
            <svg width="14" height="14" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true">
              <circle cx="8" cy="4.5" r="3.5" />
              <path d="M1 16c0-4 3-6 7-6s7 2 7 6z" />
            </svg>
            Entrar
          </span>
        </div>
      </div>
      <header className="pc-container pc-header">
        <div className="pc-logo">
          <TcmspLogo className="pc-logo-svg" />
          <div className="pc-logo-caption">TRIBUNAL DE CONTAS DO MUNICÍPIO DE SÃO PAULO</div>
        </div>
        <div className="pc-header-right">
          <RedesSociais className="pc-social" />
          <span className="pc-search-btn" title="Pesquisar no portal">
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.6" aria-hidden="true">
              <circle cx="10" cy="10" r="6.5" />
              <line x1="15" y1="15" x2="21" y2="21" strokeLinecap="round" />
            </svg>
          </span>
        </div>
      </header>
      <nav className="pc-container pc-mainmenu" aria-label="Menu principal (visual)">
        {menu.map((item) => (
          <span key={item} className={item === "Serviços" ? "active" : ""}>
            {item}
          </span>
        ))}
      </nav>
      <nav className="pc-services" aria-label="Serviços">
        <div className="pc-container pc-services-inner">
          {servicos.map((item) => (
            <button
              key={item}
              type="button"
              className={item.startsWith("Emissão") ? "active" : ""}
              onClick={item.startsWith("Emissão") ? onGoToCards : undefined}
            >
              {item}
            </button>
          ))}
        </div>
      </nav>
    </>
  );
}

/** Mapa do site + rodape institucional (visual, sem links externos). */
export function TcmspFooterMock() {
  const mapa: Array<[string, string[]]> = [
    ["Institucional", ["Colegiado", "Relatorias", "Organograma", "Competências", "Legislação", "Planejamento Estratégico", "Proteção de Dados", "ISO 9001"]],
    ["Sessões Plenárias", ["Ao Vivo", "Notas Taquigráficas", "Sustentação Oral", "Acompanhe as Sessões", "Jurisprudência"]],
    ["Fiscalização", ["Relatórios anuais de fiscalização"]],
    ["Serviços", ["Carta de Serviços ao Cidadão", "Protocolo Eletrônico", "Cartório", "Emissão de Certidões / Atestados", "Ofícios e Intimações", "Multas e Procedimentos", "Ouvidoria"]],
    ["Transparência", ["Licitações TCMSP", "Contrato e Afins", "Execução Orçamentária e Financeira", "Servidores"]],
    ["Visite o TCMSP", ["Agende sua Visita"]],
    ["Comunicação", ["Notícias"]],
    ["Escola de Gestão e Contas", []]
  ];
  return (
    <>
      <section className="pc-sitemap" aria-label="Mapa do site (visual)">
        <div className="pc-container">
          <h2>Mapa do Site</h2>
          <div className="pc-sitemap-grid">
            {mapa.map(([secao, itens]) => (
              <div key={secao}>
                <h3>{secao}</h3>
                <ul>
                  {itens.map((item) => (
                    <li key={item}>{item}</li>
                  ))}
                </ul>
              </div>
            ))}
          </div>
        </div>
      </section>
      <footer className="pc-footer">
        <div className="pc-container pc-footer-grid">
          <div>
            <TcmspLogo className="pc-footer-logo" />
            <div className="pc-footer-caption">TRIBUNAL DE CONTAS DO MUNICÍPIO DE SÃO PAULO</div>
            <p>Fiscalização responsável e consciente.</p>
          </div>
          <div>
            <h3>Nossas Redes</h3>
            <RedesSociais className="pc-social pc-social-footer" />
          </div>
          <div>
            <h3>Contato</h3>
            <p>
              TRIBUNAL DE CONTAS DO MUNICÍPIO DE SÃO PAULO
              <br />
              CNPJ 50.176.270/0001-26
            </p>
            <p>Av. Prof. Ascendino Reis, 1130 Vila Clementino CEP 04027-000 - São Paulo - SP</p>
          </div>
        </div>
        <div className="pc-container pc-footer-mvp">
          <span>MVP interno de triagem de certidões (TCC MBA USP).</span>
          <span>Resultado preliminar. Não substitui certidão oficial.</span>
        </div>
      </footer>
    </>
  );
}

type CardDef = {
  titulo: string;
  descricao?: string;
  destaque?: boolean;
  ativo?: boolean;
};

const CARDS: CardDef[] = [
  { titulo: "Pedidos de informações e Certidões sobre processos" },
  { titulo: "Emissão de Certidão Negativa por CPF - Fins Gerais" },
  { titulo: "Emissão de Certidão Negativa por CPF - Finalidade eleitoral" },
  { titulo: "Relação de Responsáveis com Contas Julgadas Irregulares - Fins Gerais" },
  { titulo: "Relação de Responsáveis com Contas Julgadas Irregulares para Fins Eleitorais" },
  { titulo: "Solicitação de Atestado de Capacidade Técnica" },
  {
    titulo: "Certidão de Não Consta como Interessado - Pessoa Jurídica",
    descricao: "Pesquisa de processos de controle externo por CNPJ ou nome (MVP em validação)",
    destaque: true,
    ativo: true
  }
];

export function CertidaoCardGrid({ onAcessarPj }: { onAcessarPj: () => void }) {
  return (
    <div className="pc-cards">
      {CARDS.map((card) => (
        <div key={card.titulo} className={`pc-card${card.destaque ? " destaque" : ""}${card.ativo ? "" : " disabled"}`}>
          <div className="pc-card-icon">
            <DocIcon />
          </div>
          <h3>{card.titulo}</h3>
          {card.descricao && <p>{card.descricao}</p>}
          <button
            type="button"
            className="pc-acessar"
            onClick={card.ativo ? onAcessarPj : undefined}
            disabled={!card.ativo}
            title={card.ativo ? undefined : "Disponível apenas no portal oficial do TCM-SP"}
          >
            ACESSAR
          </button>
        </div>
      ))}
    </div>
  );
}

export function PessoaJuridicaOrientacoes() {
  return (
    <section className="pc-orientacoes" aria-label="Orientações para Pessoa Jurídica">
      <h2>Orientações - Pessoa Jurídica</h2>
      <p>
        Esta página é um <strong>protótipo interno (MVP)</strong> para apoiar a futura emissão de certidões de pessoa
        jurídica no TCM-SP. O resultado é <strong>preliminar</strong>, gerado a partir da base replicada do eTCM, e{" "}
        <strong>não substitui certidão oficial</strong>.
      </p>
      <ul>
        <li>
          <strong>Certidão em validação nesta etapa:</strong> Certidão de Não Consta Como Interessado em Processo de
          Controle Externo.
        </li>
        <li>A pesquisa usa a raiz do CNPJ e abrange matriz, filiais e todos os cadastros correspondentes.</li>
        <li>Qualquer vínculo estrutural como interessado em processo de controle externo impede a emissão.</li>
        <li>Processos administrativos internos, aposentadorias e pensões não integram esta pesquisa.</li>
        <li>Nenhum dado pessoal completo é registrado nos logs desta consulta (o CNPJ é armazenado apenas mascarado e com hash).</li>
        <li>A prévia exibida traz marca d'água e aviso de ausência de validade oficial.</li>
      </ul>
    </section>
  );
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function dataPorExtenso(iso: string): string {
  return new Date(iso).toLocaleDateString("pt-BR", { day: "numeric", month: "long", year: "numeric" });
}

/**
 * Gera a certidao em janela de impressao A4 (Salvar como PDF do navegador)
 * fiel ao modelo oficial da Unidade Tecnica de Protocolo e Autuacao: brasao
 * TCMSP (recriado localmente em SVG), titulo, numeracao e-TCM (em branco para
 * atribuicao pelo protocolo), corpo unico justificado com autoridades e
 * preenchimento *-*- ate o fim. Mantida apenas uma linha discreta de
 * rastreabilidade do MVP no rodape (regra validada em 2026-07-02).
 */
function podeGerarPdfTeste(result: PjCertidaoResponse): boolean {
  return result.success && result.podeGerarPrevia && result.decisaoAutomatica === "EMITIR" && Boolean(result.textoCertidaoPreliminar);
}

function abrirPdfCertidao(result: PjCertidaoResponse, cnpjDigitado: string, razaoSocialDigitada: string) {
  // Razao social impressa: a OFICIAL da RFB (razaoSocialCertidao, decidida no
  // servidor) quando a validacao retornou; a digitada e apenas fallback.
  const razao = escapeHtml((result.razaoSocialCertidao || razaoSocialDigitada || "A REQUERENTE").trim().toUpperCase());
  const cnpj = escapeHtml(cnpjDigitado);
  const data = dataPorExtenso(result.dataHora);
  const codigo = escapeHtml(result.codigoConsulta);
  const ano = new Date(result.dataHora).getFullYear();
  const emissaoForcadaTeste = !result.podeGerarPrevia || !result.modeloCertidao;

  // Nesta primeira etapa, o texto atende exclusivamente a certidao de que a
  // pessoa juridica nao consta como interessada em processo de controle externo.
  const objeto =
    `que, até a data da solicitação, não há processo de controle externo autuado neste Tribunal, tendo como ` +
    `interessada a requerente. A pesquisa abrangeu todos os estabelecimentos vinculados à mesma raiz do CNPJ e ` +
    `não abrange processos administrativos internos do TCMSP, inclusive contratações e licitações promovidas ` +
    `pelo próprio Tribunal. Esta certidão tem validade de ${result.validadeDias} dias.`;

  const identificacao = cnpjDigitado.trim()
    ? `<strong>${razao}</strong>, inscrita no <strong>CNPJ ${cnpj}</strong>, e`
    : `<strong>${razao}</strong>,`;

  const corpo =
    `<span class="sp">C E R T I F I C O</span>, a pedido da ${identificacao} ` +
    `${objeto} A redação e o alcance definitivos dependem de aprovação do Coordenador Processual, ` +
    `do Secretário-Geral e da Presidência. ` +
    `São Paulo, ${data}.`;

  const filler = "*-".repeat(220);

  // Dados da validacao nos registros publicos da Receita Federal, impressos
  // no rodape do documento quando a consulta foi realizada.
  const rfb = result.validacaoReceita;
  const rfbLinha =
    rfb && rfb.status === "VALIDADO"
      ? `Dados públicos da Receita Federal (consulta em ${escapeHtml(
          new Date(rfb.consultadoEm).toLocaleString("pt-BR")
        )}): razão social <strong>${escapeHtml(rfb.razaoSocialReceita ?? "—")}</strong> · situação cadastral ` +
        `<strong>${escapeHtml(rfb.situacaoCadastral ?? "—")}</strong>` +
        (rfb.dataSituacaoCadastral ? ` (desde ${escapeHtml(rfb.dataSituacaoCadastral)})` : "") +
        (rfb.naturezaJuridica ? ` · natureza jurídica ${escapeHtml(rfb.naturezaJuridica)}` : "") +
        "."
      : rfb && rfb.status === "NAO_ENCONTRADO"
        ? "Atenção: o CNPJ informado NÃO foi localizado nos dados públicos da Receita Federal; conferir antes de qualquer uso."
        : rfb
          ? "Validação na Receita Federal indisponível no momento desta consulta."
          : "";

  // Escopo declarado da pesquisa (Fundamentação Teórica §2.8/§2.9): o documento
  // precisa dizer o que foi verificado e o que NÃO foi, para que "nada consta"
  // nunca sugira inexistência absoluta.
  const esc = result.escopoPesquisa;
  const escopoBloco = esc
    ? `<div class="escopo">
    <span class="titulo">ESCOPO DA PESQUISA (o que esta certidão verifica)</span>
    <strong>Finalidade:</strong> ${escapeHtml(esc.finalidade)}<br/>
    <strong>Universo pesquisado:</strong> ${esc.universoPesquisado.map(escapeHtml).join("; ")}.<br/>
    <strong>Referência temporal:</strong> ${escapeHtml(esc.referenciaTemporal)}<br/>
    <strong>Fontes NÃO cobertas por esta consulta:</strong> ${esc.fontesNaoCobertas.map(escapeHtml).join("; ")}.<br/>
    <strong>Validade:</strong> ${result.validadeDias} dias, até ${result.validaAte ? escapeHtml(new Date(result.validaAte).toLocaleString("pt-BR")) : "—"}.<br/>
    ${result.urlVerificacaoAutenticidade ? `<strong>Verificação de autenticidade:</strong> <a href="${escapeHtml(result.urlVerificacaoAutenticidade)}">${escapeHtml(result.urlVerificacaoAutenticidade)}</a><br/>` : ""}
    <strong>Autenticação:</strong> ${escapeHtml(esc.meioAutenticacao)}
  </div>`
    : "";

  const avisoForcado = emissaoForcadaTeste
    ? " Esta impressão foi liberada em modo de teste mesmo com classificação de revisão manual ou sem prévia automática aprovada; deve ser usada somente para validar o layout do PDF."
    : "";

  const html = `<!DOCTYPE html>
<html lang="pt-BR">
<head>
<meta charset="utf-8" />
<title>Certidão</title>
<style>
  @page { size: A4; margin: 22mm 22mm; }
  * { box-sizing: border-box; }
  body {
    font-family: Verdana, Arial, Helvetica, sans-serif;
    color: #000;
    margin: 0;
  }
  .cab {
    display: flex;
    justify-content: space-between;
    align-items: flex-start;
    margin-bottom: 40px;
  }
  .logo svg { display: block; }
  .logo .caption {
    font-size: 6.8px;
    letter-spacing: 0.4px;
    margin-top: 3px;
    color: #222;
    text-transform: uppercase;
    font-weight: 600;
  }
  .unidade { font-size: 13px; font-weight: 800; margin-top: 12px; }
  h1 {
    text-align: center;
    font-size: 15px;
    letter-spacing: 8px;
    margin: 26px 0 2px;
    font-weight: 800;
    text-decoration: underline;
  }
  .subtitulo { text-align: center; font-size: 10px; font-weight: 700; margin-bottom: 34px; }
  .texto {
    font-size: 12.5px;
    line-height: 2.15;
    text-align: justify;
    overflow-wrap: anywhere;
  }
  .texto .sp { font-weight: 800; letter-spacing: 3px; }
  .disclaimer {
    margin-top: 24px;
    border: 2px solid #000;
    border-radius: 4px;
    padding: 10px 12px;
    font-size: 10px;
    line-height: 1.6;
    text-align: justify;
    page-break-inside: avoid;
  }
  .disclaimer-inline {
    display: none;
  }
  .disclaimer .titulo {
    display: block;
    font-weight: 800;
    letter-spacing: 1px;
    margin-bottom: 4px;
  }
  .rfb {
    margin-top: 10px;
    font-size: 9.5px;
    color: #222;
    line-height: 1.5;
  }
  .escopo {
    margin-top: 12px;
    border: 1px solid #555;
    border-radius: 4px;
    padding: 9px 11px;
    font-size: 9px;
    line-height: 1.55;
    text-align: justify;
    color: #222;
    page-break-inside: avoid;
  }
  .escopo .titulo {
    display: block;
    font-weight: 800;
    letter-spacing: 0.5px;
    margin-bottom: 4px;
  }
  .meta {
    margin-top: 10px;
    font-size: 8.5px;
    color: #666;
  }
  @media print { .no-print { display: none; } }
  .no-print {
    position: fixed;
    top: 10px;
    right: 10px;
    background: #500289;
    color: #fff;
    border: none;
    border-radius: 6px;
    padding: 10px 18px;
    font-weight: 700;
    cursor: pointer;
    font-family: inherit;
  }
</style>
</head>
<body>
  <button class="no-print" onclick="window.print()">Imprimir / Salvar PDF</button>

  <div class="cab">
    <div class="logo">
      <svg width="180" height="46" viewBox="0 0 180 46" xmlns="http://www.w3.org/2000/svg" role="img" aria-label="TCMSP">
        <text x="0" y="36" font-family="Arial, Helvetica, sans-serif" font-size="38" font-weight="900" letter-spacing="-1">TCM</text>
        <text x="92" y="36" font-family="Arial, Helvetica, sans-serif" font-size="38" font-weight="300">SP</text>
        <polyline points="138,26 156,8 174,26" fill="none" stroke="#000" stroke-width="5" stroke-linecap="round" stroke-linejoin="round" />
        <line x1="168" y1="20" x2="168" y2="36" stroke="#000" stroke-width="5" stroke-linecap="round" />
      </svg>
      <div class="caption">Tribunal de Contas do Município de São Paulo</div>
    </div>
    <div class="unidade">Unidade Técnica de Protocolo e Autuação</div>
  </div>

  <h1>C E R T I D Ã O</h1>
  <div class="subtitulo">(e-TCM _______/${ano})</div>

  <p class="texto">${corpo}${filler}</p>

  <div class="disclaimer disclaimer-inline">
    <span class="titulo">AVISO — DOCUMENTO GERADO POR MVP (PROVA DE CONCEITO)</span>
    Esta certidão foi gerada automaticamente pelo MVP de emissão de certidões do TCM-SP, a partir da base
    replicada do eTCM, como <strong>PRÉVIA PARA VALIDAÇÃO HUMANA</strong>. Este documento <strong>não possui
    validade oficial</strong>, não substitui a certidão emitida pela Unidade Técnica de Protocolo e Autuação e
    está sujeito a conferência, correção e atribuição de número e-TCM pelos canais institucionais.
  </div>

  ${rfbLinha ? `<div class="rfb">${rfbLinha}</div>` : ""}

  ${escopoBloco}

  <div class="meta">
    Minuta gerada pelo MVP de certidões em ${escapeHtml(new Date(result.dataHora).toLocaleString("pt-BR"))} ·
    código de consulta ${codigo} · regra ${escapeHtml(result.versaoRegra)} ·
    fonte: ${result.ambiente === "mock" ? "demonstração (dados fictícios)" : "base replicada eTCM (somente leitura)"} ·
    sujeita a conferência e atribuição de número e-TCM.
  </div>

  <div class="disclaimer">
    <span class="titulo">AVISO — DOCUMENTO GERADO POR MVP (PROVA DE CONCEITO)</span>
    Esta certidão foi gerada automaticamente pelo MVP de emissão de certidões do TCM-SP, a partir da base
    replicada do eTCM, como <strong>PRÉVIA PARA VALIDAÇÃO HUMANA</strong>. Este documento <strong>não possui
    validade oficial</strong>, não substitui a certidão emitida pela Unidade Técnica de Protocolo e Autuação e
    está sujeito a conferência, correção e atribuição de número e-TCM pelos canais institucionais.${avisoForcado}
  </div>

  <script>window.onload = function () { setTimeout(function () { window.print(); }, 300); };</script>
</body>
</html>`;

  const win = window.open("", "_blank", "width=880,height=1100");
  if (!win) {
    window.alert("O navegador bloqueou a janela de impressão. Libere pop-ups para gerar o PDF.");
    return;
  }
  win.document.write(html);
  win.document.close();
}

export function PreviaCertidaoDocumento({ result }: { result: PjCertidaoResponse }) {
  return (
    <div className="pc-doc" role="document" aria-label="Prévia de certidão (sem validade oficial)">
      <div className="pc-doc-marca">
        <span>
          MVP
          <br />
          PRÉVIA SEM VALIDADE OFICIAL
        </span>
      </div>
      <div className="pc-doc-header">
        <div className="pc-doc-logo">
          TCM<span style={{ fontWeight: 300 }}>SP</span>
        </div>
        <div className="pc-doc-orgao">
          TRIBUNAL DE CONTAS DO
          <br />
          MUNICÍPIO DE SÃO PAULO
        </div>
      </div>
      <h4>CERTIDÃO (PRÉVIA)</h4>
      <p className="pc-doc-corpo">{result.textoCertidaoPreliminar}</p>
      <div className="pc-doc-rodape">
        Código de consulta: <code>{result.codigoConsulta}</code> · Gerado em:{" "}
        {new Date(result.dataHora).toLocaleString("pt-BR")} · Válido até:{" "}
        {result.validaAte ? new Date(result.validaAte).toLocaleString("pt-BR") : "—"} · Regra:{" "}
        <code>{result.versaoRegra}</code>
      </div>
      {result.urlVerificacaoAutenticidade && (
        <div className="pc-doc-rodape">
          Autenticidade: <a href={result.urlVerificacaoAutenticidade}>{result.urlVerificacaoAutenticidade}</a>
        </div>
      )}
      <div className="pc-doc-tarja">MVP — PRÉVIA PARA VALIDAÇÃO HUMANA. NÃO POSSUI VALIDADE OFICIAL.</div>
    </div>
  );
}

/**
 * Painel da validacao do CNPJ nos dados publicos da Receita Federal
 * (fonte informativa: nunca decide sozinha; divergencias e situacao
 * nao-ativa marcam revisao manual).
 */
function ValidacaoReceitaPanel({ validacao }: { validacao: NonNullable<PjCertidaoResponse["validacaoReceita"]> }) {
  const statusLabel =
    validacao.status === "VALIDADO"
      ? "CNPJ localizado nos dados públicos da RFB"
      : validacao.status === "NAO_ENCONTRADO"
        ? "CNPJ NÃO localizado nos dados públicos da RFB"
        : "Validação indisponível no momento";
  const situacaoAtiva = (validacao.situacaoCadastral ?? "").toUpperCase().includes("ATIVA");
  return (
    <div
      aria-label="Validação na Receita Federal"
      style={{
        margin: "12px 0 0",
        padding: "10px 14px",
        border: "1px solid #ddd",
        borderRadius: 8,
        fontSize: 13,
        background: validacao.status === "VALIDADO" && situacaoAtiva ? "#f4faf4" : "#fff8ef"
      }}
    >
      <strong>Validação na Receita Federal:</strong> {statusLabel}
      {validacao.status === "VALIDADO" && (
        <ul style={{ margin: "6px 0 0 18px", padding: 0 }}>
          <li>
            Razão social (RFB): <strong>{validacao.razaoSocialReceita ?? "—"}</strong>
            {validacao.divergenciaRazaoSocial === true && (
              <em> — diverge da razão social informada/cadastrada; conferir manualmente.</em>
            )}
          </li>
          <li>
            Situação cadastral: <strong>{validacao.situacaoCadastral ?? "—"}</strong>
            {validacao.dataSituacaoCadastral ? ` (desde ${validacao.dataSituacaoCadastral})` : ""}
            {!situacaoAtiva && validacao.situacaoCadastral && <em> — não ativa; exige conferência.</em>}
          </li>
          {validacao.naturezaJuridica && <li>Natureza jurídica: {validacao.naturezaJuridica}</li>}
          {validacao.dataInicioAtividade && <li>Início de atividade: {validacao.dataInicioAtividade}</li>}
        </ul>
      )}
      <div style={{ marginTop: 6, fontSize: 11, color: "#666" }}>
        Fonte: {validacao.fonte} · consultado em {new Date(validacao.consultadoEm).toLocaleString("pt-BR")} · regra{" "}
        <code>{validacao.ruleVersion}</code>. Fonte informativa: não substitui a validação humana.
      </div>
    </div>
  );
}

const CRITERIO_LABEL: Record<PjCertidaoCriterioBusca, string> = {
  CNPJ: "CNPJ",
  NOME: "Nome/Razão social",
  CNPJ_NOME: "CNPJ + Nome"
};

const ORIGEM_MATCH_LABEL: Record<PjOrigemMatch, string> = {
  CNPJ: "CNPJ",
  PESSOA_PRINCIPAL: "Pessoa principal",
  PESSOA_SUBSTITUIDA: "Pessoa substituída/consolidada",
  CONSOLIDACAO: "Consolidação de pessoas",
  NOME_EXATO: "Nome exato",
  NOME_NORMALIZADO: "Nome normalizado",
  ABREVIACAO: "Abreviação (ex.: \"para\" ↔ \"p/\")",
  TERMOS_E: "Termos com operador E",
  TERMOS_OU: "Termos com operador Ou"
};

const ORIGENS_CAMADAS_ADICIONAIS = new Set<PjOrigemMatch>([
  "PESSOA_PRINCIPAL",
  "PESSOA_SUBSTITUIDA",
  "CONSOLIDACAO",
  "ABREVIACAO",
  "TERMOS_E",
  "TERMOS_OU"
]);

function origensDoProcesso(item: PjBuscaAmpliada["processos"][number]): PjOrigemMatch[] {
  const fontes = item.fontesMatch?.length ? item.fontesMatch : [item.origemMatch];
  return [...new Set(fontes)];
}

/**
 * Painel de explicabilidade da busca ampliada: total por origem de match
 * (CNPJ, pessoa principal/substituída, nome, abreviação e termos),
 * comparação busca simples x ampliada e destaque dos processos localizados
 * apenas pelas camadas adicionais (caso Fundação Dorina Nowill: 36 → 37).
 */
export function BuscaAmpliadaPanel({ busca }: { busca: PjBuscaAmpliada }) {
  const fontes: Array<{ origem: PjOrigemMatch; total: number }> = [
    { origem: "CNPJ", total: busca.fontesMatch.porCnpj },
    { origem: "PESSOA_PRINCIPAL", total: busca.fontesMatch.porPessoaPrincipal ?? 0 },
    { origem: "PESSOA_SUBSTITUIDA", total: busca.fontesMatch.porPessoaSubstituida ?? 0 },
    { origem: "CONSOLIDACAO", total: busca.fontesMatch.porConsolidacao },
    { origem: "NOME_EXATO", total: busca.fontesMatch.porNomeExato },
    { origem: "NOME_NORMALIZADO", total: busca.fontesMatch.porNomeNormalizado },
    { origem: "ABREVIACAO", total: busca.fontesMatch.porAbreviacao },
    { origem: "TERMOS_E", total: busca.fontesMatch.porTermosE ?? 0 },
    { origem: "TERMOS_OU", total: busca.fontesMatch.porTermosOu ?? 0 }
  ];
  const processosAdicionais = busca.processos.filter(
    (item) => origensDoProcesso(item).some((origem) => ORIGENS_CAMADAS_ADICIONAIS.has(origem))
  );
  const houveGanho = busca.totalProcessosUnicos > busca.totalProcessosBuscaSimples;
  const opcoesAplicadas = busca.opcoesBuscaAplicadas;
  const operadorTermos = opcoesAplicadas?.operadorTermos ?? busca.operadorTermos;
  const termosUsados = opcoesAplicadas?.termos ?? busca.termosUsados ?? [];
  const termosExceto = opcoesAplicadas?.exceto ?? busca.termosExceto ?? [];
  const truncamentosContrato = busca.truncamentos;
  const truncamentos = [
    truncamentosContrato?.cadastros || busca.cadastrosTruncados ? "cadastros" : null,
    truncamentosContrato?.cadastrosConsolidados ? "cadastros consolidados" : null,
    truncamentosContrato?.consolidacao ? "grupos de consolidação" : null,
    busca.linksTruncados ? "vínculos processuais" : null,
    truncamentosContrato?.julgamentos || busca.julgamentosTruncados ? "julgamentos" : null,
    truncamentosContrato?.processos || busca.processosTruncados ? "detalhes de processos" : null
  ].filter((item): item is string => Boolean(item));

  return (
    <section className="pc-orientacoes" aria-label="Explicabilidade da busca ampliada" style={{ marginTop: 16 }}>
      <h2 style={{ fontSize: 16 }}>Busca ampliada — origem dos processos localizados</h2>
      <div className="pc-evidencias" style={{ marginTop: 8 }}>
        <div className="pc-evidencia">
          <strong>{busca.totalProcessosUnicos}</strong> processos únicos (sem duplicidade)
        </div>
        <div className="pc-evidencia">
          <strong>{busca.totalProcessosEncontrados}</strong> ocorrências por origem (com sobreposição)
        </div>
        <div className="pc-evidencia">
          <strong>{busca.totalProcessosBuscaSimples}</strong> pela busca simples (CNPJ + nome)
        </div>
        {fontes.map(({ origem, total }) => (
          <div className="pc-evidencia" key={origem}>
            <strong>{total}</strong> por {ORIGEM_MATCH_LABEL[origem]}
          </div>
        ))}
      </div>

      <p className="pc-overlap-note">
        Um mesmo processo pode aparecer em mais de uma origem. Por isso, os totais por camada podem se sobrepor e não
        devem ser somados para obter o total de processos únicos.
      </p>

      {busca.totalProcessosUnicos === 0 && (
        <p className="pc-empty-search" role="status">
          Nenhum processo foi localizado pelas camadas executadas nesta consulta. Consulte os avisos abaixo para conferir
          cobertura e eventuais limitações.
        </p>
      )}

      {houveGanho && (
        <p style={{ margin: "10px 0 0", fontSize: 13 }}>
          A busca simples localizaria <strong>{busca.totalProcessosBuscaSimples}</strong> processo(s); a busca ampliada
          (consolidação de pessoas + variações de grafia/abreviações) localizou{" "}
          <strong>{busca.totalProcessosUnicos}</strong>.
        </p>
      )}

      <div style={{ display: "flex", gap: 8, flexWrap: "wrap", marginTop: 10, fontSize: 12 }}>
        {busca.usouAbreviacoes && (
          <span className="pc-pill active">Usou abreviações controladas — conferência manual necessária</span>
        )}
        {busca.usouConsolidacaoPessoas && <span className="pc-pill active">Usou consolidação de pessoas do eTCM</span>}
        {busca.usouPessoaPrincipal && <span className="pc-pill active">Incluiu pessoa principal</span>}
        {busca.usouPessoasSubstituidas && <span className="pc-pill active">Incluiu pessoas substituídas</span>}
        {busca.usouNormalizacaoNome && <span className="pc-pill">Usou normalização de nome</span>}
        {busca.usouBuscaTermos && (
          <span className="pc-pill">
            Busca por termos ({operadorTermos === "OU" ? "Ou" : "E"}
            {termosUsados.length ? ` · ${termosUsados.length} termo(s)` : ""}
            {opcoesAplicadas?.termosAutomaticos ? " · derivados do nome" : ""})
          </span>
        )}
        {busca.usouBuscaExata && <span className="pc-pill">Busca exata ativada</span>}
        {termosExceto.length > 0 && <span className="pc-pill">Aplicou {termosExceto.length} termo(s) de exclusão</span>}
        {busca.chavesBuscaDivergentes && (
          <span className="pc-pill active">CNPJ e nome apontaram para cadastros divergentes</span>
        )}
        {busca.coberturaCompleta === false && <span className="pc-pill active">Cobertura da consulta incompleta</span>}
        {!busca.consolidacaoDisponivel && (
          <span className="pc-pill">Consolidação de pessoas indisponível nesta execução</span>
        )}
        {busca.requerRevisaoManual && <span className="pc-pill active">Há matches que exigem revisão manual</span>}
      </div>

      {truncamentos.length > 0 && (
        <div className="pc-truncation-warning" role="status">
          Resultado limitado tecnicamente em: {truncamentos.join(", ")}. Os totais e detalhes devem ser conferidos antes
          de qualquer decisão.
        </div>
      )}

      {processosAdicionais.length > 0 && (
        <div style={{ marginTop: 10 }}>
          <strong style={{ fontSize: 13 }}>Processos localizados pelas camadas adicionais:</strong>
          <ul style={{ margin: "6px 0 0", paddingLeft: 18, fontSize: 13 }}>
            {processosAdicionais.slice(0, 8).map((item, index) => {
              const origens = origensDoProcesso(item);
              return (
                <li key={`${item.processo}-${index}`}>
                  <code>{item.processo}</code> — origens: {origens.map((origem) => ORIGEM_MATCH_LABEL[origem]).join(", ")} (
                  confiança {item.confiancaMatch}
                  {item.nomeMatchPreview ? `, cadastro "${item.nomeMatchPreview}"` : ""})
                  {item.requerRevisaoManual ? " — revisão manual" : ""}
                </li>
              );
            })}
            {processosAdicionais.length > 8 && <li>… e mais {processosAdicionais.length - 8} processo(s).</li>}
          </ul>
        </div>
      )}

      <p style={{ margin: "10px 0 0", fontSize: 11, color: "#666" }}>
        Regra de busca {busca.versaoRegraBusca} · dicionário de abreviações {busca.versaoDicionarioAbreviacoes} · fonte:{" "}
        {busca.origemBusca === "mock" ? "demonstração (dados fictícios)" : "base replicada (somente leitura)"}
      </p>
    </section>
  );
}

export function AlertaNaoEmitida({ result }: { result: PjCertidaoResponse }) {
  const tone =
    result.classe === "PJ_REVISAO_MANUAL_DADOS_INSUFICIENTES" ||
    result.classe === "PJ_CADASTRO_NAO_LOCALIZADO" ||
    result.classe === "PJ_PARAMETRO_BUSCA_INVALIDO"
      ? "aviso"
      : "alerta";
  return (
    <div className={`pc-result ${tone}`} role="alert">
      <h3>{result.tituloResultado}</h3>
      <p>{result.mensagemUsuario}</p>
      <div className="pc-result-meta">
        <span>
          Código de consulta: <code>{result.codigoConsulta}</code>
        </span>
        <span>Data/hora: {new Date(result.dataHora).toLocaleString("pt-BR")}</span>
        {result.criterioBusca && <span>Busca: {CRITERIO_LABEL[result.criterioBusca]}</span>}
        {result.cnpjMascarado && <span>CNPJ: {result.cnpjMascarado}</span>}
        {result.nomeBuscado && <span>Nome buscado: {result.nomeBuscado}</span>}
        <span>Classe: {result.classe}</span>
      </div>
    </div>
  );
}

const DECISAO_LABEL: Record<PjCertidaoResponse["decisaoAutomatica"], string> = {
  EMITIR: "Emitir — prévia liberada para validação humana",
  NAO_EMITIR: "Não emitir — ocorrência localizada",
  ABSTER: "Abster-se — encaminhar para análise humana"
};

/**
 * Escopo declarado da pesquisa + decisão automática (Fundamentação Teórica
 * §2.3/§2.8/§2.9): torna explícito o que foi verificado, o que NÃO foi e qual
 * a decisão da tríade, para que "nada consta" não sugira inexistência absoluta.
 */
function EscopoPesquisaPanel({ result }: { result: PjCertidaoResponse }) {
  const esc = result.escopoPesquisa;
  if (!esc) return null;
  return (
    <details className="pc-escopo" style={{ marginTop: 12, fontSize: 12, color: "#444" }}>
      <summary style={{ cursor: "pointer", fontWeight: 600 }}>
        Escopo declarado da pesquisa · decisão: <strong>{DECISAO_LABEL[result.decisaoAutomatica]}</strong>
      </summary>
      <div style={{ marginTop: 8, lineHeight: 1.5 }}>
        <p style={{ margin: "4px 0" }}>
          <strong>Finalidade:</strong> {esc.finalidade}
        </p>
        <p style={{ margin: "4px 0" }}>
          <strong>Universo pesquisado:</strong> {esc.universoPesquisado.join("; ")}.
        </p>
        <p style={{ margin: "4px 0" }}>
          <strong>Referência temporal:</strong> {esc.referenciaTemporal}
        </p>
        <p style={{ margin: "4px 0" }}>
          <strong>Fontes NÃO cobertas por esta consulta:</strong> {esc.fontesNaoCobertas.join("; ")}.
        </p>
        <p style={{ margin: "4px 0", color: "#666" }}>{esc.meioAutenticacao}</p>
      </div>
    </details>
  );
}

export function ResultadoCertidaoPessoaJuridica({
  result,
  cnpjDigitado,
  razaoSocialDigitada
}: {
  result: PjCertidaoResponse;
  cnpjDigitado: string;
  razaoSocialDigitada: string;
}) {
  const ev = result.evidenciasAgregadas;
  const mostraEvidencias = result.classe !== "PJ_CNPJ_INVALIDO";
  const exibeBotaoPdfTeste = podeGerarPdfTeste(result);

  return (
    <div>
      {result.podeGerarPrevia && result.textoCertidaoPreliminar ? (
        <div className="pc-result ok">
          <h3>{result.tituloResultado}</h3>
          <p>{result.mensagemUsuario}</p>
          <PreviaCertidaoDocumento result={result} />
          <button
            type="button"
            className="pc-consultar"
            style={{ marginTop: 14 }}
            onClick={() => abrirPdfCertidao(result, cnpjDigitado, razaoSocialDigitada)}
          >
            Gerar PDF da prévia
          </button>
          <div className="pc-result-meta">
            {result.criterioBusca && <span>Busca: {CRITERIO_LABEL[result.criterioBusca]}</span>}
            {result.cnpjMascarado && <span>CNPJ: {result.cnpjMascarado}</span>}
            {result.nomeBuscado && <span>Nome buscado: {result.nomeBuscado}</span>}
            <span>Ambiente: {result.ambiente === "mock" ? "demonstração (dados fictícios)" : "base replicada"}</span>
          </div>
        </div>
      ) : (
        <>
          <AlertaNaoEmitida result={result} />
          {exibeBotaoPdfTeste && (
            <button
              type="button"
              className="pc-consultar"
              style={{ marginTop: 14 }}
              onClick={() => abrirPdfCertidao(result, cnpjDigitado, razaoSocialDigitada)}
            >
              Gerar PDF para teste
            </button>
          )}
        </>
      )}

      {mostraEvidencias && (
        <div className="pc-evidencias" aria-label="Evidências agregadas">
          <div className="pc-evidencia">
            <strong>{ev.totalProcessos}</strong> processo(s) de controle externo considerado(s)
          </div>
          {ev.totalProcessosExcluidosCompetenciaAdministrativa > 0 && (
            <div className="pc-evidencia">
              <strong>{ev.totalProcessosExcluidosCompetenciaAdministrativa}</strong> processo(s) administrativo(s)
              excluído(s)
            </div>
          )}
          {ev.totalProcessosExcluidosAposentadoriaPensao > 0 && (
            <div className="pc-evidencia">
              <strong>{ev.totalProcessosExcluidosAposentadoriaPensao}</strong> processo(s) de aposentadoria/pensão
              excluído(s)
            </div>
          )}
          {ev.totalProcessosSigilososConsiderados > 0 && (
            <div className="pc-evidencia">
              <strong>{ev.totalProcessosSigilososConsiderados}</strong> processo(s) sigiloso(s) considerado(s), sem
              identificação pública
            </div>
          )}
          {ev.totalProcessosDataHistoricaInconsistente > 0 && (
            <div className="pc-evidencia">
              <strong>{ev.totalProcessosDataHistoricaInconsistente}</strong> registro(s) anterior(es) a 1986 mantido(s)
              no resultado e encaminhado(s) para saneamento
            </div>
          )}
          {ev.totalCadastrosSemCnpj > 0 && (
            <div className="pc-evidencia">
              <strong>{ev.totalCadastrosSemCnpj}</strong> cadastro(s) sem CNPJ localizados por nome
            </div>
          )}
        </div>
      )}

      <EscopoPesquisaPanel result={result} />

      {result.validacaoReceita && <ValidacaoReceitaPanel validacao={result.validacaoReceita} />}

      {result.buscaAmpliada && <BuscaAmpliadaPanel busca={result.buscaAmpliada} />}

      {result.avisos.length > 0 && (
        <ul className="pc-avisos">
          {result.avisos.map((aviso) => (
            <li key={aviso}>{aviso}</li>
          ))}
        </ul>
      )}
    </div>
  );
}

const NOME_BUSCA_MIN = 5;

export const NOME_CERTIDAO = "Certidão de Não Consta como Interessado";
const TITULO_CERTIDAO = `${NOME_CERTIDAO} em Processo de Controle Externo`;

/**
 * Aba "Consulta": cartao azul centralizado com o campo de pesquisa e os botoes
 * LIMPAR FORMULARIO / PESQUISAR, no padrao das paginas de certidao do portal.
 */
export function ConsultaCertidaoPessoaJuridica() {
  const [criterio, setCriterio] = useState<"CNPJ" | "NOME">("CNPJ");
  const [cnpj, setCnpj] = useState("");
  const [razaoSocial, setRazaoSocial] = useState("");
  const [declarado, setDeclarado] = useState(false);
  const [loading, setLoading] = useState(false);
  const [erro, setErro] = useState<string | null>(null);
  const [result, setResult] = useState<PjCertidaoResponse | null>(null);

  const usaCnpj = criterio === "CNPJ";
  const usaNome = criterio === "NOME";
  const cnpjOk = isCnpjShapeValid(cnpj);
  const nomeOk = razaoSocial.trim().length >= NOME_BUSCA_MIN;
  const podeConsultar = (usaCnpj ? cnpjOk : nomeOk) && declarado && !loading;

  function alterarCriterio(novoCriterio: "CNPJ" | "NOME") {
    setCriterio(novoCriterio);
    setErro(null);
    setResult(null);
  }

  function limpar() {
    setCnpj("");
    setRazaoSocial("");
    setDeclarado(false);
    setErro(null);
    setResult(null);
  }

  async function consultar() {
    setLoading(true);
    setErro(null);
    setResult(null);
    try {
      const data = await api<PjCertidaoResponse>("/api/public/certidoes/pj/consultar", {
        method: "POST",
        body: JSON.stringify({
          cnpj: usaCnpj ? cnpj : undefined,
          nome: usaNome ? razaoSocial : undefined,
          razaoSocial: usaNome ? razaoSocial : undefined,
          modalidade: "NAO_HA_PROCESSO_AUTUADO"
        })
      });
      setResult(data);
    } catch (error) {
      setErro(error instanceof Error ? error.message : "Falha na consulta.");
    } finally {
      setLoading(false);
    }
  }

  return (
    <section aria-label={`Consulta — ${NOME_CERTIDAO}`}>
      <form
        className="pc-busca-card"
        onSubmit={(event) => {
          event.preventDefault();
          if (podeConsultar) void consultar();
        }}
      >
        <div className="pc-busca-criterio" role="radiogroup" aria-label="Buscar por">
          <button type="button" role="radio" aria-checked={usaCnpj} className={usaCnpj ? "active" : ""} onClick={() => alterarCriterio("CNPJ")}>
            CNPJ
          </button>
          <button type="button" role="radio" aria-checked={usaNome} className={usaNome ? "active" : ""} onClick={() => alterarCriterio("NOME")}>
            Nome / Razão social
          </button>
        </div>

        {usaCnpj ? (
          <>
            <label htmlFor="pc-cnpj">CNPJ</label>
            <input
              id="pc-cnpj"
              inputMode="text"
              autoComplete="off"
              placeholder="Digite o número do CNPJ"
              value={cnpj}
              aria-invalid={Boolean(cnpj && !cnpjOk)}
              className={cnpj && !cnpjOk ? "invalid" : ""}
              onChange={(event) => setCnpj(formatCnpjInput(event.target.value))}
            />
            <p className="pc-busca-hint">
              {cnpj && !cnpjOk
                ? "Informe os 14 caracteres do CNPJ (numérico ou, no novo formato da RFB, alfanumérico)."
                : "A pesquisa usa a raiz do CNPJ e abrange matriz e filiais."}
            </p>
          </>
        ) : (
          <>
            <label htmlFor="pc-razao">Nome ou razão social</label>
            <input
              id="pc-razao"
              maxLength={200}
              autoComplete="off"
              placeholder="Digite o nome ou a razão social"
              value={razaoSocial}
              aria-invalid={Boolean(razaoSocial && !nomeOk)}
              className={razaoSocial && !nomeOk ? "invalid" : ""}
              onChange={(event) => setRazaoSocial(event.target.value)}
            />
            <p className="pc-busca-hint">
              Informe ao menos {NOME_BUSCA_MIN} caracteres. Resultados por nome exigem validação humana.
            </p>
          </>
        )}

        <label className="pc-busca-declaracao">
          <input type="checkbox" checked={declarado} onChange={(event) => setDeclarado(event.target.checked)} />
          <span>Declaro que as informações foram conferidas para fins de consulta preliminar.</span>
        </label>
        {/* Submit invisivel: Enter no campo dispara a pesquisa. */}
        <button type="submit" hidden aria-hidden="true" tabIndex={-1} />
      </form>

      <p className="pc-aviso-mvp">
        Ambiente de prototipação interna (MVP). O resultado é preliminar, não possui validade oficial e está sujeito a
        validação humana.
      </p>

      <div className="pc-acoes">
        <button type="button" className="pc-btn-limpar" onClick={limpar} disabled={loading}>
          LIMPAR FORMULÁRIO
        </button>
        <button type="button" className="pc-btn-pesquisar" disabled={!podeConsultar} onClick={() => void consultar()}>
          {loading ? "PESQUISANDO..." : "PESQUISAR"}
        </button>
      </div>

      {erro && (
        <div className="pc-result alerta" role="alert">
          <h3>Falha na consulta</h3>
          <p>{erro}</p>
        </div>
      )}

      {result && (
        <div className="pc-resultado">
          <ResultadoCertidaoPessoaJuridica result={result} cnpjDigitado={cnpj} razaoSocialDigitada={razaoSocial} />
        </div>
      )}
    </section>
  );
}

type VerificacaoAutenticidade = {
  autentica: boolean;
  expirada: boolean;
  mensagem: string;
  dados: { codigoConsulta?: string; emitidaEm?: string; validaAte?: string; versaoRegra?: string } | null;
};

/** Aceita a URL de verificacao impressa na certidao ou apenas o token. */
function extrairToken(valor: string): string {
  const texto = valor.trim();
  try {
    const token = new URL(texto).searchParams.get("token");
    if (token) return token;
  } catch {
    // nao era URL: trata o texto como o proprio token
  }
  return texto;
}

/** Aba "Validação Certidão": confere o codigo de autenticidade da previa. */
export function ValidacaoCertidao() {
  const [codigo, setCodigo] = useState("");
  const [loading, setLoading] = useState(false);
  const [erro, setErro] = useState<string | null>(null);
  const [result, setResult] = useState<VerificacaoAutenticidade | null>(null);

  const token = extrairToken(codigo);
  const podeValidar = token.length >= 20 && !loading;

  async function validar() {
    setLoading(true);
    setErro(null);
    setResult(null);
    try {
      const data = await api<VerificacaoAutenticidade>(
        `/api/public/certidoes/verificar?token=${encodeURIComponent(token)}`
      );
      // Servidor sem a rota de verificacao devolve a SPA (HTML), nao JSON.
      if (typeof data?.autentica !== "boolean") throw new SyntaxError("sem rota de verificacao");
      setResult(data);
    } catch (error) {
      setErro(
        error instanceof SyntaxError
          ? "A validação de autenticidade não está disponível neste ambiente."
          : error instanceof Error
            ? error.message
            : "Falha na validação."
      );
    } finally {
      setLoading(false);
    }
  }

  const tom = result ? (result.autentica && !result.expirada ? "ok" : result.autentica ? "aviso" : "alerta") : null;

  return (
    <section aria-label="Validação de certidão">
      <form
        className="pc-busca-card"
        onSubmit={(event) => {
          event.preventDefault();
          if (podeValidar) void validar();
        }}
      >
        <label htmlFor="pc-validacao">Código de autenticidade</label>
        <input
          id="pc-validacao"
          autoComplete="off"
          placeholder="Cole o endereço ou o código de verificação"
          value={codigo}
          onChange={(event) => setCodigo(event.target.value)}
        />
        <p className="pc-busca-hint">Informado no rodapé da prévia, em “Autenticidade”.</p>
        <button type="submit" hidden aria-hidden="true" tabIndex={-1} />
      </form>

      <div className="pc-acoes">
        <button
          type="button"
          className="pc-btn-limpar"
          disabled={loading}
          onClick={() => {
            setCodigo("");
            setErro(null);
            setResult(null);
          }}
        >
          LIMPAR FORMULÁRIO
        </button>
        <button type="button" className="pc-btn-pesquisar" disabled={!podeValidar} onClick={() => void validar()}>
          {loading ? "VALIDANDO..." : "VALIDAR"}
        </button>
      </div>

      {erro && (
        <div className="pc-result alerta pc-resultado" role="alert">
          <h3>Falha na validação</h3>
          <p>{erro}</p>
        </div>
      )}

      {result && tom && (
        <div className={`pc-result ${tom} pc-resultado`} role="status">
          <h3>{result.mensagem}</h3>
          {result.dados && (
            <div className="pc-result-meta">
              {result.dados.codigoConsulta && (
                <span>
                  Código de consulta: <code>{result.dados.codigoConsulta}</code>
                </span>
              )}
              {result.dados.emitidaEm && <span>Emitida em: {new Date(result.dados.emitidaEm).toLocaleString("pt-BR")}</span>}
              {result.dados.validaAte && <span>Válida até: {new Date(result.dados.validaAte).toLocaleString("pt-BR")}</span>}
              {result.dados.versaoRegra && <span>Regra: {result.dados.versaoRegra}</span>}
            </div>
          )}
        </div>
      )}
    </section>
  );
}

/** Pagina da certidao no layout das paginas de servico do portal. */
export function CertidaoNaoConstaPage({ onVoltarCatalogo }: { onVoltarCatalogo: () => void }) {
  const [aba, setAba] = useState<"consulta" | "validacao">("consulta");
  const [mostraOrientacoes, setMostraOrientacoes] = useState(false);

  return (
    <main className="pc-servico">
      <div className="pc-container">
        <nav className="pc-breadcrumb" aria-label="Você está em">
          <span>Início</span>
          <span aria-hidden="true">&gt;</span>
          <span>Serviços</span>
          <span aria-hidden="true">&gt;</span>
          <button type="button" className="pc-breadcrumb-link" onClick={onVoltarCatalogo} title="Emissão de Certidões / Atestados">
            Emissão de Certidões / Atestados
          </button>
          <span aria-hidden="true">&gt;</span>
          <strong>{NOME_CERTIDAO}</strong>
        </nav>

        <h1 className="pc-servico-titulo">{TITULO_CERTIDAO} — Pessoa Jurídica</h1>

        <div className="pc-abas" role="tablist" aria-label="Opções da certidão">
          <button
            type="button"
            role="tab"
            aria-selected={aba === "consulta"}
            className={aba === "consulta" ? "active" : ""}
            onClick={() => setAba("consulta")}
          >
            Consulta CNPJ / Nome
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={aba === "validacao"}
            className={aba === "validacao" ? "active" : ""}
            onClick={() => setAba("validacao")}
          >
            Validação Certidão
          </button>
        </div>

        {/* As duas abas ficam montadas para preservar o que foi digitado ao alternar. */}
        <div role="tabpanel" hidden={aba !== "consulta"}>
          <ConsultaCertidaoPessoaJuridica />
        </div>
        <div role="tabpanel" hidden={aba !== "validacao"}>
          <ValidacaoCertidao />
        </div>

        <div className="pc-orientacoes-toggle">
          <button
            type="button"
            className={`pc-pill${mostraOrientacoes ? " active" : ""}`}
            aria-expanded={mostraOrientacoes}
            onClick={() => setMostraOrientacoes((valor) => !valor)}
          >
            Orientações - Pessoa Jurídica
          </button>
        </div>
        {mostraOrientacoes && <PessoaJuridicaOrientacoes />}
      </div>
    </main>
  );
}

const PATH_CERTIDAO_PJ = "/certidoes/pj";

function viewDoPath(pathname: string): "catalogo" | "certidao" {
  return pathname.replace(/\/$/, "") === PATH_CERTIDAO_PJ ? "certidao" : "catalogo";
}

export function PublicCertidoesPage() {
  const piloto = usePiloto();
  const [view, setView] = useState<"catalogo" | "certidao">(() => viewDoPath(window.location.pathname));
  const [mostraOrientacoesPj, setMostraOrientacoesPj] = useState(false);
  const cardsRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const aoVoltar = () => setView(viewDoPath(window.location.pathname));
    window.addEventListener("popstate", aoVoltar);
    return () => window.removeEventListener("popstate", aoVoltar);
  }, []);

  function navegar(destino: "catalogo" | "certidao") {
    const path = destino === "certidao" ? PATH_CERTIDAO_PJ : "/emissao-certidoes";
    if (window.location.pathname !== path) window.history.pushState(null, "", path);
    setView(destino);
    window.scrollTo({ top: 0 });
  }

  // PILOTO: nem o layout que lembra o portal oficial aparece. A pagina so diz
  // que a emissao nao existe aqui — e o servidor recusa a rota de qualquer forma.
  if (piloto.ativo) {
    return (
      <main className="pc-root piloto-sem-emissao">
        <h1 className="pc-title">Emissão de certidões — indisponível no piloto</h1>
        <AvisoEmissaoNoPiloto />
      </main>
    );
  }

  return (
    <div className="pc-root">
      <TcmspHeaderMock
        onGoToCards={() => {
          if (view === "catalogo") cardsRef.current?.scrollIntoView({ behavior: "smooth" });
          else navegar("catalogo");
        }}
      />

      {view === "certidao" ? (
        <CertidaoNaoConstaPage onVoltarCatalogo={() => navegar("catalogo")} />
      ) : (
        <main className="pc-container">
          <nav className="pc-breadcrumb" aria-label="Você está em">
            <span>Início</span>
            <span aria-hidden="true">&gt;</span>
            <span>Serviços</span>
            <span aria-hidden="true">&gt;</span>
            <strong>Emissão de Certidões / Atestados</strong>
          </nav>

          <h1 className="pc-servico-titulo">Emissão de Certidões e Atestados</h1>
          <p className="pc-subtitle-note">
            Ambiente de prototipação interna (MVP). Os serviços abaixo reproduzem o catálogo do portal oficial apenas
            como referência visual; o serviço ativo nesta validação é a {NOME_CERTIDAO} — Pessoa Jurídica, com busca por
            CNPJ ou nome.
          </p>

          <div ref={cardsRef}>
            <CertidaoCardGrid onAcessarPj={() => navegar("certidao")} />
          </div>

          <div className="pc-pills">
            <button type="button" className="pc-pill" title="Disponível apenas no portal oficial">
              Orientações - Pessoa Física
            </button>
            <button
              type="button"
              className={`pc-pill${mostraOrientacoesPj ? " active" : ""}`}
              onClick={() => setMostraOrientacoesPj((value) => !value)}
            >
              Orientações - Pessoa Jurídica
            </button>
            <button type="button" className="pc-pill" title="Disponível apenas no portal oficial">
              Dúvidas
            </button>
          </div>

          {mostraOrientacoesPj && <PessoaJuridicaOrientacoes />}
        </main>
      )}

      <TcmspFooterMock />
    </div>
  );
}
