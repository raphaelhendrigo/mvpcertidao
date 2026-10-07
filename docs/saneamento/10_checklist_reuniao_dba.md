# 10 — Checklist para reuniao com DBA

Levar: doc 02 (mapa/linhagem), doc 06 (pedidos), SQLs de `scripts/saneamento/` impressos ou em tela.

## Perguntas de trilha e semantica

1. Qual e a trilha oficial CNPJ -> pessoa -> interessado -> processo? (hoje usamos `comum.pessoa_juridica.cod_pessoa -> etce.interessado_processo.cod_pessoa -> etce.processo.cod`)
2. Qual tabela oficial representa julgamento?
3. `etce.Resultado_Sessao_Item_Julgamento` e fonte oficial? (via `Resultado_Sessao_Item.cod_protocolo = processo.cod_protocolo`)
4. `data_fim_transito_julgado` e o campo correto de transito em julgado?
5. Existe outra tabela oficial de transito (ex.: andamentos/certidoes internas)?
6. Quais codigos de `comum.tipo_classificacao` representam "contas julgadas irregulares"?
7. A palavra "IRREGULAR" na descricao basta ou ha codigo especifico homologado?
8. MULTA equivale a irregularidade para fins de certidao do modelo 2?
9. Quais tabelas guardam debito, multa, divida, pagamento e quitacao? (`SIS.Divida`, `SIS.DividaPagamento`, `SIS.Certidao`, `etce.multa[s]`?)
10. Como tratar processos arquivados (qual `cod_situacao`)? Arquivado conta para o modelo 1?
11. Como tratar processo em andamento (sem julgamento) para os dois modelos?
12. Como tratar "Extrapauta" (aparece como tipo/situacao?) na trilha de julgamento?
13. Como tratar interessado com `cod_tipo_interessado`/`cod_tipo_qualificacao` nulos ou "indefinido"?
14. Pode criar banco/schema paralelo (`certidoes_saneamento`) na replica? Em qual servidor/banco?
15. Pode criar indices na replica (ou no banco paralelo)? Quais restricoes?
16. Qual a politica de atualizacao da base clonada (frequencia, janela, restore destrutivo)?
17. Existe tabela oficial de certidoes ja emitidas (para conferencia historica)?
18. Como tratar cadastros sem CNPJ: ha rotina institucional de completude? Quem e o dono do dado?
19. Como tratar PJ cadastrada como PF (tipo 27, cpf nulo — caso Dorina Nowill)? Correcao em lote e viavel? Quem aprova?
20. Nome/razao social pode ser usada como chave complementar de busca institucional (como o eTCM ja faz), ou ha restricao?

## Consolidacao de pessoas e abreviacoes (sessao 2026-07-10, caso 36 x 37 Dorina Nowill)

21. Qual e a tabela oficial do sistema "Consolidacao de Pessoas"? (Metadados na replica apontam `comum.tConsolidacaoPessoa` + `comum.tConsolidacaoPessoaItem` + `comum.tStatusConsolidacaoPessoa` — confirmar.)
22. Como identificar o grupo consolidado de uma pessoa? (`cod_pessoa_principal` no cabecalho + `cod_pessoa_substituido` nos itens — confirmar semantica.)
23. O sistema mantem historico de consolidacoes? (`tControleConsolidacaoPessoaCampo/Registro` guardam ValorAnterior/ValorNovo — confirmar.)
24. Existe tabela de aliases ou nomes anteriores de pessoa (fora da consolidacao)?
25. O `cod_pessoa` consolidado (principal) SUBSTITUI os antigos apos o processamento ou apenas agrupa? O processamento reaponta `etce.interessado_processo.cod_pessoa`?
26. Como recuperar todos os `cod_pessoa` antigos vinculados a uma PJ consolidada (inclusive grupos ja processados)?
27. Como tratar processos vinculados ao `cod_pessoa` antigo enquanto o grupo esta em Rascunho/Solicitado?
28. Como tratar nomes com abreviacao (ex.: "p/" no lugar de "para")? Existe padrao institucional de grafia? O dicionario de abreviacoes do MVP (`2026.07.10-abrev-1`) pode ser homologado?
29. O sistema atual do analista usa LIKE, full-text, indice proprio ou regra de equivalencia? (Analise do codigo legado indica busca por TERMOS com operadores E/Ou/Exceto + "Exato", sem full-text — confirmar no backend.)
30. O numero 37 para a Fundacao Dorina e a referencia oficial de validacao? Qual e o processo adicional no sistema atual? (O MVP localizou TC/******/1992 via cadastro "P/ CEGOS", cod_pessoa 445021 — confirmar que e o mesmo.)
31. Esse processo adicional esta vinculado por CNPJ, nome, interessado, parte, orgao, entidade ou outro papel?
32. Qual campo define oficialmente o "interessado" do processo (`etce.interessado_processo` + `cod_tipo_interessado`)? Ha diferenca entre interessado, requerente, responsavel e parte?
33. A consolidacao de pessoas afeta a emissao de certidao ou apenas a pesquisa?
34. A replica pode ser atualizada? O grupo de consolidacao da Dorina ("Solicitado", criado em 2026-07-10 na producao) ainda nao consta na replica (9 grupos, todos "Rascunho").

## Inventario de CNPJs e empresas (retomada 2026-07-10)

35. Qual tabela deve ser usada oficialmente para inventariar empresas, e qual coluna define oficialmente o CNPJ e a condicao de Pessoa Juridica? (O inventario atual usa `comum.pessoa` + `comum.pessoa_juridica.cnpj` + `cod_tipo`/`tipo_classificacao`, com heuristica para PJ legada cadastrada como PF com CPF nulo.)
36. Varredura de metadados (2026-07-10) encontrou OUTRAS colunas fisicas com CNPJ alem de `comum.pessoa_juridica.cnpj`: `comum.tControlePessoa_juridica.cnpj` (trilha de alteracoes?) e `SISIS.Certidao.Cnpj` (certidoes do SIS) — devem entrar no inventario ou sao derivadas/historicas? (Views `comum.VW_PESSOA`, `etce.v_sel_interessado_processo`, `etce.vw_processo_detalhe`, `etce.VW_PROCESSO_PUBLICACAO` e o backup `log.DAG_Airflow_BKP_etcm_comum_pessoa_juridica` foram consideradas derivadas.)
37. Empresas sem CNPJ (22.039 cadastros na replica) devem ser saneadas (completar CNPJ) ou apenas reportadas? Quem e o dono do dado?
38. CNPJs vinculados a multiplos cod_pessoa (153 na replica) devem ser consolidados automaticamente via "Consolidacao de Pessoas" ou revisados manualmente um a um?

## Confirmacoes de seguranca a colher

- [ ] Login usado pelo MVP nao tem NENHUM privilegio de escrita em `etcm` (conferir `fn_my_permissions`).
- [ ] Criacao de login dedicado somente-leitura para o saneamento em lote (doc 06 P2).
- [ ] Janela recomendada para runs em volume.
- [ ] Contatos: DBA responsavel pela replica e pelo eventual banco paralelo.

## Registro da reuniao

Preencher e anexar ao doc 11 (handoff): data, participantes, respostas por numero, pendencias com dono e prazo.
