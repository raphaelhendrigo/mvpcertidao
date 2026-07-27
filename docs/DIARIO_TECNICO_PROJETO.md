# DIÁRIO TÉCNICO DO PROJETO

> ⚠️ **CLASSIFICACAO DO AMBIENTE (decisao formal do autor, 2026-07-26).**
> Esta VM e **exclusivamente** ambiente de desenvolvimento, teste, pesquisa,
> demonstracao e **homologacao interna**. **Nao e producao** e **nao emite
> certidoes oficiais**. Onde o texto historico abaixo disser "producao local",
> "deploy de producao" ou equivalente, leia **homologacao interna**. As
> expressoes originais foram preservadas apenas como registro do que se escreveu
> na epoca.


Registro cronológico de atividades, experimentos, descobertas e decisões.
Entradas novas SEMPRE no fim. Detalhe completo por sessão: `docs/handoff-codex.md`.

---

## 2026-07-26 (madrugada) — consolidação, candidatos e inventário V5

Entregue o bloco de resolução de entidades do inventário restrito. Detalhamento
em `docs/IDENTIDADE_CADASTRAL_E_CONSOLIDACAO.md`.

**Sondagem antes de decidir.** O esquema de consolidação foi inspecionado antes
de qualquer código de exportação: `tConsolidacaoPessoaItem.cod_pessoa_substituido`
**não tem FK** para `comum.pessoa` (daí `CONS-03` verificar a existência a cada
execução); os grãos foram medidos antes de escolhidos (584 arestas para 584
combinações distintas na consolidação; 6.030 linhas brutas para 5.981 no grão
candidato — 49 colisões reais, contadas em vez de escondidas por um `DISTINCT`).

**Dois achados que mudaram a interpretação.** Os 9 grupos da réplica estão todos
em status `Rascunho` e são todos do tipo `Unidade Gestora` — o tipo `Empresa`
existe no domínio e está vazio. Estruturalmente íntegros, semanticamente
inaplicáveis. Daí a separação, em toda a exportação, entre confiança **estrutural**
e confiança **semântica**.

**Postura: exibir sem incorporar.** Os 5.104 pares (CNPJ, processo) alcançáveis
por consolidação e não pela busca direta ficam visíveis, com o caminho completo
percorrido, mas nunca entram nos totais diretos. Descartar esconderia o risco de
*falsa separação*; incorporar criaria o de *falsa fusão*. `CONS-12` compara os
totais diretos antes e depois e bloqueia a exportação em caso de contaminação.

**Sobreposição medida.** Dos 5.487 pares candidatos, 383 já estavam no bloco
direto. Sem esse registro o impacto sairia inflado em 7,5%.

**Métricas renomeadas.** `registros_ambiguos` media classificação textual e
sugeria ambiguidade de relacionamento — a leitura natural do nome era a errada.
Cada medida ganhou nome, unidade e universo próprios (7 de temporalidade, 7 de
classificação), todas contadas na execução.

**Achado operacional.** `Processos_Via_Consolidacao_Candidatos` tem 37
caracteres; o Excel limita a 31 e o ExcelJS truncou em silêncio, quebrando só na
releitura com `Worksheet name already exists`. Nome adotado:
`Candidatos_Via_Consolidacao`. Há agora guarda no catálogo e teste.

**Artefato:** `Inventario_CNPJs_Distintos_eTCM_c4f4b76_20260726_171449_V5.xlsx`
(36,61 MB), 14 abas, mais os dois artefatos formais da auditoria (JSON e MD).
Auditoria independente: 31/33, 0 bloqueios. 595 testes verdes. Nenhuma escrita em
`etcm`, nenhum CPF, nenhum push.

## 2026-07-26 (noite) — julgamentos, validação independente e inventário V4

Entregue o bloco de julgamentos do inventário restrito e, junto com ele, um
regime de validação que não depende do próprio pipeline. Detalhamento
metodológico em `docs/LICOES_VALIDACAO_INDEPENDENTE.md`.

**Ponto de partida — um defeito que passou por doze checagens.** A geração
anterior (V3) reportou `processos_distintos = 1` para 5.101 linhas.
`etce.interessado_processo.cod_processo` é `varchar(20)` e estava sendo tratado
como número; `Number("TC/010885/2017")` devolve `NaN`, e `Set` trata `NaN` como
igual a si mesmo. Resultado: 66.625 de 71.726 linhas descartadas como falsas
duplicatas. Nada falhou — as doze checagens comparavam agregado contra detalhe,
ambos igualmente errados. Quem detectou foi a leitura humana de um número
implausível.

**O que mudou.** Censos `COUNT_BIG` medidos na própria execução por caminho de
consulta distinto; equações de reconciliação bloqueantes; verificações de
cardinalidade (PROC-13/14, JULG-02/14); tipos marcados para identificadores
opacos, com teste arquitetural por AST; auditor externo versionado que lê o XLSX
sem importar nada do exportador.

**Sondagem de esquema antes de decidir o grão.** Medidas na fonte:
`Resultado_Sessao_Item_Julgamento` tem 327.095 linhas e 327.095 valores
distintos de `cod`; `cod_julgamento` tem apenas 224 valores e 5.202 nulos — é
código de domínio, não identificador, apesar do nome; a chave
`(cod_sessao_item, cod_julgamento)` colide em 16.383 casos. O grão usa `rsij.cod`.

**Achados de qualidade do dado institucional**, preservados e sinalizados: 35
julgamentos com trânsito invertido, 2 processos anteriores a 1986 no inventário
(40 na fonte), 15 itens de sessão sem processo, 1.336 itens sem julgamento. A
premissa de "dois registros anteriores a 1986" não se confirmou — a medição deu
40, com distribuição fortemente assimétrica (18 em 1985 contra 6.824 em 1986).

**O auditor independente também errou.** Na primeira execução reprovou quatro
checagens: três eram defeitos dele — inclusive ter usado `cod_julgamento` como
identificador, a mesma armadilha que o grão precisou evitar — e uma era defeito
real do exportador (nove colunas 100% vazias nas abas de cadastro).

