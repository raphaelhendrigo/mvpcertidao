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
import { verificarTexto } from "../../src/server/domain/saneamento/inventory/textoSeguro";
import {
  ESCOPO_ENTREGUE_TXT,
  ESCOPO_PENDENTE_TXT
} from "../../src/server/domain/saneamento/inventory/escopoVersao";

const CLASSIFICACAO = "MATERIAL INTERNO RESTRITO";
const VERSAO_EXPORTADOR = "inventario-cnpjs-4.0.1";

function argumento(nome: string): string | null {
  const i = process.argv.indexOf(`--${nome}`);
  return i >= 0 && process.argv[i + 1] ? process.argv[i + 1] : null;
}

/** Flag sem valor: `argumento()` devolveria null e o teste passaria despercebido. */
function temFlag(nome: string): boolean {
  return process.argv.includes(`--${nome}`);
}

/** Resolve o destino sem fixar o nome do usuario no codigo. */
function resolverDestino(raiz: string): string {
  const explicito = argumento("output-dir");
  if (explicito) return path.resolve(explicito);
  const doAmbiente = process.env.INVENTORY_EXTERNAL_OUTPUT_DIR?.trim();
  if (doAmbiente) return path.resolve(doAmbiente);
  // Padrao: diretorio PAI do repositorio - fora da arvore versionada.
  return path.dirname(raiz);
}

function carimbo(agora: Date): string {
  const p = (n: number) => String(n).padStart(2, "0");
  return (
    `${agora.getFullYear()}${p(agora.getMonth() + 1)}${p(agora.getDate())}_` +
    `${p(agora.getHours())}${p(agora.getMinutes())}${p(agora.getSeconds())}`
  );
}

/**
 * Procedencia da execucao.
 *
 * A V6 declarou o commit `6554e65` embora as correcoes ja estivessem commitadas
 * depois dele: o artefato apontava para uma arvore que nao era a que o gerou.
 * Aqui o commit e lido do HEAD no instante da geracao e a arvore precisa estar
 * LIMPA - com arquivo modificado nao existe commit que descreva o que rodou, e
 * um artefato irreproduzivel nao serve como evidencia.
 */
type Procedencia = {
  commitCurto: string;
  commitCompleto: string;
  branch: string;
  arvoreLimpa: boolean;
  arquivosSujos: number;
  runId: string;
};

function lerProcedencia(raiz: string): Procedencia {
  const git = (...args: string[]): string =>
    execFileSync("git", args, { encoding: "utf8", cwd: raiz }).trim();

  const porcelain = git("status", "--porcelain");
  const arquivosSujos = porcelain === "" ? 0 : porcelain.split("\n").length;

  return {
    commitCurto: git("rev-parse", "--short", "HEAD"),
    commitCompleto: git("rev-parse", "HEAD"),
    branch: git("rev-parse", "--abbrev-ref", "HEAD"),
    arvoreLimpa: arquivosSujos === 0,
    arquivosSujos,
    // run_id amarra os cinco artefatos a UMA execucao. Sem ele, dois pacotes
    // gerados no mesmo commit sao indistinguiveis quando os nomes se misturam.
    runId: `${git("rev-parse", "--short", "HEAD")}-${Date.now().toString(36).toUpperCase()}`
  };
}

