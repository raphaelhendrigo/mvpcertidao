# Handoff — retomada Fable pós-Codex

## 1. Data/hora da retomada

2026-07-10, ~18:50 (America/Sao_Paulo). Sessão Claude Code (Fable) sob direção de Raphael Gonçalves.

## 2. Estado do Git

`git status` => `fatal: not a git repository` na retomada. O projeto seguia **sem Git** (decisão do autor, registrada desde o doc 11). O `.gitignore` existe e já protege `data/saneamento/` inteiro e, redundantemente, `data/saneamento/exports/*.xlsx`, `*RESTRITO*` e `*restrito*`.

> **Atualização 2026-07-11 (a pedido do autor):** o repositório foi inicializado e publicado em `https://github.com/raphaelhendrigo/mvpcertidao.git` (privado, branch `main`, 150 arquivos). Antes do push: `.gitignore` reforçado (logs/, `.env.*.local`, arquivo legado `*analista*negocio*`), varredura confirmou 0 credenciais/salts do `.env`, 0 CNPJ completo e 0 CPF nos arquivos versionados, e conferência pós-push confirmou 0 arquivos sensíveis no remoto. Risco residual conhecido: hostname interno do SQL Server citado nos docs — manter o repositório privado.

## 3-5. O que cada rodada deixou

**Rodada Fable (2026-07-10, manhã)** — busca ampliada em camadas (caso 36 x 37):
`nameAbbreviationDictionary.ts` (`2026.07.10-abrev-1`), `pessoaJuridicaNameNormalizer.ts` (+ teste), `pessoaConsolidationRepository.ts` (descoberta por metadados + fallback), `pjBuscaAmpliadaService.ts` (`busca-1`), `demoDorina.ts`, variantes no LIKE do `cnpjRepository.ts`, `pjCertidaoService.ts` (`pj-4`, campo `buscaAmpliada`), painel na UI pública, `scripts/validacao-dorina.ts` + relatório (37 atingido em real-readonly), docs 12/13, checklist DBA itens 21-34, `scripts/saneamento/16_descoberta_consolidacao_pessoas.sql`.

**Rodada Codex (2026-07-10, tarde)** — evoluiu a busca e entregou o inventário Excel:

- `pessoaJuridicaSearchTerms.ts` (+ teste, `2026.07.10-termos-1`): busca por TERMOS com operadores **E/OU** e **Exceto**, modo **Exato**, termos automáticos derivados do nome (conectores como "PARA"/"P/" são descartados — replicando o comportamento do sistema legado) e bloqueio de termos que pareçam CPF/CNPJ.
- `pjBuscaAmpliadaService.ts` → `busca-2`: origens múltiplas por processo (todas as fontes preservadas), split pessoa principal x substituídas nos totais, `coberturaCompleta`, consolidação com status "Solicitado"/"Rascunho" rebaixada para confiança **média** + revisão manual.
- `pjCertidaoService.ts` → `pj-5` e rota pública com `opcoesBusca` ({modoExato, operadorTermos, termos[], exceto[]}); UI com controles de termos (`PjOpcoesBusca`/`PjOperadorTermos`).
- `pessoaConsolidationRepository.test.ts` novo.
- **Inventário Excel restrito**: `cnpjEmpresaInventoryService.ts` (+ teste) com 8 abas (Resumo, CNPJs, Empresas_por_CNPJ, Empresas_sem_CNPJ, CNPJs_duplicados, Empresas_multiplos_CNPJs, CNPJs_invalidos, Dicionario), streaming ExcelJS, keyset pagination (batch 1.000), verificação de esquema por INFORMATION_SCHEMA, incorporação da consolidação de pessoas, redação de CPF em células, validação pós-geração do workbook e do Markdown; script `scripts/saneamento/exportar-inventario-cnpjs-empresas.ts`; npm script `saneamento:export:cnpjs`; dependência `exceljs@4.4.0`; execuções reais em 2026-07-10 12:54 (2 planilhas + 2 relatórios).
- Re-executou a validação Dorina com `busca-2`: **37 confirmado** ("Por termos E" = 37; 37º = TC/******/1992 com origens ABREVIACAO + TERMOS_E).
- **Codex NÃO atualizou** `docs/handoff-codex.md` nem `PROMPT_CODEX.md` (a seção 2026-07-10 ainda descrevia `busca-1`/`pj-4` e listava termos E/Exceto como "fase posterior") — corrigido nesta retomada.

