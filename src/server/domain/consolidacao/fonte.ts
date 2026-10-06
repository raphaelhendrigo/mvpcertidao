import type { ConexaoSnapshot } from "../pilotoReal/leitorSnapshotReal";
import type { RegistroOrigem } from "./motor";

// Leitura global antes de particionar lotes: lote não delimita identidade.
// O leitor recusa escrita e exige usuário SELECT-only no snapshot READ_ONLY.
export const SQL_CADASTROS_CONSOLIDACAO = `SELECT
 a.id AS id, a.run_id AS runOrigem, a.cnpj_hash AS chaveBloco,
 a.cod_pessoa AS codPessoa, a.nome_hash AS nomeHash, a.nome_preview AS nomePreview,
 a.origem_match AS origemMatch, a.tem_cnpj AS temCnpj,
 a.possivel_pf_migrada AS possivelPfMigrada, a.qualidade AS qualidade,
 c.cnpj_valido AS cnpjValido
 FROM curated.saneamento_pj_alias a
 JOIN curated.saneamento_pj_canonica c ON c.run_id=a.run_id AND c.cnpj_hash=a.cnpj_hash
 WHERE a.run_id=(SELECT TOP 1 id FROM dq.saneamento_runs WHERE status=N'concluido' ORDER BY finished_at DESC,id DESC)
 ORDER BY a.id`;

export async function lerCadastrosSnapshot(c: ConexaoSnapshot, snapshotId: string): Promise<RegistroOrigem[]> {
  const linhas = await c.selecionar<Record<string, unknown>>(SQL_CADASTROS_CONSOLIDACAO);
  const contagens = await c.selecionar<{ total: number }>(`SELECT COUNT(*) AS total
    FROM curated.saneamento_pj_alias WHERE run_id=(SELECT TOP 1 id FROM dq.saneamento_runs
    WHERE status=N'concluido' ORDER BY finished_at DESC,id DESC)`);
  if (linhas.length !== Number(contagens[0]?.total)) throw new Error("CONSOLIDACAO_ORIGEM_NAO_RECONCILIADA");
  return linhas.map(l => ({
    chave: `${snapshotId}:alias:${Number(l.id)}`,
    runOrigem: String(l.runOrigem), chaveBloco: String(l.chaveBloco),
    codPessoa: Number(l.codPessoa), nomeHash: String(l.nomeHash ?? ""),
    nomePreview: String(l.nomePreview ?? ""), origemMatch: String(l.origemMatch),
    temCnpj: Boolean(l.temCnpj), cnpjValido: Boolean(l.cnpjValido),
    possivelPfMigrada: Boolean(l.possivelPfMigrada), qualidade: String(l.qualidade)
  }));
}
