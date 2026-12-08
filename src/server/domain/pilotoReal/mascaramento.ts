/**
 * MASCARAMENTO DOS DADOS REAIS NA TELA DO PILOTO.
 *
 * O que o snapshot guarda já é protegido na origem (hash, máscara, preview
 * truncado), mas "já protegido" não é "mínimo para decidir". Medido no snapshot
 * (docs/piloto-real/PERFIL_QUALIDADE_DADOS.md):
 *
 *   - `nome_preview` traz até 23 caracteres do nome — e 246 dos 904 cadastros
 *     são suspeitos de PESSOA FÍSICA migrada, ou seja, nome de gente;
 *   - `cnpj_masked` mostra 2 + 2 dígitos (`99.***.***\/****-99`);
 *   - `processo_masked` mostra tipo, 2 dígitos e ano (`AA/****99/9999`);
 *   - `cod_pessoa` é identificador interno do e-TCM.
 *
 * Combinados, esses fragmentos reidentificam. Por isso há DOIS níveis:
 *
 *   PADRAO   — o que a tela mostra sempre: iniciais do nome, CNPJ inteiramente
 *              mascarado (só a validade), processo reduzido a tipo e ano, sem
 *              `cod_pessoa`. Somado aos SINAIS DERIVADOS (nomes iguais pelo
 *              hash, contagens), resolve boa parte das decisões sem mostrar
 *              nada que identifique alguém.
 *   AMPLIADO — o valor como está no snapshot (ainda truncado/mascarado), para
 *              quando o revisor precisar conferir no próprio e-TCM. Exige
 *              permissão explícita do usuário e justificativa, e cada acesso
 *              vai para `audit.piloto_acesso_caso`.
 *
 * Nada aqui revela o que o snapshot não tem: não existe CNPJ completo nem nome
 * completo no banco, em nenhum nível.
 *
 * Módulo PURO.
 */

export type NivelMascara = "PADRAO" | "AMPLIADO";

/** Iniciais de cada palavra com 3+ letras: "ACME COMERCIO LTDA" -> "A. C. L.". */
export function mascararNome(nome: string | null | undefined): string {
  const texto = (nome ?? "").trim();
  if (texto === "") return "(sem nome)";
  const iniciais = texto
    .split(/\s+/)
    .filter((p) => p.replace(/[^\p{L}]/gu, "").length >= 3)
    .map((p) => `${p.replace(/[^\p{L}]/gu, "").charAt(0).toUpperCase()}.`);
  return iniciais.length > 0 ? iniciais.join(" ") : "***";
}

/** CNPJ: no nível padrão, nenhum dígito — só se havia CNPJ. */
export function mascararCnpj(cnpjMasked: string | null | undefined): string {
  const t = (cnpjMasked ?? "").trim();
  if (t === "" || t.toUpperCase() === "SEM-CNPJ") return "sem CNPJ";
  return "**.***.***/****-**";
}

/** Processo: no nível padrão, tipo e ano (`TC/…/2019`). */
export function mascararProcesso(processoMasked: string | null | undefined): string | null {
  const t = (processoMasked ?? "").trim();
  if (t === "") return null;
  const m = /^([A-Za-z]{1,4})\/.*\/(\d{4})$/.exec(t);
  return m ? `${m[1].toUpperCase()}/…/${m[2]}` : "processo mascarado";
}

export type CadastroBruto = {
  codPessoa: number;
  nomeHash: string;
  nomePreview: string;
  origemMatch: string;
  temCnpj: boolean;
  possivelPfMigrada: boolean;
  qualidade: string;
};

export type CadastroExibido = {
  /** Rótulo local do caso (C1, C2…). Não é identificador do e-TCM. */
  rotulo: string;
  origemMatch: string;
  temCnpj: boolean;
  possivelPfMigrada: boolean;
  qualidade: string;
  nome: string;
  /** Grupo de nome normalizado: cadastros com a mesma letra têm o MESMO nome. */
  grupoNome: string;
  /** Só no nível AMPLIADO. */
  codPessoa: number | null;
};

/**
 * Cadastros ordenados de forma ESTÁVEL (por `cod_pessoa`), com rótulo local e
 * grupo de nome derivado do `nome_hash`: o revisor vê "C1 e C3 têm o mesmo
 * nome" sem ver o nome.
 */
export function exibirCadastros(cadastros: readonly CadastroBruto[], nivel: NivelMascara): CadastroExibido[] {
  const ordenados = [...cadastros].sort((a, b) => a.codPessoa - b.codPessoa);
  const grupos = new Map<string, string>();
  for (const c of ordenados) {
    if (!grupos.has(c.nomeHash)) grupos.set(c.nomeHash, String.fromCharCode(65 + (grupos.size % 26)));
  }
  return ordenados.map((c, i) => ({
    rotulo: `C${i + 1}`,
    origemMatch: c.origemMatch,
    temCnpj: c.temCnpj,
    possivelPfMigrada: c.possivelPfMigrada,
    qualidade: c.qualidade,
    nome: nivel === "AMPLIADO" ? c.nomePreview : mascararNome(c.nomePreview),
    grupoNome: grupos.get(c.nomeHash) ?? "?",
    codPessoa: nivel === "AMPLIADO" ? c.codPessoa : null
  }));
}

export type SinaisDerivados = {
  totalCadastros: number;
  nomesDistintos: number;
  todosComMesmoNome: boolean;
  cadastrosComCnpj: number;
  suspeitosPfMigrada: number;
  origens: Record<string, number>;
};

export function sinaisDerivados(cadastros: readonly CadastroBruto[]): SinaisDerivados {
  const origens: Record<string, number> = {};
  for (const c of cadastros) origens[c.origemMatch] = (origens[c.origemMatch] ?? 0) + 1;
  const nomes = new Set(cadastros.map((c) => c.nomeHash));
  return {
    totalCadastros: cadastros.length,
    nomesDistintos: nomes.size,
    todosComMesmoNome: cadastros.length > 1 && nomes.size === 1,
    cadastrosComCnpj: cadastros.filter((c) => c.temCnpj).length,
    suspeitosPfMigrada: cadastros.filter((c) => c.possivelPfMigrada).length,
    origens
  };
}

/** Justificativa mínima para a visão ampliada. */
export const TAMANHO_MINIMO_JUSTIFICATIVA_AMPLIADO = 20;
