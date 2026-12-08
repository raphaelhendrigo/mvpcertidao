/**
 * Converte campos do CSV oficial nas linhas MÍNIMAS que o banco local guarda.
 * Módulo PURO.
 */
import { DOMINIO, EMPRESAS, ESTABELECIMENTOS, SITUACOES_RFB, dataRfb, razaoSocialSemCpf, type TipoArquivoRfb } from "./layoutRfb";

export type LinhaEmpresa = { b: string; r: string; n: number | null };
export type LinhaEstabelecimento = {
  c: string; // CNPJ completo (14)
  m: number | null; // 1 matriz, 2 filial
  f: string | null; // nome fantasia
  s: number | null; // situação (código RFB)
  ds: string | null; // data da situação (AAAA-MM-DD)
  mo: number | null; // motivo
  di: string | null; // início de atividade
  mu: number | null; // município (código RFB)
  uf: string | null;
};
export type LinhaDominio = { c: number; d: string };

export type Mapeado =
  | { ok: true; tipo: "EMPRESAS"; linha: LinhaEmpresa; cpfRemovido: boolean }
  | { ok: true; tipo: "ESTABELECIMENTOS"; linha: LinhaEstabelecimento }
  | { ok: true; tipo: "NATUREZAS" | "MOTIVOS" | "MUNICIPIOS"; linha: LinhaDominio }
  | { ok: false; motivo: string };

const inteiro = (v: string): number | null => {
  const t = v.trim();
  if (!/^\d{1,6}$/.test(t)) return null;
  const n = Number(t);
  return n <= 32767 ? n : null;
};
const texto = (v: string, max: number): string | null => {
  const t = v.replace(/\s+/g, " ").trim();
  return t === "" ? null : t.slice(0, max);
};

export function mapearLinha(tipo: TipoArquivoRfb, campos: string[]): Mapeado {
  if (tipo === "EMPRESAS") {
    const b = campos[EMPRESAS.cnpjBasico].trim().toUpperCase();
    if (!/^[0-9A-Z]{8}$/.test(b)) return { ok: false, motivo: "CNPJ_BASICO_INVALIDO" };
    const natureza = campos[EMPRESAS.naturezaJuridica].trim();
    const { razao, removido } = razaoSocialSemCpf(campos[EMPRESAS.razaoSocial], natureza);
    return { ok: true, tipo, linha: { b, r: (texto(razao, 200) ?? ""), n: inteiro(natureza) }, cpfRemovido: removido };
  }
  if (tipo === "ESTABELECIMENTOS") {
    const c = `${campos[ESTABELECIMENTOS.cnpjBasico]}${campos[ESTABELECIMENTOS.cnpjOrdem]}${campos[ESTABELECIMENTOS.cnpjDv]}`.trim().toUpperCase();
    if (!/^[0-9A-Z]{12}\d{2}$/.test(c)) return { ok: false, motivo: "CNPJ_INVALIDO_NO_ARQUIVO" };
    const situacao = campos[ESTABELECIMENTOS.situacaoCadastral].trim();
    return {
      ok: true,
      tipo,
      linha: {
        c,
        m: inteiro(campos[ESTABELECIMENTOS.matrizFilial]),
        f: texto(campos[ESTABELECIMENTOS.nomeFantasia], 120),
        s: SITUACOES_RFB[situacao] ? Number(situacao) : inteiro(situacao),
        ds: dataRfb(campos[ESTABELECIMENTOS.dataSituacaoCadastral]),
        mo: inteiro(campos[ESTABELECIMENTOS.motivoSituacaoCadastral]),
        di: dataRfb(campos[ESTABELECIMENTOS.dataInicioAtividade]),
        mu: inteiro(campos[ESTABELECIMENTOS.municipio]),
        uf: texto(campos[ESTABELECIMENTOS.uf], 2)
      }
    };
  }
  const c = inteiro(campos[DOMINIO.codigo]);
  if (c === null) return { ok: false, motivo: "CODIGO_DOMINIO_INVALIDO" };
  return { ok: true, tipo, linha: { c, d: texto(campos[DOMINIO.descricao], 200) ?? "" } };
}

export function colunasDoTipo(tipo: TipoArquivoRfb): number {
  return tipo === "EMPRESAS" ? EMPRESAS.colunas : tipo === "ESTABELECIMENTOS" ? ESTABELECIMENTOS.colunas : DOMINIO.colunas;
}
