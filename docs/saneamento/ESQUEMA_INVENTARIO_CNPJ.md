# Inventario do esquema da replica — apoio ao inventario de CNPJs

- Banco: `etcm` (SOMENTE LEITURA)
- Gerado em: 2026-07-26T12:30:56.639Z
- Somente catalogo (`INFORMATION_SCHEMA`, `sys.*`). Nenhum dado de pessoa foi lido.

## 1. Tabelas confirmadas pelo projeto

### `comum.pessoa` — CONFIRMADA (18 colunas)

| coluna | tipo | tam | nulo |
|---|---|---|---|
| `cod` | int | - | NO |
| `cod_tipo` | int | - | YES |
| `cod_situacao` | int | - | YES |
| `possui_certificado_digital` | bit | - | YES |
| `data_expiracao_certificado` | datetime | - | YES |
| `nome` | varchar | 255 | YES |
| `data_ultima_alteracao` | datetime | - | NO |
| `data_inclusao` | datetime | - | NO |
| `Externo_ID_PESSOA` | varchar | 100 | YES |
| `Externo_ID_UNIDADE_GESTORA` | varchar | 100 | YES |
| `Externo_ID_PESSOA_SINAPCE` | numeric | - | YES |
| `Externo_Origem_Pessoa` | varchar | 100 | YES |
| `Observacoes` | varchar | -1 | YES |
| `origem` | varchar | 8 | NO |
| `Externo_Id` | int | - | YES |
| `flReceberLinkCompartilhavelArquivo` | bit | - | NO |
| `flReceberLinkCompartilhavelProcesso` | bit | - | NO |
| `sigla` | varchar | 2 | YES |

### `comum.pessoa_juridica` — CONFIRMADA (6 colunas)

| coluna | tipo | tam | nulo |
|---|---|---|---|
| `cod_pessoa` | int | - | NO |
| `cnpj` | varchar | 16 | NO |
| `razao_social` | varchar | 255 | YES |
| `ins_estadual` | varchar | 50 | YES |
| `ins_municipal` | varchar | 50 | YES |
| `Externo_ID_UNIDADE_GESTORA` | numeric | - | YES |

### `comum.pessoa_fisica` — CONFIRMADA (5 colunas)

| coluna | tipo | tam | nulo |
|---|---|---|---|
| `cod_pessoa` | int | - | NO |
| `cpf` | varchar | 20 | YES |
| `data_nascimento` | datetime | - | YES |
| `cod_tipo_sexo` | int | - | YES |
| `foto` | varchar | 350 | YES |

### `comum.tipo_classificacao` — CONFIRMADA (5 colunas)

| coluna | tipo | tam | nulo |
|---|---|---|---|
| `cod` | int | - | NO |
| `descricao` | varchar | 255 | NO |
| `parametro` | varchar | 255 | YES |
| `cod_classificacao` | int | - | NO |
| `Externo_ID` | numeric | - | YES |

### `comum.tConsolidacaoPessoa` — CONFIRMADA (8 colunas)

| coluna | tipo | tam | nulo |
|---|---|---|---|
| `cod` | int | - | NO |
| `cod_pessoa_principal` | int | - | NO |
| `UsuarioSolicitante` | char | 10 | YES |
| `cod_status` | int | - | NO |
| `DataHoraInicioProcessamento` | datetime | - | YES |
| `DataHoraFimProcessamento` | datetime | - | YES |
| `MensagemProcessamento` | varchar | -1 | YES |
| `cod_tipo` | int | - | NO |

### `comum.tConsolidacaoPessoaItem` — CONFIRMADA (3 colunas)

| coluna | tipo | tam | nulo |
|---|---|---|---|
| `cod` | int | - | NO |
| `cod_ConsolidacaoPessoa` | int | - | NO |
| `cod_pessoa_substituido` | int | - | NO |

### `comum.tStatusConsolidacaoPessoa` — CONFIRMADA (2 colunas)

| coluna | tipo | tam | nulo |
|---|---|---|---|
| `cod` | int | - | NO |
| `Descricao` | varchar | 50 | NO |

### `comum.tControlePessoa_juridica` — CONFIRMADA (8 colunas)

| coluna | tipo | tam | nulo |
|---|---|---|---|
| `cod_pessoa` | int | - | NO |
| `cnpj` | varchar | 16 | NO |
| `razao_social` | varchar | 255 | YES |
| `ins_estadual` | varchar | 50 | YES |
| `ins_municipal` | varchar | 50 | YES |
| `Externo_ID_UNIDADE_GESTORA` | numeric | - | YES |
| `Processo` | char | 1 | NO |
| `DataHoraExclusao` | datetime | - | NO |

### `etce.interessado_processo` — CONFIRMADA (7 colunas)

| coluna | tipo | tam | nulo |
|---|---|---|---|
| `cod` | int | - | NO |
| `cod_processo` | varchar | 20 | NO |
| `cod_pessoa` | int | - | NO |
| `interessado_principal` | bit | - | NO |
| `cod_tipo_qualificacao` | int | - | NO |
| `cod_tipo_interessado` | int | - | YES |
| `representante_legal_advogado` | bit | - | NO |

### `etce.processo` — CONFIRMADA (31 colunas)

| coluna | tipo | tam | nulo |
|---|---|---|---|
| `cod` | varchar | 20 | NO |
| `numero` | int | - | NO |
| `ano` | smallint | - | NO |
| `autuacao_automatica` | bit | - | NO |
| `data_autuacao` | datetime | - | YES |
| `cod_nivel_sigilo` | int | - | YES |
| `cod_protocolo` | int | - | NO |
| `cod_tipo_processo` | smallint | - | NO |
| `cod_tramite` | int | - | YES |
| `cod_modalidade` | int | - | YES |
| `cod_lotacao` | int | - | YES |
| `cod_situacao` | int | - | YES |
| `cod_area_destino` | int | - | YES |
| `data_sobrestamento` | date | - | YES |
| `data_ultima_alteracao` | datetime | - | YES |
| `data_inclusao` | datetime | - | YES |
| `externo_nr_volume` | int | - | YES |
| `externo_flag_situacao_atual` | char | 1 | YES |
| `externo_data_situacao_atual` | datetime | - | YES |
| `externo_usuario_situacao_atual` | varchar | 20 | YES |
| `externo_motivo_situacao_atual` | varchar | -1 | YES |
| `externo_data_julgamento_sessao` | datetime | - | YES |
| `externo_seq_entidade_concedente` | bigint | - | YES |
| `externo_tipo_processo` | tinyint | - | YES |
| `externo_valor` | decimal | - | YES |
| `cod_instancia_julgamento` | int | - | YES |
| `cod_competencia` | int | - | YES |
| `externo_processo_anterior` | varchar | 50 | YES |
| `flResolucaoLiberadoCartorio` | bit | - | YES |
| `dtPrevisaoPublicacao` | date | - | YES |
| `txtComentarioResolucao` | varchar | 1700 | YES |

### `etce.tipo_processo` — CONFIRMADA (25 colunas)

| coluna | tipo | tam | nulo |
|---|---|---|---|
| `cod` | smallint | - | NO |
| `nome` | varchar | 150 | YES |
| `nivel_sigilo` | varchar | 1 | YES |
| `ativo` | bit | - | NO |
| `sigla` | varchar | 3 | YES |
| `exige_relator` | bit | - | YES |
| `cod_subclasse` | int | - | NO |
| `cod_tramite` | int | - | YES |
| `sg_tipo_distribuicao` | varchar | 3 | YES |
| `rel_obrigatorio` | bit | - | NO |
| `cod_grupo_tipo_processo` | int | - | YES |
| `externo_valor_obrigatorio` | char | 1 | YES |
| `externo_flag_internet` | char | 1 | YES |
| `externo_flag_ouvidoria` | char | 1 | YES |
| `externo_flag_julgavel` | char | 1 | YES |
| `externo_tabela_referencia` | int | - | YES |
| `externo_flag_publica` | char | 1 | YES |
| `externo_flag_matricula` | char | 1 | YES |
| `externo_flag_processo` | char | 1 | YES |
| `externo_codigo_obrigacao` | int | - | YES |
| `externo_status` | char | 1 | YES |
| `externo_registro` | nchar | 2 | YES |
| `externo_distribuicao_concedente` | char | 1 | YES |
| `externo_distrib_exercicio_autuacao` | tinyint | - | YES |
| `externo_tipo_assunto` | int | - | YES |

### `etce.Resultado_Sessao_Item` — CONFIRMADA (14 colunas)

| coluna | tipo | tam | nulo |
|---|---|---|---|
| `cod` | int | - | NO |
| `cod_sessao` | int | - | NO |
| `cod_protocolo` | int | - | NO |
| `ordem` | int | - | NO |
| `data_entrada` | datetime | - | NO |
| `cod_lotacao_relator` | int | - | NO |
| `cod_motivo_inclusao_pauta` | int | - | YES |
| `observacao` | varchar | -1 | YES |
| `ementa` | varchar | -1 | YES |
| `julgado` | bit | - | NO |
| `cod_situacao` | varchar | 256 | YES |
| `data_situacao` | datetime | - | YES |
| `observacao_situacao` | varchar | -1 | YES |
| `cod_funcionario` | int | - | YES |

### `etce.Resultado_Sessao_Item_Julgamento` — CONFIRMADA (24 colunas)

| coluna | tipo | tam | nulo |
|---|---|---|---|
| `cod` | int | - | NO |
| `cod_sessao_item` | int | - | NO |
| `cod_resultado_de` | int | - | NO |
| `data_publicacao_DOM` | datetime | - | YES |
| `data_inicio_transito_julgado` | datetime | - | YES |
| `data_fim_transito_julgado` | datetime | - | YES |
| `livro` | varchar | 200 | YES |
| `folha_de` | varchar | 100 | YES |
| `folha_ate` | varchar | 100 | YES |
| `data_decisao` | datetime | - | YES |
| `cod_julgamento` | int | - | YES |
| `observacao` | varchar | -1 | YES |
| `dados_complementares` | varchar | -1 | YES |
| `ementa` | varchar | -1 | YES |
| `cod_ato_acordao` | int | - | YES |
| `cod_ato_acordao_anterior` | int | - | YES |
| `cod_tipo_ocorrencia` | int | - | YES |
| `cod_motivo_ocorrencia` | int | - | YES |
| `cod_lotacao_relator_ocorrencia` | int | - | YES |
| `cod_lotacao_revisor_ocorrencia` | int | - | YES |
| `cod_agendamento_retorno` | int | - | YES |
| `cod_nova_sessao` | int | - | YES |
| `cod_opcao_nova_sessao` | int | - | YES |
| `resumo_julgamento` | varchar | 1024 | YES |

## 2. Objetos com colunas de interesse (descoberta, NAO homologada)

### Coluna contendo `cnpj` — 9 ocorrencia(s)

| schema | objeto | coluna | tipo |
|---|---|---|---|
| comum | pessoa_juridica | `cnpj` | varchar |
| comum | tControlePessoa_juridica | `cnpj` | varchar |
| comum | VW_PESSOA | `cnpj` | varchar |
| comum | VW_PESSOA | `CPF_CNPJ` | varchar |
| etce | v_sel_interessado_processo | `cnpj` | varchar |
| etce | vw_processo_detalhe | `CPF_CNPJ_INTERESSADO` | varchar |
| etce | VW_PROCESSO_PUBLICACAO | `CPF_CNPJ_INTERESSADO` | varchar |
| log | DAG_Airflow_BKP_etcm_comum_pessoa_juridica | `cnpj` | varchar |
| SISIS | Certidao | `Cnpj` | varchar |

### Coluna contendo `cod_pessoa` — 62 ocorrencia(s)

