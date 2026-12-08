import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

// Forca modo mock e SQLite isolado ANTES de importar o app (dotenv nao
// sobrescreve variaveis ja definidas no processo). Nenhum teste toca o
// SQL Server real nem o data/app.sqlite do projeto.
process.env.ENABLE_MOCK_DATA = "true";
process.env.SQLITE_PATH = path.join(os.tmpdir(), `mvp-certidoes-test-${process.pid}-${Date.now()}.sqlite`);

// Este arquivo exercita a MECANICA da busca (grafia, termos, criterios,
// explicabilidade, nao vazamento de CNPJ/CPF). Para isso precisa poder buscar
// por NOME sem sessao. A POLITICA anti-enumeracao (busca por nome exige login)
// e o padrao de producao e esta coberta em `publicCertidaoAntiEnumeracao.test.ts`,
// que sobe o app com o flag LIGADO.
process.env.PUBLIC_SEARCH_BY_NAME_REQUIRES_AUTH = "false";
// A suite faz dezenas de consultas; sem elevar o teto, o limite de producao
// (20/10min) barraria os ultimos testes com 429. O limite em si e testado em
// `security/webSecurity.test.ts`.
process.env.RATE_LIMIT_PUBLIC_MAX = "1000";

// CNPJs VALIDOS (digitos verificadores corretos) cujo sufixo dispara cada
// cenario deterministico do modo demo (getDemoAggregate usa os 2 ultimos digitos):
const CNPJ_SEM_CADASTRO = "99980298000100"; // sufixo 00 -> sem cadastro
const CNPJ_SEM_PROCESSO = "99980090000191"; // sufixo 91 (%7==0) -> cadastro sem vinculos
const CNPJ_COM_PROCESSO_FAVORAVEL = "99980123000101"; // sufixo 01 -> processo com julgamento favoravel transitado
const CNPJ_COM_IRREGULAR = "99980187000102"; // sufixo 02 -> irregular com transito (2025)
const CNPJ_AMBIGUO = "99980243000109"; // sufixo 09 -> "Prescricao reconhecida" (ambiguo)

type App = Awaited<ReturnType<(typeof import("../app"))["buildApp"]>>;
let app: App;

beforeAll(async () => {
  const { buildApp } = await import("../app");
  app = await buildApp();
});

afterAll(async () => {
  await app.close();
});

async function consultar(body: Record<string, unknown>) {
  const response = await app.inject({
    method: "POST",
    url: "/api/public/certidoes/pj/consultar",
    payload: body
  });
  return { status: response.statusCode, json: response.json() };
}

