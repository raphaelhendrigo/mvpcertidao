import { describe, expect, it } from "vitest";
import { classifyCnpjRisk } from "./riskRules";
import type { CnpjRuleInput } from "./riskRules";

/**
 * Conjunto curado de casos de prova (deep-research-report.md, rec. 11):
 * "sem vinculo; contratado com alerta forte e transito; contratado com alerta
 * forte sem transito; ambiguo; previdenciario; duplicado; julgamento
 * favoravel; vinculo indefinido."
 *
 * Cada caso documenta o cenario institucional esperado e serve de baseline de
 * regressao para futuras calibracoes das regras com Ramon/CP: se uma mudanca
 * de regra alterar a classe esperada, o teste falha e a mudanca precisa ser
 * justificada e versionada.
 */

type CasoProva = {
  nome: string;
  input: CnpjRuleInput;
  classeEsperada: string;
  revisaoHumanaEsperada: boolean;
};

const casos: CasoProva[] = [
  {
    nome: "1. Sem vinculo processual localizado",
    input: {
      cadastroEncontrado: true,
      totalCodPessoa: 1,
      totalProcessos: 0,
      perfis: [],
      tiposProcesso: [],
      julgamentos: []
    },
    classeEsperada: "SEM_VINCULO_LOCALIZADO",
    revisaoHumanaEsperada: false
  },
  {
    nome: "2. Contratado com alerta forte e transito em julgado",
    input: {
      cadastroEncontrado: true,
      totalCodPessoa: 1,
      totalProcessos: 2,
      perfis: ["Contratado"],
      tiposProcesso: ["Contrato"],
      julgamentos: [{ descricao: "Contas julgadas irregulares com multa", dataFimTransitoJulgado: "2025-08-01" }]
    },
    classeEsperada: "01_ALERTA_FORTE_COM_TRANSITO",
    revisaoHumanaEsperada: true
  },
  {
    nome: "3. Contratado com alerta forte sem transito",
    input: {
      cadastroEncontrado: true,
      totalCodPessoa: 1,
      totalProcessos: 1,
      perfis: ["Contratado"],
      tiposProcesso: ["Contrato"],
      julgamentos: [{ descricao: "Aplicada multa", dataFimTransitoJulgado: null }]
    },
    classeEsperada: "02_ALERTA_FORTE_SEM_TRANSITO",
    revisaoHumanaEsperada: true
  },
  {
    nome: "4. Julgamento ambiguo (dicionario insuficiente)",
    input: {
      cadastroEncontrado: true,
      totalCodPessoa: 1,
      totalProcessos: 1,
      perfis: ["Contratado"],
      tiposProcesso: ["Contrato"],
      julgamentos: [{ descricao: "Prescricao reconhecida", dataFimTransitoJulgado: null }]
    },
    classeEsperada: "03_REVISAO_CLASSIFICACAO_AMBIGUA",
    revisaoHumanaEsperada: true
  },
  {
    nome: "5. Massa previdenciaria/pessoal sem perfil empresarial",
    input: {
      cadastroEncontrado: true,
      totalCodPessoa: 1,
      totalProcessos: 3,
      perfis: ["Unidade jurisdicionada"],
      tiposProcesso: ["Aposentadoria", "Pensao"],
      julgamentos: []
    },
    classeEsperada: "09_BAIXA_RELEVANCIA_OU_RESIDUAL",
    revisaoHumanaEsperada: false
  },
  {
    nome: "6. CNPJ duplicado (multiplos cod_pessoa) sem julgamento",
    input: {
      cadastroEncontrado: true,
      totalCodPessoa: 3,
      totalProcessos: 1,
      perfis: ["Contratado"],
      tiposProcesso: ["Contrato"],
      julgamentos: []
    },
    classeEsperada: "04_REVISAO_SEM_JULGAMENTO_RELEVANTE",
    revisaoHumanaEsperada: true
  },
  {
    nome: "7. Julgamento aparentemente favoravel com transito",
    input: {
      cadastroEncontrado: true,
      totalCodPessoa: 1,
      totalProcessos: 1,
      perfis: ["Contratado"],
      tiposProcesso: ["Contrato"],
      julgamentos: [{ descricao: "Aprovado", dataFimTransitoJulgado: "2025-08-01" }]
    },
    classeEsperada: "05_APARENTEMENTE_FAVORAVEL_COM_TRANSITO",
    revisaoHumanaEsperada: false
  },
  {
    nome: "8. Vinculo com perfil indefinido e sem julgamento",
    input: {
      cadastroEncontrado: true,
      totalCodPessoa: 1,
      totalProcessos: 1,
      perfis: ["Nao definido"],
      tiposProcesso: ["Contrato"],
      julgamentos: []
    },
    classeEsperada: "04_REVISAO_SEM_JULGAMENTO_RELEVANTE",
    revisaoHumanaEsperada: true
  }
];

describe("casos curados de prova (rec. 11 do deep-research-report)", () => {
  for (const caso of casos) {
    it(caso.nome, () => {
      const result = classifyCnpjRisk(caso.input);
      expect(result.classe).toBe(caso.classeEsperada);
      expect(result.motivos.length).toBeGreaterThan(0);
      expect(result.ruleVersion).toBeTruthy();

      const filaDeRevisao = ["01_", "02_", "03_", "04_"].some((prefixo) => result.classe.startsWith(prefixo));
      expect(filaDeRevisao).toBe(caso.revisaoHumanaEsperada);
    });
  }

  it("nunca classifica como favoravel quando ha alerta forte junto de julgamento favoravel", () => {
    const result = classifyCnpjRisk({
      cadastroEncontrado: true,
      totalCodPessoa: 1,
      totalProcessos: 2,
      perfis: ["Contratado"],
      tiposProcesso: ["Contrato"],
      julgamentos: [
        { descricao: "Aprovado", dataFimTransitoJulgado: "2025-08-01" },
        { descricao: "Contas julgadas irregulares", dataFimTransitoJulgado: "2025-08-01" }
      ]
    });
    expect(result.classe).toBe("01_ALERTA_FORTE_COM_TRANSITO");
  });
});
