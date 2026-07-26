# Arquitetura do MVP de triagem de certidoes eTCM

> ⚠️ **CLASSIFICACAO DO AMBIENTE (decisao formal do autor, 2026-07-26).**
> Esta VM e **exclusivamente** ambiente de desenvolvimento, teste, pesquisa,
> demonstracao e **homologacao interna**. **Nao e producao** e **nao emite
> certidoes oficiais**. Onde o texto historico abaixo disser "producao local",
> "deploy de producao" ou equivalente, leia **homologacao interna**. As
> expressoes originais foram preservadas apenas como registro do que se escreveu
> na epoca.


## Principio central

O MVP e uma **camada de triagem explicavel, somente leitura**, sobre a base replicada do eTCM. Ele nao emite certidao; classifica preliminarmente, exibe evidencias e exige validacao humana. Esse desenho segue o padrao dos tribunais mais maduros (facade sobre legado, TCU 2026) documentado em `deep-research-report.md`.

## Visao geral

```
Usuarios internos (CP)
        |
   React + Vite (SPA)  --  avisos ostensivos "resultado preliminar / nao e certidao"
        |
   Fastify (Node 24, TS)
   - Auth cookie HTTP-only + bcrypt + RBAC
   - Helmet, CORS restrito, rate limit
   - Auditoria em toda rota sensivel
        |
        +---> SQLite local (sql.js, data/app.sqlite)
        |       usuarios, sessoes, auditoria, feedback,
        |       rule_versions, query_history (CNPJ hash + mascara)
        |
        +---> Pool mssql (max 5, readOnlyIntent, timeouts)
                circuit breaker: 3 falhas => aberto por 60s
                |
           SQL Server 2022 (host da replica configurado em .env, base etcm replicada)
           SOMENTE LEITURA — DML/DDL bloqueados por regex + permissao
```

## Trilha de dados principal (hipotese tecnica validada na replica)

```
CNPJ (normalizado, 14 digitos)
  -> comum.pessoa_juridica (todos os cod_pessoa do CNPJ — consolidacao de duplicidade)
  -> etce.interessado_processo (cod_pessoa, cod_processo, tipo interessado/qualificacao)
  -> etce.processo (cod, cod_protocolo, tipo, situacao)
  -> etce.Resultado_Sessao_Item (JOIN por cod_protocolo — NAO por cod_processo)
  -> etce.Resultado_Sessao_Item_Julgamento (cod_julgamento, data_fim_transito_julgado)
  -> comum.tipo_classificacao (descricao do julgamento)
```

Pontos criticos herdados do relatorio de pesquisa:

- O join de julgamento e por `cod_protocolo`; ligar por `cod_processo` gera lacuna.
- `Resultado_Sessao_Item_Julgamento_Interessado` tem baixa cobertura para PJ: fonte complementar, nunca eixo.
- `resumo_julgamento` nao tem qualidade pratica; a semantica vem de `cod_julgamento` + dicionario versionado.
- `data_fim_transito_julgado` e o sinal juridico mais forte (padrao TCU/TCE-PR/TCESP/TCE-CE).

## Camadas e responsabilidades

| Camada | Arquivos | Responsabilidade |
|---|---|---|
| Config | `config/env.ts`, `.env(.example)` | Variaveis, flags de demo, nenhum segredo hardcoded |
| Acesso a dados | `db/sqlServer.ts`, `db/sqlite.ts` | Pool, parametrizacao, bloqueio de escrita, circuit breaker |
| Repositorio | `domain/repositories/cnpjRepository.ts` | Queries da trilha, `decisionFacts` agregados no SQL, evidencias criticas, modo demo |
| Fontes financeiras | `domain/repositories/financeiroRepository.ts` | Camada ADAPTAVEL para `SIS.Divida`, `SIS.DividaPagamento`, `SIS.Certidao`, `etce.multa(s)`: descoberta de esquema em runtime, degradacao graciosa, modo demo |
| Dicionario | `domain/rules/julgamentoDicionario.ts` | Fonte unica versionada dos termos de julgamento (alerta forte, ambiguo, favoravel, previdenciario) |
| Regras | `domain/rules/riskRules.ts` | Classificacao conservadora em filas executivas, versionada |
| Servicos | `domain/services/*` | Orquestracao da consulta, data quality, relatorio interno, dashboard, feedback |
| Rotas | `routes/*` | API REST, RBAC, contexto de auditoria |
| UI | `client/src/pages/*` | Consulta, lote, nada consta (previa), dashboard, auditoria, feedback |

