# Handoff para Codex (continuidade de sessao)

> ⚠️ **CLASSIFICACAO DO AMBIENTE (decisao formal do autor, 2026-07-26).**
> Esta VM e **exclusivamente** ambiente de desenvolvimento, teste, pesquisa,
> demonstracao e **homologacao interna**. **Nao e producao** e **nao emite
> certidoes oficiais**. Onde o texto historico abaixo disser "producao local",
> "deploy de producao" ou equivalente, leia **homologacao interna**. As
> expressoes originais foram preservadas apenas como registro do que se escreveu
> na epoca.


Ultima atualizacao: 2026-07-26. Este arquivo permite que outra ferramenta/agent continue exatamente de onde a sessao parou. O prompt pronto para colar no Codex esta em `PROMPT_CODEX.md` na raiz do projeto.

---

## Sessao 2026-07-26 (noite) — julgamentos, validacao independente e V4

Escopo limitado a oito itens. LEIA `docs/LICOES_VALIDACAO_INDEPENDENTE.md` antes
de mexer no inventario.

### Entregue

1. **Contrato de identificadores opacos** (`inventory/identificadores.ts`):
   `OpaqueIdentifier<K>` com marcas `ProcessoId`, `ProtocoloId`, `SessaoItemId`,
   `JulgamentoId`. Conversao so na fronteira com o driver, e so `int -> texto`.
   Teste arquitetural por AST reprova `Number()`, `parseInt()`, `parseFloat()` e
   `+unario` sobre identificador, com allowlist expressa e duas provas sobre a
   propria varredura.
2. **PROC-10 fechada.** O censo `COUNT_BIG` passou a ser medido na execucao, por
   caminho de consulta distinto (`inventory/censo/censoRepository.ts`). Equacoes
   de reconciliacao BLOQUEANTES (PROC-16/17/18, JULG-09/10). Nenhum numero
   hardcoded.
3. **Abas novas:** `LEIA_ME` (primeira da pasta) e `Metadados_Execucao`.
4. **`Julgamentos_Por_CNPJ`** com 33 colunas.
5. **20 colunas de agregado de julgamento** em `CNPJs_Distintos`.
6. **Resumo** com bloco de julgamentos, reconciliacoes e inventario do join.
7. **`Dicionario_Dados`** de 3 para 16 colunas (procedencia, regra, versao,
   significado da ausencia, confianca, homologacao, restricao).
8. **V4 gerado e auditado** por script externo.

### TIPOS REAIS — conferidos no catalogo, nao suponha

| coluna | tipo SQL | nulo |
|---|---|---|
| `interessado_processo.cod_processo` | `varchar(20)` | NAO |
| `processo.cod` | `varchar(20)` | NAO |
| `processo.cod_protocolo` | `int` | NAO |
| `processo.cod_tipo_processo` | `smallint` | NAO |
| `Resultado_Sessao_Item.cod` | `int` | NAO |
| `Resultado_Sessao_Item_Julgamento.cod` | `int` | NAO |
| `...Julgamento.cod_sessao_item` | `int` | NAO |
| `...Julgamento.cod_julgamento` | `int` | SIM |

**ARMADILHA:** `cod_julgamento` NAO identifica o julgamento, apesar do nome. E
codigo de DOMINIO: 224 valores distintos em 327.095 linhas, 5.202 nulos. O
identificador e `Resultado_Sessao_Item_Julgamento.cod` (unico, 0 repeticoes). A
chave `(cod_sessao_item, cod_julgamento)` colide em 16.383 casos. O proprio
auditor caiu nessa armadilha na primeira execucao.

### Grao de `Julgamentos_Por_CNPJ` (medido antes de escolher)

`cnpj x cod_pessoa x cod_processo x cod_sessao_item x cod_registro_julgamento`

### V4 gerado

`C:\Users\20386\certidao\Inventario_CNPJs_Distintos_eTCM_f83e26d_20260726_155719_V4.xlsx`
(35,19 MB; SHA-256 `6EB9F6D9...F56F`). V3 e V2 **intactos** (hashes reconferidos).

| aba | linhas |
|---|---|
| LEIA_ME | 56 |
| Resumo | 83 |
| CNPJs_Distintos | 3.162 |
| Cadastros_Por_CNPJ | 3.503 |
| Cadastros_Sem_CNPJ | 22.039 |
| Processos_Por_CNPJ | 71.713 |
| Julgamentos_Por_CNPJ | 88.436 |
| CNPJs_Multiplos_Cadastros | 153 |
| Nomes_Multiplos_CNPJs | 24 |
| CNPJs_invalidos | 29 |
| Metadados_Execucao | 85 |
| Dicionario_Dados | 261 |

Reconciliacao (medida pelo auditor, por consulta propria):
`71.762 = 49 + 71.713` (processual) e `88.538 = 102 + 88.436` (julgamentos).

Auditoria independente: **21/22 aprovadas, 0 bloqueios**. A unica atencao sao os
35 registros com transito invertido na fonte.

### Achados de qualidade do dado INSTITUCIONAL (preservados, nunca descartados)

- 35 julgamentos com `data_inicio_transito > data_fim_transito` -> `DADO CONFLITANTE`;
- 2 processos anteriores a 1986 no inventario (40 na fonte) -> `OUTLIER_TEMPORAL`;
- 15 itens de sessao sem processo; 1.336 itens sem julgamento;
- a premissa recebida de "dois registros anteriores a 1986, um em 1982 e um em
  1983" nao se confirma na fonte: sao 40 (1975:1, 1980:1, 1981:3, 1982:5,
  1983:4, 1984:8, 1985:18) contra 6.824 em 1986.

### `cod_tipo_processo` (Fase 4, opcao A)

A coluna existe (`smallint NOT NULL`, 46 valores, 0 nulos) e simplesmente nao era
projetada — saia vazia em 100% das linhas da V3. Agora vem da fonte, com coluna
de status. Mesmo tratamento para as nove colunas de `Cadastros_*` que saiam
vazias: passam a receber `NAO MAPEADO NO ESQUEMA`.

### Commits locais (sem push)

`249ccaa` identificadores opacos · `47734ce` censos independentes ·
`9cb3026` julgamentos · `d9575a7` agregados e abas de contexto ·
`f83e26d` correcao dos achados da auditoria

`npm run check` => **595 testes verdes**; build, `lint:bom`, `lint:ps1`,
preflight e diagnostics OK.

### NAO entregue (sem aba vazia para aparentar conclusao)

`Consolidacoes_Por_CNPJ`, recuperacao de processos via consolidacao,
`Evidencias_Criticas`, `Fontes_Por_CNPJ`, `Pendencias_Qualidade`, graficos finais,
migration 0003, provider assincrono e CU do SQL Server.

---

## Sessao 2026-07-26 (tarde) — bloco processual do inventario de CNPJs (V3)

Escopo deliberadamente limitado a sete itens; nada alem deles foi feito.

### Entregue

