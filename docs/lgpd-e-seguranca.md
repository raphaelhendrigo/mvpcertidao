# LGPD e seguranca do MVP

## Finalidade e base legal (recomendacao juridica — validar com encarregado/DPO)

- **Finalidade explicita**: triagem preliminar interna de CNPJs para apoiar a futura analise de certidoes no TCM-SP. Nao ha emissao de certidao nem decisao automatizada final.
- **Base legal candidata**: tratamento pelo poder publico para execucao de politicas publicas e exercicio de competencia legal (LGPD art. 7, III e art. 23), sem consentimento, mas com dever de finalidade, transparencia e indicacao de encarregado (arts. 23-30).
- CNPJ e dado de pessoa juridica, mas a base contem dados de pessoas fisicas (responsaveis, interessados); o MVP evita exibi-los e **nunca exibe CPF**.
- Pendencia institucional: formalizar aviso interno de privacidade, responsaveis e registro no inventario de dados do TCM-SP.

## Dados tratados

| Dado | Onde | Protecao |
|---|---|---|
| CNPJ consultado | Tela, API | Mascarado na resposta (`XX.***.***/****-XX`); completo apenas em memoria durante a consulta parametrizada |
| CNPJ em logs/auditoria | SQLite local, `logs/app.log` | NUNCA em claro: hash SHA-256 com salt (`AUDIT_HASH_SALT`) + mascara |
| Processos/julgamentos | Tela, relatorio interno | Somente identificadores processuais e descricoes de julgamento; sem dados pessoais de PF |
| Usuarios internos | SQLite local | Senha com bcrypt; sessao em cookie HTTP-only; RBAC |
| Feedback de analistas | SQLite local | Texto livre — orientacao operacional: nao incluir dados pessoais no texto |

## Controles implementados (fato observado no codigo)

1. Banco `etcm` somente leitura: bloqueio regex de `INSERT/UPDATE/DELETE/MERGE/TRUNCATE/DROP/ALTER/CREATE/EXEC` em `sqlServer.ts` + `readOnlyIntent` + principio do menor privilegio (login com SELECT e VIEW DEFINITION apenas; verificado por `npm run preflight`).
2. Todas as queries parametrizadas (`@cnpj` via `sql.VarChar(14)`); nenhum endpoint aceita SQL livre. Fragmentos LIKE do dicionario de julgamento vem de constantes internas com whitelist de caracteres (`julgamentoDicionario.ts`).
3. `TOP (500)` e agregacao SQL para evitar extracao em massa; rate limit (120 req/15min por padrao); paginacao/limite no lote (100 CNPJs).
4. Sem integracao externa: nenhum dado real sai da rede interna; sem chamadas a APIs de terceiros.
5. Segredos apenas em `.env` (fora do versionamento); `.env.example` com placeholders `trocar-este-valor`.
6. Helmet, CORS restrito a `SECURITY_CORS_ORIGIN`, cookies HTTP-only.
7. Trilha de auditoria em toda consulta: data/hora, usuario, CNPJ mascarado + hash, classe retornada, tempo de execucao, erro tecnico.
8. Resultado sempre rotulado como **preliminar** e **nao substitui certidao oficial**; tela Nada Consta gera apenas previa com marca d'agua.

## Riscos e mitigacoes (do deep-research-report.md)

| Risco | Impacto | Mitigacao no MVP |
|---|---|---|
| Interpretacao como certidao final | Alto | Rotulo ostensivo, revisao humana obrigatoria nas filas 1-5, versao da regra registrada |
| Exposicao de dados pessoais | Alto | Mascara por padrao, sem CPF, hash com salt em logs, RBAC |
| Compartilhamento sem finalidade | Alto | Este documento + aviso interno pendente de formalizacao |
| Resultado incorreto por base legada | Alto | Explicabilidade obrigatoria, regra conservadora, fallback para revisao, data quality versionado |
| Indisponibilidade do SQL remoto | Medio/alto | Pool, timeout, circuit breaker, modo demo, health checks |
| Uso por perfil nao autorizado | Medio/alto | Login local + RBAC + auditoria; identidade corporativa pos-MVP |
| Consulta em massa | Medio | Rate limit, TOP, limite de lote, sem SQL livre, exportacao apenas mascarada |

## Rota publica de certidao PJ (sem login) — controles compensatorios

A pagina `/emissao-certidoes` e o endpoint `POST /api/public/certidoes/pj/consultar` sao abertos por decisao de desenho (consulta preliminar de certidao e servico publico nos tribunais de referencia). Controles compensatorios implementados:

