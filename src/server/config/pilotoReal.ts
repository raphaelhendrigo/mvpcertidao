/**
 * PILOTO REAL RESTRITO — manifesto da release e guarda de inicialização.
 *
 * O piloto roda com DADOS REAIS de um snapshot congelado. O que torna isso
 * aceitável é que o ambiente seja exatamente o que foi revisado: este commit,
 * estes arquivos, este banco isolado, este snapshot, estas flags. "Exatamente"
 * não pode depender de alguém conferir o `.env` a olho — por isso a aplicação
 * compara a configuração com o MANIFESTO gerado pela release e RECUSA subir se
 * algo divergir. Falhar fechado aqui é barato; abrir com a flag errada pode
 * ligar a leitura da réplica, a exportação ou o banco errado.
 *
 * Módulo PURO na avaliação (`avaliarConfiguracaoPiloto`); a leitura de arquivo
 * e o hash dos arquivos ficam em funções separadas para teste.
 */

import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { z } from "zod";

export const FORMATO_MANIFESTO = "mvp-piloto-real-manifesto/1";
export const AMBIENTE_PILOTO = "piloto-real-snapshot";
export const PADRAO_BANCO_PILOTO = /^mvp_certidoes_piloto_real_\d{6}$/;
export const PADRAO_SNAPSHOT_ID = /^SNAPREAL-\d{8}-[0-9A-F]{8}$/;

/** Flags que o manifesto fixa. Qualquer divergência impede a partida. */
export const flagsManifestoSchema = z.object({
  CURADORIA_ENABLED: z.literal(true),
  ENABLE_REAL_DB: z.literal(false),
  ENABLE_MOCK_DATA: z.boolean(),
  ENABLE_SANEAMENTO_LAYER: z.literal(false),
  ENABLE_CNPJ_RECEITA_VALIDATION: z.literal(false),
  ENABLE_FINANCIAL_SOURCES: z.literal(false),
  APP_PERSISTENCE_PROVIDER: z.literal("sqljs"),
  FONTE_MODO: z.literal("snapshot_real"),
  PILOTO_EXPORTACAO_HABILITADA: z.literal(false),
  SESSION_INATIVIDADE_MINUTOS: z.number().int().min(5).max(120),
  // ADR-025: no piloto, ABSTER ou a politica estreita da emissao; NUNCA a compatibilidade.
  NO_ENTITY_MATCH_POLICY: z.enum(["ABSTER", "EMITIR_COM_RFB_E_BUSCA_AMPLIADA"]),
  APP_DB_OPERATION_MODE: z.literal("runtime"),
  EMISSAO_CNPJ_HABILITADA: z.boolean(),
  EMISSAO_RFB_ESPELHO_HABILITADO: z.boolean(),
  RFB_BASE_LOCAL_BANCO: z.string().regex(/^(|rfb_cnpj_\d{6})$/),
  /** Documento sai sempre como MINUTA no piloto. */
  CERTIDAO_VALIDADE_OFICIAL: z.literal(false),
  /** Classe sem cadastro nunca sai sem conferencia no piloto. */
  EMISSAO_SEM_CADASTRO_AUTOMATICA: z.literal(false)
});

export const manifestoSchema = z.object({
  formato: z.literal(FORMATO_MANIFESTO),
  commit: z.string().regex(/^[0-9a-f]{40}$/),
  branch: z.string().min(1),
  geradoEm: z.string().min(10),
  node: z.string().min(2),
  npm: z.string().min(1),
  lockfileSha256: z.string().regex(/^[0-9a-f]{64}$/),
  ambiente: z.literal(AMBIENTE_PILOTO),
  porta: z.number().int().positive(),
  host: z.string().min(1),
  bancoPiloto: z.string().regex(PADRAO_BANCO_PILOTO),
  usuarioRuntime: z.string().regex(/^[a-z][a-z0-9_]{2,60}$/),
  snapshotId: z.string().regex(PADRAO_SNAPSHOT_ID),
  snapshotBanco: z.string().regex(/^mvp_certidoes_snapshot_real_\d{8}$/),
  /** Último instante coberto pelos dados do snapshot (ISO 8601 UTC). */
  snapshotDataCorte: z.string().min(10),
  /** Quando a cópia de origem foi coletada (ISO 8601 UTC). */
  snapshotColetadoEm: z.string().min(10),
  inventarioHashAplicavel: z.string().regex(/^[0-9a-f]{64}$/),
  flags: flagsManifestoSchema,
  /** Caminho relativo (com `/`) -> SHA-256 de cada arquivo da release. */
  arquivos: z.record(z.string(), z.string().regex(/^[0-9a-f]{64}$/)),
  arquivosHash: z.string().regex(/^[0-9a-f]{64}$/)
});

