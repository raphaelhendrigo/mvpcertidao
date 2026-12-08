import { describe, expect, it } from "vitest";
import { buildAutomaticFlow, buildResultadoPreliminar, buildStandardEvidence } from "./cnpjClassificationService";
import type { ClassificationResult } from "../rules/riskRules";
import { FINANCEIRO_VERSION } from "../repositories/financeiroRepository";
import type { FinanceiroConsulta } from "../repositories/financeiroRepository";

const baseClassification: ClassificationResult = {
  classe: "05_APARENTEMENTE_FAVORAVEL_COM_TRANSITO",
  prioridade: "baixa",
  fila: 6,
  acaoRecomendada: "Candidato a automacao futura somente apos validacao.",
  motivos: [],
  ruleVersion: "test",
  flags: {
    tem_contratado: false,
    tem_responsavel: false,
    tem_consorciado: false,
    tem_unidade_jurisdicionada: false,
    tem_orgao_externo: false,
    tem_indefinido: false,
    tem_cnpj_duplicado: false,
    tem_alerta_forte_com_transito: false,
    tem_alerta_forte_sem_transito: false,
    tem_julgamento_sem_classificacao: false,
    tem_sem_julgamento_localizado: false
  }
};

const emptyRelated = {
  limit: 500,
  totalReturned: 0,
  truncated: false,
  items: []
};

const highDataQuality = {
  nivel: "alta" as const,
  score: 100,
  version: "test-dq",
  issues: [],
  resumo: "Qualidade alta."
};

