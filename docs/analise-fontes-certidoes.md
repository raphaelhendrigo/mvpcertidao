# Analise de fontes - Certidao Negativa de Contas Julgadas Irregulares (PJ/CNPJ)

> ⚠️ **SUPERADA — preservada apenas para histórico.**
> Este documento registra a decisão de **2026-07-14**, que usava o corte de
> migração **2016-08-19**. A regra VIGENTE é **2018-08-19** (decisão do autor de
> 2026-07-15, implementada em `CERTIDAO_CNPJ_CUTOFF_DATE` e em
> `docs/REGRAS_NEGOCIO.md` §2). Onde este texto disser `2016-08-19`, leia
> `2018-08-19`. A janela móvel de 8 anos permanece como critério; o corte apenas
> limita até onde a automação pode AFIRMAR ausência.


Data: 2026-07-14. Fontes primarias analisadas integralmente: expedientes reais
006520/2026 e 006797/2026, "CERTIDOES - resumo 1", Portaria 04/2021 (+ anexos
I e II), Questionario da reuniao com Ramon, Resumo da reuniao com Marcelo e
queries exploratorias do DBA. Hierarquia aplicada: decisoes recentes desta
retomada > respostas confirmadas do Ramon > evidencias dos casos reais > resumo
operacional > reuniao Marcelo > portarias > queries exploratorias > codigo
legado.

## 1. Matriz de evidencias

