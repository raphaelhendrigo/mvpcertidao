# Pendências de regra de negócio — Certidão PJ/CNPJ

Atualizado em 2026-07-15. Regra de ouro: pergunta não respondida NÃO vira
regra — o motor usa fallback conservador (`REVISAO_MANUAL`/ambíguo) e a
pendência fica registrada aqui. Nenhum fundamento institucional foi inventado.

> ✅ **P0 RESOLVIDO (2026-07-15)**: decisão registrada do autor — critério =
> **janela MÓVEL de 8 anos** com **corte de MIGRAÇÃO fixo em 2018-08-19**
> (limite de completude, não critério). Implementado em `corte-3`/`pj-10`,
> com tratamento do TRECHO DESCOBERTO até 19/08/2026 (evidência positiva
> conta; negativa sai com revisão manual obrigatória). Histórico completo do
> conflito: `docs/REGRAS_NEGOCIO.md` §2. Permanecem no item 1 apenas a
> evidência técnica da data (Q1 ao DBA) e a formalização normativa da janela.

| # | Questão | Evidência | Risco se decidir errado | Decisão necessária | Responsável |
|---|---|---|---|---|---|
| 1 | Regra temporal DECIDIDA em 2026-07-15: janela MÓVEL de 8 anos (MROSC/texto oficial) + CORTE DE MIGRAÇÃO fixo em **19/08/2018** (limite de completude; trecho descoberto até 19/08/2026 tratado com revisão manual obrigatória da negativa). Pendências remanescentes: (a) confirmar com o DBA a evidência técnica da data exata da carga migrada (log/tabela de controle — Q1 do dossiê); (b) formalizar a duração/ancoragem da janela por ato normativo | Decisão do autor 2026-07-15 + queries_dba.sql + peça 6 do 006520/2026 | Certidão cobrindo período diferente do exigido — falso negativo/positivo jurídico | Confirmar evidência da data; formalizar a janela; alinhar o texto da minuta | Ramon + DBA |
| 2 | Multa: depende de verificar pagamento/recolhimento antes de classificar? | Questionário Ramon — sem resposta (seção 2.1 #5; seção 9) | Bloquear empresa quite ou liberar inadimplente | Regra de multa × quitação (fontes SIS.Divida/DividaPagamento) | Ramon |
| 3 | Débito ≠ multa? Sanção = impedimento, alerta ou revisão? | Questionário — sem resposta | Classificação incorreta de pendência financeira | Definir tratamento | Ramon |
| 4 | Determinação, recomendação, ressalva, prescrição, recurso negado, improcedência | Questionário — sem resposta | Hoje caem em AMBÍGUO → revisão manual (conservador, gera fila) | Classificar cada termo no dicionário de julgamentos | Ramon |
| 5 | Trilha alternativa de trânsito fora de `Resultado_Sessao_Item_Julgamento` (andamentos/certidões internas)? | Checklist DBA itens 3-5 | Falso negativo por trânsito não coberto pela trilha atual | Confirmar fonte oficial de trânsito | DBA |
| 6 | Lista oficial de tipos de processo de "competência administrativa" a excluir (além de aposentadoria/pensão/pessoal, já excluídos por termo) | Resposta Ramon (seção 6 #1) sem lista de códigos | Excluir/atrasar processo relevante | Mapear `cod_tipo_processo` oficiais | Ramon + DBA |
| 7 | Classificação por SITUAÇÃO processual individual (ex.: "Em instrução" → alerta por processo, como na peça 5 do 006520) | Mapa de `cod_situacao` não homologado | Alerta de andamento impreciso | Fornecer dicionário oficial de situações | DBA |
| 8 | Fontes "Consultar Atos/Documentos – Texto no Arquivo" e "Sistema Visões" não estão integradas ao MVP → toda pesquisa é PARCIAL em relação à rotina da UTPA | CERTIDÕES resumo + peças 3/8 do 006520 | Falso negativo (relatórios de fiscalização não varridos) | Definir se/como integrar (full-text? réplica?) | DBA/NTI + Marcelo |
| 9 | Validação externa do CNPJ na Receita Federal — **IMPLEMENTADA em 2026-07-14** (`cnpjReceitaService`, flag `ENABLE_CNPJ_RECEITA_VALIDATION`, provedor default BrasilAPI/dados públicos RFB; envia SOMENTE o CNPJ; fonte informativa: "não encontrado"/situação não-ativa marcam revisão manual, nunca suprimem a prévia). PENDENTE: homologação institucional do provedor e da base legal (LGPD) para uso em produção | Reunião Marcelo + pedido do autor 2026-07-14 | Uso de serviço não homologado / indisponibilidade do provedor | Homologar provedor (ou trocar por base interna de CNPJ) e registrar base legal | Marcelo + LGPD/NTI |
| 10 | Consolidação de pessoas: semântica dos status e efeito do processamento sobre `interessado_processo`; réplica sem o grupo da Dorina | Checklist DBA itens 21-34 | Consolidação incompleta na busca | Respostas do checklist + atualização da réplica | DBA |
| 11 | Número de referência da Fundação Dorina: expediente oficial listou 14 processos (peça 3 do 006520); o sistema do analista mostrou 37; o MVP acha 37 (superconjunto por nome/abreviação) | 006520/2026 + validação de 2026-07-10 | Régua de validação errada | Confirmar qual conjunto é a referência para cada finalidade (certidão × pesquisa ampla) | Marcelo/UTPA |
| 12 | CNPJ alfanumérico — validação IMPLEMENTADA em 2026-07-21 (`domain/cnpj.ts`: aceita numérico e alfanumérico, DV pelo valor RFB `ASCII−48`; `cnpjFormato()`; numéricos históricos intactos). PENDENTE: (a) confirmar com o DBA/NTI se o eTCM passará a receber CNPJs alfanuméricos e em qual data efetiva; (b) validar a máscara/entrada alfanumérica com a UTPA; (c) checar se o provedor RFB (BrasilAPI) responde ao novo formato. Fundamentação Teórica §2.5; IN RFB 2.229/2024 (produção 27/07/2026, 1º identificador 31/07/2026) | Fundamentação Teórica §2.5 + cronograma RFB | Rejeitar CNPJ válido no novo formato / falsa validação | Monitorar o cronograma RFB e homologar entrada+provedor | DBA/NTI + Marcelo |

## Mudança futura da data de corte

Exige: decisão formal registrada, nova versão de regra (`TEMPORAL_RULE_VERSION`
+ `PJ_CERTIDAO_RULE_VERSION`), atualização de `CERTIDAO_CNPJ_CUTOFF_DATE`,
testes de fronteira novos e preservação das análises históricas (não recalcular
silenciosamente resultados antigos — o `regraTemporal` gravado em cada resposta
garante a reprodutibilidade). Não há tela administrativa para alterar o corte.

## Pendencia (2026-07-26) — validacao da politica de entidade nao localizada

A regra **R-ENL** passou a ABSTER quando a identidade da pessoa juridica nao e
estabelecida (antes, emitia "nada consta"). Para que a politica de
compatibilidade (`COMPAT_NADA_CONSTA`) possa ser considerada em decisao real, e
necessario:

1. **Validacao institucional formal** de que o precedente do expediente
   006797/2026 se aplica de forma geral, e nao apenas ao caso concreto.
2. **Experimento com amostra-ouro** de entidades nao localizadas, medindo:
   - taxa de entidades que EXISTEM mas nao sao localizadas por CNPJ;
   - ganho de recall ao buscar por nome, aliases e consolidacoes;
   - processos recuperados posteriormente para entidades antes "nao localizadas";
   - **taxa de falsos "nada consta"**, com intervalo de confianca;
   - estratificacao temporal (antes/depois do corte de migracao 2018-08-19).
3. Definicao de quem autoriza a ativacao e como a justificativa e registrada.

Enquanto isso nao existir, `ABSTER` e o unico comportamento admissivel.
