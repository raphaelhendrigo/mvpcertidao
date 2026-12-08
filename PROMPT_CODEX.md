# RETOMADA MAIS RECENTE — 2026-12-08

Você continua em `C:\Users\20386\certidao\mvp-certidoes-etcm`, branch `feat/saneamento-assistido-curadoria`. Leia `AGENTS.md`, a atualização no topo de `docs/HANDOFF_AGENTES.md`, `docs/MELHORIAS_TEAMS_2026-11.md` e a sessão mais recente no topo de `docs/handoff-codex.md` antes de agir.

O autor aprovou seguir o backlog em 2026-12-08. P0-1 está implementado, sem commit: busca combinada por CNPJ, nomes do cadastro e razão social da RFB quando habilitada; ausência/incompletude de nomes ou achados somente por nome exigem abstenção e conferência humana. CNPJ anônimo não recebe minuta nem detalhes; a rota `POST /api/certidoes/pj/consulta-interna`, protegida por RBAC, alimenta a tela autenticada com prévia e motivos. A tela também mostra origem, relator, localização, tramitação e pedidos prévios (resultado não disponível na réplica). A guarda de PDF de teste exige prévia e `EMITIR`. P0-2 está parcial; o pedido recebido ficou truncado e não se deve inventar os critérios restantes.

As alterações já existentes em `PublicCertidoes.tsx` e `public-certidoes.css` são do usuário e precisam ser preservadas. A réplica `etcm` é read-only; CNPJ real e relatórios com dados reais ficam somente em `data/` ignorada. Não execute migrations, não envie push, não altere regras de competência administrativa nem filtre com base em pedidos anteriores sem confirmação formal.

Validação desta rodada: `lint:bom` e `lint:ps1` passaram; a última execução de `npm run check`, sob carga, teve 1.587 testes passando, 19 ignorados e nove falhas (três conhecidas em `emissaoRoutes.test.ts` e seis timeouts/hook). A execução anterior teve 1.611 aprovados e quatro falhas; a linha de base tinha 1.607 aprovados e seis falhas. O autor solicitou e autorizou o commit apesar desse estado. Corrigir emissão e estabilizar timeouts permanece pendente. Nenhuma migration foi executada.

Próximos passos: fechar P0-2 somente com escopo recebido, revisar textos antigos; resolver/revalidar o check; atualizar o plano e fazer commits separados por item apenas quando o gate passar. Ao fim, manter handoffs atualizados.

---

# Prompt histórico para o Codex (copie tudo abaixo da linha)

---

Voce esta continuando o desenvolvimento do **MVP de certidoes do TCM-SP** (Fastify + React + TypeScript, SQL Server somente leitura na base replicada `etcm`, host `SQL2022-4`, Windows Auth via msnodesqlv8). O projeto agora TEM git: remoto https://github.com/raphaelhendrigo/mvpcertidao.git (privado), branch main. NUNCA versionar .env, SQLite, logs ou planilhas RESTRITO (ver .gitignore). Leia primeiro `docs/handoff-codex.md` (comece pela secao "Sessao 2026-07-14 (tarde)") e depois `docs/handoff-fable-retomada-pos-codex.md` e `docs/saneamento/11_handoff_saneamento.md` para o estado atual completo.

## NOVIDADE MAIS RECENTE (2026-07-26, noite): julgamentos + validacao independente (V4)

**LEIA `docs/LICOES_VALIDACAO_INDEPENDENTE.md` antes de tocar no inventario.**

O inventario ganhou o bloco de julgamentos e um regime de validacao independente. Abas agora sao doze, com `LEIA_ME` primeiro e `Metadados_Execucao` antes do dicionario. `Julgamentos_Por_CNPJ` (33 colunas) tem grao `cnpj x cod_pessoa x cod_processo x cod_sessao_item x cod_registro_julgamento`, escolhido depois de medir as cardinalidades. `CNPJs_Distintos` ganhou 20 colunas de agregado de julgamento; `Dicionario_Dados` passou de 3 para 16 colunas.