**Artefato:** `Inventario_CNPJs_Distintos_eTCM_f83e26d_20260726_155719_V4.xlsx`
(35,19 MB), 12 abas, 88.436 linhas de julgamento, auditoria independente 21/22
com 0 bloqueios. 595 testes verdes. Nenhuma escrita em `etcm`, nenhum CPF
selecionado, nenhum push.

## 2026-07-02 — Fundação de regras
- Atividade: dicionário versionado de termos de julgamento (`2026.07.02-dic-1`) + casos de prova; docs de arquitetura/LGPD/backlog.
- Decisão: termo desconhecido ⇒ ambíguo ⇒ revisão (conservador). Resultado: 33 testes verdes.

## 2026-07-06 — Busca por nome (feedback de campo)
- Hipótese: busca só por CNPJ perde processos. Experimento real: Dorina por CNPJ = 6 processos; por nome = 37 (superconjunto dos 14 do expediente institucional). CONFIRMADA.
- Descoberta: PJs legadas com `cod_tipo=27` (Física) e `cpf NULL`; exclusão de homônimo PF só com CPF preenchido.
- Erro encontrado: CTE repetido estourava timeout 30s → refatorado para resolução única de cod_pessoa + `VALUES` parametrizado.

## 2026-07-07 — Frente de saneamento (fase 0/1)
- Pipeline de profiling+saneamento lógico local (SQLite versionado por run), exports mascarados, rotas admin, flag `ENABLE_SANEAMENTO_LAYER`.
- Dry-run real: 40 entidades, 0 erros; 8/20 CNPJs duplicados e 29 aliases PJ-como-PF detectados. 121 testes.
- Bug corrigido: `LocalSqlite.transaction()+persist()` destruía transação (export do sql.js fecha/reabre) → `runMany()` atômico.

## 2026-07-10 — Consolidação de pessoas + abreviações (caso 36×37)
- Descoberta: rotina "Consolidação de Registros de Pessoas" do eTCM; tabelas localizadas por metadados; réplica SEM o grupo real da Dorina (criado pós-clone).
- Implementado: dicionário de abreviações ("PARA"↔"P/"), normalizador de nomes, busca em camadas com explicabilidade. Meta 37/37 atingida em real-readonly (37º = TC/004673/1992 via "P/ CEGOS").
- Noite: termos E/OU/Exceto (padrão do legado) + inventário Excel RESTRITO de CNPJs (25.542 registros; 86% sem CNPJ; 153 duplicados). 197 testes.

## 2026-07-14 (manhã) — Corte temporal fixo 19/08/2018
- Reunião com DBA: critério da modalidade 2 definido operacionalmente como corte FIXO 2018-08-19 (coincidiria com carga migrada; evidência: `data_ultima_alteracao` em queries do DBA). Implementado (`corte-1`, `pj-6`), 201 testes. Commit `3398181`.

## 2026-07-14 (tarde) — CORREÇÃO: janela móvel + corte de migração 2016-08-19
- Instrução do autor: janela de 8 anos volta a ser MÓVEL; a data fixa é o corte de MIGRAÇÃO = 2016-08-19 (limite de completude, não critério). Implementado (`corte-2`, `pj-7`, `san-3`), 202 testes; build + deploy produção local 8081.
- Entregas: dossiê SQL comentado p/ DBA (Q1–Q7) + relatório DOCX de negócio (`docs/entregas/2026-07-14_dba_e_negocio/`).

## 2026-07-14 (tarde, partes 2–3) — Modelos oficiais + RFB
- `modeloCertidao` por OCORRÊNCIA (NADA_CONSTA=CERT-195/2026; SEM_IRREGULAR=CERT-199/2026); cadastro não localizado na mod. 2 passa a emitir nada consta (espelha 006797).
- Validação RFB (`rfb-1`): BrasilAPI; DESCOBERTA: fetch do Node sem User-Agent recebe 403 (curl passa) → header obrigatório. Razão social OFICIAL da RFB impressa na certidão (`pj-9`). PDF com dados RFB + disclaimer de MVP emoldurado.
- Experimentos reais: 006797 reproduzido fim-a-fim (NADA_CONSTA + RFB ATIVA; digitando razão errada, saiu a oficial); Dorina→revisão manual (1 processo sem julgamento coberto — conservador). 210 testes.

## 2026-07-14/15 (madrugada) — Emissão forçada p/ teste + infraestrutura documental
- PDF liberado para toda consulta bem-sucedida (`podeGerarPdfTeste`; emissão forçada marcada; mesmo disclaimer). 210 testes; redeploy.
- Prompt-mestre do autor recebido: papéis, protocolo Fable↔GPT-5.6 Sol, problema de pesquisa oficial, documentação obrigatória.
- ⚠️ CONFLITO detectado: item 18 do prompt-mestre (corte FIXO 2018-08-19, sem janela móvel) × instrução da tarde (janela móvel + 2016-08-19, implementada). Registrado como P0 em `docs/REGRAS_NEGOCIO.md` §2 — aguardando decisão do autor; código NÃO alterado silenciosamente.
- Criados: HANDOFF_AGENTES, CATALOGO_QUERIES, MAPA_TABELAS_RELACIONAMENTOS, REGRAS_NEGOCIO, DATA_PROFILING, TCC_PROBLEMA_METODO_RESULTADOS, DIARIO (este), ESTRATEGIA_SANEAMENTO, DECISOES_TECNICAS, ADR-001, INDICE_DOCUMENTACAO.
- Próximo passo: decisão P0 do autor; profiling sistemático (backlog do DATA_PROFILING) em janela com DBA.

## 2026-07-15 (manhã) — DECISÃO P0: janela móvel + corte de migração 2018-08-19
- Decisão registrada do autor: "janela móvel de 8 anos mas com o recorte da migração 2018-08-19".
- Consequência detectada na implementação: hoje a janela começa em 2018-07-15 < corte 2018-08-19 ⇒ TRECHO DESCOBERTO de ~35 dias (fecha em 19/08/2026). Duas correções derivadas:
  1. `avaliarJanelaMovel` reordenada — evidência com trânsito dentro da janela conta MESMO anterior ao corte (antes seria rotulada ANTES_DA_MIGRACAO e não bloquearia ⇒ risco de falso negativo);
  2. negativa no trecho descoberto: prévia emitida com `requerValidacaoManual=true` + motivo/aviso específicos (o bloqueio total anterior tornaria a modalidade 2 inoperante por um mês).
