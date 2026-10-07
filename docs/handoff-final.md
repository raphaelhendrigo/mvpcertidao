# Handoff final da rodada Codex

> ⚠️ **CLASSIFICACAO DO AMBIENTE (decisao formal do autor, 2026-07-26).**
> Esta VM e **exclusivamente** ambiente de desenvolvimento, teste, pesquisa,
> demonstracao e **homologacao interna**. **Nao e producao** e **nao emite
> certidoes oficiais**. Onde o texto historico abaixo disser "producao local",
> "deploy de producao" ou equivalente, leia **homologacao interna**. As
> expressoes originais foram preservadas apenas como registro do que se escreveu
> na epoca.


Data: 2026-07-02. Projeto: `C:\Users\20386\certidao\mvp-certidoes-etcm`.

> **ATUALIZACAO (mesma data, rodada Claude Code posterior):** ver a secao
> "Rodada adicional: fontes financeiras + pagina publica de certidao PJ" no
> fim deste arquivo. Baseline atual: **72 testes passando**, `npm run build` OK,
> pagina publica `/emissao-certidoes` validada end-to-end em modo mock.

## Estado final

O MVP segue como aplicacao Node/TypeScript/Fastify + React/Vite, com SQLite local para usuarios/auditoria/feedback e SQL Server real tratado como fonte somente leitura. O diretorio nao e um repositorio Git local: `git status --short --branch` retornou `fatal: not a git repository`.

O modo mock/demonstracao permanece funcional por `ENABLE_MOCK_DATA=true` ou `ENABLE_REAL_DB=false`. A API de consulta agora tambem expõe o endpoint canonico `GET /api/certidoes/consulta-cnpj/:cnpj`, mantendo os aliases antigos `GET /api/cnpj/:cnpj` e `/details`.

Ao fim desta rodada, ha um servidor de desenvolvimento em modo mock rodando em segundo plano:

- Frontend: `http://localhost:5173`
- Backend: `http://localhost:8082`
- Log: `logs/dev-server-8082.log`

## O que ja estava feito

- CNPJ: normalizacao, validacao de digitos, mascara e hash com salt.
- SQL Server: consultas parametrizadas, `TOP`, timeout, circuit breaker e bloqueio de DML/DDL.
- Regras: motor conservador versionado e dicionario versionado de julgamentos.
- Modo demo: cenarios deterministas por sufixo de CNPJ.
- Auditoria: SQLite local com CNPJ hash + mascara.
- Frontend: consulta, lote, Nada Consta preliminar, detalhes, dashboard, auditoria e feedback.
- Docs principais: diagnostico, backlog, arquitetura, LGPD, guia Ramon e handoff anterior.

## O que foi completado nesta rodada

- Endpoint canonico `GET /api/certidoes/consulta-cnpj/:cnpj` e relatorio Markdown em `/api/certidoes/consulta-cnpj/:cnpj/relatorio.md`.
- Resposta da consulta sempre com CNPJ mascarado (`cnpj` e `cnpjMasked`), sem retorno de CNPJ completo por perfil.
- Taxonomia padronizada em `resultadoPreliminar`: `NADA_ENCONTRADO`, `SEM_EVIDENCIA_RELEVANTE`, `POSSIVEL_PENDENCIA`, `POSSIVEL_IMPEDIMENTO`, `DADOS_INCONSISTENTES`, `NECESSITA_VALIDACAO_HUMANA`.
- Evidencias padronizadas em `evidenciasPadronizadas` com id, tipo, origem, schema/tabela/campo, valor mascarado ou nao sensivel, descricao, peso, qualidade e observacoes.
- Data quality ampliado para interessado/perfil pouco claro, interessado sem CNPJ, evidencia sem decisao clara, julgamento sem data e pendencia sem situacao definida.
- Frontend atualizado para mostrar resultado padronizado, qualidade dos dados, evidencias padronizadas, copiar resumo tecnico e exportar relatorio interno.
- Tela de lote deixou de renderizar CNPJ completo nos resultados.
- Proxy do Vite deixou de apontar fixo para `localhost:8080` e passou a usar `VITE_BACKEND_URL` ou `APP_PORT`.
- Logs: sanitizacao testavel para CNPJ e e-mail; console tambem usa mensagem sanitizada.
- `.env.example` sem host institucional preenchido por padrao.
- `SELECT *` remanescente em CTE foi trocado por lista explicita de colunas.