**TIPOS REAIS (conferidos no catalogo — nao suponha):** `interessado_processo.cod_processo` e `processo.cod` sao `varchar(20)`; `cod_protocolo`, `Resultado_Sessao_Item.cod`, `Resultado_Sessao_Item_Julgamento.cod` e `cod_sessao_item` sao `int`; `cod_tipo_processo` e `smallint NOT NULL`. Todos entram no codigo como identificadores OPACOS (texto marcado, `OpaqueIdentifier<K>`): ser int no banco nao os torna quantidade. Um teste arquitetural por AST reprova `Number()`, `parseInt()`, `parseFloat()` e `+unario` sobre identificador.

**ARMADILHA CRITICA:** `cod_julgamento` NAO identifica o julgamento, apesar do nome — e codigo de DOMINIO (224 valores em 327.095 linhas, 5.202 nulos). O identificador e `Resultado_Sessao_Item_Julgamento.cod`. A chave `(cod_sessao_item, cod_julgamento)` colide 16.383 vezes. O proprio auditor independente caiu nessa armadilha na primeira execucao e acusou falso positivo.

**REGIME DE VALIDACAO:** as checagens internas comparam agregado contra detalhe, ambos do mesmo pipeline — ja se provou insuficiente. Agora os censos `COUNT_BIG` sao medidos na execucao por caminho de consulta distinto, as equacoes de reconciliacao sao BLOQUEANTES (`censo_bruto = excluidas + elegiveis`; `elegiveis = duplicidades + exportadas`), e existe auditor externo versionado: `npm run inventario:auditar:v4 -- --arquivo "<xlsx>"`, que nao importa nada do exportador.

V4 gerado no commit `f83e26d`: 71.713 linhas processuais, 56.827 processos distintos, 88.436 linhas de julgamento, 46.634 julgamentos distintos, 35.958 itens de sessao, 2.226 CNPJs com julgamento, 35.117 registros com transito. Auditoria independente 21/22, 0 bloqueios. **595 testes verdes.** NAO entregue: `Consolidacoes_Por_CNPJ`, recuperacao via consolidacao, `Evidencias_Criticas`, `Fontes_Por_CNPJ`, `Pendencias_Qualidade`, graficos, migration 0003, provider assincrono e CU.

## NOVIDADE (2026-07-26, tarde): bloco processual do inventario de CNPJs (V3)

Leia a secao **"Sessao 2026-07-26 (tarde)"** de `docs/handoff-codex.md` antes de tocar no inventario.

O exportador restrito foi modularizado e ganhou o bloco processual. Abas renomeadas por correcao semantica (`cod_pessoa` e CADASTRO, nao empresa): `CNPJs`->`CNPJs_Distintos`, `Empresas_por_CNPJ`->`Cadastros_Por_CNPJ`, `Empresas_sem_CNPJ`->`Cadastros_Sem_CNPJ`, `CNPJs_duplicados`->`CNPJs_Multiplos_Cadastros`, `Empresas_multiplos_CNPJs`->`Nomes_Multiplos_CNPJs`, `Dicionario`->`Dicionario_Dados`; indicadores idem. Novos modulos PUROS em `src/server/domain/saneamento/inventory/` (catalogo de abas/colunas + `processos/{Aggregator,SheetBuilder,Validator}`). Nova aba `Processos_Por_CNPJ` (32 colunas) no grao `cnpj x cod_pessoa x cod_processo x tipo_interessado x qualificacao x origem_vinculo` — papeis diferentes no mesmo processo NAO sao deduplicados — e 18 colunas de agregado em `CNPJs_Distintos`. Comando: `npm run saneamento:export:cnpjs:completo -- --rotulo V3` (recusa sobrescrever artefato existente).

