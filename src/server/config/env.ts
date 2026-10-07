import path from "node:path";
import dotenv from "dotenv";
import { z } from "zod";

dotenv.config({ quiet: true });

const boolFromString = (defaultValue: "true" | "false") =>
  z
    .string()
    .default(defaultValue)
    .transform((value) => ["1", "true", "yes", "sim"].includes(value.toLowerCase()));

const envSchema = z.object({
  APP_ENV: z.string().default("development"),
  APP_HOST: z.string().default("0.0.0.0"),
  APP_PORT: z.coerce.number().int().positive().default(8081),
  APP_BASE_URL: z.string().url().default("http://localhost:8081"),
  APP_DEMO_MODE: z.enum(["auto", "true", "false"]).default("auto"),
  // Aliases explicitos exigidos pelo escopo do MVP. ENABLE_MOCK_DATA=true forca modo demo
  // (sem conexao real). ENABLE_REAL_DB=false tambem forca demo. LOG_LEVEL e informativo.
  ENABLE_MOCK_DATA: boolFromString("false"),
  ENABLE_REAL_DB: boolFromString("true"),
  // Fontes financeiras complementares (SIS.Divida, etce.multa[s], ...):
  // camada adaptavel com descoberta de metadados; desligar se NTI orientar.
  ENABLE_FINANCIAL_SOURCES: boolFromString("true"),
  // ------------------------------------------------------------------
  // Frente de saneamento (docs/saneamento). A base etcm e SOMENTE leitura;
  // escrita apenas no SQLite local e em data/saneamento/. O banco/schema
  // paralelo (SANEAMENTO_SQLSERVER_*) e fase futura condicionada a
  // autorizacao formal do DBA — por padrao fica vazio e NAO e usado.
  // ------------------------------------------------------------------
  ENABLE_SANEAMENTO_LAYER: boolFromString("false"),
  // ------------------------------------------------------------------
  // CURADORIA HUMANA (docs/curadoria). Modulo dos dois servidores da CP.
  //
  // DESLIGADO por padrao, e a razao NAO e cautela generica: o modulo persiste
  // via contrato ASSINCRONO `PersistenceProvider`, cuja unica implementacao viva
  // e SQL Server, com T-SQL (ROWVERSION, OUTPUT, SYSUTCDATETIME). O runtime do
  // MVP ainda usa sql.js. Enquanto isso, a curadoria abre a SUA PROPRIA conexao
  // SQL Server (APP_DB_*).
  //
  // LIGAR ISTO **NAO** E O CORTE DE PROVIDER. `APP_PERSISTENCE_PROVIDER`
  // continua `sqljs`, os 9 consumidores sincronos continuam pendentes e
  // `cutoverReadiness` continua recusando o corte. Sao coisas diferentes: aqui
  // um modulo novo usa o contrato novo; la a persistencia inteira migraria.
  // ------------------------------------------------------------------
  CURADORIA_ENABLED: boolFromString("false"),
  /** Minutos de validade da reserva de um caso (§10.4). */
  CURADORIA_RESERVA_MINUTOS: z.coerce.number().int().positive().max(480).default(30),
  // ------------------------------------------------------------------
  // CONTRATO DE FONTE (docs/curadoria, §7 do prompt de evolucao).
  //
  // `demo` e o default SEGURO: um erro de digitacao em FONTE_MODO nao pode
  // promover o laboratorio a fonte institucional.
  //
  // `production_readonly` e entregue PREPARADO e DESATIVADO. Ativa-lo exige
  // DOIS reconhecimentos separados, porque sao fatos diferentes: ter permissao
  // para LER a producao nao e o mesmo que ter certeza de que a conexao nao
  // ESCREVE. Ver src/server/domain/fonte/contratoFonte.ts.
  // ------------------------------------------------------------------
  FONTE_MODO: z.string().default("demo"),
  FONTE_PRODUCAO_AUTORIZADA: boolFromString("false"),
  FONTE_PRODUCAO_SOMENTE_LEITURA_CONFIRMADA: boolFromString("false"),
  /** Identidade LOGICA do ambiente de origem, ex.: "etcm-homologacao". */
  FONTE_AMBIENTE: z.string().default("nao-declarado"),
  /**
   * Mecanismo REAL de atualizacao da copia. `DESCONHECIDO` e a resposta correta
   * enquanto ninguem tiver perguntado ao DBA — nao e falta de preenchimento.
   */
  FONTE_MECANISMO: z.string().default("DESCONHECIDO"),
  /** Instante conhecido da ultima atualizacao (ISO 8601). Vazio = nao se sabe. */
  FONTE_ATUALIZADA_EM: z.string().default(""),
  /** MEDIDA, DECLARADA ou DESCONHECIDA. */
  FONTE_QUALIDADE_ATUALIDADE: z.string().default("DESCONHECIDA"),
  /** Idade maxima tolerada para sustentar uma conclusao NEGATIVA. */
  FONTE_TOLERANCIA_HORAS: z.coerce.number().positive().max(8760).default(24),
  // ------------------------------------------------------------------
  // PILOTO REAL RESTRITO (docs/piloto-real). Dados REAIS de um SNAPSHOT
  // congelado, num banco de trabalho ISOLADO, sem efeito na certidao oficial.
  //
  // Desligado por padrao. Ligado, a aplicacao passa a exigir o MANIFESTO da
  // release e FALHA FECHADA se commit, banco, porta, snapshot ou flags nao
  // corresponderem a ele (config/pilotoReal.ts). `FONTE_MODO=snapshot_real` so
  // e aceito com o piloto ligado, e o piloto so aceita `snapshot_real`.
  // ------------------------------------------------------------------
  PILOTO_REAL_HABILITADO: boolFromString("false"),
  /** Caminho do manifesto JSON da release do piloto (fora do repositorio). */
  PILOTO_MANIFESTO_ARQUIVO: z.string().default(""),
  /** Identificador do snapshot-base que o banco do piloto recebeu. */
  PILOTO_SNAPSHOT_ID: z.string().default(""),
  /**
   * Banco do SNAPSHOT-BASE. SO o job controlado (detector) o configura: o
   * servidor HTTP RECUSA iniciar com ele preenchido — o runtime nao le o
   * snapshot diretamente.
   */
  PILOTO_SNAPSHOT_BANCO: z.string().default(""),
  /** Usuario SEM LOGIN, dentro do snapshot-base, que o job impersona para ler. */
  PILOTO_SNAPSHOT_USUARIO_LEITOR: z.string().default("piloto_leitor_snapshot"),
  /** Exportacao de dados (CSV/XLSX) no piloto: DESLIGADA por padrao. */
  PILOTO_EXPORTACAO_HABILITADA: boolFromString("false"),
  // ------------------------------------------------------------------
  // Sessao: tempo maximo de INATIVIDADE (minutos). 0 = comportamento anterior
  // (expiracao absoluta de 1 dia, sem janela de inatividade). O piloto real
  // exige valor > 0 (verificado contra o manifesto).
  // ------------------------------------------------------------------
  SESSION_INATIVIDADE_MINUTOS: z.coerce.number().int().min(0).max(480).default(0),
  // Senha PROVISÓRIA (bootstrap, redefinição ou senha gerada no provisionamento):
  // horas até expirar sem troca. Expirada, o login é recusado
  // (SENHA_PROVISORIA_EXPIRADA) e só o operador redefine.
  SENHA_PROVISORIA_VALIDADE_HORAS: z.coerce.number().int().min(1).max(720).default(72),
  // Rede: lista de IPs/CIDR que podem falar com o servidor (vazia = qualquer um,
  // comportamento anterior). Aplicada antes de qualquer rota. Não muda o bind.
  PILOTO_IPS_PERMITIDOS: z.string().default(""),
  SANEAMENTO_SOURCE: z.enum(["sqlite", "mock"]).default("sqlite"),
  SANEAMENTO_SQLSERVER_DATABASE: z.string().default(""),
  SANEAMENTO_SQLSERVER_SCHEMA: z.string().default("certidoes_saneamento"),
  SANEAMENTO_BATCH_SIZE: z.coerce.number().int().positive().default(500),
  SANEAMENTO_MAX_ROWS: z.coerce.number().int().positive().default(10000),
  SANEAMENTO_DRY_RUN: boolFromString("true"),
  SANEAMENTO_ALLOW_REAL_RUN: boolFromString("false"),
  // ------------------------------------------------------------------
  // CORTE DE MIGRACAO dos sistemas legados (DECISAO do autor 2026-07-15):
  // 2018-08-19 e a data da carga migrada (regra operacional definida com o
  // DBA) — a base replicada so e completa a partir dela. NAO e o criterio
  // da certidao: o criterio da modalidade 2 e a janela MOVEL de 8 anos
  // ("consulta - 8 anos"); o corte apenas limita ate onde a automacao pode
  // AFIRMAR ausencia (evidencia positiva encontrada antes do corte, dentro
  // da janela, CONTA). Mudanca futura exige nova versao de regra +
  // auditoria (docs/REGRAS_NEGOCIO.md §2, docs/pendencias-regra-negocio.md).
  // ------------------------------------------------------------------
  CERTIDAO_CNPJ_CUTOFF_DATE: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/, "Formato esperado: YYYY-MM-DD")
    .default("2018-08-19"),
  // ------------------------------------------------------------------
  // Validacao do CNPJ em dados publicos da Receita Federal (fonte
  // INFORMATIVA: nunca bloqueia sozinha; casos nao-ativos/nao-encontrados
  // apenas marcam revisao manual). Envia SOMENTE o CNPJ (dado publico) ao
  // provedor; a autorizacao institucional definitiva segue registrada em
  // docs/pendencias-regra-negocio.md item 9.
  // ------------------------------------------------------------------
  ENABLE_CNPJ_RECEITA_VALIDATION: boolFromString("false"),
  CNPJ_RECEITA_PROVIDER_URL: z.string().default("https://brasilapi.com.br/api/cnpj/v1"),
  CNPJ_RECEITA_TIMEOUT_MS: z.coerce.number().int().positive().default(8000),
  LOG_LEVEL: z.enum(["debug", "info", "warn", "error"]).default("info"),
  /** Diretorio do arquivo de log (relativo ao cwd ou absoluto). */
  LOG_DIR: z.string().default("./logs"),
  SQLSERVER_HOST: z.string().default(""),
  SQLSERVER_PORT: z.coerce.number().int().positive().default(1433),
  SQLSERVER_DATABASE: z.string().default(""),
  SQLSERVER_ENCRYPT: boolFromString("true"),
  SQLSERVER_TRUST_SERVER_CERTIFICATE: boolFromString("true"),
  SQLSERVER_CONNECTION_TIMEOUT_MS: z.coerce.number().int().positive().default(15000),
  SQLSERVER_REQUEST_TIMEOUT_MS: z.coerce.number().int().positive().default(30000),
  SQLSERVER_AUTH_MODE: z.enum(["sql", "windows"]).default("sql"),
  SQLSERVER_ODBC_DRIVER: z.string().default("ODBC Driver 18 for SQL Server"),
  SQLSERVER_USER: z.string().default(""),
  SQLSERVER_PASSWORD: z.string().default(""),
  SQLSERVER_DOMAIN: z.string().default(""),
  SQLSERVER_READONLY: boolFromString("true"),
  SQLITE_PATH: z.string().default("./data/app.sqlite"),
  // Lock de ESCRITA entre processos para o sql.js (AF-13b / P0-2). Ligado por
  // padrao: o segundo escritor (servidor x CLI de saneamento) falha de forma
  // VISIVEL em vez de sobrescrever o arquivo silenciosamente. Desligar so em
  // diagnostico pontual (ver src/server/db/appDb/sqliteWriteLock.ts).
  APP_SQLITE_WRITE_LOCK: boolFromString("true"),
  // ------------------------------------------------------------------
  // Persistencia PROPRIA do MVP (AF-13 / ADR-020). Default `sqljs` preserva o
  // comportamento atual. `sqlserver` aponta para o banco GRAVAVEL SEPARADO
  // (instancia local MVPCERTIDOES / mvp_certidoes_lab) — NUNCA a base `etcm`.
  // As guardas de startup recusam iniciar se o alvo gravavel for/colidir com o
  // etcm (ver src/server/db/appDb/etcmGuard.ts).
  // ------------------------------------------------------------------
  APP_PERSISTENCE_PROVIDER: z.enum(["sqljs", "sqlserver"]).default("sqljs"),
  APP_DB_HOST: z.string().default(""),
  APP_DB_INSTANCE: z.string().default(""),
  APP_DB_PORT: z.coerce.number().int().positive().default(14333),
  APP_DB_DATABASE: z.string().default("mvp_certidoes_lab"),
  APP_DB_USER: z.string().default(""),
  APP_DB_PASSWORD: z.string().default(""),
  APP_DB_ENCRYPT: boolFromString("true"),
  APP_DB_TRUST_SERVER_CERTIFICATE: boolFromString("false"),
  // windows = autenticacao integrada (edicao Express + auth Windows escolhidas
  // pelo autor): app roda sob identidade Windows DEDICADA de baixo privilegio,
  // via msnodesqlv8 + ODBC Driver 18; sem senha em .env. sql = login SQL dedicado.
  APP_DB_AUTH_MODE: z.enum(["windows", "sql"]).default("windows"),
  // ------------------------------------------------------------------
  // MODO DE OPERACAO da conexao gravavel (AF-13 / ADR-020, Fase 5).
  //   runtime  = servidor HTTP e uso normal. RECUSA sysadmin, db_owner e DDL,
  //              e exige database/instancia EXATOS. Default seguro.
  //   migrator = scripts administrativos (migrations, migracao de dados,
  //              backup). Exige terminal elevado. O servidor Fastify NUNCA
  //              pode iniciar neste modo (guarda em startupChecks).
  // ------------------------------------------------------------------
  APP_DB_OPERATION_MODE: z.enum(["runtime", "migrator"]).default("runtime"),
  APP_DB_ODBC_DRIVER: z.string().default("ODBC Driver 18 for SQL Server"),
  // ------------------------------------------------------------------
  // IMPERSONACAO POR LOTE no banco gravavel (piloto real). Vazio = desligado
  // (comportamento anterior). Preenchido, TODO lote do provider comeca com
  // `IF USER_NAME() <> N'<usuario>' EXECUTE AS USER = N'<usuario>'`: a conexao
  // (login Windows do processo, sem privilegio) so tem CONNECT + IMPERSONATE, e
  // o que ela pode fazer e o que o usuario SEM LOGIN pode. Existe porque a
  // instancia so aceita autenticacao Windows: nao ha login SQL dedicado sem
  // mudar o modo de autenticacao. O `EXECUTE AS USER` e restrito ao banco — o
  // SQL Server recusa o acesso a qualquer outro banco dentro desse contexto.
  // ------------------------------------------------------------------
  APP_DB_EXECUTAR_COMO_USUARIO: z.string().default(""),
  AUDIT_HASH_SALT: z.string().min(8).default("trocar-este-valor"),
  // ------------------------------------------------------------------
  // ERA da chave de pseudonimizacao (ADR-021). "1" = esquema LEGADO
  // SHA-256(salt:cnpj), byte a byte igual ao anterior — default para nao
  // alterar a base existente. Qualquer outro valor ativa HMAC-SHA256 com a
  // era embutida no hash (`v<id>:<hex>`).
  // ATENCAO: trocar NAO recalcula hashes antigos (o CNPJ original nao e
  // armazenado). Ler ADR-021 §3 antes de rotacionar.
  // ------------------------------------------------------------------
  HASH_KEY_ID: z.string().min(1).default("1"),
  // Eras ANTERIORES do chaveiro, para VERIFICAR hashes antigos apos uma rotacao:
  // JSON {"<key_id>":"<material>"}. Sem isso, hashes de uma era HMAC anterior
  // deixariam de ser verificaveis e a consulta devolveria "nao corresponde"
  // silenciosamente (falso negativo). Nunca versionar; nunca imprimir.
  HASH_KEYS_JSON: z.string().default(""),
  SESSION_SECRET: z.string().min(8).default("trocar-este-valor"),
  ADMIN_INITIAL_USER: z.string().min(1).default("admin"),
  ADMIN_INITIAL_PASSWORD: z.string().min(8).default("trocar-esta-senha"),
  SECURITY_CORS_ORIGIN: z.string().default("http://localhost:8081"),
  // Confianca no proxy reverso (X-Forwarded-For). Fastify trustProxy aceita
  // boolean ou lista de IPs/subredes.
  // DEFAULT "false" (Fase 10). Confiar em X-Forwarded-For sem proxy conhecido
  // permite ao cliente ESCOLHER o proprio IP e escapar do rate limit.
  //
  // CONTAGEM DE HOPS NAO SERVE MAIS. O Fastify passou a tratar um numero como
  // "nao confiar em ninguem" (fail closed, `lib/request.js#getTrustProxyFn`):
  // configurar `2` nao confia no segundo salto, e `request.ip` vira o endereco
  // do proxy para TODA requisicao — o rate limit contaria a instituicao inteira
  // num balde so, sem erro visivel. O startup BLOQUEIA valor numerico
  // (TRUST_PROXY_HOPS_NAO_SUPORTADO). Atras de proxy confiavel, informe os
  // IPs/subredes (ex.: 10.20.0.0/16). Ver startupChecks.resolveTrustProxy.
  SECURITY_TRUST_PROXY: z.string().default("false"),
  // Content-Security-Policy. Ligada por padrao; desligar exige justificativa.
  SECURITY_CSP_ENABLED: boolFromString("true"),
  // Controle opcional de anti-enumeracao. Nesta implantacao, a busca publica
  // por nome fica habilitada, com rate limit, entrada no corpo e nome fora dos
  // logs. Ative o flag se outra implantacao exigir sessao autenticada.
  PUBLIC_SEARCH_BY_NAME_REQUIRES_AUTH: boolFromString("false"),
  // ------------------------------------------------------------------
  // POLITICA PARA ENTIDADE NAO LOCALIZADA (Fase 3).
  //   ABSTER (padrao, obrigatorio em dev/test/homologacao/pesquisa): nao
  //     localizar o cadastro NAO comprova ausencia de processo; o resultado e
  //     abstencao com revisao humana.
  //   COMPAT_NADA_CONSTA: reproduz o comportamento anterior do MVP (tratar
  //     ausencia de cadastro como ausencia de processo). Exige o valor EXATO,
  //     nunca e default, e sempre marca o resultado como regra de
  //     compatibilidade com cobertura parcial.
  // ------------------------------------------------------------------
  //   EMITIR_COM_RFB_E_BUSCA_AMPLIADA (ADR-025): politica ESTREITA, aplicada
  //     so pela tela autenticada de emissao por CNPJ (Receita obrigatoria +
  //     busca ampliada sem candidato + conferencia humana). Fora dela, ABSTER.
  //     Exige NO_ENTITY_MATCH_JUSTIFICATIVA: sem ela, a inicializacao falha.
  NO_ENTITY_MATCH_POLICY: z.enum(["ABSTER", "COMPAT_NADA_CONSTA", "EMITIR_COM_RFB_E_BUSCA_AMPLIADA"]).default("ABSTER"),
  NO_ENTITY_MATCH_JUSTIFICATIVA: z.string().default(""),
  // ------------------------------------------------------------------
  // EMISSAO POR CNPJ COM VALIDACAO NA RECEITA (ADR-025). Tudo desligado por
  // padrao. A tela e as rotas so existem no piloto, autenticadas.
  // ------------------------------------------------------------------
  EMISSAO_CNPJ_HABILITADA: boolFromString("false"),
  /** Banco PROPRIO da base publica do CNPJ (rfb_cnpj_AAAAMM), na instancia local. Vazio = fonte local indisponivel. */
  RFB_BASE_LOCAL_BANCO: z.string().default(""),
  /** Usuario SEM LOGIN impersonado para ler o esquema `rfb` (criado pelo importador). */
  RFB_BASE_LOCAL_USUARIO_LEITOR: z.string().default("rfb_leitor"),
  /** Espelho HTTP de terceiro (BrasilAPI): checagem cruzada e contingencia. Sempre rotulado TERCEIRO_ESPELHO. */
  EMISSAO_RFB_ESPELHO_HABILITADO: boolFromString("false"),
  /** SO_AUSENTES: consulta o espelho so quando a base local nao tem o CNPJ. SEMPRE: tambem confere a situacao. */
  EMISSAO_RFB_ESPELHO_CHECAGEM: z.enum(["SO_AUSENTES", "SEMPRE"]).default("SO_AUSENTES"),
  /**
   * false (padrao): o documento sai como MINUTA para assinatura da CP. true so
   * com autorizacao institucional registrada em CERTIDAO_VALIDADE_OFICIAL_ATO
   * (quem autorizou, ato e data) — sem ela a inicializacao falha.
   */
  CERTIDAO_VALIDADE_OFICIAL: boolFromString("false"),
  CERTIDAO_VALIDADE_OFICIAL_ATO: z.string().default(""),
  /** Emissao sem conferencia para a classe sem cadastro: desligada; ligar exige ato registrado. */
  EMISSAO_SEM_CADASTRO_AUTOMATICA: boolFromString("false"),
  EMISSAO_SEM_CADASTRO_AUTOMATICA_ATO: z.string().default(""),
  /** Classe com cadastro encontrado tambem exige conferencia (recomendado durante o piloto). */
  EMISSAO_CONFERENCIA_CADASTRO_ENCONTRADO: boolFromString("true"),
  /** Quem solicitou nao confere a propria emissao: SE_HOUVER_DOIS conferentes ativos (padrao), SEMPRE ou NUNCA. */
  EMISSAO_SEGREGACAO_CONFERENCIA: z.enum(["SE_HOUVER_DOIS", "SEMPRE", "NUNCA"]).default("SE_HOUVER_DOIS"),
  /** Busca ampliada tambem quando a busca forte acha cadastro (caso Dorina: cadastro legado sem CNPJ). */
  EMISSAO_AMPLIADA_TAMBEM_COM_CADASTRO: boolFromString("true"),
  /** Defasagem maxima (dias) da base do eTCM sem conferencia obrigatoria do trecho descoberto. */
  EMISSAO_FONTE_TOLERANCIA_DIAS: z.coerce.number().int().min(0).max(365).default(1),
  EMISSAO_LOTE_MAXIMO: z.coerce.number().int().min(1).max(500).default(500),
  EMISSAO_LOTE_CONCORRENCIA: z.coerce.number().int().min(1).max(8).default(3),
  // Pasta restrita dos comprovantes da verificacao do trecho descoberto (fora do Git).
  // Vazia = anexo desligado (as rotas respondem 503).
  EMISSAO_ANEXOS_DIR: z.string().default(""),
  // Arquivo de estado (frescor do recorte e da replica) lido pelo status.mjs. Vazio = nao grava.
  EMISSAO_ESTADO_ARQUIVO: z.string().default(""),
  // Regra PROPOSTA para reduzir candidatos por nome (pendencia da CP). Desligada:
  // ligar so com decisao registrada.
  EMISSAO_AMPLIADA_FILTRO_GENERICOS: boolFromString("false"),
  RATE_LIMIT_MAX: z.coerce.number().int().positive().default(120),
  RATE_LIMIT_WINDOW_MINUTES: z.coerce.number().int().positive().default(15)
});

export const env = envSchema.parse(process.env);

export const appVersion = "0.1.0";
export const buildDate = new Date().toISOString();

export function resolveFromProject(relativeOrAbsolute: string): string {
  return path.isAbsolute(relativeOrAbsolute)
    ? relativeOrAbsolute
    : path.resolve(process.cwd(), relativeOrAbsolute);
}

export function shouldUseDemoMode(): boolean {
  // Aliases explicitos tem prioridade: mock ligado OU banco real desligado => demo.
  if (env.ENABLE_MOCK_DATA) return true;
  if (!env.ENABLE_REAL_DB) return true;
  if (env.APP_DEMO_MODE === "true") return true;
  if (env.APP_DEMO_MODE === "false") return false;

  if (env.SQLSERVER_AUTH_MODE === "sql") {
    return !env.SQLSERVER_HOST || !env.SQLSERVER_DATABASE || !env.SQLSERVER_USER || !env.SQLSERVER_PASSWORD;
  }

  return !env.SQLSERVER_HOST || !env.SQLSERVER_DATABASE;
}

export function isPlaceholderSecret(value: string): boolean {
  return value.startsWith("trocar-") || value === "change-me-now";
}