1. **Correcao semantica de abas e indicadores.** `cod_pessoa` e um CADASTRO, nao
   uma empresa: os nomes antigos afirmavam identidade que o esquema nao sustenta.
   `CNPJs`->`CNPJs_Distintos`, `Empresas_por_CNPJ`->`Cadastros_Por_CNPJ`,
   `Empresas_sem_CNPJ`->`Cadastros_Sem_CNPJ`,
   `CNPJs_duplicados`->`CNPJs_Multiplos_Cadastros`,
   `Empresas_multiplos_CNPJs`->`Nomes_Multiplos_CNPJs`,
   `Dicionario`->`Dicionario_Dados`. Indicadores idem
   (`total_cadastros_pessoa`, `total_cadastros_com_cnpj_valido`,
   `total_cnpjs_com_multiplos_cadastros`, ...).
2. **Refatoracao modular minima.** Catalogo de abas/colunas em
   `src/server/domain/saneamento/inventory/inventorySheetCatalog.ts`; bloco
   processual em `inventory/processos/{processosAggregator,processosSheetBuilder,processosValidator}.ts`
   — modulos PUROS (sem SQL, sem Excel). O servico virou orquestrador.
3. **Aba `Processos_Por_CNPJ`** com 32 colunas, no grao declarado
   `cnpj x cod_pessoa x cod_processo x tipo_interessado x qualificacao x origem_vinculo`.
   Papeis diferentes no mesmo processo NAO sao deduplicados.
4. **18 colunas de agregado processual** em `CNPJs_Distintos`, distinguindo os
   tres significados do vazio (com resultado / consultado sem resultado / nao
   consultado).
5. **Indicadores processuais no Resumo**, com bloco explicito
   "PENDENTE DA PROXIMA VERSAO".
6. **`Dicionario_Dados`** com grao, vocabulario de ausencia (13 codigos),
   relacionamentos utilizados e regras gerais — 171 linhas.
7. **V3 gerado e validado** (ver abaixo).

### DEFEITO ENCONTRADO E CORRIGIDO — leia antes de mexer no bloco processual

A primeira geracao do V3 saiu com `processos_distintos = 1` para 5.101 linhas.

`etce.interessado_processo.cod_processo` (e `etce.processo.cod`) **NAO e inteiro**:
e identificador TEXTUAL no formato `SS/NNNNNN/AAAA` (sigla, numero, ano). O tipo
declarava `number` e o agregador aplicava `Number()`, que devolvia `NaN` em toda
linha. Como `Set` trata `NaN` como igual a `NaN`, a chave do grao colapsou:
66.625 das 71.726 linhas foram descartadas como "duplicadas" e a contagem de
processos caiu para 1.

O mais grave: **nada falhou**. As doze checagens cruzadas aprovaram, porque todas
comparavam agregado contra detalhe — e ambos estavam igualmente errados.
Checagens novas que teriam pego isso: `PROC-13` (identificador textual valido) e
`PROC-14` (colapso de cardinalidade).

### V3 gerado

`C:\Users\20386\certidao\Inventario_CNPJs_Distintos_eTCM_112914b_20260726_132420_V3.xlsx`
(16,30 MB; SHA-256 `D6DA01D0...AD0C`) + `.MANIFESTO.txt` + `.RELATORIO.md`.
O V2 (`..._85420c0_20260726_094038.*`) **permanece intacto**; o comando agora
recusa sobrescrever artefato existente. A primeira geracao (incorreta) foi
apagada.

| aba | linhas |
|---|---|
| Resumo | 43 |
| CNPJs_Distintos | 3.162 |
| Cadastros_Por_CNPJ | 3.503 |
| Cadastros_Sem_CNPJ | 22.039 |
| Processos_Por_CNPJ | 71.713 |
| CNPJs_Multiplos_Cadastros | 153 |
| Nomes_Multiplos_CNPJs | 24 |
| CNPJs_invalidos | 29 |
| Dicionario_Dados | 171 |

Estados processuais: 2.761 CNPJs com processo localizado; 373 consultados sem
processo; 28 nao consultados (documento com DV invalido).

### Validacao — reconciliacao EXATA com o censo

Auditoria independente do XLSX (script fora do repositorio, recalculando tudo a
partir do arquivo, sem importar nada do exportador): **12/12 checagens OK**.

Diferencas contra a volumetria censitaria (`npm run saneamento:volumetria:cnpjs`,
`COUNT_BIG`), todas verificadas — nenhuma hipotese:

| medida | censo | V3 | explicacao confirmada |
|---|---|---|---|
| vinculos pessoa-processo | 71.762 | 71.713 | 36 linhas de cadastros com DV invalido + 13 linhas identicas nos seis componentes do grao (71.726 + 36 = 71.762) |
| processos distintos | 56.833 | 56.827 | 35 processos dos cadastros invalidos, dos quais 29 tambem tem parte com CNPJ valido -> 6 exclusivos |
| documentos com processo | 2.784 | 2.761 | exatamente os 23 cadastros com DV invalido que possuem vinculo |

### Commits locais (sem push)

- `2728de4` feat: relacionamentos processuais e correcao semantica no inventario de CNPJs
- `112914b` fix: cod_processo e identificador TEXTUAL, nao inteiro

`npm run check` => **585 testes verdes**; `build`, `lint:bom`, `preflight` e
`diagnostics` OK. etcm somente leitura; nenhum CPF selecionado; nenhum
identificador em console, log ou relatorio Markdown.

### O que NAO foi feito (e por que)

Fora do escopo desta rodada, por decisao do autor. **Nenhuma aba vazia foi criada
para aparentar conclusao.**

1. `Julgamentos_Por_CNPJ` e `Consolidacoes_Por_CNPJ` — repositorio ja tem
   `buscarJulgamentos` e `buscarConsolidacoes` prontos e testados.
2. `Evidencias_Criticas`, `Fontes_Por_CNPJ`, `Pendencias_Qualidade` completas.
3. Graficos finais; migration 0003; Lote A assincrono; CU do SQL Server.
4. Recuperacao de vinculo **VIA CONSOLIDACAO**: a coluna existe no grao e nas
   contagens, mas o caminho nao foi implementado — por isso
   `quantidade_vinculos_via_consolidacao` e sempre 0 e a cobertura e declarada
   PARCIAL em toda linha.
5. `PROC-10` (comparacao com o censo) roda como ATENCAO dentro do exportador
   porque o censo nao e consultado na exportacao; a comparacao foi feita
   manualmente nesta sessao (tabela acima). Wire-up do `COUNT_BIG` no fluxo de
   exportacao e o proximo passo natural para fechar essa checagem.
6. `cod_tipo_processo` nao e projetado pela consulta (a descricao vem de
   `etce.tipo_processo`), entao a coluna sai sempre vazia com o motivo declarado.
7. Semantica de `cod_tipo_interessado`, `cod_tipo_qualificacao` e `cod_situacao`
   segue **pendente de homologacao**: os codigos vao crus, prefixados por `COD`.

---

## Sessao 2026-07-21 — Alinhamento a Fundamentacao Teorica do TCC (Capitulo 2)