1. CNPJ trafega no corpo do POST, nunca na URL (nao vaza em logs de acesso/proxy).
2. Rate limit global por IP (`anon:ip`) permanece aplicado.
3. Auditoria anonima: data/hora, IP, modalidade, classe, tempo de resposta, hash SHA-256 com salt e CNPJ mascarado — NUNCA CNPJ completo.
4. Razao social informada pelo usuario aparece apenas na previa exibida; nao e gravada em log nem auditoria (coberto por teste automatizado).
5. Saida sempre rotulada como previa de MVP sem validade oficial, com marca d'agua; casos com vinculo/irregularidade/ambiguidade nao geram previa e indicam analise manual.
6. Nenhuma alteracao na autenticacao das areas administrativas (coberto por teste: `/api/admin/*` e `/api/cnpj/*` seguem 403 sem sessao).
7. Sem captcha nesta fase (decisao registrada); reavaliar antes de qualquer exposicao fora da rede interna.

## Checklist operacional antes de uso institucional

- [ ] Trocar `AUDIT_HASH_SALT`, `SESSION_SECRET` e `ADMIN_INITIAL_PASSWORD`.
- [ ] Confirmar que o login SQL tem apenas leitura (`npm run preflight` deve passar).
- [ ] Formalizar finalidade e aviso de privacidade com o encarregado LGPD do TCM-SP.
- [ ] Definir retencao/backup de `data/app.sqlite` e `logs/app.log`.
- [ ] Restringir acesso a VM web (10.20.1.214) a usuarios da CP.

## Adendo 2026-07-07 — frente de saneamento

A frente de saneamento (docs/saneamento) segue os mesmos controles deste documento e acrescenta:

- Tabelas locais `saneamento_*` armazenam apenas `cnpj_hash` (SHA-256 + salt), `cnpj_masked`, `nome_hash` e `nome_preview` truncado (<= 20 chars). CPF NUNCA e lido em conteudo (apenas predicado IS NULL para detectar cadastro legado).
- Exports e relatorios passam por guarda ativa (`contemDadoSensivel`) que ABORTA o arquivo se detectar CNPJ/CPF em claro; coberto por testes.
- Rotas `/api/admin/saneamento/*` exigem perfil admin e passam pela auditoria padrao.
- Base `etcm` permanece somente leitura (guarda `assertReadOnly`); escrita apenas em SQLite local e `data/saneamento/`.
- Nenhuma decisao automatizada: candidatos a automacao exigem validacao humana com meta de falso negativo ZERO (doc 07 de saneamento).
- Matriz de riscos especifica: `docs/saneamento/09_matriz_riscos_lgpd_seguranca.md`.

## Adendo 2026-07-10 — busca ampliada e consolidacao de pessoas

- A tela legada de consolidacao exibe CPF/CNPJ completos; o MVP NAO reproduz isso na API/UI/logs/relatorios. A resposta `buscaAmpliada` expoe apenas: numero de processo (identificador publico TC), `cod_pessoa`, origem/confianca do match e um preview truncado do nome do cadastro — nunca CNPJ completo, nunca CPF (testado em `publicCertidaoRoutes.test.ts`).
- Excecao operacional controlada: o comando `npm run saneamento:export:cnpjs` gera o XLSX restrito `data/saneamento/exports/inventario_cnpjs_empresas_RESTRITO_*.xlsx` com CNPJs completos de PJ para saneamento interno. Esse arquivo e ignorado pelo Git; console, logs e relatorio Markdown do comando permanecem sem CNPJ completo e sem CPF.
- O relatorio `data/saneamento/reports/validacao_fundacao_dorina_nowill.md` e auditado por regex ao final da geracao (falha se detectar CNPJ de 14 digitos ou CPF em claro).
- A descoberta de tabelas de consolidacao usa apenas INFORMATION_SCHEMA (metadados); identificadores descobertos passam por whitelist `^[A-Za-z0-9_]+$` antes de entrar na query (valores sempre parametrizados) e tudo passa por `assertReadOnly`.
- Nenhum ViewState/EventValidation/cookie/URL interna do codigo legado foi copiado; nao ha scraping nem automacao da tela legada.

## Adendo 2026-07-25 - banco gravavel proprio (SQL Server local, AF-13/ADR-020)

O MVP passou a ter um banco gravavel PROPRIO na estacao (`WKS-RAMON`): SQL Server
2022 Express, instancia `MVPCERTIDOES`, banco `mvp_certidoes_lab`. Ele e SEPARADO
e PARALELO a base institucional; a base `etcm` permanece REMOTA e SOMENTE LEITURA,
e nenhuma escrita foi feita nela em nenhum momento desta frente.

Controles aplicados:

- **Superficie de rede minima.** Porta TCP 14333 fixa, Named Pipes e SQL Browser
  desabilitados, NENHUMA regra de firewall criada. A instancia so responde em
  `localhost`; nao ha exposicao a rede nem a internet.