| schema | objeto | coluna | tipo |
|---|---|---|---|
| comum | acesso_processos_ug | `cod_pessoa` | int |
| comum | documento_pessoal | `cod_pessoa` | int |
| comum | email | `cod_pessoa` | int |
| comum | endereco | `cod_pessoa` | int |
| comum | pessoa_fisica | `cod_pessoa` | int |
| comum | pessoa_juridica | `cod_pessoa` | int |
| comum | pessoa_juridica_nomes | `cod_pessoa` | int |
| comum | responsavel | `cod_pessoa_fisica` | int |
| comum | tConsolidacaoPessoa | `cod_pessoa_principal` | int |
| comum | tConsolidacaoPessoaItem | `cod_pessoa_substituido` | int |
| comum | tContadorRegistrosPessoa | `cod_pessoa_principal` | int |
| comum | tControleEmail | `cod_pessoa` | int |
| comum | tControleEndereco | `cod_pessoa` | int |
| comum | tControlePessoa_fisica | `cod_pessoa` | int |
| comum | tControlePessoa_juridica | `cod_pessoa` | int |
| comum | TControleResponsavel | `cod_pessoa_fisica` | int |
| comum | tControleTelefone | `cod_pessoa` | int |
| comum | tControleUnidade_gestora | `cod_pessoa` | int |
| comum | telefone | `cod_pessoa` | int |
| comum | unidade_gestora | `cod_pessoa` | int |
| comum | unidade_gestora_log | `cod_pessoa` | int |
| comum | usuario | `cod_pessoa_fisica` | int |
| dmzInternet | vwInteressadosAcordao | `cod_pessoa` | int |
| dmzInternet | vwListaInteressados | `cod_pessoa` | int |
| etce | alerta_acao_usuario | `cod_pessoa` | int |
| etce | assinatura | `cod_pessoa` | int |
| etce | assinatura_solicitacao | `cod_pessoa` | int |
| etce | BKP_assinatura_solicitacao | `cod_pessoa` | int |
| etce | contrato | `cod_pessoa` | int |
| etce | distribuicao_ug_funcao | `cod_pessoa` | int |
| etce | funcionario | `cod_pessoa` | int |
| etce | interessado_documento | `cod_pessoa` | int |
| etce | interessado_processo | `cod_pessoa` | int |
| etce | multas | `cod_pessoa` | int |
| etce | notificacao | `cod_pessoa` | int |
| etce | notificacao | `cod_pessoa_relator` | int |
| etce | objeto_contrato | `cod_pessoa` | int |
| etce | pedido_recurso_interessado | `cod_pessoa` | int |
| etce | pessoa_acao_agrupamento | `cod_pessoa` | int |
| etce | procurador_interessado | `cod_pessoa` | int |
| etce | recurso_documento | `cod_pessoa` | int |
| etce | Resultado_Sessao_Item_Julgamento_Interessado | `cod_pessoa` | int |
| etce | sancao | `cod_pessoa` | int |
| etce | sessao_item_julgamento_aditivo | `cod_pessoa` | int |
| etce | sessao_item_julgamento_recurso | `cod_pessoa` | int |
| etce | termo_carga | `cod_pessoa_fisica` | int |
| etce | v_informacoesprocesso | `cod_pessoa` | int |
| etce | v_interessados_etiqueta | `cod_pessoa` | int |
| etce | zAssinatura_2023_04_03_Milene | `cod_pessoa` | int |
| log | baseReceita_consulta | `cod_pessoa` | int |
| log | baseReceita_consulta_nome | `cod_pessoa` | int |
| log | DAG_Airflow_BKP_etcm_comum_email | `cod_pessoa` | int |
| log | DAG_Airflow_BKP_etcm_comum_endereco | `cod_pessoa` | int |
| log | DAG_Airflow_BKP_etcm_comum_pessoa_juridica | `cod_pessoa` | int |
| log | DAG_Airflow_BKP_etcm_comum_responsavel | `cod_pessoa_fisica` | int |
| log | DAG_Airflow_BKP_etcm_comum_telefone | `cod_pessoa` | int |
| log | DAG_Airflow_BKP_etcm_comum_unidade_gestora | `cod_pessoa` | int |
| log | linkCompartilhavel_documento | `cod_pessoa` | int |
| log | linkCompartilhavel_documento | `Cod_Pessoa_Cancelamento` | int |
| log | linkCompartilhavel_processo | `cod_pessoa` | int |
| log | linkCompartilhavel_processo | `Cod_Pessoa_Cancelamento` | int |
| log | sigpec_consulta | `cod_pessoa` | int |

### Coluna contendo `cod_processo` — 172 ocorrencia(s)

| schema | objeto | coluna | tipo |
|---|---|---|---|
| adm_nti | site_levantamento_processos_sem_publicacao | `cod_processo` | varchar |
| admin | vwProcessoArquivos | `cod_processo` | varchar |
| admin | vwProcessoArquivos | `cod_processo_novo` | varchar |
| admin | vwProcessoArquivosDigital | `cod_processo` | varchar |
| admin | vwProcessoArquivosDigital | `cod_processo_novo` | varchar |
| admin | vwProcessoArquivosPecaComAto | `cod_processo` | varchar |
| admin | vwProcessoArquivosPecaComAto | `cod_processo_novo` | varchar |
| admin | vwProcessoArquivosPecaSemAto | `cod_processo` | varchar |
| admin | vwProcessoArquivosPecaSemAto | `cod_processo_novo` | varchar |
| admin | vwProcessoArquivosPecaSemAto_relacionamentos | `cod_processo` | varchar |
| admin | vwProcessoArquivosPecaSemAto_relacionamentos | `cod_processo_novo` | varchar |
| admin | vwProcessoArquivosPecaSemAto_relacionamentos_old | `cod_processo` | varchar |
| admin | vwProcessoArquivosPecaSemAto_relacionamentos_old | `cod_processo_novo` | varchar |
| admin | vwProcessoArquivosPecaSemAto_relacionamentos2 | `cod_processo` | varchar |
| admin | vwProcessoArquivosPecaSemAto_relacionamentos2 | `cod_processo_novo` | varchar |
| dbo | bkp_ato_407965 | `cod_processo` | varchar |
| dbo | bkp_desentranhamento_20200901_ato | `cod_processo` | varchar |
| dbo | bkp_desentranhamento_20200901_protocolo | `cod_processo_apensador` | varchar |
| dbo | bkp_desentranhamento_20200901_protocolo | `cod_processo_conprocess` | int |
| dbo | bkp_desentranhamento_20200901_protocolo | `cod_processo_externo` | varchar |
| dbo | bkp_desentranhamento_20200901_protocolo | `cod_processo_juntador` | varchar |
| dbo | zMauroProvisorio | `cod_processo_apensador` | varchar |
| dbo | zMauroProvisorio | `cod_processo_conprocess` | int |
| dbo | zMauroProvisorio | `cod_processo_externo` | varchar |
| dbo | zMauroProvisorio | `cod_processo_juntador` | varchar |
| dmzInternet | tProcessosAtendemResolucao | `cod_processo` | varchar |
| dmzInternet | tProcessoSigiloso | `cod_processo` | varchar |
| dmzInternet | vwAcordao | `cod_processo` | varchar |
| dmzInternet | vwInteressadoProcesso | `cod_processo` | varchar |
| dmzInternet | vwInteressados | `cod_processo` | varchar |
| dmzInternet | vwLicitacaoContrato | `cod_processo` | varchar |
| dmzInternet | vwLocalizacaoAtualProcesso | `cod_processo` | varchar |
| dmzInternet | vwnotificacao | `cod_processo` | varchar |
| dmzInternet | vwOS | `cod_processo` | varchar |
| dmzInternet | vwProcesso | `cod_processo` | varchar |
| dmzInternet | vwProcesso_ProcessoExterno | `cod_processo` | varchar |
| dmzInternet | vwProcesso_procurador | `cod_processo` | varchar |
| dmzInternet | vwProcesso_relator | `cod_processo` | varchar |
| dmzInternet | vwProcesso_revisor | `cod_processo` | varchar |
| dmzInternet | vwProcesso_VideTC | `cod_processo` | varchar |
| dmzInternet | vwProcesso_VideTC | `videCod_processo` | varchar |
| dmzInternet | vwProcessoArquivos | `cod_processo` | varchar |
| dmzInternet | vwProcessoArquivos | `cod_processo_novo` | varchar |
| dmzInternet | vwProcessoArquivosDigital | `cod_processo` | varchar |
| dmzInternet | vwProcessoArquivosDigital | `cod_processo_novo` | varchar |
| dmzInternet | vwProcessoArquivosPecaComAto | `cod_processo` | varchar |
| dmzInternet | vwProcessoArquivosPecaComAto | `cod_processo_novo` | varchar |
| dmzInternet | vwProcessoArquivosPecaComAto_20231019 | `cod_processo` | varchar |
| dmzInternet | vwProcessoArquivosPecaComAto_20231019 | `cod_processo_novo` | varchar |
| dmzInternet | vwProcessoArquivosPecaComAto_new | `cod_processo` | varchar |
| dmzInternet | vwProcessoArquivosPecaComAto_new | `cod_processo_novo` | varchar |
| dmzInternet | vwProcessoArquivosPecaComAto_old | `cod_processo` | varchar |
| dmzInternet | vwProcessoArquivosPecaComAto_old | `cod_processo_novo` | varchar |
| dmzInternet | vwProcessoArquivosPecaComAto2 | `cod_processo` | varchar |
| dmzInternet | vwProcessoArquivosPecaComAto2 | `cod_processo_novo` | varchar |
| dmzInternet | vwProcessoArquivosPecaSemAto | `cod_processo` | varchar |
| dmzInternet | vwProcessoArquivosPecaSemAto | `cod_processo_novo` | varchar |
| dmzInternet | vwProcessoArquivosPecaSemAto_new | `cod_processo` | varchar |
| dmzInternet | vwProcessoArquivosPecaSemAto_new | `cod_processo_novo` | varchar |
| dmzInternet | vwProcessoArquivosPecaSemAto_old | `cod_processo` | varchar |
| dmzInternet | vwProcessoArquivosPecaSemAto_old | `cod_processo_novo` | varchar |
| dmzInternet | vwProcessoArquivosPecaSemAto_relacionamentos | `cod_processo` | varchar |
| dmzInternet | vwProcessoArquivosPecaSemAto_relacionamentos | `cod_processo_novo` | varchar |
| dmzInternet | vwProcessoArquivosPecaSemAto_relacionamentos_new | `cod_processo` | varchar |
| dmzInternet | vwProcessoArquivosPecaSemAto_relacionamentos_new | `cod_processo_novo` | varchar |
| dmzInternet | vwProcessoArquivosPecaSemAto_relacionamentos_new2 | `cod_processo` | varchar |
| dmzInternet | vwProcessoArquivosPecaSemAto_relacionamentos_new2 | `cod_processo_novo` | varchar |
| dmzInternet | vwProcessoArquivosPecaSemAto_relacionamentos_old | `cod_processo` | varchar |
| dmzInternet | vwProcessoArquivosPecaSemAto_relacionamentos_old | `cod_processo_novo` | varchar |
| dmzInternet | vwProcessoArquivosPecaSemAto_relacionamentos_old2 | `cod_processo` | varchar |
| dmzInternet | vwProcessoArquivosPecaSemAto_relacionamentos_old2 | `cod_processo_novo` | varchar |
| dmzInternet | vwProcessoDeTCparaCodProcesso | `cod_processo` | varchar |
| dmzInternet | vwProcessoDeTCparaCodProcesso | `cod_processo_completo` | varchar |
| dmzInternet | vwProcessoOficio | `cod_processo` | varchar |
| dmzInternet | vwProcessosAtendemResolucao | `cod_processo` | varchar |
| dmzInternet | vwProcessosAtendemResolucao | `cod_processo_externo` | int |
| dmzInternet | vwRecurso | `cod_processo` | varchar |
| dmzInternet | vwResultado | `cod_processo` | varchar |
| dmzInternet | vwSituacaoProcesso | `cod_processo` | varchar |
| dmzInternet | vwTramitacao | `cod_processo` | varchar |
| dmzInternet | vwTramitacaoAtomoPorNuTCLegado | `cod_processo` | varchar |
| etce | apensamento | `cod_processo_apensado` | varchar |
| etce | apensamento | `cod_processo_apensador` | varchar |
| etce | ArquivosPublicos | `cod_processo` | varchar |
| etce | ato | `cod_processo` | varchar |
| etce | ato_012861_2023 | `cod_processo` | varchar |
| etce | baixa_obrigacao | `cod_processo` | varchar |
| etce | contrato | `cod_processo` | varchar |
| etce | despacho | `cod_processo` | varchar |
| etce | distribuicao_processo_tecnico | `cod_processo` | varchar |
| etce | impedimento_distribuicao_processo | `cod_processo` | varchar |
| etce | importacao_acordao_resolucao_processo | `cod_processo` | varchar |
| etce | inspecao | `cod_processo` | varchar |
| etce | interessado_processo | `cod_processo` | varchar |
| etce | levantamento | `cod_processo` | varchar |
| etce | licitacao | `cod_processo` | varchar |
| etce | mesa_trabalho_documento | `cod_processo` | varchar |
| etce | mesa_trabalho_documento | `cod_processo_apensador` | varchar |
| etce | mesa_trabalho_documento | `cod_processo_conprocess` | int |
| etce | mesa_trabalho_processo | `cod_processo` | varchar |
| etce | mesa_trabalho_processo | `cod_processo_apensador` | varchar |
| etce | mesa_trabalho_processo | `cod_processo_conprocess` | int |
| etce | multas | `cod_processo` | varchar |
| etce | notificacao | `cod_processo` | varchar |
| etce | notificacao_resposta | `cod_processo` | varchar |
| etce | peca_processo | `cod_processo` | varchar |
| etce | pedido_recurso | `cod_processo` | varchar |
| etce | processo_distribuicao | `cod_processo` | varchar |
| etce | processo_lotacao_atual | `cod_processo` | varchar |
| etce | processo_referencia | `cod_processo` | varchar |
| etce | procuracao | `cod_processo` | varchar |
| etce | procurador_processo | `cod_processo` | varchar |
| etce | protocolo | `cod_processo_apensador` | varchar |
| etce | protocolo | `cod_processo_conprocess` | int |
| etce | protocolo | `cod_processo_externo` | varchar |
| etce | protocolo | `cod_processo_juntador` | varchar |
| etce | recurso | `cod_processo` | varchar |
| etce | recurso | `cod_processo_referente` | varchar |
| etce | relator_processo | `cod_processo` | varchar |
| etce | Resultado_Sessao_Historico | `cod_processo` | varchar |
| etce | revisor_processo | `cod_processo` | varchar |
| etce | sancao | `cod_processo` | varchar |
| etce | sessao_exofficio | `cod_processo` | varchar |
| etce | sessao_historico | `cod_processo` | varchar |
| etce | sessao_item | `cod_processo` | varchar |
| etce | sessao_item_advogado | `cod_processo` | varchar |
| etce | sessao_item_dados_adicionais | `cod_processo` | varchar |
| etce | sessao_item_dados_adicionais_aditivo | `cod_processo` | varchar |
| etce | sessao_item_dados_adicionais_recurso | `cod_processo` | varchar |
| etce | sessao_item_julgamento | `cod_processo` | varchar |
| etce | sessao_item_julgamento_aditivo | `cod_processo` | varchar |
| etce | sessao_item_julgamento_recurso | `cod_processo` | varchar |
| etce | sessao_item_parecer | `cod_processo` | varchar |
| etce | sessao_participante_arquivo_decisao_processos | `cod_processo` | varchar |
| etce | termo_carga | `cod_processo` | varchar |
| etce | v_interessados_etiqueta | `cod_processo` | varchar |
| etce | vide_processos | `cod_processo` | varchar |
| etce | VW_DOCUMENTO_PESSOAL_PENSAO_APONSENTADORIA | `COD_PROCESSO` | varchar |
| etce | vw_mesa_ativa_detalhe | `COD_PROCESSO` | varchar |
| etce | vw_mesa_trabalho_pivot_grid | `cod_processo` | varchar |
| etce | vw_mesa_trabalho_pivot_grid | `cod_processo_apensador` | varchar |
| etce | vw_mesa_trabalho_pivot_grid | `cod_processo_conprocess` | int |
| etce | VW_MESATRABALHO_PROCESSO | `COD_PROCESSO_APENSADOR` | varchar |
| etce | VW_MESATRABALHO_PROCESSO | `COD_PROCESSO_CONPROCESS` | int |
| etce | VW_MESATRABALHO_PROCESSO | `COD_PROCESSO_ORIGINAL` | varchar |
| etce | VW_PROCESSO | `COD_PROCESSO` | varchar |
| etce | vw_processo_detalhe | `COD_PROCESSO` | varchar |
| etce | vw_processo_detalhe | `COD_PROCESSO_APENSADOR` | varchar |
| etce | vw_processo_detalhe | `COD_PROCESSO_EXTERNO` | varchar |
| etce | vw_processo_ex_officio | `cod_processo` | varchar |
| etce | VW_PROCESSO_PUBLICACAO | `COD_PROCESSO` | varchar |
| etce | VW_PROTOCOLO | `COD_PROCESSO_CONPROCESS` | int |
| etce | VW_PROTOCOLO | `COD_PROCESSO_EXTERNO` | varchar |
| etce | VW_SESSAO_ITEM | `cod_processo` | varchar |
| etce | vw_vide_processos | `cod_processo` | varchar |
| etce | zMesa_trabalho_documento_descarte_2023 | `cod_processo` | varchar |
| etce | zMesa_trabalho_documento_descarte_2023 | `cod_processo_apensador` | varchar |
| etce | zMesa_trabalho_documento_descarte_2023 | `cod_processo_conprocess` | int |
| etce | zRelator_processo_20230316 | `cod_processo` | varchar |
| etcm | vw_Processo_Atendem_Resolucao_automatica | `cod_processo` | varchar |
| legado | vw_dados_processo | `COD_PROCESSO` | varchar |
| log | carga | `cod_processo` | varchar |
| log | carga | `cod_processo_conprocess` | int |
| log | carga | `cod_processo_juntador` | varchar |
| log | carga | `cod_processo_peca` | varchar |
| log | emailEnviado | `cod_processo` | varchar |
| log | linkCompartilhavel_documento | `cod_processo` | varchar |
| log | linkCompartilhavel_processo | `cod_processo` | varchar |
| log | publicacao_documento | `cod_processo` | varchar |
| log | publicacao_processo | `cod_processo` | varchar |
| portal | VW_NOTIFICACAO_ALERTA | `COD_PROCESSO` | varchar |
| portalrest | vwProcesso_relator | `cod_processo` | varchar |