Ajuste do MVP as exigencias do Capitulo 2 (Fundamentacao Teorica). Regra de certidao `2026.07.15-pj-10` -> **`2026.07.21-pj-11`** (superconjunto na CLASSIFICACAO: logica inalterada; so o contrato de resposta cresceu). Tres frentes:

1. **CNPJ ALFANUMERICO (secao 2.5; IN RFB 2.229/2024)** — `src/server/domain/cnpj.ts` reescrito: valida numerico (14 digitos) E alfanumerico (12 posicoes A-Z/0-9 + 2 DV numericos); DV pelo valor RFB `ASCII-48` (coincide com o digito quando numerico, logo os numericos historicos sao preservados exatamente). Novo `cnpjFormato()` (NUMERICO/ALFANUMERICO). `normalizeCnpj` agora mantem letras (maiusculas) alem de digitos. Exemplo oficial validado no teste: `12.ABC.345/01DE-35` (DV 35). Client (`PublicCertidoes.tsx`) aceita entrada alfanumerica (mascara posicional; `formatCnpjInput`/`isCnpjShapeValid`). Aviso novo quando o CNPJ e alfanumerico (base historica do eTCM nao tem esses registros -> busca por CNPJ e parcial, recomenda nome). **NAO** altera identificadores historicos. Pendencia 12 aberta (homologar data efetiva + provedor RFB).
2. **TRIADE DECISORIA (secoes 2.3/2.8)** — campo novo `decisaoAutomatica`: `EMITIR` (previa liberada), `NAO_EMITIR` (ocorrencia inequivoca: consta processo/irregular), `ABSTER` (dado insuficiente/ambiguo/identidade/CNPJ invalido/trecho descoberto). Derivado das flags existentes (`derivarDecisaoAutomatica`, exportada e testada). Exibido na tela.
3. **ESCOPO DECLARADO (secoes 2.8/2.9)** — campo novo `escopoPesquisa` (finalidade, identificador, universo pesquisado, referencia temporal, fontes NAO cobertas, meio de autenticacao). Renderizado no PDF (bloco "ESCOPO DA PESQUISA") e num `<details>` na tela. Objetivo: "nada consta" nunca sugerir inexistencia absoluta.

`saneamentoRules.ts` mantem `certidaoPj: pj-10` (marcador de alinhamento com a classificacao, que nao mudou). **219 testes verdes** (9 novos: 5 cnpj alfanumerico + 4 triade); `tsc` servidor+cliente limpo. Docs: REGRAS_NEGOCIO 1.2 (secoes 8-10), pendencia 12, DECISOES_TECNICAS D16-D18, DIARIO 2026-07-21. NAO houve build/redeploy nesta sessao (so codigo+testes+docs).

---

## Sessao 2026-07-15 — DECISAO temporal final + emissao forcada p/ teste + documentacao canonica

1. **DECISAO REGISTRADA do autor**: janela MOVEL de 8 anos + corte de MIGRACAO **2018-08-19** (`corte-3`, `pj-10`, `san-4`; env default e `.env` atualizados). TRECHO DESCOBERTO ate 19/08/2026 (janela inicia antes do corte): evidencia positiva no trecho CONTA (ordem de avaliacao corrigida em `avaliarJanelaMovel`); negativa sai como previa com `requerValidacaoManual=true` + aviso "TRECHO DESCOBERTO" (bloqueio total tornaria a modalidade 2 inoperante). Scripts SQL 10/12/15 e profiling sem piso no corte. Validacao real OK; **210 testes verdes**; redeploy 8081.
2. Emissao de PDF **forcada para teste** em toda consulta valida (`podeGerarPdfTeste`), sempre com o disclaimer de MVP.
3. **Documentacao canonica criada** (prompt-mestre do autor): `docs/HANDOFF_AGENTES.md` (LER PRIMEIRO), `CATALOGO_QUERIES.md`, `MAPA_TABELAS_RELACIONAMENTOS.md`, `REGRAS_NEGOCIO.md`, `DATA_PROFILING.md`, `TCC_PROBLEMA_METODO_RESULTADOS.md`, `DIARIO_TECNICO_PROJETO.md`, `ESTRATEGIA_SANEAMENTO.md`, `DECISOES_TECNICAS.md`, `adr/ADR-001`, `INDICE_DOCUMENTACAO.md`. Protocolo de troca de agente Fable <-> GPT-5.6 Sol em vigor.

---

## Sessao 2026-07-14 (tarde, parte 2) — PDF pelos modelos oficiais (006797 x 006520) + validacao RFB

Duas regras novas a pedido do autor, com base nos PDFs reais dos expedientes 006797/2026 (nada consta) e 006520/2026 (com processos):

1. **Modelo do texto/PDF segue a OCORRENCIA** (campo novo `modeloCertidao` na resposta; regra `2026.07.14-pj-8`): nenhuma ocorrencia -> `NADA_CONSTA` (texto CERT-195/2026: "nao ha processo autuado neste Tribunal, tendo como interessada a requerente"); processos localizados sem decisao definitiva irregular na janela -> `SEM_IRREGULAR_TRANSITO_8_ANOS` (texto CERT-199/2026: "nao ha processo de controle externo ... decisao definitiva com resultado irregular ... nos ultimos oito anos"). Irregular/ambiguo/cobertura incompleta -> sem previa (revisao manual, como antes). **Extensao**: cadastro nao localizado na modalidade 2 agora TAMBEM gera previa nada consta (era revisao manual) — exatamente o fluxo institucional do 006797/2026. O PDF (`abrirPdfCertidao`) usa `modeloCertidao` e as redacoes oficiais.
2. **Validacao do CNPJ na Receita Federal** (`src/server/domain/services/cnpjReceitaService.ts`, `2026.07.14-rfb-1`; flag `ENABLE_CNPJ_RECEITA_VALIDATION`, default false; ligada no `.env` local; provedor default BrasilAPI `https://brasilapi.com.br/api/cnpj/v1`, timeout 8s, cache em memoria 12h, User-Agent obrigatorio senao 403): fonte INFORMATIVA — envia somente o CNPJ; compara razao social RFB x informada/base (divergencia = aviso); situacao nao-ativa ou CNPJ nao encontrado marcam `requerValidacaoManual` sem suprimir a previa; indisponibilidade vira aviso e nao derruba a consulta. Bloco `validacaoReceita` na resposta + painel na UI publica. Pendencia 9 atualizada (homologacao institucional segue pendente).

Validacao real (2026-07-14): Associacao Desenvolve no Espectro (CNPJ do caso do expediente 006797 (número na evidência restrita), caso 006797) -> `NADA_CONSTA` + RFB VALIDADO/ATIVA com razao social conferindo; Dorina por CNPJ -> revisao manual (1 processo sem julgamento coberto pela trilha — conservador, correto) com RFB VALIDADO. `npm run check` => **22 suites, 210 testes verdes**; build OK; producao local re-publicada em `http://10.20.1.214:8081/` e `/emissao-certidoes`.

