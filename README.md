# MVP Certidoes eTCM - Triagem Preliminar

> **Evolução do piloto (2026-10-06):** consolidação técnica robótica antes da
> conferência humana, em camada versionada própria, sem efeito na certidão.
> Operação e limites da fonte parcial: [guia de consolidação](docs/continuidade/OPERACAO_CONSOLIDACAO.md).
> Estado verificável e retomada: [checkpoint](docs/continuidade/ESTADO_ATUAL.md).
> Execução real, testes e pendências: [resultados](docs/continuidade/RESULTADOS_20261006.md).
> Política aplicada: [dicionário de regras](docs/continuidade/REGRAS_CONSOLIDACAO.md).

> ⚠️ **CLASSIFICACAO DO AMBIENTE (decisao formal do autor, 2026-07-26).**
> Esta VM e **exclusivamente** ambiente de desenvolvimento, teste, pesquisa,
> demonstracao e **homologacao interna**. **Nao e producao** e **nao emite
> certidoes oficiais**. Onde o texto historico abaixo disser "producao local",
> "deploy de producao" ou equivalente, leia **homologacao interna**. As
> expressoes originais foram preservadas apenas como registro do que se escreveu
> na epoca.


Sistema web interno para triagem preliminar de CNPJs na base replicada do eTCM/TCM-SP.

> **Escopo funcional vigente (2026-09-15):** a interface e a rota publica
> expõem somente a **Certidao de Nao Consta Como Interessado em Processo de
> Controle Externo - Pessoa Juridica**, pesquisavel somente por CNPJ ou somente
> por nome/razao social. A segunda modalidade permanece fora
> desta etapa. Regras homologadas e lacunas preservadas estao rastreadas em
> `docs/IMPLEMENTACAO_RESPOSTAS_CP_CERTIDAO_NAO_CONSTA.md`.

O MVP nao emite certidao automaticamente. Ele consulta, consolida, classifica preliminarmente, audita o uso e coleta feedback para evolucao das regras.

## Diagnostico local usado

- VM candidata web: `WKS-RAMON`, Windows 10 Pro, IP `10.20.1.214`, Node `24.14.1`, npm `11.11.0`, Python `3.12.10`.
- ODBC local: apenas drivers legados `SQL Server` 32/64-bit. Nao foi encontrado Microsoft ODBC Driver 18 na WKS.
- Rede: `SQL2022-4:1433` respondeu com sucesso. `10.20.1.104:1433` nao respondeu.
- VM mais potente: `REDES-RAPHAEL`, Windows 11 Pro, IP `10.20.1.104`, com Docker Desktop, SSMS 22, ODBC Driver 18 e OLE DB Driver 19.

Decisao tecnica: SQL Auth usa o pacote `mssql` com driver `tedious` e nao depende de ODBC. Windows Auth fica suportado por caminho diagnostico, mas requer `msnodesqlv8` e Microsoft ODBC Driver 18 na VM web.

## Stack

- Backend: Node.js 24, TypeScript, Fastify.
- SQL Server: `mssql`, consultas parametrizadas, somente leitura.
- SQLite local: `sql.js` persistido em `data/app.sqlite`, sem dependencia nativa.
- Frontend: React, Vite, TypeScript.
- Seguranca: cookie HTTP-only, bcryptjs, RBAC, Helmet, CORS restrito, rate limit, auditoria local.

## Instalar

```powershell
cd C:\Users\20386\certidao\mvp-certidoes-etcm
npm install
Copy-Item .env.example .env
```

Edite `.env` antes de uso real:

- Troque `AUDIT_HASH_SALT`.
- Troque `SESSION_SECRET`.
- Troque `ADMIN_INITIAL_PASSWORD`.
- Configure credenciais SQL Server se houver.

## Preflight obrigatorio antes das telas

Antes de validar React, dashboard ou consulta funcional, rode o diagnostico critico de conexao e driver:

```powershell
npm run preflight
```

Esse comando valida:

- versoes locais de Node/npm/Python;
- drivers ODBC SQL Server instalados;
- conectividade TCP com `SQLSERVER_HOST:SQLSERVER_PORT`;
- modo de autenticacao configurado;
- `SELECT 1` no SQL Server real;
- identidade efetiva do login;
- permissao `SELECT`;
- ausencia detectavel de permissoes de escrita/DDL como `INSERT`, `UPDATE`, `DELETE`, `ALTER`, `CONTROL`, `db_datawriter`, `db_ddladmin` e `db_owner`.

