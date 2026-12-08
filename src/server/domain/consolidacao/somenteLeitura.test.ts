import {describe,it,expect,vi} from "vitest";
import {somenteLeitura} from "./somenteLeitura";
import type {PersistenceProvider} from "../../db/appDb/persistenceProvider";
describe("capacidade de dry-run",()=>{
  it("recusa escrita mesmo se um caminho futuro tentar usar o provider",async()=>{
    const executar=vi.fn();const p=somenteLeitura({kind:"sqlserver",run:executar,get:executar,all:executar,transaction:executar} as unknown as PersistenceProvider);
    await expect(p.run("UPDATE curated.exemplo SET campo=1")).rejects.toThrow("DRY_RUN");
    await expect(p.get("SELECT 1; DELETE FROM curated.exemplo")).rejects.toThrow("DRY_RUN");
    await expect(p.all("SELECT dado INTO curated.exemplo FROM curated.origem")).rejects.toThrow("DRY_RUN");
    await expect(p.transaction(async()=>1)).rejects.toThrow("DRY_RUN");expect(executar).not.toHaveBeenCalled();
  });
});