## Arquivos criados

- `src/server/utils/logger.test.ts`
- `docs/handoff-final.md`

## Arquivos modificados

- `.env.example`
- `README.md`
- `docs/arquitetura-mvp.md`
- `docs/diagnostico-repositorio.md`
- `docs/lgpd-e-seguranca.md`
- `src/server/config/env.ts`
- `src/server/db/migrations.ts`
- `src/server/domain/repositories/cnpjRepository.ts`
- `src/server/domain/services/cnpjClassificationService.ts`
- `src/server/domain/services/cnpjClassificationService.test.ts`
- `src/server/domain/services/dataQualityService.ts`
- `src/server/domain/services/dataQualityService.test.ts`
- `src/server/domain/services/internalReportService.ts`
- `src/server/routes/adminRoutes.ts`
- `src/server/routes/cnpjRoutes.ts`
- `src/server/utils/logger.ts`
- `src/client/src/types.ts`
- `src/client/vite.config.ts`
- `src/client/src/pages/ConsultaCnpj.tsx`
- `src/client/src/pages/DetalhesCnpj.tsx`
- `src/client/src/pages/NadaConsta.tsx`
- `src/client/src/pages/ProcessamentoLote.tsx`
- `dist/` regenerado por `npm run build`

## Comandos executados

- `git status --short --branch` (falhou: sem `.git`)
- `Get-ChildItem -Force`
- `Get-ChildItem -Recurse -File | Sort-Object LastWriteTime -Descending`
- `rg --files`
- leituras de `README.md`, `package.json`, `.env.example`, `deep-research-report.md` e docs obrigatorios
- leituras dos principais arquivos de backend/frontend
- `npm run check`
- `npm run build`
- servidor dev iniciado em modo mock com `APP_PORT=8082` e `VITE_BACKEND_URL=http://localhost:8082`
- `Invoke-RestMethod http://localhost:8082/health` (retornou `demoMode: true`)
- `Invoke-WebRequest http://localhost:5173` (HTTP 200)

## Testes executados

- `npm run check`: passou.
  - TypeScript servidor: passou.
  - TypeScript frontend: passou.
  - Vitest: 8 arquivos, 52 testes, todos passando.
- `npm run build`: passou.
  - Vite client build: passou.
  - `tsc -p tsconfig.server.json`: passou.

## Erros

- Nao ha Git local, portanto nao foi possivel produzir diff/status versionado.
- Nenhuma falha de teste ou build apos as alteracoes.
- Nao foi executada consulta contra o SQL Server real.

## Como rodar em modo mock

```powershell
cd C:\Users\20386\certidao\mvp-certidoes-etcm
$env:ENABLE_MOCK_DATA="true"
$env:ENABLE_REAL_DB="false"
npm run db:setup
npm run dev
```

Abrir o frontend em `http://localhost:5173`. O backend usa `APP_PORT` (padrao `8081`) e responde `GET /health`.

## Banco real com seguranca

No `.env` real, configurar host/base/credenciais fora do versionamento. Para SQL Auth, usar usuario somente leitura; para Windows Auth, validar driver e identidade efetiva. Antes de qualquer validacao institucional, executar:

```powershell
npm run preflight
```

O preflight precisa confirmar conectividade, `SELECT`, identidade do login e ausencia de permissoes de escrita/DDL. O MVP nao executa DDL/DML no SQL Server real.

## Pendencias

- Validar com Ramon/Coordenadoria Processual a taxonomia, criterio minimo de "nao constar", tratamento de processo em andamento, multa sem transito e perfis de interessado.
- Validar com NTI o host final, TLS, modo de autenticacao, driver ODBC quando aplicavel, permissao de `VIEW DEFINITION` e eventual indice apenas na replica.
- Homologar semantica das fontes financeiras `SIS.Divida*`, `SIS.Certidao`, `etce.multa(s)`; hoje geram revisao, nunca conclusao automatica.
- Definir retencao/backup de `data/app.sqlite` e `logs/app.log`.
- Criar repositorio Git/commit inicial se o autor quiser rastreabilidade formal.
- Construir amostra real curada para medir falso positivo/falso negativo.

