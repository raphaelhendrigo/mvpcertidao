# DATA PROFILING — base replicada `etcm` (recorte Pessoa Jurídica)

Versão 1.0 · Última revisão: 2026-07-15

> Distinção obrigatória: **[MEDIDO]** = resultado de execução real registrada
> (query/script/data) · **[INTERPRETADO]** = leitura analítica do dado bruto ·
> **[PENDENTE]** = dimensão planejada ainda não medida.

## 1. População e método

- População: cadastro PJ completo da réplica (`comum.pessoa_juridica` + junções), lido por keyset pagination (batch 1000) pelo inventário `npm run saneamento:export:cnpjs`.
- Execução de referência: **2026-07-10 (noite)**, real-readonly, planilha `data/saneamento/exports/inventario_cnpjs_empresas_RESTRITO_20260710_185534.xlsx` (3,6 MB; CNPJ completo SÓ dentro do XLSX restrito) + relatório MD sanitizado.
- Reprodutível: sim (script versionado; parâmetros default; data registrada).

## 2. Resultados por dimensão — cadastro PJ

### 2.1 Completude (CNPJ preenchido)
- [MEDIDO] 25.542 registros lidos · 25.542 empresas (cod_pessoa) distintas · **22.039 sem CNPJ (86,3%)** · 3.503 com CNPJ válido (13,7%).
- [INTERPRETADO] A chave "natural" (CNPJ) é inutilizável como chave de busca única: qualquer consulta somente por CNPJ tem teto de cobertura de ~14% do cadastro. Impacto direto: risco de falso negativo na certidão. Recomendação: busca ampliada por nome (implementada) + fila de enriquecimento de CNPJ priorizada pelo dono do dado.

### 2.2 Validade (estrutura do CNPJ)
- [MEDIDO] 28 documentos inválidos (14 dígitos/DV) entre os preenchidos; 3.162 CNPJs distintos normalizados.
- [INTERPRETADO] Taxa de invalidez baixa entre preenchidos (~0,8% dos 3.531 preenchidos) — o problema dominante é AUSÊNCIA, não corrupção.

### 2.3 Unicidade / duplicidade
- [MEDIDO] **153 CNPJs com múltiplos cod_pessoa**; 24 agrupamentos (por nome) com múltiplos CNPJs.
- [INTERPRETADO] Fragmentação cadastral real: a mesma empresa com processos espalhados por vários cadastros. Caso emblemático [MEDIDO]: Fundação Dorina Nowill = 4 cadastros (3 sem CNPJ), 6 processos por CNPJ vs 37 por busca ampliada (pesquisa institucional de referência: 14–37).

### 2.4 Consistência de tipo (PJ registrada como PF)
- [MEDIDO em amostra dry-run 2026-07-07] 29 aliases "PJ-como-PF" detectados em 40 entidades avaliadas; padrão confirmado na base: `pessoa.cod_tipo = 27` ("Física") com `pessoa_fisica.cpf IS NULL` para PJs migradas (casos reais: cod_pessoa 328057/328058/445021).
- [PENDENTE] Contagem censitária de `cod_tipo=27 AND cpf IS NULL` que são PJ disfarçada (há ~212 mil registros tipo 27 no total — dimensionar antes de propor correção em lote ao NTI).

### 2.5 Padronização de nomes
- [MEDIDO por caso real] Abreviações legadas ("P/" ↔ "PARA") impedem match por igualdade/LIKE completo; o 37º processo da validação Dorina só é alcançado pela camada de abreviações.
- [INTERPRETADO] O sistema legado pesquisa por TERMOS (E/OU/Exceto) descartando conectores — qualquer comparação de cobertura precisa replicar esse comportamento (implementado).

### 2.6 Atualidade (réplica)
- [MEDIDO] Grupo de consolidação da Dorina criado na produção ("Solicitado") NÃO existe na réplica (9 grupos, todos "Rascunho", 580 itens).
- [INTERPRETADO] Sem SLA de atualização, qualquer resultado é datado. Registrar `consultadoEm` em toda análise (feito via `regraTemporal`/resposta).

### 2.7 Integridade referencial e temporal
- [MEDIDO indireto] Processos com vínculo sem nenhum julgamento localizável pela trilha atual (caso Dorina: 1 de 6 por CNPJ) ⇒ revisão manual.
- [MEDIDO indireto] Datas de trânsito FUTURAS existem (tratadas como inconsistência ⇒ revisão manual; categoria `TRANSITO_FUTURO`).
- [PENDENTE] Chaves órfãs (`interessado_processo.cod_pessoa` sem `pessoa`; `rsij.cod_julgamento` sem `tipo_classificacao`) — medir na próxima janela.

