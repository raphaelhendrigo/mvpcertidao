import type {PersistenceProvider} from "../../db/appDb/persistenceProvider";
/** Capacidade estrutural: dry-run não recebe operações de escrita utilizáveis. */
export function somenteLeitura(p:PersistenceProvider):PersistenceProvider {
  const recusar=():never=>{throw new Error("CONSOLIDACAO_DRY_RUN_ESCRITA_RECUSADA");};
  const validar=(texto:string)=>{
    const limpo=texto.replace(/N?'(?:[^']|'')*'/g,"''").trim().replace(/;\s*$/,"");
    if(!/^SELECT\b/i.test(limpo)||/;|--|\/\*/.test(limpo)||/\b(?:INSERT|UPDATE|DELETE|MERGE|INTO|CREATE|DROP|ALTER|TRUNCATE|DBCC|USE|KILL|EXEC|EXECUTE|GRANT|DENY|REVOKE|BACKUP|RESTORE)\b/i.test(limpo))recusar();
  };
  return {kind:p.kind,
    get:async(texto,parametros)=>{validar(texto);return p.get(texto,parametros);},
    all:async(texto,parametros)=>{validar(texto);return p.all(texto,parametros);},
    run:async()=>recusar(),runIdempotent:async()=>recusar(),runMany:async()=>recusar(),transaction:async()=>recusar(),
    close:()=>p.close()
  };
}
