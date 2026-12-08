/**
 * RECORTE DO eTCM PARA A EMISSÃO (piloto). O servidor do piloto não conecta na
 * réplica; a emissão lê um recorte CONGELADO, coletado por job somente leitura
 * e carregado no banco do piloto. A certidão declara a data de corte.
 *
 * Minimização: nenhuma coluna de CPF é selecionada (só o predicado de
 * existência). Pessoas físicas COM CPF ficam fora do universo, exceto quando a
 * mesma chave tem registro de pessoa jurídica (a busca pelo CNPJ não pode
 * perder processo); nesse caso o NOME da pessoa não é guardado, só a razão
 * social. Cadastros legados "pessoa física sem CPF" (onde vivem PJ antigas sem
 * CNPJ) entram com o nome, porque sem eles a busca ampliada falharia.
 *
 * Módulo PURO (montagem e validação); o I/O fica nos scripts.
 */
import { createHash } from "node:crypto";
import { cnpjRaiz, isValidCnpj, normalizeCnpj } from "../cnpj";
import { motivoExclusaoEscopo } from "../rules/certidaoNaoConstaScope";

export const FONTE_EMISSAO_FORMATO = "fonte-emissao-etcm/1";
/** v2 (07/10/2026, prompt 5): data de autuação por vínculo, para mostrar 1º e último processo do candidato. */
export const FONTE_EMISSAO_VERSAO = "2026.10.07-fonte-emissao-2";

export const SQL_PESSOAS_EMISSAO = `SELECT pe.cod AS codPessoa,
  CASE WHEN pj.cod_pessoa IS NOT NULL THEN 'PJ'
       WHEN EXISTS (SELECT 1 FROM comum.pessoa_fisica pf WHERE pf.cod_pessoa = pe.cod) THEN 'PF_SEM_CPF'
       ELSE 'SEM_TIPO' END AS tipo,
  CONVERT(varchar(30), pj.cnpj) AS cnpj,
  pj.razao_social AS razaoSocial,
  CASE WHEN EXISTS (SELECT 1 FROM comum.pessoa_fisica pf WHERE pf.cod_pessoa = pe.cod AND pf.cpf IS NOT NULL) THEN NULL ELSE pe.nome END AS nome
FROM comum.pessoa pe
LEFT JOIN comum.pessoa_juridica pj ON pj.cod_pessoa = pe.cod
WHERE pj.cod_pessoa IS NOT NULL
   OR NOT EXISTS (SELECT 1 FROM comum.pessoa_fisica pf WHERE pf.cod_pessoa = pe.cod AND pf.cpf IS NOT NULL)
ORDER BY pe.cod`;

export const SQL_PESSOAS_EMISSAO_CONTAGEM = `SELECT COUNT_BIG(*) AS total FROM comum.pessoa pe
LEFT JOIN comum.pessoa_juridica pj ON pj.cod_pessoa = pe.cod
WHERE pj.cod_pessoa IS NOT NULL
   OR NOT EXISTS (SELECT 1 FROM comum.pessoa_fisica pf WHERE pf.cod_pessoa = pe.cod AND pf.cpf IS NOT NULL)`;

const FILTRO_VINCULO = `(EXISTS (SELECT 1 FROM comum.pessoa_juridica pj WHERE pj.cod_pessoa = ip.cod_pessoa)
   OR NOT EXISTS (SELECT 1 FROM comum.pessoa_fisica pf WHERE pf.cod_pessoa = ip.cod_pessoa AND pf.cpf IS NOT NULL))`;

export const SQL_VINCULOS_EMISSAO = `SELECT DISTINCT ip.cod_pessoa AS codPessoa, CONVERT(varchar(40), p.cod) AS codProcesso, p.ano AS ano,
  p.cod_nivel_sigilo AS codNivelSigilo, competencia.descricao AS competenciaDescricao, tp.sigla AS tipoProcessoSigla, tp.nome AS tipoProcessoNome,
  CONVERT(varchar(10), p.data_autuacao, 23) AS dataAutuacao
FROM etce.interessado_processo ip
INNER JOIN etce.processo p ON p.cod = ip.cod_processo
LEFT JOIN etce.tipo_processo tp ON tp.cod = p.cod_tipo_processo
LEFT JOIN comum.tipo_classificacao competencia ON competencia.cod = p.cod_competencia
WHERE ${FILTRO_VINCULO}`;