| Fonte | Evidencia observada | Regra inferida | Status | Impacto tecnico |
|---|---|---|---|---|
| Decisao corrigida da retomada (autor + DBA, 2026-07-14 tarde) | Criterio temporal = janela movel de 8 anos; corte fixo = migracao dos legados em 19/08/2016 | Usar `data da consulta - 8 anos` como inicio da janela; usar `2016-08-19` como limite de completude da base migrada. Se a janela comecar antes do corte de migracao, bloquear negativa automatica e exigir revisao manual | REGRA_OPERACIONAL_MVP | `temporalCutoff.ts` como fonte unica (`CERTIDAO_CNPJ_CUTOFF_DATE` com semantica de corte de migracao); `pjCertidaoService` pj-9; `saneamentoRules` san-3; `saneamentoRepository`; scripts SQL 10/12/15 |
| Decisao da retomada | Escopo da 1a fase = Pessoa Juridica/CNPJ | Nao evoluir funcionalidades de CPF/pessoa fisica | REGRA_OPERACIONAL_MVP | Nenhuma rota/regra nova de CPF; codigo existente de PF preservado apenas como predicado de exclusao de homonimos (`cpf IS NULL`) |
| 006520/2026 (pecas 3, 5, 6, 7, 8) | UTPA localizou 14 processos (depois tratados como 13 arquivados + 1 em instrucao); a certidao negativa foi emitida mesmo com processos localizados | Existencia de processo nao impede certidao; o que importa e julgamento irregular + transito + criterio temporal | CONFIRMADA + EVIDENCIA_DE_CASO_REAL | Proibida a logica "processo encontrado = impedimento"; classes distintas para "consta processo" (modalidade 1) e "consta irregular transitado" (modalidade 2) |
| 006520/2026 (peca 5, INF-5/2026) | CP classificou cada TC: "Regular - transito em DD/MM/AAAA", "Transito ha mais de 8 anos", "Em instrucao" | O campo decisivo e o resultado do julgamento + a data do transito; processos com transito antigo continuam listados | EVIDENCIA_DE_CASO_REAL | Julgamentos fora da janela viram `FORA_DA_JANELA`/`ANTES_DA_MIGRACAO` rastreaveis (`totalJulgamentosTransitoForaDoCorte`), nunca "inexistente" |
| 006520/2026 (peca 6, INF-615) | Fundamento citado: art. 39, VI e VII, Lei 13.019/2014 (MROSC) - "ultimos 8 (oito) anos" | O texto institucional refere "ultimos oito anos"; a regra operacional vigente do MVP usa janela movel de 8 anos e bloqueia negativa se a base migrada nao cobrir a janela inteira | REGRA_OPERACIONAL_MVP + PENDENTE_DE_VALIDACAO (duracao/ancoragem institucional) | Minuta mantem o texto do modelo oficial; aviso tecnico explicita a janela e o corte de migracao; pendencia registrada para Ramon/DBA |
| 006520/2026 (peca 8, ENC-351) | UTPA pesquisou por razao social ou CNPJ e tambem em "Consultar Atos/Documentos - Texto no Arquivo" | Pesquisa multifonte: cadastro/processos + texto no arquivo (relatorios de fiscalizacao) | CONFIRMADA | Fonte "Texto no Arquivo" nao esta integrada ao MVP; cobertura parcial deve ser exibida e pode bloquear negativa automatica da modalidade 2 |
| 006797/2026 | Nenhum processo localizado por razao social ou CNPJ; certidao "nao ha processo autuado" emitida | Cenario "sem vinculo localizado" e classe/modelo proprio, distinto de "processos sem impedimento" | CONFIRMADA + EVIDENCIA_DE_CASO_REAL | `modeloCertidao=NADA_CONSTA`; modalidade 2 sem cadastro tambem gera previa nada consta, seguindo o fluxo institucional do 006797/2026 |
| 006520/2026 x 006797/2026 | Modelos oficiais diferentes conforme a ocorrencia | O texto/PDF da previa segue a ocorrencia, nao apenas a modalidade solicitada | REGRA_OPERACIONAL_MVP | `modeloCertidao`: `NADA_CONSTA` quando nenhum vinculo e `SEM_IRREGULAR_TRANSITO_8_ANOS` quando ha processos sem irregular definitivo na janela |
| Questionario Ramon (respostas em vermelho) | Existencia de processo nao impede; em andamento = alerta; desfavoravel sem transito = alerta; desfavoravel com transito = impedimento; aposentadoria/pensao/pessoal e competencia administrativa = excluidos; contratado entra na analise; UG/orgao externo separados; papel indefinido mantem o processo na analise; CNPJ em multiplos cod_pessoa = consolidar todos | Regras 1-10 da retomada | CONFIRMADA | Implementadas no classificador/busca ampliada; "processos de competencia administrativa" ainda depende de lista oficial de tipos |
| Questionario Ramon (em branco) | Multa x pagamento, debito, determinacao/ressalva, prescricao, recurso negado, improcedencia etc. sem resposta | Nao inventar regra | PENDENTE_DE_VALIDACAO | Termos ambiguos geram `PJ_REVISAO_MANUAL_DADOS_INSUFICIENTES` |
| CERTIDOES resumo 1 | Fluxo PJ: protocolo pelo Portal; pesquisa por nome e CNPJ; pesquisa em Texto no Arquivo; com processo -> SG; sem processo -> UTCCA + confeccao; assinaturas UTPA -> CP -> SG -> Presidencia; prazo 15+15 | Fluxo institucional de referencia, nao automatizar | REGRA_OPERACIONAL_MVP | MVP nunca emite/assina; previa com marca de sem validade oficial |
| Portaria 04/2021 + anexos | Regula pedido de informacoes e objeto e pe | Fluxos distintos da certidao negativa de PJ | CONFIRMADA | Nenhuma regra da Portaria foi aplicada automaticamente a certidao PJ |
| Resumo reuniao Marcelo | Validacao do CNPJ junto a Receita Federal desejada | Validacao externa e fonte informativa e opcional, sem substituir a validacao humana/institucional | IMPLEMENTADA_COM_FLAG + PENDENTE_DE_HOMOLOGACAO | `cnpjReceitaService` via BrasilAPI (`ENABLE_CNPJ_RECEITA_VALIDATION`, default false); compara razao social, situacao cadastral e usa a razao oficial da RFB na previa quando disponivel; indisponibilidade vira aviso |
| queries DBA | CNPJs duplicados; CNPJs invalidos; data de carga/migracao dos legados revisada para 19/08/2016; outras colunas com CNPJ (`tControlePessoa_juridica`, `SISIS.Certidao`, `documento_pessoal`, `etce.assinatura/notificacao`) | Evidencia exploratoria de qualidade de dados; 19/08/2016 e corte de completude da base migrada, nao criterio temporal da certidao | PRELIMINAR / REGRA_DE_COMPLETUDE | Consultas exploratorias nao viraram queries de producao; inventario Excel restrito cobre duplicidades/invalidos; analises de CPF nao geraram funcionalidades |