### Coluna contendo `cod_protocolo` — 165 ocorrencia(s)

| schema | objeto | coluna | tipo |
|---|---|---|---|
| comum | documento_pessoal | `cod_protocolo` | int |
| dbo | bkp_arquivo_digital_461249 | `cod_protocolo` | int |
| dbo | bkp_ato_407965 | `cod_protocolo` | int |
| dbo | bkp_desentranhamento_20200901_arquivo_digital | `cod_protocolo` | int |
| dbo | bkp_desentranhamento_20200901_ato | `cod_protocolo` | int |
| dbo | bkp_desentranhamento_20200901_protocolo | `cod_protocolo_legado` | varchar |
| dbo | btk_sessao_item_voto_20210825 | `COD_PROTOCOLO` | int |
| dbo | TMP_BKP_LOG_20240402_20107 | `cod_protocolo` | int |
| dbo | zMauroProvisorio | `cod_protocolo_legado` | varchar |
| dmzInternet | vwLicitacaoContrato | `cod_protocolo` | int |
| dmzInternet | vwnotificacao | `cod_protocolo` | int |
| dmzInternet | vwOS | `cod_protocolo` | int |
| dmzInternet | vwProcesso | `cod_protocolo` | int |
| dmzInternet | vwSituacaoProcesso | `cod_protocolo` | int |
| etce | alerta_acao_usuario | `cod_protocolo` | int |
| etce | arquivo_digital | `cod_protocolo` | int |
| etce | arquivo_digital_cod_401082 | `cod_protocolo` | int |
| etce | arquivo_digital_protocolo | `cod_protocolo` | int |
| etce | arquivo_fisico | `cod_protocolo` | int |
| etce | assinatura_solicitacao | `cod_protocolo` | int |
| etce | ato | `cod_protocolo` | int |
| etce | ato_012861_2023 | `cod_protocolo` | int |
| etce | baixa_obrigacao | `cod_protocolo` | int |
| etce | BKP_assinatura_solicitacao | `cod_protocolo` | int |
| etce | comentario | `cod_protocolo` | int |
| etce | comunicado | `cod_protocolo` | int |
| etce | distribuicao_processo_tecnico | `cod_protocolo` | int |
| etce | documento | `cod_protocolo` | int |
| etce | documento_historico | `cod_protocolo` | int |
| etce | documento_referencia | `cod_protocolo` | int |
| etce | formulario_dinamico_protocolo | `cod_protocolo` | int |
| etce | grupo_sigiloso_protocolo | `cod_protocolo` | int |
| etce | guia_etce_processo | `cod_protocolo` | int |
| etce | historico_desentranhamento | `cod_protocolo` | int |
| etce | historico_tramitacao | `cod_protocolo` | int |
| etce | historico_tramitacao_consultas | `cod_protocolo` | int |
| etce | interessado_documento | `cod_protocolo` | int |
| etce | mesa_trabalho_documento | `cod_protocolo` | int |
| etce | mesa_trabalho_processo | `cod_protocolo` | int |
| etce | mesa_trabalho_processo | `cod_protocolo_legado` | varchar |
| etce | motivo_sigilo | `cod_protocolo` | int |
| etce | multas | `cod_protocolo` | int |
| etce | notificacao | `cod_protocolo` | int |
| etce | notificacao_oficio | `cod_protocolo` | int |
| etce | notificacao_resposta | `cod_protocolo` | int |
| etce | notificacao_resposta | `cod_protocolo_resposta` | int |
| etce | objeto_contrato | `cod_protocolo` | int |
| etce | objeto_julgamento | `cod_protocolo` | int |
| etce | objeto_licitacao | `cod_protocolo` | int |
| etce | ordem_servico | `cod_protocolo` | int |
| etce | peca_processo | `cod_protocolo` | int |
| etce | pedido_recurso | `cod_protocolo` | int |
| etce | pedido_recurso | `cod_protocolo_recurso` | int |
| etce | pessoa_acao_agrupamento | `cod_protocolo` | int |
| etce | portaria | `cod_protocolo` | int |
| etce | processo | `cod_protocolo` | int |
| etce | processo_adiamento | `cod_protocolo` | int |
| etce | processo_adiantamento | `cod_protocolo` | int |
| etce | processo_externo | `cod_protocolo` | int |
| etce | processo_publicacao | `COD_PROTOCOLO` | int |
| etce | procuracao_interessado | `cod_protocolo_documento` | int |
| etce | projeto_desestatizacao_sorteio | `cod_protocolo` | int |
| etce | projeto_desestatizacao_sorteio_20220705 | `cod_protocolo` | int |
| etce | projeto_desestatização_sorteio_20220809 | `cod_protocolo` | int |
| etce | protocolo | `cod_protocolo_legado` | varchar |
| etce | protocolo_adiantamentos | `cod_protocolo` | int |
| etce | protocolo_instrumentos | `cod_protocolo` | int |
| etce | protocolo_referencia | `cod_protocolo` | int |
| etce | protocolo_requerimento | `cod_protocolo` | int |
| etce | protocolo_resposta_notificacao | `cod_protocolo_resposta` | int |
| etce | protocolo_volume | `cod_protocolo` | int |
| etce | protocolos_movimentados_mesa | `cod_protocolo` | int |
| etce | protocolos_movimentados_mesa_visualizado | `cod_protocolo` | int |
| etce | recurso_documento | `cod_protocolo` | int |
| etce | Resultado_Log_Processamento_Reimportacao | `cod_protocolo` | int |
| etce | Resultado_Processamento_Reimportacao | `cod_protocolo` | int |
| etce | Resultado_Sessao_Historico | `cod_protocolo` | int |
| etce | Resultado_Sessao_Item | `cod_protocolo` | int |
| etce | Resultado_Sessao_Reprocessamento_Pos_Implantacao | `cod_protocolo` | int |
| etce | Resultado_TMP_Voto_Inserido | `cod_protocolo` | int |
| etce | Resultado_TMP_Voto_Nao_Existe | `cod_protocolo` | int |
| etce | Resultado_TMP_Voto_Nao_Inserido | `cod_protocolo` | int |
| etce | Resultado_TMP_Voto_Processado | `cod_protocolo` | int |
| etce | sessao_historico | `cod_protocolo` | int |
| etce | sessao_item | `cod_protocolo` | int |
| etce | sessao_item_dados_adicionais_aditivo | `cod_protocolo` | int |
| etce | sessao_item_dados_adicionais_recurso | `cod_protocolo` | int |
| etce | sessao_item_julgamento | `COD_PROTOCOLO` | int |
| etce | sessao_item_julgamento_aditivo | `cod_protocolo` | int |
| etce | sessao_item_julgamento_recurso | `cod_protocolo` | int |
| etce | sessao_item_ocorrencia | `COD_PROTOCOLO` | int |
| etce | sessao_item_voto | `COD_PROTOCOLO` | int |
| etce | tramitacao_conjunta_protocolos | `cod_protocolo` | int |
| etce | tramite_area | `cod_protocolo` | int |
| etce | v_contrato_etiqueta | `cod_protocolo` | int |
| etce | v_informacoesprocesso | `cod_protocolo` | int |
| etce | v_interessados_etiqueta | `cod_protocolo` | int |
| etce | v_modelo_cabecalho | `cod_protocolo` | varchar |
| etce | v_modelo_cabecalho_contrato | `cod_protocolo` | int |
| etce | v_modelo_cabecalho_documento | `cod_protocolo` | varchar |
| etce | v_modelo_padrao | `cod_protocolo` | varchar |
| etce | v_modelo_padrao_20250219 | `cod_protocolo` | varchar |
| etce | v_modelo_padrao_20250808 | `cod_protocolo` | varchar |
| etce | v_protocolos_assinados_parados | `cod_protocolo` | int |
| etce | v_sel_interessado_processo | `cod_protocolo` | int |
| etce | vide_processos | `cod_protocolo` | int |
| etce | volumes_processo | `cod_protocolo` | int |
| etce | VW_ATO | `COD_PROTOCOLO` | int |
| etce | VW_ATO_EMENTA | `COD_PROTOCOLO` | int |
| etce | VW_DOCUMENTO | `COD_PROTOCOLO` | int |
| etce | vw_documento_detalhe | `COD_PROTOCOLO` | int |
| etce | VW_DOCUMENTO_PESSOAL_APOSENTADORIA | `COD_PROTOCOLO` | int |
| etce | VW_DOCUMENTO_PESSOAL_PENSAO | `COD_PROTOCOLO` | int |
| etce | VW_DOCUMENTO_PESSOAL_PENSAO_APONSENTADORIA | `COD_PROTOCOLO` | int |
| etce | VW_HISTORICO | `COD_PROTOCOLO` | int |
| etce | vw_mesa_ativa_detalhe | `COD_PROTOCOLO` | int |
| etce | VW_MESA_PROCESO_PROTOCOLO | `COD_PROTOCOLO` | int |
| etce | VW_MESA_TRABALHO | `COD_PROTOCOLO` | int |
| etce | VW_MESA_TRABALHO_DOCUMENTO | `COD_PROTOCOLO` | int |
| etce | vw_mesa_trabalho_pivot_grid | `cod_protocolo` | int |
| etce | vw_mesa_trabalho_pivot_grid | `cod_protocolo_legado` | varchar |
| etce | VW_MESA_TRABALHO_PROCESSO | `COD_PROTOCOLO` | int |
| etce | VW_MESATRABALHO_PROCESSO | `COD_PROTOCOLO` | int |
| etce | VW_MESATRABALHO_PROCESSO | `COD_PROTOCOLO_ORIGINAL` | int |
| etce | vw_ordem_servico | `cod_protocolo` | int |
| etce | VW_PROCESSO | `COD_PROTOCOLO` | int |
| etce | vw_processo_ativo | `COD_PROTOCOLO` | int |
| etce | vw_processo_detalhe | `COD_PROTOCOLO` | int |
| etce | vw_processo_externo | `cod_protocolo` | int |
| etce | VW_PROCESSO_PUBLICACAO | `COD_PROTOCOLO` | int |
| etce | VW_PROTOCOLO | `COD_PROTOCOLO` | int |
| etce | vw_protocolo_adiantamentos | `cod_protocolo` | int |
| etce | vw_protocolo_ativo | `COD_PROTOCOLO` | int |
| etce | vw_protocolo_instrumentos | `cod_protocolo` | int |
| etce | vw_protocolo_processo_externo_concatenado | `cod_protocolo` | int |
| etce | VW_RECURSO | `cod_protocolo` | int |
| etce | VW_SESSAO_ITEM | `cod_protocolo` | int |
| etce | vw_sessao_item_ocorrencia_UTDS | `COD_PROTOCOLO` | int |
| etce | VW_SESSAO_JULGAMENTO | `COD_PROTOCOLO` | int |
| etce | VW_SESSAO_JULGAMENTO_BKP | `COD_PROTOCOLO` | int |
| etce | VW_SESSAO_JULGAMENTO_MODELO_NOVO | `cod_protocolo` | int |
| etce | VW_SESSAO_JULGAMENTO_Nova | `cod_protocolo` | int |
| etce | VW_SESSAO_MESA_PROCESSO | `COD_PROTOCOLO` | int |
| etce | VW_SESSAO_SESSAO_JULGAMENTO | `cod_protocolo` | int |
| etce | vw_vide_processos | `cod_protocolo` | int |
| etce | zMauroProcesso_20260126 | `cod_protocolo` | int |
| etce | zMauroProcesso_3 | `cod_protocolo` | int |
| etce | zMesa_trabalho_documento_descarte_2023 | `cod_protocolo` | int |
| etcm | vw_Processo_Atendem_Resolucao_automatica | `cod_protocolo` | int |
| legado | vw_dados_processo | `COD_PROTOCOLO` | int |
| legado | vw_dados_processo | `COD_PROTOCOLO_TCE` | varchar |
| log | carga | `cod_protocolo` | int |
| log | emailEnviado | `cod_protocolo` | int |
| log | publicacao_documento | `cod_protocolo` | int |
| log | publicacao_processo | `cod_protocolo` | int |
| log | registro | `cod_protocolo` | int |
| log | registro_resultado_sessao_item_voto | `cod_protocolo` | int |
| log | sei_consulta | `cod_protocolo` | int |
| log | vw_area_atual_protocolo | `cod_protocolo` | int |
| portal | alertas | `cod_Protocolo` | int |
| portal | usuario_protocolo | `cod_protocolo` | int |
| portal | VW_MESA_TRABALHO | `COD_PROTOCOLO` | int |
| portal | VW_NOTIFICACAO_ALERTA | `COD_PROTOCOLO` | int |
| site | VW_ETCE_ASSUNTO | `cod_protocolo` | varchar |
| site | VW_ETCE_MOVIMENTO | `cod_protocolo` | varchar |

