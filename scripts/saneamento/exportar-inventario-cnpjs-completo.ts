/**
 * COMANDO de exportacao COMPLETA do inventario restrito de CNPJs para diretorio
 * EXTERNO ao repositorio, com nome padronizado, MANIFESTO e relatorio seguro.
 *
 * `npm run saneamento:export:cnpjs:completo`
 * `npm run saneamento:export:cnpjs:completo -- --output-dir "D:\\algum\\lugar"`
 * `npm run saneamento:export:cnpjs:completo -- --rotulo V3`
 *
 * NAO e um segundo exportador: reaproveita integralmente
 * `exportCnpjEmpresaInventory` (mesmas consultas somente leitura, mesmas guardas
 * de LGPD, mesma validacao do XLSX) e acrescenta apenas o que falta para o
 * artefato ser compartilhavel com o DBA e a Coordenadoria Processual:
 *
 *   1. destino FORA do repositorio (nunca versionado);
 *   2. nome derivado do commit e do horario;
 *   3. MANIFESTO com SHA-256, abas, linhas por aba e fontes;
 *   4. classificacao MATERIAL INTERNO RESTRITO em toda a saida.
 *
 * O diretorio de destino NAO codifica o nome do usuario: e derivado, em ordem,
 * de `--output-dir`, de `INVENTORY_EXTERNAL_OUTPUT_DIR` e do diretorio PAI do
 * repositorio.
 *
 * SEGURANCA: o console recebe somente caminho, hash, totais e duracao. Nunca
 * CNPJ, nome empresarial, processo, protocolo ou qualquer identificador.
 */

import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { closeSqlPool } from "../../src/server/db/sqlServer";
import { env } from "../../src/server/config/env";
import {
  INVENTORY_SHEET_NAMES,
  InventoryRuleError,
  exportCnpjEmpresaInventory
} from "../../src/server/domain/saneamento/cnpjEmpresaInventoryService";
import { RELACIONAMENTOS_UTILIZADOS } from "../../src/server/domain/saneamento/cnpjInventoryRepository";

const CLASSIFICACAO = "MATERIAL INTERNO RESTRITO";
const VERSAO_EXPORTADOR = "inventario-cnpjs-4.0.0";

function argumento(nome: string): string | null {
  const i = process.argv.indexOf(`--${nome}`);
  return i >= 0 && process.argv[i + 1] ? process.argv[i + 1] : null;
}

/** Resolve o destino sem fixar o nome do usuario no codigo. */
function resolverDestino(raiz: string): string {
  const explicito = argumento("output-dir");
  if (explicito) return path.resolve(explicito);
  const doAmbiente = process.env.INVENTORY_EXTERNAL_OUTPUT_DIR?.trim();
  if (doAmbiente) return path.resolve(doAmbiente);
  // Padrao: diretorio PAI do repositorio — fora da arvore versionada.
  return path.dirname(raiz);
}

function carimbo(agora: Date): string {
  const p = (n: number) => String(n).padStart(2, "0");
  return (
    `${agora.getFullYear()}${p(agora.getMonth() + 1)}${p(agora.getDate())}_` +
    `${p(agora.getHours())}${p(agora.getMinutes())}${p(agora.getSeconds())}`
  );
}