export const SQL_VINCULOS_EMISSAO_CONTAGEM = `SELECT COUNT_BIG(*) AS total FROM (SELECT DISTINCT ip.cod_pessoa, ip.cod_processo
FROM etce.interessado_processo ip INNER JOIN etce.processo p ON p.cod = ip.cod_processo WHERE ${FILTRO_VINCULO}) x`;

export const SQL_DATA_CORTE = `SELECT CONVERT(varchar(33), (SELECT MAX(data_autuacao) FROM etce.processo), 126) AS maxAutuacao,
  CONVERT(varchar(33), (SELECT MAX(data_ultima_alteracao) FROM comum.pessoa), 126) AS maxAlteracaoPessoa`;

export const consultasSha256 = createHash("sha256")
  .update([SQL_PESSOAS_EMISSAO, SQL_VINCULOS_EMISSAO, SQL_DATA_CORTE].join("\n--\n"))
  .digest("hex");

/** Hashes de consulta aceitos na carga: o atual e o da v1 (recorte de 07/10/2026, sem data de autuação). */
export const CONSULTAS_SHA256_ACEITOS = new Set([consultasSha256, "68efd98de7ee7a537dcc5ff63c2e26eb779ae01bdde2b4bed853fe8a25f68b66"]);

export type LinhaPessoaEtcm = { codPessoa: number; tipo: "PJ" | "PF_SEM_CPF" | "SEM_TIPO"; cnpj: string | null; razaoSocial: string | null; nome: string | null };
export type LinhaVinculoEtcm = {
  codPessoa: number;
  codProcesso: string;
  ano: number | null;
  codNivelSigilo: number | null;
  competenciaDescricao: string | null;
  tipoProcessoSigla: string | null;
  tipoProcessoNome: string | null;
  /** AAAA-MM-DD (v2). Ausente nos recortes v1. */
  dataAutuacao?: string | null;
};
export type LinhaGrupoEtcm = { grupo: number; codPessoa: number; papel: "PRINCIPAL" | "SUBSTITUIDO"; processado: boolean };

/** Linhas compactas (arrays) para o arquivo não crescer à toa. */
export type PessoaCompacta = [cod: number, tipo: string, cnpj: string | null, raiz: string | null, cnpjValido: 0 | 1, razao: string | null, nome: string | null];
export type VinculoCompacto = [cod: number, processo: string, incluido: 0 | 1, motivo: string | null, sigiloso: 0 | 1, anterior1986: 0 | 1, dataAutuacao?: string | null];
export type GrupoCompacto = [grupo: number, cod: number, papel: string, processado: 0 | 1];

export type FonteEmissaoEtcm = {
  formato: typeof FONTE_EMISSAO_FORMATO;
  versao: string;
  id: string;
  fonte: { host: string; banco: string; consultasSha256: string };
  inicioColeta: string;
  fimColeta: string;
  /** Último registro evidenciado na réplica (máxima autuação/alteração cadastral), AAAA-MM-DD. */
  dataCorte: string;
  evidenciaCorte: { maxAutuacao: string | null; maxAlteracaoPessoa: string | null };
  contagens: Record<string, number>;
  pessoas: PessoaCompacta[];
  vinculos: VinculoCompacto[];
  grupos: GrupoCompacto[];
};