**ARMADILHA CONFIRMADA EM PRODUCAO — nao repita:** `etce.interessado_processo.cod_processo` e `etce.processo.cod` **NAO sao inteiros**; sao identificadores TEXTUAIS `SS/NNNNNN/AAAA`. Aplicar `Number()` gera `NaN` em toda linha e, como `Set` trata `NaN` como igual a `NaN`, a contagem de processos distintos colapsa para 1 **sem lancar erro e com todas as checagens cruzadas aprovando** (elas comparam agregado contra detalhe, e ambos ficam igualmente errados). Existem agora `PROC-13` (identificador valido) e `PROC-14` (colapso de cardinalidade) para pegar isso.

V3 gerado e validado (commit `112914b`): 71.713 linhas processuais, 56.827 processos distintos, 2.761 CNPJs com processo, 373 sem, 28 nao consultados. Reconciliacao EXATA com a volumetria censitaria (71.762 = 71.726 + 36; 2.784 = 2.761 + 23). **585 testes verdes.** NAO entregue nesta rodada, e sem aba vazia para aparentar conclusao: `Julgamentos_Por_CNPJ`, `Consolidacoes_Por_CNPJ`, `Evidencias_Criticas`, `Fontes_Por_CNPJ`, `Pendencias_Qualidade`, graficos e recuperacao de vinculo VIA CONSOLIDACAO.

## NOVIDADE (2026-07-21): alinhamento a Fundamentacao Teorica do TCC

**LEIA PRIMEIRO `docs/HANDOFF_AGENTES.md`** e a secao 2026-07-21 de `docs/handoff-codex.md`. Regra de certidao agora **`2026.07.21-pj-11`** (superconjunto de `pj-10` na CLASSIFICACAO — logica inalterada). Tres ajustes ao Capitulo 2 (Fundamentacao Teorica):
1. **CNPJ alfanumerico** (secao 2.5; IN RFB 2.229/2024): `domain/cnpj.ts` valida numerico E alfanumerico (12 A-Z/0-9 + 2 DV numericos; DV `ASCII-48`), `cnpjFormato()`; numericos historicos preservados; client aceita entrada alfanumerica; aviso quando novo formato. Pendencia 12.
2. **Triade decisoria** `decisaoAutomatica` (EMITIR/NAO_EMITIR/ABSTER) — secoes 2.3/2.8; derivada das flags; exibida na tela.
3. **Escopo declarado** `escopoPesquisa` (finalidade, identificador, universo, referencia temporal, fontes NAO cobertas, autenticacao) — secoes 2.8/2.9; no PDF e na tela.
`saneamentoRules.ts` mantem `certidaoPj: pj-10` (classificacao inalterada). **219 testes verdes**; tsc limpo. Docs: REGRAS_NEGOCIO 1.2 (secoes 8-10), pendencia 12, DECISOES_TECNICAS D16-D18, DIARIO. Sem build/redeploy nesta sessao.

## NOVIDADE (2026-07-15): REGRA TEMPORAL DECIDIDA + documentacao canonica

**LEIA PRIMEIRO `docs/HANDOFF_AGENTES.md`** (estado consolidado; protocolo de troca de agente). Regra temporal DECIDIDA pelo autor (`corte-3`/`pj-10`/`san-4`): janela MOVEL de 8 anos + corte de MIGRACAO **2018-08-19**; trecho descoberto ate 19/08/2026 (evidencia positiva conta; negativa = previa com revisao manual obrigatoria). Emissao de PDF forcavel para teste com disclaimer de MVP. Documentacao canonica em `docs/` (CATALOGO_QUERIES, MAPA_TABELAS, REGRAS_NEGOCIO, DATA_PROFILING, TCC, DIARIO, DECISOES, ADR-001, INDICE). 210 testes verdes; app no ar na 8081.

## Sessao anterior (2026-07-14 tarde, parte 2): PDF pelos modelos oficiais + validacao RFB