- **Menor privilegio verificado, nao apenas declarado.** A identidade da aplicacao
  (processo nao elevado) NAO e `sysadmin` nem `db_owner`. Foi testado: `SELECT` em
  `app` e `INSERT` em `audit` funcionam; `UPDATE`/`DELETE` em `audit`,
  `CREATE TABLE`, `CREATE DATABASE`, `BACKUP DATABASE` e `sp_configure` sao NEGADOS.
  Auditoria e **append-only** para a aplicacao (`DENY UPDATE, DELETE` em `audit`).
- **Sem segredo novo.** Autenticacao Windows integrada: nao ha usuario nem senha do
  banco no `.env`, no codigo, nos logs ou nos scripts. O login `sa` esta desabilitado
  e o modo e Windows-only (`IsIntegratedSecurityOnly = 1`).
- **Credenciais nao reutilizadas.** O pool gravavel do MVP e construido em modulo
  proprio, a partir de variaveis `APP_DB_*`, sem qualquer relacao com as
  `SQLSERVER_*` do `etcm`. Guardas de codigo (`etcmGuard.ts`) RECUSAM iniciar,
  migrar ou conectar se o alvo gravavel for ou colidir com `etcm`, inclusive com
  verificacao pos-conexao (`SELECT DB_NAME()`).
- **Acessos genericos removidos.** `guest` sem `CONNECT` no banco;
  `BUILTIN\Usuarios` sem `CONNECT SQL`; dono do banco transferido para `sa`
  (desabilitado) para que a identidade da aplicacao nao seja `dbo`.
- **Conexao cifrada.** `Encrypt=yes`. O `TrustServerCertificate=yes` e excecao
  LOCAL explicita (certificado autoassinado, destino `localhost`, sem trafego
  saindo da maquina) e esta PROIBIDO como padrao de producao ou para host remoto.
- **Minimizacao preservada na migracao.** A copia do SQLite para o SQL Server
  moveu exatamente os mesmos campos ja existentes - `cnpj_hash`, `cnpj_masked`,
  `nome_hash`, `nome_preview` truncado. NENHUM CNPJ completo, CPF ou razao social
  completa foi introduzido. Nao houve enriquecimento nem nova coleta.
- **Base institucional nao copiada.** Nada do `etcm` foi replicado, restaurado ou
  materializado no banco do MVP. Os scripts de provisionamento e backup ABORTAM se
  o alvo for `etcm` ou se a instancia nao for `MVPCERTIDOES`.
- **Backups protegidos.** Diretorio `C:\sqlbackup\MVPCERTIDOES` com heranca de ACL
  removida (apenas SYSTEM, Administradores e a conta de servico da instancia).
  Backups NUNCA sao versionados no Git. A aplicacao tem `DENY BACKUP DATABASE`.
- **Logs sem parametro sensivel.** O provider registra apenas metadados de erro
  (tentativa/limite); valores de parametros nunca sao logados.
- **Concorrencia (integridade).** O lock de escrita do sql.js elimina a perda
  silenciosa de gravacoes entre servidor e CLI - inclusive de registros de
  AUDITORIA, que antes podiam ser sobrescritos sem erro.

Pendencias de seguranca registradas (ver ADR-020): aplicar Cumulative Update
(instancia em RTM); avaliar conta de servico Windows DEDICADA para a aplicacao,
ja que hoje aplicacao e administrador sao a mesma conta separada apenas pelo
nivel de elevacao (UAC).


## Adendo 2026-10-07 — emissão por CNPJ (ADR-025)

- **Receita Federal:** só o CNPJ sai para o espelho de terceiro (BrasilAPI). Nunca vão nome, usuário ou finalidade. A base mensal da RFB é importada em banco próprio (`rfb_cnpj_AAAAMM`) **sem** sócios/QSA e **sem** Simples/MEI, e o CPF anexado ao nome do empresário individual é removido na importação. A leitura usa usuário sem login (`rfb_leitor`) com SELECT só no esquema `rfb`.
- **Recorte do eTCM no banco do piloto:** razão social e nome de cadastros PJ e de cadastros legados "pessoa física sem CPF", necessários para a busca ampliada não perder PJ antiga sem CNPJ. Nenhuma coluna de CPF é selecionada, e pessoas físicas com CPF ficam fora, exceto a chave que também é PJ (nesse caso só a razão social é guardada). O recorte substituído tem as linhas apagadas.
- **Evidência:** hash do registro da Receita e campos usados; a resposta bruta do espelho não é guardada.
- **Auditoria:** quem consultou, conferiu, emitiu e decidiu (principal da sessão); CNPJ só como hash e máscara; classe, versões de regra, fonte e referência da Receita; sem razão social em log.
- **Rotas:** só autenticadas, com guarda de troca de senha, capacidade específica, `zod .strict()`, CNPJ no corpo, `no-store` e rate limit por usuário. A verificação anônima devolve só natureza, número e validade. O relatório do lote leva o CNPJ mascarado, e a lista completa fica na tela autenticada.
