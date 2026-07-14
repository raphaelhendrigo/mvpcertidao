# Análise de fontes — Certidão Negativa de Contas Julgadas Irregulares (PJ/CNPJ)

Data: 2026-07-14. Fontes primárias analisadas integralmente: expedientes reais
006520/2026 e 006797/2026, "CERTIDÕES - resumo 1", Portaria 04/2021 (+ anexos
I e II), Questionário da reunião com Ramon, Resumo da reunião com Marcelo e
`queries_dba.sql`. Hierarquia aplicada: decisões recentes desta retomada >
respostas confirmadas do Ramon > evidências dos casos reais > resumo
operacional > reunião Marcelo > portarias > queries exploratórias > código
legado.

## 1. Matriz de evidências

| Fonte | Evidência observada | Regra inferida | Status | Impacto técnico |
|---|---|---|---|---|
| Decisão da retomada (DBA) | Corte temporal fixo definido em 19/08/2018 | Usar `2018-08-19` (inclusive) como corte fixo; NUNCA "hoje - 8 anos" | REGRA_OPERACIONAL_MVP | `temporalCutoff.ts` como fonte única (`CERTIDAO_CNPJ_CUTOFF_DATE`); testes de fronteira e de independência da data atual; janela móvel removida de `pjCertidaoService`, `saneamentoRules`, `saneamentoRepository` e scripts SQL 10/12/15 |
| Decisão da retomada | Escopo da 1ª fase = Pessoa Jurídica/CNPJ | Não evoluir funcionalidades de CPF/pessoa física | REGRA_OPERACIONAL_MVP | Nenhuma rota/regra nova de CPF; código existente de PF preservado apenas como predicado de exclusão de homônimos (`cpf IS NULL`) |
| 006520/2026 (peças 3, 5, 6, 7, 8) | UTPA localizou **14 processos** (depois tratados como 13 arquivados + 1 em instrução); a certidão negativa FOI emitida mesmo com processos localizados | Existência de processo NÃO impede certidão; o que importa é julgamento irregular + trânsito + critério temporal | CONFIRMADA + EVIDÊNCIA_DE_CASO_REAL | Proibida a lógica "processo encontrado = impedimento"; classes distintas para "consta processo" (modalidade 1) e "consta irregular transitado" (modalidade 2) — já implementado (`PJ_CONSTA_PROCESSO_INTERESSADA` ≠ `PJ_CONSTA_IRREGULAR_TRANSITO_8_ANOS`) |
| 006520/2026 (peça 5, INF-5/2026) | CP classificou cada TC: "Regular – trânsito em DD/MM/AAAA", "Trânsito há mais de 8 anos", "Em instrução" | O campo decisivo é o RESULTADO do julgamento + a DATA DO TRÂNSITO; processos com trânsito antigo continuam listados (não desaparecem) | EVIDÊNCIA_DE_CASO_REAL | Julgamentos fora do corte → `FORA_DO_CORTE_TEMPORAL` rastreável (`totalJulgamentosTransitoForaDoCorte`), nunca "inexistente" |
| 006520/2026 (peça 6, INF-615) | Fundamento citado: art. 39, VI e VII, Lei 13.019/2014 (MROSC) — "últimos 8 (oito) anos" | O texto institucional refere "últimos oito anos"; a regra operacional do MVP usa corte fixo 19/08/2018 | PENDENTE_DE_VALIDACAO (alinhamento texto × corte) | Minuta mantém o texto do modelo oficial; aviso técnico explicita o corte fixo; pendência registrada para Ramon |
| 006520/2026 (peça 8, ENC-351) | UTPA pesquisou "por sua razão social ou CNPJ" e também "Consultar Atos/Documentos – Texto no Arquivo" | Pesquisa multifonte: cadastro/processos + texto no arquivo (relatórios de fiscalização) | CONFIRMADA | Fonte "Texto no Arquivo" NÃO está integrada ao MVP → cobertura parcial deve ser exibida (aviso de cobertura; `coberturaBuscaIncompleta` bloqueia negativa automática da modalidade 2) |
| 006797/2026 | Nenhum processo localizado por razão social ou CNPJ → certidão "não há processo autuado" emitida | Cenário "sem vínculo localizado" é classe própria, distinta de "processos sem impedimento" | CONFIRMADA + EVIDÊNCIA_DE_CASO_REAL | `PJ_NAO_HA_PROCESSO_AUTUADO_INTERESSADA` (modalidade 1) com mensagem própria; nunca reutilizar o texto do cenário com processos |
| Questionário Ramon (respostas em vermelho) | Existência de processo não impede (Não); em andamento = Alerta; desfavorável sem trânsito = Alerta; desfavorável COM trânsito = Impedimento; aposentadoria/pensão/pessoal e competência administrativa = excluídos; Contratado entra na análise; UG/órgão externo separados; papel indefinido mantém o processo na análise; CNPJ em múltiplos cod_pessoa = consolidar todos ("o validado, se houver" prevalece) | Regras 1-10 da retomada | CONFIRMADA | Já implementadas no classificador/busca ampliada; "processos de competência administrativa" excluídos é regra a refinar com lista de tipos (pendência) |
| Questionário Ramon (em branco) | Multa×pagamento, débito, determinação/ressalva, prescrição, recurso negado, improcedência etc. sem resposta | NÃO inventar regra | PENDENTE_DE_VALIDACAO | Termos ambíguos → `PJ_REVISAO_MANUAL_DADOS_INSUFICIENTES` (dicionário de julgamentos trata como ambíguo → revisão) |
| CERTIDÕES resumo 1 | Fluxo PJ: protocolo pelo Portal; pesquisa por nome E CNPJ; pesquisa em Texto no Arquivo (só considera Relatórios de Auditoria); com processo → SG; sem processo → UTCCA + confecção; assinaturas UTPA→CP→SG→Presidência; prazo 15+15 | Fluxo institucional de referência (apoio visual; não automatizar) | REGRA_OPERACIONAL_MVP | Fluxo documentado (docs/guia); MVP nunca emite/assina; prévia com marca "sem validade oficial" |
| Portaria 04/2021 + anexos | Regula PEDIDO DE INFORMAÇÕES e OBJETO E PÉ (formulários, prazos 20+10/15+15, taxas) | Fluxos DISTINTOS da certidão negativa de PJ — não reutilizar prazos/formulários automaticamente | CONFIRMADA | Nenhuma regra da Portaria foi aplicada à certidão PJ; separação documentada |
| Resumo reunião Marcelo | Validação do CNPJ junto à Receita Federal desejada | Integração externa é fase futura, opcional e autorizada | PRELIMINAR | Validação estrutural local obrigatória (já existe: 14 dígitos + DV); integração externa NÃO implementada (sem scraping/API não autorizada); pendência documentada |
| queries_dba.sql | `comum.pessoa_juridica`: CNPJs duplicados (~154, um CNPJ com 123 cadastros — Secretaria do Governo Municipal); CNPJs com tamanho ≠ 14; `data_ultima_alteracao = '2018-08-19'` marca a carga migrada dos sistemas legados; outras colunas com CNPJ (`tControlePessoa_juridica`, `SISIS.Certidao`, `documento_pessoal`, `etce.assinatura/notificacao`) | Evidência exploratória de qualidade de dados; 19/08/2018 coincide com a data da migração legada (contexto provável do corte definido pelo DBA — não confirmado formalmente) | PRELIMINAR / NÃO_IMPLEMENTAR_COMO_REGRA (exceto o que já virou inventário) | Consultas exploratórias NÃO viraram queries de produção; inventário Excel restrito já cobre duplicidades/inválidos; análises de CPF não geraram funcionalidades |

