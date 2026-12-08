/**
 * Monta o contexto da emissão a partir do ambiente: banco do piloto (mesma
 * conexão da curadoria), base RFB local, espelho e configuração. Indisponível
 * vira estado tipado, não erro genérico.
 */
import { env } from "../../config/env";
import { estadoPiloto } from "../../config/pilotoReal";
import { bancoRfbConfigurado, consultarRfb } from "../../db/rfbDb";
import { obterProviderCuradoria } from "../curadoria/curadoriaProvider";
import { pseudonimizarCnpj } from "../pseudonimizacaoApp";
import { resolveNoEntityMatchPolicy } from "../services/noEntityMatchPolicy";
import { ArmazemAnexosArquivo } from "./anexos";
import { LeitorEvidenciasSql } from "./leitorSql";
import { DadosAbertosRfbLocal, ProvedorHttpEspelho } from "./receitaFontes";
import { RepositorioEmissaoSql } from "./repositorio";
import type { ConfigServico, ContextoEmissao } from "./servico";

export function configDoAmbiente(): ConfigServico {
  return {
    politica: resolveNoEntityMatchPolicy(env.NO_ENTITY_MATCH_POLICY),
    conferenciaCadastroEncontrado: env.EMISSAO_CONFERENCIA_CADASTRO_ENCONTRADO,
    semCadastroAutomatica: env.EMISSAO_SEM_CADASTRO_AUTOMATICA,
    toleranciaDias: env.EMISSAO_FONTE_TOLERANCIA_DIAS,
    ampliadaTambemComCadastro: env.EMISSAO_AMPLIADA_TAMBEM_COM_CADASTRO,
    checagemEspelho: env.EMISSAO_RFB_ESPELHO_CHECAGEM,
    filtroGenericos: env.EMISSAO_AMPLIADA_FILTRO_GENERICOS,
    segregacao: env.EMISSAO_SEGREGACAO_CONFERENCIA,
    validadeOficial: env.CERTIDAO_VALIDADE_OFICIAL,
    loteMaximo: env.EMISSAO_LOTE_MAXIMO,
    loteConcorrencia: env.EMISSAO_LOTE_CONCORRENCIA
  };
}

export type DisponibilidadeEmissao =
  | { disponivel: true; ctx: ContextoEmissao }
  | { disponivel: false; status: number; codigo: string; mensagem: string };

let cache: ContextoEmissao | null = null;

export async function obterContextoEmissao(): Promise<DisponibilidadeEmissao> {
  if (!env.EMISSAO_CNPJ_HABILITADA) {
    return { disponivel: false, status: 404, codigo: "EMISSAO_DESABILITADA", mensagem: "Emissao por CNPJ desabilitada nesta instalacao." };
  }
  if (!estadoPiloto().ativo) {
    return { disponivel: false, status: 404, codigo: "EMISSAO_SO_NO_PILOTO", mensagem: "Emissao por CNPJ disponivel somente no piloto." };
  }
  if (cache) return { disponivel: true, ctx: cache };
  const d = await obterProviderCuradoria();
  if (!d.disponivel) return { disponivel: false, status: 503, codigo: d.codigo, mensagem: d.mensagem };
  const banco = bancoRfbConfigurado();
  cache = {
    repo: new RepositorioEmissaoSql(d.provider),
    leitor: new LeitorEvidenciasSql(d.provider),
    fontes: {
      local: new DadosAbertosRfbLocal(banco ? consultarRfb : null, banco ? `Base de dados abertos do CNPJ (RFB) importada em ${banco}` : "Base RFB local nao configurada"),
      espelho: env.EMISSAO_RFB_ESPELHO_HABILITADO ? new ProvedorHttpEspelho() : null
    },
    config: configDoAmbiente(),
    segredo: env.SESSION_SECRET,
    urlBase: env.APP_BASE_URL,
    piloto: true,
    pseudonimizar: pseudonimizarCnpj,
    anexos: env.EMISSAO_ANEXOS_DIR.trim() ? new ArmazemAnexosArquivo(env.EMISSAO_ANEXOS_DIR.trim()) : null
  };
  return { disponivel: true, ctx: cache };
}
