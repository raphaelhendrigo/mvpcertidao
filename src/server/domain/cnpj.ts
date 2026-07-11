import crypto from "node:crypto";

export function normalizeCnpj(input: string): string {
  return input.replace(/\D/g, "");
}

export function isValidCnpj(input: string): boolean {
  const cnpj = normalizeCnpj(input);
  if (!/^\d{14}$/.test(cnpj)) return false;
  if (/^(\d)\1{13}$/.test(cnpj)) return false;

  const calcDigit = (base: string, weights: number[]): number => {
    const sum = base
      .split("")
      .reduce((acc, digit, index) => acc + Number(digit) * weights[index], 0);
    const mod = sum % 11;
    return mod < 2 ? 0 : 11 - mod;
  };

  const firstDigit = calcDigit(cnpj.slice(0, 12), [5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2]);
  const secondDigit = calcDigit(cnpj.slice(0, 12) + firstDigit, [6, 5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2]);
  return cnpj.endsWith(`${firstDigit}${secondDigit}`);
}

export function maskCnpj(input: string): string {
  const cnpj = normalizeCnpj(input).padStart(14, "*");
  const prefix = cnpj.slice(0, 2);
  const suffix = cnpj.slice(-2);
  return `${prefix}.***.***/****-${suffix}`;
}

export function hashCnpj(input: string, salt: string): string {
  const cnpj = normalizeCnpj(input);
  return crypto.createHash("sha256").update(`${salt}:${cnpj}`).digest("hex");
}

export function assertValidCnpj(input: string): string {
  const cnpj = normalizeCnpj(input);
  if (!isValidCnpj(cnpj)) {
    throw new Error("CNPJ invalido. Informe 14 digitos validos.");
  }
  return cnpj;
}
