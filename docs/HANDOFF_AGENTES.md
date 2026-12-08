# HANDOFF ENTRE AGENTES (Fable ↔ GPT-5.6 Sol)

> ⚠️ **CLASSIFICACAO DO AMBIENTE (decisao formal do autor, 2026-07-26).**
> Esta VM e **exclusivamente** ambiente de desenvolvimento, teste, pesquisa,
> demonstracao e **homologacao interna**. **Nao e producao** e **nao emite
> certidoes oficiais**. Onde o texto historico abaixo disser "producao local",
> "deploy de producao" ou equivalente, leia **homologacao interna**. As
> expressoes originais foram preservadas apenas como registro do que se escreveu
> na epoca.


> Arquivo OBRIGATÓRIO do protocolo de continuidade. O próximo agente NÃO deve
> depender de memória de conversa: este arquivo + os documentos indexados em
> `docs/INDICE_DOCUMENTACAO.md` contêm o contexto necessário.
> Histórico detalhado por sessão: `docs/handoff-codex.md` (mantido como diário
> de sessões; este arquivo é o ESTADO consolidado).

Última atualização: **2026-12-08, por Codex**.

## Atualização da frente ativa — 2026-12-08

- Branch de trabalho: `feat/saneamento-assistido-curadoria`; manter a branch e preservar a árvore já modificada. Não houve commit nem push nesta rodada.
- Plano em `docs/MELHORIAS_TEAMS_2026-11.md`. A aprovação expressa do autor para seguir o backlog está registrada ali. A modalidade automática segue limitada à certidão PJ “não consta como interessada”; nunca emite documento oficial.
- P0-1 implementado: consultas PJ por CNPJ combinam os nomes de cadastros da raiz com razão social da RFB quando a validação está habilitada. Match apenas por nome, lista incompleta ou ausência de nome exige abstenção. Resultado anônimo por CNPJ não contém minuta, razão social RFB, busca detalhada ou processos; detalhes e conferência ficam autenticados.
- A rota autenticada `POST /api/certidoes/pj/consulta-interna` e a tela de consulta mostram a prévia automatizada e seus motivos para validação. Telas autenticadas exibem origem do vínculo, relator, localização atual, última tramitação e até 100 pedidos anteriores, com aviso de limite. A réplica não informa resultado do pedido anterior; não usá-lo para excluir achados.
- Textos centrais e prévia receberam acentuação; P0-2 está parcial porque o trecho do backlog recebido foi truncado. Sem inferir itens ou critério faltantes.
- Validação: `lint:bom` e `lint:ps1` passaram. `npm run check` não está verde: a última execução sob carga teve 1.587 aprovados, 19 ignorados e 9 falhas; três falhas conhecidas em `emissaoRoutes.test.ts` e seis timeouts/hook. A execução imediatamente anterior teve 1.611 aprovados e 4 falhas; a linha de base tinha 1.607 aprovados e 6 falhas. O autor solicitou o commit apesar desse estado. Consultas SQL novas foram executadas read-only com parâmetros sintéticos.
- Nenhuma migration foi executada. O commit autorizado pelo autor registra o estado atual; erros de emissão e timeouts da suíte continuam pendentes de correção.
- Próximos passos: revisar os avisos/motivos antigos para acentuação; decidir com a equipe os critérios para classe administrativa e efeitos de pedidos prévios; resolver as falhas preexistentes do check ou executar uma validação-base aprovada; só então criar commits separados e atualizar handoff.

## Censo provisorio local de cadastros PJ — 2026-12-08

- Automatizacao registrada nos commits `bee4d05`, `178f669` e `fa2f34a`; comando: `npm run saneamento:censo-pj`.
- O DBA confirmou a origem historica conforme relato do autor. A conexao da sessao foi validada com SELECT e sem permissoes/papeis efetivos de escrita; o banco reporta `READ_WRITE`, portanto a restricao e da identidade da sessao.
- Run reconciliado: `fa2f34aa-2026-12-08T11-58-54-400Z`; artefatos restritos em `data/saneamento/fa2f34aa-2026-12-08T11-58-54-400Z/` (ignorado pelo Git). Os arquivos foram conferidos por hashes; nenhum resultado foi homologado.
- A regra `2026.12.08-censo-pj-1` usa `hashCnpj` e o normalizador versionado. Agrupamento automatico exige CNPJ completo valido igual, nome normalizado identico e ausencia de conflito. Nenhum CPF e consultado; CNPJ completo e mantido fora das saidas.
- A fonte nao foi alterada. Nao ha snapshot consistente confirmado; conferir o `relatorio.md` e `manifest.json` locais antes de iniciar a revisao humana.

# Estado atual

