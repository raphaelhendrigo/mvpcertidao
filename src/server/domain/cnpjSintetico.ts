import { completarCnpj } from "./cnpj";

/**
 * CNPJs SINTÉTICOS para testes e ensaios — nunca dados reais.
 *
 * A base começa com o prefixo "ZQ" (alfanumérico): CNPJs reais numéricos não
 * têm letras, e os alfanuméricos emitidos a partir de 31/07/2026 seguem a
 * sequência da RFB, que não usa esse prefixo inicial. O DV é válido, então o
 * dado passa pela validação como um CNPJ de verdade.
 *
 * `numerico` produz um CNPJ só com dígitos (para exercitar o caminho
 * histórico); a base começa com "99" e o teste de PII do repositório confere
 * que nenhum deles coincide com valor real conhecido.
 */
export function cnpjSintetico(n: number, opcoes: { filial?: number; numerico?: boolean } = {}): string {
  if (!Number.isInteger(n) || n < 0 || n > 999_999) throw new Error("n fora da faixa sintetica.");
  const raiz = opcoes.numerico ? `99${String(n).padStart(6, "0")}` : `ZQ${String(n).padStart(6, "0")}`;
  const ordem = String(opcoes.filial ?? 1).padStart(4, "0");
  return completarCnpj(raiz + ordem);
}