- Versões: `corte-3`, `pj-10`, `san-4`; scripts SQL 10/12/15 e profiling sem piso no corte; threshold da camada saneada ⇒ `san-4`.
- Testes: bloco temporal reescrito (fronteiras, trecho descoberto positivo/negativo, cobertura pós-2026-08-19); **210 verdes**; build + redeploy 8081.
- Validação real (Associação 006797, mod. 2): `pj-10`, NADA_CONSTA, `podeGerarPrevia=true`, `requerValidacaoManual=true`, `janelaCoberta=false`, aviso "TRECHO DESCOBERTO" presente.
- Docs sincronizados: REGRAS_NEGOCIO §2 (decisão + histórico das 3 formulações), pendência 1, HANDOFF_AGENTES, DECISOES_TECNICAS (D13 fechada, D15 nova), CATALOGO Q-08, TCC §19.

## 2026-07-21 — Alinhamento à Fundamentação Teórica do TCC
- Objetivo: ajustar o MVP às exigências do Capítulo 2 (Fundamentação Teórica). Três frentes, `pj-11`.
- **CNPJ alfanumérico (§2.5; IN RFB 2.229/2024)**: `domain/cnpj.ts` reescrito para validar numérico E alfanumérico (12 A-Z/0-9 + 2 DV numéricos), DV pelo valor RFB `ASCII−48` (coincide com o dígito quando numérico ⇒ numéricos históricos preservados byte a byte). `cnpjFormato()` novo. Exemplo oficial validado: `12.ABC.345/01DE-35` (DV 35). Client aceita entrada alfanumérica; aviso quando o formato é novo (base histórica não tem esses registros ⇒ busca por CNPJ parcial). Pendência 12 aberta (homologar data efetiva + provedor).
- **Tríade decisória (§2.3/§2.8)**: campo `decisaoAutomatica` (EMITIR/NAO_EMITIR/ABSTER) derivado das flags existentes — classificação NÃO muda. Exposto na tela e disponível na resposta. D17.
- **Escopo declarado (§2.8/§2.9)**: campo `escopoPesquisa` (finalidade, identificador, universo, referência temporal, fontes NÃO cobertas, autenticação) na resposta, no PDF (bloco "ESCOPO DA PESQUISA") e num `<details>` na tela — para "nada consta" nunca sugerir inexistência absoluta. D18.
- Rastreabilidade (§2.7): `PJ_CERTIDAO_RULE_VERSION` → `2026.07.21-pj-11`. `saneamentoRules.ts` mantém o marcador `certidaoPj: pj-10` (classificação inalterada; alinhamento ainda válido).
- Testes: cnpj alfanumérico (5 novos) + tríade decisória (4 novos); **219 verdes**; typecheck servidor+cliente limpo.
- Docs: REGRAS_NEGOCIO §§8-10 + header 1.2, pendência 12, DECISOES_TECNICAS D16-D18, este diário.

## 2026-07-24 — Rodada de alinhamento à Fundamentação Teórica (3): matriz + diagnóstico + plano + 2 entregas P0/P1
- Agente Opus 4.8, branch `feat/alinhamento-fundamentacao-tcc` (base `bddbfd6`). Fundamentação Teórica (3), cap. 2 (49 p.), lida integralmente (extração local via PyMuPDF).
- **Baseline (Fase 0):** 219 testes OK, typecheck servidor+cliente OK, `.env` fora do git, sem CNPJ/CPF real em código não-teste; guarda `assertReadOnly` (etcm somente leitura) confirmada.
- **Artefatos de análise:** `docs/MATRIZ_RASTREABILIDADE_TEORIA_CODIGO.md` (38 princípios, IMP/PAR/AUS por evidência), `docs/DIAGNOSTICO_ALINHAMENTO_FUNDAMENTACAO.md` (P0–P3), `docs/PLANO_ALINHAMENTO_FUNDAMENTACAO.md` (AF-01…AF-18).
- **Entrega P0 (AF-01) — guarda de startup (falha segura):** `src/server/config/startupChecks.ts` recusa boot em `APP_ENV=production` com segredos placeholder (`SESSION_SECRET`/`AUDIT_HASH_SALT`/`ADMIN_INITIAL_PASSWORD`); em dev só avisa. `SECURITY_TRUST_PROXY` torna o `trustProxy` do Fastify configurável (era `true` fixo ⇒ spoof de X-Forwarded-For contornava rate limit). Wired em `app.ts`/`env.ts`/`.env.example`. D19. FT §2.12.
- **Entrega P1 (AF-02) — modelo formal de métrica:** `src/server/domain/quality/dataQualityModel.ts` opera a Eq. 1 da FT (Qr = nc/na) preservando as 4 categorias (CONFORME/NAO_CONFORME/NAO_APLICAVEL/NAO_AVALIAVEL), reportando cobertura e IC de Wilson e verdito de limiar. Puro, sem persistência (fica AF-04). D20. FT §2.3.
- **Correção de precisão na matriz:** por leitura direta do código, itens 14 (CNPJ alfanumérico) e 22 (tríade EMITIR/NAO_EMITIR/ABSTER) já estavam IMPLEMENTADOS no `bddbfd6` (D16/D17/D18) — reclassificados PAR→IMP. Código > documentação nos dois sentidos.
- **Testes:** `npm run check` verde — **24 arquivos / 242 testes** (+23). `npm run build` exit 0 (client 1593 módulos; tsc servidor OK).
- **Invariantes:** etcm somente leitura (nenhuma query nova); nenhuma IA aplicada; nenhuma regra de negócio alterada; nenhum dado sensível novo; nenhum push.
- Handoff: `docs/HANDOFF_OPUS5_TO_SOL56.md` + `docs/STATUS_ALINHAMENTO_FUNDAMENTACAO.json`. Próximo passo: AF-13 (ADR persistência — decisão do autor) e AF-03/AF-04.