## 3. Volumetria por tabela (`sys.partitions`, sem varredura)

| schema | tabela | linhas |
|---|---|---|
| etce | Resultado_Log_Processamento_Reimportacao | 17.362.522 |
| etce | historico_tramitacao | 6.116.512 |
| etce | protocolos_movimentados_mesa | 4.017.664 |
| etce | ato | 3.950.273 |
| etce | arquivo_digital | 3.141.292 |
| etce | peca_processo | 1.891.140 |
| etce | assinatura_solicitacao | 1.208.411 |
| etce | assinatura | 1.190.178 |
| etce | distribuicao_processo_tecnico | 1.176.887 |
| etce | protocolo | 596.480 |
| etce | documento | 591.862 |
| etce | interessado_processo | 476.919 |
| etce | relator_processo | 366.071 |
| etce | BKP_assinatura_solicitacao | 347.777 |
| etce | processo_externo | 339.519 |
| etce | Resultado_Sessao_Item_Julgamento | 327.095 |
| etce | zRelator_processo_20230316 | 324.753 |
| etce | processo | 319.599 |
| etce | mesa_trabalho_processo | 317.907 |
| etce | Resultado_Sessao_Item | 306.305 |
| etce | arquivo_digital_dados_sensiveis | 304.971 |
| etce | notificacao_ato | 304.332 |
| etce | zResultado_sessao_item_julgamento_2023_10_30 | 294.898 |
| etce | sessao_item | 283.693 |
| etce | sessao_item_dados_adicionais | 282.241 |
| etce | volumes_processo | 280.896 |
| etce | Resultado_Processamento_Reimportacao | 279.800 |
| etce | sessao_item_ocorrencia | 276.572 |
| etce | BKP_Resultado_Sessao_Item_Julgamento_20210827_2112 | 264.909 |
| etce | sessao_participante | 264.761 |
| etce | sessao_item_julgamento | 259.658 |
| etce | Resultado_Sessao_De_Para | 257.684 |
| etce | sessao | 257.500 |
| comum | documento_pessoal | 225.694 |
| etce | mesa_trabalho_documento | 220.230 |
| comum | pessoa | 216.173 |
| comum | pessoa_fisica | 212.850 |
| etce | procurador_processo | 204.878 |
| etce | email_registro_protocolo_pessoa | 204.835 |
| etce | guia_etce_processo | 199.331 |
| etce | relacionamento | 194.893 |
| etce | protocolo_instrumentos | 101.668 |
| etce | notificacao | 95.636 |
| etce | BKP_Resultado_Sessao_Participante_20210827_1632 | 95.169 |
| etce | Resultado_Sessao_Item_Julgamento_Voto | 87.001 |
| etce | guia_etce | 83.789 |
| etce | relator_processo_origem | 82.649 |
| etce | notificacao_prazo | 81.334 |
| etce | comentario | 77.273 |
| etce | protocolo_adiantamentos | 76.397 |
| etce | processo_referencia | 73.816 |
| etce | interessado_documento | 68.075 |
| etce | sessao_item_voto | 67.257 |
| etce | revisor_processo | 64.804 |
| etce | Resultado_Sessao_Participante | 64.404 |
| etce | Resultado_Sessao_Historico | 51.751 |
| etce | notificacao_resposta | 45.049 |
| etce | protocolo_resposta_notificacao | 44.942 |
| etce | sessao_historico | 42.108 |
| etce | Resultado_Sessao | 42.020 |

## 4. Chaves estrangeiras relevantes