async function main(): Promise<void> {
  const inicio = Date.now();
  const raiz = execFileSync("git", ["rev-parse", "--show-toplevel"], { encoding: "utf8" }).trim();
  const commit = execFileSync("git", ["rev-parse", "--short", "HEAD"], { encoding: "utf8", cwd: raiz }).trim();
  const branch = execFileSync("git", ["rev-parse", "--abbrev-ref", "HEAD"], { encoding: "utf8", cwd: raiz }).trim();

  const destino = resolverDestino(raiz);
  fs.mkdirSync(destino, { recursive: true });
  if (path.resolve(destino).startsWith(`${path.resolve(raiz)}${path.sep}`)) {
    throw new Error("O destino esta DENTRO do repositorio. Escolha um diretorio externo.");
  }

  const agora = new Date();
  // Rotulo opcional de versao (`--rotulo V3`). Somente letras, digitos, `_` e `-`:
  // o valor entra em nome de arquivo e nao pode carregar separador de caminho.
  const rotuloBruto = argumento("rotulo");
  if (rotuloBruto && !/^[A-Za-z0-9_-]{1,16}$/.test(rotuloBruto)) {
    throw new Error("Rotulo invalido: use somente letras, digitos, '_' ou '-' (ate 16 caracteres).");
  }
  const sufixo = rotuloBruto ? `_${rotuloBruto}` : "";
  const base = `Inventario_CNPJs_Distintos_eTCM_${commit}_${carimbo(agora)}${sufixo}`;

  // Gera no diretorio de destino, reaproveitando o exportador existente.
  const resultado = await exportCnpjEmpresaInventory({
    outputDir: destino,
    reportsDir: destino,
    now: agora,
    batchSize: Number(process.env.INVENTORY_BATCH_SIZE ?? 1000)
  });

  // Renomeia para o padrao obrigatorio. NUNCA sobrescreve: uma versao anterior do
  // inventario ja pode ter circulado, e substitui-la silenciosamente destruiria a
  // referencia citada em outro documento.
  const xlsxFinal = path.join(destino, `${base}.xlsx`);
  const relatorioFinal = path.join(destino, `${base}.RELATORIO.md`);
  const manifesto = path.join(destino, `${base}.MANIFESTO.txt`);
  for (const alvo of [xlsxFinal, relatorioFinal, manifesto]) {
    if (fs.existsSync(alvo)) {
      throw new Error(`Destino ja existe e NAO sera sobrescrito: ${path.basename(alvo)}.`);
    }
  }
  fs.renameSync(resultado.workbookPath, xlsxFinal);
  fs.renameSync(resultado.reportPath, relatorioFinal);

  // O relatorio foi escrito com o nome PRE-renomeacao. Corrige a referencia para
  // que o documento aponte para o arquivo que existe de fato — um relatorio que
  // cita um caminho inexistente e pior que nenhum relatorio.
  const relatorioTexto = fs
    .readFileSync(relatorioFinal, "utf8")
    .replaceAll(resultado.workbookPath, xlsxFinal)
    .replace("# Exportacao restrita", `# Exportacao restrita — ${CLASSIFICACAO}`);
  fs.writeFileSync(relatorioFinal, relatorioTexto, "utf8");

  const bytes = fs.readFileSync(xlsxFinal);
  const sha256 = createHash("sha256").update(bytes).digest("hex").toUpperCase();
  const duracaoSegundos = Math.round((Date.now() - inicio) / 100) / 10;

  // MANIFESTO — sem CNPJ, sem nome, sem parametro de conexao.
  const linhasAbas = INVENTORY_SHEET_NAMES.map(
    (nome) => `  ${nome.padEnd(28)} ${String(resultado.sheetRowCounts[nome] ?? 0).padStart(9)} linha(s)`
  ).join("\n");
  const fontes = RELACIONAMENTOS_UTILIZADOS.map(
    (r) => `  ${r.origem} -> ${r.destino}  [${r.chave}]  confianca=${r.confianca}`
  ).join("\n");
  const checagens = [
    ...resultado.validacaoProcessual.verificacoes,
    ...resultado.validacaoJulgamentos.verificacoes,
    ...resultado.validacaoConsolidacao.verificacoes
  ]
    .map(
      (v) =>
        `  ${v.id} ${v.aprovada ? "APROVADA " : "REPROVADA"} [${v.severidade}] ${v.descricao}\n` +
        `        ${v.detalhe}`
    )
    .join("\n");

  fs.writeFileSync(
    manifesto,
    `INVENTARIO DE CNPJs DISTINTOS — eTCM/TCM-SP
==================================================================
CLASSIFICACAO   : ${CLASSIFICACAO}

Arquivo         : ${path.basename(xlsxFinal)}
Caminho         : ${xlsxFinal}
Data/hora       : ${agora.toISOString()}
Commit          : ${commit}
Branch          : ${branch}
Tamanho         : ${bytes.length} bytes (${(bytes.length / 1024 / 1024).toFixed(2)} MB)
SHA-256         : ${sha256}
Duracao         : ${duracaoSegundos}s
Versao          : ${VERSAO_EXPORTADOR}

Banco consultado: ${env.SQLSERVER_DATABASE} (replica institucional)
Modo            : SOMENTE LEITURA (executeReadOnlyQuery; SQLSERVER_READONLY=${env.SQLSERVER_READONLY})
Escrita em etcm : NENHUMA

ABAS (${INVENTORY_SHEET_NAMES.length}):
${linhasAbas}

TOTAIS CADASTRAIS:
  registros_lidos                 ${resultado.totals.totalRegistrosLidos}
  cnpjs_distintos                 ${resultado.totals.totalCnpjsDistintos}
  cnpjs_validos                   ${resultado.totals.totalCnpjsValidos}
  cnpjs_invalidos                 ${resultado.totals.totalCnpjsInvalidos}
  cadastros_pessoa                ${resultado.totals.totalCadastrosPessoa}
  cadastros_com_cnpj_valido       ${resultado.totals.totalCadastrosComCnpjValido}
  cadastros_sem_cnpj_valido       ${resultado.totals.totalCadastrosSemCnpjValido}
  cnpjs_multiplos_cadastros       ${resultado.totals.totalCnpjsComMultiplosCadastros}
  nomes_multiplos_cnpjs           ${resultado.totals.totalNomesComMultiplosCnpjs}

TOTAIS PROCESSUAIS:
  linhas_no_grao                  ${resultado.totals.totalLinhasProcessuais}
  vinculos_pessoa_processo        ${resultado.totals.totalVinculosPessoaProcesso}
  processos_distintos             ${resultado.totals.totalProcessosDistintos}
  cnpjs_com_processo_localizado   ${resultado.totals.totalCnpjsComProcessoLocalizado}
  cnpjs_sem_processo_localizado   ${resultado.totals.totalCnpjsSemProcessoLocalizado}
  vinculos_nao_avaliaveis         ${resultado.totals.totalVinculosProcessuaisNaoAvaliaveis}
  linhas_duplicadas_no_grao       ${resultado.totals.totalLinhasProcessuaisDuplicadasNoGrao}

  GRAO: cnpj_normalizado x cod_pessoa x cod_processo x tipo_interessado
        x qualificacao_interessado x origem_vinculo

TOTAIS DE JULGAMENTOS:
  censo_bruto                     ${resultado.totals.censoBrutoJulgamentos}
  linhas_elegiveis                ${resultado.totals.totalLinhasJulgamentosElegiveis}
  linhas_duplicadas_no_grao       ${resultado.totals.totalLinhasJulgamentosDuplicadasNoGrao}
  linhas_exportadas               ${resultado.totals.totalLinhasJulgamentos}
  julgamentos_distintos           ${resultado.totals.totalJulgamentosDistintos}
  itens_sessao_distintos          ${resultado.totals.totalItensSessaoDistintos}
  processos_com_julgamento        ${resultado.totals.totalProcessosComJulgamento}
  processos_sem_julgamento        ${resultado.totals.totalProcessosSemJulgamentoLocalizado}
  cnpjs_com_julgamento            ${resultado.totals.totalCnpjsComJulgamento}
  cnpjs_sem_julgamento            ${resultado.totals.totalCnpjsSemJulgamentoLocalizado}
  registros_com_transito          ${resultado.totals.totalJulgamentosComTransito}
  registros_ambiguos              ${resultado.totals.totalJulgamentosAmbiguos}
  atribuicoes_conflitantes        ${resultado.totals.totalRelacionamentosAmbiguos}
  outliers_temporais              ${resultado.totals.totalOutliersTemporais}
  intervalo_temporal_observado    ${resultado.intervaloAnos}

  GRAO: cnpj_normalizado x cod_pessoa x cod_processo x cod_sessao_item
        x cod_registro_julgamento

CONSOLIDACAO (EVIDENCIA, NAO IDENTIDADE):
  grupos                          ${resultado.totals.totalGruposConsolidacao}
  itens                           ${resultado.totals.totalItensConsolidacao}
  pessoas_principais              ${resultado.totals.totalPessoasPrincipais}
  pessoas_relacionadas            ${resultado.totals.totalPessoasRelacionadas}
  grupos_sem_principal            ${resultado.totals.totalGruposSemPrincipal}
  grupos_multiplas_principais     ${resultado.totals.totalGruposComMultiplasPrincipais}
  grupos_sem_item                 ${resultado.totals.totalGruposSemItem}
  pessoas_em_multiplos_grupos     ${resultado.totals.totalPessoasEmMultiplosGrupos}
  relacoes_autorreferentes        ${resultado.totals.totalRelacoesAutorreferentes}
  linhas_exportadas               ${resultado.totals.totalLinhasConsolidacao}
  cnpjs_com_grupo                 ${resultado.totals.totalCnpjsComGrupo}

CANDIDATOS EXPERIMENTAIS (NAO SOMAR AOS DIRETOS):
  linhas_exportadas               ${resultado.totals.totalLinhasCandidatos}
  processos_candidatos            ${resultado.totals.totalProcessosCandidatosDistintos}
  pares_cnpj_processo             ${resultado.totals.totalParesCandidatos}
  candidatos_novos                ${resultado.totals.totalCandidatosNovos}
  sobreposicoes_diretas           ${resultado.totals.totalSobreposicoesDiretas}
  cnpjs_com_candidato             ${resultado.totals.totalCnpjsComCandidato}
  cnpjs_com_candidato_novo        ${resultado.totals.totalCnpjsComCandidatoNovo}
  cnpjs_sem_direto_com_candidato  ${resultado.totals.totalCnpjsSemDiretoComCandidato}

  COBERTURA DIRETA (unica valida) : ${resultado.totals.totalProcessosDistintos} processos distintos

CENARIO EXPLORATORIO (relacoes NAO homologadas) - unidades SEPARADAS:
  Cada universo e medido em separado. Somar entre universos produz numero SEM
  referente: a V5 escreveu processos + pares e o resultado nao existe no dominio.
${resultado.unidades
  .map(
    (u) =>
      `  ${u.nome.padEnd(38)} ${String(u.valor).padStart(8)} ${u.unidade}\n` +
      `  ${" ".repeat(38)} universo: ${u.universo}`
  )
  .join("\n")}
  HIPOTESE nao homologada; nao sustenta certidao.

MEDIDAS NOMEADAS:
${resultado.medidas.map((m) => `  ${m.nome.padEnd(38)} ${String(m.valor).padStart(8)} ${m.unidade}`).join("\n")}

DESEMPENHO:
  duracao_total                   ${resultado.duracaoTotalSegundos}s
  duracao_pipeline_dados          ${resultado.duracaoPipelineDadosSegundos}s
  memoria_heap                    ${resultado.memoriaMb} MB

CHECAGENS CRUZADAS PROCESSUAIS:
${checagens}

RELACIONAMENTOS UTILIZADOS:
${fontes}

ESCOPO DESTA VERSAO:
  ENTREGUE : correcao da soma entre universos que a V5 imprimiu (processos + pares)
             e renomeacao de cobertura_ampliada_experimental para
             cenario_exploratorio_relacoes_nao_homologadas; reconciliacao exata dos
             candidatos por IGUALDADE; abas Grupos_Consolidacao, Evidencias_Criticas,
             Fontes_Por_CNPJ, Pendencias_Qualidade, Matriz_Homologacao_Negocial,
             Amostra_Validacao_Candidata e Graficos_Diagnosticos; Resumo e
             Dicionario_Dados atualizados; auditoria independente v6 (AUD-01..45).
  PENDENTE : fusao definitiva de cadastros; alteracao de cadastro institucional;
             incorporacao automatica de candidatos aos totais diretos; fecho
             transitivo de grupos; graficos NATIVOS do Excel (ExcelJS 4.x nao tem
             API para cria-los: esta versao entrega barras 2D em ASCII mais os
             dados tabulados). Nenhuma aba vazia foi criada para aparentar conclusao.

AUDITORIA INDEPENDENTE (obrigatoria):
  npm run inventario:auditar:v6 -- --arquivo "${xlsxFinal}"
  Le o XLSX e consulta o censo SEM importar nenhum modulo do exportador.

AVISOS:
  - Este arquivo contem CNPJ completo e nomes empresariais. NAO contem CPF.
  - NAO e certidao e NAO produz decisao administrativa.
  - Dados provenientes de REPLICA: pode haver defasagem temporal.
  - Ausencia de registro NAO prova inexistencia.
  - cod_pessoa e um CADASTRO, nunca uma empresa distinta.
  - Codigos de tipo, qualificacao e situacao aparecem crus: semantica pendente de homologacao.
  - NAO enviar a terceiros; NAO versionar; NAO incluir em pacote externo.
`,
    "utf8"
  );

  // Console: caminho, hash, totais e duracao. Nada de identificador.
  console.info(`[inventario:completo] xlsx      : ${xlsxFinal}`);
  console.info(`[inventario:completo] manifesto : ${manifesto}`);
  console.info(`[inventario:completo] relatorio : ${relatorioFinal}`);
  console.info(`[inventario:completo] sha256    : ${sha256}`);
  console.info(`[inventario:completo] tamanho   : ${(bytes.length / 1024 / 1024).toFixed(2)} MB`);
  console.info(`[inventario:completo] duracao   : ${duracaoSegundos}s`);
  console.info(`[inventario:completo] cnpjs_distintos=${resultado.totals.totalCnpjsDistintos}`);
  console.info(`[inventario:completo] cnpjs_invalidos=${resultado.totals.totalCnpjsInvalidos}`);
  console.info(`[inventario:completo] cadastros_sem_cnpj_valido=${resultado.totals.totalCadastrosSemCnpjValido}`);
  console.info(`[inventario:completo] linhas_processuais=${resultado.totals.totalLinhasProcessuais}`);
  console.info(`[inventario:completo] processos_distintos=${resultado.totals.totalProcessosDistintos}`);
  console.info(
    `[inventario:completo] cnpjs_com_processo=${resultado.totals.totalCnpjsComProcessoLocalizado} ` +
      `cnpjs_sem_processo=${resultado.totals.totalCnpjsSemProcessoLocalizado}`
  );
  console.info(`[inventario:completo] linhas_julgamentos=${resultado.totals.totalLinhasJulgamentos}`);
  console.info(`[inventario:completo] julgamentos_distintos=${resultado.totals.totalJulgamentosDistintos}`);
  console.info(`[inventario:completo] cnpjs_com_julgamento=${resultado.totals.totalCnpjsComJulgamento}`);
  console.info(`[inventario:completo] registros_com_transito=${resultado.totals.totalJulgamentosComTransito}`);
  console.info(`[inventario:completo] outliers_temporais=${resultado.totals.totalOutliersTemporais}`);
  console.info(`[inventario:completo] grupos_consolidacao=${resultado.totals.totalGruposConsolidacao}`);
  console.info(`[inventario:completo] linhas_consolidacao=${resultado.totals.totalLinhasConsolidacao}`);
  console.info(`[inventario:completo] linhas_candidatos=${resultado.totals.totalLinhasCandidatos}`);
  console.info(`[inventario:completo] candidatos_novos=${resultado.totals.totalCandidatosNovos}`);
  console.info(`[inventario:completo] sobreposicoes=${resultado.totals.totalSobreposicoesDiretas}`);
  console.info(`[inventario:completo] duracao_pipeline=${resultado.duracaoPipelineDadosSegundos}s`);
  console.info(`[inventario:completo] memoria_heap=${resultado.memoriaMb} MB`);
  const bloq = resultado.validacaoProcessual.bloqueios + resultado.validacaoJulgamentos.bloqueios + resultado.validacaoConsolidacao.bloqueios;
  const aten = resultado.validacaoProcessual.atencoes + resultado.validacaoJulgamentos.atencoes + resultado.validacaoConsolidacao.atencoes;
  console.info(`[inventario:completo] checagens: bloqueios=${bloq} atencoes=${aten}`);
  console.info(`[inventario:completo] abas=${INVENTORY_SHEET_NAMES.length}`);
  console.info(`[inventario:completo] classificacao=${CLASSIFICACAO}`);
}

main()
  .catch((erro: unknown) => {
    // Regra NOSSA: a mensagem e escrita por nos, so tem contagem e nome de
    // coluna, e e exatamente o que o autor precisa ler para saber o impedimento.
    // Qualquer outro erro fica silenciado: driver de banco anexa host, instancia,
    // banco e login as suas mensagens.
    if (erro instanceof InventoryRuleError) {
      console.error(`[inventario:completo] IMPEDIMENTO: ${erro.message}`);
      console.error("[inventario:completo] Nenhum artefato foi gerado; a versao anterior permanece intacta.");
    } else {
      console.error("[inventario:completo] Falha ao gerar o inventario (detalhe omitido de proposito).");
    }
    process.exitCode = 1;
  })
  .finally(() => closeSqlPool());