## 2026-07-24 (tarde) — AF-13: decisão de persistência (SQL Server local) + preparação de software
- Agente Opus 4.8, branch `feat/alinhamento-fundamentacao-tcc`. **Checkpoint Git local** `9c64f4b` (autorizado, sem push) com a unidade de alinhamento (AF-01/AF-02 + docs).
- **Inventário do host (somente leitura):** o host é `WKS-RAMON` — **estação Windows 10 no domínio `tcm.gov.br`** (DomainRole 1), **sem admin elevado**. Disco 99 GB livres, 32 GB RAM, 4 vCPU; nenhuma instância SQL; porta 14333 livre; falta ODBC Driver 18; firewall/Defender aparentam gestão por domínio/EDR. **≠** VM de laboratório dedicada.
- **Instalação NÃO realizada (bloqueio correto):** sem admin; classe do ambiente não confirmável como não produtiva (Developer proibido em produção); provável política de domínio. Condições de interrupção acionadas → não instalar, não simular. Encaminhado ao autor + NTI: prover host não produtivo dedicado + admin.
- **ADR-020** criado: compara 8 opções; decisão preferencial = SQL Server 2022 Developer (instância `MVPCERTIDOES`, banco `mvp_certidoes_lab`) em host não produtivo confirmado; `etcm` segue remota e somente leitura. **Achado decisivo:** sql.js é síncrono e SQL Server é assíncrono ⇒ o corte exige refatorar consumidores (não é drop-in) → corte shadow (Fase 11).
- **Docs de infra:** inventário, plano de instalação (+ ConfigurationFile.ini template, sem senha), configuração segura (DB `mvp_certidoes_lab` + schemas `app/dq/stage/curated/audit` + contas migrator×app com menor privilégio, app sem sysadmin/BACKUP/acesso a etcm), backup/restore, runbook, rollback.
- **Software (aditivo, sem servidor):** `src/server/db/appDb/etcmGuard.ts` (guardas anti-`etcm`: recusa alvo=etcm, allowlist de schemas, isolamento app×etcm) e `persistenceProvider.ts` (resolve provider — default `sqljs`; asserção de startup; contrato assíncrono alvo). Env `APP_PERSISTENCE_PROVIDER` + `APP_DB_*` (default sqljs, guardas recusam colisão com etcm). `app.ts` chama a asserção no boot; `diagnostics.ts` reporta provider/isolamento (sem segredo). **+15 testes.**
- **Verificação:** `npm run check` **26 arquivos / 257 testes** OK; `npm run build` exit 0. Sem CNPJ/CPF real; sem segredo; **nenhuma escrita em `etcm`**; nenhum push.
- **Pendente:** host aprovado + admin (instalar); AF-13b (lock interino do sql.js); migration + corte shadow.

## 2026-07-24 (fim) — AF-13: autor confirmou WKS-RAMON + admin; edição Express + auth Windows
- **Decisões do autor:** alvo = `WKS-RAMON`; ele tem admin; **edição = Express** (grátis, legal em produção — evita risco de licenciamento do Developer numa estação de uso possivelmente produtivo; limites do Express folgados p/ o MVP); **autenticação = Windows integrada**.
- **Constraint de elevação (persistente):** o processo do agente roda **não-elevado** (`TCM\20386`, `IsElevatedAdmin=False`) e a **UAC está ativa** ⇒ o instalador machine-wide exige elevação interativa que só o autor aprova. Portanto a **instalação é executada pelo autor** (ou relançando o terminal do agente “como Administrador”). Nada de install simulado.
- **Entregue:** `ConfigurationFile.ini` Express+Windows (scratchpad, fora do Git); sequência exata de comandos elevados (ODBC Driver 18 via winget → baixar mídia Express → `setup.exe /ConfigurationFile` → porta estática 14333 → restart → conferir); `scripts/sql/appdb-provision.sql` idempotente (banco + schemas `app/dq/stage/curated/audit` + **login Windows dedicado** de menor privilégio, app sem sysadmin); env `APP_DB_AUTH_MODE=windows` + `APP_DB_ODBC_DRIVER`; ADR-020/plano/configuração atualizados. `diagnostics` reporta authMode/odbc.
- **Divisão de trabalho:** autor roda os passos elevados; **depois** o agente (sem elevação) conecta em `localhost,14333`, provisiona e faz o corte shadow (`APP_PERSISTENCE_PROVIDER=sqlserver`).
- **App sob identidade dedicada:** com auth Windows, o app roda sob conta Windows de baixo privilégio (`WKS-RAMON\mvpapp`), **não** a sysadmin — registrado no provision SQL.
- **Verificação:** typecheck servidor OK; testes appDb/startup OK; `npm run check`+`build` (ver log da rodada). Sem segredo (auth Windows); sem escrita em `etcm`; nenhum push.

## 2026-07-25 - AF-13 EXECUTADA: SQL Server local instalado, provisionado e integrado

**Contexto.** A rodada anterior parou no gate de elevacao. Nesta, o autor aprovou
os prompts da UAC e a instalacao foi realizada de fato. Nada foi simulado.

**Midia oficial.** Descoberta relevante: o fwlink historicamente citado como
"SQL 2022 Express" (`linkid=2216019`) hoje redireciona para **SQL Server 2025**.
A midia 2022 correta foi obtida na pagina do Microsoft Download Center (ID 104781):
`SQL2022-SSEI-Expr.exe`, SHA-256 `36E0EC2A...10D7B6`, **assinatura Authenticode
valida** (Microsoft Corporation); mídia extraida `SQLEXPR_x64_PTB.exe` 16.0.1000.6,
SHA-256 `ED056E7A...9CCCCC9`, assinatura valida. Instaladores fora do Git.

**Collation decidida com evidencia.** Consulta SOMENTE LEITURA ao `etcm`
(SQL2022-4, Standard 16.0.4250.1) retornou `Latin1_General_CI_AI` para servidor e
banco. Adotada a MESMA collation no `mvp_certidoes_lab`, evitando surpresa em
comparacao de nomes e em joins cruzados. Registrado o efeito sobre CNPJ
alfanumerico: a comparacao fica insensivel a caixa, logo a normalizacao para
maiusculas continua sendo responsabilidade do dominio.