## Decisao automatica sobre o conjunto completo

A decisao nao depende da lista visual (limitada a 500): `decisionFacts` e calculado por agregacoes SQL sobre **todos** os vinculos, e `decisaoUsouTodosVinculos` sinaliza a cobertura. Lista truncada sem cobertura total gera evidencia de revisao obrigatoria.

## Versionamento de logica

| Artefato | Versao atual | Onde |
|---|---|---|
| Regras de classificacao | `2026.06.30-mvp-1` | `riskRules.ts`, registrado em `rule_versions` (SQLite) |
| Dicionario de julgamento | `2026.07.02-dic-1` | `julgamentoDicionario.ts`, exposto em `GET /api/admin/rules` |
| Data quality | `2026.07.02-dq-1` | `dataQualityService.ts` |
| Fontes financeiras | `2026.07.02-fin-1` | `financeiroRepository.ts`, catalogo exposto em `GET /api/admin/rules` |
| Certidao PJ publica | `2026.07.02-pj-1` | `pjCertidaoService.ts` (modalidades do Ramon), retornada em `versaoRegra` |

Toda resposta de consulta carrega `ruleVersion`; o relatorio interno registra as versoes usadas. Calibracoes com a CP devem alterar o dicionario/regras e registrar nova versao — os casos de prova (`casosProva.test.ts`) quebram se a semantica mudar sem intencao.

## Contrato de resultado preliminar

A API de consulta retorna duas camadas:

- `classification`: classe interna historica do MVP, com fila, prioridade, motivos e `ruleVersion`.
- `resultadoPreliminar`: taxonomia operacional padronizada exigida para validacao humana: `NADA_ENCONTRADO`, `SEM_EVIDENCIA_RELEVANTE`, `POSSIVEL_PENDENCIA`, `POSSIVEL_IMPEDIMENTO`, `DADOS_INCONSISTENTES` ou `NECESSITA_VALIDACAO_HUMANA`.

O campo `evidenciasPadronizadas` consolida evidencias processuais, cadastrais, financeiras e de qualidade dos dados com id, tipo, origem, schema/tabela/campo, valor mascarado ou nao sensivel, descricao, peso, qualidade e observacoes. A UI e o relatorio interno usam essa mesma estrutura para manter explicabilidade.

## Fontes financeiras complementares (camada adaptavel)

As tabelas `SIS.Divida`, `SIS.DividaPagamento`, `SIS.Certidao` e `etce.multa(s)` foram observadas na replica, mas o esquema NAO foi homologado com o NTI. Para nao inventar colunas como certeza (hipotese tecnica), `financeiroRepository.ts`:

1. Descobre em runtime, via `INFORMATION_SCHEMA.COLUMNS` (parametrizado, somente leitura, cache de 10 min), quais tabelas e colunas existem de fato.
2. Mapeia colunas por listas de candidatos (vinculo: `cod_pessoa`/`cnpj`; valor, data, situacao, referencia opcionais) e monta o `SELECT TOP (100)` apenas com identificadores verificados (whitelist regex como defesa em profundidade).
3. Degrada graciosamente: `tabela_inexistente`, `sem_mapeamento`, `nao_consultada`, `erro` e `desativada` viram status estruturado por fonte; a triagem principal nunca quebra.
4. Regra conservadora: registro localizado em fonte de papel `pendencia` gera evidencia `POSSIVEL_PENDENCIA_FINANCEIRA` (severidade revisao) e classifica o resultado preliminar como `POSSIVEL_PENDENCIA` — nunca bloqueio nem liberacao automatica. Fontes indisponiveis geram evidencia informativa de limitacao de escopo.
5. `ENABLE_FINANCIAL_SOURCES=false` desativa a camada inteira; o modo demo gera cenario deterministico de divida quando o sufixo do CNPJ `% 5 === 2`.

## Pagina publica de certidao PJ (sem login)

