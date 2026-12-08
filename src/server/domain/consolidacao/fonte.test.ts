import { describe,it,expect,vi } from "vitest";
import { lerCadastrosSnapshot, SQL_CADASTROS_CONSOLIDACAO } from "./fonte";
import type { ConexaoSnapshot } from "../pilotoReal/leitorSnapshotReal";
describe("fonte da consolidacao",()=>{
  it("nao aceita perda silenciosa por join de alias sem canonica",async()=>{
    const selecionar=vi.fn().mockResolvedValueOnce([]).mockResolvedValueOnce([{total:1}]);
    await expect(lerCadastrosSnapshot({selecionar} as unknown as ConexaoSnapshot,"snapshot-fixture")).rejects.toThrow("NAO_RECONCILIADA");
  });
  it("mantem chave da linha e preview original; nao le identificador completo",async()=>{
    const selecionar=vi.fn().mockResolvedValueOnce([{id:7,runOrigem:"run",chaveBloco:"bloco",codPessoa:1,
      nomeHash:"",nomePreview:"  EMPRESA...  ",origemMatch:"cnpj",temCnpj:true,cnpjValido:true,possivelPfMigrada:false,qualidade:"alta"}]).mockResolvedValueOnce([{total:1}]);
    const linhas=await lerCadastrosSnapshot({selecionar} as unknown as ConexaoSnapshot,"snapshot-fixture");
    expect(linhas[0].chave).toBe("snapshot-fixture:alias:7");
    expect(linhas[0].nomePreview).toBe("  EMPRESA...  ");
    expect(SQL_CADASTROS_CONSOLIDACAO).not.toMatch(/SELECT\s+\*|\b(?:INSERT|UPDATE|DELETE|MERGE)\b/i);
  });
});
