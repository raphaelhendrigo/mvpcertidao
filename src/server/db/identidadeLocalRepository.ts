/**
 * LADO LOCAL (sql.js) DO PROVISIONAMENTO DE IDENTIDADE (ADR-022).
 *
 * POR QUE ESTE ARQUIVO VIVE EM `src/server/db` E NÃO NO DOMÍNIO
 *
 * `cutoverReadiness.test.ts` varre `src/server` procurando por `getLocalDb` e
 * `LocalSqlite` fora da camada de persistência, e exige que cada achado esteja
 * em `CONSUMIDORES_SINCRONOS_PENDENTES` — a lista que bloqueia o corte de
 * provider. São **9** itens, e eles não podem crescer por conveniência.
 *
 * A saída correta não é burlar a varredura: é respeitar a arquitetura que ela
 * protege. Acesso síncrono ao sql.js é IMPLEMENTAÇÃO de persistência, e
 * implementação de persistência mora aqui. O domínio recebe a interface
 * `FonteIdentidadeLocal` e nunca vê o motor — que é, aliás, exatamente o que
 * torna o serviço testável sem banco nenhum.
 *
 * O QUE O LADO LOCAL GUARDA, E POR QUE AQUI
 *
 * O estado da projeção (`curadoria_provisionamento`) fica na FONTE da
 * identidade, não no banco da curadoria. A razão é a falha que ele existe para
 * representar: quando o SQL Server não responde, um registro que morasse lá não
 * poderia ser escrito — e a pendência se perderia justamente no caso em que ela
 * é a informação mais importante.
 */

import { env } from "../config/env";
import { expiracaoSenhaProvisoria } from "../auth/senhaProvisoria";
import { getLocalDb } from "./sqlite";

export type UsuarioLocal = {
  id: number;
  username: string;
  role: "admin" | "analista" | "visualizador";
  canViewFullCnpj: boolean;
  ativo: boolean;
  deveTrocarSenha: boolean;
  criadoEm: string;
};

export type EstadoProvisionamentoLocal = "PENDENTE_SINCRONIZACAO" | "ATIVO" | "REVOGADO";

export type ProvisionamentoLocal = {
  userId: number;
  username: string;
  estado: EstadoProvisionamentoLocal;
  principalUserId: number | null;
  perfisPendentes: string[];
  ultimoErro: string | null;
  tentativas: number;
  criadoEm: string;
  atualizadoEm: string;
};

export type IdempotenciaLocal =
  | { estado: "NOVA" }
  | { estado: "REPETIDA"; resultadoJson: string | null }
  | { estado: "CONFLITO" };

/**
 * Contrato que o domínio enxerga.
 *
 * Assíncrono de propósito, embora a implementação atual seja síncrona: o dia em
 * que a identidade migrar para o contrato `PersistenceProvider` (ADR-022,
 * Alternativa 1) a assinatura não muda.
 */
export interface FonteIdentidadeLocal {
  buscarUsuarioPorUsername(username: string): Promise<UsuarioLocal | null>;
  buscarUsuarioPorId(id: number): Promise<UsuarioLocal | null>;
  listarUsuarios(): Promise<UsuarioLocal[]>;
  criarUsuario(input: {
    username: string;
    passwordHash: string;
    role: "admin" | "analista" | "visualizador";
    canViewFullCnpj: boolean;
    deveTrocarSenha: boolean;
  }): Promise<UsuarioLocal>;
  definirAtivo(userId: number, ativo: boolean): Promise<void>;
  definirSenha(userId: number, passwordHash: string, deveTrocarSenha: boolean): Promise<void>;
  encerrarSessoes(userId: number): Promise<number>;

  obterProvisionamento(userId: number): Promise<ProvisionamentoLocal | null>;
  listarProvisionamentos(): Promise<ProvisionamentoLocal[]>;
  registrarIntencao(input: { userId: number; username: string; perfis: readonly string[] }): Promise<void>;
  concluirProvisionamento(userId: number, principalUserId: number): Promise<void>;
  registrarFalhaProvisionamento(userId: number, erro: string): Promise<void>;
  marcarProvisionamentoRevogado(userId: number): Promise<void>;

  avaliarIdempotencia(chave: string, operacao: string, payloadHash: string): Promise<IdempotenciaLocal>;
  gravarIdempotencia(
    chave: string,
    operacao: string,
    payloadHash: string,
    resultadoJson: string
  ): Promise<void>;
}

type LinhaUsuario = {
  id: number;
  username: string;
  role: "admin" | "analista" | "visualizador";
  can_view_full_cnpj: number;
  ativo: number;
  deve_trocar_senha: number;
  created_at: string;
};