### 2.8 Metadados de CNPJ fora do cadastro principal
- [MEDIDO por INFORMATION_SCHEMA] Colunas físicas adicionais com CNPJ: `comum.tControlePessoa_juridica.cnpj`, `SISIS.Certidao.Cnpj` (+ views e backup Airflow). Itens 35–38 do checklist DBA (decidir se entram no inventário).

## 3. Volumetria geral (Q-08 `profileMetrics`)

[PENDENTE de registro histórico] A query existe e roda (pessoas, PJs, PFs, cpf nulo, CNPJ ausente, processos, vínculos, julgamentos, trânsitos, alertas na janela) — os totais de `etce.*` ainda não foram transcritos para este documento. Próximo run: registrar aqui com data, versão da regra temporal aplicada e parâmetros.

## 4. Backlog de profiling (dimensões planejadas)

| Dimensão | Alvo | Status |
|---|---|---|
| Distribuição/frequência | `tipo_classificacao.descricao` por conceito (julgamento, interessado, qualificação) | [PENDENTE] — insumo para homologar o dicionário |
| Comprimento/padrões | `pessoa.nome`, `razao_social` (caracteres especiais, sufixos societários) | [PENDENTE] |
| Inconsistência temporal | `data_decisao` > `data_fim_transito_julgado`; trânsito sem decisão | [PENDENTE] |
| Cardinalidade real | vínculos por empresa (distribuição), julgamentos por processo | [PENDENTE] |
| Órfãos | FKs usadas nas queries Q-04/Q-05 | [PENDENTE] |
| Duplicidade aproximada | nomes similares sem CNPJ (agrupamento conservador, sem fuzzy decisório) | [PENDENTE] |

## 4-A. Censo do inventário V4 (2026-07-26, `COUNT_BIG`, populacional)

Medido em duas implementações independentes — o exportador e o auditor externo —
que chegaram aos mesmos valores.

| medida | valor | fonte |
|---|---|---|
| vínculos processuais (bruto) | 71.762 | `etce.interessado_processo` |
| processos distintos (bruto) | 56.833 | `cod_processo` DISTINCT |
| documentos com processo | 2.784 | `pessoa_juridica.cnpj` DISTINCT |
| julgamentos (bruto, via protocolo) | 88.538 | `Resultado_Sessao_Item_Julgamento` |
| itens de sessão distintos | 35.961 | `Resultado_Sessao_Item.cod` |
| documentos com julgamento | 2.248 | — |
| intervalo temporal | 1982–2026 | `etce.processo.ano` |

**Reconciliação com o exportado** (equações bloqueantes, medidas a cada execução):

```
processual:   71.762 = 49  (36 doc. inválido + 13 duplicidade exata) + 71.713
julgamentos:  88.538 = 102 (documento inválido)                      + 88.436
```

**Cardinalidades que definiram o grão de julgamentos:**

| medida | valor | consequência |
|---|---|---|
| linhas de `Resultado_Sessao_Item_Julgamento` | 327.095 | — |
| valores distintos de `rsij.cod` | 327.095 | é chave única → serve de identificador |
| valores distintos de `cod_julgamento` | 224 | é código de DOMÍNIO, não identificador |
| `cod_julgamento` nulos | 5.202 | idem |
| colisões de `(cod_sessao_item, cod_julgamento)` | 16.383 | não serve de grão |
| itens de sessão distintos | 304.969 | um item pode ter vários julgamentos |

**Ambiguidade do join por protocolo** (medida, não suposta): 0 protocolo nulo,
0 protocolo em mais de um processo, 0 item ligado a mais de um processo,
9.572 processos com múltiplos itens, 15 itens sem processo, 1.336 itens sem
julgamento. Risco quantificado como baixo — o que não homologa o join.

**Distribuição temporal (assimétrica):** 1975:1 · 1980:1 · 1981:3 · 1982:5 ·
1983:4 · 1984:8 · 1985:18 · **1986:6.824**. O início declarado do inventário é
1986; os 40 registros anteriores são marcados `OUTLIER_TEMPORAL` e **preservados**
(podem ser acervo migrado legítimo — a planilha não decide isso).

**Qualidade do dado institucional:** 35 julgamentos com `data_inicio_transito >
data_fim_transito`. Preservados e marcados `DADO CONFLITANTE`.

## 4-B. Consolidação de pessoas e candidatos (2026-07-26, V5)

Medido em duas implementações independentes (exportador e auditor externo), com
resultados coincidentes.

### Esquema

| coluna | tipo | nulo | FK |
|---|---|---|---|
| `tConsolidacaoPessoa.cod` | `int` PK | não | — |
| `tConsolidacaoPessoa.cod_pessoa_principal` | `int` | não | `comum.pessoa.cod` |
| `tConsolidacaoPessoa.cod_status` | `int` | não | `tStatusConsolidacaoPessoa.cod` |
| `tConsolidacaoPessoa.cod_tipo` | `int` | não | `tTipoConsolidacaoPessoa.cod` |
| `tConsolidacaoPessoaItem.cod_ConsolidacaoPessoa` | `int` | não | grupo |
| `tConsolidacaoPessoaItem.cod_pessoa_substituido` | `int` | não | **nenhuma** |