Regra `2026.07.14-pj-9`: o texto/PDF da previa segue a OCORRENCIA (campo `modeloCertidao`): sem ocorrencia -> NADA_CONSTA (modelo CERT-195/2026 do 006797/2026; inclusive na modalidade 2 com cadastro nao localizado, que deixou de ir para revisao); com processos sem irregular definitivo na janela -> SEM_IRREGULAR_TRANSITO_8_ANOS (modelo CERT-199/2026 do 006520/2026). Validacao de CNPJ nos dados publicos da RFB via `cnpjReceitaService` (flag `ENABLE_CNPJ_RECEITA_VALIDATION`, BrasilAPI, informativa, cache 12h, exige User-Agent); a razao social OFICIAL da RFB e a impressa na certidao (`razaoSocialCertidao`; digitada = fallback). PDF com dados da validacao RFB no rodape e DISCLAIMER de MVP emoldurado ao final. **210 testes verdes**, build OK, app re-publicado na 8081. Pendencia 9 atualizada (homologacao institucional do provedor pendente).

## Sessao anterior (2026-07-14 tarde): regra temporal corrigida + app no ar na 8081 + entregas DBA/negocio

A regra temporal da modalidade 2 foi CORRIGIDA: criterio = **janela MOVEL de 8 anos** (consulta - 8 anos; duracao em discussao institucional) e **corte de MIGRACAO fixo em 2016-08-19** (data da carga migrada dos legados; limite de COMPLETUDE da base, nao criterio — se a janela preceder o corte, negativa vai para revisao). Fonte unica `temporalCutoff.ts` (`2026.07.14-corte-2`), certidao `pj-7`, saneamento `san-3`, env `CERTIDAO_CNPJ_CUTOFF_DATE=2016-08-19`. **202 testes verdes**, build OK, produção local no ar em `http://10.20.1.214:8081/` e `/emissao-certidoes` (node dist/server/index.js). Entregas em `docs/entregas/2026-07-14_dba_e_negocio/`: `queries_dba_comentadas.sql` (todas as queries comentadas + perguntas Q1-Q7 ao DBA) e `relatorio_analise_negocio_regra_saneamento.docx` (regra de saneamento: necessidade, deferimento, ordem interna x resolucao, dono dos dados, aprendizados). ATENCAO: runs saneados < `san-3` usam criterio antigo. `docs/analise-fontes-certidoes.md` ja foi atualizado para a regra vigente.

## Novidade da retomada 2026-07-10 (noite): termos E/OU/Exceto + inventario Excel RESTRITO

A busca ampliada esta na versao `2026.07.10-busca-2` (certidao `pj-5`): camadas CNPJ -> consolidacao (principal + substituidas) -> nome exato/normalizado -> abreviacoes -> TERMOS com operadores E/OU/Exceto e modo Exato (`pessoaJuridicaSearchTerms.ts`; rota aceita `opcoesBusca`). Existe inventario Excel RESTRITO de CNPJs x empresas (`npm run saneamento:export:cnpjs` => `data/saneamento/exports/inventario_cnpjs_empresas_RESTRITO_*.xlsx`, 8 abas, exceljs streaming): CNPJ completo SO pode existir dentro desse XLSX (nunca em console/logs/Markdown/UI; CPF nunca, em lugar nenhum). Ultima execucao real: 25.542 registros, 3.162 CNPJs distintos, 3.503 empresas com CNPJ, 22.039 sem, 28 invalidos, 153 CNPJs duplicados. Validacao Dorina segue em 37 (termos E=37; 37o TC/******/1992). Baseline: 21 suites / 197 testes verdes; build OK. Pendencias DBA: itens 21-38 do doc 10.

## Novidade da sessao 2026-07-10 (busca ampliada — caso 36 x 37 Dorina Nowill)