export type ManifestoPiloto = z.infer<typeof manifestoSchema>;

/** Subconjunto do `env` que o piloto confere. */
export type EnvPiloto = {
  PILOTO_REAL_HABILITADO: boolean;
  APP_ENV: string;
  APP_PORT: number;
  APP_DB_DATABASE: string;
  APP_DB_EXECUTAR_COMO_USUARIO: string;
  APP_DB_OPERATION_MODE: string;
  APP_PERSISTENCE_PROVIDER: string;
  PILOTO_SNAPSHOT_ID: string;
  PILOTO_SNAPSHOT_BANCO: string;
  SQLSERVER_HOST: string;
  SQLSERVER_DATABASE: string;
  SQLITE_PATH: string;
  CURADORIA_ENABLED: boolean;
  ENABLE_REAL_DB: boolean;
  ENABLE_MOCK_DATA: boolean;
  ENABLE_SANEAMENTO_LAYER: boolean;
  ENABLE_CNPJ_RECEITA_VALIDATION: boolean;
  ENABLE_FINANCIAL_SOURCES: boolean;
  FONTE_MODO: string;
  PILOTO_EXPORTACAO_HABILITADA: boolean;
  SESSION_INATIVIDADE_MINUTOS: number;
  NO_ENTITY_MATCH_POLICY: string;
  EMISSAO_CNPJ_HABILITADA: boolean;
  EMISSAO_RFB_ESPELHO_HABILITADO: boolean;
  RFB_BASE_LOCAL_BANCO: string;
  CERTIDAO_VALIDADE_OFICIAL: boolean;
  EMISSAO_SEM_CADASTRO_AUTOMATICA: boolean;
};

export type FalhaPiloto = { codigo: string; mensagem: string };

/** Bancos que o piloto NUNCA usa como banco de trabalho. */
const BANCOS_PROIBIDOS = ["etcm", "mvp_certidoes_lab", "mvp_certidoes_ensaio", "mvp_certidoes_ensaio_vazio"];

/**
 * Confere a configuração contra o manifesto. Devolve TODAS as falhas, não só a
 * primeira: quem corrige o ambiente precisa da lista inteira.
 *
 * `commitDoBuild` vem do `build-info.json` gravado pela release dentro do
 * `dist/`; `null` significa que o build não foi feito pela release — e isso,
 * no piloto, é recusa.
 */