describe("rota publica de certidao PJ (sem login)", () => {
  it("protege a consulta de prévia e detalhes por CNPJ com autenticação", async () => {
    const response = await app.inject({
      method: "POST",
      url: "/api/certidoes/pj/consulta-interna",
      payload: { cnpj: CNPJ_SEM_PROCESSO }
    });
    expect(response.statusCode).toBe(403);
  });

  it("responde sem autenticacao e rejeita CNPJ invalido com classe propria", async () => {
    const { status, json } = await consultar({ cnpj: "123", modalidade: "NAO_HA_PROCESSO_AUTUADO" });
    expect(status).toBe(200);
    expect(json.success).toBe(false);
    expect(json.classe).toBe("PJ_CNPJ_INVALIDO");
    expect(json.textoCertidaoPreliminar).toBeNull();
  });

  it("consulta anonima por CNPJ automatiza a busca, mas aguarda conferencia humana autenticada", async () => {
    const { status, json } = await consultar({
      cnpj: CNPJ_SEM_PROCESSO,
      razaoSocial: "Instituto Exemplo",
      modalidade: "NAO_HA_PROCESSO_AUTUADO"
    });
    expect(status).toBe(200);
    expect(json.classe).toBe("PJ_REVISAO_MANUAL_DADOS_INSUFICIENTES");
    expect(json.podeGerarPrevia).toBe(false);
    expect(json.requerValidacaoManual).toBe(true);
    expect(json.decisaoAutomatica).toBe("ABSTER");
    expect(json.ambiente).toBe("mock");
    expect(json.modeloCertidao).toBeNull();
    expect(json.textoCertidaoPreliminar).toBeNull();
    expect(json.buscaAmpliada).toBeNull();
    expect(json.validacaoReceita).toBeNull();
    expect(json.mensagemUsuario).toContain("aguarda conferência humana");
    // Validacao RFB nunca roda em modo demo (nenhuma chamada externa nos testes);
    // sem RFB, a razao social da certidao e a informada pelo requerente.
    expect(json.validacaoReceita).toBeNull();
    expect(json.razaoSocialCertidao).toBeNull();
    expect(json.codigoConsulta).toMatch(/[0-9a-f-]{36}/);
    expect(json.validaAte).toBeNull();
    expect(json.urlVerificacaoAutenticidade).toBeNull();
  });

  it("vinculo estrutural como interessado impede a certidao sem depender de julgamento", async () => {
    const { json } = await consultar({ cnpj: CNPJ_COM_PROCESSO_FAVORAVEL, modalidade: "NAO_HA_PROCESSO_AUTUADO" });
    expect(json.classe).toBe("PJ_REVISAO_MANUAL_DADOS_INSUFICIENTES");
    expect(json.decisaoAutomatica).toBe("ABSTER");
    expect(json.podeGerarPrevia).toBe(false);
    expect(json.textoCertidaoPreliminar).toBeNull();
    expect(json.requerValidacaoManual).toBe(true);
    expect(json.mensagemUsuario).toContain("conferência humana");
  });

  it("rejeita a segunda modalidade nesta primeira etapa", async () => {
    const { status } = await consultar({ cnpj: CNPJ_SEM_PROCESSO, modalidade: "IRREGULAR_TRANSITO_8_ANOS" });
    expect(status).toBe(400);
  });

  // MUDANCA DE REGRA (Fase 3): CNPJ sem cadastro ABSTEM nas duas modalidades.
  // A rota publica nao pode apresentar "nada consta" quando a identidade da
  // pessoa juridica nao foi estabelecida, e nao oferece PDF.
  it("CNPJ sem cadastro ABSTEM e NAO oferece certidao", async () => {
      const { json } = await consultar({ cnpj: CNPJ_SEM_CADASTRO, modalidade: "NAO_HA_PROCESSO_AUTUADO" });
      expect(json.classe).toBe("PJ_REVISAO_MANUAL_DADOS_INSUFICIENTES");
      expect(json.podeGerarPrevia).toBe(false);
      expect(json.requerValidacaoManual).toBe(true);
      expect(json.decisaoAutomatica).toBe("ABSTER");
      // Sem modelo => o cliente nao tem o que imprimir em PDF.
      expect(json.modeloCertidao).toBeNull();
      expect(json.textoCertidaoPreliminar).toBeNull();
      // E a resposta NAO pode conter a afirmacao de ausencia.
      expect(JSON.stringify(json)).not.toContain("nao ha processo autuado neste Tribunal");
  });

  it("consulta sem CNPJ e sem nome retorna parametros de busca invalidos", async () => {
    const { status, json } = await consultar({ modalidade: "NAO_HA_PROCESSO_AUTUADO" });
    expect(status).toBe(200);
    expect(json.success).toBe(false);
    expect(json.classe).toBe("PJ_PARAMETRO_BUSCA_INVALIDO");
    expect(json.criterioBusca).toBeNull();
  });

  it("nome muito curto retorna parametros de busca invalidos", async () => {
    const { json } = await consultar({ nome: "ABC", modalidade: "NAO_HA_PROCESSO_AUTUADO" });
    expect(json.classe).toBe("PJ_PARAMETRO_BUSCA_INVALIDO");
    expect(json.success).toBe(false);
  });

  it("busca somente por nome executa a pesquisa e preserva a revisao humana", async () => {
    const { status, json } = await consultar({ nome: "Fundacao Exemplo Demo", modalidade: "NAO_HA_PROCESSO_AUTUADO" });
    expect(status).toBe(200);
    expect(json.success).toBe(true);
    expect(json.criterioBusca).toBe("NOME");
    expect(json.cnpjMascarado).toBeNull();
    expect(json.nomeBuscado).toBe("FUNDACAO EXEMPLO DEMO");
    expect(json.classe).not.toBe("PJ_PARAMETRO_BUSCA_INVALIDO");
    expect(json.requerValidacaoManual).toBe(true);
    expect(json.decisaoAutomatica).toBe("ABSTER");
    expect(json.buscaAmpliada).toBeTruthy();
  });

  it("busca combinada (CNPJ + nome) reporta criterio CNPJ_NOME", async () => {
    const { json } = await consultar({
      cnpj: CNPJ_SEM_PROCESSO,
      nome: "Instituto Exemplo",
      razaoSocial: "Instituto Exemplo",
      modalidade: "NAO_HA_PROCESSO_AUTUADO"
    });
    expect(json.criterioBusca).toBe("CNPJ_NOME");
    expect(json.cnpjMascarado).toMatch(/^\d{2}\.\*\*\*\.\*\*\*\/\*\*\*\*-\d{2}$/);
  });

  it("CNPJ e nome com conjuntos disjuntos bloqueiam a previa negativa", async () => {
    const { json } = await consultar({
      cnpj: CNPJ_SEM_PROCESSO,
      nome: "Empresa sem correspondencia",
      razaoSocial: "Empresa sem correspondencia",
      modalidade: "NAO_HA_PROCESSO_AUTUADO"
    });
    expect(json.requerValidacaoManual).toBe(true);
    expect(json.podeGerarPrevia).toBe(false);
    expect(json.textoCertidaoPreliminar).toBeNull();
    expect(json.mensagemUsuario).toContain("conferência humana");
  });

  it("busca somente por nome nao registra o nome na auditoria", async () => {
    const nomeSensivel = "Empresa Sigilosa Auditoria";
    await consultar({ nome: nomeSensivel, modalidade: "NAO_HA_PROCESSO_AUTUADO" });
    await new Promise((resolve) => setTimeout(resolve, 150));

    const { getLocalDb } = await import("../db/sqlite");
    const db = await getLocalDb(process.env.SQLITE_PATH as string);
    const rows = db.all("SELECT action, cnpj_hash AS cnpjHash, cnpj_masked AS cnpjMasked, error_message AS errorMessage FROM audit_logs");
    const serialized = JSON.stringify(rows);
    expect(serialized).not.toContain(nomeSensivel);
    expect(serialized).not.toContain(nomeSensivel.toUpperCase());
    expect(serialized).toContain("consulta_publica_certidao_pj:NAO_HA_PROCESSO_AUTUADO:NOME");
  });

  it("auditoria registra hash e mascara, nunca o CNPJ completo", async () => {
    await consultar({ cnpj: CNPJ_SEM_PROCESSO, razaoSocial: "Instituto Exemplo", modalidade: "NAO_HA_PROCESSO_AUTUADO" });
    // onResponse roda apos o envio da resposta; aguarda a gravacao assincrona.
    await new Promise((resolve) => setTimeout(resolve, 150));

    const { getLocalDb } = await import("../db/sqlite");
    const db = await getLocalDb(process.env.SQLITE_PATH as string);
    const rows = db.all(
      "SELECT action, cnpj_hash AS cnpjHash, cnpj_masked AS cnpjMasked, class_returned AS classReturned FROM audit_logs WHERE action LIKE 'consulta_publica_certidao_pj%'"
    ) as Array<{ action: string; cnpjHash: string | null; cnpjMasked: string | null; classReturned: string | null }>;

    expect(rows.length).toBeGreaterThan(0);
    const serialized = JSON.stringify(rows);
    expect(serialized).not.toContain(CNPJ_SEM_PROCESSO);
    expect(serialized).not.toContain("Instituto Exemplo");
    const last = rows[rows.length - 1];
    expect(last.cnpjHash).toMatch(/^[0-9a-f]{64}$/);
    expect(last.cnpjMasked).toMatch(/^\d{2}\.\*\*\*\.\*\*\*\/\*\*\*\*-\d{2}$/);
  });

  it("busca ampliada automatizada mantém explicabilidade interna no caso sintético Dorina", async () => {
    const { consultarCertidaoPj } = await import("../domain/services/pjCertidaoService");
    const json = await consultarCertidaoPj({
      cnpj: "99.970.021/0001-05",
      nome: "Fundacao Dorina Nowill Para Cegos",
      razaoSocial: "Fundacao Dorina Nowill Para Cegos",
      modalidade: "NAO_HA_PROCESSO_AUTUADO"
    });
    // Ha processos vinculados: modalidade 1 vai para revisao (nao emite previa).
    expect(json.classe).toBe("PJ_REVISAO_MANUAL_DADOS_INSUFICIENTES");
    expect(json.decisaoAutomatica).toBe("ABSTER");
    expect(json.requerValidacaoManual).toBe(true);

    const busca = json.buscaAmpliada!;
    expect(busca).toBeTruthy();
    expect(busca.totalProcessosUnicos).toBe(37);
    expect(busca.totalProcessosBuscaSimples).toBe(36);
    expect(busca.fontesMatch.porAbreviacao).toBe(1);
    expect(busca.usouAbreviacoes).toBe(true);
    expect(busca.usouNormalizacaoNome).toBe(true);
    expect(busca.variantesNomeGeradas).toContain("FUNDACAO DORINA NOWILL P/ CEGOS");
    const adicional = busca.processos.find(
      (item: { fontesMatch?: string[]; evidencias?: Array<{ origem: string }> }) =>
        item.fontesMatch?.includes("ABREVIACAO") || item.evidencias?.some((evidencia) => evidencia.origem === "ABREVIACAO")
    );
    expect(adicional).toBeTruthy();
    expect(adicional!.requerRevisaoManual).toBe(true);
    expect(JSON.stringify(json.avisos)).toContain("abreviacao");
  });

  it("rota anonima com CNPJ nao expoe detalhes da busca ampliada", async () => {
    const { json } = await consultar({
      cnpj: "99.970.021/0001-05",
      nome: "Fundacao Dorina Nowill Para Cegos",
      modalidade: "NAO_HA_PROCESSO_AUTUADO"
    });
    const buscaSerializada = JSON.stringify(json);
    expect(buscaSerializada).not.toContain("99970021000105");
    expect(buscaSerializada).not.toContain("99.970.021/0001-05");
    expect(json.buscaAmpliada).toBeNull();
    expect(json.textoCertidaoPreliminar).toBeNull();
    expect(json.cnpjMascarado).toMatch(/^\d{2}\.\*\*\*\.\*\*\*\/\*\*\*\*-\d{2}$/);
  });

  it("aceita opcoes E/OU/Exceto e devolve as opcoes aplicadas", async () => {
    const { consultarCertidaoPj } = await import("../domain/services/pjCertidaoService");
    const json = await consultarCertidaoPj({
      nome: "Fundacao Dorina Nowill Para Cegos",
      modalidade: "NAO_HA_PROCESSO_AUTUADO",
      opcoesBusca: {
        operadorTermos: "OU",
        termos: ["Dorina", "Cegos"],
        exceto: ["Outra empresa"]
      }
    });
    expect(json.buscaAmpliada!.opcoesBuscaAplicadas).toMatchObject({
      modoExato: false,
      operadorTermos: "OU",
      termos: ["DORINA", "CEGOS"],
      exceto: ["OUTRA EMPRESA"]
    });
    expect(json.buscaAmpliada!.usouBuscaTermos).toBe(true);
    expect(json.requerValidacaoManual).toBe(true);
  });

  it("modo Exato desliga variantes e termos", async () => {
    const { consultarCertidaoPj } = await import("../domain/services/pjCertidaoService");
    const json = await consultarCertidaoPj({
      nome: "Fundacao Dorina Nowill Para Cegos",
      modalidade: "NAO_HA_PROCESSO_AUTUADO",
      opcoesBusca: { modoExato: true }
    });
    expect(json.buscaAmpliada!.usouBuscaExata).toBe(true);
    expect(json.buscaAmpliada!.usouBuscaTermos).toBe(false);
    expect(json.buscaAmpliada!.variantesNomeGeradas).toEqual([]);
  });

  it("rejeita opcoes desconhecidas e listas acima do limite", async () => {
    const desconhecida = await consultar({
      nome: "Empresa valida",
      modalidade: "NAO_HA_PROCESSO_AUTUADO",
      opcoesBusca: { sql: "livre" }
    });
    const excedida = await consultar({
      nome: "Empresa valida",
      modalidade: "NAO_HA_PROCESSO_AUTUADO",
      opcoesBusca: { termos: Array.from({ length: 9 }, (_, index) => `termo${index}`) }
    });
    expect(desconhecida.status).toBe(400);
    expect(excedida.status).toBe(400);
  });

  it("areas administrativas continuam protegidas por RBAC", async () => {
    const admin = await app.inject({ method: "GET", url: "/api/admin/rules" });
    expect(admin.statusCode).toBe(403);

    const consulta = await app.inject({ method: "GET", url: "/api/cnpj/99980090000191" });
    expect(consulta.statusCode).toBe(403);

    const auditoria = await app.inject({ method: "GET", url: "/api/audit" });
    expect([401, 403, 404]).toContain(auditoria.statusCode);
    expect(auditoria.statusCode).not.toBe(200);
  });
});
