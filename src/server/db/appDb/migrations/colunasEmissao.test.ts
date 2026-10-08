import { describe, expect, it } from "vitest";
import type { DesfechoEmissao, ClasseEmissao } from "../../../domain/emissao/pipeline";
import type { DecisaoConferencia, EstadoPedido } from "../../../domain/emissao/repositorio";
import { MOTIVOS_RECUSA } from "../../../domain/emissao/repositorio";
import { emissaoColunasEstado, TAMANHO_COLUNAS_EMISSAO } from "./0015_emissao_colunas_estado";

// Os testes em memória não enxergam tamanho de coluna: este teste amarra cada valor gravado ao tamanho
// declarado no SQL Server (defeito real achado pelo ensaio SQL logo após a 0014).
const estados: EstadoPedido[] = ["AGUARDANDO_CONFERENCIA", "PRONTO_PARA_EMITIR", "EMITIDO", "RECUSADO_NA_CONFERENCIA", "ENCERRADO_SEM_EMISSAO", "EM_SANEAMENTO", "REVISAO_HUMANA", "NAO_EMITIR_POR_CONFERENCIA_PRODUCAO"];
const decisoes: DecisaoConferencia[] = ["CONFERIDO", "RECUSADO", "PROCESSO_NA_PRODUCAO"];
const desfechos: DesfechoEmissao[] = ["NAO_EMITIR", "EMITIR", "ELEGIVEL_COM_CONFERENCIA", "ABSTER_SANEAMENTO", "ABSTER", "RFB_NAO_ENCONTRADO", "RFB_INDISPONIVEL", "RFB_SITUACAO_NAO_ATIVA"];
const classes: ClasseEmissao[] = ["PJ_CONSTA_PROCESSO_INTERESSADA", "PJ_NAO_HA_PROCESSO_AUTUADO_INTERESSADA", "PJ_SEM_CADASTRO_ETCM_RFB_CONFIRMADA", "PJ_CANDIDATOS_EXIGEM_SANEAMENTO",
  "PJ_ENTIDADE_NAO_LOCALIZADA_ABSTENCAO", "PJ_FONTE_ETCM_INDISPONIVEL", "PJ_RFB_NAO_ENCONTRADO", "PJ_RFB_INDISPONIVEL", "PJ_RFB_SITUACAO_NAO_ATIVA"];
const acoesEvento = ["CONSULTA", "REAVALIACAO", "CONFERIDO_E_EMITIDO", "RECUSADO_NA_CONFERENCIA", "NAO_EMITIR_POR_CONFERENCIA_PRODUCAO", "EMITIDO_SEM_CONFERENCIA", "ANEXO_ENVIADO",
  "CASO_ABERTO", "CASO_REAPROVEITADO", "SANEAMENTO_VINCULAR", "SANEAMENTO_NAO_E_A_MESMA", "SANEAMENTO_DESFAZER", "SANEAMENTO_REFAZER", "LOTE_CRIADO", "LOTE_CONCLUIDO"];

describe("valores gravados cabem nas colunas da emissao", () => {
  it("estado, decisao, desfecho, classe, acao do evento e motivo da recusa", () => {
    for (const v of estados) expect(v.length, v).toBeLessThanOrEqual(TAMANHO_COLUNAS_EMISSAO.pedidoEstado);
    for (const v of decisoes) expect(v.length, v).toBeLessThanOrEqual(TAMANHO_COLUNAS_EMISSAO.conferenciaDecisao);
    for (const v of desfechos) expect(v.length, v).toBeLessThanOrEqual(TAMANHO_COLUNAS_EMISSAO.pedidoDesfecho);
    for (const v of classes) expect(v.length, v).toBeLessThanOrEqual(TAMANHO_COLUNAS_EMISSAO.pedidoClasse);
    for (const v of acoesEvento) expect(v.length, v).toBeLessThanOrEqual(TAMANHO_COLUNAS_EMISSAO.eventoAcao);
    for (const v of MOTIVOS_RECUSA) expect(v.length, v).toBeLessThanOrEqual(TAMANHO_COLUNAS_EMISSAO.motivoRecusa);
  });

  it("a 0015 declara exatamente esses tamanhos e os CHECKs listam todos os estados e decisoes", () => {
    const sql = emissaoColunasEstado.statements.join("\n");
    expect(sql).toContain(`ALTER COLUMN estado NVARCHAR(${TAMANHO_COLUNAS_EMISSAO.pedidoEstado})`);
    expect(sql).toContain(`ALTER COLUMN decisao NVARCHAR(${TAMANHO_COLUNAS_EMISSAO.conferenciaDecisao})`);
    for (const v of [...estados, ...decisoes]) expect(sql).toContain(`N'${v}'`);
  });
});