**Parte 3 (mesma tarde, regra `2026.07.14-pj-9`):** a razao social OFICIAL da RFB passa a ser a IMPRESSA na certidao (campo novo `razaoSocialCertidao` na resposta; a digitada e so fallback quando RFB desligada/indisponivel/demo — validado real: digitando "desenvolve espectro", a previa saiu "ASSOCIACAO DESENVOLVE NO ESPECTRO"). O PDF ganhou: rodape com os dados da validacao RFB (razao social, situacao cadastral, data da consulta) e um **DISCLAIMER emoldurado ao final** ("DOCUMENTO GERADO POR MVP (PROVA DE CONCEITO)... nao possui validade oficial"). 210 testes verdes; build e redeploy na 8081 refeitos.

---

## Sessao 2026-07-14 (tarde) — CORRECAO da regra temporal + deploy 8081 + entrega DBA/negocio

**Correcao de regra (prevalece sobre a decisao da manha):** o criterio da modalidade 2 VOLTA a ser a **janela MOVEL de 8 anos** (inicio = consulta - 8 anos; duracao segue em discussao institucional). A data FIXA e outra coisa: **CORTE DE MIGRACAO dos legados = 2016-08-19** (19/08/2016, data da carga migrada; limite de COMPLETUDE da base replicada, nao criterio de certidao). Se o inicio da janela preceder o corte de migracao, a negativa automatica e bloqueada (revisao manual). Motivo: 19/08/2016 e a data de corte da migracao dos sistemas antigos (informacao do autor, 2026-07-14).

### Entregue

| Item | Arquivo |
|---|---|
| Fonte unica reescrita: `JANELA_MOVEL_ANOS=8`, `inicioJanelaMovel/inicioEfetivoJanela/avaliarJanelaMovel` (DENTRO/FORA_DA_JANELA, ANTES_DA_MIGRACAO, TRANSITO_FUTURO, SEM_DATA, DATA_INVALIDA), `janelaCobertaPelaBaseMigrada`, bloco `RegraTemporalAplicada` novo (`2026.07.14-corte-2`) | `src/server/domain/rules/temporalCutoff.ts` |
| env: `CERTIDAO_CNPJ_CUTOFF_DATE` default **2016-08-19** (semantica = corte de migracao); adicionada explicitamente ao `.env` local | `src/server/config/env.ts`, `.env.example`, `.env` |
| Certidao PJ `2026.07.14-pj-7`: classificacao pela janela movel; guarda de completude da migracao; mensagens/avisos com inicio da janela; aviso da camada saneada exige run >= `san-3` | `src/server/domain/services/pjCertidaoService.ts` |
| Saneamento `2026.07.14-san-3`: `dentroDaJanela8Anos` volta a ser movel (`agora` desloca); profiling SQL com `@corte = inicioEfetivoJanela` | `saneamentoRules.ts`, `saneamentoRepository.ts` |
| UI/types: painel "janela movel de N anos desde DD/MM/AAAA" + corte de migracao exibido | `src/client/src/types.ts`, `PublicCertidoes.tsx` |
| Scripts SQL 10/12/15 com `@corte_migracao='2016-08-19'` + `@inicio_janela=DATEADD(year,-8,GETDATE())` (com piso) | `scripts/saneamento/{10,12,15}_*.sql` |
| Testes reescritos: fronteiras da janela com AGORA fixo; mobilidade (2019-01-01 dentro em 2026, fora em 2030); janela pre-migracao bloqueia negativa; **202 testes verdes**, build OK | `pjCertidaoService.test.ts` |
| **Deploy produção local**: `npm run build` + `node dist/server/index.js` no ar em `http://10.20.1.214:8081/` e `/emissao-certidoes` (instancia dev tsx antiga na 8081 foi finalizada); smoke test real na rota publica confirmou `pj-7`/`corte-2` | — |
| **Entrega DBA**: dossie com TODAS as queries (producao A1-A9 + scripts exploratorios 01-16) comentadas query a query, regra temporal explicada e perguntas Q1-Q7 para a reuniao | `docs/entregas/2026-07-14_dba_e_negocio/queries_dba_comentadas.sql` |
| **Entrega negocio**: relatorio DOCX (12 secoes): necessidade da regra de saneamento, matriz de deferimento proposta, analise ordem interna x resolucao (recomendacao em 2 etapas), dono dos dados (controlador/owner/custodiante), 12 aprendizados, riscos, proximos passos | `docs/entregas/2026-07-14_dba_e_negocio/relatorio_analise_negocio_regra_saneamento.docx` |
| Pendencia 1 reescrita (janela movel + confirmacao tecnica do 19/08/2016 com o DBA) | `docs/pendencias-regra-negocio.md` |

### Atencao para proximas sessoes

- Runs antigos da camada saneada (`< 2026.07.14-san-3`) usam criterio temporal anterior — re-executar saneamento antes de confiar.
- `docs/analise-fontes-certidoes.md` foi atualizado em 2026-07-14 para refletir a janela movel de 8 anos, o corte de migracao 2016-08-19, os modelos oficiais por ocorrencia e a validacao RFB com flag. As secoes historicas abaixo sobre corte fixo 19/08/2018 permanecem apenas como registro superado.
- Confirmar com o DBA a evidencia tecnica da data 19/08/2016 (Q1 do dossie).

---

## Sessao 2026-07-14 — corte temporal FIXO 19/08/2018 + matriz de evidencias das fontes institucionais

> **SUPERADO em 2026-07-14 (tarde):** o corte fixo 19/08/2018 desta sessao foi substituido pela janela movel de 8 anos + corte de migracao 19/08/2016 (ver sessao acima).

Duas decisoes novas prevalecem sobre implementacoes anteriores: (1) escopo da 1a fase = **Pessoa Juridica/CNPJ** (nada novo de CPF); (2) o criterio temporal da modalidade 2 deixou de ser janela movel de "ultimos 8 anos" e virou **CORTE FIXO 2018-08-19 (inclusive)**, regra operacional definida com o DBA (coincide com a data da carga migrada dos legados — ver `queries_dba.sql`; fundamento institucional pendente, doc `docs/pendencias-regra-negocio.md` item 1).

### Entregue