- MVP funcional (Fastify + React + TS) **no ar em HOMOLOGACAO INTERNA** (nao e producao; sem validade oficial): `http://10.20.1.214:8081/` e `/emissao-certidoes` (subir/parar SEMPRE por `npm run homolog:start` / `npm run homolog:stop`, que atuam apenas nos processos deste repositorio; nunca matar `node` de forma generica).
- Base institucional: réplica `etcm` em `SQL2022-4`, **somente leitura** (Windows Auth, `executeReadOnlyQuery` bloqueia DML/DDL). Base própria do MVP: SQLite local (`data/app.sqlite`, sql.js — ver memória "escritor único": não rodar CLI de escrita com o servidor no ar).
- Testes: **22 suítes / 210 testes verdes** (`npm run check`). Build OK.
- Regra de certidão vigente no código: `2026.07.15-pj-10`; temporal `2026.07.15-corte-3`; saneamento `2026.07.15-san-4`; RFB `2026.07.14-rfb-1`; dicionário `2026.07.02-dic-1`.
- **REGRA TEMPORAL DECIDIDA (P0 encerrado em 2026-07-15)**: janela MÓVEL de 8 anos + corte de MIGRAÇÃO fixo **2018-08-19**; trecho descoberto até 19/08/2026 (evidência positiva conta; negativa sai com revisão manual obrigatória). Detalhe: `docs/REGRAS_NEGOCIO.md` §2.
- Nada commitado desde `3398181` — árvore de trabalho com ~20 arquivos modificados/novos (ver `git status`).

# Objetivo atual

Fase 1: Pessoa Jurídica/CNPJ — apoiar pesquisa, triagem e análise humana da Certidão Negativa de Contas Julgadas Irregulares, com base saneada auditável, rastreabilidade e explicabilidade. O MVP NUNCA emite certidão oficial (PDFs carregam disclaimer de MVP; emissão em teste é marcada).

# Problema de pesquisa atual

Ver `docs/TCC_PROBLEMA_METODO_RESULTADOS.md` §4 (formulação oficial dada pelo autor em 2026-07-15; não alterar silenciosamente — refinamentos exigem registro da formulação anterior, nova, justificativa e impacto metodológico).

# Última atividade realizada

1. **Aplicação da decisão temporal do autor** (`corte-3`/`pj-10`/`san-4`): corte de migração movido para 2018-08-19; `avaliarJanelaMovel` reordenada (janela antes do corte ⇒ evidência positiva no trecho descoberto CONTA); negativa da modalidade 2 no trecho descoberto sai como prévia com revisão manual obrigatória (em vez de bloqueio total); aviso "TRECHO DESCOBERTO" na resposta; scripts SQL 10/12/15 e profiling sem piso no corte. Validação real: resposta exibe `inicioJanela=2018-07-15`, `corteMigracao=2018-08-19`, `janelaCoberta=false` + aviso. 210 testes verdes; redeploy feito.
2. Anteriores da mesma janela de trabalho: emissão de PDF forçada para testes; infraestrutura documental obrigatória completa.

# O que foi concluído (acumulado, ordem cronológica de 2026-07-14/15)

- Regra temporal: corte fixo 2018-08-19 (manhã) → janela móvel + migração 2016-08-19 (tarde) → **DECISÃO FINAL 2026-07-15: janela móvel + migração 2018-08-19 com trecho descoberto tratado** (`corte-3`).
- Dossiê SQL comentado para o DBA + relatório DOCX de negócio: `docs/entregas/2026-07-14_dba_e_negocio/`.
- `modeloCertidao` por OCORRÊNCIA (NADA_CONSTA = CERT-195/2026; SEM_IRREGULAR_TRANSITO_8_ANOS = CERT-199/2026); cadastro não localizado na modalidade 2 passou a emitir nada consta.
- Validação de CNPJ nos dados públicos da RFB (`cnpjReceitaService`, flag `ENABLE_CNPJ_RECEITA_VALIDATION`, BrasilAPI, cache 12h, exige User-Agent, informativa). Razão social OFICIAL da RFB impressa na certidão (`razaoSocialCertidao`).
- PDF: layout oficial Cód. 042 + dados RFB no rodapé + disclaimer de MVP emoldurado ao final + emissão forçada para teste.

# O que está em andamento

- Nada de código em andamento. Documentação recém-criada precisa de revisão do autor.

# Próximas tarefas priorizadas

1. P1 — Rodar Data Profiling sistemático da fase 2 (dimensões por campo, doc `docs/DATA_PROFILING.md` §pendências) em janela acordada com DBA.
2. P1 — Perguntas Q1–Q7 do dossiê ao DBA (Q1 = evidência técnica da data 19/08/2018; trilha oficial de julgamentos; semântica dos status de consolidação; atualização da réplica).
3. P1 — Re-executar runs da camada saneada com regra `san-4` (critério temporal novo).
4. P2 — Commit do trabalho acumulado (autor decide mensagem/momento; nada de `.env`/segredos — conferido).
5. P2 — Homologação institucional do provedor RFB (pendência 9).
6. P3 — Validação de amostra com Marcelo/UTPA e regras jurídicas com Ramon (pendências 2–4, 11).

