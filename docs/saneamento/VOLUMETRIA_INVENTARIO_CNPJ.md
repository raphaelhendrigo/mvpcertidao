# Volumetria global do inventario de CNPJs (Fase 4)

- Banco: `etcm` — SOMENTE LEITURA
- Medido em: 2026-07-26T13:06:30.509Z · duracao 3s
- Totais POPULACIONAIS com `COUNT_BIG`. **Nao** ha extrapolacao de amostra.
- Somente agregados: nenhum CNPJ, nome, processo ou protocolo foi lido.

## Totais

| medida | valor |
|---|---|
| `cadastros_pessoa_com_documento` | 3.532 |
| `documentos_distintos_brutos` | 3.162 |
| `vinculos_pessoa_processo` | 71.762 |
| `processos_distintos_vinculados` | 56.833 |
| `documentos_com_processo_localizado` | 2.784 |
| `julgamentos_via_protocolo` | 88.538 |
| `documentos_com_julgamento_localizado` | 2.248 |
| `associacoes_consolidacao_pessoa_grupo` | 13 |
| `linhas_consolidacao_expandidas` | 585 |
| `processos_com_protocolo_nulo` | 0 |
| `protocolos_compartilhados_por_mais_de_um_processo` | 0 |
| `processos_com_mais_de_um_item_de_sessao` | 9.572 |
| `itens_de_sessao_ligados_a_mais_de_um_processo` | 0 |

## Projecao das abas e limite do Excel

Limite por planilha: 1.048.576 linhas (inclui cabecalho).

| aba | linhas de dados | partes | precisa dividir |
|---|---|---|---|
| CNPJs_Distintos | 3.162 | 1 | nao |
| Cadastros_Por_CNPJ | 3.532 | 1 | nao |
| Processos_Por_CNPJ | 71.762 | 1 | nao |
| Julgamentos_Por_CNPJ | 88.538 | 1 | nao |
| Consolidacoes_Por_CNPJ | 585 | 1 | nao |

## Ambiguidade do relacionamento processo -> julgamento

O caminho e `processo.cod_protocolo = Resultado_Sessao_Item.cod_protocolo`. NAO existe FK. As medidas abaixo quantificam o risco desse join:

- processos com `cod_protocolo` **nulo**: 0
- protocolos compartilhados por **mais de um processo**: 0
- processos ligados a **mais de um item de sessao**: 9.572
- itens de sessao ligados a **mais de um processo** (AMBIGUIDADE REAL): 0

Interpretacao: itens ligados a mais de um processo significam que o julgamento **nao** pode ser atribuido a um unico processo apenas pelo protocolo. Esses casos devem sair marcados como `DADO CONFLITANTE`, gerar pendencia de qualidade e **nunca** ser consolidados como julgamento definitivo do processo.