**Achado de seguranca (o mais importante da rodada).** A separacao admin x
aplicacao dependia do filtro de token da UAC (`BUILTIN\Administradores` vira SID
*deny-only* em processo nao elevado). Ao verificar `sys.login_token`, a sessao NAO
elevada aparecia com `sysadmin` em `GRANT OR DENY`: o Setup havia provisionado a
conta instaladora como membro **DIRETO** de `sysadmin`. Ou seja, a separacao
estava anulada e a aplicacao teria rodado como sysadmin. Corrigido por
`harden-mvpcertidoes.ps1`, que remove o membro direto POR ULTIMO, verificando
antes e depois se a sessao elevada mantem sysadmin pelo grupo, com ROLLBACK
automatico (o `sa` esta desabilitado; perder o grupo deixaria a instancia sem
administrador). Depois disso, a verificacao empirica confirmou o menor privilegio.

**Dois bugs reais encontrados durante a execucao (nao teoricos):**
1. `msnodesqlv8` declara internamente parametros `@p1, @p2...`; nossos placeholders
   com o mesmo prefixo colidiam e o SQL Server recusava o lote. Prefixo trocado
   para `@mvpP<N>`, com teste de regressao.
2. A validacao da migracao comparava TOTAIS por tabela; uma linha preexistente em
   `audit.incidents` (gravada pelo proprio teste de permissao) reprovaria a
   migracao sem motivo. Corrigido para validar LINHAS ACRESCENTADAS
   (`destinoDepois == destinoAntes + origem`), com tabelas puladas reportadas a parte.
   Tambem foi corrigida a extracao de schema em `CREATE INDEX ... ON schema.tabela`,
   que passava ao largo da allowlist - falha que os indices do proprio catalogo
   teriam explorado.

**Concorrencia (P0-2) encerrada.** Lock de escrita entre processos no sql.js,
ligado por padrao. Demonstrado com DOIS PROCESSOS REAIS: o segundo e recusado
(exit 42) com pid, host, horario e rotulo de quem detem o lock. Antes, ele
sobrescreveria o arquivo em silencio - inclusive registros de auditoria.

**Resultado.** Express 16.0.1000.6, instancia `MVPCERTIDOES`, porta 14333, sem
firewall, 4096 MB; `mvp_certidoes_lab` com 5 schemas e 16 tabelas; migration
`0001_init` com checksum e historico; **4.575 linhas migradas e validadas**;
SQLite preservado como rollback. `check` 30 arquivos / 333 testes OK; `build`
exit 0; `preflight` e `diagnostics` exit 0. Nenhuma escrita em `etcm`; nenhum
dado sensivel exposto; nenhum push.

**O que continua aberto.** O corte de provider NAO foi feito: `sql.js` e sincrono
e o SQL Server e assincrono; os ~15 consumidores precisam virar `await`. Tambem
pendem o Cumulative Update, o agendamento de backup (politica do NTI) e a
avaliacao de uma conta de servico dedicada para a aplicacao.

## 2026-07-26 - Revisao independente pos-AF-13: o relato anterior tinha um erro material

**Metodo.** A rodada comecou pela desconfianca do proprio relato. Cada afirmacao
foi verificada contra Git, codigo, instancia SQL Server, permissoes efetivas e
arquivos em disco antes de qualquer alteracao. O resultado esta em
`docs/REVISAO_POS_AF13.md`.

**O erro material.** A rodada anterior afirmou que "o SQLite nao foi alterado
pela migracao". Era FALSO. O hash do `data/app.sqlite` no momento da migracao
(`49a7cab5...`) difere do atual (`519f02d1...`). Causa: `LocalSqlite.close()`
chamava `persist()` incondicionalmente, e o script de migracao abria a origem
com `writeLock:false` acreditando que isso significava "somente leitura" -
quando significa apenas "sem lock". Ou seja, o artefato designado como
**rollback** era reescrito, e sem protecao de concorrencia. Reproduzido de forma
controlada por mudanca de mtime. Os dados logicos estavam intactos e os tres
backups pre-migracao conferem entre si, mas a afirmacao nao se sustentava.

**A licao.** `writeLock:false` nomeava o mecanismo, nao a intencao. Um nome que
descreve a implementacao permite que o chamador acredite em algo que o codigo
nao garante. O modo agora se chama `readOnly` e RECUSA escrita, em vez de
depender de quem chama entender a diferenca.

**Outros tres defeitos encontrados por medicao, nao por leitura:**

1. *Permissoes.* `HAS_PERMS_BY_NAME` com a identidade da aplicacao mostrou
   25/38 regras corretas: o runtime podia INSERIR em `audit.schema_migrations`
   (forjar historico de migration) e DELETAR em `dq`/`curated`. O `GRANT ... ON
   SCHEMA::` da migration 0001 alcancava as tabelas administrativas. A 0001 nao
   foi editada; a 0002 corrige por cima, com papeis, grant por tabela e DENY.
   Agora 38/38.
2. *Retry.* O provider aplicava a mesma politica a leitura e escrita. Um INSERT
   com timeout ambiguo seria reexecutado - duplicando registro de auditoria.
3. *Rate limit por usuario nunca existiu.* O `keyGenerator` lia `request.user`,
   mas o plugin roda em `onRequest` e a sessao so era resolvida em `preHandler`.
   A chave caia sempre em `anon:<ip>`. Ordem de hook, nao logica de negocio.

**Dois defeitos que so a execucao real revelaria:**

- `upgrade-insecure-requests`, default do helmet, mandaria o navegador buscar os
  assets em HTTPS numa aplicacao servida em HTTP. O teste por `curl` passava
  (curl nao aplica CSP); a interface quebraria no navegador.
- `backup-mvpcertidoes.ps1` nao executava: o PowerShell 5.1 le `.ps1` sem BOM em
  ANSI, e um travessao dentro de uma string virou aspas para o parser. Falhava
  apenas elevado e sem transcript. Todos os `.ps1` foram normalizados para ASCII
  e ha verificador automatico.