describe("automatic flow", () => {
  it("permite fluxo automatico quando nao ha evidencias de excecao", () => {
    const flow = buildAutomaticFlow({
      classification: baseClassification,
      relatedProcesses: emptyRelated,
      cadastroEncontrado: true,
      totalCodPessoa: 1,
      totalProcessos: 1
    });

    expect(flow.status).toBe("AUTO_PRE_APROVADO");
    expect(flow.podeSeguirAutomaticamente).toBe(true);
    expect(flow.revisaoManualObrigatoria).toBe(false);
    expect(flow.confiancaAutomacao).toBeGreaterThanOrEqual(90);
  });

  it("bloqueia automacao quando julgamento forte tem transito", () => {
    const flow = buildAutomaticFlow({
      classification: { ...baseClassification, classe: "01_ALERTA_FORTE_COM_TRANSITO", prioridade: "maxima", fila: 1 },
      relatedProcesses: {
        ...emptyRelated,
        totalReturned: 1,
        items: [
          {
            numeroProcesso: "TC/020635/2019",
            codProcesso: "TC/020635/2019",
            codProtocolo: 475175,
            codPessoa: 123,
            origemBusca: "CNPJ",
            requerConferenciaHumana: false,
            tipoProcesso: "ACOMPANHAMENTO",
            codSituacao: 1,
            perfilProcessual: "Contratado",
            qualificacao: "Responsavel",
            julgamentos: ["EXECUCAO CONTRATUAL - IRREGULAR"],
            statusTransito: ["com_transito"],
            relator: null,
            localizacaoAtual: null,
            dataUltimaTramitacao: null
          }
        ]
      },
      criticalEvidence: [
        {
          severidade: "bloqueante",
          codigo: "ALERTA_FORTE_COM_TRANSITO",
          processo: "TC/020635/2019",
          codProtocolo: 475175,
          motivo: "Julgamento contem IRREGULAR ou MULTA com transito localizado.",
          julgamento: "EXECUCAO CONTRATUAL - IRREGULAR",
          transito: "com_transito",
          acao: "Revisao prioritaria obrigatoria."
        }
      ],
      cadastroEncontrado: true,
      totalCodPessoa: 1,
      totalProcessos: 1
    });

    expect(flow.status).toBe("ALERTA_FORTE_REVISAO_PRIORITARIA");
    expect(flow.podeSeguirAutomaticamente).toBe(false);
    expect(flow.evidencias[0].processo).toBe("TC/020635/2019");
  });

  it("exige revisao quando ha possivel pendencia financeira em fonte complementar", () => {
    const financeiro: FinanceiroConsulta = {
      version: FINANCEIRO_VERSION,
      habilitado: true,
      consultadoEm: new Date().toISOString(),
      statusGeral: "possivel_pendencia",
      totalPossiveisPendencias: 2,
      fontes: [
        {
          fonte: "SIS.Divida",
          papel: "pendencia",
          status: "ok",
          observacao: "teste",
          colunasUtilizadas: { vinculo: "cod_pessoa" },
          totalRegistros: 2,
          registros: [
            { referencia: "DIV-1", situacao: "Em aberto", valor: 1000, dataReferencia: null },
            { referencia: "DIV-2", situacao: "Em aberto", valor: 500, dataReferencia: null }
          ]
        }
      ]
    };

    const flow = buildAutomaticFlow({
      classification: baseClassification,
      relatedProcesses: emptyRelated,
      financeiro,
      cadastroEncontrado: true,
      totalCodPessoa: 1,
      totalProcessos: 1
    });

    expect(flow.status).toBe("REVISAO_OBRIGATORIA");
    expect(flow.podeSeguirAutomaticamente).toBe(false);
    const evidencia = flow.evidencias.find((item) => item.codigo === "POSSIVEL_PENDENCIA_FINANCEIRA");
    expect(evidencia?.severidade).toBe("revisao");
    expect(evidencia?.motivo).toContain("SIS.Divida (2)");
  });

  it("fontes financeiras indisponiveis geram evidencia informativa sem bloquear a automacao", () => {
    const financeiro: FinanceiroConsulta = {
      version: FINANCEIRO_VERSION,
      habilitado: true,
      consultadoEm: new Date().toISOString(),
      statusGeral: "fontes_indisponiveis",
      totalPossiveisPendencias: 0,
      fontes: [
        {
          fonte: "SIS.Divida",
          papel: "pendencia",
          status: "tabela_inexistente",
          observacao: "teste",
          colunasUtilizadas: null,
          totalRegistros: 0,
          registros: []
        }
      ]
    };

    const flow = buildAutomaticFlow({
      classification: baseClassification,
      relatedProcesses: emptyRelated,
      financeiro,
      cadastroEncontrado: true,
      totalCodPessoa: 1,
      totalProcessos: 1
    });

    expect(flow.status).toBe("AUTO_PRE_APROVADO");
    expect(flow.podeSeguirAutomaticamente).toBe(true);
    const evidencia = flow.evidencias.find((item) => item.codigo === "FONTES_FINANCEIRAS_INDISPONIVEIS");
    expect(evidencia?.severidade).toBe("informativa");
  });

  it("gera resultado preliminar padronizado para possivel impedimento", () => {
    const flow = buildAutomaticFlow({
      classification: { ...baseClassification, classe: "01_ALERTA_FORTE_COM_TRANSITO", prioridade: "maxima", fila: 1 },
      relatedProcesses: emptyRelated,
      criticalEvidence: [
        {
          severidade: "bloqueante",
          codigo: "ALERTA_FORTE_COM_TRANSITO",
          processo: "TC/020635/2019",
          codProtocolo: 475175,
          motivo: "Julgamento contem IRREGULAR ou MULTA com transito localizado.",
          julgamento: "EXECUCAO CONTRATUAL - IRREGULAR",
          transito: "com_transito",
          acao: "Revisao prioritaria obrigatoria."
        }
      ],
      cadastroEncontrado: true,
      totalCodPessoa: 1,
      totalProcessos: 1
    });
    const evidencias = buildStandardEvidence({
      automaticFlow: flow,
      dataQuality: highDataQuality,
      source: "demo",
      cnpjMasked: "12.***.***/****-95"
    });
    const resultado = buildResultadoPreliminar({
      classification: { ...baseClassification, classe: "01_ALERTA_FORTE_COM_TRANSITO", prioridade: "maxima", fila: 1 },
      automaticFlow: flow,
      dataQuality: highDataQuality,
      evidenciasPadronizadas: evidencias
    });

    expect(resultado.classificacao).toBe("POSSIVEL_IMPEDIMENTO");
    expect(resultado.nivelRisco).toBe("critico");
    expect(resultado.evidenciasUtilizadas[0]).toContain("ALERTA_FORTE_COM_TRANSITO");
    expect(evidencias[0]).toMatchObject({
      tipo: "processual",
      origem: "demo",
      schema: "etce",
      tabela: "Resultado_Sessao_Item_Julgamento"
    });
  });
});