A certidao PJ publica agora usa BUSCA AMPLIADA em camadas com explicabilidade (`pjBuscaAmpliadaService.ts`, regra `2026.07.10-busca-1`; certidao `2026.07.10-pj-4`): CNPJ -> consolidacao de pessoas do eTCM (`comum.tConsolidacaoPessoa[Item]`, descoberta por metadados + fallback, somente leitura) -> nome normalizado -> variantes de abreviacao controladas ("PARA" <-> "P/", dicionario versionado `nameAbbreviationDictionary.ts`). A resposta carrega `buscaAmpliada` (totais por origem, processos com motivo/confianca, avisos) e a UI publica mostra o painel de origem dos matches. VALIDACAO REAL: 37 processos da Fundacao Dorina atingidos (36 na busca simples; 37o = TC/******/1992 via cadastro "P/ CEGOS"); relatorio em `data/saneamento/reports/validacao_fundacao_dorina_nowill.md`; re-executar com `npm run validacao:dorina`. REGRAS: match por abreviacao NUNCA decide sozinho (sempre revisao manual); fuzzy nao implementado; a replica ainda NAO contem o grupo de consolidacao da Dorina (criado apos o clone) — pendencia DBA (checklist doc 10, itens 21-34). Pendencias com Marcelo (confirmar 37/TC-004673-1992) e Ramon (efeito na certidao; dicionario de abreviacoes).

## Novidade da sessao 2026-07-07 (frente de saneamento)

Existe uma frente completa de saneamento da base historica em `src/server/domain/saneamento/` + `docs/saneamento/` + `scripts/saneamento*`: profiling somente leitura, runs versionados gravados APENAS no SQLite local (`saneamento_*`), exports/relatorios mascarados com guarda anti-dado-sensivel, rotas `/api/admin/saneamento/*` (RBAC admin), pagina interna "Saneamento" e aprendizado local. Feature flag `ENABLE_SANEAMENTO_LAYER` (default false) faz a certidao PJ responder pela camada curada com fallback. REGRAS INVIOLAVEIS: `etcm` e somente leitura (nunca INSERT/UPDATE/DDL); execucao real em volume exige `SANEAMENTO_ALLOW_REAL_RUN=true`; nenhum CNPJ completo/CPF em logs, SQLite ou exports; ambiguidade => revisao manual. Pendencias prioritarias no doc 11: validacao humana da amostra (doc 07), reuniao DBA (docs 06/10), profile real completo em janela, UI de feedback de validacao.

## Contexto do que acabou de ser feito (sessao anterior, 2026-07-06)

Feedback de campo do Marcelo Barbieri (UTPA): a busca so por CNPJ perde processos porque cadastros antigos do eTCM nao tem CNPJ preenchido (caso Fundacao Dorina Nowill, CNPJ CNPJ da fundação (caso-controle; número na evidência restrita): 6 processos por CNPJ vs 14 no expediente 006520/2026, que buscou tambem por nome). Foi implementada **busca por CNPJ, por nome/razao social, ou ambos** na certidao publica de PJ:

- `src/server/domain/repositories/cnpjRepository.ts`: busca em duas fases — `getCnpjCadastro({cnpj, nome})` resolve os `cod_pessoa` (LIKE acento-insensivel em `comum.pessoa.nome` e `comum.pessoa_juridica.razao_social`; exclui pessoa fisica homonimA apenas quando `pessoa_fisica.cpf IS NOT NULL`, porque os cadastros legados de PJ foram migrados como "Fisica" com cpf nulo); as demais consultas recebem a lista via `VALUES (@cp0),(@cp1)...` (nao repetir a varredura em CTE — estourava o timeout de 30s).
- `src/server/domain/services/pjCertidaoService.ts`: versao de regra `2026.07.06-pj-3`; criterio `CNPJ | NOME | CNPJ_NOME`; nome minimo 5 caracteres; classes novas `PJ_CADASTRO_NAO_LOCALIZADO` (ex `PJ_CNPJ_NAO_LOCALIZADO`) e `PJ_PARAMETRO_BUSCA_INVALIDO`; avisos obrigatorios sobre grafia/homonimos e cadastros sem CNPJ.
- `src/server/routes/publicCertidaoRoutes.ts`: body `{cnpj?, nome?, razaoSocial?, modalidade}`; auditoria com acao `consulta_publica_certidao_pj:<modalidade>:<criterio>`; o nome NUNCA e gravado em log (ha teste garantindo).
- `src/client/src/pages/PublicCertidoes.tsx` + `types.ts`: radio "Buscar por" (CNPJ + Nome recomendado / Somente CNPJ / Somente Nome/Razao social).
- Validado contra a base real: por nome "Fundacao Dorina Nowill" acha 4 cadastros (3 sem CNPJ) e 37 processos, superconjunto dos 14 do expediente.
- `npm run check` verde (tsc server + tsc client + vitest, 81 testes).

