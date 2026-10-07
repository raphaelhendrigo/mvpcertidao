import { describe, expect, it } from "vitest";
import { avaliarDescarteBanco, conferirZipsParaRemocao, operacoesConcorrentes, planejarRotacao } from "./rotacao";

describe("remocao conferida dos ZIPs", () => {
  const manifesto = [{ nome: "Empresas1.zip", bytes: 10, sha256: "a" }, { nome: "Empresas2.zip", bytes: 20, sha256: "b" }];
  const base = { mes: "2026-09", manifesto, locais: manifesto, concluidosNoBanco: manifesto.map((m) => ({ nome: m.nome, sha256: m.sha256 })), mesPublicado: "2026-09" };

  it("tudo conferido: todos removiveis", () => {
    expect(conferirZipsParaRemocao(base)).toEqual({ removiveis: [{ nome: "Empresas1.zip", bytes: 10 }, { nome: "Empresas2.zip", bytes: 20 }], problemas: [] });
  });

  it("qualquer divergencia bloqueia a remocao inteira", () => {
    expect(conferirZipsParaRemocao({ ...base, locais: [{ nome: "Empresas1.zip", bytes: 10, sha256: "x" }] }).removiveis).toEqual([]);
    expect(conferirZipsParaRemocao({ ...base, concluidosNoBanco: [] }).problemas[0]).toMatch(/CONCLUIDO/);
    expect(conferirZipsParaRemocao({ ...base, mesPublicado: null }).problemas[0]).toMatch(/não está publicado/);
    expect(conferirZipsParaRemocao({ ...base, locais: [...manifesto, { nome: "Socios0.zip", bytes: 5, sha256: "z" }] }).problemas[0]).toMatch(/ausente do manifesto/);
  });
});

describe("descarte do banco do mes anterior", () => {
  const ok = { banco: "rfb_cnpj_202609", confirmo: "rfb_cnpj_202609", existe: true, emUsoPiloto: "rfb_cnpj_202610", emUsoManifesto: "rfb_cnpj_202610" };
  it("so com --confirmo, nunca o banco em uso", () => {
    expect(avaliarDescarteBanco(ok)).toEqual([]);
    expect(avaliarDescarteBanco({ ...ok, confirmo: undefined })).toHaveLength(1);
    expect(avaliarDescarteBanco({ ...ok, emUsoPiloto: "rfb_cnpj_202609" })[0]).toMatch(/piloto.env/);
    expect(avaliarDescarteBanco({ ...ok, emUsoManifesto: "rfb_cnpj_202609" })[0]).toMatch(/manifesto/);
    expect(avaliarDescarteBanco({ ...ok, banco: "mvp_certidoes_piloto_real_202609", confirmo: "mvp_certidoes_piloto_real_202609" })[0]).toMatch(/padrão/);
  });
});

describe("rotacao mensal com o piloto ligado", () => {
  it("importa e verifica sem parar; para so depois de conferir concorrencia; descarte so oferecido no fim", () => {
    const p = planejarRotacao({ mes: "2026-10", bancoAtual: "rfb_cnpj_202609", descartarZips: true });
    const ids = p.map((x) => x.id);
    expect(ids).toEqual(["importar", "verificar", "concorrencia", "configurar", "instalar", "parar", "iniciar", "status", "descartar-anterior"]);
    expect(ids.indexOf("parar")).toBeGreaterThan(ids.indexOf("verificar"));
    expect(ids.indexOf("parar")).toBeGreaterThan(ids.indexOf("concorrencia"));
    expect(p.find((x) => x.id === "importar")!.comando).toContain("--baixar --descartar-zip-apos-importar");
    expect(p.find((x) => x.id === "descartar-anterior")).toMatchObject({ automatico: false });
    expect(p.find((x) => x.id === "descartar-anterior")!.comando).toContain("--confirmo rfb_cnpj_202609");
    expect(p.filter((x) => x.id !== "iniciar").every((x) => !x.exigePilotoParado)).toBe(true);
  });

  it("detecta operacao de outra sessao e ignora o proprio processo", () => {
    const linhas = ["node x.mjs", 'cmd /c "C:\\Temp\\rebaixado-ab12.cmd"', "npx tsx scripts/piloto-real/consolidar.ts --status", "node rotacionar-mes-rfb.ts"];
    expect(operacoesConcorrentes(linhas, 4, [1, 2, 3, 4])).toEqual(["rebaixado-ab12.cmd", "consolidar.ts"]);
    expect(operacoesConcorrentes(["node scripts/piloto-real/emissao.ts --status"], 7, [7])).toEqual([]);
  });
});