| Item | Arquivo |
|---|---|
| Fonte unica do corte (env `CERTIDAO_CNPJ_CUTOFF_DATE`, default 2018-08-19; fronteira inclusive; `avaliarCorteFixo` com SEM_DATA/DATA_INVALIDA; bloco de auditoria `RegraTemporalAplicada`) | `src/server/domain/rules/temporalCutoff.ts` (`2026.07.14-corte-1`), `src/server/config/env.ts`, `.env.example` |
| Motor de certidao com corte fixo: `regraTemporal` na resposta; evidencias renomeadas (`totalProcessosComTransitoDesdeCorte`, `totalIrregularesComTransitoDesdeCorte`) + novo `totalJulgamentosTransitoForaDoCorte` (FORA_DO_CORTE rastreavel, nunca "inexistente"); transito com data futura = inconsistencia -> revisao; avisos explicitos do corte | `src/server/domain/services/pjCertidaoService.ts` (`2026.07.14-pj-6`) |
| Saneamento no corte fixo: `dentroDaJanela8Anos` reimplementada sobre o corte (parametro `agora` nao desloca o corte); metrica de profiling parametrizada com o corte | `saneamentoRules.ts` (`2026.07.14-san-2`), `saneamentoRepository.ts` |
| Scripts SQL exploratorios sem `DATEADD(year,-8,GETDATE())` | `scripts/saneamento/{10,12,15}_*.sql` |
| UI: evidencias com "transito desde 19/08/2018", contagem "fora do corte temporal" e nota do criterio (corte fixo, campo avaliado, versao) | `src/client/src/pages/PublicCertidoes.tsx`, `src/client/src/types.ts` |
| Testes novos: fronteira 18/19/20-08-2018; corte NAO e "hoje - 8 anos" (mesmo resultado com agora=2026/2030/2035); anterior ao corte rastreavel; regra centralizada = 2018-08-19 | `pjCertidaoService.test.ts` (**201 testes verdes**) |
| Matriz de evidencias das fontes primarias (006520/2026, 006797/2026, resumo de certidoes, Portaria 04/2021, questionario Ramon, reuniao Marcelo, queries_dba.sql) + campo temporal + gap analysis | `docs/analise-fontes-certidoes.md` |
| Pendencias de regra NAO validadas (multa/debito/prescricao/recurso etc. => fallback revisao manual; fundamento do corte; fontes nao integradas Texto no Arquivo/Visoes) | `docs/pendencias-regra-negocio.md` |

### Descobertas de negocio relevantes

- **006520/2026** (Fundacao Dorina): pesquisa institucional da UTPA listou **14 processos** e a certidao negativa FOI emitida (existencia de processo nao impede — evidencia de caso real). A CP classificou cada TC pela data do TRANSITO (campo decisivo = `data_fim_transito_julgado`). A INF-615 cita o MROSC ("ultimos 8 anos") — dai a pendencia de alinhamento do texto com o corte fixo.
- **006797/2026**: cenario "sem vinculo localizado" com certidao modalidade 1 emitida — classes/mensagens distintas confirmadas.
- A rotina da UTPA pesquisa tambem em "Consultar Atos/Documentos – Texto no Arquivo" (Relatorios de Auditoria) e no sistema Visoes — fontes NAO integradas ao MVP: toda pesquisa e PARCIAL em relacao a rotina completa (registrado como pendencia 8).
- Minuta da certidao mantem o texto do modelo oficial ("ultimos oito anos") por fidelidade institucional; o aviso tecnico da resposta explicita o corte fixo.

### Comandos

`npm run check` => 21 suites, **201 testes verdes**; `npm run build` OK. Nenhuma escrita em `etcm`; nenhum CNPJ completo/CPF em logs.

### Pendencias novas

Ver `docs/pendencias-regra-negocio.md` (11 itens com responsavel): fundamento/vigencia do corte (Ramon+DBA), multa/debito/quitacao (Ramon), termos ambiguos do dicionario (Ramon), trilha alternativa de transito (DBA), tipos de "competencia administrativa" (Ramon+DBA), dicionario de situacoes (DBA), integracao Texto no Arquivo/Visoes (NTI), validacao Receita (Marcelo+LGPD), consolidacao/replica (DBA), referencia 14x37 da Dorina (Marcelo).

**Git (novidade 2026-07-11, a pedido do autor):** o projeto foi versionado e publicado em `https://github.com/raphaelhendrigo/mvpcertidao.git` (repositorio privado, branch `main`, commit inicial com 150 arquivos). O `.gitignore` exclui `.env`, SQLite, logs, `data/saneamento/` e planilhas `*RESTRITO*`; varredura pre-push confirmou 0 credenciais/salts e 0 CNPJ completo/CPF nos arquivos versionados (o hostname interno do SQL Server consta nos docs — manter o repositorio privado).

---

## Sessao 2026-07-10 (noite) — retomada Fable pos-Codex: termos E/OU/Exceto + inventario Excel de CNPJs

Relatorio completo da retomada em `docs/handoff-fable-retomada-pos-codex.md`. Resumo do que a rodada Codex (tarde) entregou e a retomada validou/completou:

### Entregue pelo Codex (validado nesta retomada)

- **Camadas 7-9 da busca (termos)**: `src/server/domain/saneamento/pessoaJuridicaSearchTerms.ts` (+ teste, `2026.07.10-termos-1`) — operadores **E/OU**, **Exceto** (exclusao controlada), modo **Exato**, termos automaticos derivados do nome (conectores como "PARA"/"P/" descartados, replicando o sistema legado) e bloqueio de termos que parecam CPF/CNPJ. `pjBuscaAmpliadaService.ts` => `2026.07.10-busca-2` (origens multiplas por processo, split principal x substituidas, `coberturaCompleta`, consolidacao Rascunho/Solicitado com confianca media + revisao). `pjCertidaoService.ts` => `2026.07.10-pj-5`; rota publica aceita `opcoesBusca` {modoExato, operadorTermos, termos[], exceto[]}; UI com controles de termos.
- **Inventario Excel RESTRITO de CNPJs x empresas**: `src/server/domain/saneamento/cnpjEmpresaInventoryService.ts` (+ teste) — 8 abas (Resumo, CNPJs, Empresas_por_CNPJ, Empresas_sem_CNPJ, CNPJs_duplicados, Empresas_multiplos_CNPJs, CNPJs_invalidos, Dicionario), ExcelJS streaming, keyset pagination (batch 1000), verificacao de esquema por INFORMATION_SCHEMA, consolidacao de pessoas incorporada, redacao de CPF, validacao pos-geracao do XLSX e do Markdown. Script `scripts/saneamento/exportar-inventario-cnpjs-empresas.ts`, comando `npm run saneamento:export:cnpjs`, dependencia `exceljs@4.4.0`, `.gitignore` protegendo `*RESTRITO*`/`*.xlsx`.

### Execucoes reais desta retomada (real-readonly, 2026-07-10 noite)

- `npm run check` => **21 suites, 197 testes verdes**; `npm run build` OK.
- `npm run validacao:dorina` => **37 processos** (busca simples 36; por camada: CNPJ=6, principal=0, substituidas=0, nome exato=19, nome normalizado=17, abreviacao=1, termos E=37, termos OU=0; 37o = TC/******/1992, origens ABREVIACAO+TERMOS_E).
- `npm run saneamento:export:cnpjs` => planilha `data/saneamento/exports/inventario_cnpjs_empresas_RESTRITO_20260710_185534.xlsx` (3,6 MB) + relatorio MD sanitizado. Totais da replica: **25.542 registros lidos / 25.542 empresas (cod_pessoa) distintas / 3.503 com CNPJ valido / 22.039 sem CNPJ / 3.162 CNPJs distintos / 28 documentos invalidos / 153 CNPJs com multiplos cadastros / 24 agrupamentos com multiplos CNPJs**.
- Auditoria LGPD por regex: 0 CNPJs completos e 0 CPFs em `logs/app.log`, no relatorio da exportacao e no relatorio da Dorina. CNPJ completo existe SOMENTE dentro do XLSX restrito (excecao autorizada para saneamento interno).
- Varredura de metadados (novidade da retomada): outras colunas fisicas com CNPJ alem de `comum.pessoa_juridica.cnpj` => `comum.tControlePessoa_juridica.cnpj` e `SISIS.Certidao.Cnpj` (+ views derivadas e backup Airflow). Registrado como itens 35-38 do checklist DBA — decidir se entram no inventario.