export function avaliarConfiguracaoPiloto(
  env: EnvPiloto,
  manifesto: ManifestoPiloto | null,
  commitDoBuild: string | null
): FalhaPiloto[] {
  if (!env.PILOTO_REAL_HABILITADO) return [];
  const f: FalhaPiloto[] = [];
  const falha = (codigo: string, mensagem: string) => f.push({ codigo, mensagem });

  // Regras que valem mesmo sem manifesto: nunca o banco errado, nunca a réplica.
  const banco = env.APP_DB_DATABASE.trim().toLowerCase();
  if (BANCOS_PROIBIDOS.includes(banco) || banco.startsWith("mvp_certidoes_snapshot_real_")) {
    falha("PILOTO_BANCO_PROIBIDO", `O banco '${banco}' nao e banco de trabalho do piloto.`);
  }
  if (!PADRAO_BANCO_PILOTO.test(banco)) {
    falha("PILOTO_BANCO_FORA_DO_PADRAO", "O banco do piloto deve seguir mvp_certidoes_piloto_real_AAAAMM.");
  }
  if (env.SQLSERVER_HOST.trim() !== "" || env.SQLSERVER_DATABASE.trim() !== "") {
    falha(
      "PILOTO_COM_CONEXAO_ETCM",
      "SQLSERVER_HOST/SQLSERVER_DATABASE preenchidos: o piloto nao conecta na replica nem em etcm."
    );
  }
  if (env.PILOTO_SNAPSHOT_BANCO.trim() !== "") {
    falha(
      "RUNTIME_COM_ACESSO_AO_SNAPSHOT",
      "PILOTO_SNAPSHOT_BANCO preenchido no servidor HTTP: o runtime nao le o snapshot-base; so o job controlado le."
    );
  }
  if (env.APP_DB_EXECUTAR_COMO_USUARIO.trim() === "") {
    falha(
      "PILOTO_SEM_USUARIO_RESTRITO",
      "APP_DB_EXECUTAR_COMO_USUARIO vazio: no piloto, todo lote roda como o usuario restrito do banco."
    );
  }
  const sqlite = path.resolve(env.SQLITE_PATH).toLowerCase();
  if (sqlite.includes(`${path.sep}mvp-certidoes-etcm${path.sep}data${path.sep}`)) {
    falha(
      "PILOTO_SQLITE_DO_SERVICO_ANTIGO",
      "SQLITE_PATH aponta para data/ do checkout do servico :8081. O piloto usa arquivo proprio."
    );
  }

  if (!manifesto) {
    falha("PILOTO_SEM_MANIFESTO", "Piloto habilitado sem manifesto de release valido (PILOTO_MANIFESTO_ARQUIVO).");
    return f;
  }

  if (!commitDoBuild) {
    falha("PILOTO_BUILD_SEM_IDENTIDADE", "O build nao traz build-info.json: nao foi produzido pela release do piloto.");
  } else if (commitDoBuild !== manifesto.commit) {
    falha("PILOTO_COMMIT_DIVERGENTE", `Build do commit ${commitDoBuild.slice(0, 12)}, manifesto ${manifesto.commit.slice(0, 12)}.`);
  }

  const igual = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();
  if (!igual(env.APP_ENV, manifesto.ambiente)) falha("PILOTO_AMBIENTE_DIVERGENTE", `APP_ENV='${env.APP_ENV}'.`);
  if (env.APP_PORT !== manifesto.porta) falha("PILOTO_PORTA_DIVERGENTE", `APP_PORT=${env.APP_PORT}, manifesto ${manifesto.porta}.`);
  if (!igual(env.APP_DB_DATABASE, manifesto.bancoPiloto)) falha("PILOTO_BANCO_DIVERGENTE", "APP_DB_DATABASE difere do manifesto.");
  if (!igual(env.APP_DB_EXECUTAR_COMO_USUARIO, manifesto.usuarioRuntime)) {
    falha("PILOTO_USUARIO_DIVERGENTE", "APP_DB_EXECUTAR_COMO_USUARIO difere do manifesto.");
  }
  if (env.PILOTO_SNAPSHOT_ID.trim() !== manifesto.snapshotId) falha("PILOTO_SNAPSHOT_DIVERGENTE", "PILOTO_SNAPSHOT_ID difere do manifesto.");

  const flagsAtuais: Record<string, unknown> = {
    CURADORIA_ENABLED: env.CURADORIA_ENABLED,
    ENABLE_REAL_DB: env.ENABLE_REAL_DB,
    ENABLE_MOCK_DATA: env.ENABLE_MOCK_DATA,
    ENABLE_SANEAMENTO_LAYER: env.ENABLE_SANEAMENTO_LAYER,
    ENABLE_CNPJ_RECEITA_VALIDATION: env.ENABLE_CNPJ_RECEITA_VALIDATION,
    ENABLE_FINANCIAL_SOURCES: env.ENABLE_FINANCIAL_SOURCES,
    APP_PERSISTENCE_PROVIDER: env.APP_PERSISTENCE_PROVIDER,
    FONTE_MODO: env.FONTE_MODO.trim().toLowerCase(),
    PILOTO_EXPORTACAO_HABILITADA: env.PILOTO_EXPORTACAO_HABILITADA,
    SESSION_INATIVIDADE_MINUTOS: env.SESSION_INATIVIDADE_MINUTOS,
    NO_ENTITY_MATCH_POLICY: env.NO_ENTITY_MATCH_POLICY,
    APP_DB_OPERATION_MODE: env.APP_DB_OPERATION_MODE,
    EMISSAO_CNPJ_HABILITADA: env.EMISSAO_CNPJ_HABILITADA,
    EMISSAO_RFB_ESPELHO_HABILITADO: env.EMISSAO_RFB_ESPELHO_HABILITADO,
    RFB_BASE_LOCAL_BANCO: env.RFB_BASE_LOCAL_BANCO.trim().toLowerCase(),
    CERTIDAO_VALIDADE_OFICIAL: env.CERTIDAO_VALIDADE_OFICIAL,
    EMISSAO_SEM_CADASTRO_AUTOMATICA: env.EMISSAO_SEM_CADASTRO_AUTOMATICA
  };
  for (const [nome, esperado] of Object.entries(manifesto.flags)) {
    if (flagsAtuais[nome] !== esperado) {
      falha("PILOTO_FLAG_DIVERGENTE", `${nome}=${String(flagsAtuais[nome])}, manifesto exige ${String(esperado)}.`);
    }
  }
  return f;
}

