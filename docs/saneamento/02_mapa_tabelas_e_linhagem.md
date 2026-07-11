# 02 — Mapa de tabelas e linhagem de dados

Status: HIPOTESE TECNICA observada na base replicada em leitura. Colunas conferidas via `INFORMATION_SCHEMA` em 2026-07-06/07; semantica pendente de homologacao com DBA/NTI (doc 06 e 10).

## Tabelas de origem (etcm, somente leitura)

| Tabela | Colunas usadas | Papel na linhagem |
|---|---|---|
| `comum.pessoa` | `cod`, `nome`, `cod_tipo` | raiz do cadastro; `cod_tipo` 27=Fisica, 28=Juridica (via `comum.tipo_classificacao`) |
| `comum.pessoa_juridica` | `cod_pessoa`, `cnpj varchar(16)`, `razao_social` | CNPJ e razao social; cadastros legados podem NAO ter linha aqui |
| `comum.pessoa_fisica` | `cod_pessoa`, `cpf` (APENAS `IS NULL`/`IS NOT NULL`; conteudo nunca lido) | detectar PJ migrada como PF (cpf nulo) e excluir homonimos PF reais |
| `etce.interessado_processo` | `cod_pessoa`, `cod_processo`, `cod_tipo_interessado`, `cod_tipo_qualificacao` | vinculo pessoa-processo |
| `etce.processo` | `cod`, `numero`, `ano`, `cod_protocolo`, `cod_tipo_processo`, `cod_situacao` | processo |
| `etce.tipo_processo` | `cod`, `sigla`, `nome` | tipo do processo |
| `comum.tipo_classificacao` | `cod`, `descricao` | dominio generico (tipo interessado, qualificacao, julgamento, tipo pessoa) |
| `etce.Resultado_Sessao_Item` | `cod`, `cod_protocolo` | ponte protocolo -> julgamento |
| `etce.Resultado_Sessao_Item_Julgamento` | `cod`, `cod_sessao_item`, `cod_julgamento`, `data_decisao`, `data_inicio_transito_julgado`, `data_fim_transito_julgado` | julgamento e transito |
| `SIS.Divida*`, `SIS.Certidao`, `etce.multa[s]` | descoberta em runtime (`financeiroRepository.ts`) | fontes financeiras complementares (papel informativo/pendencia) |

## Linhagem (lineage) da camada saneada

```
CNPJ digitado/nome  ->  normalizacao (digits-only / caixa alta sem espacos duplicados)
  -> comum.pessoa (+ pessoa_juridica, pessoa_fisica)        [resolucao de cod_pessoa]
  -> etce.interessado_processo -> etce.processo             [vinculos]
  -> Resultado_Sessao_Item -> Resultado_Sessao_Item_Julgamento -> tipo_classificacao [julgamentos]
  -> regras versionadas (saneamentoRules + julgamentoDicionario)
  -> SQLite local:
       saneamento_runs           (execucao)
       saneamento_pj_canonica    (1 linha por CNPJ/entidade consolidada)
       saneamento_pj_alias       (1 linha por cod_pessoa/nome equivalente)
       saneamento_evidencias     (achados rastreaveis, origem schema/tabela/campo)
       saneamento_revisao_manual (fila de casos ambiguos)
       saneamento_metrics        (metricas agregadas por run)
       saneamento_feedback_validacao (validacao humana, aprendizado)
```

## Chaves e consolidacao

- Chave canonica: `cnpj_hash` (SHA-256 com `AUDIT_HASH_SALT`) do CNPJ normalizado (14 digitos). `cnpj_raiz_hash` = hash dos 8 primeiros digitos (agrupa matriz/filiais).
- Entidades sem CNPJ: agrupadas por `nome_hash` (hash do nome normalizado) e ligadas a canonica quando um alias com CNPJ compartilha nome equivalente.
- Multiplos `cod_pessoa` para o mesmo CNPJ/nome => todos viram aliases da mesma canonica (`saneamento_pj_alias.origem_match` = `cnpj` | `nome` | `cnpj+nome`).

## Regras de leitura em lote

- Paginacao por chave (`WHERE pj.cod_pessoa > @ultimoCod ORDER BY pj.cod_pessoa` + `TOP (@batch)`), nunca OFFSET profundo.
- `TOP` em toda consulta; timeout de request 30s; batches de `SANEAMENTO_BATCH_SIZE` (default 500) ate `SANEAMENTO_MAX_ROWS` (default 10000).
- Nenhum `SELECT *`; colunas explicitas.

## Validacoes pendentes com DBA (resumo; lista completa no doc 10)

- Confirmar que `Resultado_Sessao_Item_Julgamento` e a fonte oficial de julgamento e `data_fim_transito_julgado` o campo oficial de transito.
- Confirmar codigos oficiais de "contas julgadas irregulares" (hoje: proxy textual IRREGULAR/MULTA do dicionario versionado).
- Confirmar politica de refresh da replica e viabilidade de schema paralelo + indices.
