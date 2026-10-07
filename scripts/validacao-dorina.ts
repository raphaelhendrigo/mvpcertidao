/**
 * Validacao obrigatoria do caso FUNDACAO DORINA NOWILL PARA CEGOS (36 x 37).
 *
 * Executa a busca ampliada em camadas (CNPJ -> consolidacao de pessoas ->
 * nome normalizado -> abreviacoes controladas) e gera o relatorio
 * data/saneamento/reports/validacao_fundacao_dorina_nowill.md.
 *
 * SEGURANCA/LGPD:
 * - somente leitura (mock ou replica via executeReadOnlyQuery/assertReadOnly);
 * - nenhuma escrita em etcm;
 * - CNPJ SEMPRE mascarado no relatorio e nos logs (mascara padrao do MVP,
 *   mais restritiva que a solicitada: preserva apenas 2+2 digitos);
 * - nomes de cadastro aparecem apenas como preview truncado (evidencia de
 *   validacao interna, sem CPF e sem CNPJ completo).
 *
 * Uso:
 *   Mock:            $env:ENABLE_MOCK_DATA='true'; npm run validacao:dorina
 *   Real (leitura):  $env:VALIDACAO_DORINA_CNPJ='<CNPJ da fundacao>'; npm run validacao:dorina   (exige credenciais no .env)
 *
 * O CNPJ real do caso nao fica no repositorio: no modo real ele vem da variavel
 * VALIDACAO_DORINA_CNPJ; no mock, usa o CNPJ sintetico do repositorio de demonstracao.
 */

import fs from "node:fs";
import path from "node:path";
import { resolveFromProject, shouldUseDemoMode } from "../src/server/config/env";
import { maskCnpj } from "../src/server/domain/cnpj";
import { DEMO_DORINA_CNPJ } from "../src/server/domain/repositories/demoDorina";
import {
  executarBuscaAmpliadaPj,
  PJ_BUSCA_AMPLIADA_RULE_VERSION
} from "../src/server/domain/services/pjBuscaAmpliadaService";
import { descobrirEstruturasConsolidacao } from "../src/server/domain/saneamento/pessoaConsolidationRepository";
import { NAME_ABBREVIATION_DICTIONARY_VERSION } from "../src/server/domain/saneamento/nameAbbreviationDictionary";
import { closeSqlPool } from "../src/server/db/sqlServer";

const CNPJ_DORINA = shouldUseDemoMode() ? DEMO_DORINA_CNPJ : (process.env.VALIDACAO_DORINA_CNPJ ?? "").replace(/\D/g, "");
const NOME_DORINA = "Fundacao Dorina Nowill Para Cegos";
const TOTAL_ESPERADO = 37;
const ARQUIVO_LEGADO = "codigos analista de negocios.txt (tela Consolidacao_Cod_Pessoa.aspx + portal de consulta de processos)";

