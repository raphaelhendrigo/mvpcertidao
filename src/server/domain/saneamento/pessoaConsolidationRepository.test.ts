import { describe, expect, it } from "vitest";
import { isConsolidacaoClearlyProcessed } from "./pessoaConsolidationRepository";

describe("status da consolidacao de pessoas", () => {
  it.each(["Processado", "Concluído", "Finalizado", "Processamento concluído"])(
    "aceita estado final inequivoco: %s",
    (status) => expect(isConsolidacaoClearlyProcessed(status)).toBe(true)
  );

  it.each([null, "", "Rascunho", "Solicitado", "Não processado", "Em processamento", "Desconhecido"])(
    "nao eleva estado pendente/desconhecido: %s",
    (status) => expect(isConsolidacaoClearlyProcessed(status)).toBe(false)
  );
});
