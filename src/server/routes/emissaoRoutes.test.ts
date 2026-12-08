import Fastify, { type FastifyRequest } from "fastify";
import { afterEach, describe, expect, it } from "vitest";
import { cnpjSintetico } from "../domain/cnpjSintetico";
import { ArmazemAnexosMemoria } from "../domain/emissao/anexos";
import { LeitorEvidenciasMemoria } from "../domain/emissao/leitorMemoria";
import type { ConsultaFonteReceita, ProvedorReceitaCnpj } from "../domain/emissao/receita";
import { RepositorioEmissaoMemoria } from "../domain/emissao/repositorioMemoria";
import type { ContextoEmissao } from "../domain/emissao/servico";
import { __definirDependenciasEmissao, emissaoRoutes } from "./emissaoRoutes";

const RAZAO = "COMERCIO SINTETICO OMEGA LTDA";
class Receita implements ProvedorReceitaCnpj {
  readonly natureza = "OFICIAL_ARQUIVO" as const;
  readonly fonte = "base-sintetica";
  readonly versao = "t";
  async consultar(cnpj: string): Promise<ConsultaFonteReceita> {
    return { fonte: this.fonte, natureza: this.natureza, versao: this.versao, dataReferencia: "2026-09", consultadoEm: "2026-10-07T12:00:00.000Z", status: "ENCONTRADO", mesmaRaiz: [],
      registro: { cnpj, razaoSocial: RAZAO, nomeFantasia: null, situacao: "ATIVA", situacaoDescricao: "ATIVA", dataSituacao: null, motivoSituacao: null, dataInicioAtividade: "2020-01-01",
        naturezaJuridica: null, matrizFilial: "MATRIZ", municipio: null, uf: "SP" } };
  }
}

type Usuario = { id: number; deveTrocarSenha?: boolean; ativo?: boolean } | null;
const PERFIS: Record<number, { principal: number; caps: string[] }> = {
  1: { principal: 101, caps: ["certidao.emissao.solicitar", "certidao.emissao.conferir", "certidao.saneamento.decidir"] },
  2: { principal: 102, caps: ["certidao.emissao.solicitar", "certidao.emissao.conferir", "certidao.saneamento.decidir"] },
  3: { principal: 103, caps: [] }
};

async function montar(desabilitada = false) {
  const repo = new RepositorioEmissaoMemoria();
  const ctx: ContextoEmissao = {
    repo, leitor: new LeitorEvidenciasMemoria(), fontes: { local: new Receita(), espelho: null }, segredo: "segredo-sintetico-de-teste-com-32-caracteres",
    urlBase: "http://127.0.0.1:8099", piloto: true, pseudonimizar: (c) => `hash-${c.length}`, anexos: new ArmazemAnexosMemoria(),
    config: { politica: "EMITIR_COM_RFB_E_BUSCA_AMPLIADA", conferenciaCadastroEncontrado: true, semCadastroAutomatica: false, toleranciaDias: 1, ampliadaTambemComCadastro: true,
      checagemEspelho: "SO_AUSENTES", segregacao: "SE_HOUVER_DOIS", validadeOficial: false, loteMaximo: 500, loteConcorrencia: 2 }
  };
  __definirDependenciasEmissao({
    contexto: async () => (desabilitada ? { disponivel: false, status: 404, codigo: "EMISSAO_DESABILITADA", mensagem: "desabilitada" } : { disponivel: true, ctx }),
    sujeito: async (r: FastifyRequest) => ({ usuarioId: PERFIS[r.user!.id].principal, capacidades: PERFIS[r.user!.id].caps as never })
  });
  let usuario: Usuario = { id: 1 };
  const auditorias: Array<Record<string, unknown>> = [];
  const a = Fastify();
  a.addHook("preHandler", async (r) => {
    if (usuario) r.user = { id: usuario.id, username: `u${usuario.id}`, role: "analista", canViewFullCnpj: false, ativo: usuario.ativo ?? true, deveTrocarSenha: usuario.deveTrocarSenha ?? false };
  });
  a.addHook("onResponse", async (r) => {
    auditorias.push({ ...(r.auditContext ?? {}) });
  });
  a.setErrorHandler((e, _r, reply) => reply.code((e as Error).name === "ZodError" ? 400 : Number((e as { statusCode?: number }).statusCode ?? 500)).send({ error: (e as { code?: string }).code ?? "ERRO" }));
  await a.register(emissaoRoutes);
  return { a, repo, ctx, auditorias, como: (u: Usuario) => (usuario = u) };
}

afterEach(() => __definirDependenciasEmissao(null));

