/**
 * REDACAO DE DOCUMENTOS — modulo SEM DEPENDENCIAS, de proposito.
 *
 * Por que isolado: `errors.ts` e importado por quase todo o servidor. Quando ele
 * passou a importar `logger.ts`, veio de carona `config/env` (dotenv + parse do
 * zod) em praticamente todo grafo de importacao. Efeito colateral observado: os
 * testes que definem `process.env.SQLITE_PATH` antes de importar o app passaram a
 * ter o `env` ja congelado com o caminho REAL — ou seja, um teste chegaria a
 * escrever no `data/app.sqlite` do projeto.
 *
 * Mantendo a redacao aqui, sem imports, `errors.ts` e `logger.ts` a usam sem
 * arrastar configuracao para o grafo de ninguem.
 *
 * Cobre os DOIS formatos de CNPJ (FT §2.5 / IN RFB 2.229-2024):
 *   - NUMERICO:     14 digitos, com ou sem mascara;
 *   - ALFANUMERICO: 12 posicoes A-Z/0-9 + 2 digitos verificadores numericos,
 *                   em QUALQUER caixa (o dado chega de formulario, log e URL).
 */

/** Redacao reutilizavel por logs, erros e previews vindos de campos legados. */
export function redactSensitiveDocuments(value: string): string {
  return (
    value
      // CNPJ numerico primeiro, para que seus 14 digitos nao sejam
      // parcialmente tratados como outro documento.
      .replace(/(?<!\d)\d{2}\.?\d{3}\.?\d{3}\/?\d{4}-?\d{2}(?!\d)/g, "[cnpj]")
      // CNPJ alfanumerico: exige ao menos UMA letra na base (o caso puramente
      // numerico ja foi tratado acima) para nao redigir numeros quaisquer.
      // CASE-INSENSITIVE: sem isso, `ab.cde.f12/3456-78` passava INTACTO.
      .replace(
        /(?<![A-Za-z0-9])(?=[A-Za-z0-9]{0,11}[A-Za-z])[A-Za-z0-9]{2}\.?[A-Za-z0-9]{3}\.?[A-Za-z0-9]{3}\/?[A-Za-z0-9]{4}-?\d{2}(?![A-Za-z0-9])/g,
        "[cnpj]"
      )
      .replace(/(?<!\d)\d{3}\.?\d{3}\.?\d{3}-?\d{2}(?!\d)/g, "[cpf]")
  );
}