## Orientacoes para validacao no TCM-SP

1. Subir em modo mock e percorrer os cenarios do `docs/guia-validacao-com-ramon.md`.
2. Validar a linguagem da UI: sempre "preliminar", nunca certidao oficial.
3. Com credencial real, rodar `npm run preflight` antes de abrir telas para validacao real.
4. Conferir em amostra manual se a trilha CNPJ -> cod_pessoa -> interessado_processo -> processo -> Resultado_Sessao_Item -> Resultado_Sessao_Item_Julgamento esta correta.
5. Registrar divergencias na tela Feedback para calibrar dicionario e regras versionadas.

## Proximos passos para o TCC

- Transformar o conjunto de casos mock + amostra real validada em protocolo experimental.
- Medir acuracia operacional por fila: falso positivo, falso negativo, tempo economizado e taxa de revisao humana.
- Documentar LGPD, governanca, explicabilidade e controles read-only como parte do desenho metodologico.
- Comparar antes/depois da triagem manual usando os indicadores do deep research.

---

# Rodada adicional: fontes financeiras + pagina publica de certidao PJ

Data: 2026-07-02 (Claude Code, posterior a rodada Codex acima). Baseline: **72 testes passando** (`npm run check`), `npm run build` OK.

## Parte A — Fontes financeiras complementares (SIS.* / etce.multa)

Criados:

- `src/server/domain/repositories/financeiroRepository.ts` — camada ADAPTAVEL (`2026.07.02-fin-1`): descoberta de esquema em runtime via `INFORMATION_SCHEMA.COLUMNS` (parametrizado, cache de 10 min), `SELECT TOP (100)` montado somente com identificadores verificados (whitelist regex), degradacao graciosa por fonte (`tabela_inexistente`, `sem_mapeamento`, `nao_consultada`, `erro`, `desativada`), modo demo deterministico (sufixo `% 5 === 2` gera divida ficticia em `SIS.Divida`). Nunca inventa nome de coluna como certeza; nunca derruba a triagem principal.
- `src/server/domain/repositories/financeiroRepository.test.ts` — 9 testes (mapeamento, query segura, demo).

Modificados:

- `env.ts` / `.env.example`: flag `ENABLE_FINANCIAL_SOURCES` (default `true`).
- `cnpjClassificationService.ts`: campo `financeiro` na resposta; evidencia `POSSIVEL_PENDENCIA_FINANCEIRA` (revisao — nunca bloqueia nem libera sozinha) e `FONTES_FINANCEIRAS_INDISPONIVEIS` (informativa); `possivel_pendencia` mapeia o resultado padronizado para `POSSIVEL_PENDENCIA`.
- `internalReportService.ts`: secao "Fontes financeiras complementares" no relatorio interno.
- `adminRoutes.ts`: `GET /api/admin/rules` expoe `financeiroVersion` e o catalogo das fontes.
- `DetalhesCnpj.tsx` + `types.ts` (client): card com status por fonte.
- Docs: `arquitetura-mvp.md`, `backlog-pesquisa-para-mvp.md` (item 25), `diagnostico-repositorio.md`.

## Parte B — Pagina publica de certidao PJ (decisao do Ramon)

Criados:

- `src/server/domain/services/pjCertidaoService.ts` — regra `2026.07.02-pj-1`: `classifyPessoaJuridicaCertidao` (pura, testavel) + `consultarCertidaoPj`. Modalidades `NAO_HA_PROCESSO_AUTUADO` e `IRREGULAR_TRANSITO_8_ANOS` (janela de 8 anos sobre `data_fim_transito_julgado`, termos de alerta do dicionario versionado). Classes: `PJ_NAO_HA_PROCESSO_AUTUADO_INTERESSADA`, `PJ_CONSTA_PROCESSO_INTERESSADA`, `PJ_NAO_CONSTA_IRREGULAR_TRANSITO_8_ANOS`, `PJ_CONSTA_IRREGULAR_TRANSITO_8_ANOS`, `PJ_REVISAO_MANUAL_DADOS_INSUFICIENTES`, `PJ_CNPJ_NAO_LOCALIZADO`, `PJ_CNPJ_INVALIDO`. Textos-base das certidoes sempre com "Previa gerada para validacao. Este MVP nao emite certidao oficial."
- `src/server/routes/publicCertidaoRoutes.ts` — `POST /api/public/certidoes/pj/consultar`, SEM login. CNPJ no corpo (nunca na URL); auditoria anonima com hash + mascara; razao social nunca gravada em log.
- `src/client/src/pages/PublicCertidoes.tsx` — `PublicCertidoesPage`, `TcmspHeaderMock`, `CertidaoCardGrid` (7 cards, foco no card CNPJ-PJ), `PessoaJuridicaOrientacoes`, `ConsultaCertidaoPessoaJuridica` (abas das 2 modalidades, mascara de CNPJ, checkbox de declaracao), `ResultadoCertidaoPessoaJuridica`, `PreviaCertidaoDocumento` (documento com marca d'agua "MVP — previa sem validade oficial"), `AlertaNaoEmitida`.
- `src/client/src/styles/public-certidoes.css` — layout inspirado no portal TCM-SP (roxo `#500289`, azul `#4767AB`, cards `#f3f3f3`, Montserrat com fallback), 100% local (sem CDN/portal oficial), responsivo.
- `src/server/domain/services/pjCertidaoService.test.ts` — 11 testes da regra pura.
- `src/server/routes/publicCertidaoRoutes.test.ts` — 9 testes de integracao (`app.inject`, SQLite isolado em pasta temporaria): CNPJ invalido, todos os cenarios, auditoria sem CNPJ completo nem razao social, `/api/admin/rules` e `/api/cnpj/:cnpj` seguem 403 sem sessao.

Modificados:

- `app.ts`: registro da rota publica.
- `App.tsx`: `/emissao-certidoes`, `/certidoes` e `/certidoes/pj` renderizam a pagina publica ANTES do gate de login; o restante segue autenticado (RBAC intacto).
- `types.ts` (client): `PjCertidaoResponse`.
- Docs: `README.md` (secao "Pagina publica"), `arquitetura-mvp.md`, `lgpd-e-seguranca.md` (controles compensatorios), `guia-validacao-com-ramon.md` (secao 3.1 com 4 decisoes conservadoras a confirmar com o Ramon).

## CNPJs demo (validos; o sufixo controla o cenario mock)

| CNPJ | Cenario |
|---|---|
| `99980090000191` | Sem processo => previa da modalidade 1 |
| `99980123000101` | Com processo (mod. 1 alerta) / negativa de 8 anos (mod. 2 previa) |
| `99980187000102` | Irregular transitado => bloqueia modalidade 2 |
| `99980243000109` | Julgamento ambiguo => revisao manual |
| `99980282000106` | Processo sem julgamento => revisao manual (mod. 2) |
| `99980298000100` | CNPJ nao localizado => revisao manual |

## Complemento: PDF da previa (mesma data)

Botao "Gerar PDF da previa" adicionado ao resultado com previa (`PublicCertidoes.tsx`, funcao `abrirPdfCertidao`): abre janela de impressao A4 nos moldes do documento oficial da Unidade Tecnica de Protocolo e Autuacao (cabecalho TCMSP + unidade, titulo "C E R T I D A O", corpo CERTIFICO com negritos, data por extenso, preenchimento `*-*-`), e o PDF sai pelo "Salvar como PDF" nativo do navegador — sem dependencia nova. Salvaguardas obrigatorias: marca d'agua "PREVIA MVP — SEM VALIDADE OFICIAL", tarja de aviso, SEM assinaturas/nomes de autoridades, numeracao propria de previa (codigo de consulta) em vez de numeracao e-TCM. Entrada do usuario escapada (escapeHtml) antes de compor o documento. Servidor real validado em producao na porta 8081 (preflight aprovado: login TCM\20386 somente leitura).

## Validacao executada

- `npm run check`: 10 arquivos de teste, 72 testes, todos passando.
- `npm run build`: OK (vite + tsc server).
- Servidor compilado em modo mock (porta 8099): `POST /api/public/certidoes/pj/consultar` retornou previa correta sem login; `GET /emissao-certidoes` => 200; `GET /api/admin/rules` => 403.

## Atualizacao posterior (mesma data): regra pj-2 + PDF no molde oficial

- **Regra `2026.07.02-pj-2`** (validada pelo autor): CNPJ nao localizado no cadastro passou a gerar a previa da modalidade 1 ("nao ha processo autuado"); na modalidade 2 segue revisao manual. Testes atualizados (73 passando).
- **PDF fiel ao modelo oficial** (`abrirPdfCertidao` em `PublicCertidoes.tsx`): brasao TCMSP recriado em SVG local, cabecalho da Unidade Tecnica de Protocolo e Autuacao, titulo sublinhado, subtitulo "(e-TCM _______/ano)" EM BRANCO para atribuicao pelo protocolo, corpo unico justificado com o texto integral (inclusive autoridades: Marcelo Gishitomi Barbieri, Ramon Dumont Ramos, Elio Esteves Junior, Domingos Dissei — constante `CERTIDAO_AUTORIDADES`, atualizar quando mudar titular), data por extenso e preenchimento `*-` ate o fim. Marca d'agua e tarja removidas a pedido; mantida UMA linha discreta de rastreabilidade no rodape (codigo de consulta, data/hora, regra, fonte, "sujeita a conferencia e atribuicao de numero e-TCM").
- Servidor de producao reiniciado com a regra nova; validado contra o banco real (CNPJ inexistente na base => previa, `ambiente: "real"`).

## Decisoes conservadoras pendentes de confirmacao (Ramon)

1. ~~CNPJ nao localizado no cadastro vai para revisao manual~~ — VALIDADO em 2026-07-02: gera previa na modalidade 1 (regra pj-2).
2. Processo sem julgamento localizado bloqueia a modalidade 2 (cobertura da trilha e parcial).
3. "Contas julgadas irregulares" aproximado pelos termos IRREGULAR/MULTA do dicionario.
4. Janela de 8 anos conta da data da consulta sobre `data_fim_transito_julgado`.

## Proximos passos exatos

1. `npm run check` para confirmar o baseline (72 testes).
2. Testar a pagina: `ENABLE_MOCK_DATA=true`, `npm run dev`, abrir `http://localhost:5173/emissao-certidoes` e usar os CNPJs demo acima.
3. Calibrar regras PJ: editar `pjCertidaoService.ts` (bump `PJ_CERTIDAO_RULE_VERSION`) e ajustar os testes conscientemente.
4. Homologar com NTI o esquema real das fontes financeiras; o mapeamento descoberto aparece em `colunasUtilizadas` na resposta e no catalogo de `GET /api/admin/rules`.
5. Avaliar captcha/anti-abuso antes de expor a pagina fora da rede interna.

## Adendo 2026-07-07 — frente de saneamento entregue

Fases 0 (profiling) e 1 (camada curada local) do plano de saneamento entregues e validadas em mock e em dry-run real contra a replica (0 erros; sem escrita em etcm; sem dado sensivel em claro). Estado completo, comandos, riscos e pendencias: `docs/saneamento/11_handoff_saneamento.md`. Plano de producao em 8 fases: `docs/saneamento/08_plano_implantacao_producao.md`. `npm run check` = 121 testes verdes; `npm run build` OK.

---

## Rodada adicional 2026-07-10: busca ampliada (consolidacao de pessoas + abreviacoes)

Caso 36 x 37 da Fundacao Dorina Nowill resolvido: busca em camadas (CNPJ -> consolidacao de pessoas -> nome normalizado -> abreviacoes controladas "PARA" <-> "P/") com explicabilidade por processo (`buscaAmpliada` na API + painel na UI publica). Validacao REAL contra a replica atingiu os **37 processos** (37o = TC/******/1992, cadastro "P/ CEGOS"); relatorio em `data/saneamento/reports/validacao_fundacao_dorina_nowill.md`. Baseline: **154 testes verdes**, `npm run build` OK, nenhuma escrita em `etcm`, nenhum CNPJ/CPF em claro. Detalhes: `docs/saneamento/12_*.md`, `docs/saneamento/13_*.md` e `docs/handoff-codex.md` (sessao 2026-07-10).