function mapearUsuario(row: LinhaUsuario): UsuarioLocal {
  return {
    id: Number(row.id),
    username: String(row.username),
    role: row.role,
    canViewFullCnpj: Boolean(row.can_view_full_cnpj),
    // Bancos anteriores a esta rodada nao tem a coluna preenchida para linhas
    // antigas; o default do ALTER cobre, e `?? 1` cobre a leitura defensiva.
    ativo: Boolean(row.ativo ?? 1),
    deveTrocarSenha: Boolean(row.deve_trocar_senha ?? 0),
    criadoEm: String(row.created_at)
  };
}

const COLUNAS_USUARIO = "id, username, role, can_view_full_cnpj, ativo, deve_trocar_senha, created_at";

/** Senha provisória ganha prazo a partir de agora; senha definitiva não tem prazo. */
const prazoProvisoria = (deveTrocarSenha: boolean): string | null =>
  deveTrocarSenha ? expiracaoSenhaProvisoria(new Date(), env.SENHA_PROVISORIA_VALIDADE_HORAS) : null;

function mapearProvisionamento(row: Record<string, unknown>): ProvisionamentoLocal {
  let perfis: string[] = [];
  try {
    const bruto: unknown = JSON.parse(String(row.perfis_pendentes ?? "[]"));
    if (Array.isArray(bruto)) perfis = bruto.map((p) => String(p));
  } catch {
    // Uma linha corrompida nao pode derrubar a tela de provisionamento: a lista
    // vazia e conservadora (nada a aplicar) e o erro aparece em `ultimo_erro`.
    perfis = [];
  }
  return {
    userId: Number(row.user_id),
    username: String(row.username),
    estado: String(row.estado) as EstadoProvisionamentoLocal,
    principalUserId:
      row.principal_user_id === null || row.principal_user_id === undefined
        ? null
        : Number(row.principal_user_id),
    perfisPendentes: perfis,
    ultimoErro: row.ultimo_erro === null || row.ultimo_erro === undefined ? null : String(row.ultimo_erro),
    tentativas: Number(row.tentativas ?? 0),
    criadoEm: String(row.criado_em),
    atualizadoEm: String(row.atualizado_em)
  };
}

class FonteIdentidadeSqlite implements FonteIdentidadeLocal {
  constructor(private readonly db: Awaited<ReturnType<typeof getLocalDb>>) {}

  async buscarUsuarioPorUsername(username: string): Promise<UsuarioLocal | null> {
    const row = this.db.get<LinhaUsuario>(
      `SELECT ${COLUNAS_USUARIO} FROM users WHERE username = ?`,
      [username]
    );
    return row ? mapearUsuario(row) : null;
  }

  async buscarUsuarioPorId(id: number): Promise<UsuarioLocal | null> {
    const row = this.db.get<LinhaUsuario>(`SELECT ${COLUNAS_USUARIO} FROM users WHERE id = ?`, [id]);
    return row ? mapearUsuario(row) : null;
  }

  async listarUsuarios(): Promise<UsuarioLocal[]> {
    return this.db
      .all<LinhaUsuario>(`SELECT ${COLUNAS_USUARIO} FROM users ORDER BY username`)
      .map(mapearUsuario);
  }

  async criarUsuario(input: {
    username: string;
    passwordHash: string;
    role: "admin" | "analista" | "visualizador";
    canViewFullCnpj: boolean;
    deveTrocarSenha: boolean;
  }): Promise<UsuarioLocal> {
    this.db.run(
      `INSERT INTO users (username, password_hash, role, can_view_full_cnpj, ativo, deve_trocar_senha, senha_provisoria_expira_em)
       VALUES (?, ?, ?, ?, 1, ?, ?)`,
      [
        input.username,
        input.passwordHash,
        input.role,
        input.canViewFullCnpj ? 1 : 0,
        input.deveTrocarSenha ? 1 : 0,
        prazoProvisoria(input.deveTrocarSenha)
      ]
    );
    const criado = await this.buscarUsuarioPorUsername(input.username);
    if (!criado) throw new Error("Usuario criado nao foi encontrado logo apos a insercao.");
    return criado;
  }

  async definirAtivo(userId: number, ativo: boolean): Promise<void> {
    this.db.run("UPDATE users SET ativo = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?", [
      ativo ? 1 : 0,
      userId
    ]);
  }

  async definirSenha(userId: number, passwordHash: string, deveTrocarSenha: boolean): Promise<void> {
    this.db.run(
      `UPDATE users
          SET password_hash = ?, deve_trocar_senha = ?, senha_provisoria_expira_em = ?, failed_attempts = 0,
              locked_until = NULL, updated_at = CURRENT_TIMESTAMP
        WHERE id = ?`,
      [passwordHash, deveTrocarSenha ? 1 : 0, prazoProvisoria(deveTrocarSenha), userId]
    );
  }