Rota SPA `/emissao-certidoes` (aliases `/certidoes`, `/certidoes/pj`) e endpoint `POST /api/public/certidoes/pj/consultar` — ambos ABERTOS, unica excecao ao gate de autenticacao. Implementam as duas modalidades validadas com o Ramon (regra `2026.07.02-pj-1`, `pjCertidaoService.ts`):

1. "Nao ha processo autuado tendo como interessada a requerente" (70-80% dos pedidos de OS/PJ).
2. "Nao constam contas julgadas irregulares em processos transitados em julgado nos ultimos 8 anos" (janela sobre `data_fim_transito_julgado` + termos de alerta do dicionario).

Controles compensatorios pela ausencia de login: POST com CNPJ no corpo (nunca na URL), rate limit global por IP, auditoria anonima (hash SHA-256 com salt + mascara, nunca CNPJ completo, razao social nunca registrada), SQL somente leitura e parametrizado. Toda saida e PREVIA com marca d'agua "MVP — sem validade oficial"; vinculo, irregularidade ou ambiguidade encaminham para analise manual. As areas administrativas (dashboard, auditoria, admin, feedback) continuam atras de RBAC.

O layout reproduz o portal TCM-SP (faixa `#500289`, cards, breadcrumb) com CSS/SVG locais — sem CDN, sem scripts do portal oficial, sem assets externos (`PublicCertidoes.tsx` + `public-certidoes.css`).

## Resiliencia

- Timeout de conexao (15s) e de request (30s) configuraveis via `.env`.
- Circuit breaker: apos 3 falhas de conexao, abre por 60s e responde 503 sem derrubar o app.
- Modo demo (`APP_DEMO_MODE=auto|true`, `ENABLE_MOCK_DATA=true`): cenarios ficticios deterministas quando o SQL remoto esta indisponivel ou sem credencial.
- `GET /health`, `/health/db`, `/health/local-db` para monitoramento e estado degradado.

## Indices sugeridos (aplicar SOMENTE na replica/base de apoio, via NTI)

O MVP nao executa DDL. Se a replica permitir tuning, os indices mais uteis (rec. 5 do relatorio):

```sql
-- comum.pessoa_juridica (cnpj)
-- etce.interessado_processo (cod_pessoa, cod_processo)
-- etce.processo (cod, cod_protocolo, cod_tipo_processo, cod_situacao)
-- etce.Resultado_Sessao_Item (cod_protocolo, cod)
-- etce.Resultado_Sessao_Item_Julgamento (cod_sessao_item, cod_julgamento, data_fim_transito_julgado)
```

Observacao: o filtro por CNPJ usa `REPLACE(...)` sobre `pj.cnpj`, o que impede index seek se a coluna tiver formatacao heterogenea; se o NTI autorizar, uma computed column persistida com o CNPJ normalizado + indice resolveria. Registrado como pendencia.

## Evolucao pos-MVP (fora de escopo atual)

1. Homologar com NTI o esquema real de `SIS.Divida*`, `SIS.Certidao` e `etce.multa(s)` e fixar o mapeamento (a camada adaptavel ja esta implementada; ver secao acima).
2. Identidade corporativa (AD/gov.br) no lugar do login local.
3. Emissao assistida de minuta de certidao (somente apos homologacao juridica do escopo pela CP).

## Adendo 2026-07-07 — camada de saneamento

Nova camada paralela (nao altera o fluxo existente): `src/server/domain/saneamento/` com regras puras versionadas (`SANEAMENTO_RULE_VERSION`), repositorio de leitura batelada do SQL Server (paginacao por chave + VALUES parametrizado; nunca OFFSET profundo) e persistencia exclusiva no SQLite local (`saneamento_runs/metrics/pj_canonica/pj_alias/evidencias/revisao_manual/feedback_validacao`). Pipeline CLI (`saneamento:*`), rotas admin RBAC, UI interna e aprendizado local. Feature flag `ENABLE_SANEAMENTO_LAYER` liga o lookup da camada curada na certidao PJ (por `cnpj_hash`, ultimo run concluido) com fallback automatico e registrado para a consulta direta. Fase futura (schema paralelo `certidoes_saneamento` na replica) documentada em `docs/saneamento/05` e condicionada a autorizacao formal do DBA. Nota de infraestrutura: `LocalSqlite.persist()` usa `db.export()` do sql.js, que fecha/reabre o banco — nao usar `run()` dentro de `transaction()`; para lotes atomicos existe `runMany()`.