O preflight retorna erro se o app estiver em modo demo, se faltar credencial, se o driver necessario nao existir, se a conexao falhar ou se o login nao estiver restrito a leitura. Corrija isso antes de apresentar telas como validacao do MVP real.

## Configurar SQL Server

Modo SQL Authentication:

```env
SQLSERVER_AUTH_MODE=sql
SQLSERVER_HOST=<host-da-replica>
SQLSERVER_PORT=1433
SQLSERVER_DATABASE=etcm
SQLSERVER_USER=usuario_leitura
SQLSERVER_PASSWORD=senha
APP_DEMO_MODE=auto
```

Modo Windows Auth:

```env
SQLSERVER_AUTH_MODE=windows
SQLSERVER_ODBC_DRIVER=SQL Server
SQLSERVER_DOMAIN=TCM
SQLSERVER_USER=20386
SQLSERVER_PASSWORD=
```

Na WKS atual foi encontrado apenas o driver ODBC legado `SQL Server`. Com esse driver, use `SQLSERVER_ENCRYPT=false`; nos testes locais o driver legado travou com `Encrypt=yes`. Para usar criptografia moderna, instale o Microsoft ODBC Driver 18 na VM e configure `SQLSERVER_ODBC_DRIVER=ODBC Driver 18 for SQL Server` e `SQLSERVER_ENCRYPT=true`.

O pacote Node de Windows Auth e instalado localmente no projeto:

```powershell
npm install msnodesqlv8
```

Sem credenciais SQL, `APP_DEMO_MODE=auto` sobe o MVP em modo demonstracao.

## Preparar SQLite

```powershell
npm run db:setup
```

Isso cria tabelas locais, versao de regra e o admin inicial.

## Executar

Desenvolvimento:

```powershell
npm run dev
```

Producao local:

```powershell
npm run build
npm run start
```

Por padrao a aplicacao escuta em `0.0.0.0:8081` e deve abrir em:

```text
http://10.20.1.214:8081
```

A porta `8080` fica reservada para o Eucides. Nao suba este MVP nela.

Se a porta `8081` estiver ocupada, escolha outra:

```powershell
$env:APP_PORT="8082"
$env:APP_BASE_URL="http://10.20.1.214:8082"
npm run start
```

## Scripts

```powershell
npm run preflight
npm run diagnostics
npm run check
npm run test
npm run build
npm run db:setup
npm run start
```

`npm run check` executa typecheck do backend, typecheck do frontend e testes unitarios.

## Login inicial

Usuario: valor de `ADMIN_INITIAL_USER`, padrao `admin`.

Senha: valor de `ADMIN_INITIAL_PASSWORD`.

Troque a senha e os segredos antes de qualquer uso institucional.

## Endpoints principais

- `GET /health`
- `GET /health/db`
- `GET /health/local-db`
- `GET /version`
- `POST /api/auth/login`
- `GET /api/dashboard`
- `GET /api/certidoes/consulta-cnpj/:cnpj`
- `GET /api/certidoes/consulta-cnpj/:cnpj/relatorio.md`
- `GET /api/cnpj/:cnpj`
- `GET /api/cnpj/:cnpj/details`
- `POST /api/feedback`
- `GET /api/audit` somente admin
- `POST /api/public/certidoes/pj/consultar` **publico, sem login** (certidao PJ preliminar)

## Pagina publica de certidao PJ (sem login)

Rota SPA aberta: `http://localhost:5173/emissao-certidoes` (dev) ou `http://<host>:<porta>/emissao-certidoes` (build). Aliases: `/certidoes`, `/certidoes/pj`. Layout inspirado no portal do TCM-SP (recriado localmente, sem CDN/assets externos).

Modalidades implementadas (decisao do Ramon, regra `2026.07.02-pj-1` em `src/server/domain/services/pjCertidaoService.ts`):