  async encerrarSessoes(userId: number): Promise<number> {
    const antes = this.db.get<{ total: number }>(
      "SELECT COUNT(*) AS total FROM sessions WHERE user_id = ?",
      [userId]
    );
    this.db.run("DELETE FROM sessions WHERE user_id = ?", [userId]);
    return Number(antes?.total ?? 0);
  }

  async obterProvisionamento(userId: number): Promise<ProvisionamentoLocal | null> {
    const row = this.db.get<Record<string, unknown>>(
      "SELECT * FROM curadoria_provisionamento WHERE user_id = ?",
      [userId]
    );
    return row ? mapearProvisionamento(row) : null;
  }

  async listarProvisionamentos(): Promise<ProvisionamentoLocal[]> {
    return this.db
      .all<Record<string, unknown>>("SELECT * FROM curadoria_provisionamento ORDER BY username")
      .map(mapearProvisionamento);
  }

  /**
   * Registra a INTENÇÃO antes de tocar o SQL Server.
   *
   * A ordem importa: se a intenção fosse gravada depois, uma queda entre a
   * criação do usuário e a projeção deixaria um usuário sem nenhum registro de
   * que alguém pretendia lhe dar competência — que é a falha parcial invisível
   * que a ADR-022 existe para eliminar.
   */
  async registrarIntencao(input: {
    userId: number;
    username: string;
    perfis: readonly string[];
  }): Promise<void> {
    const perfisJson = JSON.stringify([...input.perfis]);
    const existente = this.db.get<{ user_id: number }>(
      "SELECT user_id FROM curadoria_provisionamento WHERE user_id = ?",
      [input.userId]
    );
    if (existente) {
      this.db.run(
        `UPDATE curadoria_provisionamento
            SET username = ?, estado = 'PENDENTE_SINCRONIZACAO', perfis_pendentes = ?,
                tentativas = tentativas + 1, atualizado_em = CURRENT_TIMESTAMP
          WHERE user_id = ?`,
        [input.username, perfisJson, input.userId]
      );
      return;
    }
    this.db.run(
      `INSERT INTO curadoria_provisionamento
         (user_id, username, estado, perfis_pendentes, tentativas)
       VALUES (?, ?, 'PENDENTE_SINCRONIZACAO', ?, 1)`,
      [input.userId, input.username, perfisJson]
    );
  }

  async concluirProvisionamento(userId: number, principalUserId: number): Promise<void> {
    this.db.run(
      `UPDATE curadoria_provisionamento
          SET estado = 'ATIVO', principal_user_id = ?, perfis_pendentes = '[]', ultimo_erro = NULL,
              atualizado_em = CURRENT_TIMESTAMP
        WHERE user_id = ?`,
      [principalUserId, userId]
    );
  }

  async registrarFalhaProvisionamento(userId: number, erro: string): Promise<void> {
    this.db.run(
      `UPDATE curadoria_provisionamento
          SET estado = 'PENDENTE_SINCRONIZACAO', ultimo_erro = ?, atualizado_em = CURRENT_TIMESTAMP
        WHERE user_id = ?`,
      [erro.slice(0, 1000), userId]
    );
  }

  async marcarProvisionamentoRevogado(userId: number): Promise<void> {
    this.db.run(
      `UPDATE curadoria_provisionamento
          SET estado = 'REVOGADO', perfis_pendentes = '[]', atualizado_em = CURRENT_TIMESTAMP
        WHERE user_id = ?`,
      [userId]
    );
  }

  async avaliarIdempotencia(
    chave: string,
    operacao: string,
    payloadHash: string
  ): Promise<IdempotenciaLocal> {
    const row = this.db.get<{ operacao: string; payload_hash: string; resultado_json: string | null }>(
      "SELECT operacao, payload_hash, resultado_json FROM curadoria_provisionamento_idem WHERE chave = ?",
      [chave]
    );
    if (!row) return { estado: "NOVA" };
    if (row.payload_hash !== payloadHash || row.operacao !== operacao) return { estado: "CONFLITO" };
    return { estado: "REPETIDA", resultadoJson: row.resultado_json ?? null };
  }

  async gravarIdempotencia(
    chave: string,
    operacao: string,
    payloadHash: string,
    resultadoJson: string
  ): Promise<void> {
    this.db.run(
      `INSERT OR REPLACE INTO curadoria_provisionamento_idem
         (chave, operacao, payload_hash, resultado_json)
       VALUES (?, ?, ?, ?)`,
      [chave, operacao, payloadHash, resultadoJson]
    );
  }
}

export async function criarFonteIdentidadeLocal(): Promise<FonteIdentidadeLocal> {
  return new FonteIdentidadeSqlite(await getLocalDb(env.SQLITE_PATH));
}