async function main(): Promise<void> {
  const inicio = new Date();
  const modo = shouldUseDemoMode() ? "mock" : "real-readonly";
  if (CNPJ_DORINA.length !== 14) throw new Error("Informe VALIDACAO_DORINA_CNPJ (14 digitos) para o modo real.");
  const cnpjMascarado = maskCnpj(CNPJ_DORINA);

  console.info(`[validacao-dorina] modo=${modo} cnpj=${cnpjMascarado} caso=dorina`);

  const descoberta = await descobrirEstruturasConsolidacao();

  const execucao = await executarBuscaAmpliadaPj({ cnpj: CNPJ_DORINA, nome: NOME_DORINA });
  const { busca, aggregate, variantes } = execucao;

  const chegouNos37 = busca.totalProcessosUnicos === TOTAL_ESPERADO;
  const processosAdicionais = busca.processos.filter(
    (item) =>
      item.fontesMatch.includes("ABREVIACAO") ||
      item.fontesMatch.includes("PESSOA_PRINCIPAL") ||
      item.fontesMatch.includes("PESSOA_SUBSTITUIDA") ||
      item.fontesMatch.includes("CONSOLIDACAO")
  );
  const processosRevisao = busca.processos.filter((item) => item.requerRevisaoManual);
  const cadastrosSemCnpj = aggregate.cadastro.filter((item) => !item.cnpj).length;

  const linhasProcessos = busca.processos
    .map(
      (item) =>
        `| ${item.processo} | ${item.origemMatch} (${item.fontesMatch.join(", ")}) | ${item.confiancaMatch} | ${item.codPessoaOrigem ?? "-"} | ${
          item.nomeMatchPreview ?? "-"
        } | ${item.requerRevisaoManual ? "sim" : "nao"} |`
    )
    .join("\n");

  const conclusao = chegouNos37
    ? `A busca ampliada localizou os ${TOTAL_ESPERADO} processos esperados. O processo adicional em relacao a busca simples (${busca.totalProcessosBuscaSimples}) foi alcancado pela(s) camada(s): ${[...new Set(processosAdicionais.flatMap((p) => p.fontesMatch))].join(", ") || "n/d"}.`
    : `A busca ampliada localizou ${busca.totalProcessosUnicos} processos (esperado: ${TOTAL_ESPERADO}). Camadas executadas e seus totais estao na tabela acima; verificar pendencias abaixo (tabela oficial de consolidacao: ${descoberta.disponivel ? "localizada" : "NAO localizada"}; abreviacoes aplicadas: ${busca.usouAbreviacoes ? "sim" : "nao"}).`;

  const relatorio = `# Validacao — Fundacao Dorina Nowill (caso 36 x 37)

1. **Data/hora da validacao:** ${inicio.toISOString()}
2. **Modo de execucao:** ${modo}
3. **Arquivo legado analisado:** ${ARQUIVO_LEGADO}
4. **CNPJ (mascarado):** ${cnpjMascarado} — o CNPJ completo nao aparece neste relatorio nem nos logs (mascara padrao do MVP, mais restritiva que "99.970.021/****-**")
5. **Nome pesquisado:** ${NOME_DORINA}
6. **Variantes de nome geradas (${variantes.length}, dicionario ${NAME_ABBREVIATION_DICTIONARY_VERSION}):**
${variantes.map((v) => `   - ${v}`).join("\n")}
7. **Opcoes de busca aplicadas:** modo exato=${busca.opcoesBuscaAplicadas.modoExato ? "sim" : "nao"}; operador de termos=${busca.opcoesBuscaAplicadas.operadorTermos}; termos=${busca.opcoesBuscaAplicadas.termos.join(", ") || "nenhum"}; exceto=${busca.opcoesBuscaAplicadas.exceto.join(", ") || "nenhum"}; termos automaticos=${busca.opcoesBuscaAplicadas.termosAutomaticos ? "sim" : "nao"}

## Totais por camada

| Camada | Total de processos |
|---|---|
| 8. Por CNPJ | ${busca.fontesMatch.porCnpj} |
| 9. Por pessoa principal | ${busca.fontesMatch.porPessoaPrincipal} |
| 10. Por pessoas substituidas | ${busca.fontesMatch.porPessoaSubstituida} |
| Consolidacao total (com sobreposicao) | ${busca.fontesMatch.porConsolidacao} |
| 11. Por nome exato | ${busca.fontesMatch.porNomeExato} |
| 12. Por nome normalizado | ${busca.fontesMatch.porNomeNormalizado} |
| 13. Por abreviacao ("para" <-> "p/") | ${busca.fontesMatch.porAbreviacao} |
| 14. Por termos E | ${busca.fontesMatch.porTermosE} |
| 15. Por termos OU | ${busca.fontesMatch.porTermosOu} |
| Soma de origens (com sobreposicao) | ${busca.totalProcessosEncontrados} |
| 16. **Total consolidado sem duplicidade** | **${busca.totalProcessosUnicos}** |
| Referencia: busca simples (CNPJ + nome, sem camadas novas) | ${busca.totalProcessosBuscaSimples} |

- Cadastros (cod_pessoa) considerados: ${aggregate.cadastro.length} (${cadastrosSemCnpj} sem CNPJ preenchido)
- Consolidacao de pessoas: ${busca.usouConsolidacaoPessoas ? "USADA" : "nao usada"} (estrutura ${descoberta.disponivel ? "localizada" : "nao localizada"}; ${descoberta.observacao})
- Normalizacao de nome: ${busca.usouNormalizacaoNome ? "usada" : "nao usada"} · Abreviacoes: ${busca.usouAbreviacoes ? "usadas" : "nao usadas"}
- Versao da regra de busca: ${PJ_BUSCA_AMPLIADA_RULE_VERSION}

## 16. Resultado x meta de ${TOTAL_ESPERADO} processos

${conclusao}

## 17. Evidencia dos processos localizados pelas camadas adicionais

${
  processosAdicionais.length > 0
    ? processosAdicionais
        .map(
          (item) =>
            `- **${item.processo}** — origens ${item.fontesMatch.join(", ")}, confianca ${item.confiancaMatch}, cadastro "${item.nomeMatchPreview ?? "n/d"}" (cod_pessoa ${item.codPessoaOrigem ?? "n/d"}). ${item.motivoMatch}`
        )
        .join("\n")
    : "- Nenhum processo dependeu das camadas adicionais nesta execucao."
}

## Lista completa de processos (identificadores publicos TC; sem dado pessoal)

| Processo | Origem principal (todas as fontes) | Confianca | cod_pessoa | Nome do cadastro (preview) | Revisao manual |
|---|---|---|---|---|---|
${linhasProcessos}
${busca.processosTruncados ? "\n(lista truncada no limite tecnico de exibicao)\n" : ""}
- Processos que exigem revisao manual: ${processosRevisao.length}

## Avisos gerados pela busca

${busca.avisos.map((aviso) => `- ${aviso}`).join("\n")}

## 18. Pendencias para o analista de negocios

- Confirmar que 37 e o numero de referencia oficial para este interessado (e qual processo e o 37o no sistema atual).
- Confirmar se o processo localizado por abreviacao/consolidacao pertence de fato a Fundacao (conferencia do vinculo).
- Validar o dicionario de abreviacoes (12 pares iniciais) e sugerir novos pares recorrentes.
- Definir se a certidao (modelos 1 e 2) deve considerar matches por abreviacao automaticamente ou sempre via revisao manual (hoje: sempre revisao).

## 19. Pendencias para o DBA

- Confirmar a tabela oficial do sistema "Consolidacao de Registros de Pessoas" (estrutura localizada por metadados na replica: comum.tConsolidacaoPessoa + comum.tConsolidacaoPessoaItem, com cod_pessoa_principal e cod_pessoa_substituido) e o significado dos status (Rascunho/Solicitado/Processado).
- Atualizar a replica: a consolidacao da Fundacao Dorina (status "Solicitado" na tela do eTCM em 2026-07-10) foi criada APOS o clone e ainda nao consta na replica — por isso a camada de consolidacao retornou 0 grupos para este caso nesta execucao.
- Confirmar se o cod_pessoa principal substitui os antigos apos o processamento ou apenas agrupa.
- Confirmar se existe tabela de aliases/nomes anteriores de pessoa.
- Ver checklist completo em docs/saneamento/10_checklist_reuniao_dba.md (itens 16-30).

---
*Gerado por scripts/validacao-dorina.ts. Nenhuma escrita ocorreu na base etcm (todas as consultas passam por assertReadOnly). Nenhum CNPJ completo ou CPF consta deste relatorio.*
`;

  const reportDir = resolveFromProject("./data/saneamento/reports");
  fs.mkdirSync(reportDir, { recursive: true });
  const reportPath = path.join(reportDir, "validacao_fundacao_dorina_nowill.md");
  fs.writeFileSync(reportPath, relatorio, "utf8");

  // Auditoria LGPD do artefato: nenhum CNPJ completo (14 digitos) ou CPF em claro.
  const conteudo = fs.readFileSync(reportPath, "utf8");
  const temCnpjCompleto = /\b\d{2}\.?\d{3}\.?\d{3}\/?\d{4}-?\d{2}\b/.test(conteudo) || /\b\d{14}\b/.test(conteudo);
  const temCpf = /\b\d{3}\.\d{3}\.\d{3}-\d{2}\b/.test(conteudo) || /\b\d{11}\b/.test(conteudo);

  console.info(`[validacao-dorina] relatorio: ${reportPath}`);
  console.info(
    `[validacao-dorina] unicos=${busca.totalProcessosUnicos} simples=${busca.totalProcessosBuscaSimples} ` +
      `cnpj=${busca.fontesMatch.porCnpj} consolidacao=${busca.fontesMatch.porConsolidacao} ` +
      `principal=${busca.fontesMatch.porPessoaPrincipal} substituida=${busca.fontesMatch.porPessoaSubstituida} ` +
      `nomeExato=${busca.fontesMatch.porNomeExato} nomeNorm=${busca.fontesMatch.porNomeNormalizado} ` +
      `abrev=${busca.fontesMatch.porAbreviacao} termosE=${busca.fontesMatch.porTermosE} termosOu=${busca.fontesMatch.porTermosOu}`
  );
  console.info(`[validacao-dorina] meta 37: ${chegouNos37 ? "ATINGIDA" : "NAO atingida — ver relatorio"}`);
  console.info(`[validacao-dorina] auditoria LGPD do relatorio: cnpjCompleto=${temCnpjCompleto} cpf=${temCpf}`);
  if (temCnpjCompleto || temCpf) {
    console.error("[validacao-dorina] FALHA LGPD: dado sensivel detectado no relatorio. Corrigir antes de distribuir.");
    process.exitCode = 1;
  }
}

main()
  .catch((error) => {
    console.error("[validacao-dorina] erro:", error instanceof Error ? error.message : error);
    process.exitCode = 1;
  })
  .finally(() => {
    void closeSqlPool();
  });