### Pendencias apos a retomada

1. DBA: itens 21-38 do `docs/saneamento/10_checklist_reuniao_dba.md` (consolidacao, replica desatualizada, fontes adicionais de CNPJ, politica para 22 mil empresas sem CNPJ e 153 CNPJs duplicados).
2. Marcelo/UTPA: confirmar 37/TC-004673-1992; validar amostra da planilha de inventario.
3. Ramon: efeito de consolidacao/abreviacao/termos na certidao; homologar dicionario de abreviacoes.
4. Fuzzy controlado: somente se homologado (segue nao implementado).

---

## Sessao 2026-07-10 — busca ampliada: consolidacao de pessoas + abreviacoes (caso 36 x 37)

### Motivacao

O analista de negocios mostrou que, para a Fundacao Dorina Nowill (CNPJ mascarado 60.***.***/****-30), o MVP achava **36** processos (busca por CNPJ + nome completo) e o sistema atual **37**. Causa: cadastro legado grafado "FUNDACAO DORINA NOWILL **P/** CEGOS" (cod_pessoa 445021) — o LIKE pelo nome completo com "PARA" nao o alcanca; o sistema legado busca por TERMOS (E/Ou/Exceto), entao "para" nem participa da consulta dele. Alem disso, o eTCM tem o sistema interno "Consolidacao de Registros de Pessoas" (tela `Consolidacao_Cod_Pessoa.aspx`, analisada em `docs/saneamento/13_analise_codigo_legado_consolidacao_pessoas.md`).

### Entregue

| Item | Arquivo |
|---|---|
| Dicionario versionado de abreviacoes (`2026.07.10-abrev-1`, "PARA"<->"P/", LTDA, CIA, FUND...) | `src/server/domain/saneamento/nameAbbreviationDictionary.ts` |
| Normalizador de nomes PJ (acentos/pontuacao/S.A./variantes/comparacao explicavel) | `src/server/domain/saneamento/pessoaJuridicaNameNormalizer.ts` (+ `.test.ts`) |
| Repositorio de consolidacao (somente leitura, descoberta por metadados + whitelist + fallback) | `src/server/domain/saneamento/pessoaConsolidationRepository.ts` |
| SQL exploratorio de metadados | `scripts/saneamento/16_descoberta_consolidacao_pessoas.sql` |
| Busca em camadas com explicabilidade (`2026.07.10-busca-1`) | `src/server/domain/services/pjBuscaAmpliadaService.ts` (+ `.test.ts`) |
| Variantes de nome no LIKE + cadastros via consolidacao + demo Dorina | `src/server/domain/repositories/cnpjRepository.ts`, `demoDorina.ts` |
| API com `buscaAmpliada` (totais por origem, avisos, revisao manual); regra PJ `2026.07.10-pj-4` | `src/server/domain/services/pjCertidaoService.ts`, `src/client/src/types.ts` |
| Painel de explicabilidade na UI publica | `src/client/src/pages/PublicCertidoes.tsx` |
| Script + relatorio de validacao (`npm run validacao:dorina`) | `scripts/validacao-dorina.ts`, `data/saneamento/reports/validacao_fundacao_dorina_nowill.md` |
| Docs da descoberta e do legado | `docs/saneamento/12_*.md`, `docs/saneamento/13_*.md`; checklist DBA itens 21-34 |

### Resultado da validacao REAL (2026-07-10, real-readonly)

**37 processos unicos atingidos** (busca simples = 36). 37o processo: **TC/******/1992**, origem ABREVIACAO, cadastro "FUNDACAO DORINA NOWILL P/ CEGOS" (cod_pessoa 445021), confianca media, revisao manual. Por camada: CNPJ=6, consolidacao=0, nome exato=19, nome normalizado=12, abreviacao=1.

Consolidacao real: tabelas localizadas por metadados (`comum.tConsolidacaoPessoa` com `cod_pessoa_principal`/`cod_status`; `comum.tConsolidacaoPessoaItem` com `cod_ConsolidacaoPessoa`/`cod_pessoa_substituido`; `comum.tStatusConsolidacaoPessoa`), MAS a replica tem 9 grupos (todos "Rascunho", 580 itens) e **nao contem o grupo da Dorina** ("Solicitado", criado apos o clone) — por isso consolidacao=0 neste caso. Pedir atualizacao da replica ao DBA.

### Regras de seguranca mantidas

Match por abreviacao NUNCA decide sozinho (sempre revisao manual, confianca media). Fuzzy nao implementado (sem biblioteca segura no projeto). Nenhuma escrita em etcm; identificadores descobertos passam por whitelist `^[A-Za-z0-9_]+$`; valores parametrizados; CNPJ nunca em claro em logs/relatorios (auditado por regex no script de validacao e por teste da rota).

### Comandos e resultados

`npm run check` => 17 suites, **154 testes verdes**. `npm run build` OK. `npm run validacao:dorina` => meta 37 ATINGIDA em mock E em real-readonly.

### Pendencias novas

1. DBA: itens 21-34 de `docs/saneamento/10_checklist_reuniao_dba.md` (oficialidade das tabelas de consolidacao, semantica dos status, efeito do processamento sobre `interessado_processo`, atualizacao da replica).
2. Marcelo/UTPA: confirmar que TC/******/1992 e o 37o processo do sistema atual e que 37 e a referencia oficial.
3. Ramon: decidir se consolidacao/abreviacao afetam o texto da certidao ou so a pesquisa; validar o dicionario de abreviacoes.
4. Fase posterior: busca por termos com operadores E/Exceto (padrao do legado); fuzzy controlado somente se homologado.

---

## Sessao 2026-07-07 — frente de saneamento da base historica

Entregue a frente completa de saneamento (fase 0 e 1 do plano): profiling somente leitura, saneamento logico local versionado por run, exports/relatorios mascarados, rotas admin, UI, aprendizado local e feature flag na certidao. **Handoff completo e detalhado em `docs/saneamento/11_handoff_saneamento.md`** (arquivos criados/modificados, comandos, resultados, riscos, pendencias). Resumo:

- `npm run check` => 121 testes verdes; `npm run build` OK.
- Pipeline validado em mock (50 entidades) E em dry-run real contra a replica (40 entidades, 0 erros; ja detectou 8/20 CNPJs duplicados e 29 aliases PJ-como-PF).
- Nenhuma escrita em `etcm`; nenhum CNPJ/CPF em claro nos artefatos (auditado por regex).
- Flags novas no `.env.example` (`ENABLE_SANEAMENTO_LAYER`, `SANEAMENTO_*`); tudo default off/dry-run.
- Correcao de infraestrutura: `LocalSqlite.transaction()` + `persist()` destruia transacao (export do sql.js fecha/reabre o banco); novo `runMany()` atomico.

---

## Sessao 2026-07-06 — busca por nome/razao social na certidao PJ

---

## Sessao 2026-07-06 — busca por nome/razao social na certidao PJ

### Motivacao (feedback de campo)

Marcelo Barbieri (UTPA) testou a Fundacao Dorina Nowill (CNPJ CNPJ da fundação (caso-controle; número na evidência restrita)): o MVP achou 6 processos por CNPJ, mas o expediente 006520/2026 localizou 14 — o eTCM busca tambem por nome, porque cadastros antigos ("nao validados") nao tem CNPJ preenchido. Raphael decidiu adicionar busca por nome (somente nome, somente CNPJ ou ambos).

### Descoberta importante na base real (verificada em 2026-07-06)

- `comum.pessoa` tem `nome varchar(255)`; `comum.pessoa_juridica` tem `cnpj varchar(16)` e `razao_social varchar(255)`.
- Os cadastros legados da Fundacao (cod_pessoa 328057, 328058, 445021) estao com `pessoa.cod_tipo = 27` ("Fisica"!) e linha em `comum.pessoa_fisica` com `cpf NULL` — lixo de migracao. Por isso a exclusao de homonimos PF na busca por nome so descarta quem tem CPF preenchido.
- Validacao real: por CNPJ = 1 cadastro/6 processos; por nome "Fundacao Dorina Nowill" = 4 cadastros (3 sem CNPJ)/37 processos, superconjunto dos 14 do expediente. O cadastro "FUNDACAO DORINA NOWILL P/ CEGOS" so aparece com nome parcial (abreviacao "P/"), dai o aviso de grafia.

### Arquivos modificados

| Arquivo | Mudanca |
|---|---|
| `src/server/domain/repositories/cnpjRepository.ts` | `PjBuscaChaves {cnpj, nome}`; `getCnpjCadastro` resolve cod_pessoa por CNPJ e/ou nome (LIKE com `COLLATE Latin1_General_CI_AI`, escape de curingas, exclusao de PF com CPF); demais consultas recebem lista de cod_pessoa resolvida via `VALUES (@cp0)...` (a versao com CTE repetido estourava o timeout de 30s); `getPjAggregate(chaves)` novo; `getCnpjAggregate(cnpj)` mantido como wrapper para o servico interno; demo por nome via `demoCnpjFromNome` |
| `src/server/domain/services/pjCertidaoService.ts` | Versao `2026.07.06-pj-3`; criterio CNPJ/NOME/CNPJ_NOME; classes `PJ_CADASTRO_NAO_LOCALIZADO` (ex `PJ_CNPJ_NAO_LOCALIZADO`) e `PJ_PARAMETRO_BUSCA_INVALIDO` novas; nome minimo 5 chars; avisos de grafia/homonimos e de cadastros sem CNPJ; certidao sem clausula de CNPJ quando busca so por nome; `evidenciasAgregadas.totalCadastrosSemCnpj` |
| `src/server/routes/publicCertidaoRoutes.ts` | Body aceita `cnpj?`, `nome?`, `razaoSocial?`; acao de auditoria vira `consulta_publica_certidao_pj:<modalidade>:<criterio>`; nome NUNCA vai para log (testado) |
| `src/client/src/types.ts` | `PjCertidaoResponse` com `criterioBusca`, `nomeBuscado`, `cnpjMascarado` nullable, novas classes |
| `src/client/src/pages/PublicCertidoes.tsx` | Radio "Buscar por" (CNPJ + Nome recomendado / Somente CNPJ / Somente Nome); campo razao social vira chave de busca quando criterio inclui nome; metadados do resultado mostram criterio/nome; PDF sem CNPJ quando ausente |
| `src/server/domain/services/pjCertidaoService.test.ts` e `src/server/routes/publicCertidaoRoutes.test.ts` | Novos cenarios (criterios, nome curto, sem chave, nome fora da auditoria); classe renomeada |

`npm run check` => 81 testes passando. Historico de `query_history` mantem a classe antiga `PJ_CNPJ_NAO_LOCALIZADO` em linhas pre-2026-07-06 (renomeada so daqui pra frente).

### Pendencias novas desta sessao

1. Testar a UI manualmente (`npm run dev`) e revalidar com Marcelo (Dorina Nowill) e Ramon (CNPJ do caso-controle com processos (número na evidência restrita)).
2. Decidir se a rota interna `/api/cnpj/:cnpj` (cnpjClassificationService) tambem ganha busca por nome.
3. Levar ao NTI a correcao em lote dos cadastros legados (cod_tipo 27 com cpf NULL que sao PJs).
4. Se a varredura LIKE degradar, avaliar com NTI indice/coluna computada na replica.
5. Exibir a lista dos numeros de processo (nao so o contador) para apoiar a validacao manual da UTPA — decisao de produto pendente.

---

# Sessão 2026-12-08 — automação com conferência humana

## Estado

Branch `feat/saneamento-assistido-curadoria`. Alterações preexistentes da UI foram preservadas. Nenhum commit ou push foi feito.

## Entregue nesta rodada

- P0-1: a busca PJ por CNPJ reúne os nomes dos cadastros associados à raiz e, quando habilitada, a razão social da RFB. A consulta cobre no máximo 50 nomes; ausência ou truncamento de nomes e processos localizados somente por nome encaminham para abstenção/conferência humana.
- Para CNPJ anônimo, a rota não devolve minuta, razão social RFB nem detalhes/processos. A nova rota `POST /api/certidoes/pj/consulta-interna`, protegida por RBAC, alimenta a tela de consulta autenticada com prévia e motivos para revisão.
- O painel autenticado mostra origem do vínculo, relator, localização atual e data da última tramitação. Também lista até 100 pedidos de certidão anteriores; resultado do pedido fica explicitamente “não disponível na réplica”, sem usá-lo para filtrar achados atuais.
- Guarda de PDF de teste: somente quando existe prévia e a decisão é `EMITIR`.
- Acentuação aplicada na prévia, aviso MVP, títulos e mensagens principais; teste sintético garante “não”. P0-2 segue parcial, porque o texto original recebido foi truncado.
- Regra PJ e versão de risco atualizadas. Nenhuma regra temporal foi mudada; nenhuma migration foi executada.

## Validação

- `npm run lint:bom`: OK (599 arquivos).
- `npm run lint:ps1`: OK (14 arquivos).
- `npm run check`: a execução mais recente sob carga teve 1.587 passaram, 19 ignorados e 9 falharam (três falhas conhecidas em `src/server/routes/emissaoRoutes.test.ts` e seis timeouts/hook). A execução imediatamente anterior teve 1.611 aprovados e 4 falhas; a linha de base tinha 1.607 aprovados e 6 falhas. Os testes diretamente afetados passaram em execução direcionada.
- SQL read-only: as consultas novas de contexto e pedidos anteriores foram compiladas/executadas com chaves sintéticas inexistentes; sem escrita.
- Commit solicitado pelo autor apesar do `npm run check` não estar verde; as falhas de emissão e timeouts permanecem pendentes.

## Pendências

1. Revisar avisos/motivos históricos não acentuados. O escopo do P0-2 recebido termina truncado; não inventar requisitos ausentes.
2. Aguardar confirmação negocial sobre processos administrativos e efeito de certidão negativa anterior; até lá, não alterar esses critérios.
3. Resolver/revalidar o check completo; fazer revisão LGPD, DBA/performance e regressão antes dos commits separados.
4. Manter CNPJ real e relatórios detalhados exclusivamente em `data/` ignorada.

## Comando de retomada

```powershell
cd C:\Users\20386\certidao\mvp-certidoes-etcm
git status --short --branch
Get-Content AGENTS.md
Get-Content docs/MELHORIAS_TEAMS_2026-11.md
npm run check
```

---

## Sessao 2026-07-02 (historico)

## Contexto em uma frase

MVP interno (Fastify + React + TS) de triagem preliminar de CNPJs sobre a base replicada `etcm` (SQL Server 2022, `SQL2022-4`, somente leitura), parte de TCC do MBA USP em Ciencia de Dados; NAO emite certidao — classifica em filas com evidencias e exige validacao humana.

## O que foi lido nesta sessao

- `deep-research-report.md` (benchmark de tribunais, 12 recomendacoes praticas, riscos LGPD, checklist juridico).
- `README.md`, `package.json`, `.env.example`.
- Backend: `sqlServer.ts`, `cnpjRepository.ts`, `riskRules.ts` (+ teste), `cnpjClassificationService.ts`, `dataQualityService.ts`, `internalReportService.ts`, `adminRoutes.ts`, `migrations.ts` (via grep).

## O que foi alterado nesta sessao

### Arquivos criados

| Arquivo | Conteudo |
|---|---|
| `src/server/domain/rules/julgamentoDicionario.ts` | Dicionario versionado (`2026.07.02-dic-1`) de termos de julgamento: alerta_forte, ambiguo, favoravel, previdenciario_pessoal; helpers `matchesAnyTermo`, `normalizeJulgamentoText`, `sqlLikeAnyTermo` (com whitelist anti-injecao) |
| `src/server/domain/rules/julgamentoDicionario.test.ts` | 5 testes: versao/categorias, nao-regressao dos termos, normalizacao, equivalencia do SQL gerado, bloqueio de caracteres perigosos |
| `src/server/domain/rules/casosProva.test.ts` | 9 testes: os 8 casos curados da rec. 11 do relatorio + precedencia de alerta sobre favoravel |
| `docs/diagnostico-repositorio.md` | Stack, arquivos, lacunas, riscos, plano por etapas |
| `docs/backlog-pesquisa-para-mvp.md` | 24 aprendizados do relatorio rastreados (aplicacao, prioridade, tipo, status) |
| `docs/arquitetura-mvp.md` | Camadas, trilha `cod_protocolo`, versionamento, resiliencia, indices sugeridos |
| `docs/lgpd-e-seguranca.md` | Finalidade, base legal, dados tratados, controles, checklist operacional |
| `docs/guia-validacao-com-ramon.md` | Checklist juridico, dicionario a homologar, roteiro demo, rodada com dados reais |
| `docs/handoff-codex.md` | Este arquivo |

### Arquivos modificados

| Arquivo | Mudanca |
|---|---|
| `src/server/domain/rules/riskRules.ts` | Tokens hardcoded substituidos por imports do dicionario (comportamento identico; `RULE_VERSION` mantida em `2026.06.30-mvp-1`) |
| `src/server/domain/repositories/cnpjRepository.ts` | Clausulas LIKE do SQL geradas por `sqlLikeAnyTermo` a partir do dicionario; regexes do modo demo trocadas por `matchesAnyTermo` |
| `src/server/routes/adminRoutes.ts` | `GET /api/admin/rules` agora expoe `julgamentoDicionario` e `julgamentoDicionarioVersion` |
| `README.md` | Secao de dicionario versionado, casos de prova e indice da pasta docs/ |

## Comandos executados

```powershell
npm run check   # tsc server + tsc client + vitest => 33 testes, todos passando
```

Nao foi executada nenhuma query contra o banco real nesta sessao (sem credencial no ambiente). Nenhum pacote foi instalado. Nao ha git no diretorio (`git status` falha: not a repository).

## Erros encontrados

Nenhum. Typecheck e testes passaram na primeira execucao apos as mudancas.

## Decisoes tecnicas e justificativas

1. `RULE_VERSION` NAO foi incrementada: a semantica das regras nao mudou, apenas a origem dos termos; o dicionario tem versao propria. `rule_versions` no SQLite usa `INSERT OR IGNORE`, entao um bump futuro e seguro.
2. `sqlLikeAnyTermo` interpola constantes internas no SQL (nao entrada de usuario) e valida termos com `/^[A-Z0-9 /]+$/` e coluna com `/^[A-Za-z_][A-Za-z0-9_.]*$/` — qualquer edicao futura do dicionario com caractere perigoso lanca erro em tempo de import (coberto por teste).
3. No modo demo, os termos favoraveis do dicionario (APROVAD etc.) substituiram regex mais frouxa (APROV|ACOLH|...) sem mudanca de comportamento, pois a unica string demo favoravel e "Aprovado com transito em julgado".

## Pendencias (em ordem de prioridade)

1. **Validacao institucional**: rodar `docs/guia-validacao-com-ramon.md` com Ramon/CP; homologar dicionario e criterios; registrar nova versao se houver ajuste.
2. **Credencial real**: obter login SQL de leitura, rodar `npm run preflight`, conferir nomes reais de tabelas/colunas com `VIEW DEFINITION` (a trilha e hipotese tecnica).
3. **Metricas**: amostra curada real para falso positivo/negativo (backlog item 23).
4. **Fontes complementares**: integrar `SIS.Divida*`, `SIS.Certidao`, `etce.multa(s)` como evidencias de debito (nao iniciado).
5. **git init** + commit inicial (decisao do autor; conferir `.gitignore` cobre `.env`, `data/`, `logs/`).
6. Tela administrativa de usuarios; backup de `data/app.sqlite` e `logs/app.log`.

## Proximos passos exatos para continuar

1. Ler `docs/backlog-pesquisa-para-mvp.md` — itens `Pendente` sao o trabalho restante.
2. Se for calibrar regras: editar `julgamentoDicionario.ts` (nova versao) e/ou `riskRules.ts` (bump `RULE_VERSION`), rodar `npm run check`; `casosProva.test.ts` deve ser atualizado conscientemente se a semantica mudar.
3. Se for integrar SIS.Divida: criar funcoes novas em `cnpjRepository.ts` seguindo o padrao `executeReadOnlyQuery` + `bindCnpj`, tratar tabelas como hipotese (checar existencia via `INFORMATION_SCHEMA` antes), somar evidencias no `buildAutomaticFlow`.
4. Como testar sem banco: `.env` com `ENABLE_MOCK_DATA=true`, `npm run db:setup`, `npm run dev`, login admin, consultar CNPJs com sufixos do roteiro em `docs/guia-validacao-com-ramon.md` secao 3.