### Censo estrutural

| medida | valor |
|---|---|
| grupos | 9 |
| itens | 580 |
| pessoas principais distintas | 9 |
| pessoas substituídas distintas | 580 |
| grupos sem principal | 0 |
| grupos com múltiplas principais | 0 |
| grupos sem item | 1 |
| pessoas em múltiplos grupos | 0 |
| relações autorreferentes | 0 |
| itens duplicados | 0 |
| substituídas ausentes de `comum.pessoa` | 0 |

### Domínios (o achado que muda a interpretação)

**Status** — 5 valores no domínio, apenas 1 em uso:
`Rascunho`=**9** · `Solicitado`=0 · `Processado_com_sucesso`=0 ·
`Processado_com_erro`=0 · `Lista_de_suspensos`=0.

**Tipo** — 4 valores no domínio, apenas 1 em uso:
`Unidade Gestora`=**9** · `Pessoa Física`=0 · **`Empresa`=0** · `Genérico`=0.

Nenhum grupo foi processado, e nenhum é do tipo que trataria de identidade
empresarial. Estruturalmente íntegros, semanticamente inaplicáveis.

### Cardinalidades que definiram os grãos

| medida | valor | consequência |
|---|---|---|
| arestas totais (estrela, 2 direções) | 1.160 | — |
| arestas do universo com CNPJ | 584 | grão de `Consolidacoes_Por_CNPJ` |
| combinações distintas do grão | 584 | único, sem deduplicação |
| linhas candidatas brutas | 6.030 | — |
| combinações distintas do grão candidato | 5.981 | **49 colisões reais**, contadas |

### Impacto experimental de cobertura

| medida | valor |
|---|---|
| processos candidatos distintos | 5.468 |
| pares (CNPJ, processo) candidatos | 5.487 |
| **candidatos novos** | 5.104 |
| sobreposições com o bloco direto | 383 |
| CNPJs com candidato | 9 |
| CNPJs com candidato novo | 9 |
| CNPJs sem vínculo direto, com candidato | 0 |

### Cenário exploratório: medido por universo (corrigido em 2026-07-26)

A redação anterior desta seção somava `56.827 + 5.104`. As duas parcelas estavam
certas e a soma não tinha referente: 56.827 são **processos distintos** e 5.104
são **pares (CNPJ, processo) novos**. Somar unidades diferentes produz um número
sem grandeza correspondente no domínio. O nome
`cobertura_ampliada_experimental` também foi substituído por
`cenario_exploratorio_relacoes_nao_homologadas` — "cobertura" sugere alcance
efetivo da busca, e o que existe é um cenário sobre relações não homologadas.

Cada universo passa a ser medido em separado, com união dentro do mesmo universo
e **nunca** soma entre universos:

| universo | unidade | direto | acréscimo do cenário | união | incremento |
|---|---|---|---|---|---|
| processos | `cod_processo` distinto | 56.827 | 5.026 | 61.853 | **8,84%** |
| pares | `(cnpj_normalizado, cod_processo)` | 70.433 | 5.104 | 75.537 | **7,25%** |
| linhas | linha do grão exportado | 71.713 | 5.981 | — | — |

Os incrementos **divergem** (8,84% × 7,25%): reportar um só deles como "o
incremento" já seria impreciso. `CONS-18` bloqueia a exportação se alguma dessas
identidades falhar; `AUD-36` procura a soma proibida no texto do Resumo.

Alcance do cenário: 9 de 3.134 CNPJs válidos (0,29%), **todos já com vínculo
direto**. Nenhum dos 373 CNPJs sem vínculo passaria a ter processo — é
**hipótese**, não resultado, e depende de homologação institucional.

### Reconciliação exata dos candidatos

```
6.030 linhas brutas
  −    0 exclusões documentais
  −    0 exclusões estruturais
  −   49 duplicidades exatas no grão
  = 5.981 linhas exportadas
```

Igualdade, não desigualdade: `exportadas <= censo` seria verdadeiro mesmo com
perda por defeito. As 49 são colisões reais na chave de oito componentes,
contadas e não suprimidas por `DISTINCT` no banco (`CONS-15`, reconferido por
`AUD-37`).

## 5. Ligação com o TCC

Cada número [MEDIDO] acima é evidência empírica direta do problema de pesquisa
(qualidade de dados legados × viabilidade de triagem segura). Manter SEMPRE:
query/script, data, população, filtros e versão — sem isso o número não entra
no TCC.