describe("emissao HTTP", () => {
  const C = cnpjSintetico(555);

  it("sem login 401; senha provisoria 403 sem executar consulta; emissao desabilitada 404", async () => {
    const { a, repo, como } = await montar();
    como(null);
    expect((await a.inject({ method: "POST", url: "/api/piloto/emissao/consultar", payload: { cnpj: C } })).statusCode).toBe(401);
    como({ id: 1, deveTrocarSenha: true });
    const r = await a.inject({ method: "POST", url: "/api/piloto/emissao/consultar", payload: { cnpj: C } });
    expect(r.statusCode).toBe(403);
    expect(r.json().error).toBe("TROCA_SENHA_PENDENTE");
    expect(repo.s.pedidos.size).toBe(0);
    await a.close();
    const d = await montar(true);
    expect((await d.a.inject({ method: "POST", url: "/api/piloto/emissao/consultar", payload: { cnpj: C } })).statusCode).toBe(404);
    await d.a.close();
  });

  it("sem capacidade 403 (consulta e conferencia); corpo estrito; CNPJ nao vai na URL", async () => {
    const { a, como } = await montar();
    como({ id: 3 });
    const r = await a.inject({ method: "POST", url: "/api/piloto/emissao/consultar", payload: { cnpj: C } });
    expect([r.statusCode, r.json().error]).toEqual([403, "CAPACIDADE_AUSENTE"]);
    como({ id: 1 });
    expect((await a.inject({ method: "POST", url: "/api/piloto/emissao/consultar", payload: { cnpj: C, nome: "extra" } })).statusCode).toBe(400);
    expect((await a.inject({ method: "GET", url: `/api/piloto/emissao/consultar?cnpj=${C}` })).statusCode).toBe(404);
    await a.close();
  });

  it("fluxo completo: consulta, autoconferencia barrada, conferencia por outra conta, PDF de minuta e verificacao anonima", async () => {
    const { a, como, auditorias } = await montar();
    const consulta = await a.inject({ method: "POST", url: "/api/piloto/emissao/consultar", payload: { cnpj: C } });
    expect(consulta.statusCode).toBe(200);
    const pedido = consulta.json().pedido;
    expect(pedido).toMatchObject({ desfecho: "ELEGIVEL_COM_CONFERENCIA", estado: "AGUARDANDO_CONFERENCIA" });
    expect(pedido.cnpjHash).toBeUndefined();
    // Auditoria: mascara e hash, nunca razao social nem CNPJ completo.
    const aud = JSON.stringify(auditorias);
    expect(aud).not.toContain(RAZAO);
    expect(aud).not.toContain(C);
    expect(aud).toContain("emissao_consulta");

    const checklist = pedido.avaliacao.decisao.checklist.map((i: { id: string }) => i.id);
    const corpo = { versao: pedido.versao, decisao: "CONFERIDO", checklist, justificativa: "Conferido no sistema de origem.", chaveIdempotencia: "chave-teste-0001" };
    const propria = await a.inject({ method: "POST", url: `/api/piloto/emissao/pedidos/${pedido.id}/conferir`, payload: corpo });
    expect([propria.statusCode, propria.json().error]).toEqual([403, "SEGREGACAO_FUNCOES"]);
    const semConf = await a.inject({ method: "POST", url: `/api/piloto/emissao/pedidos/${pedido.id}/emitir`, payload: { versao: pedido.versao } });
    expect([semConf.statusCode, semConf.json().error]).toEqual([409, "CONFERENCIA_OBRIGATORIA"]);

    como({ id: 2 });
    const conf = await a.inject({ method: "POST", url: `/api/piloto/emissao/pedidos/${pedido.id}/conferir`, payload: { ...corpo, chaveIdempotencia: "chave-teste-0002" } });
    expect(conf.statusCode).toBe(200);
    expect(conf.json().minuta).toMatchObject({ natureza: "MINUTA", numero: "MINUTA-2026-000001" });

    const pdf = await a.inject({ method: "GET", url: `/api/piloto/emissao/pedidos/${pedido.id}/minuta.pdf` });
    expect(pdf.headers["content-type"]).toBe("application/pdf");
    expect(pdf.rawPayload.toString("latin1")).toContain("MINUTA");

    const ficha = await a.inject({ method: "GET", url: `/api/piloto/emissao/pedidos/${pedido.id}` });
    expect(ficha.json().minuta.numero).toBe("MINUTA-2026-000001");
    await a.close();
  });

  it("verificacao anonima responde 'minuta, nao certidao' e nao devolve dados da requerente", async () => {
    const { a, repo, como } = await montar();
    const p = (await a.inject({ method: "POST", url: "/api/piloto/emissao/consultar", payload: { cnpj: C } })).json().pedido;
    como({ id: 2 });
    await a.inject({ method: "POST", url: `/api/piloto/emissao/pedidos/${p.id}/conferir`, payload: { versao: p.versao, decisao: "CONFERIDO",
      checklist: p.avaliacao.decisao.checklist.map((i: { id: string }) => i.id), justificativa: "Conferido no sistema de origem.", chaveIdempotencia: "chave-teste-0003" } });
    const m = repo.s.minutas[0];
    const url = new URL((m.dados as { urlVerificacao: string }).urlVerificacao);
    como(null);
    const v = await a.inject({ method: "GET", url: `${url.pathname}${url.search}` });
    expect(v.statusCode).toBe(200);
    expect(v.json()).toMatchObject({ autentica: true, natureza: "MINUTA", numero: m.numero });
    expect(v.json().mensagem).toContain("Minuta, nao certidao");
    expect(v.body).not.toContain(RAZAO);
    expect(v.body).not.toContain(C);
    const porCodigo = await a.inject({ method: "POST", url: "/api/piloto/emissao/verificar", payload: { codigo: (m.dados as { codigoVerificacao: string }).codigoVerificacao } });
    expect(porCodigo.json().mensagem).toContain("Minuta, nao certidao");
    const falso = await a.inject({ method: "POST", url: "/api/piloto/emissao/verificar", payload: { codigo: "0000-0000-0000" } });
    expect(falso.json().autentica).toBe(false);
    await a.close();
  });

  it("lote: cria, processa, relatorio mascarado; conferencia em massa exige confirmacao digitada", async () => {
    const { a, como } = await montar();
    const lista = [cnpjSintetico(600), cnpjSintetico(601), "ZQ00000000009X"].join("\n");
    const r = await a.inject({ method: "POST", url: "/api/piloto/emissao/lotes", payload: { texto: lista, chaveIdempotencia: "lote-teste-01" } });
    expect(r.statusCode).toBe(200);
    expect(r.json().lote).toMatchObject({ total: 2, invalidos: 1 });
    const id = r.json().lote.id;
    for (let i = 0; i < 50; i++) {
      const l = (await a.inject({ method: "GET", url: `/api/piloto/emissao/lotes/${id}` })).json();
      if (l.lote.estado === "CONCLUIDO") break;
      await new Promise((ok) => setTimeout(ok, 20));
    }
    const detalhe = (await a.inject({ method: "GET", url: `/api/piloto/emissao/lotes/${id}` })).json();
    expect(detalhe.porDesfecho).toEqual({ ELEGIVEL_COM_CONFERENCIA: 2 });
    const csv = await a.inject({ method: "GET", url: `/api/piloto/emissao/lotes/${id}/relatorio.csv` });
    expect(csv.body).not.toContain(cnpjSintetico(600));
    const xlsx = await a.inject({ method: "GET", url: `/api/piloto/emissao/lotes/${id}/relatorio.xlsx` });
    expect(xlsx.statusCode).toBe(200);
    como({ id: 2 });
    const ids = detalhe.pedidos.map((p: { id: string }) => p.id);
    const checklist = ["RFB_CONFERIDA", "SEM_CADASTRO_PRODUCAO", "COBERTURA_LIDA"];
    const errado = await a.inject({ method: "POST", url: `/api/piloto/emissao/lotes/${id}/conferir`, payload: { pedidoIds: ids, checklist, justificativa: "Conferencia em massa sintetica", confirmacao: "EMITIR", chaveIdempotencia: "massa-teste-01" } });
    expect(errado.statusCode).toBe(400);
    const certo = await a.inject({ method: "POST", url: `/api/piloto/emissao/lotes/${id}/conferir`, payload: { pedidoIds: ids, checklist, justificativa: "Conferencia em massa sintetica", confirmacao: "EMITIR 2", chaveIdempotencia: "massa-teste-02" } });
    expect(certo.json().emitidos).toBe(2);
    const zip = await a.inject({ method: "GET", url: `/api/piloto/emissao/lotes/${id}/minutas.zip` });
    expect(zip.headers["content-type"]).toBe("application/zip");
    await a.close();
  });

  it("faixa de frescor na situacao; indicadores exigem login e nao trazem PII; anexo so com a capacidade de conferencia", async () => {
    const { a, ctx, como } = await montar();
    (ctx.leitor as LeitorEvidenciasMemoria).fonte = { disponivel: true, id: "RECORTE-HTTP", dataCorte: "2026-06-23", coletadoEm: "2026-10-07T13:00:00.000Z" };
    const sit = (await a.inject({ method: "GET", url: "/api/piloto/emissao/situacao" })).json();
    expect(sit.frescor.recorte).toMatchObject({ dataCorte: "2026-06-23", nivel: "VERMELHO" });
    expect(sit.frescor.recorte.texto).toMatch(/^Dados do eTCM até 23\/06\/2026 \(\d+ dias\)$/);
    expect(sit.anexosHabilitados).toBe(true);

    const p = (await a.inject({ method: "POST", url: "/api/piloto/emissao/consultar", payload: { cnpj: C } })).json().pedido;
    const pdf = Buffer.from("%PDF-1.4 comprovante sintetico").toString("base64");
    como({ id: 3 });
    const negado = await a.inject({ method: "POST", url: `/api/piloto/emissao/pedidos/${p.id}/anexos`, payload: { tipo: "application/pdf", conteudoBase64: pdf } });
    expect([negado.statusCode, negado.json().error]).toEqual([403, "CAPACIDADE_AUSENTE"]);
    como({ id: 2 });
    const enviado = await a.inject({ method: "POST", url: `/api/piloto/emissao/pedidos/${p.id}/anexos`, payload: { tipo: "application/pdf", conteudoBase64: pdf } });
    expect(enviado.statusCode).toBe(200);
    const anexo = enviado.json().anexo;
    expect(anexo.sha256).toMatch(/^[0-9a-f]{64}$/);
    const lido = await a.inject({ method: "GET", url: `/api/piloto/emissao/anexos/${anexo.id}` });
    expect([lido.statusCode, lido.headers["x-content-sha256"]]).toEqual([200, anexo.sha256]);
    como({ id: 3 });
    expect((await a.inject({ method: "GET", url: `/api/piloto/emissao/anexos/${anexo.id}` })).statusCode).toBe(403);

    como(null);
    expect((await a.inject({ method: "GET", url: "/api/piloto/emissao/indicadores" })).statusCode).toBe(401);
    como({ id: 1 });
    const ind = await a.inject({ method: "GET", url: "/api/piloto/emissao/indicadores" });
    expect(ind.statusCode).toBe(200);
    expect(ind.json().indicadores.pedidos.total).toBe(1);
    expect(ind.json().frescor.recorte.nivel).toBe("VERMELHO");
    expect(ind.body).not.toContain(C);
    expect(ind.body).not.toContain(RAZAO);
    await a.close();
  });

  it("conferencia HTTP com trecho descoberto exige o formulario e aceita processo na producao", async () => {
    const { a, ctx, como } = await montar();
    (ctx.leitor as LeitorEvidenciasMemoria).fonte = { disponivel: true, id: "RECORTE-HTTP", dataCorte: "2026-06-23", coletadoEm: "2026-10-07T13:00:00.000Z" };
    const p = (await a.inject({ method: "POST", url: "/api/piloto/emissao/consultar", payload: { cnpj: C } })).json().pedido;
    como({ id: 2 });
    const checklist = p.avaliacao.decisao.checklist.map((i: { id: string }) => i.id);
    const sem = await a.inject({ method: "POST", url: `/api/piloto/emissao/pedidos/${p.id}/conferir`, payload: { versao: p.versao, decisao: "CONFERIDO", checklist, justificativa: "Conferido sem formulario.", chaveIdempotencia: "chave-teste-0101" } });
    expect([sem.statusCode, sem.json().error]).toEqual([400, "VERIFICACAO_TRECHO_INCOMPLETA"]);
    const hoje = new Date().toLocaleDateString("en-CA", { timeZone: "America/Sao_Paulo" });
    const verificacao = { verificadoEm: new Date().toISOString(), criterios: ["RAIZ_CNPJ", "RAZAO_SOCIAL"], periodoDe: "2026-06-24", periodoAte: hoje, resultado: "PROCESSOS_ENCONTRADOS", quantidade: 1 };
    const prod = await a.inject({ method: "POST", url: `/api/piloto/emissao/pedidos/${p.id}/conferir`, payload: { versao: p.versao, decisao: "PROCESSO_NA_PRODUCAO", checklist: [], justificativa: "Processo autuado apos o corte.", chaveIdempotencia: "chave-teste-0102", verificacao } });
    expect(prod.statusCode).toBe(200);
    expect(prod.json()).toMatchObject({ pedido: { estado: "NAO_EMITIR_POR_CONFERENCIA_PRODUCAO" }, minuta: null });
    await a.close();
  });
});
