# MAPA DE TABELAS E RELACIONAMENTOS — base replicada `etcm` (SQL2022-4)

Versão 1.0 · Última revisão: 2026-07-15 · Acesso: SOMENTE LEITURA (réplica)

Legenda de confiança: **[C] CONFIRMADO** (verificado por query real ou caso real) · **[H] HIPÓTESE** (inferido, pendente de confirmação com DBA).

## Núcleo cadastral (schema `comum`)

### comum.pessoa — [C]
- Finalidade: tabela-mãe de qualquer pessoa (física, jurídica, unidade). PK: `cod` [C].
- Campos usados: `cod`, `nome varchar(255)`, `cod_tipo` (27 = "Física" [C] — porém PJs legadas foram migradas com cod_tipo 27!).
- Qualidade observada: nomes com abreviações legadas ("P/" por "PARA" — caso real cod_pessoa 445021); grafias múltiplas da mesma entidade.
- Usada em: Q-01, Q-03..Q-07, scripts 01–15. Relevância: CRÍTICA (raiz de toda busca).

### comum.pessoa_juridica — [C]
- Extensão 1:1 opcional de `pessoa` (FK `cod_pessoa` → `pessoa.cod` [C]). Campos: `cnpj varchar(16)` (SUJO: pontuação/espaços), `razao_social varchar(255)`.
- Qualidade medida (2026-07-10, base real): 25.542 registros; 22.039 (86%) sem CNPJ; 28 documentos inválidos; 153 CNPJs com múltiplos cadastros; 24 agrupamentos com múltiplos CNPJs.
- Relevância: CRÍTICA. Nunca usar como raiz da busca (LEFT JOIN a partir de `pessoa`).

### comum.pessoa_fisica — [C]
- Extensão 1:1 opcional com `cpf`. Uso no MVP: EXCLUSÃO de homônimos PF — só quando `cpf IS NOT NULL`, porque PJs legadas têm linha aqui com `cpf NULL` (lixo de migração [C], caso Dorina).

### comum.tipo_classificacao — [C]
- Tabela de domínio GENÉRICA (vários conceitos na mesma tabela): descrição de julgamento (`rsij.cod_julgamento`), tipo de interessado (`ip.cod_tipo_interessado`), qualificação (`ip.cod_tipo_qualificacao`). PK `cod` [C].
- Implicação: análise semântica é textual (LIKE em `descricao`) — origem do dicionário versionado de termos. Dicionário OFICIAL de domínios: pendência com DBA (Q6/Q7 do dossiê).

### comum.tConsolidacaoPessoa / tConsolidacaoPessoaItem / tStatusConsolidacaoPessoa — [C existem; H oficialidade]
- Rotina "Consolidação de Registros de Pessoas" do eTCM (tela `Consolidacao_Cod_Pessoa.aspx`).
- Cabeçalho: `cod`, `cod_pessoa_principal`, `cod_status`; Item: `cod_ConsolidacaoPessoa`, `cod_pessoa_substituido`; Status: domínio (`Rascunho`, `Solicitado`, ... [C na réplica: 9 grupos "Rascunho", 580 itens]).
- ATENÇÃO: réplica desatualizada — grupo real da Dorina ("Solicitado", criado após o clone) NÃO consta [C]. Semântica dos status e efeito do processamento sobre `interessado_processo`: [H], pendência 10.

### comum.tControlePessoa_juridica — [C existe]
- Segunda coluna física com CNPJ (`cnpj`) descoberta por metadados. Papel: [H] (controle/histórico?). Itens 35–38 do checklist DBA.

## Núcleo processual (schema `etce`)

### etce.processo — [C]
- PK `cod` [C]; campos usados: `numero`, `ano`, `cod_protocolo` (elo com julgamentos), `cod_tipo_processo`, `cod_situacao`.
- `cod_situacao`: dicionário oficial de situações NÃO homologado [H] — pendência 7.

### etce.interessado_processo — [C]
- Vínculo N:N pessoa×processo: `cod_pessoa`, `cod_processo`, `cod_tipo_interessado`, `cod_tipo_qualificacao`.
- É A tabela da modalidade 1 ("não há processo autuado tendo como interessada"). Limitação [C]: não cobre menções em relatórios de fiscalização (fonte "Texto no Arquivo", não integrada — pendência 8).

### etce.tipo_processo — [C]
- Domínio de tipos (`sigla`, `nome`). Usada para separar perfil previdenciário/pessoal (termos `%PREVID%`,`%APOSENT%`...). Lista oficial de "competência administrativa" a excluir: [H], pendência 6.

### etce.Resultado_Sessao_Item — [C]
- Item de sessão de julgamento; elo `cod_protocolo` → `processo.cod_protocolo` [C]. PK `cod`.

### etce.Resultado_Sessao_Item_Julgamento — [C]
- Julgamento do item: `cod_sessao_item` → `rsi.cod` [C]; `cod_julgamento` → `tipo_classificacao.cod` [C]; **`data_fim_transito_julgado`** (campo decisivo da modalidade 2 [C — expediente 006520/2026]); `data_decisao`, `data_inicio_transito_julgado`.
- [H] Esta trilha cobre TODOS os tipos de decisão? (monocráticas, embargos, sessão virtual) — pergunta Q6 ao DBA; risco de falso negativo se houver trilha alternativa (pendência 5).

## Fontes complementares (descoberta por metadados)

- `SIS.Divida*`, `SIS.Certidao` (tem coluna `Cnpj` [C]), `etce.multa(s)` — candidatas a evidência financeira [H quanto à semântica]; hoje apenas INFORMATIVAS (regra de multa×quitação pendente — itens 2–3).
- Views derivadas e backup Airflow com CNPJ [C por metadados] — inventário, itens 35–38 do checklist.

## Diagrama lógico (confirmado)

```
comum.pessoa (cod) 1─0..1 comum.pessoa_juridica (cod_pessoa)
      │ 1─0..1 comum.pessoa_fisica (cod_pessoa)
      │ 1─N etce.interessado_processo (cod_pessoa)
      │            N─1 etce.processo (cod_processo→cod)
      │                    │ (cod_protocolo)
      │                    1─N etce.Resultado_Sessao_Item (cod_protocolo)
      │                              1─N etce.Resultado_Sessao_Item_Julgamento (cod_sessao_item)
      │                                        N─1 comum.tipo_classificacao (cod_julgamento→cod)
      └─(consolidação) comum.tConsolidacaoPessoa(Item) — principal/substituídos
```

## Lacunas conhecidas

1. PKs/FKs formais (constraints) não inspecionadas — relacionamentos confirmados por USO, não por catálogo de constraints. Próximo passo: `sys.foreign_keys` em janela com DBA.
2. Volumetrias de `etce.*` (processos, vínculos, julgamentos) — colhidas pela Q-08 mas não registradas historicamente; registrar no próximo run de profiling.
3. Índices existentes: não inspecionados (`sys.indexes`) — necessário antes de propor otimização da busca por nome.