export function montarFonteEmissao(
  entrada: { pessoas: LinhaPessoaEtcm[]; vinculos: LinhaVinculoEtcm[]; grupos: LinhaGrupoEtcm[]; maxAutuacao: string | null; maxAlteracaoPessoa: string | null },
  meta: { id: string; host: string; banco: string; inicioColeta: string; fimColeta: string }
): FonteEmissaoEtcm {
  const vistos = new Set<number>();
  const pessoas: PessoaCompacta[] = [];
  for (const p of entrada.pessoas) {
    if (!Number.isInteger(p.codPessoa) || vistos.has(p.codPessoa)) throw new Error("FONTE_EMISSAO_CHAVE_NAO_UNICA");
    vistos.add(p.codPessoa);
    const cnpj = p.cnpj ? normalizeCnpj(p.cnpj) : "";
    const valido = cnpj.length > 0 && isValidCnpj(cnpj);
    pessoas.push([p.codPessoa, p.tipo, cnpj || null, cnpj.length >= 8 ? cnpjRaiz(cnpj) : null, valido ? 1 : 0, p.razaoSocial?.trim() || null, p.nome?.trim() || null]);
  }
  const chaves = new Set<string>();
  const vinculos: VinculoCompacto[] = [];
  let incluidos = 0;
  for (const v of entrada.vinculos) {
    const k = `${v.codPessoa}|${v.codProcesso}`;
    if (chaves.has(k)) continue;
    chaves.add(k);
    const motivo = motivoExclusaoEscopo(v);
    if (!motivo) incluidos++;
    const data = typeof v.dataAutuacao === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v.dataAutuacao) ? v.dataAutuacao : null;
    vinculos.push([v.codPessoa, v.codProcesso, motivo ? 0 : 1, motivo, v.codNivelSigilo != null ? 1 : 0, v.ano != null && v.ano < 1986 ? 1 : 0, data]);
  }
  const grupos: GrupoCompacto[] = entrada.grupos.map((g) => [g.grupo, g.codPessoa, g.papel, g.processado ? 1 : 0]);
  const datas = [entrada.maxAutuacao, entrada.maxAlteracaoPessoa].filter((d): d is string => Boolean(d)).sort();
  if (!datas.length) throw new Error("FONTE_EMISSAO_SEM_DATA_DE_CORTE");
  return {
    formato: FONTE_EMISSAO_FORMATO,
    versao: FONTE_EMISSAO_VERSAO,
    id: meta.id,
    fonte: { host: meta.host, banco: meta.banco, consultasSha256 },
    inicioColeta: meta.inicioColeta,
    fimColeta: meta.fimColeta,
    dataCorte: datas[datas.length - 1].slice(0, 10),
    evidenciaCorte: { maxAutuacao: entrada.maxAutuacao, maxAlteracaoPessoa: entrada.maxAlteracaoPessoa },
    contagens: {
      pessoas: pessoas.length,
      pj: pessoas.filter((p) => p[1] === "PJ").length,
      pfSemCpf: pessoas.filter((p) => p[1] === "PF_SEM_CPF").length,
      semTipo: pessoas.filter((p) => p[1] === "SEM_TIPO").length,
      comCnpjValido: pessoas.filter((p) => p[4] === 1).length,
      vinculos: vinculos.length,
      vinculosIncluidos: incluidos,
      vinculosExcluidosAdministrativos: vinculos.filter((v) => v[3] === "COMPETENCIA_ADMINISTRATIVA").length,
      vinculosExcluidosAposentadoriaPensao: vinculos.filter((v) => v[3] === "APOSENTADORIA_PENSAO").length,
      grupos: new Set(grupos.map((g) => g[0])).size
    },
    pessoas,
    vinculos,
    grupos
  };
}

export function validarFonteEmissao(f: FonteEmissaoEtcm): void {
  if (
    f.formato !== FONTE_EMISSAO_FORMATO ||
    !/^EMISETCM-\d{8}T\d{6}Z-[0-9a-f]{8}$/.test(f.id) ||
    f.fonte.banco !== "etcm" ||
    !CONSULTAS_SHA256_ACEITOS.has(f.fonte.consultasSha256) ||
    !/^\d{4}-\d{2}-\d{2}$/.test(f.dataCorte) ||
    f.contagens.pessoas !== f.pessoas.length ||
    f.contagens.vinculos !== f.vinculos.length ||
    f.pessoas.some((p) => !Number.isInteger(p[0]) || !["PJ", "PF_SEM_CPF", "SEM_TIPO"].includes(p[1]))
  ) {
    throw new Error("FONTE_EMISSAO_INVALIDA");
  }
}