## 2. Campo temporal comparado com a janela movel

| Campo temporal | Tabela | Significado | Uso atual | Evidencia |
|---|---|---|---|---|
| `data_fim_transito_julgado` | `etce.Resultado_Sessao_Item_Julgamento` | Fim do transito em julgado do julgamento | Sim: dentro da janela movel de 8 anos; corte de migracao `2016-08-19` limita completude | Peca 5 do 006520/2026 classifica cada TC pela data do transito; resposta do Ramon: impedimento exige transito |
| `data_inicio_transito_julgado` | idem | Inicio do transito | Nao decide sozinho; inicio sem fim gera revisao manual | Sem fim de transito nao ha definitividade comprovada |
| `data_decisao` | idem | Data da decisao/julgamento | Nao decide; decisao sem transito = alerta | Resposta confirmada do Ramon: desfavoravel sem transito = alerta |
| `p.ano` / autuacao | `etce.processo` | Ano de autuacao | Nao; existencia de processo nao impede modalidade 2 | 006520 lista processos desde 1988 e ainda assim houve certidao negativa |
| Ultima tramitacao | tela eTCM | Andamento | Informativo | Peca 3 exibe ultima tramitacao apenas como contexto |

Duvida residual documentada: se existir trilha de transito fora de
`Resultado_Sessao_Item_Julgamento` (ex.: certidoes internas/andamentos), a
cobertura atual nao a alcanca. A pergunta segue aberta para o DBA.

## 3. Gap analysis (estado pos-implementacao de 2026-07-14)

| Requisito da retomada | Existe | Parcial | Ausente | Acao executada/pendente |
|---|---|---|---|---|
| Janela movel de 8 anos centralizada, testavel, auditavel | Sim | | | `temporalCutoff.ts` + `regraTemporal` na resposta + testes de fronteira/mobilidade |
| Corte de migracao 2016-08-19 como limite de completude | Sim | | | `janelaCobertaPelaBaseMigrada`; negativas bloqueadas se a janela analisada comecar antes do corte |
| `FORA_DA_JANELA`/`ANTES_DA_MIGRACAO` rastreavel | Sim | | | `totalJulgamentosTransitoForaDoCorte` + motivo + aviso + UI |
| Escopo PJ/CNPJ; CPF congelado | Sim | | | Nenhuma funcionalidade nova de CPF; documentado |
| Sem vinculo diferente de processos sem impedimento | Sim | | | `modeloCertidao=NADA_CONSTA` x `SEM_IRREGULAR_TRANSITO_8_ANOS` |
| Processo em andamento = alerta | | Sim | | Modalidade 1 vai para revisao; situacao processual individual ainda depende de mapa oficial de `cod_situacao` |
| Multifonte + cobertura parcial explicita | | Sim | | Busca ampliada e truncamentos bloqueiam negativa; fontes "Texto no Arquivo" e "Visoes" nao integradas |
| Consolidacao de multiplos cod_pessoa / CNPJ duplicado | Sim | | | Busca ampliada por CNPJ + consolidacao de pessoas + nome + abreviacoes |
| Motor explicavel + versionado | Sim | | | `versaoRegra`, `versaoRegraBusca`, `regraTemporal.ruleVersion`, motivos/avisos/evidencias |
| Sem emissao automatica oficial | Sim | | | Previa com disclaimer de MVP e sem validade oficial; fluxo institucional intocado |
| Validacao externa CNPJ (Receita) | | Sim | | Implementada com flag (`ENABLE_CNPJ_RECEITA_VALIDATION`, default false); BrasilAPI como provedor; homologacao institucional pendente |
| Feedback humano | Sim | | | Modulo de feedback existente (categorias, auditoria) |