**Executado de fato.** Backup FULL com checksum (9,9 MB), `RESTORE VERIFYONLY`,
restore em banco de teste e comparacao com o original: tabelas 16=16,
contagens 16=16, constraints 66=66, migrations 2=2, amostra e orfaos identicos -
zero divergencias. Banco de teste removido; backups preservados; ACL confirmada
(o processo nao elevado recebe "Acesso negado" no diretorio de backup).

**Nao executado, e por que.** O CU do SQL Server exige janela e confirmacao do
NTI (instancia em RTM, mas superficie remota nula). A rotacao de
`SESSION_SECRET`/`AUDIT_HASH_SALT`/senha do admin tem mecanismo pronto
(ADR-021 + `npm run admin:senha`) mas invalida sessoes e separa universos de
dados - decisao do autor. O relatorio de equivalencia da migracao alem de
contagem (Fase 9) segue aberto. O corte de provider continua bloqueado pela
impedancia sincrono x assincrono.

**Verificacao final:** 35 arquivos / 415 testes; build, preflight e diagnostics
exit 0; nenhuma escrita em `etcm`; nenhum push.

## 2026-07-26 - Segunda revisao: o problema estava rodando na maquina

**O achado que nenhuma leitura de codigo daria.** A validacao de estado comecou
listando processos e encontrou CINCO processos node do projeto no ar: o
`npm run dev` desde 02/07 e um `dist/server/index.js` desde 21/07. Dois
servidores, dois escritores do mesmo `data/app.sqlite`, ambos com codigo
ANTERIOR ao lock de escrita. O P0-2 nao era hipotese: estava acontecendo. Eles
tambem travavam o `esbuild.exe` e impediam o `npm ci`. Encerrados com
autorizacao do autor.

Junto deles, um `data/app.sqlite.writelock` apontando para o pid 21296, morto.
O lock nao estava sendo liberado no encerramento - e a leitura do `close()`
explicou por que: `closed = true` era marcado ANTES de persistir, e o lock era
liberado apenas no caminho de sucesso. Qualquer falha em `persist()` ou
`db.close()` deixava o lock preso E tornava a segunda chamada de `close()` um
no-op silencioso, escondendo o problema.

**A licao de arquitetura.** Introduzi o estado `poisoned` porque o `sql.js`
guarda o banco em memoria: quando a mutacao entra na memoria e a persistencia
falha, memoria e disco divergem. Continuar aceitando escritas nesse estado
acumula mudancas que ninguem sabe se serao gravadas, e leituras devolvem dados
que nao existem em disco. A instancia agora para, permite diagnostico e
fechamento, e exige reabertura.

**O falso corte.** `APP_PERSISTENCE_PROVIDER=sqlserver` era ACEITO pelo startup,
mas nove modulos seguiam em `getLocalDb()`. O servidor anunciaria SQL Server
gravando no SQLite. O risco nao e cosmetico: alguem poderia apagar o SQLite
acreditando que os dados migraram. O startup agora recusa, dizendo QUAIS modulos
faltam, e um teste arquitetural varre o codigo para que a lista nao possa mentir
em nenhuma das duas direcoes.

**Dois vazamentos de informacao.** `AppError.expose` era `true` por padrao, e
havia a regra "se a mensagem contiver 'login', exponha" - e o SQL Server responde
"Login failed for user 'X'". A regra existia para repassar erro de autenticacao e
acabava vazando o nome da conta e o driver. E a redacao de CNPJ alfanumerico era
case-sensitive: `ab.cde.f12/3456-78` ia intacto para o log, ou seja, falhava
justamente no caso mais provavel de digitacao.

**Efeito colateral que quase escapou.** Ao fazer `errors.ts` importar `logger`,
`config/env` passou a entrar em quase todo grafo de importacao. Consequencia: um
teste que define `process.env.SQLITE_PATH` no topo do arquivo chegava DEPOIS do
parse do env e passaria a escrever no `data/app.sqlite` REAL. Foi detectado
porque dois testes de shutdown falharam - e a falha, lida com atencao, apontava
para a ordem de importacao, nao para o teste. A redacao foi extraida para
`utils/redact.ts`, sem dependencias, e verifiquei que rodar a suite completa nao
altera hash nem mtime do banco real.

**Chaveiro.** O comparador conhecia duas eras. Depois de uma SEGUNDA rotacao,
hashes da primeira era HMAC deixariam de ser verificaveis e a comparacao
devolveria "nao corresponde" silenciosamente - um falso negativo invisivel. Agora
sao N eras, e "era desconhecida" e um estado PROPRIO: sem a chave nao se pode
afirmar que nao bate. Descobri tambem que 6 dos 7 pontos de chamada de
`hashCnpj` nao passavam a era: numa rotacao a base ficaria com duas eras para a
mesma entidade e qualquer contagem por `cnpj_hash` contaria em dobro.

**Reincidencia do empacotamento.** O ZIP inseguro voltou a acontecer. Ter o
script seguro disponivel nao impede zipar a pasta. A verificacao virou comando:
`npm run project:bundle:verify` gera o pacote, abre o ZIP, compara com
`git ls-tree` do commit (nem arquivo a mais nem a menos) e valida o manifesto
recalculando o SHA-256.

**O que continua aberto, e o mais importante.** A Fase 8 nao foi feita:
`!cadastroEncontrado` ainda produz NADA_CONSTA e EMITIR automaticamente. Em base
historica com CNPJ ausente, alias, duplicidade e consolidacao incompleta,
ausencia de match NAO prova ausencia de processo. Essa e a proxima prioridade
cientifica - acima de qualquer outra pendencia tecnica.

**Verificacao:** 40 arquivos / 478 testes; build, preflight e diagnostics exit 0;
migrations 2/2; permissoes 38/38; nenhuma escrita em `etcm`; nenhum push.

## 2026-07-26 (tarde) - Rotacao de sessao, controle de processos e a regra que faltava

