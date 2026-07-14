# Pendências de regra de negócio — Certidão PJ/CNPJ

Atualizado em 2026-07-14. Regra de ouro: pergunta não respondida NÃO vira
regra — o motor usa fallback conservador (`REVISAO_MANUAL`/ambíguo) e a
pendência fica registrada aqui. Nenhum fundamento institucional foi inventado.

| # | Questão | Evidência | Risco se decidir errado | Decisão necessária | Responsável |
|---|---|---|---|---|---|
| 1 | Fundamento e vigência do corte fixo 19/08/2018 (definido operacionalmente com o DBA; coincide com a data da carga migrada dos legados — `data_ultima_alteracao = 2018-08-19` em `queries_dba.sql`). O texto do modelo oficial e a INF-615 (006520/2026) citam "últimos 8 anos" (MROSC art. 39) | Decisão da retomada + queries_dba.sql + peça 6 do 006520/2026 | Certidão negativa cobrindo período diferente do exigido pelo MROSC (janela móvel) — falso negativo/positivo jurídico | Formalizar o corte fixo OU migrar para regra jurídica definitiva; alinhar o texto da minuta ("últimos oito anos" × corte fixo) | Ramon + DBA |
| 2 | Multa: depende de verificar pagamento/recolhimento antes de classificar? | Questionário Ramon — sem resposta (seção 2.1 #5; seção 9) | Bloquear empresa quite ou liberar inadimplente | Regra de multa × quitação (fontes SIS.Divida/DividaPagamento) | Ramon |
| 3 | Débito ≠ multa? Sanção = impedimento, alerta ou revisão? | Questionário — sem resposta | Classificação incorreta de pendência financeira | Definir tratamento | Ramon |
| 4 | Determinação, recomendação, ressalva, prescrição, recurso negado, improcedência | Questionário — sem resposta | Hoje caem em AMBÍGUO → revisão manual (conservador, gera fila) | Classificar cada termo no dicionário de julgamentos | Ramon |
| 5 | Trilha alternativa de trânsito fora de `Resultado_Sessao_Item_Julgamento` (andamentos/certidões internas)? | Checklist DBA itens 3-5 | Falso negativo por trânsito não coberto pela trilha atual | Confirmar fonte oficial de trânsito | DBA |
| 6 | Lista oficial de tipos de processo de "competência administrativa" a excluir (além de aposentadoria/pensão/pessoal, já excluídos por termo) | Resposta Ramon (seção 6 #1) sem lista de códigos | Excluir/atrasar processo relevante | Mapear `cod_tipo_processo` oficiais | Ramon + DBA |
| 7 | Classificação por SITUAÇÃO processual individual (ex.: "Em instrução" → alerta por processo, como na peça 5 do 006520) | Mapa de `cod_situacao` não homologado | Alerta de andamento impreciso | Fornecer dicionário oficial de situações | DBA |
| 8 | Fontes "Consultar Atos/Documentos – Texto no Arquivo" e "Sistema Visões" não estão integradas ao MVP → toda pesquisa é PARCIAL em relação à rotina da UTPA | CERTIDÕES resumo + peças 3/8 do 006520 | Falso negativo (relatórios de fiscalização não varridos) | Definir se/como integrar (full-text? réplica?) | DBA/NTI + Marcelo |
| 9 | Validação externa do CNPJ na Receita Federal (`CnpjRegistryProvider`) | Reunião Marcelo | Uso de serviço não autorizado / envio de dados institucionais | Autorizar provedor e base legal; até lá, apenas validação estrutural local | Marcelo + LGPD/NTI |
| 10 | Consolidação de pessoas: semântica dos status e efeito do processamento sobre `interessado_processo`; réplica sem o grupo da Dorina | Checklist DBA itens 21-34 | Consolidação incompleta na busca | Respostas do checklist + atualização da réplica | DBA |
| 11 | Número de referência da Fundação Dorina: expediente oficial listou 14 processos (peça 3 do 006520); o sistema do analista mostrou 37; o MVP acha 37 (superconjunto por nome/abreviação) | 006520/2026 + validação de 2026-07-10 | Régua de validação errada | Confirmar qual conjunto é a referência para cada finalidade (certidão × pesquisa ampla) | Marcelo/UTPA |

## Mudança futura da data de corte

Exige: decisão formal registrada, nova versão de regra (`TEMPORAL_RULE_VERSION`
+ `PJ_CERTIDAO_RULE_VERSION`), atualização de `CERTIDAO_CNPJ_CUTOFF_DATE`,
testes de fronteira novos e preservação das análises históricas (não recalcular
silenciosamente resultados antigos — o `regraTemporal` gravado em cada resposta
garante a reprodutibilidade). Não há tela administrativa para alterar o corte.