| FK | origem | destino |
|---|---|---|
| `FK_area_admin_area` | acesso.area_admin.`cod_area` | etce.area.`cod` |
| `FK_area_admin_lotacao` | acesso.area_admin.`cod_lotacao` | etce.lotacao.`cod` |
| `FK_area_perfil_area` | acesso.area_perfil.`cod_area` | etce.area.`cod` |
| `FK_acessa_processos_ug_pessoa_fisica` | comum.acesso_processos_ug.`cod_pessoa` | comum.pessoa_fisica.`cod_pessoa` |
| `FK_acessa_processos_ug_unidade_gestora` | comum.acesso_processos_ug.`cod_ug` | comum.unidade_gestora.`cod_pessoa` |
| `FK_documento_pessoal_pessoa` | comum.documento_pessoal.`cod_pessoa` | comum.pessoa.`cod` |
| `FK_documento_pessoal_tipo_classificacao` | comum.documento_pessoal.`cod_tipo_documento_pessoal` | comum.tipo_classificacao.`cod` |
| `FK_email_pessoa` | comum.email.`cod_pessoa` | comum.pessoa.`cod` |
| `FK_email_tipo_classificacao` | comum.email.`cod_tipo_email` | comum.tipo_classificacao.`cod` |
| `FK_ct_enderecos_uf` | comum.endereco.`cod_uf` | comum.uf.`cod` |
| `FK_endereco_pessoa` | comum.endereco.`cod_pessoa` | comum.pessoa.`cod` |
| `FK_endereco_tipo_classificacao` | comum.endereco.`cod_tipo_endereco` | comum.tipo_classificacao.`cod` |
| `FK_t_enderecos_municipio` | comum.endereco.`cod_municipio` | comum.municipio.`cod` |
| `FK_feriado_abrangencia_feriado` | comum.feriado.`abrangencia` | comum.abrangencia_feriado.`cod` |
| `FK_feriado_tipo_feriado` | comum.feriado.`tipo` | comum.tipo_feriado.`cod` |
| `FK__historico__cod_t__593DA676` | comum.historico_esfera.`cod_tipo_esfera` | comum.tipo_classificacao.`cod` |
| `FK__historico__cod_t__7FCD63B2` | comum.historico_esfera.`cod_tipo_esfera` | comum.tipo_classificacao.`cod` |
| `FK__historico__cod_u__00C187EB` | comum.historico_esfera.`cod_ug` | comum.unidade_gestora.`cod_pessoa` |
| `FK__historico__cod_u__62C710B0` | comum.historico_esfera.`cod_ug` | comum.unidade_gestora.`cod_pessoa` |
| `FK__historico__cod_u__6A683278` | comum.historico_forma_processo.`cod_ug` | comum.unidade_gestora.`cod_pessoa` |
| `FK__historico__cod_u__7B08AE95` | comum.historico_forma_processo.`cod_ug` | comum.unidade_gestora.`cod_pessoa` |
| `FK__historico__cod_s__255EDB14` | comum.historico_status_unidade_gestora.`cod_situacao` | comum.tipo_classificacao.`cod` |
| `FK__historico__cod_u__2652FF4D` | comum.historico_status_unidade_gestora.`cod_ug` | comum.unidade_gestora.`cod_pessoa` |
| `FK_municipio_uf1` | comum.municipio.`cod_uf` | comum.uf.`cod` |
| `FK_Obrigacao_Entidade` | comum.Obrigacao_Ug.`SeqEntidade` | comum.unidade_gestora.`cod_pessoa` |
| `FK_Obrigacao_TipoObrigacao` | comum.Obrigacao_Ug.`cod_obrigacao` | etce.modalidade.`cod` |
| `FK_parametrizacao_tribunal_tbn_cod` | comum.parametrizacao_tribunal.`tbn_cod` | comum.tbn_cod.`cod` |
| `FK_pessoa_tipo_classificacao` | comum.pessoa.`cod_situacao` | comum.tipo_classificacao.`cod` |
| `FK_pessoa_tipo_classificacao1` | comum.pessoa.`cod_tipo` | comum.tipo_classificacao.`cod` |
| `FK_pessoa_fisica_pessoa` | comum.pessoa_fisica.`cod_pessoa` | comum.pessoa.`cod` |
| `FK_pessoa_fisica_tipo_classificacao` | comum.pessoa_fisica.`cod_tipo_sexo` | comum.tipo_classificacao.`cod` |
| `FK_pessoa_juridica_pessoa` | comum.pessoa_juridica.`cod_pessoa` | comum.pessoa.`cod` |
| `FK_pessoa_juridica_nomes_ct_pessoa_juridica` | comum.pessoa_juridica_nomes.`cod_pessoa` | comum.pessoa_juridica.`cod_pessoa` |
| `FK_pessoa_juridica_nomes_unidade_administrativa` | comum.pessoa_juridica_nomes.`cod_ua` | comum.unidade_administrativa.`cod` |
| `FK_pessoa_juridica_nomes_unidade_gestora` | comum.pessoa_juridica_nomes.`cod_pessoa` | comum.unidade_gestora.`cod_pessoa` |
| `FK_responsavel_pessoa_fisica` | comum.responsavel.`cod_pessoa_fisica` | comum.pessoa_fisica.`cod_pessoa` |
| `FK_responsavel_tipo_classificacao1` | comum.responsavel.`cod_tipo_responsavel` | comum.tipo_classificacao.`cod` |
| `FK_responsavel_tipo_classificacao2` | comum.responsavel.`cod_situacao` | comum.tipo_classificacao.`cod` |
| `FK_responsavel_unidade_gestora` | comum.responsavel.`cod_ug` | comum.unidade_gestora.`cod_pessoa` |
| `FK_tConsolidacaoPessoa_pessoa` | comum.tConsolidacaoPessoa.`cod_pessoa_principal` | comum.pessoa.`cod` |
| `FK_tConsolidacaoPessoa_tConsolidacaoPessoa` | comum.tConsolidacaoPessoa.`cod_status` | comum.tStatusConsolidacaoPessoa.`cod` |
| `FK_tConsolidacaoPessoa_tTipoConsolidacaoPessoa` | comum.tConsolidacaoPessoa.`cod_tipo` | comum.tTipoConsolidacaoPessoa.`cod` |
| `FK_tConsolidacaoPessoaItem_tConsolidacaoPessoa` | comum.tConsolidacaoPessoaItem.`cod_ConsolidacaoPessoa` | comum.tConsolidacaoPessoa.`cod` |
| `FK_tControleConsolidacaoPessoaCampo_tControleConsolidacaoPessoa` | comum.tControleConsolidacaoPessoaCampo.`cod_ConsolidacaoPessoa` | comum.tConsolidacaoPessoa.`cod` |
| `FK_telefone_pessoa` | comum.telefone.`cod_pessoa` | comum.pessoa.`cod` |
| `FK_telefone_tipo_classificacao` | comum.telefone.`cod_tipo_telefone` | comum.tipo_classificacao.`cod` |
| `FK_tipo_classificacao_classificacao` | comum.tipo_classificacao.`cod_classificacao` | comum.classificacao.`cod` |
| `FK_unidade_administrativa_municipio` | comum.unidade_administrativa.`cod_municipio` | comum.municipio.`cod` |
| `FK__unidade_g__cod_a__53C58F99` | comum.unidade_gestora.`cod_area` | etce.area.`cod` |
| `FK__unidade_g__cod_n__01B5AC24` | comum.unidade_gestora.`cod_natureza_juridica` | comum.tipo_classificacao.`cod` |
| `FK__unidade_g__cod_n__298E9354` | comum.unidade_gestora.`cod_natureza_juridica` | comum.tipo_classificacao.`cod` |
| `FK__unidade_g__cod_t__234BAA19` | comum.unidade_gestora.`cod_tipo_esfera` | comum.tipo_classificacao.`cod` |
| `FK__unidade_g__cod_t__38D0D6E4` | comum.unidade_gestora.`cod_tipo_esfera` | comum.tipo_classificacao.`cod` |
| `FK_unidade_gestora_pessoa_juridica` | comum.unidade_gestora.`cod_pessoa` | comum.pessoa_juridica.`cod_pessoa` |
| `FK_unidade_gestora_tipo_classificacao` | comum.unidade_gestora.`cod_tipo_ug` | comum.tipo_classificacao.`cod` |
| `FK_unidade_gestora_tipo_classificacao1` | comum.unidade_gestora.`cod_tipo_poder` | comum.tipo_classificacao.`cod` |
| `FK_unidade_gestora_unidade_administrativa` | comum.unidade_gestora.`cod_ua` | comum.unidade_administrativa.`cod` |
| `FK__unidade_g__cod_a__02166A2E` | comum.unidade_gestora_log.`cod_area` | etce.area.`cod` |
| `FK__unidade_log_g__cod_n__01B5AC24` | comum.unidade_gestora_log.`cod_natureza_juridica` | comum.tipo_classificacao.`cod` |
| `FK__unidade_log_g__cod_t__234BAA19` | comum.unidade_gestora_log.`cod_tipo_esfera` | comum.tipo_classificacao.`cod` |
| `FK_unidade_gestora_log_pessoa_juridica` | comum.unidade_gestora_log.`cod_pessoa` | comum.pessoa_juridica.`cod_pessoa` |
| `FK_unidade_gestora_log_tipo_classificacao` | comum.unidade_gestora_log.`cod_tipo_ug` | comum.tipo_classificacao.`cod` |
| `FK_unidade_gestora_log_tipo_classificacao1` | comum.unidade_gestora_log.`cod_tipo_poder` | comum.tipo_classificacao.`cod` |
| `FK_unidade_gestora_log_unidade_administrativa` | comum.unidade_gestora_log.`cod_ua` | comum.unidade_administrativa.`cod` |
| `FK_unidade_gestora_log_unidade_gestora` | comum.unidade_gestora_log.`cod_pessoa` | comum.unidade_gestora.`cod_pessoa` |
| `FK_unidade_gestora_log_usuario` | comum.unidade_gestora_log.`cod_usuario` | comum.usuario.`cod` |
| `FK_unidade_gestora_renomeada_unidade_gestora` | comum.unidade_gestora_renomeada.`cod_ug` | comum.unidade_gestora.`cod_pessoa` |
| `FK_usuario_pessoa_fisica` | comum.usuario.`cod_pessoa_fisica` | comum.pessoa_fisica.`cod_pessoa` |
| `FK_usuario_preferencias_usuario` | comum.usuario_preferencias.`login` | comum.usuario.`login` |
| `FK_processo_fase_usuario_motivo` | conprocess.processo_fase_usuario.`MOT_COD` | comum.tipo_classificacao.`cod` |
| `FK_processo_workflow_area` | conprocess.processo_workflow.`COD_AREA` | etce.area.`cod` |
| `FK_situacao_area` | conprocess.situacao.`cod_area` | etce.area.`cod` |
| `FK_workflow_area` | conprocess.workflow.`COD_AREA` | etce.area.`cod` |
| `fk_afastamento_conselheiro_cod_relator_lotacao_cod` | etce.afastamento_conselheiro.`cod_relator` | etce.lotacao.`cod` |
| `fk_afastamento_conselheiro_cod_tipo_afastamento_tipo_classificacao_cod` | etce.afastamento_conselheiro.`cod_tipo_afastamento` | comum.tipo_classificacao.`cod` |
| `FK_alerta_acao_usuario_pessoa_cod` | etce.alerta_acao_usuario.`cod_pessoa` | comum.pessoa.`cod` |
| `FK_alerta_acao_usuario_protocolo_cod` | etce.alerta_acao_usuario.`cod_protocolo` | etce.protocolo.`cod` |
| `FK_apensamento_area` | etce.apensamento.`cod_area` | etce.area.`cod` |
| `FK_apensamento_lotacao` | etce.apensamento.`cod_lotacao` | etce.lotacao.`cod` |
| `FK_apensamento_processo_apensador` | etce.apensamento.`cod_processo_apensador` | etce.processo.`cod` |
| `FK_area_log_area` | etce.area_log.`cod_area` | etce.area.`cod` |
| `FK_area_log_usuario` | etce.area_log.`cod_usuario` | comum.usuario.`cod` |
| `FK_arquivo_compartimento_arquivo_movel` | etce.arquivo_compartimento.`cod_arquivo_movel` | etce.arquivo_movel.`cod` |
| `FK_arquivo_digital_situacao_publicacao_documentos` | etce.arquivo_digital.`cod_situacao_publicacao_documentos` | etce.situacao_publicacao_documentos.`cod` |
| `FK_upload_arquivo_funcionario` | etce.arquivo_digital.`cod_funcionario` | etce.funcionario.`cod_pessoa` |
| `FK_upload_arquivo_lotacao` | etce.arquivo_digital.`cod_lotacao` | etce.lotacao.`cod` |
| `FK_arquivo_digital_dados_sensiveis_pessoa` | etce.arquivo_digital_dados_sensiveis.`id_usuario` | comum.pessoa.`cod` |
| `fk_arq_dig_noti_notificacao` | etce.arquivo_digital_notificacao.`cod_notificacao` | etce.notificacao.`cod` |
| `fk_arq_dig_prot_pessoa` | etce.arquivo_digital_protocolo.`cod_usuario_logado` | comum.pessoa.`cod` |
| `fk_arq_dig_prot_protocolo` | etce.arquivo_digital_protocolo.`cod_protocolo` | etce.protocolo.`cod` |
| `FK_arquivo_digital_protocolo_situacao_publicacao_documentos` | etce.arquivo_digital_protocolo.`cod_situacao_publicacao_documentos` | etce.situacao_publicacao_documentos.`cod` |
| `fk_arq_dig_sessao_cod` | etce.arquivo_digital_sessao.`cod_sessao` | etce.sessao.`cod` |
| `fk_arq_dig_sessao_pessoa` | etce.arquivo_digital_sessao.`cod_usuario_logado` | comum.pessoa.`cod` |
| `FK_arquivo_fisico_arquivo_compartimento` | etce.arquivo_fisico.`cod_arquivo_compartimento` | etce.arquivo_compartimento.`cod` |
| `FK_arquivo_fisico_arquivo_movel` | etce.arquivo_fisico.`cod_arquivo_movel` | etce.arquivo_movel.`cod` |
| `FK_arquivo_fisico_documento_protocolo` | etce.arquivo_fisico.`cod_documento` | etce.documento.`cod_documento` |
| `FK_arquivo_fisico_documento_protocolo` | etce.arquivo_fisico.`cod_protocolo` | etce.documento.`cod_protocolo` |
| `FK_arquivo_fisico_funcionario` | etce.arquivo_fisico.`cod_funcionario` | etce.funcionario.`cod_pessoa` |
| `FK_arquivo_movel_funcionario` | etce.arquivo_movel.`cod_funcionario` | etce.funcionario.`cod_pessoa` |
| `FK_arquivo_movel_tipo_classificacao` | etce.arquivo_movel.`cod_tipo_movel` | comum.tipo_classificacao.`cod` |
| `FK_assinatura_pessoa` | etce.assinatura.`cod_pessoa` | comum.pessoa.`cod` |
| `FK_assinatura_tipo_classificacao` | etce.assinatura.`cod_situacao` | comum.tipo_classificacao.`cod` |
| `FK_assinatura_controle_assinatura_controle` | etce.assinatura_controle.`cod_arquivo_digital` | etce.arquivo_digital.`cod` |
| `FK_assinatura_solicitacao_diario_oficial_publicacao_id` | etce.assinatura_solicitacao.`cod_diario_oficial_publicacao` | etce.diario_oficial_publicacao.`id` |
| `FK_assinatura_solicitacao_pessoa` | etce.assinatura_solicitacao.`cod_pessoa` | comum.pessoa.`cod` |
| `FK_assinatura_solicitacao_tipo_classificacao` | etce.assinatura_solicitacao.`cod_situacao` | comum.tipo_classificacao.`cod` |
| `FK_assinatura_solicitacao_upload_arquivo` | etce.assinatura_solicitacao.`cod_arquivo_digital` | etce.arquivo_digital.`cod` |
| `FK_pessoa_solicitante` | etce.assinatura_solicitacao.`cod_solicitante` | comum.pessoa.`cod` |
| `FK_ato_documento` | etce.ato.`cod_protocolo` | etce.documento.`cod_protocolo` |
| `FK_ato_documento` | etce.ato.`cod_documento` | etce.documento.`cod_documento` |
| `FK_ato_funcionario` | etce.ato.`cod_funcionario_conclusao` | etce.funcionario.`cod_pessoa` |
| `FK_ato_funcionario_finalizacao` | etce.ato.`cod_funcionario_finalizacao` | etce.funcionario.`cod_pessoa` |
| `FK_ato_funcionario_inclusao` | etce.ato.`cod_funcionario_inclusao` | etce.funcionario.`cod_pessoa` |
| `FK_ato_modelo` | etce.ato.`cod_modelo` | etce.modelo.`cod` |
| `FK_ato_tipo_ato` | etce.ato.`cod_tipo_ato` | etce.tipo_ato.`cod` |
| `FK_ato_tipo_classificacao_situacao` | etce.ato.`cod_situacao` | comum.tipo_classificacao.`cod` |
| `FK_ato_upload_arquivo` | etce.ato.`cod_arquivo_digital` | etce.arquivo_digital.`cod` |
| `fk_ato_ementa` | etce.ato_ementa.`codigo_ato` | etce.ato.`cod` |
| `fk_ato_sessao_arquivo_digital_cod` | etce.ato_sessao.`cod_arquivo_digital` | etce.arquivo_digital.`cod` |
| `fk_ato_sessao_sessao_cod` | etce.ato_sessao.`cod_sessao` | etce.sessao.`cod` |
| `FK_classe_log_classe` | etce.classe_processo_log.`cod_classe` | etce.classe_processo.`cod` |
| `FK_classe_log_usuario` | etce.classe_processo_log.`cod_usuario` | comum.usuario.`cod` |
| `FK_comentario_lotacao` | etce.comentario.`cod_lotacao` | etce.lotacao.`cod` |
| `FK_comentario_protocolo` | etce.comentario.`cod_protocolo` | etce.protocolo.`cod` |
| `FK_comunicado_area` | etce.comunicado.`cod_area_destino` | etce.area.`cod` |
| `FK_comunicado_lotacao_destinatario` | etce.comunicado.`cod_lotacao_destinatario` | etce.lotacao.`cod` |
| `FK_comunicado_lotacao_remetente` | etce.comunicado.`cod_lotacao_remetente` | etce.lotacao.`cod` |
| `FK_comunicado_tipo_classificacao` | etce.comunicado.`cod_situacao` | comum.tipo_classificacao.`cod` |
| `FK_comunicado_iteracao_comunicado_iteracao` | etce.comunicado_iteracao.`cod_comunicado` | etce.comunicado.`cod` |
| `FK_comunicado_iteracao_lotacao` | etce.comunicado_iteracao.`cod_lotacao` | etce.lotacao.`cod` |
| `FK_contrato_comum.pessoa` | etce.contrato.`cod_pessoa` | comum.pessoa.`cod` |
| `FK_contrato_licitacao` | etce.contrato.`cod_licitacao` | etce.licitacao.`cod` |
| `FK_contrato_processo` | etce.contrato.`cod_processo` | etce.processo.`cod` |
| `FK_contrato_tipo_obra` | etce.contrato.`cod_tipo_obra` | comum.tipo_classificacao.`cod` |
| `fk_contrato_tipo_valor` | etce.contrato.`cod_tipo_valor` | comum.tipo_classificacao.`cod` |
| `FK_contrato_municipio_contrato` | etce.contrato_municipio.`cod_contrato` | etce.contrato.`cod` |
| `FK_contrato_municipio_municipio` | etce.contrato_municipio.`cod_municipio` | comum.municipio.`cod` |
| `FK_deliberacao_ato` | etce.deliberacao.`cod_ato` | etce.ato.`cod` |
| `FK_despacho_lotacao` | etce.despacho.`cod_lotacao` | etce.lotacao.`cod` |
| `FK_despacho_processo` | etce.despacho.`cod_processo` | etce.processo.`cod` |
| `FK_diario_oficial_sessao` | etce.diario_oficial.`cod_sessao` | etce.sessao.`cod` |
| `FK_publicacao_do_funcionario` | etce.diario_oficial.`cod_funcionario` | etce.funcionario.`cod_pessoa` |
| `FK_publicacao_do_tipo_classificacao` | etce.diario_oficial.`cod_tipo_publicacao` | comum.tipo_classificacao.`cod` |
| `FK_diario_oficial_ato_deliberacao` | etce.diario_oficial_ato.`cod_ato` | etce.deliberacao.`cod_ato` |
| `FK_diario_oficial_ato_diario_oficial` | etce.diario_oficial_ato.`cod_diario_oficial` | etce.diario_oficial.`cod` |
| `FK_diario_oficial_publicacao_arquivo_digital` | etce.diario_oficial_publicacao.`id_arquivo_digital` | etce.arquivo_digital.`cod` |
| `FK_diario_oficial_publicacao_bloco_diario_oficial_bloco` | etce.diario_oficial_publicacao_assunto.`id_assunto` | etce.diario_oficial_assunto.`id` |
| `FK_diario_oficial_publicacao_bloco_diario_oficial_publicacao` | etce.diario_oficial_publicacao_assunto.`id_publicacao` | etce.diario_oficial_publicacao.`id` |
| `FK_diario_oficial_publicacao_sessao_diario_oficial_assunto` | etce.diario_oficial_publicacao_sessao.`id_assunto` | etce.diario_oficial_assunto.`id` |
| `FK_diario_oficial_publicacao_sessao_diario_oficial_publicacao` | etce.diario_oficial_publicacao_sessao.`id_publicacao` | etce.diario_oficial_publicacao.`id` |
| `FK_diario_oficial_publicacao_sessao_sessao` | etce.diario_oficial_publicacao_sessao.`id_sessao` | etce.sessao.`cod` |
| `FK_distribuicao_anual_cod_lotacao_procurador` | etce.distribuicao_anual.`cod_lotacao_procurador` | etce.lotacao.`cod` |
| `FK_distribuicao_anual_cod_lotacao_relator` | etce.distribuicao_anual.`cod_lotacao_relator` | etce.lotacao.`cod` |
| `FK_distribuicao_anual_cod_ug` | etce.distribuicao_anual.`cod_ug` | comum.pessoa.`cod` |
| `FK_distribuicao_mp_unidade_gestora` | etce.distribuicao_mp.`cod_ug` | comum.unidade_gestora.`cod_pessoa` |
| `fk_distribuicao_mpe_area` | etce.distribuicao_mp.`cod_area` | etce.area.`cod` |
| `FK_distribuicao_ug_area` | etce.distribuicao_ug.`cod_area` | etce.area.`cod` |
| `FK_distribuicao_ug_unidade_gestora` | etce.distribuicao_ug.`cod_ug` | comum.unidade_gestora.`cod_pessoa` |
| `FK_distribuicao_ug_funcao` | etce.distribuicao_ug_funcao.`cod_funcao` | etce.funcao.`cod` |
| `FK_distribuicao_ug_funcao_unidade_gestora` | etce.distribuicao_ug_funcao.`cod_ug` | comum.unidade_gestora.`cod_pessoa` |
| `FK_cod_arquivo_digital_documento_arquivo_digital_cod` | etce.documento.`cod_arquivo_digital` | etce.arquivo_digital.`cod` |
| `FK_documento_protocolo_protocolo` | etce.documento.`cod_protocolo` | etce.protocolo.`cod` |
| `FK_documento_tipo_documento` | etce.documento.`cod_tipo_documento` | etce.tipo_documento.`cod` |
| `FK_documento_historico_protocolo_cod` | etce.documento_historico.`cod_protocolo` | etce.protocolo.`cod` |
| `FK_documento_historico_tipo_documento_cod` | etce.documento_historico.`cod_tipo_documento` | etce.tipo_documento.`cod` |
| `FK_documento_referencia_protocolo` | etce.documento_referencia.`cod_protocolo` | etce.protocolo.`cod` |
| `FK_email_registro_protocolo_pessoa_protocolo` | etce.email_registro_protocolo_pessoa.`codProtocolo` | etce.protocolo.`cod` |
| `FK_email_registro_protocolo_pessoa_registro` | etce.email_registro_protocolo_pessoa.`codRegistro` | log.registro.`cod` |
| `FK_equipe_lotacao_equipe` | etce.equipe_lotacao.`cod_equipe` | etce.equipe.`cod` |
| `FK_equipe_lotacao_lotacao` | etce.equipe_lotacao.`cod_lotacao` | etce.lotacao.`cod` |
| `FK_formacao_sessao_tipo_sessao` | etce.formacao_sessao.`cod_tipo_sessao` | etce.tipo_sessao.`cod` |
| `FK_formacao_sessao_participante_formacao_sessao` | etce.formacao_sessao_participante.`cod_tipo_sessao` | etce.formacao_sessao.`cod_tipo_sessao` |
| `FK_formacao_sessao_participante_lotacao` | etce.formacao_sessao_participante.`cod_lotacao` | etce.lotacao.`cod` |
| `FK_FormularioCampos` | etce.formulario_dinamico_campos.`cod_formulario` | etce.formulario_dinamico.`cod` |
| `FK_Formulario` | etce.formulario_dinamico_protocolo.`cod_formulario` | etce.formulario_dinamico.`cod` |
| `FK_formulario_campo` | etce.formulario_dinamico_protocolo.`cod_campo` | etce.formulario_dinamico_campos.`cod` |
| `FK_Protocolo` | etce.formulario_dinamico_protocolo.`cod_protocolo` | etce.protocolo.`cod` |
| `FK_funcionario_pessoa_fisica` | etce.funcionario.`cod_pessoa` | comum.pessoa_fisica.`cod_pessoa` |
| `FK_funcionario_tipo_classificacao` | etce.funcionario.`cod_tipo_funcionario` | comum.tipo_classificacao.`cod` |
| `FK_grupo_sigiloso_cod_grupo_sigiloso_lotacao_cod_grupo` | etce.grupo_sigiloso_lotacao.`cod_grupo` | etce.grupo_sigiloso.`cod` |
| `FK_grupo_sigiloso_cod_lotacao_lotacao_cod` | etce.grupo_sigiloso_lotacao.`cod_lotacao` | etce.lotacao.`cod` |
| `FK_grupo_sigiloso_cod_grupo_sigiloso_protocolo_cod_grupo` | etce.grupo_sigiloso_protocolo.`cod_grupo` | etce.grupo_sigiloso.`cod` |
| `FK_grupo_sigiloso_cod_protocolo_protocolo_cod` | etce.grupo_sigiloso_protocolo.`cod_protocolo` | etce.protocolo.`cod` |
| `FK_grupo_sigiloso_cod_grupo_sigiloso_tipo_documento_cod_grupo` | etce.grupo_sigiloso_tipo_documento.`cod_grupo` | etce.grupo_sigiloso.`cod` |
| `FK_grupo_sigiloso_cod_tipo_documento_tipo_documento_cod` | etce.grupo_sigiloso_tipo_documento.`cod_tipo_documento` | etce.tipo_documento.`cod` |
| `FK_grupo_sigiloso_cod_grupo_sigiloso_tipo_processo_cod_grupo` | etce.grupo_sigiloso_tipo_processo.`cod_grupo` | etce.grupo_sigiloso.`cod` |
| `FK_grupo_sigiloso_cod_tipo_processo_tipo_processo_cod` | etce.grupo_sigiloso_tipo_processo.`cod_tipo_processo` | etce.tipo_processo.`cod` |
| `fk_guia_etce_cod_lotacao_emissao` | etce.guia_etce.`cod_lotacao_emissao` | etce.lotacao.`cod` |
| `fk_guia_etce_cod_lotacao_recebimento` | etce.guia_etce.`cod_lotacao_recebimento` | etce.lotacao.`cod` |
| `fk_guia_etce_processo_cod_guia` | etce.guia_etce_processo.`cod_guia` | etce.guia_etce.`cod` |
| `fk_guia_etce_processo_cod_protocolo` | etce.guia_etce_processo.`cod_protocolo` | etce.protocolo.`cod` |
| `FK_guia_tramite_lotacao_eminente` | etce.guia_tramite.`cod_lotacao_emitente` | etce.lotacao.`cod` |
| `FK_guia_tramite_lotacao_recebedor` | etce.guia_tramite.`cod_lotacao_recebedor` | etce.lotacao.`cod` |
| `fk_historico_desentranhamento_ato_desentranhado_cod` | etce.historico_desentranhamento.`cod_ato_desentranhado` | etce.ato.`cod` |
| `fk_historico_tramitacao_area_destino_cod` | etce.historico_tramitacao.`cod_area_destino` | etce.area.`cod` |
| `fk_historico_tramitacao_area_origem_cod` | etce.historico_tramitacao.`cod_area_origem` | etce.area.`cod` |
| `fk_historico_tramitacao_protocolo_cod` | etce.historico_tramitacao.`cod_protocolo` | etce.protocolo.`cod` |
| `fk_historico_tramitacao_consultas_area_destino_cod` | etce.historico_tramitacao_consultas.`cod_area_destino` | etce.area.`cod` |
| `fk_historico_tramitacao_consultas_area_origem_cod` | etce.historico_tramitacao_consultas.`cod_area_origem` | etce.area.`cod` |
| `fk_historico_tramitacao_consultas_protocolo_cod` | etce.historico_tramitacao_consultas.`cod_protocolo` | etce.protocolo.`cod` |
| `fk_impedimento_distribuicao_processo_cod_processo_processo_cod` | etce.impedimento_distribuicao_processo.`cod_processo` | etce.processo.`cod` |
| `fk_impedimento_distribuicao_processo_cod_relator_lotacao_cod` | etce.impedimento_distribuicao_processo.`cod_relator` | etce.lotacao.`cod` |
| `FK_inspecao_area` | etce.inspecao.`cod_area` | etce.area.`cod` |
| `FK_inspecao_equipe` | etce.inspecao.`cod_equipe` | etce.equipe.`cod` |
| `FK_inspecao_processo` | etce.inspecao.`cod_processo` | etce.processo.`cod` |
| `FK_inspecao_tipo_classificacao` | etce.inspecao.`cod_tipo_inspecao` | comum.tipo_classificacao.`cod` |
| `FK_inspecao_analise_inspecao` | etce.inspecao_analise.`cod_inspecao` | etce.inspecao.`cod` |
| `FK_interessado_documento_pessoa` | etce.interessado_documento.`cod_pessoa` | comum.pessoa.`cod` |
| `FK_interessado_documento_tipo_classificacao` | etce.interessado_documento.`cod_tipo_qualificacao` | comum.tipo_classificacao.`cod` |
| `FK_interessado_documento_tipo_classificacao1` | etce.interessado_documento.`cod_tipo_interessado` | comum.tipo_classificacao.`cod` |
| `FK_interessado_processo_pessoa` | etce.interessado_processo.`cod_pessoa` | comum.pessoa.`cod` |
| `FK_interessado_processo_processo` | etce.interessado_processo.`cod_processo` | etce.processo.`cod` |
| `FK_interessado_processo_tipo_classificacao` | etce.interessado_processo.`cod_tipo_qualificacao` | comum.tipo_classificacao.`cod` |
| `FK_interessado_processo_tipo_classificacao1` | etce.interessado_processo.`cod_tipo_interessado` | comum.tipo_classificacao.`cod` |
| `FK_levantamento_lotacao` | etce.levantamento.`cod_lotacao` | etce.lotacao.`cod` |
| `FK_levantamento_processo` | etce.levantamento.`cod_processo` | etce.processo.`cod` |
| `FK_licitacao_processo_processo` | etce.licitacao.`cod_processo` | etce.processo.`cod` |
| `FK_licitacao_tipo_classificacao` | etce.licitacao.`cod_tipo_licitacao` | comum.tipo_classificacao.`cod` |
| `FK_lotacao_area` | etce.lotacao.`cod_area` | etce.area.`cod` |
| `FK_lotacao_funcao` | etce.lotacao.`cod_funcao` | etce.funcao.`cod` |
| `FK_lotacao_funcionario` | etce.lotacao.`cod_funcionario` | etce.funcionario.`cod_pessoa` |
| `FK_lotacao_pessoa` | etce.lotacao.`cod_funcionario` | comum.pessoa.`cod` |
| `FK_lotacao_gabinete_inclusao_situacao` | etce.lotacao_gabinete.`cod_situacao_inclusao_pauta` | conprocess.situacao.`cod` |
| `FK_lotacao_gabinete_reinclusao_situacao` | etce.lotacao_gabinete.`cod_situacao_reinclusao_pauta` | conprocess.situacao.`cod` |
| `FK_LotacaoGabinete_Lotacao` | etce.lotacao_gabinete.`cod_lotacao` | etce.lotacao.`cod` |
| `FK_mesa_trabalho_documento_protocolo` | etce.mesa_trabalho_documento.`cod_protocolo` | etce.protocolo.`cod` |
| `FK_mesa_trabalho_processo_protocolo` | etce.mesa_trabalho_processo.`cod_protocolo` | etce.protocolo.`cod` |
| `FK_mesa_trabalho_processo_unidade_gestora` | etce.mesa_trabalho_processo.`cod_ug` | comum.unidade_gestora.`cod_pessoa` |
| `FK_modalidade_tipo_processo` | etce.modalidade.`cod_tipo_processo` | etce.tipo_processo.`cod` |
| `FK_modelo_modelo_visao` | etce.modelo.`cod_visao` | etce.modelo_visao.`cod` |
| `FK_modelo_tipo_ato` | etce.modelo.`cod_tipo_ato` | etce.tipo_ato.`cod` |
| `FK_modelo_area_modelo` | etce.modelo_area.`cod_modelo` | etce.modelo.`cod` |
| `FK_modelo_titulo_modelo` | etce.modelo_cabecalhos.`cod_modelo` | etce.modelo.`cod` |
| `FK_modelo_sessao_modelo_visao` | etce.modelo_sessao.`cod_visao` | etce.modelo_visao.`cod` |
| `FK_modelo_sessao_tipo_ato_sessao` | etce.modelo_sessao.`cod_tipo_ato_sessao` | etce.tipo_ato_sessao.`cod` |
| `fk_motivo_sigilo_protocolo_cod` | etce.motivo_sigilo.`cod_protocolo` | etce.protocolo.`cod` |
| `fk_movimentacao_processo_documento_mesa_sit_area_area_origem_cod` | etce.movimentacao_processo_documento_mesa_sit_area.`codigo_area` | etce.area.`cod` |
| `FK_Multa_Sessao_Item_Julgamento` | etce.multas.`cod_julgamento` | etce.sessao_item_julgamento.`cod` |
| `FK_multas_calculo` | etce.multas.`tp_calculo` | SISIS.TipoIndice.`IDTipoIndice` |
| `fk_tipo_classificacao_multas` | etce.multas.`motivo_divida` | comum.tipo_classificacao.`cod` |
| `fk_multas_notificacoes_cod_multa_multa_cod` | etce.multas_notificacoes.`cod_multa` | etce.multas.`cod` |
| `FK_notificacao_notificacao` | etce.notificacao.`cod_protocolo` | etce.protocolo.`cod` |
| `FK_notificacao_unidade_gestora` | etce.notificacao.`cod_ug` | comum.unidade_gestora.`cod_pessoa` |
| `FK_NOTIFICACAO_x_AREA` | etce.notificacao.`cod_area` | etce.area.`cod` |
| `FK_processo_notificacao_funcionario` | etce.notificacao.`cod_funcionario` | etce.funcionario.`cod_pessoa` |
| `FK_processo_notificacao_processo` | etce.notificacao.`cod_processo` | etce.processo.`cod` |
| `FK_processo_notificacao_tipo_classificacao` | etce.notificacao.`cod_tipo_notificacao` | comum.tipo_classificacao.`cod` |
| `FK_notificacao_ato_ato` | etce.notificacao_ato.`cod_ato` | etce.ato.`cod` |
| `FK_processo_notificacao_ato_processo_notificacao` | etce.notificacao_ato.`cod_notificacao` | etce.notificacao.`cod` |
| `FK_processo_notificacao_ato_upload_arquivo` | etce.notificacao_ato.`cod_arquivo_digital` | etce.arquivo_digital.`cod` |
| `FK_notificacao_ocorrencia_notificacao` | etce.notificacao_ocorrencia.`cod_notificacao` | etce.notificacao.`cod` |
| `FK_notificacao_oficio_notificacao` | etce.notificacao_oficio.`cod_notificacao` | etce.notificacao.`cod` |
| `FK_notificacao_prazo_notificacao` | etce.notificacao_prazo.`cod_notificacao` | etce.notificacao.`cod` |
| `FK_notificacao_resposta_notificacao` | etce.notificacao_resposta.`cod_notificacao_original` | etce.notificacao.`cod` |
| `FK_notificacao_resposta_pessoa` | etce.notificacao_resposta.`cod_jurisdicionado` | comum.pessoa.`cod` |
| `FK_notificacao_resposta_processo` | etce.notificacao_resposta.`cod_processo` | etce.processo.`cod` |
| `FK_notificacao_resposta_protocolo` | etce.notificacao_resposta.`cod_protocolo` | etce.protocolo.`cod` |
| `FK_notificacao_resposta_tipo_classificacao` | etce.notificacao_resposta.`cod_tipo_notificacao` | comum.tipo_classificacao.`cod` |
| `FK_notificacao_resposta_unidade_gestora` | etce.notificacao_resposta.`cod_ug` | comum.unidade_gestora.`cod_pessoa` |
| `FK_objeto_contrato_licitacao` | etce.objeto_contrato.`cod_licitacao` | etce.objeto_licitacao.`cod` |
| `FK_objeto_contrato_protocolo` | etce.objeto_contrato.`cod_protocolo` | etce.protocolo.`cod` |
| `fk_objeto_documento_protocolo_cod` | etce.objeto_julgamento.`cod_protocolo` | etce.protocolo.`cod` |
| `fk_objeto_licitacao_x_protocolo` | etce.objeto_licitacao.`cod_protocolo` | etce.protocolo.`cod` |
| `fk_ordem_servico_x_formatacao` | etce.ordem_servico.`cod_formatacao` | comum.formatacao.`cod` |
| `fk_ordem_servico_x_protocolo` | etce.ordem_servico.`cod_protocolo` | etce.protocolo.`cod` |
| `FK_parametrizacao_deliberacao_cod_tipo_ato_cod` | etce.parametrizacao_deliberacao.`cod_tipo_ato` | etce.tipo_ato.`cod` |
| `FK_pecas_processo_ato` | etce.peca_processo.`cod_ato` | etce.ato.`cod` |
| `FK_pecas_processo_documento_protocolo` | etce.peca_processo.`cod_documento` | etce.documento.`cod_documento` |
| `FK_pecas_processo_documento_protocolo` | etce.peca_processo.`cod_protocolo` | etce.documento.`cod_protocolo` |
| `FK_pecas_processo_lotacao` | etce.peca_processo.`cod_lotacao` | etce.lotacao.`cod` |
| `FK_pecas_processo_processo` | etce.peca_processo.`cod_processo` | etce.processo.`cod` |
| `FK_pecas_processo_tipo_classificacao` | etce.peca_processo.`cod_situacao` | comum.tipo_classificacao.`cod` |
| `fk_pedido_recurso_cod_tipo_recurso_tipo_classificacao_cod` | etce.pedido_recurso.`cod_tipo_recurso` | comum.tipo_classificacao.`cod` |
| `FK_pedido_recurso_protocolo` | etce.pedido_recurso.`cod_protocolo` | etce.protocolo.`cod` |
| `fk_pedido_recurso_interessado_cod_pedido_recurso_pedido_recurso_cod` | etce.pedido_recurso_interessado.`cod_pedido_recurso` | etce.pedido_recurso.`cod` |
| `fk_pedido_recurso_interessado_cod_pessoa_pessoa_cod` | etce.pedido_recurso_interessado.`cod_pessoa` | comum.pessoa.`cod` |
| `FK_pedido_recurso_sessao_ocorrencia_cod_lotacao_lotacao_cod` | etce.pedido_recurso_sessao_ocorrencia.`cod_lotacao_relator` | etce.lotacao.`cod` |
| `FK_pedido_recurso_sessao_ocorrencia_cod_sessao_sessao_cod` | etce.pedido_recurso_sessao_ocorrencia.`cod_sessao` | etce.sessao.`cod` |
| `FK_peso_tarefa_area` | etce.peso_tarefa.`cod_area` | etce.area.`cod` |
| `FK_peso_tarefa_tipo_processo` | etce.peso_tarefa.`cod_tipo_processo` | etce.tipo_processo.`cod` |
| `FK_pessoa_acao_agrupamento_acao_agrupamento` | etce.pessoa_acao_agrupamento.`id_acao_agrupamento` | conprocess.acao_agrupamento.`id` |
| `FK_pessoa_acao_agrupamento_pessoa` | etce.pessoa_acao_agrupamento.`cod_pessoa` | comum.pessoa.`cod` |
| `FK_pessoa_acao_agrupamento_protocolo` | etce.pessoa_acao_agrupamento.`cod_protocolo` | etce.protocolo.`cod` |
| `fk_posse_conselheiro_substituto_cod_relator_lotacao_cod` | etce.posse_conselheiro_substituto.`cod_relator` | etce.lotacao.`cod` |
| `fk_posse_conselheiro_substituto_cod_relator_substituto` | etce.posse_conselheiro_substituto.`cod_relator_substituto` | etce.lotacao.`cod` |
| `FK_processo_cod_competencia` | etce.processo.`cod_competencia` | comum.tipo_classificacao.`cod` |
| `FK_processo_lotacao` | etce.processo.`cod_lotacao` | etce.lotacao.`cod` |
| `FK_processo_modalidade` | etce.processo.`cod_modalidade` | etce.modalidade.`cod` |
| `FK_processo_protocolo` | etce.processo.`cod_protocolo` | etce.protocolo.`cod` |
| `FK_processo_tipo_classificacao` | etce.processo.`cod_situacao` | comum.tipo_classificacao.`cod` |
| `FK_processo_tipo_processo` | etce.processo.`cod_tipo_processo` | etce.tipo_processo.`cod` |
| `FK_processo_tramite` | etce.processo.`cod_tramite` | etce.guia.`cod` |
| `FK_processo_adiamento_pessoa` | etce.processo_adiamento.`cod_lotacao` | comum.pessoa.`cod` |
| `FK_processo_adiamento_protocolo` | etce.processo_adiamento.`cod_protocolo` | etce.protocolo.`cod` |
| `FK_processo_adiamento_tipo_classificacao` | etce.processo_adiamento.`cod_justificativa` | comum.tipo_classificacao.`cod` |
| `fk_processo_distribuicao_area` | etce.processo_distribuicao.`cod_area` | etce.area.`cod` |
| `fk_processo_distribuicao_funcionario` | etce.processo_distribuicao.`cod_funcionario` | etce.funcionario.`cod_pessoa` |
| `fk_processo_distribuicao_processo` | etce.processo_distribuicao.`cod_processo` | etce.processo.`cod` |
| `FK_processo_distribuicao_tipo_classificacao` | etce.processo_distribuicao.`cod_motivo_distribuicao` | comum.tipo_classificacao.`cod` |
| `fk_processo_externo_x_formatacao` | etce.processo_externo.`cod_formatacao` | comum.formatacao.`cod` |
| `fk_processo_externo_x_protocolo` | etce.processo_externo.`cod_protocolo` | etce.protocolo.`cod` |
| `fk_processo_externo_x_sistema_legado` | etce.processo_externo.`cod_sistema` | comum.sistema_legado.`cod` |
| `FK_PROCESSO_PUBLICACAO_X_PROTOCOLO` | etce.processo_publicacao.`COD_PROTOCOLO` | etce.protocolo.`cod` |
| `FK_PROCESSO_PUBLICACAO_X_PUBLICACAO` | etce.processo_publicacao.`COD_PUBLICACAO` | etce.publicacao.`COD` |
| `FK_processo_referencia_processo` | etce.processo_referencia.`cod_processo` | etce.processo.`cod` |
| `FK_processo_referencia_referencia` | etce.processo_referencia.`cod_referencia` | comum.referencia.`cod` |
| `FK_procuracao_pessoa` | etce.procuracao.`cod_funcionario` | comum.pessoa.`cod` |
| `FK_procuracao_processo` | etce.procuracao.`cod_processo` | etce.processo.`cod` |
| `FK_procuracao_advogado_pessoa_fisica` | etce.procuracao_advogado.`cod_advogado` | comum.pessoa_fisica.`cod_pessoa` |
| `FK_procuracao_advogado_procuracao` | etce.procuracao_advogado.`cod_procuracao` | etce.procuracao.`cod` |
| `FK_procuracao_interessado_interessado_processo` | etce.procuracao_interessado.`cod_interessado_processo` | etce.interessado_processo.`cod` |
| `FK_procuracao_interessado_procurador_interessado` | etce.procuracao_interessado.`cod_procurador_substabelecedor` | etce.procurador_interessado.`cod` |
| `FK_procuracao_interessado_tipo_classificacao` | etce.procuracao_interessado.`cod_tipo_documento` | comum.tipo_classificacao.`cod` |
| `FK_procurador_interessado_procuracao_interessado` | etce.procurador_interessado.`cod_procuracao_interessado` | etce.procuracao_interessado.`cod` |
| `FK_procurador_interessado_procuracao_interessado_renuncia` | etce.procurador_interessado.`cod_procuracao_interessado_renuncia` | etce.procuracao_interessado.`cod` |
| `FK_procurador_substabelecido_interessado_pessoa` | etce.procurador_interessado.`cod_pessoa` | comum.pessoa.`cod` |
| `FK_procurador_processo` | etce.procurador_processo.`cod_processo` | etce.processo.`cod` |
| `FK_procurador_processo_lotacao` | etce.procurador_processo.`cod_lotacao` | etce.lotacao.`cod` |
| `FK_projeto_desestatizacao_sorteio_lotacao1` | etce.projeto_desestatizacao_sorteio.`cod_lotacao1` | etce.lotacao.`cod` |
| `FK_projeto_desestatizacao_sorteio_lotacao2` | etce.projeto_desestatizacao_sorteio.`cod_lotacao2` | etce.lotacao.`cod` |
| `FK_projeto_desestatizacao_sorteio_lotacao3` | etce.projeto_desestatizacao_sorteio.`cod_lotacao3` | etce.lotacao.`cod` |
| `FK_projeto_desestatizacao_sorteio_lotacao4` | etce.projeto_desestatizacao_sorteio.`cod_lotacao4` | etce.lotacao.`cod` |
| `FK_projeto_desestatizacao_sorteio_pessoa` | etce.projeto_desestatizacao_sorteio.`id_usuario_sorteio` | comum.pessoa.`cod` |
| `FK_projeto_desestatizacao_sorteio_protocolo` | etce.projeto_desestatizacao_sorteio.`cod_protocolo` | etce.protocolo.`cod` |
| `FK_projeto_desestatizacao_sorteio_relator_processo` | etce.projeto_desestatizacao_sorteio.`id_relator` | etce.relator_processo.`sequencia` |
| `FK_protocolo_funcionario` | etce.protocolo.`cod_funcionario` | etce.funcionario.`cod_pessoa` |
| `fk_protocolo_processo_conprocess` | etce.protocolo.`cod_processo_conprocess` | conprocess.processo.`COD` |
| `FK_protocolo_responsavel` | etce.protocolo.`cod_responsavel_ug` | comum.responsavel.`cod` |
| `FK_protocolo_tipo_classificacao_meio_entrega` | etce.protocolo.`cod_tipo_meio_entrega` | comum.tipo_classificacao.`cod` |
| `FK_protocolo_tipo_classificacao_situacao` | etce.protocolo.`cod_situacao` | comum.tipo_classificacao.`cod` |
| `FK_protocolo_tipo_classificacao_tipo_entrada` | etce.protocolo.`cod_tipo_entrada` | comum.tipo_classificacao.`cod` |
| `FK_protocolo_tipo_documento` | etce.protocolo.`cod_tipo_documento` | etce.tipo_documento.`cod` |
| `FK_protocolo_unidade_gestora` | etce.protocolo.`cod_ug` | comum.unidade_gestora.`cod_pessoa` |
| `FK_protocolo_adiantamentos_protocolo` | etce.protocolo_adiantamentos.`cod_protocolo` | etce.protocolo.`cod` |
| `FK_protocolo_instrumentos_protocolo` | etce.protocolo_instrumentos.`cod_protocolo` | etce.protocolo.`cod` |
| `FK_protocolo_instrumentos_tipo_classificacao` | etce.protocolo_instrumentos.`cod_tipo_padrao_aditivo` | comum.tipo_classificacao.`cod` |
| `FK_protocolo_referencia_protocolo` | etce.protocolo_referencia.`cod_protocolo` | etce.protocolo.`cod` |
| `FK_protocolo_referencia_referencia` | etce.protocolo_referencia.`cod_referencia` | comum.referencia.`cod` |
| `FK_protocolo_requerimento_protocolo` | etce.protocolo_requerimento.`cod_protocolo` | etce.protocolo.`cod` |
| `FK_protocolo_requerimento_usuario` | etce.protocolo_requerimento.`id_usuario` | comum.pessoa.`cod` |
| `FK_protocolo_resposta_notificacao_cod_notificacao_notificacao_cod` | etce.protocolo_resposta_notificacao.`cod_notificacao` | etce.notificacao.`cod` |
| `FK_protocolo_resposta_notificacao_cod_protocolo_resposta_protocolo_cod` | etce.protocolo_resposta_notificacao.`cod_protocolo_resposta` | etce.protocolo.`cod` |
| `FK_protocolo_volume_funcionario` | etce.protocolo_volume.`cod_funcionario` | etce.funcionario.`cod_pessoa` |
| `FK_protocolo_volume_protocolo` | etce.protocolo_volume.`cod_protocolo` | etce.protocolo.`cod` |
| `FK_protocolos_movimentados_cod_protocolo_protocolo_cod` | etce.protocolos_movimentados_mesa.`cod_protocolo` | etce.protocolo.`cod` |
| `FK_protocolos_movimentados_visualizados_cod_protocolo_protocolo_cod` | etce.protocolos_movimentados_mesa_visualizado.`cod_protocolo` | etce.protocolo.`cod` |
| `FK_PUBLICACAO_X_TIPO_PUBLICACAO` | etce.publicacao.`COD_TIPO_PUBLICACAO` | etce.tipo_publicacao.`COD` |
| `FK_qualificacao_tipo_interessado_tipo_classificacao` | etce.qualificacao_tipo_interessado.`cod_tipo_interessado` | comum.tipo_classificacao.`cod` |
| `FK_qualificacao_tipo_interessado_tipo_classificacao1` | etce.qualificacao_tipo_interessado.`cod_tipo_qualificacao` | comum.tipo_classificacao.`cod` |
| `FK_recurso_processo` | etce.recurso.`cod_processo` | etce.processo.`cod` |
| `FK_recurso_processo_referente` | etce.recurso.`cod_processo_referente` | etce.processo.`cod` |
| `FK_recurso_documento_deliberacao` | etce.recurso_documento.`cod_ato_deliberacao` | etce.deliberacao.`cod_ato` |
| `FK_recurso_documento_pessoa` | etce.recurso_documento.`cod_pessoa` | comum.pessoa.`cod` |
| `FK_recurso_documento_protocolo` | etce.recurso_documento.`cod_protocolo` | etce.protocolo.`cod` |
| `FK_relacionamento_protocolo` | etce.relacionamento.`protocolo_origem` | etce.protocolo.`cod` |
| `FK_relacionamento_tipo_classificacao` | etce.relacionamento.`id_motivo` | comum.tipo_classificacao.`cod` |
| `fk_relator_contas_cod_relator_lotacao_cod` | etce.relator_contas.`cod_relator` | etce.lotacao.`cod` |
| `FK_relator_processo_lotacao` | etce.relator_processo.`cod_lotacao` | etce.lotacao.`cod` |
| `FK_relator_processo_processo` | etce.relator_processo.`cod_processo` | etce.processo.`cod` |
| `FK_relator_processo_origem_relator_processo` | etce.relator_processo_origem.`sequencia` | etce.relator_processo.`sequencia` |
| `FK_relator_processo_origem_tipo_classificacao` | etce.relator_processo_origem.`cod_origem` | comum.tipo_classificacao.`cod` |
| `fk_Resultado_Sessao_Resultado_Sessao_Status` | etce.Resultado_Sessao.`cod_status_sessao` | etce.Resultado_Sessao_Status.`cod` |
| `fk_Resultado_Sessao_Resultado_Sessao_Tipo` | etce.Resultado_Sessao.`cod_tipo_sessao` | etce.Resultado_Sessao_Tipo.`cod` |
| `fk_Resultado_Sessao_Arquivo_Digital_Pessoa` | etce.Resultado_Sessao_Arquivo_Digital.`cod_usuario_logado` | comum.pessoa.`cod` |
| `fk_Resultado_Sessao_Arquivo_Digital_Resultado_Sessao` | etce.Resultado_Sessao_Arquivo_Digital.`cod_sessao` | etce.Resultado_Sessao.`cod` |
| `fk_Resultado_Sessao_Ato_Arquivo_Digital` | etce.Resultado_Sessao_Ato.`cod_arquivo_digital` | etce.arquivo_digital.`cod` |
| `fk_Resultado_Sessao_Ato_Resultado_Sessao` | etce.Resultado_Sessao_Ato.`cod_sessao` | etce.Resultado_Sessao.`cod` |
| `fk_Resultado_Sessao_Ato_tipo_ato_sessao` | etce.Resultado_Sessao_Ato.`cod_tipo_ato` | etce.tipo_ato_sessao.`cod` |
| `FK_Resultado_Sessao_Diario_Oficial_Resultado_Sessao` | etce.Resultado_Sessao_Diario_Oficial.`cod_sessao` | etce.Resultado_Sessao.`cod` |
| `fk_Resultado_Sessao_Historico_Resultado_Sessao_Acao_Historico` | etce.Resultado_Sessao_Historico.`tp_acao` | etce.Resultado_Sessao_Acao_Historico.`tp_acao` |
| `FK_Resultado_Sessao_Item_cod_funcionario` | etce.Resultado_Sessao_Item.`cod_funcionario` | comum.pessoa.`cod` |
| `fk_Resultado_Sessao_Item_cod_protocolo` | etce.Resultado_Sessao_Item.`cod_protocolo` | etce.protocolo.`cod` |
| `fk_Resultado_Sessao_Item_cod_relator` | etce.Resultado_Sessao_Item.`cod_lotacao_relator` | etce.lotacao.`cod` |
| `fk_Resultado_Sessao_Item_cod_sessao` | etce.Resultado_Sessao_Item.`cod_sessao` | etce.Resultado_Sessao.`cod` |
| `FK_Resultado_Sessao_Item_Tipo_Classificacao` | etce.Resultado_Sessao_Item.`cod_motivo_inclusao_pauta` | comum.tipo_classificacao.`cod` |
| `FK_Resultado_Sessao_Item_Advogado_Resultado_Sessao_Item` | etce.Resultado_Sessao_Item_Advogado.`cod_sessao_item` | etce.Resultado_Sessao_Item.`cod` |
| `FK_Resultado_Sessao_Item_Julgamento_cod_julgamento` | etce.Resultado_Sessao_Item_Julgamento.`cod_julgamento` | comum.tipo_classificacao.`cod` |
| `FK_Resultado_Sessao_Item_Julgamento_Resultado_Sessao_Item` | etce.Resultado_Sessao_Item_Julgamento.`cod_sessao_item` | etce.Resultado_Sessao_Item.`cod` |
| `FK_Resultado_Sessao_Item_Julgamento_Resultado_Sessao_Tipo_Ocorrencia` | etce.Resultado_Sessao_Item_Julgamento.`cod_tipo_ocorrencia` | etce.Resultado_Sessao_Tipo_Ocorrencia.`COD` |
| `FK_Resultado_Sessao_Item_Julgamento_Resultado_Sessao_Tipo_Ocorrencia_Decisao` | etce.Resultado_Sessao_Item_Julgamento.`cod_opcao_nova_sessao` | etce.Resultado_Sessao_Tipo_Ocorrencia_Decisao.`COD` |
| `FK_Resultado_Sessao_Item_Julgamento_Resultado_Sessao_Tipo_Ocorrencia_Motivo` | etce.Resultado_Sessao_Item_Julgamento.`cod_motivo_ocorrencia` | etce.Resultado_Sessao_Tipo_Ocorrencia_Motivo.`COD` |
| `FK_Resultado_Sessao_Item_Julgamento_Instrumento_cod_instrumento` | etce.Resultado_Sessao_Item_Julgamento_Instrumento.`cod_instrumento` | etce.protocolo_instrumentos.`cod` |
| `FK_Resultado_Sessao_Item_Julgamento_Instrumento_cod_julgamento` | etce.Resultado_Sessao_Item_Julgamento_Instrumento.`cod_julgamento` | comum.tipo_classificacao.`cod` |
| `FK_Resultado_Sessao_Item_Julgamento_Instrumento_cod_sessao_item_julgamento` | etce.Resultado_Sessao_Item_Julgamento_Instrumento.`cod_sessao_item_julgamento` | etce.Resultado_Sessao_Item_Julgamento.`cod` |
| `fk_Resultado_Sessao_Item_Julgamento_Interessado_Resultado_Sessao_Item_Julgamento` | etce.Resultado_Sessao_Item_Julgamento_Interessado.`cod_sessao_item_julgamento` | etce.Resultado_Sessao_Item_Julgamento.`cod` |
| `fk_Resultado_Sessao_Item_Julgamento_Pessoa` | etce.Resultado_Sessao_Item_Julgamento_Interessado.`cod_pessoa` | comum.pessoa.`cod` |
| `FK_Resultado_Sessao_Item_Julgamento_Recurso_cod_julgamento` | etce.Resultado_Sessao_Item_Julgamento_Recurso.`cod_julgamento` | comum.tipo_classificacao.`cod` |
| `FK_Resultado_Sessao_Item_Julgamento_Recurso_cod_recurso` | etce.Resultado_Sessao_Item_Julgamento_Recurso.`cod_recurso` | etce.pedido_recurso.`cod` |
| `FK_Resultado_Sessao_Item_Julgamento_Recurso_cod_sessao_item_julgamento` | etce.Resultado_Sessao_Item_Julgamento_Recurso.`cod_sessao_item_julgamento` | etce.Resultado_Sessao_Item_Julgamento.`cod` |
| `fk_Resultado_Sessao_Item_Julgamento_Voto_Resultado_Sessao_Item_Julgamento` | etce.Resultado_Sessao_Item_Julgamento_Voto.`cod_sessao_item_julgamento` | etce.Resultado_Sessao_Item_Julgamento.`cod` |
| `fk_Resultado_Sessao_Item_Julgamento_Voto_Resultado_Sessao_Participante` | etce.Resultado_Sessao_Item_Julgamento_Voto.`cod_participante` | etce.Resultado_Sessao_Participante.`cod` |
| `FK_Resultado_Sessao_Item_Julgamento_Voto_tipo_classificacao` | etce.Resultado_Sessao_Item_Julgamento_Voto.`cod_parecer` | comum.tipo_classificacao.`cod` |
| `FK_Resultado_Sessao_Item_PlenarioVirtual_Julgamento_cod_julgamento` | etce.Resultado_Sessao_Item_PlenarioVirtual_Julgamento.`cod_julgamento` | comum.tipo_classificacao.`cod` |
| `FK_Resultado_Sessao_Item_PlenarioVirtual_Julgamento_Resultado_Sessao_Item` | etce.Resultado_Sessao_Item_PlenarioVirtual_Julgamento.`cod_sessao_item` | etce.Resultado_Sessao_Item.`cod` |
| `FK_Resultado_Sessao_Item_PlenarioVirtual_Julgamento_Resultado_Sessao_Tipo_Ocorrencia` | etce.Resultado_Sessao_Item_PlenarioVirtual_Julgamento.`cod_tipo_ocorrencia` | etce.Resultado_Sessao_Tipo_Ocorrencia.`COD` |
| `FK_Resultado_Sessao_Item_PlenarioVirtual_Julgamento_Resultado_Sessao_Tipo_Ocorrencia_Decisao` | etce.Resultado_Sessao_Item_PlenarioVirtual_Julgamento.`cod_opcao_nova_sessao` | etce.Resultado_Sessao_Tipo_Ocorrencia_Decisao.`COD` |
| `FK_Resultado_Sessao_Item_PlenarioVirtual_Julgamento_Resultado_Sessao_Tipo_Ocorrencia_Motivo` | etce.Resultado_Sessao_Item_PlenarioVirtual_Julgamento.`cod_motivo_ocorrencia` | etce.Resultado_Sessao_Tipo_Ocorrencia_Motivo.`COD` |
| `FK_Resultado_Sessao_Item_PlenarioVirtual_Julgamento_Voto_cod_funcionario` | etce.Resultado_Sessao_Item_PlenarioVirtual_Julgamento_Voto.`cod_funcionario` | comum.pessoa.`cod` |
| `fk_Resultado_Sessao_Item_PlenarioVirtual_Julgamento_Voto_Resultado_Sessao_Item_Julgamento` | etce.Resultado_Sessao_Item_PlenarioVirtual_Julgamento_Voto.`cod_sessao_item_PlenarioVirtual_julgamento` | etce.Resultado_Sessao_Item_PlenarioVirtual_Julgamento.`cod` |
| `fk_Resultado_Sessao_Item_PlenarioVirtual_Julgamento_Voto_Resultado_Sessao_Participante` | etce.Resultado_Sessao_Item_PlenarioVirtual_Julgamento_Voto.`cod_participante` | etce.Resultado_Sessao_Participante.`cod` |

