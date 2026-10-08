import { describe, expect, it } from "vitest";
import { textoComParametrosRfb } from "./rfbDb";

describe("parametros da base RFB local", () => {
  it("renomeia @p0..@pN para nao colidir com os nomes internos do driver (@p1, @p2...)", () => {
    expect(textoComParametrosRfb("SELECT 1 WHERE a LIKE @p0 AND b <> @p1 AND c = @p10")).toBe("SELECT 1 WHERE a LIKE @rfbarg0 AND b <> @rfbarg1 AND c = @rfbarg10");
    expect(textoComParametrosRfb("SELECT @pais, @p0x")).toBe("SELECT @pais, @p0x");
  });
});
