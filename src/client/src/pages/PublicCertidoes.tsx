import { useRef, useState } from "react";
import { api } from "../api/client";
import type {
  PjBuscaAmpliada,
  PjCertidaoCriterioBusca,
  PjCertidaoModalidade,
  PjCertidaoResponse,
  PjOpcoesBusca,
  PjOperadorTermos,
  PjOrigemMatch
} from "../types";
import "../styles/public-certidoes.css";

/**
 * Pagina PUBLICA (sem login) de Emissao de Certidoes, com layout inspirado no
 * portal do TCM-SP. Recriada localmente: sem CDN, sem scripts do portal
 * oficial, sem assets externos. Toda saida e PREVIA de MVP sem validade
 * oficial; casos com vinculo/irregularidade vao para analise manual.
 */

function formatCnpjInput(value: string): string {
  const digits = value.replace(/\D/g, "").slice(0, 14);
  return digits
    .replace(/^(\d{2})(\d)/, "$1.$2")
    .replace(/^(\d{2})\.(\d{3})(\d)/, "$1.$2.$3")
    .replace(/\.(\d{3})(\d)/, ".$1/$2")
    .replace(/(\d{4})(\d)/, "$1-$2");
}

function isCnpjShapeValid(value: string): boolean {
  return value.replace(/\D/g, "").length === 14;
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
    "Carta de Serviços\nao Usuário",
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
      <div className="pc-topbar">
        <span>Início</span>
        <span>Portal do Servidor</span>
        <span>Fale Conosco</span>
        <span>Entrar</span>
      </div>
      <header className="pc-header">
        <div className="pc-logo">
          <div className="pc-logo-mark">
            TCM<span>SP</span>
          </div>
          <div className="pc-logo-caption">TRIBUNAL DE CONTAS DO MUNICÍPIO DE SÃO PAULO</div>
        </div>
      </header>
      <nav className="pc-mainmenu" aria-label="Menu principal (visual)">
        {menu.map((item) => (
          <span key={item}>{item}</span>
        ))}
      </nav>
      <nav className="pc-services" aria-label="Serviços">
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
      </nav>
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
    titulo: "Emissão de Certidão Negativa por CNPJ - Pessoa Jurídica",
    descricao: "Não há processo autuado tendo como interessada a requerente (MVP em validação)",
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
          <strong>Certidões em validação:</strong> (1) "não há processo autuado tendo como interessada a requerente" e
          (2) "não constam contas julgadas irregulares em processos transitados em julgado nos últimos oito anos".
        </li>
        <li>Quando houver vínculo processual, irregularidade ou dado ambíguo, o pedido é encaminhado para análise manual.</li>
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
 * Autoridades que constam do modelo oficial da certidao (Unidade Tecnica de
 * Protocolo e Autuacao). Atualizar aqui quando houver mudanca de titulares.
 */
const CERTIDAO_AUTORIDADES = {
  digitou: { nome: "Marcelo Gishitomi Barbieri", cargo: "Supervisor da Unidade Técnica de Protocolo e Autuação" },
  conferiu1: { nome: "Ramon Dumont Ramos", cargo: "Coordenador Processual" },
  conferiu2: { nome: "Élio Esteves Júnior", cargo: "Secretário-Geral" },
  subscreve: { nome: "Domingos Dissei", cargo: "Conselheiro Presidente" }
};

/**
 * Gera a certidao em janela de impressao A4 (Salvar como PDF do navegador)
 * fiel ao modelo oficial da Unidade Tecnica de Protocolo e Autuacao: brasao
 * TCMSP (recriado localmente em SVG), titulo, numeracao e-TCM (em branco para
 * atribuicao pelo protocolo), corpo unico justificado com autoridades e
 * preenchimento *-*- ate o fim. Mantida apenas uma linha discreta de
 * rastreabilidade do MVP no rodape (regra validada em 2026-07-02).
 */
function abrirPdfCertidao(result: PjCertidaoResponse, cnpjDigitado: string, razaoSocialDigitada: string) {
  const razao = escapeHtml((razaoSocialDigitada || "A REQUERENTE").trim().toUpperCase());
  const cnpj = escapeHtml(cnpjDigitado);
  const data = dataPorExtenso(result.dataHora);
  const codigo = escapeHtml(result.codigoConsulta);
  const ano = new Date(result.dataHora).getFullYear();
  const a = CERTIDAO_AUTORIDADES;

  const objeto =
    result.modalidade === "NAO_HA_PROCESSO_AUTUADO"
      ? `que não há processo autuado neste Tribunal, até a data da petição, tendo como interessado o requerente.`
      : `que, até a data da petição, não constam processos que atendam às condições solicitadas, consistentes em ` +
        `contas julgadas irregulares em processos transitados em julgado nos últimos oito anos, no âmbito deste Tribunal.`;

  const identificacao = cnpjDigitado.trim()
    ? `<strong>${razao}</strong>, inscrito no <strong>CNPJ ${cnpj}</strong> e`
    : `<strong>${razao}</strong>,`;

  const corpo =
    `<span class="sp">C E R T I F I C O</span>, a pedido do ${identificacao} ` +
    `devidamente autorizado pelo Excelentíssimo Conselheiro Presidente ` +
    `${a.subscreve.nome}, ${objeto} Tribunal de Contas do Município de São Paulo. ` +
    `Eu, <strong><em>${a.digitou.nome}</em></strong>, ${a.digitou.cargo}, digitei. ` +
    `Eu, <strong><em>${a.conferiu1.nome}</em></strong>, ${a.conferiu1.cargo}, e eu, ` +
    `<strong><em>${a.conferiu2.nome}</em></strong>, ${a.conferiu2.cargo}, conferimos. ` +
    `Eu, <strong><em>${a.subscreve.nome}</em></strong>, ${a.subscreve.cargo}, a subscrevo. ` +
    `São Paulo, ${data}.`;

  const filler = "*-".repeat(220);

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
  .meta {
    margin-top: 26px;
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

  <div class="meta">
    Minuta gerada pelo MVP de certidões em ${escapeHtml(new Date(result.dataHora).toLocaleString("pt-BR"))} ·
    código de consulta ${codigo} · regra ${escapeHtml(result.versaoRegra)} ·
    fonte: ${result.ambiente === "mock" ? "demonstração (dados fictícios)" : "base replicada eTCM (somente leitura)"} ·
    sujeita a conferência e atribuição de número e-TCM.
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
        {new Date(result.dataHora).toLocaleString("pt-BR")} · Regra: <code>{result.versaoRegra}</code>
      </div>
      <div className="pc-doc-tarja">MVP — PRÉVIA PARA VALIDAÇÃO HUMANA. NÃO POSSUI VALIDADE OFICIAL.</div>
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
            {processosAdicionais.slice(0, 8).map((item) => {
              const origens = origensDoProcesso(item);
              return (
                <li key={item.processo}>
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
  const mostraEvidencias = result.modalidade === "IRREGULAR_TRANSITO_8_ANOS" && result.classe !== "PJ_CNPJ_INVALIDO";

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
        <AlertaNaoEmitida result={result} />
      )}

      {mostraEvidencias && (
        <div className="pc-evidencias" aria-label="Evidências agregadas">
          <div className="pc-evidencia">
            <strong>{ev.totalProcessos}</strong> processos verificados
          </div>
          <div className="pc-evidencia">
            <strong>{ev.totalProcessosComTransitoDesdeCorte}</strong> com trânsito desde{" "}
            {result.regraTemporal?.cutoffDateExibicao ?? "o corte fixo"}
          </div>
          <div className="pc-evidencia">
            <strong>{ev.totalIrregularesComTransitoDesdeCorte}</strong> com resultado irregular dentro do corte
          </div>
          {ev.totalJulgamentosTransitoForaDoCorte > 0 && (
            <div className="pc-evidencia">
              <strong>{ev.totalJulgamentosTransitoForaDoCorte}</strong> julgamento(s) fora do corte temporal
              (anteriores ao corte; localizados e rastreáveis)
            </div>
          )}
          {ev.totalCadastrosSemCnpj > 0 && (
            <div className="pc-evidencia">
              <strong>{ev.totalCadastrosSemCnpj}</strong> cadastro(s) sem CNPJ localizados por nome
            </div>
          )}
        </div>
      )}

      {result.regraTemporal && result.modalidade === "IRREGULAR_TRANSITO_8_ANOS" && (
        <p style={{ margin: "10px 0 0", fontSize: 12, color: "#666" }}>
          Critério temporal: <strong>corte fixo em {result.regraTemporal.cutoffDateExibicao}</strong> (inclusive),
          aplicado sobre a data de fim do trânsito em julgado — não é janela móvel de 8 anos. Regra{" "}
          <code>{result.regraTemporal.ruleVersion}</code>; processos anteriores ao corte permanecem listados como
          "fora do corte temporal".
        </p>
      )}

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

function parseTermosInput(value: string): string[] {
  const termos = value
    .split(";")
    .map((termo) => termo.trim())
    .filter(Boolean);
  const vistos = new Set<string>();
  return termos.filter((termo) => {
    const chave = termo.toLocaleUpperCase("pt-BR");
    if (vistos.has(chave)) return false;
    vistos.add(chave);
    return true;
  });
}

export function ConsultaCertidaoPessoaJuridica() {
  const [modalidade, setModalidade] = useState<PjCertidaoModalidade>("NAO_HA_PROCESSO_AUTUADO");
  const [criterio, setCriterio] = useState<PjCertidaoCriterioBusca>("CNPJ_NOME");
  const [cnpj, setCnpj] = useState("");
  const [razaoSocial, setRazaoSocial] = useState("");
  const [modoExato, setModoExato] = useState(false);
  const [operadorTermos, setOperadorTermos] = useState<PjOperadorTermos>("E");
  const [termosBusca, setTermosBusca] = useState("");
  const [termosExceto, setTermosExceto] = useState("");
  const [declarado, setDeclarado] = useState(false);
  const [loading, setLoading] = useState(false);
  const [erro, setErro] = useState<string | null>(null);
  const [result, setResult] = useState<PjCertidaoResponse | null>(null);

  const usaCnpj = criterio !== "NOME";
  const usaNome = criterio !== "CNPJ";
  const cnpjOk = isCnpjShapeValid(cnpj);
  const nomeOk = razaoSocial.trim().length >= NOME_BUSCA_MIN;
  const podeConsultar = (!usaCnpj || cnpjOk) && (!usaNome || nomeOk) && declarado && !loading;

  async function consultar() {
    setLoading(true);
    setErro(null);
    setResult(null);
    try {
      const termos = parseTermosInput(termosBusca);
      const exceto = parseTermosInput(termosExceto);
      const opcoesBusca: PjOpcoesBusca = {
        modoExato,
        operadorTermos,
        ...(termos.length > 0 ? { termos } : {}),
        ...(exceto.length > 0 ? { exceto } : {})
      };
      const data = await api<PjCertidaoResponse>("/api/public/certidoes/pj/consultar", {
        method: "POST",
        body: JSON.stringify({
          cnpj: usaCnpj ? cnpj : undefined,
          nome: usaNome ? razaoSocial : undefined,
          razaoSocial: razaoSocial || undefined,
          modalidade,
          opcoesBusca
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
    <section className="pc-form-section" aria-label="Emissão de Certidão Negativa por CNPJ">
      <h2>Emissão de Certidão Negativa por CNPJ - Pessoa Jurídica</h2>
      <p style={{ margin: 0, fontSize: 13, color: "#666" }}>
        Resultado preliminar do MVP — não substitui certidão oficial e requer validação humana.
      </p>

      <div className="pc-tabs" role="tablist">
        <button
          type="button"
          role="tab"
          aria-selected={modalidade === "NAO_HA_PROCESSO_AUTUADO"}
          className={`pc-tab${modalidade === "NAO_HA_PROCESSO_AUTUADO" ? " active" : ""}`}
          onClick={() => setModalidade("NAO_HA_PROCESSO_AUTUADO")}
        >
          Não há processo autuado
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={modalidade === "IRREGULAR_TRANSITO_8_ANOS"}
          className={`pc-tab${modalidade === "IRREGULAR_TRANSITO_8_ANOS" ? " active" : ""}`}
          onClick={() => setModalidade("IRREGULAR_TRANSITO_8_ANOS")}
        >
          Contas julgadas irregulares - últimos 8 anos
        </button>
      </div>

      <fieldset className="pc-criterio" style={{ border: "none", margin: "12px 0 0", padding: 0 }}>
        <legend style={{ fontSize: 13, fontWeight: 700, marginBottom: 6 }}>Buscar por</legend>
        <div style={{ display: "flex", gap: 18, flexWrap: "wrap", fontSize: 14 }}>
          <label style={{ display: "flex", alignItems: "center", gap: 6 }}>
            <input
              type="radio"
              name="pc-criterio"
              checked={criterio === "CNPJ_NOME"}
              onChange={() => setCriterio("CNPJ_NOME")}
            />
            <span>CNPJ + Nome (recomendado)</span>
          </label>
          <label style={{ display: "flex", alignItems: "center", gap: 6 }}>
            <input type="radio" name="pc-criterio" checked={criterio === "CNPJ"} onChange={() => setCriterio("CNPJ")} />
            <span>Somente CNPJ</span>
          </label>
          <label style={{ display: "flex", alignItems: "center", gap: 6 }}>
            <input type="radio" name="pc-criterio" checked={criterio === "NOME"} onChange={() => setCriterio("NOME")} />
            <span>Somente Nome/Razão social</span>
          </label>
        </div>
        <div className="pc-hint" style={{ marginTop: 4 }}>
          Cadastros antigos do eTCM podem não ter CNPJ preenchido; a busca combinada (CNPJ + Nome) reduz o risco de
          processos não localizados.
        </div>
      </fieldset>

      <div className="pc-form-grid">
        <div className="pc-field">
          <label htmlFor="pc-cnpj">CNPJ{usaCnpj ? "" : " (não usado neste critério)"}</label>
          <input
            id="pc-cnpj"
            inputMode="numeric"
            placeholder="00.000.000/0000-00"
            value={cnpj}
            disabled={!usaCnpj}
            className={usaCnpj && cnpj && !cnpjOk ? "invalid" : ""}
            onChange={(event) => setCnpj(formatCnpjInput(event.target.value))}
          />
          {usaCnpj && cnpj && !cnpjOk && <div className="pc-hint">Informe os 14 dígitos do CNPJ.</div>}
        </div>
        <div className="pc-field">
          <label htmlFor="pc-razao">
            Razão social / Nome da requerente{usaNome ? "" : " (opcional, só para exibição na prévia)"}
          </label>
          <input
            id="pc-razao"
            maxLength={200}
            placeholder={usaNome ? "Nome usado na busca e na prévia da certidão" : "Nome que constará na prévia da certidão"}
            value={razaoSocial}
            className={usaNome && razaoSocial && !nomeOk ? "invalid" : ""}
            onChange={(event) => setRazaoSocial(event.target.value)}
          />
          <div className="pc-hint">
            {usaNome
              ? `Usado na busca por nome (mínimo ${NOME_BUSCA_MIN} caracteres) e na exibição da prévia; não é registrado em logs.`
              : "Usado apenas na exibição da prévia; não é registrado em logs."}
          </div>
        </div>
      </div>

      <details className="pc-advanced-search">
        <summary>Opções avançadas de busca</summary>
        <div className="pc-advanced-grid">
          <label className="pc-check-option">
            <input type="checkbox" checked={modoExato} onChange={(event) => setModoExato(event.target.checked)} />
            <span>
              <strong>Busca exata</strong>
              <small>Restringe a busca por nome à forma normalizada exata, sem expansão por termos ou abreviações.</small>
            </span>
          </label>

          <div className="pc-field">
            <label htmlFor="pc-operador-termos">Operador entre os termos</label>
            <select
              id="pc-operador-termos"
              value={operadorTermos}
              onChange={(event) => setOperadorTermos(event.target.value as PjOperadorTermos)}
            >
              <option value="E">E — todos os termos</option>
              <option value="OU">Ou — qualquer termo</option>
            </select>
          </div>

          <div className="pc-field pc-field-wide">
            <label htmlFor="pc-termos-busca">Termos opcionais</label>
            <input
              id="pc-termos-busca"
              maxLength={500}
              placeholder="Separe os termos por ponto e vírgula"
              value={termosBusca}
              onChange={(event) => setTermosBusca(event.target.value)}
              aria-describedby="pc-termos-busca-hint"
            />
            <div className="pc-hint" id="pc-termos-busca-hint">
              Se ficar vazio, os termos serão derivados do nome informado, quando aplicável.
            </div>
          </div>

          <div className="pc-field pc-field-wide">
            <label htmlFor="pc-termos-exceto">Termos a excluir (Exceto)</label>
            <input
              id="pc-termos-exceto"
              maxLength={500}
              placeholder="Separe os termos de exclusão por ponto e vírgula"
              value={termosExceto}
              onChange={(event) => setTermosExceto(event.target.value)}
              aria-describedby="pc-termos-exceto-hint"
            />
            <div className="pc-hint" id="pc-termos-exceto-hint">
              Resultados que contenham qualquer termo informado aqui serão excluídos da camada por termos.
            </div>
          </div>
        </div>
      </details>

      <label className="pc-declaracao">
        <input type="checkbox" checked={declarado} onChange={(event) => setDeclarado(event.target.checked)} />
        <span>Declaro que as informações foram conferidas para fins de consulta preliminar.</span>
      </label>

      <button type="button" className="pc-consultar" disabled={!podeConsultar} onClick={() => void consultar()}>
        {loading ? "Consultando..." : "Consultar"}
      </button>

      {erro && (
        <div className="pc-result alerta" role="alert" style={{ marginTop: 18 }}>
          <h3>Falha na consulta</h3>
          <p>{erro}</p>
        </div>
      )}

      {result && (
        <div style={{ marginTop: 20 }}>
          <ResultadoCertidaoPessoaJuridica result={result} cnpjDigitado={cnpj} razaoSocialDigitada={razaoSocial} />
        </div>
      )}
    </section>
  );
}

export function PublicCertidoesPage() {
  const [mostraOrientacoesPj, setMostraOrientacoesPj] = useState(false);
  const [mostraFormulario, setMostraFormulario] = useState(false);
  const cardsRef = useRef<HTMLDivElement | null>(null);
  const formRef = useRef<HTMLDivElement | null>(null);

  function abrirFormulario() {
    setMostraFormulario(true);
    window.setTimeout(() => formRef.current?.scrollIntoView({ behavior: "smooth", block: "start" }), 30);
  }

  return (
    <div className="pc-root">
      <TcmspHeaderMock onGoToCards={() => cardsRef.current?.scrollIntoView({ behavior: "smooth" })} />

      <div className="pc-breadcrumb">
        <span>Home</span>
        <span aria-hidden="true">&gt;</span>
        <span>Serviços</span>
        <span aria-hidden="true">&gt;</span>
        <strong>Emissão de Certidões / Atestados</strong>
      </div>

      <h1 className="pc-title">Emissão de Certidões e Atestados</h1>
      <p className="pc-subtitle-note">
        Ambiente de prototipação interna (MVP). Os serviços abaixo reproduzem o catálogo do portal oficial apenas como
        referência visual; o serviço ativo nesta validação é a certidão por CNPJ para Pessoa Jurídica.
      </p>

      <div ref={cardsRef}>
        <CertidaoCardGrid onAcessarPj={abrirFormulario} />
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

      {mostraFormulario && (
        <div ref={formRef}>
          <ConsultaCertidaoPessoaJuridica />
        </div>
      )}

      <footer className="pc-footer">
        <span>TRIBUNAL DE CONTAS DO MUNICÍPIO DE SÃO PAULO — MVP interno de triagem de certidões (TCC MBA USP).</span>
        <span>Resultado preliminar. Não substitui certidão oficial.</span>
      </footer>
    </div>
  );
}
