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
  console.info(`[saneamento:export:cnpjs] empresas_distintas=${totals.totalEmpresasDistintas}`);
  console.info(`[saneamento:export:cnpjs] empresas_com_cnpj=${totals.totalEmpresasComCnpj}`);
  console.info(`[saneamento:export:cnpjs] empresas_sem_cnpj=${totals.totalEmpresasSemCnpj}`);
  console.info(`[saneamento:export:cnpjs] cnpjs_distintos=${totals.totalCnpjsDistintos}`);
  console.info(`[saneamento:export:cnpjs] cnpjs_invalidos=${totals.totalCnpjsInvalidos}`);
  console.info(
    `[saneamento:export:cnpjs] cnpjs_multiplas_empresas=${totals.totalCnpjsVinculadosMultiplasEmpresas}`
  );
}

main()
  .catch(() => {
    // Nao imprime o erro bruto: drivers podem anexar parametros/configuracao.
    console.error("[saneamento:export:cnpjs] Falha ao gerar o inventario restrito.");
    process.exitCode = 1;
  })
  .finally(() => closeSqlPool());