## Regras invariantes do projeto (nao viole)

1. O MVP **nunca** emite certidao oficial — toda saida e "previa para validacao humana".
2. SQL Server e **somente leitura** e parametrizado (`executeReadOnlyQuery` bloqueia DML/DDL).
3. CNPJ so aparece em log como hash + mascara; razao social/nome de busca **nunca** vao para log/auditoria.
4. Mudou semantica de regra? Bump em `PJ_CERTIDAO_RULE_VERSION` (formato `AAAA.MM.DD-pj-N`) e atualizar testes conscientemente.
5. Modo demo (`ENABLE_MOCK_DATA=true`) precisa continuar funcionando — cenarios deterministicos pelos 2 ultimos digitos do CNPJ (busca por nome usa `demoCnpjFromNome`).

## Tarefas pendentes (em ordem de prioridade)

1. **Smoke test manual da UI**: `npm run dev` (client em 5173 com proxy, server em 8081), abrir a pagina publica de certidoes, testar os 3 criterios de busca nos dois tipos de certidao. Conferir: radio desabilita/rotula os campos corretamente, avisos aparecem, PDF gera sem CNPJ quando busca so por nome.
2. **Lista de processos localizados**: hoje a resposta publica traz so contadores/avisos. Avaliar exibir os numeros de processo (`TC/xxxxxx/aaaa`, campo `numeroProcesso` de `getCnpjProcessLinks`) na tela de resultado quando NAO ha emissao de previa, para apoiar a validacao manual da UTPA. Cuidado: e pagina publica — discutir se expor a lista e adequado ou se deve ficar so no relatorio interno.
3. **Rota interna** `/api/cnpj/:cnpj` (`cnpjClassificationService`) ainda busca so por CNPJ (usa o wrapper `getCnpjAggregate`). Avaliar aceitar nome tambem, reaproveitando `getPjAggregate`.
4. **Performance**: a varredura LIKE roda em poucos segundos hoje. Se degradar, discutir com NTI indice/coluna computada normalizada na replica (nao criar nada via aplicacao — banco e read-only).
5. **Docs**: atualizar `docs/lgpd-e-seguranca.md` (novo dado de entrada "nome de busca", nao persistido) e `docs/guia-validacao-com-ramon.md` (roteiro de teste dos 3 criterios; casos reais: Dorina Nowill CNPJ da fundação (caso-controle; número na evidência restrita) e CNPJ CNPJ do caso-controle com processos (número na evidência restrita) do Ramon).
6. **NTI/backlog institucional**: registrar a sugestao do Marcelo de corrigir em lote os cadastros legados (pessoas `cod_tipo=27` com `cpf` nulo que na verdade sao PJ — ha ~212 mil registros tipo 27; conferir quantos sao PJ disfarcada antes de propor).

## Como validar qualquer mudanca

```powershell
npm run check   # tsc server + tsc client + vitest (81 testes hoje)
```

Para testar contra a base real sem subir o servidor, crie um script temporario com `tsx` importando `consultarCertidaoPj` (ver exemplos de uso em `docs/handoff-codex.md`). O `.env` ja aponta para a base replicada com Windows Auth; nao altere `SQLSERVER_READONLY=true`.