**O relato dizia "servidor parado". Nao estava.** Havia 4 processos do projeto no
ar - o `npm run dev` reiniciado as 05:53 -, com o backend PID 15696 detendo o
lock do SQLite e a porta 8081. Antes de tocar em segredo ou sessao era preciso
garantir que nao havia escritor ativo, e por isso a Fase 2 (controle operacional)
veio ANTES da Fase 1 (rotacao) na pratica.

**O classificador de processos errou duas vezes, e as duas foram instrutivas.**
Primeiro, contou tres backends onde havia um: `concurrently` e o supervisor
`tsx watch` carregam `src/server/index.ts` nos PROPRIOS ARGUMENTOS, e a regra que
procurava esse caminho casava com eles. Depois, ao corrigir, passei a classificar
qualquer processo com `tsx/dist/loader.mjs` como backend - e o guard "existe
backend no ar" passou a acusar o PROPRIO script de rotacao, que tambem roda sob
tsx. A licao: identificar processo por substring de linha de comando exige
pensar em quem mais carrega aquela substring, incluindo a ferramenta que faz a
pergunta. Ambos os casos viraram teste de regressao.

**Rotacao executada com ordem que importa.** O script apaga as sessoes ANTES de
trocar a chave - se trocasse primeiro, cookies antigos seguiriam validos ate o
DELETE - e RECUSA rodar com backend no ar, porque um backend tem o SQLite em
memoria e reescreveria o arquivo, ressuscitando as sessoes apagadas. 23 sessoes
invalidadas, verificadas por HTTP: cookie antigo devolve `user:null`.
`AUDIT_HASH_SALT` conferido identico ao backup - nao autorizado, nao tocado.
`SQLSERVER_PASSWORD` esta VAZIA, entao nao havia credencial institucional a
coordenar com o NTI.

**A senha administrativa NAO foi trocada**, por decisao do autor. Registro o
risco: `ADMIN_INITIAL_PASSWORD` esta com o valor PLACEHOLDER, ou seja a conta
admin foi criada com uma senha conhecida, e esse valor esteve nos dois pacotes
compartilhados. Nao consigo digitar num prompt oculto, e gerar a senha eu mesmo
significaria o autor nao a conhecer - por isso o comando fica preparado para ele.

**A regra que faltava.** `!cadastroEncontrado` produzia NADA_CONSTA e EMITIR.
Isso confunde falha de identificacao com ausencia de fato. Numa base que admite
PJ sem CNPJ, duplicidade de cod_pessoa, aliases, consolidacao incompleta e
vinculos migrados errados, o mesmo "nao encontrado" ocorre para entidades que
EXISTEM e tem processos. Agora ABSTEM por padrao, com classe propria - distinta
de "localizada e sem processos", porque uma e "nao sei" e a outra e "sei que
nao". O comportamento anterior nao foi apagado: vive em COMPAT_NADA_CONSTA,
nunca por default, sempre marcado, com justificativa institucional registrada e
pendencia de experimento com amostra-ouro.

Cinco testes codificavam a regra antiga. Foram atualizados para o novo padrao, e
o comportamento anterior passou a ser testado sob COMPAT - a regra antiga
continua verificavel, so deixou de ser o default.

**Verificacao:** 42 arquivos / 525 testes; build, preflight, diagnostics verdes;
nenhuma escrita em `etcm`; nenhum push.

## 2026-07-26 (noite) - V6: a soma que nao existia e o diagnostico de qualidade

**O erro que a V5 deixou passar.** O Resumo da V5 escreveu `56.827 + 5.104`. As
duas parcelas estavam certas e a soma nao tem referente: 56.827 sao processos
distintos, 5.104 sao pares (CNPJ, processo) novos. Nao existe grandeza no
dominio que valha 61.931. O defeito e insidioso porque cada parcela sobrevive a
revisao isolada - so a unidade escrita ao lado do valor o torna visivel.

A V6 mede tres universos em separado: linha do grao, processo distinto e par
(CNPJ, processo). Agregacao passa a ser uniao dentro do mesmo universo, nunca
soma entre universos. Os incrementos DIVERGEM: 8,84% em processos e 7,25% em
pares. Reportar um so deles como "o incremento" ja seria impreciso. `CONS-18`
bloqueia a exportacao se alguma identidade falhar, e o auditor externo procura
literalmente a soma proibida no texto do Resumo (`AUD-36`).

**Reconciliacao por igualdade.** `exportadas <= censo` e verdadeiro mesmo quando
linhas somem por defeito. A equacao exata obriga a nomear cada ausencia:
`6.030 brutas - 0 documentais - 0 estruturais - 49 duplicidades = 5.981
exportadas`. As 49 sao colisoes reais na chave de oito componentes, contadas e
nao escondidas por um `DISTINCT` no banco.

**Cobertura virou cenario.** `cobertura_ampliada_experimental` passou a
`cenario_exploratorio_relacoes_nao_homologadas`. Cobertura tem peso operacional:
sugere alcance efetivo da busca, algo que a certidao pode invocar. Nao e
cosmetica - e a diferenca entre um numero citavel numa decisao e um que nao e.

**Seis abas novas de diagnostico.** `Grupos_Consolidacao` (um registro por grupo,
inclusive o sem item - LEFT JOIN de proposito, senao some do relatorio justo o
caso que mais interessa), `Evidencias_Criticas` (18 categorias em ERRO / ALERTA /
PENDENTE_DECISAO / INFORMATIVO, com `porQueNaoEErro` por extenso onde couber),
`Fontes_Por_CNPJ` (4 fontes declaradas; celula vazia significa NAO CONSULTADA e
zero significa consultada sem resultado - a distincao muda a acao do analista),
`Pendencias_Qualidade`, `Matriz_Homologacao_Negocial` (15 questoes) e
`Amostra_Validacao_Candidata` (12 estratos, semente 20260726).

**Nenhuma decisao preenchida.** As colunas de decisao, responsavel, data e
vigencia da matriz saem vazias, e o mesmo vale para as colunas de revisor da
amostra. Preenche-las simularia a validacao humana que os dois artefatos existem
para obter - e valor sugerido vira, na pratica, valor aceito. `AUD-43` bloqueia
se alguma vier preenchida.

