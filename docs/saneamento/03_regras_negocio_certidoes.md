# 03 — Regras de negocio das certidoes (visao saneamento)

Versao de regra de saneamento: `2026.07.07-san-1` (`saneamentoRules.ts`). Depende do dicionario de julgamentos `2026.07.02-dic-1` e alinhada a regra de certidao PJ `2026.07.06-pj-3`.

## Modelo 1 — "nao ha processo autuado tendo como interessada a requerente"

Regra preliminar (validada com Ramon/CP em 2026-07-02):

1. Consolidar a entidade (CNPJ + nomes equivalentes + todos os `cod_pessoa`).
2. Sem vinculo em `interessado_processo` para NENHUM alias => `CANDIDATO_AUTOMACAO_CERTIDAO_1`.
3. Cadastro nao localizado => tambem candidato (sem cadastro nao ha vinculo possivel), com aviso.
4. Qualquer vinculo processual => NAO emitir automaticamente; alerta/revisao.

Refinamento do saneamento: a consolidacao considera aliases sem CNPJ e possiveis PJ-como-PF. Se a entidade so e "limpa" por CNPJ mas tem alias por nome com processos, ela NAO e candidata — vai para revisao com motivo `POSSIVEL_DUPLICIDADE_POR_NOME`/`HOMONIMO_POTENCIAL`.

## Modelo 2 — "nao constam contas julgadas irregulares em processos transitados em julgado nos ultimos oito anos"

Pipeline por entidade consolidada:

1. localizar CNPJ (normalizado, 14 digitos, DV validado);
2. localizar nomes equivalentes (LIKE acento-insensivel; homonimos marcados);
3. consolidar todos os `cod_pessoa`;
4. localizar processos (`interessado_processo -> processo`);
5. localizar julgamentos (`Resultado_Sessao_Item[_Julgamento] -> tipo_classificacao`);
6. verificar transito (`data_fim_transito_julgado` preenchida);
7. janela de 8 anos: `data_fim_transito_julgado >= hoje - 8 anos`;
8. resultado irregular: termo `alerta_forte` do dicionario (IRREGULAR/MULTA) — proxy pendente de homologacao;
9. ambiguidade => `REVISAO_MANUAL_OBRIGATORIA` (nunca decisao automatica).

Tabela-verdade resumida (mesma semantica de `classifyPessoaJuridicaCertidao`):

| Situacao | Classe saneamento | Certidao 2 |
|---|---|---|
| Sem vinculo processual | `SEM_IRREGULAR_TRANSITO_8_ANOS` | candidata |
| Irregular + transito dentro da janela | `IRREGULAR_TRANSITO_8_ANOS` | bloqueia; revisao prioritaria |
| Irregular + transito fora da janela | `TRANSITO_FORA_JANELA_8_ANOS` | candidata (com evidencia registrada) |
| Irregular sem transito | `JULGAMENTO_ALERTA_FORTE_SEM_TRANSITO` | revisao manual |
| Processo sem julgamento localizado | `PROCESSO_SEM_JULGAMENTO_LOCALIZADO` | revisao manual |
| Julgamento sem classificacao | `JULGAMENTO_SEM_CLASSIFICACAO` | revisao manual |
| Julgamento ambiguo (dicionario) | `JULGAMENTO_AMBIGUO` | revisao manual |
| Transito ausente em julgamento relevante | `TRANSITO_AUSENTE` | revisao manual |

## Classes de qualidade cadastral

| Classe | Definicao |
|---|---|
| `CNPJ_VALIDO_UNICO` | CNPJ com DV valido e exatamente 1 `cod_pessoa` |
| `CNPJ_VALIDO_DUPLICADO` | CNPJ valido com >1 `cod_pessoa` (`MULTIPLOS_COD_PESSOA_MESMO_CNPJ`) |
| `CNPJ_INVALIDO` | valor presente mas DV/formato invalido |
| `CNPJ_AUSENTE` | linha em `pessoa_juridica` com cnpj NULL/vazio |
| `CADASTRO_SEM_CNPJ` | pessoa (tipo juridico ou legado) sem linha em `pessoa_juridica` |
| `POSSIVEL_PJ_CADASTRADA_COMO_PF` | pessoa tipo "Fisica" com cpf NULL e nome com cara de PJ ou casando com razao social de PJ |
| `MULTIPLOS_NOMES_MESMO_CNPJ` | aliases com nomes normalizados divergentes |
| `POSSIVEL_DUPLICIDADE_POR_NOME` | nomes equivalentes em cadastros distintos sem CNPJ comum |
| `HOMONIMO_POTENCIAL` | match por nome que pode pertencer a outra entidade |

## Precedencia de decisao (mais restritivo vence)

1. `IRREGULAR_TRANSITO_8_ANOS` (bloqueia certidao 2)
2. `REVISAO_MANUAL_OBRIGATORIA` (qualquer motivo de revisao)
3. Candidaturas (`CANDIDATO_AUTOMACAO_CERTIDAO_1` / `..._2`)

Um CNPJ pode ser candidato ao modelo 2 e nao ao modelo 1 (tem processos, nenhum irregular transitado na janela) — as duas classes sao independentes na canonica (`classe_certidao_1`, `classe_certidao_2`).

## O que o saneamento NAO decide

- Nao emite certidao (nem previa) — isso continua no fluxo do MVP com validacao humana.
- Nao altera cadastro; divergencias viram `PlanoCorrecaoCadastral` (doc 05) para o NTI.
- Nao interpreta semantica juridica nova: termos e janelas sao os homologaveis dos docs 06/10.

## Adendo 2026-07-10 — busca ampliada de processos (caso 36 x 37)

A etapa "consolidar a entidade" dos dois modelos passou a ser executada pela busca ampliada em camadas (`pjBuscaAmpliadaService.ts`, regra `2026.07.10-busca-1`, certidao PJ `2026.07.10-pj-4`):

1. CNPJ exato normalizado;
2. consolidacao de pessoas do eTCM (grupo principal + substituidos; `comum.tConsolidacaoPessoa[Item]`, oficialidade pendente do DBA; fallback seguro quando indisponivel);
3. nome normalizado (LIKE CI_AI, homonimos PF com CPF excluidos);
4. abreviacoes controladas ("PARA" <-> "P/" etc., dicionario `2026.07.10-abrev-1`).

Regras de decisao: processos unicos (sem duplicidade entre camadas); cada processo carrega origem do match e confianca; **match por abreviacao NUNCA decide certidao automaticamente — sempre revisao manual**; busca fuzzy nao implementada (sem biblioteca segura); operadores E/Exceto por termos (padrao do sistema legado) documentados para fase posterior. Detalhes: docs 12 e 13.
