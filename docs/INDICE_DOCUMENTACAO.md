# ÍNDICE DA DOCUMENTAÇÃO

Atualizado: 2026-12-08. Regra: antes de criar documento novo, procurar
equivalente aqui; preferir ATUALIZAR a duplicar.

## Documentos canônicos (protocolo do projeto)

| Documento | Papel |
|---|---|
| `docs/HANDOFF_AGENTES.md` | **Estado consolidado para troca de agente (LER PRIMEIRO)** |
| `docs/MELHORIAS_TEAMS_2026-11.md` | Plano e decisões da frente de melhorias originadas no Teams (2026-11) |
| `docs/CATALOGO_QUERIES.md` | Catálogo didático de todas as queries relevantes |
| `docs/MAPA_TABELAS_RELACIONAMENTOS.md` | Tabelas/relacionamentos (CONFIRMADO × HIPÓTESE) |
| `docs/REGRAS_NEGOCIO.md` | Regras confirmadas + CONFLITO temporal P0 |
| `docs/DATA_PROFILING.md` | Números medidos + backlog de profiling |
| `docs/ESTRATEGIA_SANEAMENTO.md` | Estratégia consolidada (detalhe em docs/saneamento/) |
| `docs/saneamento/EXECUCAO_CENSO_PJ.md` | Execucao automatizada, regras de grupos provisorios e conferencia humana |
| `docs/DIARIO_TECNICO_PROJETO.md` | Cronologia de experimentos/decisões |
| `docs/TCC_PROBLEMA_METODO_RESULTADOS.md` | Relatório acadêmico vivo (22 seções) |
| `docs/DECISOES_TECNICAS.md` + `docs/adr/` | Decisões e ADRs |
| `docs/pendencias-regra-negocio.md` | PENDÊNCIAS DE NEGÓCIO (itens 1-18, com responsável; 13-18 da emissão por CNPJ) |
| `docs/arquitetura-mvp.md` | ARQUITETURA do MVP (camadas, resiliência) |
| `docs/MATRIZ_RASTREABILIDADE_TEORIA_CODIGO.md` | **Teoria × código** (38 princípios da Fundamentação Teórica, IMP/PAR/AUS por evidência) |
| `docs/DIAGNOSTICO_ALINHAMENTO_FUNDAMENTACAO.md` | Diagnóstico de alinhamento à Fundamentação (achados P0–P3) |
| `docs/PLANO_ALINHAMENTO_FUNDAMENTACAO.md` | Plano incremental de alinhamento (AF-01…AF-18) |
| `docs/STATUS_ALINHAMENTO_FUNDAMENTACAO.json` | Status estruturado das fases de alinhamento |
| `docs/HANDOFF_OPUS5_TO_SOL56.md` | Handoff da rodada de alinhamento (Opus 4.8 → próximo agente) |
| `docs/adr/ADR-020-persistencia-sql-server-local.md` | **ADR persistência** (SQL Server 2022 local × sql.js; AF-13) |
| `docs/adr/ADR-023-consolidacao-robotica-anterior-a-conferencia.md` | ADR da consolidação técnica antes da conferência humana |
| `docs/adr/ADR-024-revisores-plenos-e-senha-provisoria.md` | **ADR dos quatro revisores plenos, senha provisória de bootstrap e exceções de política** |
| `docs/adr/ADR-025-emissao-cnpj-rfb-busca-ampliada.md` | **ADR da emissão por CNPJ: Receita obrigatória, busca ampliada, conferência humana, minuta** |
| `docs/continuidade/OPERACAO_EMISSAO.md` | Runbook da emissão: conferente, lote, saneamento originado de certidão e comandos do operador |
| `docs/receita/BASE_DADOS_ABERTOS_RFB.md` | Base pública do CNPJ (RFB): origem, layout, rotina mensal, tamanho, reconciliação |
| `docs/receita/ACESSO_API_OFICIAL.md` | O que pedir para contratar a API oficial de consulta CNPJ (não contratada) |
| `docs/continuidade/ESTADO_ATUAL.md` | **Checkpoint da frente de consolidação (LER PRIMEIRO nessa frente)** |
| `docs/continuidade/OPERACAO_CONSOLIDACAO.md` | Runbook: consolidação, migration, bootstrap de revisores e atos humanos |
| `docs/continuidade/RESULTADOS_INTEGRAL_20261006.md` | Resultado real da consolidação integral (17 fusões) |
| `docs/continuidade/PROTOCOLO_ANOTACAO_TCC.md` | Protocolo de anotação cega e adjudicação para o TCC |
| `docs/infra/SQL_SERVER_LOCAL_*.md` | Inventário, plano de instalação, configuração, backup/restore, runbook, rollback do SQL Server local |
| `docs/curadoria/FECHAMENTO_LACUNAS_PILOTO.md` | **Fechamento das lacunas do piloto: baseline, achados, matriz P01-P24 e classificacao (LER PRIMEIRO nessa frente)** |
| `docs/curadoria/REVISAO_INDEPENDENTE_SANEAMENTO_ASSISTIDO.md` | Revisao independente da branch de curadoria: achados, correcoes e matriz de evidencias |
| `docs/curadoria/CONTINUIDADE_SANEAMENTO_ASSISTIDO.md` | **Retomada da frente de curadoria (LER PRIMEIRO nessa frente)** |
| `docs/curadoria/DIAGNOSTICO_SANEAMENTO_ASSISTIDO.md` | Diagnóstico do saneamento assistido (achados A–E + matriz de requisitos) |
| `docs/curadoria/PLANO_SANEAMENTO_ASSISTIDO.md` | Plano em 7 fatias verticais da curadoria humana |
| `docs/curadoria/REGISTRO_PROGRESSO.md` | Registro curto de progresso por passo verificado |
| `docs/curadoria/COMPARACAO_DE_METODOS.md` | Protocolo de comparação de métodos e por que nada foi instalado ainda |
| `docs/curadoria/PACOTE_DBA_NTI_REPLICA.md` | **Pacote executável para o DBA e o NTI: consulta, permissões mínimas, preflight, dry run e matriz de responsabilidade** |
| `docs/curadoria/RUNBOOK_PROVISIONAMENTO.md` | Runbook: provisionar, revogar e reconciliar usuários da curadoria |
| `docs/curadoria/RUNBOOK_DETECTOR_E_RECUPERACAO.md` | Runbook: detector, backup, restauração e incidentes |
| `docs/curadoria/RUNBOOK_PUBLICACAO_E_REABERTURA.md` | Runbook: publicação na camada curada, reabertura e incidentes |
| `docs/curadoria/capturas/LEIA-ME.md` | Capturas de tela: como foram feitas, o que provam e o que não provam |
| `docs/curadoria/manuais/GUIA_RAPIDO.md` | **Guia de uma página, imprimível, para o revisor** |
| `docs/curadoria/manuais/MANUAL_REVISOR.md` | Manual do revisor (linguagem não técnica) |
| `docs/curadoria/manuais/MANUAL_CONFERENTE_SUPERVISOR.md` | Segunda conferência e adjudicação |
| `docs/curadoria/manuais/ROTEIRO_TREINAMENTO.md` | Roteiro de treinamento assistido, com exercícios comentados |
| `docs/curadoria/manuais/FAQ_E_GLOSSARIO.md` | Perguntas frequentes e glossário |
| `docs/curadoria/manuais/ROTEIRO_HOMOLOGACAO.md` | Roteiro de homologação pelos dois servidores da CP |
| `docs/curadoria/manuais/TUTORIAIS.md` | **Os dez tutoriais, com passos, exercícios e recuperação de erro** |

## Históricos e de sessão (manter, não editar retroativamente)

`docs/handoff-codex.md` (diário de sessões) · `PROMPT_CODEX.md` (prompt de
retomada) · `docs/handoff-fable-retomada-pos-codex.md` · `docs/handoff-final.md`
· `docs/analise-fontes-certidoes.md` (matriz de evidências das fontes)
· `docs/diagnostico-repositorio.md` · `docs/backlog-pesquisa-para-mvp.md`
· `docs/guia-validacao-com-ramon.md` · `docs/lgpd-e-seguranca.md`
· `docs/saneamento/00–13` (frente de saneamento detalhada)
· `deep-research-report.md`.

## Entregas

`docs/entregas/2026-07-14_dba_e_negocio/queries_dba_comentadas.sql` (dossiê
SSMS p/ DBA, perguntas Q1–Q7) · `relatorio_analise_negocio_regra_saneamento.docx`
(área negocial).
