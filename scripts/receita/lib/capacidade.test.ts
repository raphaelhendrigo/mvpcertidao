import { describe, expect, it } from "vitest";
import { avaliarPreflight, GB, mensagemRecusa, ordemDeCarga, type EntradaPreflight } from "./capacidade";

// Números de 07/10/2026: 6,76 GB de ZIPs do mês, maior ZIP 2,24 GB, 6,68 GB livres.
const base: EntradaPreflight = {
  modo: "PASTA_LOCAL", bytesZips: 6.76 * GB, bytesZipsAusentes: 0, bytesMaiorZip: 2.24 * GB, bytesDadosBancoDestino: 0, bytesLogBancoDestino: 0,
  livreDiscoDados: 6.68 * GB, livreDiscoPasta: 6.68 * GB, mesmoDisco: true, express: true
};

describe("preflight de capacidade da base RFB", () => {
  it("sem espaco: recusa e diz quanto falta (o mes seguinte nao cabe com os ZIPs de 2026-09 no disco)", () => {
    const r = avaliarPreflight(base);
    expect(r.ok).toBe(false);
    expect(r.faltaBytes).toBeGreaterThan(3 * GB);
    expect(r.motivos[0]).toMatch(/faltam \d+\.\d{2} GB/);
  });

  it("baixa, importa e descarta: o pico e o maior ZIP + banco; cabe depois de liberar os ZIPs antigos", () => {
    const descarta = { ...base, modo: "BAIXA_IMPORTA_DESCARTA" as const, bytesZipsAusentes: 6.76 * GB, livreDiscoDados: 6.68 * GB + 6.3 * GB };
    expect(avaliarPreflight(descarta).ok).toBe(true);
    const mantendo = { ...descarta, modo: "BAIXA_E_IMPORTA" as const };
    expect(avaliarPreflight(mantendo).ok).toBe(false);
    expect(avaliarPreflight(descarta).necessarioDiscoDados).toBeLessThan(avaliarPreflight(mantendo).necessarioDiscoDados);
  });

  it("limite de 10 GB do Express: recusa quando o banco estimado passa de 95%", () => {
    const grande = avaliarPreflight({ ...base, bytesZips: 9 * GB, livreDiscoDados: 100 * GB });
    expect(grande.excedeExpress).toBe(true);
    expect(grande.ok).toBe(false);
    expect(avaliarPreflight({ ...base, bytesZips: 9 * GB, livreDiscoDados: 100 * GB, express: false }).ok).toBe(true);
  });

  it("retomada conta so o que falta crescer; so download olha so a pasta", () => {
    const retomada = avaliarPreflight({ ...base, bytesDadosBancoDestino: 7 * GB, bytesLogBancoDestino: 1.0 * GB, livreDiscoDados: 1 * GB });
    expect(retomada.ok).toBe(true);
    const download = avaliarPreflight({ ...base, modo: "SO_DOWNLOAD", bytesZipsAusentes: 6.76 * GB, livreDiscoDados: 9 * GB });
    expect(download.ok).toBe(true);
    expect(download.excedeExpress).toBe(false);
  });

  it("mensagem lista o que pode ser liberado, maior primeiro", () => {
    const m = mensagemRecusa(avaliarPreflight(base), [
      { descricao: "releases antigas", bytes: 1.4 * GB, comando: "x" },
      { descricao: "ZIPs de 2026-09 (conferidos)", bytes: 6.3 * GB, comando: "y" }
    ]);
    expect(m.indexOf("ZIPs de 2026-09")).toBeLessThan(m.indexOf("releases antigas"));
    expect(m).toMatch(/7\.70 GB no total/);
  });

  it("ordem de carga: dimensoes primeiro, depois a ordem de chave do mes anterior", () => {
    const anterior = ["Naturezas.zip", "Empresas1.zip", "Empresas2.zip", "Empresas0.zip", "Estabelecimentos9.zip", "Estabelecimentos1.zip"];
    expect(ordemDeCarga(["Empresas0.zip", "Estabelecimentos1.zip", "Motivos.zip", "Empresas1.zip", "Estabelecimentos9.zip", "Novo.zip", "Empresas2.zip"], anterior))
      .toEqual(["Motivos.zip", "Empresas1.zip", "Empresas2.zip", "Empresas0.zip", "Estabelecimentos9.zip", "Estabelecimentos1.zip", "Novo.zip"]);
  });
});