## 6. Implementado (estado atual)

Camadas 1-9 da busca (CNPJ; pessoa principal; substituídas/consolidadas; nome exato; nome normalizado; abreviações; termos E; termos OU; Exceto) + explicabilidade completa na API/UI; golden test Dorina (mock e real: 37); inventário Excel restrito funcional com testes; 21 suítes / 197 testes verdes; `npm run build` OK.

## 7. Parcialmente implementado

- Camada de consolidação funciona, mas a réplica não contém o grupo da Dorina ("Solicitado" criado após o clone; réplica tem 9 grupos "Rascunho"/580 itens) — totais por principal/substituídas = 0 neste caso até a réplica ser atualizada.
- Inventário cobre a fonte cadastral oficial (`comum.pessoa_juridica.cnpj` + heurística de PJ legada em `comum.pessoa`/`pessoa_fisica`). Varredura de metadados desta retomada encontrou **outras colunas físicas com CNPJ ainda não inventariadas**: `comum.tControlePessoa_juridica.cnpj` (trilha de alterações) e `SISIS.Certidao.Cnpj` (certidões do SIS); e views derivadas (`comum.VW_PESSOA`, `etce.v_sel_interessado_processo`, `etce.vw_processo_detalhe`, `etce.VW_PROCESSO_PUBLICACAO`) + backup `log.DAG_Airflow_BKP_etcm_comum_pessoa_juridica`. Decisão de incluí-las depende do DBA (checklist itens 35-36).

## 8. Pendente

- Confirmações de negócio: 37 como referência oficial; TC/******/1992 como o processo adicional; efeito da consolidação na certidão; homologação do dicionário de abreviações.
- DBA: itens 21-36 do checklist (tabelas de consolidação, semântica de status, atualização da réplica, fontes adicionais de CNPJ, tabela oficial de inventário de empresas).
- Fuzzy controlado: não implementado (sem biblioteca segura) — só se homologado.
- UI admin/Dashboard não exibe o inventário (planilha é artefato offline restrito — por desenho).

## 9. Riscos

- Planilha restrita contém CNPJ completo e nomes: circulação apenas no fluxo interno autorizado; pastas com chmod 600/700; sem Git o risco de versionamento é nulo hoje, e o `.gitignore` cobre o futuro.
- Heurística de "PJ legada" (tokens FUNDACAO/LTDA/... em PF com CPF nulo) pode subcontar ou supercontar empresas → linhas marcadas `INDEFINIDO_REQUER_REVISAO`.
- "Empresas distintas" é contada por `cod_pessoa` (cadastros), não por entidade real — duplicidades cadastrais aparecem nas abas de revisão, não são resolvidas automaticamente.
- Réplica defasada em relação à produção (consolidação da Dorina ausente).

## 10. Plano de ação executado nesta retomada

1. ✅ Diagnóstico completo (este documento).
2. ✅ `npm run check` (21 suítes, 197 testes) e `npm run build` OK no estado pós-Codex.
3. ✅ Varredura de metadados de colunas candidatas a CNPJ em todos os schemas (somente INFORMATION_SCHEMA) → itens novos no checklist DBA.
4. ✅ Re-execução da validação Dorina (real-readonly) para confirmar 37 no estado atual.
5. ✅ Geração de planilha nova via `npm run saneamento:export:cnpjs` + auditoria LGPD (console/relatório sem CNPJ completo).
6. ✅ Atualização de `docs/handoff-codex.md` e `PROMPT_CODEX.md` com o estado pós-Codex.