1. **"Nao ha processo autuado tendo como interessada a requerente"** — sem vinculo processual gera previa de certidao com marca d'agua; com vinculo, exibe alerta e encaminha para analise manual.
2. **"Nao constam contas julgadas irregulares em processos transitados em julgado nos ultimos 8 anos"** — janela de 8 anos sobre `data_fim_transito_julgado` + termos de alerta do dicionario; irregularidade na janela, julgamento ambiguo ou dado insuficiente encaminham para analise manual.

Toda saida e **previa de MVP sem validade oficial**. Controles compensatorios da rota publica: POST (CNPJ fora da URL), rate limit por IP, auditoria com hash + mascara (nunca CNPJ completo, nunca razao social). Cenarios demo (mock): sufixo `91` sem processo; `01` com processo/negativa 8 anos; `02` irregular transitado; `09` ambiguo; `00` nao localizado.

## Garantias implementadas

- Nenhum endpoint aceita SQL livre.
- Queries SQL Server sao parametrizadas.
- Camada SQL bloqueia `INSERT`, `UPDATE`, `DELETE`, `MERGE`, `TRUNCATE`, `DROP`, `ALTER`, `CREATE`, `EXEC`.
- O banco `etcm` e tratado como somente leitura.
- Logs e auditoria nao gravam CNPJ em claro; gravam hash SHA-256 com salt e mascara.
- CNPJ e mascarado na interface, API e relatorio interno; o valor completo e usado apenas internamente para consulta e hash.
- Regra de classificacao versionada em `src/server/domain/rules/riskRules.ts`.
- Resultado preliminar padronizado com `NADA_ENCONTRADO`, `SEM_EVIDENCIA_RELEVANTE`, `POSSIVEL_PENDENCIA`, `POSSIVEL_IMPEDIMENTO`, `DADOS_INCONSISTENTES` e `NECESSITA_VALIDACAO_HUMANA`.
- Evidencias padronizadas em `evidenciasPadronizadas` com id, tipo, origem, schema/tabela/campo, valor mascarado ou nao sensivel, descricao, peso, qualidade e observacoes.
- Health check de SQL Server e SQLite.
- Modo demo quando SQL Server esta sem credenciais ou indisponivel.

## Fluxo automatico

A consulta de CNPJ agora separa a classificacao tecnica da decisao operacional automatica.

O campo `fluxoAutomatico` informa:

- se o caso pode seguir como `CANDIDATO_A_LIBERACAO_PRELIMINAR`;
- se e `SEM_VINCULO_PRELIMINAR_LOCALIZADO`;
- se exige `REVISAO_OBRIGATORIA`;
- se e `ALERTA_FORTE_REVISAO_PRIORITARIA`;
- se ha `DADOS_INSUFICIENTES`.

Quando ha revisao manual, a tela mostra `Evidencias para revisao manual` com os processos que motivaram a excecao. Alertas fortes como `IRREGULAR` ou `MULTA` aparecem primeiro, seguidos por ambiguidade, ausencia de julgamento, lista truncada, duplicidade cadastral e perfil institucional/indefinido.

Exemplo: um CNPJ com processo `TC/999001/2099` contendo `EXECUCAO CONTRATUAL - IRREGULAR` com transito localizado nao segue automaticamente; ele e encaminhado para revisao prioritaria.

Para aproximar a automacao de 100%, a decisao automatica nao depende mais da lista visual limitada. O backend calcula `decisionFacts` por consultas SQL agregadas sobre todos os vinculos estruturados da trilha principal. A tela pode exibir uma amostra limitada de processos, mas o campo `decisaoUsouTodosVinculos=true` indica que a decisao usou o conjunto completo na agregacao SQL.

A tela `Lote` permite colar ate 100 CNPJs e processar todos automaticamente. O resultado separa `AUTO_PRE_APROVADO`, `SEM_VINCULO_PRELIMINAR_LOCALIZADO`, `REVISAO_OBRIGATORIA`, `ALERTA_FORTE_REVISAO_PRIORITARIA` e `DADOS_INSUFICIENTES`.

## Tela Nada Consta

A tela `Nada Consta` permite digitar um CNPJ e gerar uma previa nao oficial somente quando o CNPJ nao e localizado no cadastro de pessoa juridica da base replicada analisada.