**Graficos.** ExcelJS 4.x nao tem API para criar objeto de grafico nativo, e nao
ha alternativa confiavel em streaming. A aba entrega 8 barras 2D em ASCII com cor
semantica na celula, mais os dados tabulados. Sem 3D. Sem verde para ausencia de
processo, ausencia de julgamento, candidato nao homologado ou `Rascunho` - cor e
leitura, e verde comunicaria conformidade onde nao ha.

**Mojibake confirmado.** O travessao U+2014 escrito no codigo chegou ao XLSX da
V5 como `â€"` - UTF-8 relido como Latin-1. Terceira classe de defeito por
encoding no projeto, depois dos `.ps1` (D33) e da mensagem de commit. A correcao
nao foi acertar a leitura: foi NAO DEPENDER de codificacao. Todo texto de
artefato passa por `paraAsciiSeguro`, com `[?]` visivel no que nao tiver
equivalente, e `AUD-45` bloqueia reincidencia.

**O auditor reprovou a V6 - e o auditor estava errado.** Primeira execucao:
`bloqueios=1`, AUD-02 com 2.038 ocorrencias de padrao de CPF. O veredicto que ele
emitiu foi o correto: "INVESTIGAR - a divergencia NAO atribui culpa: pode estar
no exportador, no auditor ou na leitura do esquema". Diagnostico isolou a origem
em `Fontes_Por_CNPJ.ultima_data` (1.176) e `primeira_data` (862): serial de data
do Excel lido com `styles: "ignore"`, tipo `45484.65763059028`, cuja parte
fracionaria forma 11 digitos seguidos. Terceira vez que esse padrao aparece no
projeto. A correcao deixou de ser por lista de nomes e passou a ser POR TIPO -
um CPF nunca e numero fracionario. Lista de nomes fecharia o caso; o tipo fecha a
classe. A mensagem passou a citar a coluna, nunca o valor.

**Reauditoria:** 0 bloqueios, 2 atencoes - AUD-16 (35 transitos invertidos, dado
da fonte) e AUD-33 (nenhum grupo em status que autorize tratar consolidacao como
identidade). Veredicto APROVADO COM ATENCAO.

**E entao a soma proibida apareceu de novo - depois de aprovada.** Com o auditor
verde, a leitura do MANIFESTO da V6 mostrou, intacta, a linha que esta rodada
existia para eliminar:

    COBERTURA AMPLIADA EXPERIMENTAL : 56827 + 5104

O Resumo tambem trazia a mesma soma em prosa: "56827 diretos + 5104 par(es)".
AUD-36 aprovou as duas porque procurava os dois numeros ADJACENTES - e o texto
tinha palavras no meio. Uma checagem escrita a partir da forma literal do defeito
ja conhecido pega a redacao dele, nao o defeito. Junto com isso, o manifesto
ainda declarava Evidencias_Criticas, Fontes_Por_CNPJ, Pendencias_Qualidade e
graficos como PENDENTES - quatro abas entregues nesta mesma versao.

Correcoes: o manifesto passou a consumir a lista de unidades produzida pelo
servico, em vez de montar o proprio texto (foi o texto proprio que sobreviveu a
correcao do Resumo); `cobertura_ampliada_experimental` saiu do Resumo e do
dicionario ativo, permanecendo la marcado APOSENTADO porque e por ele que alguem
comparando V5 e V6 procura; AUD-36 passou a tolerar texto entre os operandos e a
varrer TAMBEM o manifesto; nasceu AUD-36b, que recusa o nome aposentado como
campo ativo; e o proprio exportador ganhou guarda equivalente, que le o Resumo de
volta e recusa gravar a soma. As tres checagens excluem digitos entre os
operandos, para nao confundir a soma proibida com as igualdades legitimas DENTRO
de um universo ("56827 diretos + 5026 ausentes = 61853") que CONS-18 exige.

**A licao.** A auditoria independente aprovou um artefato com o defeito exato que
a rodada tinha por objetivo remover. Nao por descuido do auditor: por ele ter
sido escrito olhando para a ocorrencia anterior. Verificacao derivada do caso
conhecido mede a distancia ate aquele caso, nao ate a propriedade. E o manifesto
- artefato que circula FORA da planilha - estava fora do alcance da checagem, que
so lia o XLSX. O defeito sobreviveu onde ninguem tinha olhado.

**O achado que mais importa para o negocio.** Nenhum dos 373 CNPJs sem vinculo
direto ganharia processo pelo cenario exploratorio; os 9 CNPJs com candidato novo
JA TEM vinculo direto. Homologar a consolidacao amanha nao moveria um unico CNPJ
de "sem processo" para "com processo". Isso reduz a urgencia da decisao e nao a
elimina, porque a replica nao contem todos os grupos - o caso Dorina ja mostrou
isso: grupo em `Solicitado`, criado depois do clone.

**A licao de fundo.** Os 9 grupos passam em todos os testes estruturais (0 sem
principal, 0 autorreferentes, 0 cadastros ausentes) e nenhum deles pode ser usado
como identidade: todos em `Rascunho`, todos do tipo `Unidade Gestora`, com o tipo
`Empresa` vazio. Um relatorio que dissesse apenas "0 anomalias estruturais"
estaria certo no que mediu e errado no que sugere. Integridade de esquema
responde "a relacao esta bem formada?"; identidade responde "a relacao significa
a mesma entidade?". Confundir as duas e a falsa sensacao de solidez.

**Artefato final:** V6 regerada apos as correcoes -
`..._6554e65_20260726_221221_V6.xlsx`, SHA-256 658E5337..., 21 abas, 38,28 MB,
147,4 s totais / 111,5 s de pipeline de dados, 245,7 MB de heap. Checagens
internas: 0 bloqueios, 5 atencoes. Auditoria independente: 46 verificacoes, 44
aprovadas, 0 bloqueios, 2 atencoes. Todos os numeros de negocio reproduziram
identicos aos da execucao anterior - a correcao foi de texto e de checagem, nao
de medida. Nenhuma escrita em `etcm`, nenhum CPF, nenhum push.