## Busca ampliada de processos PJ (2026-07-10)

A consulta publica de certidao PJ resolve os `cod_pessoa` por camadas com explicabilidade (caso Fundacao Dorina Nowill, 36 x 37):

```
CNPJ normalizado
   -> consolidacao de pessoas (comum.tConsolidacaoPessoa[Item], descoberta por metadados + fallback)
   -> nome normalizado (LIKE CI_AI parametrizado)
   -> variantes de abreviacao controladas (dicionario versionado, "PARA" <-> "P/")
   => uniao de cod_pessoa -> processos UNICOS com origem/confianca por processo
```

Modulos: `pessoaJuridicaNameNormalizer.ts`, `nameAbbreviationDictionary.ts`, `pessoaConsolidationRepository.ts` (somente leitura, identificadores validados por whitelist), `pjBuscaAmpliadaService.ts`. A resposta da API carrega `buscaAmpliada` (totais por origem, avisos, revisao manual) e a UI publica exibe o painel de origem dos matches. Match por abreviacao nunca decide sozinho: sempre revisao manual.

## Adendo 2026-07-25 - persistencia propria em SQL Server local (AF-13 / ADR-020)

O MVP passa a ter DOIS destinos de dados, com papeis e conexoes estritamente
separados. Nao existe caminho de codigo que troque um pelo outro.

```
                 +---------------------------------------------+
                 |            aplicacao (Fastify)              |
                 +----------------+----------------+-----------+
                                  |                |
              ETCM_READONLY_POOL  |                | APP_WRITABLE_POOL
              (src/server/db/     |                | (src/server/db/appDb/
               sqlServer.ts)      |                |  sqlServerProvider.ts)
              vars SQLSERVER_*    |                | vars APP_DB_*
                                  v                v
                 +--------------------------+   +---------------------------+
                 |  etcm @ SQL2022-4:1433   |   | mvp_certidoes_lab         |
                 |  INSTITUCIONAL           |   | @ localhost,14333         |
                 |  SOMENTE LEITURA         |   | MVPCERTIDOES (Express)    |
                 |  assertReadOnly()        |   | GRAVAVEL, isolado         |
                 +--------------------------+   +---------------------------+
```

**Isolamento por construcao.** Sao modulos distintos, com configuracoes distintas.
O pool do `etcm` usa `ApplicationIntent=ReadOnly` e passa por `assertReadOnly()`,
que bloqueia qualquer verbo de escrita. O pool gravavel do MVP nunca recebe
`readOnlyIntent`, e as guardas de `etcmGuard.ts` recusam iniciar, migrar ou
conectar se o alvo gravavel for `etcm` ou colidir com ele - inclusive com
verificacao POS-CONEXAO (`SELECT DB_NAME()`), que fecha a conexao se aterrissar
na base institucional.

**Schemas do banco proprio** (allowlist de escrita): `app` (persistencia
funcional), `dq` (qualidade de dados), `stage` (temporario/importacao),
`curated` (cadastro canonico e aliases aprovados), `audit` (auditoria e
migrations - **append-only** para a aplicacao).

**Estado do corte: SHADOW.** `APP_PERSISTENCE_PROVIDER` continua `sqljs`. O
esquema foi criado e os dados copiados e validados, mas a aplicacao ainda le e
escreve no `data/app.sqlite`. O motivo nao e infraestrutura: `sql.js` e
**sincrono** e o SQL Server e **assincrono**, entao os ~15 consumidores precisam
ser convertidos para `await` antes de ativar o provider. Enquanto isso, o SQLite
permanece a fonte e o rollback.

**Concorrencia.** Enquanto o sql.js for a fonte, um lock de escrita entre
processos (`<sqlite>.writelock`) garante ESCRITOR UNICO: o segundo processo que
tentar escrever falha com 409 em vez de sobrescrever o arquivo silenciosamente.
Leitura nao exige lock.

**Duas identidades, separadas pelo nivel de elevacao (UAC).** A aplicacao roda
NAO elevada e nao tem `sysadmin`, DDL, `BACKUP` nem `UPDATE`/`DELETE` em `audit`.
Migrations e backup exigem terminal elevado. Detalhes e limites em
`docs/infra/SQL_SERVER_LOCAL_CONFIGURACAO.md`.