## 2. Campo temporal comparado com o corte

| Campo temporal | Tabela | Significado | Utilizado no corte | Evidência |
|---|---|---|---|---|
| `data_fim_transito_julgado` | `etce.Resultado_Sessao_Item_Julgamento` | Fim do trânsito em julgado do julgamento | **SIM** (comparação `>= 2018-08-19`, inclusive) | Peça 5 do 006520/2026 classifica cada TC pela DATA DO TRÂNSITO ("Regular – trânsito em 06/02/2026", "Trânsito há mais de 8 anos"); resposta do Ramon: impedimento exige trânsito |
| `data_inicio_transito_julgado` | idem | Início do trânsito | Não (início sem fim → revisão manual) | Sem fim de trânsito não há definitividade |
| `data_decisao` | idem | Data da decisão/julgamento | Não (decisão sem trânsito = alerta, não impedimento) | Resposta confirmada do Ramon (desfavorável sem trânsito = alerta) |
| `p.ano` / autuação | `etce.processo` | Ano de autuação | Não (existência de processo não impede; modalidade 1 não tem corte) | 006520: processos desde 1988 listados, certidão emitida |
| Última tramitação | tela eTCM | Andamento | Não (informativo) | Peça 3 exibe "Últ. Tram." apenas como contexto |

Dúvida residual documentada: se existir trilha de trânsito fora de
`Resultado_Sessao_Item_Julgamento` (ex.: certidões internas/andamentos), a
cobertura atual não a alcança — pergunta 5 do checklist DBA permanece aberta.

## 3. Gap analysis (estado pós-implementação de 2026-07-14)

| Requisito da retomada | Existe | Parcial | Ausente | Ação executada/pendente |
|---|---|---|---|---|
| Corte fixo 2018-08-19 centralizado, testável, auditável | ✔ | | | `temporalCutoff.ts` + env + `regraTemporal` na resposta + testes de fronteira/independência |
| Janela móvel removida | ✔ | | | `pjCertidaoService` (pj-6), `saneamentoRules` (san-2), `saneamentoRepository`, scripts SQL 10/12/15 |
| FORA_DO_CORTE rastreável | ✔ | | | `totalJulgamentosTransitoForaDoCorte` + motivo + aviso + UI |
| Escopo PJ/CNPJ; CPF congelado | ✔ | | | Nenhuma funcionalidade nova de CPF; documentado |
| Sem vínculo ≠ processos sem impedimento | ✔ | | | Classes e mensagens distintas (modalidades 1 e 2) desde pj-1 |
| Processo em andamento = alerta | | ✔ | | Modalidade 1 → revisão com motivo; situação processual individual (ex.: "Em instrução") ainda não classificada por processo — pendência (depende de mapa oficial de `cod_situacao`) |
| Multifonte + cobertura parcial explícita | | ✔ | | Cobertura da busca ampliada + truncamentos bloqueiam negativa; fontes "Texto no Arquivo" e "Visões" NÃO integradas (documentado como pesquisa parcial permanente — pendência DBA/NTI) |
| Consolidação de múltiplos cod_pessoa / CNPJ duplicado | ✔ | | | Busca ampliada (CNPJ + consolidação de pessoas + nome + abreviações) desde 2026-07-10 |
| Motor explicável + versionado | ✔ | | | `versaoRegra`, `versaoRegraBusca`, `regraTemporal.ruleVersion`, motivos/avisos/evidências |
| Sem emissão automática | ✔ | | | Prévia com marca d'água; fluxo institucional intocado |
| Validação externa CNPJ (Receita) | | | ✔ | Não implementada (sem autorização); pendência com feature flag futura |
| Feedback humano | ✔ | | | Módulo de feedback existente (categorias, auditoria) |