Essa previa informa `CNPJ nao localizado no cadastro analisado` e traz marca d'agua `PREVIA NAO OFICIAL`. Ela nao substitui validacao institucional e nao emite certidao negativa automaticamente.

## Regra atual

Versao: `2026.06.30-mvp-1`.

Os termos de julgamento usados pelas regras, pelo SQL e pelo modo demo vem de um dicionario unico versionado (`src/server/domain/rules/julgamentoDicionario.ts`, versao `2026.07.02-dic-1`), conforme recomendacao 4 do `deep-research-report.md`. Calibracoes com Ramon/CP devem alterar somente o dicionario e registrar nova versao. O dicionario completo e visivel em `GET /api/admin/rules`.

Classes:

- `01_ALERTA_FORTE_COM_TRANSITO`
- `02_ALERTA_FORTE_SEM_TRANSITO`
- `03_REVISAO_CLASSIFICACAO_AMBIGUA`
- `04_REVISAO_SEM_JULGAMENTO_RELEVANTE`
- `05_APARENTEMENTE_FAVORAVEL_COM_TRANSITO`
- `09_BAIXA_RELEVANCIA_OU_RESIDUAL`
- `SEM_VINCULO_LOCALIZADO`
- `CNPJ_NAO_LOCALIZADO_NO_CADASTRO`

## Testes

Cobertura atual (52 testes):

- normalizacao, mascara, hash e validacao de CNPJ;
- regras conservadoras de classificacao;
- dicionario versionado de julgamentos (inclusive guarda anti-injecao do SQL gerado);
- casos curados de prova: 8 cenarios do deep-research-report (sem vinculo, alerta com/sem transito, ambiguo, previdenciario, duplicado, favoravel, indefinido) em `src/server/domain/rules/casosProva.test.ts`;
- data quality e classificacao com evidencias simuladas;
- taxonomia preliminar padronizada, evidencias estruturadas e sanitizacao de logs.

Rodar:

```powershell
npm run check
```

## Troubleshooting

`/health/db` retorna modo demonstracao:

- Falta usuario/senha SQL em `.env`; ou
- `APP_DEMO_MODE=true`; ou
- Windows Auth foi configurado sem `msnodesqlv8`/ODBC Driver 18.

`SQL2022-4` nao conecta:

```powershell
Test-NetConnection SQL2022-4 -Port 1433
```

Se falhar, validar DNS, firewall, instancia SQL, porta TCP e permissao de rede.

Erro de permissao SQL:

- Confirmar que o usuario tem apenas leitura e `VIEW DEFINITION`.
- Nao conceder permissao de escrita ao MVP.

Porta 8081 ocupada:

```powershell
Get-NetTCPConnection -LocalPort 8081
```

Use outra porta via `APP_PORT`. A porta `8080` deve continuar reservada para o Eucides.

## Documentacao

- `docs/diagnostico-repositorio.md` — stack, lacunas, riscos e plano por etapas.
- `docs/backlog-pesquisa-para-mvp.md` — 24 aprendizados do `deep-research-report.md` rastreados ate o codigo.
- `docs/arquitetura-mvp.md` — camadas, trilha `cod_protocolo`, versionamento e resiliencia.
- `docs/lgpd-e-seguranca.md` — finalidade, dados tratados, controles e checklist operacional.
- `docs/guia-validacao-com-ramon.md` — checklist juridico, roteiro demo e rodada com dados reais.
- `docs/handoff-codex.md` — estado da ultima sessao e proximos passos exatos para continuidade.
- `docs/handoff-final.md` — estado final desta rodada, comandos, arquivos, riscos e proximos passos.

## Proximos passos

1. Validar credenciais reais de leitura no host da replica indicado pela NTI.
2. Conferir nomes/colunas das tabelas em ambiente real com `VIEW DEFINITION`.
3. Calibrar dicionario de julgamento com Ramon/CP.
4. Adicionar tela administrativa de usuarios.
5. Criar amostras validadas para medir falso positivo/falso negativo.
6. Definir rotina de backup do `data/app.sqlite` e `logs/app.log`.

## Frente de saneamento da base historica (2026-07-07)

Camada de saneamento automatico que roda em paralelo a base clonada (`etcm`, SOMENTE leitura), materializando uma visao curada local (SQLite, tabelas `saneamento_*`) versionada por run, para validacao humana antes de qualquer uso em producao. Documentacao completa em `docs/saneamento/` (00 = diagnostico, 11 = handoff).

