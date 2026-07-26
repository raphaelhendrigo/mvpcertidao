/**
 * Gera o inventario Excel RESTRITO de CNPJs e empresas da replica SQL Server.
 * O console recebe somente caminhos e totais agregados; nunca recebe linhas,
 * nomes empresariais, CNPJ completo ou qualquer documento de pessoa fisica.
 */

import { closeSqlPool } from "../../src/server/db/sqlServer";
import { exportCnpjEmpresaInventory } from "../../src/server/domain/saneamento/cnpjEmpresaInventoryService";

async function main(): Promise<void> {
  const result = await exportCnpjEmpresaInventory();
  const totals = result.totals;

  console.info(`[saneamento:export:cnpjs] planilha: ${result.workbookPath}`);
  console.info(`[saneamento:export:cnpjs] relatorio: ${result.reportPath}`);
  console.info(`[saneamento:export:cnpjs] registros_lidos=${totals.totalRegistrosLidos}`);
  console.info(`[saneamento:export:cnpjs] cadastros_pessoa=${totals.totalCadastrosPessoa}`);
  console.info(`[saneamento:export:cnpjs] cadastros_com_cnpj_valido=${totals.totalCadastrosComCnpjValido}`);
  console.info(`[saneamento:export:cnpjs] cadastros_sem_cnpj_valido=${totals.totalCadastrosSemCnpjValido}`);
  console.info(`[saneamento:export:cnpjs] cnpjs_distintos=${totals.totalCnpjsDistintos}`);
  console.info(`[saneamento:export:cnpjs] cnpjs_invalidos=${totals.totalCnpjsInvalidos}`);
  console.info(`[saneamento:export:cnpjs] cnpjs_multiplos_cadastros=${totals.totalCnpjsComMultiplosCadastros}`);
  console.info(`[saneamento:export:cnpjs] linhas_processuais=${totals.totalLinhasProcessuais}`);
  console.info(`[saneamento:export:cnpjs] processos_distintos=${totals.totalProcessosDistintos}`);
  console.info(
    `[saneamento:export:cnpjs] checagens_processuais_bloqueios=${result.validacaoProcessual.bloqueios}`
  );
}

main()
  .catch(() => {
    // Nao imprime o erro bruto: drivers podem anexar parametros/configuracao.
    console.error("[saneamento:export:cnpjs] Falha ao gerar o inventario restrito.");
    process.exitCode = 1;
  })
  .finally(() => closeSqlPool());