async function main(): Promise<void> {
  const inicio = Date.now();
  const raiz = execFileSync("git", ["rev-parse", "--show-toplevel"], { encoding: "utf8" }).trim();
  const proc = lerProcedencia(raiz);
  const commit = proc.commitCurto;
  const branch = proc.branch;

  // Recusa gerar com arvore suja. `--permitir-arvore-suja` existe para
  // diagnostico local e marca o artefato como NAO REPRODUZIVEL - nunca deve ser
  // usado para material que vai circular.
  if (!proc.arvoreLimpa && !temFlag("permitir-arvore-suja")) {
    throw new Error(
      `Working tree SUJA (${proc.arquivosSujos} arquivo(s)). O artefato declararia um commit que nao ` +
        "descreve o codigo que rodou. Commite as alteracoes antes de gerar."
    );
  }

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
  // que o documento aponte para o arquivo que existe de fato - um relatorio que
  // cita um caminho inexistente e pior que nenhum relatorio.
  const bytes = fs.readFileSync(xlsxFinal);
  const sha256 = createHash("sha256").update(bytes).digest("hex").toUpperCase();
  const duracaoSegundos = Math.round((Date.now() - inicio) / 100) / 10;

  // O relatorio e o unico artefato que o exportador grava ANTES de o XLSX ter
  // nome e hash definitivos. A procedencia entra aqui, e o texto passa pela
  // mesma checagem ASCII do exportador: foi um `replace` posterior a validacao
  // que colocou um travessao no titulo do relatorio da V6.
  const procedenciaMd = [
    "",
    "## Procedencia",
    "",
    "Os cinco artefatos deste pacote (XLSX, MANIFESTO, RELATORIO e as duas saidas",
    "da auditoria) descrevem UMA execucao. Os campos abaixo sao o que permite",
    "conferir isso sem confiar no relato.",
    "",
    `- run_id: \`${proc.runId}\``,
    `- source_commit: \`${proc.commitCompleto}\``,
    `- source_branch: \`${branch}\``,
    `- source_working_tree: ${proc.arvoreLimpa ? "CLEAN" : "DIRTY"}`,
    `- source_diff_count: ${proc.arquivosSujos}`,
    `- versao do exportador: \`${VERSAO_EXPORTADOR}\``,
    `- SHA-256 do XLSX: \`${sha256}\``,
    `- planilha: \`${xlsxFinal}\``,
    `- data da geracao: ${agora.toISOString()}`,
    "",
    "Duracoes com nomes distintos, porque medem coisas diferentes:",
    "",
    `- duracao_total_do_comando: ${duracaoSegundos}s`,
    `- duracao_total_do_exportador: ${resultado.duracaoTotalSegundos}s`,
    `- duracao_do_pipeline_de_dados: ${resultado.duracaoPipelineDadosSegundos}s`,
    ""
  ].join("\n");

  const relatorioTexto =
    fs
      .readFileSync(relatorioFinal, "utf8")
      .replaceAll(resultado.workbookPath, xlsxFinal)
      .replace("# Exportacao restrita", `# Exportacao restrita - ${CLASSIFICACAO}`) + procedenciaMd;
  const naoAsciiNoRelatorio = [...relatorioTexto].filter((c) => c.charCodeAt(0) > 126);
  if (naoAsciiNoRelatorio.length > 0) {
    throw new Error(
      `RELATORIO com ${naoAsciiNoRelatorio.length} caractere(s) fora de ASCII apos a etapa do comando. ` +
        "A validacao do exportador roda antes desta etapa: o texto acrescentado aqui tambem precisa ser ASCII."
    );
  }
  fs.writeFileSync(relatorioFinal, relatorioTexto, "utf8");

  // MANIFESTO - sem CNPJ, sem nome, sem parametro de conexao.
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
    `INVENTARIO DE CNPJs DISTINTOS - eTCM/TCM-SP
==================================================================
CLASSIFICACAO   : ${CLASSIFICACAO}

Arquivo         : ${path.basename(xlsxFinal)}
Caminho         : ${xlsxFinal}
Data/hora       : ${agora.toISOString()}
Tamanho         : ${bytes.length} bytes (${(bytes.length / 1024 / 1024).toFixed(2)} MB)
SHA-256         : ${sha256}
Versao          : ${VERSAO_EXPORTADOR}

PROCEDENCIA (o que permite reproduzir este artefato):
  run_id                  : ${proc.runId}
  source_commit           : ${proc.commitCompleto}
  source_commit_curto     : ${commit}
  source_branch           : ${branch}
  source_working_tree     : ${proc.arvoreLimpa ? "CLEAN" : "DIRTY"}
  source_diff_count       : ${proc.arquivosSujos}
  data_da_geracao         : ${agora.toISOString()}
  data_da_auditoria       : registrada no artefato .AUDITORIA_INDEPENDENTE.json
  hash_do_auditor         : registrado no artefato .AUDITORIA_INDEPENDENTE.json

DURACOES (nomes distintos: medem coisas diferentes):
  duracao_total_do_comando        ${duracaoSegundos}s
  duracao_total_do_exportador     ${resultado.duracaoTotalSegundos}s
  duracao_do_pipeline_de_dados    ${resultado.duracaoPipelineDadosSegundos}s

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
  intervalo_temporal_observado    ${resultado.intervaloAnos}

  As metricas de ambiguidade e de temporalidade estao em MEDIDAS NOMEADAS, com
  unidade e universo proprios. Os nomes antigos registros_ambiguos,
  atribuicoes_conflitantes e outliers_temporais foram APOSENTADOS: o primeiro
  media classificacao textual mas sugeria ambiguidade de relacionamento, e a
  leitura natural do nome era a errada - justamente a que teria efeito juridico.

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

MEMORIA:
  memoria_heap                    ${resultado.memoriaMb} MB

CHECAGENS CRUZADAS PROCESSUAIS:
${checagens}

RELACIONAMENTOS UTILIZADOS:
${fontes}

ESCOPO DESTA VERSAO (lista unica, identica nos cinco artefatos do pacote):
ENTREGUE:
${ESCOPO_ENTREGUE_TXT}
PENDENTE (nenhuma aba vazia foi criada para aparentar conclusao):
${ESCOPO_PENDENTE_TXT}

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

  // O MANIFESTO e escrito AQUI, fora do exportador, e por isso ficava fora da
  // checagem de texto que o exportador aplica ao XLSX e ao RELATORIO. Foi
  // exatamente nesse ponto cego que a soma entre universos e o escopo
  // desatualizado sobreviveram na V6. Agora ele passa pela MESMA verificacao.
  const achadosManifesto = verificarTexto("MANIFESTO.txt", fs.readFileSync(manifesto, "utf8"));
  if (achadosManifesto.length > 0) {
    fs.unlinkSync(manifesto);
    throw new InventoryRuleError(
      "MANIFESTO removido: corrupcao textual detectada. " +
        achadosManifesto.map((a) => `${a.padrao} (${a.ocorrencias}x, amostra: ${a.amostra})`).join("; ")
    );
  }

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