```powershell
npm run saneamento:profile   # diagnostico agregado somente leitura -> data/saneamento/reports
npm run saneamento:run       # mock/dry-run por padrao; real exige SANEAMENTO_ALLOW_REAL_RUN=true
npm run saneamento:export       # CSV/JSON mascarados -> data/saneamento/exports
npm run saneamento:export:cnpjs # XLSX restrito com inventario de CNPJs/empresas
npm run saneamento:report    # relatorio executivo Markdown
npm run saneamento:all       # tudo acima em sequencia
```

Regras absolutas: nenhuma escrita em `etcm`; nenhum CPF em qualquer artefato; nenhum CNPJ completo em logs, SQLite, relatorios Markdown ou CSV/JSON mascarados. A unica excecao deliberada e o XLSX restrito `inventario_cnpjs_empresas_RESTRITO_*.xlsx`, ignorado pelo Git, para saneamento interno de cadastro PJ. Ambiguidade vira revisao manual, nunca decisao automatica. Rotas admin em `/api/admin/saneamento/*` (RBAC admin) e pagina interna "Saneamento". Feature flag `ENABLE_SANEAMENTO_LAYER=true` faz a certidao PJ responder primeiro pela camada saneada, com fallback registrado para a consulta direta.

## Busca ampliada de processos PJ (2026-07-10, caso 36 x 37)

A consulta publica de certidao PJ busca processos em camadas com explicabilidade por processo (motivada pelo caso Fundacao Dorina Nowill: 36 processos na busca simples vs 37 no sistema do analista — um cadastro legado usa "P/" no lugar de "PARA"):

1. CNPJ exato normalizado;
2. consolidacao de pessoas do eTCM (grupo principal + substituidos; descoberta por metadados com fallback seguro);
3. nome normalizado (LIKE parametrizado, acento-insensivel);
4. abreviacoes controladas ("PARA" <-> "P/", dicionario versionado `2026.07.10-abrev-1`).

A resposta da API traz `buscaAmpliada` (processos unicos, totais por origem de match, confianca, avisos) e a UI mostra o painel "Busca ampliada — origem dos processos localizados". Match por abreviacao NUNCA decide sozinho: sempre revisao manual.

```powershell
npm run validacao:dorina   # gera data/saneamento/reports/validacao_fundacao_dorina_nowill.md
                           # mock: $env:ENABLE_MOCK_DATA='true' antes do comando
```

Validacao real (2026-07-10): 37 processos atingidos; o 37o (TC/******/1992) veio da variante "P/ CEGOS". Detalhes em `docs/saneamento/12_descoberta_consolidacao_pessoas_e_abreviacoes.md` e `13_analise_codigo_legado_consolidacao_pessoas.md`.

## Corte temporal fixo da certidao PJ (2026-07-14)

O criterio temporal da modalidade "contas julgadas irregulares" passou a ser
um **corte FIXO em 19/08/2018 (inclusive)** sobre a data de fim do transito em
julgado — regra operacional definida com o DBA (`CERTIDAO_CNPJ_CUTOFF_DATE`,
fonte unica em `src/server/domain/rules/temporalCutoff.ts`). O sistema **nao**
calcula "hoje menos 8 anos" (ha teste garantindo a independencia da data
atual e as fronteiras 18/08 fora, 19/08 e 20/08 dentro). Julgamentos com
transito anterior ao corte permanecem rastreaveis como FORA_DO_CORTE_TEMPORAL
— nunca sao confundidos com inexistencia de processo. Cada resposta da API
carrega o bloco `regraTemporal` (data de corte, campo temporal avaliado e
versao da regra) para auditoria/reprodutibilidade.

**Escopo da 1a fase: Pessoa Juridica/CNPJ.** Pessoa fisica/CPF esta fora do
escopo funcional (nenhuma funcionalidade nova de CPF; dados de PF sao usados
apenas em predicados de exclusao de homonimos, sem selecionar CPF). Matriz de
evidencias das fontes institucionais em `docs/analise-fontes-certidoes.md`;
regras ainda nao validadas em `docs/pendencias-regra-negocio.md`.