// ---------------------------------------------------------------------------
// Arquivos da release
// ---------------------------------------------------------------------------

export function sha256Arquivo(caminho: string): string {
  return createHash("sha256").update(fs.readFileSync(caminho)).digest("hex");
}

/** Hash da lista de arquivos: `caminho:sha` ordenado, uma linha por arquivo. */
export function hashDaListaDeArquivos(arquivos: Record<string, string>): string {
  const linhas = Object.keys(arquivos)
    .sort()
    .map((k) => `${k}:${arquivos[k]}`);
  return createHash("sha256").update(linhas.join("\n"), "utf8").digest("hex");
}

/** Lista recursiva (caminhos relativos com `/`) de um diretório. */
export function listarArquivos(raiz: string, base = raiz): string[] {
  const saida: string[] = [];
  for (const entrada of fs.readdirSync(raiz, { withFileTypes: true })) {
    const completo = path.join(raiz, entrada.name);
    if (entrada.isDirectory()) saida.push(...listarArquivos(completo, base));
    else saida.push(path.relative(base, completo).split(path.sep).join("/"));
  }
  return saida.sort();
}

/**
 * Confere os arquivos da release contra o manifesto: nenhum alterado, nenhum
 * faltando, NENHUM A MAIS. Um arquivo a mais em `dist/` é código que ninguém
 * revisou sendo servido.
 */
export function verificarArquivosDaRelease(raizRelease: string, manifesto: ManifestoPiloto): FalhaPiloto[] {
  const f: FalhaPiloto[] = [];
  if (hashDaListaDeArquivos(manifesto.arquivos) !== manifesto.arquivosHash) {
    f.push({ codigo: "PILOTO_MANIFESTO_ADULTERADO", mensagem: "arquivosHash nao confere com a lista do proprio manifesto." });
    return f;
  }
  const esperados = new Set(Object.keys(manifesto.arquivos));
  const presentes = listarArquivos(path.join(raizRelease, "dist")).map((r) => `dist/${r}`);
  for (const rel of presentes) {
    if (!esperados.has(rel)) f.push({ codigo: "PILOTO_ARQUIVO_NAO_DECLARADO", mensagem: `${rel} nao consta do manifesto.` });
  }
  for (const [rel, sha] of Object.entries(manifesto.arquivos)) {
    const completo = path.join(raizRelease, ...rel.split("/"));
    if (!fs.existsSync(completo)) {
      f.push({ codigo: "PILOTO_ARQUIVO_AUSENTE", mensagem: `${rel} ausente.` });
      continue;
    }
    if (sha256Arquivo(completo) !== sha) f.push({ codigo: "PILOTO_ARQUIVO_ALTERADO", mensagem: `${rel} difere do manifesto.` });
  }
  return f;
}

export function lerManifesto(caminho: string): { manifesto: ManifestoPiloto | null; erro: string | null } {
  if (caminho.trim() === "") return { manifesto: null, erro: "PILOTO_MANIFESTO_ARQUIVO vazio." };
  try {
    const bruto = JSON.parse(fs.readFileSync(caminho, "utf8")) as unknown;
    const r = manifestoSchema.safeParse(bruto);
    if (!r.success) return { manifesto: null, erro: `manifesto invalido: ${r.error.issues.map((i) => i.path.join(".")).join(", ")}` };
    return { manifesto: r.data, erro: null };
  } catch (e) {
    return { manifesto: null, erro: `manifesto ilegivel: ${e instanceof Error ? e.name : "erro"}` };
  }
}

/** `build-info.json` gravado pela release dentro de `dist/server/`. */
export function lerCommitDoBuild(dirServidor: string): string | null {
  try {
    const info = JSON.parse(fs.readFileSync(path.join(dirServidor, "build-info.json"), "utf8")) as { commit?: unknown };
    return typeof info.commit === "string" && /^[0-9a-f]{40}$/.test(info.commit) ? info.commit : null;
  } catch {
    return null;
  }
}

// ---------------------------------------------------------------------------
// Estado resolvido na partida (lido pelas rotas)
// ---------------------------------------------------------------------------

export type EstadoPiloto = {
  ativo: boolean;
  manifesto: ManifestoPiloto | null;
};

let estado: EstadoPiloto = { ativo: false, manifesto: null };

export function registrarEstadoPiloto(novo: EstadoPiloto): void {
  estado = novo;
}

export function estadoPiloto(): EstadoPiloto {
  return estado;
}