# Arquivos modificados recentemente

Ver `git status`. Principais: `src/server/domain/rules/temporalCutoff.ts`, `src/server/domain/services/pjCertidaoService.ts` (+`.test`), `src/server/domain/services/cnpjReceitaService.ts` (+`.test`, novos), `src/server/domain/saneamento/{saneamentoRules,saneamentoRepository}.ts`, `src/client/src/{types.ts,pages/PublicCertidoes.tsx}`, `src/server/config/env.ts`, `.env`/`.env.example`, `scripts/saneamento/{10,12,15}_*.sql`, `docs/*` (handoffs, pendências, análise de fontes, entregas, e toda a documentação nova).

# Queries criadas ou modificadas

- Scripts 10/12/15 de saneamento: janela móvel com piso no corte de migração (`@corte_migracao='2016-08-19'`).
- Query de profiling (`saneamentoRepository.profileMetrics`): `@corte = inicioEfetivoJanela(agora)`.
- Catálogo completo e didático: `docs/CATALOGO_QUERIES.md` (novo). Dossiê executável no SSMS: `docs/entregas/2026-07-14_dba_e_negocio/queries_dba_comentadas.sql`.

# Descobertas sobre o banco

Ver `docs/MAPA_TABELAS_RELACIONAMENTOS.md` (com marcação CONFIRMADO × HIPÓTESE) e `docs/DATA_PROFILING.md` (números medidos). Destaques: 86% das PJs sem CNPJ; PJs migradas como PF com CPF nulo; réplica desatualizada quanto à consolidação de pessoas; BrasilAPI exige User-Agent (403 sem ele).

# Regras de negócio confirmadas

`docs/REGRAS_NEGOCIO.md` (novo, consolidado, com versões de regra).

# Regras pendentes

`docs/pendencias-regra-negocio.md` (11 itens com responsável) — inclui o CONFLITO temporal (item 1) e a homologação RFB (item 9).

# Decisões arquiteturais

`docs/DECISOES_TECNICAS.md` + `docs/adr/ADR-001-arquitetura-base-saneada.md` (novos). Arquitetura em camadas: réplica read-only (SOURCE) → extração parametrizada (STAGING em memória) → camada saneada versionada em SQLite local (CLEAN) → visão canônica/serviços/UI (CURATED/APP).

# Testes executados

`npm run check` em 2026-07-15: 22 suítes, **210 testes verdes** (tsc server + tsc client + vitest). Últimas execuções reais contra a réplica e RFB registradas em `docs/DIARIO_TECNICO_PROJETO.md`.

# Testes que falharam

Nenhum na última execução. Falhas anteriores e correções: diário técnico.

# Build

`npm run build` OK (vite + tsc). Artefato servido de `dist/` pelo Fastify.

# Bloqueios

Nenhum bloqueio P0 aberto. O conflito da regra temporal foi RESOLVIDO por
decisão registrada do autor em 2026-07-15 (janela móvel + corte de migração
2018-08-19) — histórico completo em `docs/REGRAS_NEGOCIO.md` §2.

# Riscos

- TRECHO DESCOBERTO até 19/08/2026: toda negativa da modalidade 2 sai com revisão manual obrigatória (comportamento correto, mas gera fila — comunicar à UTPA).
- Runs saneados < `san-4` usam critério temporal antigo — re-executar antes de confiar.
- Réplica sem SLA de atualização.
- Provedor RFB externo não homologado institucionalmente (flag pode ser desligada: `ENABLE_CNPJ_RECEITA_VALIDATION=false`).
- Emissão forçada de PDF é para TESTE — não apresentar como produção.

# Próxima ação recomendada

Profiling sistemático (P1, backlog de `docs/DATA_PROFILING.md`) em janela com o DBA; levar as perguntas Q1–Q7 do dossiê (a Q1 — evidência da data 19/08/2018 — valida a decisão temporal registrada).

# Comando exato recomendado para continuar

```powershell
cd c:\Users\20386\certidao\mvp-certidoes-etcm
git status                      # estado da árvore
npm run check                   # 210 testes devem passar
# ler: docs/HANDOFF_AGENTES.md (este) -> docs/REGRAS_NEGOCIO.md (conflito P0)
#   -> docs/INDICE_DOCUMENTACAO.md -> docs/CATALOGO_QUERIES.md
# servidor: matar node na 8081 e rodar `npm run start` apos `npm run build`
```
