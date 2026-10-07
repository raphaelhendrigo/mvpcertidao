/* =============================================================================
   QUERIES DO MVP DE CERTIDOES (eTCM / TCM-SP) — DOSSIE COMENTADO PARA O DBA
   =============================================================================
   Autor    : Raphael Hendrigo (UTPA) — MVP de triagem preliminar de certidoes PJ
   Data     : 2026-07-14
   Ambiente : SQL Server 2022, servidor SQL2022-4, base REPLICADA "etcm"
              (somente leitura; autenticacao Windows; timeout de request 30s)
   Objetivo : registrar TODAS as consultas que a aplicacao executa (secao A) e
              as consultas exploratorias de saneamento (secao B), com a
              explicacao de negocio de cada uma, para alinharmos:
              (1) se as trilhas de tabelas/joins que estou usando sao as
                  OFICIAIS do eTCM ou se ha caminho melhor;
              (2) indices/estatisticas para as varreduras por nome;
              (3) a politica de atualizacao da replica;
              (4) a regra temporal (item mais importante, abaixo).

   -----------------------------------------------------------------------------
   REGRA TEMPORAL — LEIA PRIMEIRO (e o ponto central da conversa)
   -----------------------------------------------------------------------------
   A certidao "modalidade 2" certifica: "nao constam contas julgadas
   irregulares em processos transitados em julgado nos ULTIMOS OITO ANOS".

   Trabalho com DUAS datas com papeis diferentes — e importante nao misturar:

   1) JANELA MOVEL DE 8 ANOS (criterio de negocio da certidao)
      - inicio = data da consulta - 8 anos; fim = data da consulta;
      - e MOVEL: desloca-se todo dia com GETDATE(). A duracao (8 anos) vem do
        texto institucional da certidao e ainda esta em discussao juridica
        (pode mudar por ato normativo), por isso NAO esta gravada em pedra;
      - em SQL: data_fim_transito_julgado >= DATEADD(year, -8, GETDATE())
                AND data_fim_transito_julgado <= GETDATE().

   2) CORTE DE MIGRACAO — FIXO em '2016-08-19' (19/08/2016)
      - data da CARGA DE MIGRACAO dos sistemas antigos para o eTCM;
      - a base replicada so e COMPLETA a partir dela. Nao e criterio de
        certidao: e limite de COMPLETUDE. Antes dessa data, "nao achei
        registro" NAO prova "nao existe" (ausencia de evidencia != evidencia
        de ausencia);
      - consequencia: se algum dia o inicio da janela movel cair ANTES de
        19/08/2016 (nao e o caso hoje: hoje - 8 anos = 2018), a aplicacao
        BLOQUEIA a negativa automatica e manda para revisao manual.

   Padrao usado nos scripts da secao B:
       DECLARE @corte_migracao date     = '2016-08-19';
       DECLARE @inicio_janela  datetime = DATEADD(year, -8, GETDATE());
       IF @inicio_janela < @corte_migracao SET @inicio_janela = @corte_migracao;

   PERGUNTAS AO DBA SOBRE A REGRA TEMPORAL:
   Q1. Confirma que 19/08/2016 e a data exata da carga migrada dos legados?
       Existe registro tecnico (log de carga, tabela de controle) que eu possa
       citar como evidencia no documento de negocio?
   Q2. Julgamentos ANTERIORES a 19/08/2016 existem parcialmente na base?
       (hoje eu os trato como "ANTES_DA_MIGRACAO": rastreaveis se encontrados,
       mas sem valor probatorio de ausencia)
   Q3. data_fim_transito_julgado e preenchida por rotina ou manualmente?
       Ha casos legados em que ela ficou nula mesmo com transito ocorrido?

   -----------------------------------------------------------------------------
   CONVENCOES DE TODAS AS QUERIES
   -----------------------------------------------------------------------------
   - Parametrizacao: a aplicacao NUNCA concatena entrada de usuario; tudo vai
     por parametro (@cnpj, @nomeLike, @cp0..@cpN...). Nos exemplos abaixo eu
     converti os parametros em DECLAREs para rodar direto no SSMS.
   - TOP (N+1): usado como "detector de truncamento" — se voltar N+1 linhas,
     a aplicacao sabe que ha mais dados, marca a consulta como incompleta e
     BLOQUEIA a emissao automatica (nunca decide com dado truncado).
     Limites atuais: cadastros=200, vinculos=500, julgamentos=500.
   - COLLATE Latin1_General_CI_AI: usado nas comparacoes de nome para ignorar
     caixa e acento (a collation de coluna da base ja e CI; o AI e necessario
     para acento). PONTO DE ATENCAO: LIKE '%...%' com COLLATE nao usa indice —
     ver Q4 abaixo.
   - LGPD: nenhuma query grava nada; a aplicacao nao loga CNPJ completo nem
     nome (hash + mascara). A base etcm e tratada como somente leitura.

   PERGUNTAS AO DBA SOBRE INFRAESTRUTURA:
   Q4. Varredura por nome (LIKE '%termo%' em comum.pessoa.nome e
       comum.pessoa_juridica.razao_social): vale criar indice/coluna computada
       persistida com o nome normalizado (sem acento, uppercase) na REPLICA?
       Full-Text Search seria aceitavel aqui?
   Q5. Qual a periodicidade de atualizacao da replica etcm? (ja encontrei
       grupo de consolidacao criado no producao que nao existia na replica)
   Q6. A trilha de julgamento que uso (processo -> cod_protocolo ->
       Resultado_Sessao_Item -> Resultado_Sessao_Item_Julgamento ->
       comum.tipo_classificacao) e a trilha OFICIAL? Existe visao/tabela
       consolidada de "resultado final do processo" que eu deveria usar?
   Q7. comum.tConsolidacaoPessoa / tConsolidacaoPessoaItem /
       tStatusConsolidacaoPessoa sao as tabelas oficiais da "Consolidacao de
       Registros de Pessoas"? Qual a semantica exata de cada status
       (Rascunho/Solicitado/Aprovado/Processado)? O processamento reescreve
       etce.interessado_processo?
   ============================================================================= */



/* #############################################################################
   SECAO A — QUERIES DE PRODUCAO (executadas pela aplicacao a cada consulta)
   ############################################################################# */

/* -----------------------------------------------------------------------------
   A1. BUSCA DE CADASTROS por CNPJ e/ou NOME (funcao getCnpjCadastro)
   -----------------------------------------------------------------------------
   O QUE FAZ : resolve as "chaves de busca" (CNPJ e/ou nome/razao social) para
               uma lista de cod_pessoa. E a PRIMEIRA query de toda consulta;
               todas as demais recebem a lista de cod_pessoa resolvida aqui.
   POR QUE   : cadastros legados "nao validados" nao tem CNPJ preenchido
               (caso real Fundacao Dorina Nowill: 6 processos por CNPJ vs 37
               por CNPJ+nome). Buscar so por CNPJ perde processos.
   DETALHES  :
   - raiz em comum.pessoa com LEFT JOIN comum.pessoa_juridica: ha PJs migradas
     com pessoa.cod_tipo = 27 ("Fisica") e linha em comum.pessoa_fisica com
     cpf NULL (lixo de migracao) — por isso a exclusao de homonimos pessoa
     fisica so descarta quem tem CPF PREENCHIDO;
   - o CNPJ na base esta sujo (pontuacao, espacos): normalizo com REPLACEs no
     WHERE — candidato obvio a coluna computada persistida (ver Q4);
   - a aplicacao tambem gera variantes controladas de grafia por dicionario de
     abreviacoes ("PARA" <-> "P/", LTDA, CIA, FUND...) — cada variante entra
     como um LIKE @nvlN adicional identico ao @nomeLike abaixo;
   - ha ainda o modo "termos" (E/OU/Exceto), que replica a busca do sistema
     legado: cada termo vira um LIKE proprio combinado com AND/OR e NOT.
   ---------------------------------------------------------------------------- */
DECLARE @cnpj     varchar(14)  = '';                              -- so digitos ('' desativa o criterio); CNPJ do caso-controle na evidencia restrita
DECLARE @nomeLike varchar(300) = '%FUNDACAO DORINA NOWILL%';      -- '' desativa o criterio

SELECT DISTINCT TOP (201)                                          -- 200 + 1 (detector de truncamento)
  pe.cod                        AS codPessoa,
  CONVERT(varchar(20), pj.cnpj) AS cnpj,
  pe.nome                       AS nome,
  CASE WHEN (@cnpj <> '' AND REPLACE(REPLACE(REPLACE(REPLACE(CONVERT(varchar(30), pj.cnpj), '.', ''), '/', ''), '-', ''), ' ', '') = @cnpj)
       THEN 1 ELSE 0 END        AS matchPorCnpj,
  CASE WHEN (@nomeLike <> '' AND (UPPER(pe.nome COLLATE Latin1_General_CI_AI) LIKE @nomeLike ESCAPE '\'
         OR UPPER(pj.razao_social COLLATE Latin1_General_CI_AI) LIKE @nomeLike ESCAPE '\')
         AND NOT EXISTS (SELECT 1 FROM comum.pessoa_fisica pf WHERE pf.cod_pessoa = pe.cod AND pf.cpf IS NOT NULL))
       THEN 1 ELSE 0 END        AS matchPorNome
FROM comum.pessoa pe
LEFT JOIN comum.pessoa_juridica pj
  ON pj.cod_pessoa = pe.cod
WHERE (@cnpj <> '' AND REPLACE(REPLACE(REPLACE(REPLACE(CONVERT(varchar(30), pj.cnpj), '.', ''), '/', ''), '-', ''), ' ', '') = @cnpj)
   OR (@nomeLike <> '' AND (UPPER(pe.nome COLLATE Latin1_General_CI_AI) LIKE @nomeLike ESCAPE '\'
        OR UPPER(pj.razao_social COLLATE Latin1_General_CI_AI) LIKE @nomeLike ESCAPE '\')
        AND NOT EXISTS (SELECT 1 FROM comum.pessoa_fisica pf WHERE pf.cod_pessoa = pe.cod AND pf.cpf IS NOT NULL))
ORDER BY pe.cod;



/* -----------------------------------------------------------------------------
   A2. EXPANSAO VIA CONSOLIDACAO DE REGISTROS DE PESSOAS (pessoaConsolidationRepository)
   -----------------------------------------------------------------------------
   O QUE FAZ : dado o conjunto de cod_pessoa encontrado em A1, descobre se
               algum deles participa de grupo de consolidacao (como principal
               ou substituido) e devolve TODOS os cod_pessoa do grupo.
   POR QUE   : o eTCM tem a rotina "Consolidacao de Registros de Pessoas"
               (tela Consolidacao_Cod_Pessoa.aspx) que agrupa cadastros
               duplicados; sem essa expansao a busca perde processos ligados
               aos cadastros substituidos.
   DETALHES  : os nomes de tabela/coluna sao DESCOBERTOS em runtime via
               INFORMATION_SCHEMA (query A2a) e validados por whitelist
               ^[A-Za-z0-9_]+$ antes de entrar no SQL (A2b) — na replica hoje
               resolvem para comum.tConsolidacaoPessoa (cabecalho),
               comum.tConsolidacaoPessoaItem (itens) e
               comum.tStatusConsolidacaoPessoa (dominio de status).
   PONTO Q7  : preciso da semantica oficial dos status e do efeito do
               "processamento" sobre etce.interessado_processo.
   ---------------------------------------------------------------------------- */

-- A2a. Descoberta por metadados (roda 1x e fica em cache na aplicacao):
SELECT TOP (501)
  c.TABLE_SCHEMA AS tableSchema,
  c.TABLE_NAME   AS tableName,
  c.COLUMN_NAME  AS columnName
FROM INFORMATION_SCHEMA.COLUMNS c
WHERE LOWER(c.TABLE_NAME) LIKE '%consolida%'
ORDER BY c.TABLE_SCHEMA, c.TABLE_NAME, c.ORDINAL_POSITION;

-- A2b. Expansao dos grupos (exemplo com 2 cod_pessoa de entrada):
DECLARE @cp0 int = 328057;
DECLARE @cp1 int = 445021;

WITH pessoa AS (SELECT codPessoa FROM (VALUES (@cp0), (@cp1)) AS v(codPessoa)),
grupos AS (
  SELECT DISTINCT
    h.[cod]                  AS codConsolidacao,
    h.[cod_pessoa_principal] AS codPessoaPrincipal,
    CONVERT(varchar(80), st.[descricao]) AS statusConsolidacao
  FROM comum.tConsolidacaoPessoa h
  LEFT JOIN comum.tStatusConsolidacaoPessoa st ON st.[cod] = h.[cod_status]
  LEFT JOIN comum.tConsolidacaoPessoaItem i    ON i.[cod_ConsolidacaoPessoa] = h.[cod]
  WHERE h.[cod_pessoa_principal] IN (SELECT codPessoa FROM pessoa)
     OR i.[cod_pessoa_substituido] IN (SELECT codPessoa FROM pessoa)
)
SELECT DISTINCT TOP (501)
  g.codConsolidacao,
  g.codPessoaPrincipal,
  g.statusConsolidacao,
  i.[cod_pessoa_substituido] AS codPessoaItem
FROM grupos g
LEFT JOIN comum.tConsolidacaoPessoaItem i
  ON i.[cod_ConsolidacaoPessoa] = g.codConsolidacao
ORDER BY g.codConsolidacao;



/* -----------------------------------------------------------------------------
   A3. CADASTROS POR LISTA DE cod_pessoa (funcao getCadastroByCodPessoas)
   -----------------------------------------------------------------------------
   O QUE FAZ : carrega nome/CNPJ dos cod_pessoa adicionais que vieram da
               consolidacao (A2), para exibi-los na trilha de explicabilidade.
   DETALHES  : a lista entra por VALUES parametrizado — evitei repetir a
               varredura de A1 em cada CTE porque a versao com CTE repetido
               estourava o timeout de 30s na base real.
   ---------------------------------------------------------------------------- */
-- (reaproveita @cp0/@cp1 declarados acima)
WITH pessoa AS (SELECT codPessoa FROM (VALUES (@cp0), (@cp1)) AS v(codPessoa))
SELECT DISTINCT TOP (201)
  pe.cod                        AS codPessoa,
  CONVERT(varchar(20), pj.cnpj) AS cnpj,
  pe.nome                       AS nome
FROM pessoa p
INNER JOIN comum.pessoa pe    ON pe.cod = p.codPessoa
LEFT JOIN comum.pessoa_juridica pj ON pj.cod_pessoa = pe.cod
ORDER BY pe.cod;



/* -----------------------------------------------------------------------------
   A4. VINCULOS PROCESSUAIS (funcao getCnpjProcessLinks)
   -----------------------------------------------------------------------------
   O QUE FAZ : lista os processos em que os cod_pessoa figuram como
               interessados, com tipo de processo, situacao e qualificacao.
   POR QUE   : e a base da certidao "modalidade 1" ("nao ha processo autuado
               tendo como interessada a requerente") e o universo sobre o qual
               a modalidade 2 avalia julgamentos.
   PONTO     : uso etce.interessado_processo como fonte da relacao
               pessoa x processo — confirmar se ha outra tabela de vinculo
               (ex.: partes/advogados/responsaveis) que a rotina oficial da
               UTPA tambem consulta.
   ---------------------------------------------------------------------------- */
WITH pessoa AS (SELECT codPessoa FROM (VALUES (@cp0), (@cp1)) AS v(codPessoa))
SELECT DISTINCT TOP (501)
  pe.codPessoa            AS codPessoa,
  p.cod                   AS codProcesso,
  p.numero                AS processoNumero,
  p.ano                   AS processoAno,
  p.cod_protocolo         AS codProtocolo,
  p.cod_tipo_processo     AS codTipoProcesso,
  tp.sigla                AS tipoProcessoSigla,
  tp.nome                 AS tipoProcessoNome,
  p.cod_situacao          AS codSituacao,
  ip.cod_tipo_interessado AS codTipoInteressado,
  ti.descricao            AS tipoInteressadoDescricao,
  ip.cod_tipo_qualificacao AS codTipoQualificacao,
  tq.descricao            AS tipoQualificacaoDescricao
FROM pessoa pe
INNER JOIN etce.interessado_processo ip ON ip.cod_pessoa = pe.codPessoa
INNER JOIN etce.processo p              ON p.cod = ip.cod_processo
LEFT JOIN etce.tipo_processo tp         ON tp.cod = p.cod_tipo_processo
LEFT JOIN comum.tipo_classificacao ti   ON ti.cod = ip.cod_tipo_interessado
LEFT JOIN comum.tipo_classificacao tq   ON tq.cod = ip.cod_tipo_qualificacao
ORDER BY p.cod DESC;



/* -----------------------------------------------------------------------------
   A5. JULGAMENTOS E TRANSITO EM JULGADO (funcao getCnpjJudgments)
   -----------------------------------------------------------------------------
   O QUE FAZ : para cada processo vinculado, traz os julgamentos e as datas de
               decisao/inicio/fim do transito em julgado.
   POR QUE   : data_fim_transito_julgado e O CAMPO DECISIVO da modalidade 2 —
               a Coordenadoria Processual classificou os processos do caso
               real 006520/2026 exatamente por essa data. A regra da janela
               movel de 8 anos e aplicada sobre esse campo NA APLICACAO
               (nao no SQL), para manter os julgamentos fora da janela
               RASTREAVEIS (fora da janela != inexistente).
   TRILHA    : processo.cod_protocolo -> Resultado_Sessao_Item.cod_protocolo;
               Resultado_Sessao_Item_Julgamento.cod_sessao_item -> rsi.cod;
               rsij.cod_julgamento -> comum.tipo_classificacao.cod (texto).
               CONFIRMAR (Q6) se esta e a trilha oficial e se pega TODOS os
               tipos de decisao (sessao virtual, monocratica, embargos...).
   ---------------------------------------------------------------------------- */
WITH pessoa AS (SELECT codPessoa FROM (VALUES (@cp0), (@cp1)) AS v(codPessoa))
SELECT DISTINCT TOP (501)
  p.cod              AS codProcesso,
  p.cod_protocolo    AS codProtocolo,
  rsi.cod            AS codSessaoItem,
  rsij.cod_julgamento AS codJulgamento,
  tc.descricao       AS julgamentoDescricao,
  CONVERT(varchar(30), rsij.data_decisao, 126)                 AS dataDecisao,
  CONVERT(varchar(30), rsij.data_inicio_transito_julgado, 126) AS dataInicioTransitoJulgado,
  CONVERT(varchar(30), rsij.data_fim_transito_julgado, 126)    AS dataFimTransitoJulgado
FROM pessoa pe
INNER JOIN etce.interessado_processo ip ON ip.cod_pessoa = pe.codPessoa
INNER JOIN etce.processo p              ON p.cod = ip.cod_processo
LEFT JOIN etce.Resultado_Sessao_Item rsi ON rsi.cod_protocolo = p.cod_protocolo
LEFT JOIN etce.Resultado_Sessao_Item_Julgamento rsij ON rsij.cod_sessao_item = rsi.cod
LEFT JOIN comum.tipo_classificacao tc   ON tc.cod = rsij.cod_julgamento
WHERE rsij.cod IS NOT NULL OR tc.cod IS NOT NULL
ORDER BY p.cod DESC;



/* -----------------------------------------------------------------------------
   A6. FATOS AGREGADOS DE DECISAO (funcao getCnpjDecisionFacts)
   -----------------------------------------------------------------------------
   O QUE FAZ : num unico round-trip, calcula os contadores que alimentam a
               regra de classificacao (total de processos, julgamentos,
               alertas com/sem transito, ambiguos, favoraveis, processos sem
               julgamento e perfis institucionais/indefinidos).
   POR QUE   : a decisao automatica exige numeros consistentes entre si (mesma
               foto da base); agregar em uma query evita corrida entre
               consultas.
   DICIONARIO: os LIKEs de texto vem de um dicionario VERSIONADO na aplicacao
               (versao 2026.07.02-dic-1), pendente de homologacao juridica:
               - alerta_forte: '%IRREGULAR%', '%MULTA%'
               - ambiguo    : '%SEM CLASSIFICACAO%', '%OUTROS%',
                              '%DETERMINACAO%', '%PRESCRICAO%', '%RECURSO NEGADO%'
               - favoravel  : '%APROVAD%', '%ACOLHID%', '%IMPROCEDENTE%',
                              '%/IMPROC%', '%PREJUDICADA%'
               Termo desconhecido = tratado como ambiguo (conservador).
   PONTO     : os termos sao PROXY textual sobre comum.tipo_classificacao.
               Existe codificacao estruturada do resultado do julgamento
               (dominio fechado) que dispense o LIKE?
   ---------------------------------------------------------------------------- */
WITH pessoa AS (SELECT codPessoa FROM (VALUES (@cp0), (@cp1)) AS v(codPessoa)),
links AS (
  SELECT DISTINCT
    pe.codPessoa,
    p.cod           AS codProcesso,
    p.cod_protocolo AS codProtocolo,
    UPPER(ISNULL(tp.nome, '') COLLATE Latin1_General_CI_AI)      AS tipoProcesso,
    UPPER(ISNULL(ti.descricao, '') COLLATE Latin1_General_CI_AI) AS tipoInteressado,
    UPPER(ISNULL(tq.descricao, '') COLLATE Latin1_General_CI_AI) AS tipoQualificacao
  FROM pessoa pe
  INNER JOIN etce.interessado_processo ip ON ip.cod_pessoa = pe.codPessoa
  INNER JOIN etce.processo p              ON p.cod = ip.cod_processo
  LEFT JOIN etce.tipo_processo tp         ON tp.cod = p.cod_tipo_processo
  LEFT JOIN comum.tipo_classificacao ti   ON ti.cod = ip.cod_tipo_interessado
  LEFT JOIN comum.tipo_classificacao tq   ON tq.cod = ip.cod_tipo_qualificacao
),
julgamentos AS (
  SELECT DISTINCT
    l.codProcesso,
    UPPER(ISNULL(tc.descricao, '') COLLATE Latin1_General_CI_AI) AS julgamento,
    rsij.data_fim_transito_julgado AS dataFimTransitoJulgado
  FROM links l
  LEFT JOIN etce.Resultado_Sessao_Item rsi             ON rsi.cod_protocolo = l.codProtocolo
  LEFT JOIN etce.Resultado_Sessao_Item_Julgamento rsij ON rsij.cod_sessao_item = rsi.cod
  LEFT JOIN comum.tipo_classificacao tc                ON tc.cod = rsij.cod_julgamento
  WHERE rsij.cod IS NOT NULL OR tc.cod IS NOT NULL
),
julgamento_por_processo AS (
  SELECT codProcesso, COUNT(*) AS totalJulgamentos
  FROM julgamentos
  GROUP BY codProcesso
)
SELECT
  (SELECT COUNT(DISTINCT codPessoa)   FROM pessoa)      AS totalCodPessoa,
  (SELECT COUNT(DISTINCT codProcesso) FROM links)       AS totalProcessos,
  (SELECT COUNT(*) FROM julgamentos WHERE julgamento <> '') AS totalJulgamentos,
  (SELECT COUNT(DISTINCT codProcesso) FROM julgamentos
    WHERE (julgamento LIKE '%IRREGULAR%' OR julgamento LIKE '%MULTA%')
      AND dataFimTransitoJulgado IS NOT NULL)           AS totalAlertasComTransito,
  (SELECT COUNT(DISTINCT codProcesso) FROM julgamentos
    WHERE (julgamento LIKE '%IRREGULAR%' OR julgamento LIKE '%MULTA%')
      AND dataFimTransitoJulgado IS NULL)               AS totalAlertasSemTransito,
  (SELECT COUNT(DISTINCT codProcesso) FROM julgamentos
    WHERE julgamento LIKE '%SEM CLASSIFICACAO%' OR julgamento LIKE '%OUTROS%'
       OR julgamento LIKE '%DETERMINACAO%' OR julgamento LIKE '%PRESCRICAO%'
       OR julgamento LIKE '%RECURSO NEGADO%')           AS totalJulgamentosAmbiguos,
  (SELECT COUNT(DISTINCT codProcesso) FROM julgamentos
    WHERE dataFimTransitoJulgado IS NOT NULL
      AND (julgamento LIKE '%APROVAD%' OR julgamento LIKE '%ACOLHID%'
        OR julgamento LIKE '%IMPROCEDENTE%' OR julgamento LIKE '%/IMPROC%'
        OR julgamento LIKE '%PREJUDICADA%'))            AS totalFavoraveisComTransito,
  (SELECT COUNT(DISTINCT l.codProcesso) FROM links l
    LEFT JOIN julgamento_por_processo jp ON jp.codProcesso = l.codProcesso
    WHERE jp.codProcesso IS NULL)                       AS totalProcessosSemJulgamento;

/* Observacao A6: a query de producao calcula ainda flags de perfil do vinculo
   (CONTRATADO/RESPONSAVEL/CONSORCIADO/UNIDADE/ORGAO EXTERNO/INDEFINIDO e
   tipos previdenciarios '%PREVID%','%PESSOAL%','%APOSENT%','%PENSAO%','%ADMI%')
   sobre tipoInteressado/tipoQualificacao/tipoProcesso — mesmos LIKEs, mesma
   necessidade de dicionario oficial (Q6/Q7 do checklist de reuniao). */



/* -----------------------------------------------------------------------------
   A7. EVIDENCIAS CRITICAS PARA O REVISOR HUMANO (funcao getCnpjCriticalEvidence)
   -----------------------------------------------------------------------------
   O QUE FAZ : monta a lista de "por que este caso precisa de revisao": ate
               100 alertas fortes (com/sem transito), 50 julgamentos ambiguos
               e 10 vinculos com perfil institucional/indefinido, com processo
               e protocolo para conferencia no eTCM.
   POR QUE   : o MVP NUNCA emite certidao automatica em caso com alerta; esta
               query e o que o validador humano ve para decidir.
   ESTRUTURA : mesmas CTEs de A6 (links/julgamentos) + tres blocos UNION ALL
               com severidade/motivo/acao — omiti aqui por brevidade; o SQL
               integral esta em src/server/domain/repositories/cnpjRepository.ts
               (funcao getCnpjCriticalEvidence).
   ---------------------------------------------------------------------------- */



/* -----------------------------------------------------------------------------
   A8. METRICAS DE PROFILING DO SANEAMENTO (saneamentoRepository.profileMetrics)
   -----------------------------------------------------------------------------
   O QUE FAZ : painel de volumetria da base para a frente de saneamento:
               totais de pessoas/PJ/PF, CPFs nulos, CNPJs ausentes, processos,
               vinculos, julgamentos, julgamentos com transito e alertas
               dentro da janela de 8 anos.
   REGRA     : @corte = inicio EFETIVO da janela (DATEADD(year,-8,GETDATE()),
               nunca anterior a '2016-08-19'); @agora descarta transito com
               data futura (inconsistencia de dado que ja encontrei na base).
   ---------------------------------------------------------------------------- */
DECLARE @corte datetime2 = CASE WHEN DATEADD(year, -8, GETDATE()) < '2016-08-19'
                                THEN '2016-08-19' ELSE DATEADD(year, -8, GETDATE()) END;
DECLARE @agora datetime2 = GETDATE();

SELECT
  (SELECT COUNT_BIG(*) FROM comum.pessoa)           AS pessoasTotal,
  (SELECT COUNT_BIG(*) FROM comum.pessoa_juridica)  AS pessoasJuridicasTotal,
  (SELECT COUNT_BIG(*) FROM comum.pessoa_fisica)    AS pessoasFisicasTotal,
  (SELECT COUNT_BIG(*) FROM comum.pessoa_fisica pf WHERE pf.cpf IS NULL) AS pfComCpfNulo,
  (SELECT COUNT_BIG(*) FROM comum.pessoa_juridica pj
    WHERE pj.cnpj IS NULL OR LTRIM(RTRIM(CONVERT(varchar(20), pj.cnpj))) = '') AS pjComCnpjAusente,
  (SELECT COUNT_BIG(*) FROM etce.processo)              AS processosTotal,
  (SELECT COUNT_BIG(*) FROM etce.interessado_processo)  AS vinculosTotal,
  (SELECT COUNT_BIG(*) FROM etce.Resultado_Sessao_Item_Julgamento) AS julgamentosTotal,
  (SELECT COUNT_BIG(*) FROM etce.Resultado_Sessao_Item_Julgamento rsij
    WHERE rsij.data_fim_transito_julgado IS NOT NULL)   AS julgamentosComTransito,
  (SELECT COUNT_BIG(*) FROM etce.Resultado_Sessao_Item_Julgamento rsij
    INNER JOIN comum.tipo_classificacao tc ON tc.cod = rsij.cod_julgamento
    WHERE (UPPER(tc.descricao) COLLATE Latin1_General_CI_AI LIKE '%IRREGULAR%'
        OR UPPER(tc.descricao) COLLATE Latin1_General_CI_AI LIKE '%MULTA%')
      AND rsij.data_fim_transito_julgado >= @corte
      AND rsij.data_fim_transito_julgado <= @agora)     AS alertasTransitoJanela8Anos;



/* -----------------------------------------------------------------------------
   A9. DESCOBERTA DE FONTES FINANCEIRAS COMPLEMENTARES (financeiroRepository)
   -----------------------------------------------------------------------------
   O QUE FAZ : localiza, por INFORMATION_SCHEMA, tabelas candidatas a fonte de
               pendencia financeira (SIS.Divida*, SIS.Certidao, etce.multa[s])
               e monta SELECTs apenas com colunas CONFIRMADAS nos metadados
               (whitelist de identificadores; nunca assume nome de coluna).
   POR QUE   : "multa paga ou nao", "debito quitado", certidoes anteriores —
               perguntas do questionario juridico ainda SEM regra validada;
               por enquanto essas fontes entram como INFORMATIVAS (nunca
               bloqueiam sozinhas).
   ---------------------------------------------------------------------------- */
SELECT TABLE_SCHEMA AS tableSchema, TABLE_NAME AS tableName, COLUMN_NAME AS columnName
FROM INFORMATION_SCHEMA.COLUMNS
WHERE (LOWER(TABLE_NAME) LIKE '%divida%'
    OR LOWER(TABLE_NAME) LIKE '%certidao%'
    OR LOWER(TABLE_NAME) LIKE '%multa%')
ORDER BY TABLE_SCHEMA, TABLE_NAME, ORDINAL_POSITION;

/* O SELECT por fonte e montado dinamicamente no formato:
     SELECT TOP (50) t.<colunas confirmadas>
     FROM [<schema>].[<tabela>] t
     WHERE <coluna de documento normalizada> = @cnpj
   sempre parametrizado e somente com identificadores verificados. */



/* #############################################################################
   SECAO B — SCRIPTS EXPLORATORIOS DE SANEAMENTO (scripts/saneamento/*.sql)
   Rodados sob demanda (não pela aplicacao) para dimensionar a base e preparar
   as decisoes de saneamento. Todos somente leitura; saidas agregadas/mascaradas.
   ############################################################################# */



/* =============================================================================
   >>> SCRIPT: scripts/saneamento/01_perfil_cadastro_pj.sql
   (cabecalho OBJETIVO/ESCOPO/LIMITES/SEGURANCA no proprio script)
   ============================================================================= */

/* =============================================================================
   01_perfil_cadastro_pj.sql
   OBJETIVO : Perfil geral do cadastro de pessoas na base clonada etcm:
              distribuicao por tipo, presenca em pessoa_juridica/pessoa_fisica,
              CPF nulo (apenas contagem — conteudo de CPF NUNCA e lido).
   ESCOPO   : comum.pessoa, comum.pessoa_juridica, comum.pessoa_fisica,
              comum.tipo_classificacao. Somente agregacoes.
   LIMITES  : nomes de tabelas/colunas sao hipotese tecnica (doc 02); validar
              com DBA. Executar em janela combinada — varre tabelas inteiras.
   SEGURANCA: somente leitura; sem SELECT *; nenhum dado identificavel na saida.
   ============================================================================= */

WITH base AS (
  SELECT
    pe.cod            AS cod_pessoa,
    pe.cod_tipo       AS cod_tipo,
    CASE WHEN pj.cod_pessoa IS NOT NULL THEN 1 ELSE 0 END AS tem_pj,
    CASE WHEN pf.cod_pessoa IS NOT NULL THEN 1 ELSE 0 END AS tem_pf,
    CASE WHEN pf.cod_pessoa IS NOT NULL AND pf.cpf IS NULL THEN 1 ELSE 0 END AS pf_cpf_nulo,
    CASE WHEN pj.cnpj IS NULL OR LTRIM(RTRIM(CONVERT(varchar(20), pj.cnpj))) = '' THEN 1 ELSE 0 END AS pj_cnpj_vazio
  FROM comum.pessoa pe
  LEFT JOIN comum.pessoa_juridica pj ON pj.cod_pessoa = pe.cod
  LEFT JOIN comum.pessoa_fisica  pf ON pf.cod_pessoa = pe.cod
)
SELECT
  b.cod_tipo,
  tc.descricao                                   AS tipo_descricao,
  COUNT(*)                                       AS total_pessoas,
  SUM(b.tem_pj)                                  AS com_pessoa_juridica,
  SUM(b.tem_pf)                                  AS com_pessoa_fisica,
  SUM(b.pf_cpf_nulo)                             AS pf_com_cpf_nulo,
  SUM(CASE WHEN b.tem_pj = 1 AND b.pj_cnpj_vazio = 1 THEN 1 ELSE 0 END) AS pj_com_cnpj_vazio,
  SUM(CASE WHEN b.tem_pj = 0 AND b.tem_pf = 0 THEN 1 ELSE 0 END)        AS sem_extensao_pf_pj
FROM base b
LEFT JOIN comum.tipo_classificacao tc ON tc.cod = b.cod_tipo
GROUP BY b.cod_tipo, tc.descricao
ORDER BY total_pessoas DESC;


/* =============================================================================
   >>> SCRIPT: scripts/saneamento/02_qualidade_cnpj.sql
   (cabecalho OBJETIVO/ESCOPO/LIMITES/SEGURANCA no proprio script)
   ============================================================================= */

/* =============================================================================
   02_qualidade_cnpj.sql
   OBJETIVO : Medir a qualidade do campo cnpj em comum.pessoa_juridica:
              nulo/vazio, tamanho apos normalizacao, caracteres nao numericos,
              digitos todos iguais (invalido classico).
   ESCOPO   : comum.pessoa_juridica. Somente agregacoes; amostra mascarada.
   LIMITES  : a validacao completa de digito verificador (DV mod 11) e feita
              no pipeline TypeScript (isValidCnpj); aqui apenas checagens
              estruturais possiveis em SQL puro.
   SEGURANCA: somente leitura; CNPJ aparece APENAS mascarado (2 primeiros e
              2 ultimos digitos) e so na amostra final limitada por TOP.
   ============================================================================= */

WITH norm AS (
  SELECT
    pj.cod_pessoa,
    REPLACE(REPLACE(REPLACE(LTRIM(RTRIM(CONVERT(varchar(20), pj.cnpj))), '.', ''), '/', ''), '-', '') AS cnpj_norm
  FROM comum.pessoa_juridica pj
),
classific AS (
  SELECT
    cod_pessoa,
    cnpj_norm,
    CASE
      WHEN cnpj_norm IS NULL OR cnpj_norm = '' THEN 'CNPJ_AUSENTE'
      WHEN cnpj_norm LIKE '%[^0-9]%'           THEN 'CNPJ_NAO_NUMERICO'
      WHEN LEN(cnpj_norm) <> 14                THEN 'CNPJ_TAMANHO_INVALIDO'
      WHEN cnpj_norm = REPLICATE(LEFT(cnpj_norm, 1), 14) THEN 'CNPJ_DIGITOS_REPETIDOS'
      ELSE 'CNPJ_ESTRUTURA_OK'
    END AS classe_estrutural
  FROM norm
)
SELECT classe_estrutural, COUNT(*) AS total
FROM classific
GROUP BY classe_estrutural
ORDER BY total DESC;

/* Amostra mascarada dos problemas estruturais (para conferencia manual) */
WITH norm AS (
  SELECT
    pj.cod_pessoa,
    REPLACE(REPLACE(REPLACE(LTRIM(RTRIM(CONVERT(varchar(20), pj.cnpj))), '.', ''), '/', ''), '-', '') AS cnpj_norm
  FROM comum.pessoa_juridica pj
)
SELECT TOP (50)
  n.cod_pessoa,
  CASE
    WHEN n.cnpj_norm IS NULL OR n.cnpj_norm = '' THEN '(vazio)'
    WHEN LEN(n.cnpj_norm) >= 4
      THEN LEFT(n.cnpj_norm, 2) + '.***.***/****-' + RIGHT(n.cnpj_norm, 2)
    ELSE '(mascara indisponivel)'
  END AS cnpj_mascarado,
  LEN(ISNULL(n.cnpj_norm, '')) AS tamanho_normalizado
FROM norm n
WHERE n.cnpj_norm IS NULL OR n.cnpj_norm = ''
   OR n.cnpj_norm LIKE '%[^0-9]%'
   OR LEN(n.cnpj_norm) <> 14
ORDER BY n.cod_pessoa;


/* =============================================================================
   >>> SCRIPT: scripts/saneamento/03_duplicidade_cnpj_cod_pessoa.sql
   (cabecalho OBJETIVO/ESCOPO/LIMITES/SEGURANCA no proprio script)
   ============================================================================= */

/* =============================================================================
   03_duplicidade_cnpj_cod_pessoa.sql
   OBJETIVO : Detectar (a) CNPJs normalizados associados a mais de um
              cod_pessoa e (b) CNPJs com nomes/razoes sociais divergentes —
              insumo das classes MULTIPLOS_COD_PESSOA_MESMO_CNPJ e
              MULTIPLOS_NOMES_MESMO_CNPJ.
   ESCOPO   : comum.pessoa_juridica + comum.pessoa. Agregacoes + amostra TOP.
   LIMITES  : nomes divergentes usam comparacao normalizada simples (UPPER +
              espacos colapsados no pipeline); aqui aproximamos com UPPER/TRIM.
   SEGURANCA: somente leitura; CNPJ apenas mascarado; nome apenas em contagem
              (nenhum nome completo na saida).
   ============================================================================= */

WITH norm AS (
  SELECT
    pj.cod_pessoa,
    REPLACE(REPLACE(REPLACE(LTRIM(RTRIM(CONVERT(varchar(20), pj.cnpj))), '.', ''), '/', ''), '-', '') AS cnpj_norm,
    UPPER(LTRIM(RTRIM(ISNULL(pe.nome, '')))) COLLATE Latin1_General_CI_AI AS nome_norm
  FROM comum.pessoa_juridica pj
  LEFT JOIN comum.pessoa pe ON pe.cod = pj.cod_pessoa
  WHERE pj.cnpj IS NOT NULL
    AND LTRIM(RTRIM(CONVERT(varchar(20), pj.cnpj))) <> ''
),
agrupado AS (
  SELECT
    cnpj_norm,
    COUNT(DISTINCT cod_pessoa) AS total_cod_pessoa,
    COUNT(DISTINCT nome_norm)  AS total_nomes_distintos
  FROM norm
  WHERE LEN(cnpj_norm) = 14 AND cnpj_norm NOT LIKE '%[^0-9]%'
  GROUP BY cnpj_norm
)
SELECT
  COUNT(*)                                                        AS total_cnpjs_distintos,
  SUM(CASE WHEN total_cod_pessoa > 1 THEN 1 ELSE 0 END)           AS cnpjs_com_multiplos_cod_pessoa,
  SUM(CASE WHEN total_nomes_distintos > 1 THEN 1 ELSE 0 END)      AS cnpjs_com_nomes_divergentes,
  MAX(total_cod_pessoa)                                           AS max_cod_pessoa_por_cnpj
FROM agrupado;

/* Top 50 duplicidades, com CNPJ mascarado */
WITH norm AS (
  SELECT
    pj.cod_pessoa,
    REPLACE(REPLACE(REPLACE(LTRIM(RTRIM(CONVERT(varchar(20), pj.cnpj))), '.', ''), '/', ''), '-', '') AS cnpj_norm,
    UPPER(LTRIM(RTRIM(ISNULL(pe.nome, '')))) COLLATE Latin1_General_CI_AI AS nome_norm
  FROM comum.pessoa_juridica pj
  LEFT JOIN comum.pessoa pe ON pe.cod = pj.cod_pessoa
  WHERE pj.cnpj IS NOT NULL AND LTRIM(RTRIM(CONVERT(varchar(20), pj.cnpj))) <> ''
)
SELECT TOP (50)
  LEFT(cnpj_norm, 2) + '.***.***/****-' + RIGHT(cnpj_norm, 2) AS cnpj_mascarado,
  COUNT(DISTINCT cod_pessoa) AS total_cod_pessoa,
  COUNT(DISTINCT nome_norm)  AS total_nomes_distintos
FROM norm
WHERE LEN(cnpj_norm) = 14 AND cnpj_norm NOT LIKE '%[^0-9]%'
GROUP BY cnpj_norm
HAVING COUNT(DISTINCT cod_pessoa) > 1 OR COUNT(DISTINCT nome_norm) > 1
ORDER BY COUNT(DISTINCT cod_pessoa) DESC, COUNT(DISTINCT nome_norm) DESC;


/* =============================================================================
   >>> SCRIPT: scripts/saneamento/04_cadastros_sem_cnpj_por_nome.sql
   (cabecalho OBJETIVO/ESCOPO/LIMITES/SEGURANCA no proprio script)
   ============================================================================= */

/* =============================================================================
   04_cadastros_sem_cnpj_por_nome.sql
   OBJETIVO : Quantificar cadastros SEM CNPJ que possuem vinculo processual —
              o "queijo suico" que faz a busca por CNPJ perder processos
              (caso Fundacao Dorina Nowill, expediente 006520/2026).
   ESCOPO   : comum.pessoa sem linha em pessoa_juridica (ou com cnpj vazio),
              cruzado com etce.interessado_processo.
   LIMITES  : nao identifica a qual PJ o cadastro pertence (isso e feito no
              pipeline via equivalencia de nome); aqui apenas dimensiona.
   SEGURANCA: somente leitura; nome sai APENAS como prefixo de 12 caracteres
              (preview minimo para triagem) na amostra TOP.
   ============================================================================= */

WITH sem_cnpj AS (
  SELECT
    pe.cod       AS cod_pessoa,
    pe.cod_tipo  AS cod_tipo,
    CASE WHEN pf.cod_pessoa IS NOT NULL AND pf.cpf IS NULL THEN 1 ELSE 0 END AS pf_cpf_nulo
  FROM comum.pessoa pe
  LEFT JOIN comum.pessoa_juridica pj ON pj.cod_pessoa = pe.cod
  LEFT JOIN comum.pessoa_fisica  pf ON pf.cod_pessoa = pe.cod
  WHERE pj.cod_pessoa IS NULL
     OR pj.cnpj IS NULL
     OR LTRIM(RTRIM(CONVERT(varchar(20), pj.cnpj))) = ''
),
com_processo AS (
  SELECT
    s.cod_pessoa,
    s.cod_tipo,
    s.pf_cpf_nulo,
    COUNT(DISTINCT ip.cod_processo) AS total_processos
  FROM sem_cnpj s
  INNER JOIN etce.interessado_processo ip ON ip.cod_pessoa = s.cod_pessoa
  GROUP BY s.cod_pessoa, s.cod_tipo, s.pf_cpf_nulo
)
SELECT
  cod_tipo,
  COUNT(*)              AS cadastros_sem_cnpj_com_processo,
  SUM(pf_cpf_nulo)      AS destes_com_cpf_nulo,
  SUM(total_processos)  AS processos_envolvidos,
  MAX(total_processos)  AS max_processos_num_cadastro
FROM com_processo
GROUP BY cod_tipo
ORDER BY cadastros_sem_cnpj_com_processo DESC;

/* Amostra TOP 50 (preview de nome truncado; sem identificador completo) */
WITH sem_cnpj AS (
  SELECT pe.cod AS cod_pessoa, pe.nome AS nome, pe.cod_tipo
  FROM comum.pessoa pe
  LEFT JOIN comum.pessoa_juridica pj ON pj.cod_pessoa = pe.cod
  WHERE pj.cod_pessoa IS NULL
     OR pj.cnpj IS NULL
     OR LTRIM(RTRIM(CONVERT(varchar(20), pj.cnpj))) = ''
)
SELECT TOP (50)
  s.cod_pessoa,
  s.cod_tipo,
  LEFT(LTRIM(RTRIM(ISNULL(s.nome, ''))), 12) + '...' AS nome_preview,
  COUNT(DISTINCT ip.cod_processo) AS total_processos
FROM sem_cnpj s
INNER JOIN etce.interessado_processo ip ON ip.cod_pessoa = s.cod_pessoa
GROUP BY s.cod_pessoa, s.cod_tipo, LEFT(LTRIM(RTRIM(ISNULL(s.nome, ''))), 12)
ORDER BY COUNT(DISTINCT ip.cod_processo) DESC;


/* =============================================================================
   >>> SCRIPT: scripts/saneamento/05_possiveis_pj_como_pf_cpf_nulo.sql
   (cabecalho OBJETIVO/ESCOPO/LIMITES/SEGURANCA no proprio script)
   ============================================================================= */

/* =============================================================================
   05_possiveis_pj_como_pf_cpf_nulo.sql
   OBJETIVO : Dimensionar pessoas cadastradas como "Fisica" (cod_tipo 27) com
              CPF NULO cujo nome sugere pessoa juridica — achado verificado em
              2026-07-06 (cadastros legados da Fundacao Dorina Nowill).
   ESCOPO   : comum.pessoa + comum.pessoa_fisica. Heuristica por tokens
              societarios no nome; agregacao + amostra truncada.
   LIMITES  : heuristica textual gera falsos positivos/negativos; a
              consolidacao definitiva e por equivalencia de nome com PJ
              validada (pipeline). Tokens a homologar com CP/NTI.
   SEGURANCA: somente leitura; CPF usado APENAS em predicado IS NULL (conteudo
              jamais lido); nome apenas como preview truncado na amostra.
   ============================================================================= */

WITH pf_cpf_nulo AS (
  SELECT
    pe.cod  AS cod_pessoa,
    UPPER(LTRIM(RTRIM(ISNULL(pe.nome, '')))) COLLATE Latin1_General_CI_AI AS nome_norm
  FROM comum.pessoa pe
  INNER JOIN comum.pessoa_fisica pf ON pf.cod_pessoa = pe.cod
  WHERE pf.cpf IS NULL
),
heuristica AS (
  SELECT
    cod_pessoa,
    nome_norm,
    CASE WHEN nome_norm LIKE '%LTDA%'      OR nome_norm LIKE '% S/A%'
      OR nome_norm LIKE '%S.A.%'           OR nome_norm LIKE '%EIRELI%'
      OR nome_norm LIKE '% EPP%'           OR nome_norm LIKE '% ME'
      OR nome_norm LIKE '%FUNDACAO%'       OR nome_norm LIKE '%FUNDAÇÃO%'
      OR nome_norm LIKE '%ASSOCIACAO%'     OR nome_norm LIKE '%ASSOCIAÇÃO%'
      OR nome_norm LIKE '%INSTITUTO%'      OR nome_norm LIKE '%COOPERATIVA%'
      OR nome_norm LIKE '%COMPANHIA%'      OR nome_norm LIKE '% CIA%'
      OR nome_norm LIKE '%CONSORCIO%'      OR nome_norm LIKE '%SOCIEDADE%'
      OR nome_norm LIKE '%COMERCIO%'       OR nome_norm LIKE '%ENGENHARIA%'
      OR nome_norm LIKE '%CONSTRUTORA%'    OR nome_norm LIKE '%SERVICOS%'
    THEN 1 ELSE 0 END AS nome_sugere_pj
  FROM pf_cpf_nulo
)
SELECT
  COUNT(*)                 AS pf_com_cpf_nulo_total,
  SUM(nome_sugere_pj)      AS possiveis_pj_por_token_nome
FROM heuristica;

/* Quantas dessas tem vinculo processual (impacto direto em certidao) */
WITH pf_cpf_nulo AS (
  SELECT pe.cod AS cod_pessoa,
         UPPER(LTRIM(RTRIM(ISNULL(pe.nome, '')))) COLLATE Latin1_General_CI_AI AS nome_norm
  FROM comum.pessoa pe
  INNER JOIN comum.pessoa_fisica pf ON pf.cod_pessoa = pe.cod
  WHERE pf.cpf IS NULL
)
SELECT TOP (50)
  p.cod_pessoa,
  LEFT(p.nome_norm, 12) + '...'      AS nome_preview,
  COUNT(DISTINCT ip.cod_processo)    AS total_processos
FROM pf_cpf_nulo p
INNER JOIN etce.interessado_processo ip ON ip.cod_pessoa = p.cod_pessoa
WHERE p.nome_norm LIKE '%LTDA%' OR p.nome_norm LIKE '%FUNDACAO%' OR p.nome_norm LIKE '%FUNDAÇÃO%'
   OR p.nome_norm LIKE '%ASSOCIACAO%' OR p.nome_norm LIKE '%ASSOCIAÇÃO%' OR p.nome_norm LIKE '%INSTITUTO%'
   OR p.nome_norm LIKE '% S/A%' OR p.nome_norm LIKE '%EIRELI%' OR p.nome_norm LIKE '%COOPERATIVA%'
GROUP BY p.cod_pessoa, LEFT(p.nome_norm, 12)
ORDER BY COUNT(DISTINCT ip.cod_processo) DESC;


/* =============================================================================
   >>> SCRIPT: scripts/saneamento/06_vinculo_pj_processo.sql
   (cabecalho OBJETIVO/ESCOPO/LIMITES/SEGURANCA no proprio script)
   ============================================================================= */

/* =============================================================================
   06_vinculo_pj_processo.sql
   OBJETIVO : Medir vinculo processual das PJs com CNPJ estrutural valido:
              quantas nao tem processo (candidatas ao modelo 1) e distribuicao
              de processos por PJ (consolidado por CNPJ normalizado).
   ESCOPO   : comum.pessoa_juridica -> etce.interessado_processo -> etce.processo.
   LIMITES  : consolida apenas por CNPJ; aliases sem CNPJ entram no script 04
              e no pipeline. DV completo validado no TypeScript.
   SEGURANCA: somente leitura; sem identificadores na saida (faixas apenas).
   ============================================================================= */

WITH pj_norm AS (
  SELECT
    pj.cod_pessoa,
    REPLACE(REPLACE(REPLACE(LTRIM(RTRIM(CONVERT(varchar(20), pj.cnpj))), '.', ''), '/', ''), '-', '') AS cnpj_norm
  FROM comum.pessoa_juridica pj
  WHERE pj.cnpj IS NOT NULL AND LTRIM(RTRIM(CONVERT(varchar(20), pj.cnpj))) <> ''
),
validas AS (
  SELECT cod_pessoa, cnpj_norm
  FROM pj_norm
  WHERE LEN(cnpj_norm) = 14 AND cnpj_norm NOT LIKE '%[^0-9]%'
),
por_cnpj AS (
  SELECT
    v.cnpj_norm,
    COUNT(DISTINCT v.cod_pessoa)     AS total_cod_pessoa,
    COUNT(DISTINCT ip.cod_processo)  AS total_processos
  FROM validas v
  LEFT JOIN etce.interessado_processo ip ON ip.cod_pessoa = v.cod_pessoa
  GROUP BY v.cnpj_norm
)
SELECT
  COUNT(*)                                                    AS cnpjs_consolidados,
  SUM(CASE WHEN total_processos = 0 THEN 1 ELSE 0 END)        AS sem_processo_candidatos_modelo1,
  SUM(CASE WHEN total_processos > 0 THEN 1 ELSE 0 END)        AS com_processo,
  SUM(CASE WHEN total_processos BETWEEN 1 AND 5   THEN 1 ELSE 0 END) AS faixa_1_a_5,
  SUM(CASE WHEN total_processos BETWEEN 6 AND 20  THEN 1 ELSE 0 END) AS faixa_6_a_20,
  SUM(CASE WHEN total_processos BETWEEN 21 AND 100 THEN 1 ELSE 0 END) AS faixa_21_a_100,
  SUM(CASE WHEN total_processos > 100 THEN 1 ELSE 0 END)      AS faixa_acima_100,
  MAX(total_processos)                                        AS max_processos
FROM por_cnpj;


/* =============================================================================
   >>> SCRIPT: scripts/saneamento/07_perfil_tipo_interessado_qualificacao.sql
   (cabecalho OBJETIVO/ESCOPO/LIMITES/SEGURANCA no proprio script)
   ============================================================================= */

/* =============================================================================
   07_perfil_tipo_interessado_qualificacao.sql
   OBJETIVO : Distribuicao dos papeis do interessado (tipo/qualificacao) nos
              vinculos processuais — dimensiona VINCULO_PROCESSUAL_SEM_PAPEL_CLARO
              e perfis institucionais (unidade/orgao) vs empresa privada.
   ESCOPO   : etce.interessado_processo + comum.tipo_classificacao.
   LIMITES  : descricoes vem de dominio generico (tipo_classificacao); nulos e
              rotulos "indefinido"/"nao ha" exigem homologacao (doc 10, Q13).
   SEGURANCA: somente leitura; apenas descricoes de dominio e contagens.
   ============================================================================= */

SELECT TOP (100)
  ISNULL(ti.descricao, '(nulo)') AS tipo_interessado,
  ISNULL(tq.descricao, '(nulo)') AS tipo_qualificacao,
  COUNT(*)                       AS total_vinculos,
  COUNT(DISTINCT ip.cod_pessoa)  AS pessoas_distintas,
  COUNT(DISTINCT ip.cod_processo) AS processos_distintos
FROM etce.interessado_processo ip
LEFT JOIN comum.tipo_classificacao ti ON ti.cod = ip.cod_tipo_interessado
LEFT JOIN comum.tipo_classificacao tq ON tq.cod = ip.cod_tipo_qualificacao
GROUP BY ISNULL(ti.descricao, '(nulo)'), ISNULL(tq.descricao, '(nulo)')
ORDER BY total_vinculos DESC;

/* Papel indefinido/ausente (candidatos a revisao) */
SELECT
  SUM(CASE WHEN ip.cod_tipo_interessado IS NULL THEN 1 ELSE 0 END)  AS vinculos_sem_tipo_interessado,
  SUM(CASE WHEN ip.cod_tipo_qualificacao IS NULL THEN 1 ELSE 0 END) AS vinculos_sem_qualificacao,
  COUNT(*)                                                          AS total_vinculos
FROM etce.interessado_processo ip;


/* =============================================================================
   >>> SCRIPT: scripts/saneamento/08_perfil_tipo_processo_situacao.sql
   (cabecalho OBJETIVO/ESCOPO/LIMITES/SEGURANCA no proprio script)
   ============================================================================= */

/* =============================================================================
   08_perfil_tipo_processo_situacao.sql
   OBJETIVO : Distribuicao de processos por tipo e situacao — insumo para as
              perguntas de negocio "arquivado conta?", "em andamento?",
              "Extrapauta?" (doc 10, Q10-Q12).
   ESCOPO   : etce.processo + etce.tipo_processo. Contagens por dominio.
   LIMITES  : cod_situacao sem tabela de dominio confirmada — levantar rotulos
              com DBA; aqui saem apenas codigos e volumes.
   SEGURANCA: somente leitura; nenhum numero de processo individual na saida.
   ============================================================================= */

SELECT TOP (100)
  ISNULL(tp.sigla, '(nulo)')  AS tipo_sigla,
  ISNULL(tp.nome, '(nulo)')   AS tipo_nome,
  COUNT(*)                    AS total_processos,
  MIN(p.ano)                  AS ano_min,
  MAX(p.ano)                  AS ano_max
FROM etce.processo p
LEFT JOIN etce.tipo_processo tp ON tp.cod = p.cod_tipo_processo
GROUP BY ISNULL(tp.sigla, '(nulo)'), ISNULL(tp.nome, '(nulo)')
ORDER BY total_processos DESC;

/* Situacoes (codigos a homologar com DBA) */
SELECT TOP (50)
  ISNULL(CONVERT(varchar(12), p.cod_situacao), '(nulo)') AS cod_situacao,
  COUNT(*) AS total_processos
FROM etce.processo p
GROUP BY ISNULL(CONVERT(varchar(12), p.cod_situacao), '(nulo)')
ORDER BY total_processos DESC;


/* =============================================================================
   >>> SCRIPT: scripts/saneamento/09_julgamentos_transito.sql
   (cabecalho OBJETIVO/ESCOPO/LIMITES/SEGURANCA no proprio script)
   ============================================================================= */

/* =============================================================================
   09_julgamentos_transito.sql
   OBJETIVO : Medir cobertura da trilha de julgamento e transito: processos com
              e sem julgamento localizado, julgamentos com/sem data de transito
              e faixa temporal — insumo para PROCESSO_SEM_JULGAMENTO_LOCALIZADO,
              JULGAMENTO_SEM_CLASSIFICACAO e TRANSITO_AUSENTE.
   ESCOPO   : etce.processo -> etce.Resultado_Sessao_Item ->
              etce.Resultado_Sessao_Item_Julgamento -> comum.tipo_classificacao.
   LIMITES  : trilha por cod_protocolo e hipotese (doc 10, Q2-Q5); processos
              multiprotocolo podem escapar. Consulta pesada: rodar em janela.
   SEGURANCA: somente leitura; apenas contagens e anos.
   ============================================================================= */

WITH jt AS (
  SELECT
    p.cod                              AS cod_processo,
    rsij.cod                           AS cod_julgamento_item,
    rsij.cod_julgamento                AS cod_julgamento,
    tc.descricao                       AS julgamento_descricao,
    rsij.data_fim_transito_julgado     AS data_fim_transito
  FROM etce.processo p
  LEFT JOIN etce.Resultado_Sessao_Item rsi  ON rsi.cod_protocolo = p.cod_protocolo
  LEFT JOIN etce.Resultado_Sessao_Item_Julgamento rsij ON rsij.cod_sessao_item = rsi.cod
  LEFT JOIN comum.tipo_classificacao tc ON tc.cod = rsij.cod_julgamento
)
SELECT
  COUNT(DISTINCT cod_processo)                                                      AS processos_total,
  COUNT(DISTINCT CASE WHEN cod_julgamento_item IS NOT NULL THEN cod_processo END)   AS processos_com_julgamento,
  COUNT(DISTINCT CASE WHEN cod_julgamento_item IS NULL THEN cod_processo END)       AS processos_sem_julgamento,
  COUNT(CASE WHEN cod_julgamento_item IS NOT NULL AND (julgamento_descricao IS NULL OR LTRIM(RTRIM(julgamento_descricao)) = '') THEN 1 END) AS julgamentos_sem_classificacao,
  COUNT(CASE WHEN cod_julgamento_item IS NOT NULL AND data_fim_transito IS NULL THEN 1 END) AS julgamentos_sem_transito,
  COUNT(CASE WHEN data_fim_transito IS NOT NULL THEN 1 END)                         AS julgamentos_com_transito,
  MIN(YEAR(data_fim_transito))                                                      AS transito_ano_min,
  MAX(YEAR(data_fim_transito))                                                      AS transito_ano_max
FROM jt;

/* Distribuicao dos textos de julgamento (dominio, sem dados pessoais) */
SELECT TOP (100)
  ISNULL(tc.descricao, '(sem classificacao)') AS julgamento_descricao,
  COUNT(*) AS total
FROM etce.Resultado_Sessao_Item_Julgamento rsij
LEFT JOIN comum.tipo_classificacao tc ON tc.cod = rsij.cod_julgamento
GROUP BY ISNULL(tc.descricao, '(sem classificacao)')
ORDER BY total DESC;


/* =============================================================================
   >>> SCRIPT: scripts/saneamento/10_irregularidade_transito_8_anos.sql
   (cabecalho OBJETIVO/ESCOPO/LIMITES/SEGURANCA no proprio script)
   ============================================================================= */

/* =============================================================================
   10_irregularidade_transito_8_anos.sql
   OBJETIVO : Dimensionar julgamentos com termo de alerta forte (IRREGULAR/
              MULTA, dicionario 2026.07.02-dic-1) e transito em julgado, dentro
              e fora da janela de 8 anos — nucleo do modelo 2 de certidao.
   ESCOPO   : Resultado_Sessao_Item_Julgamento + tipo_classificacao + processo.
   LIMITES  : termos sao PROXY textual pendente de homologacao (doc 10, Q6-Q8);
              janela MOVEL de 8 anos calculada com GETDATE() no momento da
              execucao; corte de MIGRACAO dos legados = 2016-08-19 (limite de
              completude da base replicada, nao criterio da certidao).
   SEGURANCA: somente leitura; agregacoes por ano; nenhum processo identificado.
   ============================================================================= */

DECLARE @corte_migracao date    = '2016-08-19';                    -- carga migrada dos legados (FIXO)
DECLARE @inicio_janela  datetime = DATEADD(year, -8, GETDATE());   -- janela MOVEL de 8 anos

WITH alertas AS (
  SELECT
    p.cod                          AS cod_processo,
    rsij.data_fim_transito_julgado AS data_fim_transito,
    UPPER(ISNULL(tc.descricao, '')) COLLATE Latin1_General_CI_AI AS julgamento_norm
  FROM etce.processo p
  INNER JOIN etce.Resultado_Sessao_Item rsi  ON rsi.cod_protocolo = p.cod_protocolo
  INNER JOIN etce.Resultado_Sessao_Item_Julgamento rsij ON rsij.cod_sessao_item = rsi.cod
  LEFT JOIN comum.tipo_classificacao tc ON tc.cod = rsij.cod_julgamento
  WHERE tc.descricao IS NOT NULL
    AND (UPPER(tc.descricao) COLLATE Latin1_General_CI_AI LIKE '%IRREGULAR%'
      OR UPPER(tc.descricao) COLLATE Latin1_General_CI_AI LIKE '%MULTA%')
)
SELECT
  COUNT(DISTINCT cod_processo)                                                       AS processos_com_alerta_forte,
  COUNT(DISTINCT CASE WHEN data_fim_transito IS NULL THEN cod_processo END)          AS alerta_sem_transito,
  COUNT(DISTINCT CASE WHEN data_fim_transito IS NOT NULL THEN cod_processo END)      AS alerta_com_transito,
  COUNT(DISTINCT CASE WHEN data_fim_transito >= @inicio_janela
                        AND data_fim_transito <= GETDATE() THEN cod_processo END)    AS alerta_transito_janela_8_anos,
  COUNT(DISTINCT CASE WHEN data_fim_transito < @inicio_janela THEN cod_processo END) AS alerta_transito_fora_janela,
  COUNT(DISTINCT CASE WHEN data_fim_transito < @corte_migracao THEN cod_processo END) AS alerta_transito_antes_migracao
FROM alertas;

/* Distribuicao por ano de transito (ultimos 12 anos) */
WITH alertas AS (
  SELECT
    p.cod AS cod_processo,
    rsij.data_fim_transito_julgado AS data_fim_transito
  FROM etce.processo p
  INNER JOIN etce.Resultado_Sessao_Item rsi  ON rsi.cod_protocolo = p.cod_protocolo
  INNER JOIN etce.Resultado_Sessao_Item_Julgamento rsij ON rsij.cod_sessao_item = rsi.cod
  LEFT JOIN comum.tipo_classificacao tc ON tc.cod = rsij.cod_julgamento
  WHERE (UPPER(ISNULL(tc.descricao,'')) COLLATE Latin1_General_CI_AI LIKE '%IRREGULAR%'
      OR UPPER(ISNULL(tc.descricao,'')) COLLATE Latin1_General_CI_AI LIKE '%MULTA%')
    AND rsij.data_fim_transito_julgado IS NOT NULL
    AND rsij.data_fim_transito_julgado >= DATEADD(year, -12, GETDATE())
)
SELECT YEAR(data_fim_transito) AS ano_transito, COUNT(DISTINCT cod_processo) AS processos
FROM alertas
GROUP BY YEAR(data_fim_transito)
ORDER BY ano_transito DESC;


/* =============================================================================
   >>> SCRIPT: scripts/saneamento/11_fontes_financeiras_sis_etce.sql
   (cabecalho OBJETIVO/ESCOPO/LIMITES/SEGURANCA no proprio script)
   ============================================================================= */

/* =============================================================================
   11_fontes_financeiras_sis_etce.sql
   OBJETIVO : Descobrir quais fontes financeiras complementares existem na
              replica (SIS.Divida, SIS.DividaPagamento, SIS.Certidao,
              etce.multa/multas) e seus volumes, sem interpretar semantica.
   ESCOPO   : INFORMATION_SCHEMA + contagens condicionais por juncao com
              INFORMATION_SCHEMA (sem SQL dinamico, que e proibido aqui).
   LIMITES  : contagem por tabela requer que ela exista; os SELECTs de contagem
              abaixo estao separados por tabela e podem falhar individualmente
              se o objeto nao existir — rodar bloco a bloco no SSMS.
              Semantica (debito/quitacao/parcelamento) e pergunta ao DBA (Q9).
   SEGURANCA: somente leitura; apenas metadados e contagens.
   ============================================================================= */

/* Bloco A — inventario de objetos candidatos */
SELECT t.TABLE_SCHEMA, t.TABLE_NAME
FROM INFORMATION_SCHEMA.TABLES t
WHERE (t.TABLE_SCHEMA = 'SIS'  AND t.TABLE_NAME IN ('Divida', 'DividaPagamento', 'Certidao'))
   OR (t.TABLE_SCHEMA = 'etce' AND t.TABLE_NAME IN ('multa', 'multas'))
ORDER BY t.TABLE_SCHEMA, t.TABLE_NAME;

/* Bloco B — colunas dos objetos encontrados (para mapear chaves de juncao) */
SELECT c.TABLE_SCHEMA, c.TABLE_NAME, c.COLUMN_NAME, c.DATA_TYPE
FROM INFORMATION_SCHEMA.COLUMNS c
WHERE (c.TABLE_SCHEMA = 'SIS'  AND c.TABLE_NAME IN ('Divida', 'DividaPagamento', 'Certidao'))
   OR (c.TABLE_SCHEMA = 'etce' AND c.TABLE_NAME IN ('multa', 'multas'))
ORDER BY c.TABLE_SCHEMA, c.TABLE_NAME, c.ORDINAL_POSITION;

/* Bloco C — contagens (rodar somente para tabelas listadas no Bloco A)
SELECT COUNT_BIG(*) AS total_sis_divida            FROM SIS.Divida;
SELECT COUNT_BIG(*) AS total_sis_divida_pagamento  FROM SIS.DividaPagamento;
SELECT COUNT_BIG(*) AS total_sis_certidao          FROM SIS.Certidao;
SELECT COUNT_BIG(*) AS total_etce_multa            FROM etce.multa;
SELECT COUNT_BIG(*) AS total_etce_multas           FROM etce.multas;
*/


/* =============================================================================
   >>> SCRIPT: scripts/saneamento/12_matriz_certidao_pj.sql
   (cabecalho OBJETIVO/ESCOPO/LIMITES/SEGURANCA no proprio script)
   ============================================================================= */

/* =============================================================================
   12_matriz_certidao_pj.sql
   OBJETIVO : Matriz executiva por CNPJ consolidado: quantos sao candidatos ao
              modelo 1 (sem processo), quantos tem processo, quantos tem alerta
              forte transitado na janela de 8 anos (bloqueio do modelo 2) e
              quantos caem em revisao (sem julgamento/sem transito).
   ESCOPO   : pessoa_juridica (CNPJ estrutural valido) -> interessado_processo
              -> processo -> julgamentos. CONSULTA PESADA: rodar em janela
              acordada com DBA; e a versao SQL do que o pipeline faz em batch.
   LIMITES  : consolida SOMENTE por CNPJ (aliases sem CNPJ: script 04/pipeline);
              termos de alerta sao proxy textual (dicionario 2026.07.02-dic-1).
   SEGURANCA: somente leitura; saida 100% agregada.
   ============================================================================= */

-- Janela MOVEL de 8 anos com piso no corte de MIGRACAO dos legados
-- (2016-08-19 = carga migrada; a base so e completa a partir dela).
DECLARE @corte_migracao date     = '2016-08-19';
DECLARE @inicio_janela  datetime = DATEADD(year, -8, GETDATE());
IF @inicio_janela < @corte_migracao SET @inicio_janela = @corte_migracao;

WITH pj_valida AS (
  SELECT
    pj.cod_pessoa,
    REPLACE(REPLACE(REPLACE(LTRIM(RTRIM(CONVERT(varchar(20), pj.cnpj))), '.', ''), '/', ''), '-', '') AS cnpj_norm
  FROM comum.pessoa_juridica pj
  WHERE pj.cnpj IS NOT NULL AND LTRIM(RTRIM(CONVERT(varchar(20), pj.cnpj))) <> ''
),
validas AS (
  SELECT cod_pessoa, cnpj_norm FROM pj_valida
  WHERE LEN(cnpj_norm) = 14 AND cnpj_norm NOT LIKE '%[^0-9]%'
),
proc_julg AS (
  SELECT
    v.cnpj_norm,
    ip.cod_processo,
    MAX(CASE WHEN rsij.cod IS NOT NULL THEN 1 ELSE 0 END) AS tem_julgamento,
    MAX(CASE WHEN (UPPER(ISNULL(tc.descricao,'')) COLLATE Latin1_General_CI_AI LIKE '%IRREGULAR%'
               OR  UPPER(ISNULL(tc.descricao,'')) COLLATE Latin1_General_CI_AI LIKE '%MULTA%')
             THEN 1 ELSE 0 END) AS tem_alerta,
    MAX(CASE WHEN (UPPER(ISNULL(tc.descricao,'')) COLLATE Latin1_General_CI_AI LIKE '%IRREGULAR%'
               OR  UPPER(ISNULL(tc.descricao,'')) COLLATE Latin1_General_CI_AI LIKE '%MULTA%')
              AND rsij.data_fim_transito_julgado >= @inicio_janela
              AND rsij.data_fim_transito_julgado <= GETDATE()
             THEN 1 ELSE 0 END) AS alerta_transito_janela,
    MAX(CASE WHEN (UPPER(ISNULL(tc.descricao,'')) COLLATE Latin1_General_CI_AI LIKE '%IRREGULAR%'
               OR  UPPER(ISNULL(tc.descricao,'')) COLLATE Latin1_General_CI_AI LIKE '%MULTA%')
              AND rsij.data_fim_transito_julgado IS NULL
             THEN 1 ELSE 0 END) AS alerta_sem_transito
  FROM validas v
  INNER JOIN etce.interessado_processo ip ON ip.cod_pessoa = v.cod_pessoa
  INNER JOIN etce.processo p ON p.cod = ip.cod_processo
  LEFT JOIN etce.Resultado_Sessao_Item rsi ON rsi.cod_protocolo = p.cod_protocolo
  LEFT JOIN etce.Resultado_Sessao_Item_Julgamento rsij ON rsij.cod_sessao_item = rsi.cod
  LEFT JOIN comum.tipo_classificacao tc ON tc.cod = rsij.cod_julgamento
  GROUP BY v.cnpj_norm, ip.cod_processo
),
por_cnpj AS (
  SELECT
    cnpj_norm,
    COUNT(DISTINCT cod_processo)                                    AS total_processos,
    SUM(CASE WHEN tem_julgamento = 0 THEN 1 ELSE 0 END)             AS processos_sem_julgamento,
    MAX(alerta_transito_janela)                                     AS tem_irregular_janela,
    MAX(alerta_sem_transito)                                        AS tem_alerta_sem_transito
  FROM proc_julg
  GROUP BY cnpj_norm
),
todas AS (
  SELECT v.cnpj_norm, ISNULL(pc.total_processos, 0) AS total_processos,
         ISNULL(pc.processos_sem_julgamento, 0)     AS processos_sem_julgamento,
         ISNULL(pc.tem_irregular_janela, 0)         AS tem_irregular_janela,
         ISNULL(pc.tem_alerta_sem_transito, 0)      AS tem_alerta_sem_transito
  FROM (SELECT DISTINCT cnpj_norm FROM validas) v
  LEFT JOIN por_cnpj pc ON pc.cnpj_norm = v.cnpj_norm
)
SELECT
  COUNT(*)                                                                    AS cnpjs_consolidados,
  SUM(CASE WHEN total_processos = 0 THEN 1 ELSE 0 END)                        AS candidatos_modelo_1,
  SUM(CASE WHEN total_processos > 0 THEN 1 ELSE 0 END)                        AS com_processo,
  SUM(CASE WHEN tem_irregular_janela = 1 THEN 1 ELSE 0 END)                   AS bloqueio_modelo_2_irregular_janela,
  SUM(CASE WHEN tem_alerta_sem_transito = 1 AND tem_irregular_janela = 0 THEN 1 ELSE 0 END) AS revisao_alerta_sem_transito,
  SUM(CASE WHEN total_processos > 0 AND processos_sem_julgamento = total_processos THEN 1 ELSE 0 END) AS revisao_sem_nenhum_julgamento,
  SUM(CASE WHEN total_processos > 0 AND tem_irregular_janela = 0 AND tem_alerta_sem_transito = 0
            AND processos_sem_julgamento < total_processos THEN 1 ELSE 0 END) AS potenciais_candidatos_modelo_2
FROM todas;


/* =============================================================================
   >>> SCRIPT: scripts/saneamento/13_casos_revisao_manual.sql
   (cabecalho OBJETIVO/ESCOPO/LIMITES/SEGURANCA no proprio script)
   ============================================================================= */

/* =============================================================================
   13_casos_revisao_manual.sql
   OBJETIVO : Listar (mascarado, TOP 100) os casos que exigem revisao manual:
              alerta forte sem transito, processo sem julgamento, papel de
              interessado indefinido — fila preliminar para a UTPA/CP.
   ESCOPO   : mesma trilha do script 12, com saida por caso (mascarada).
   LIMITES  : versao SQL simplificada; a fila oficial e a tabela local
              saneamento_revisao_manual gerada pelo pipeline (com hash).
   SEGURANCA: somente leitura; CNPJ mascarado; sem nomes; numero de processo
              parcialmente mascarado (ano preservado, numero truncado).
   ============================================================================= */

WITH pj_valida AS (
  SELECT
    pj.cod_pessoa,
    REPLACE(REPLACE(REPLACE(LTRIM(RTRIM(CONVERT(varchar(20), pj.cnpj))), '.', ''), '/', ''), '-', '') AS cnpj_norm
  FROM comum.pessoa_juridica pj
  WHERE pj.cnpj IS NOT NULL AND LTRIM(RTRIM(CONVERT(varchar(20), pj.cnpj))) <> ''
),
validas AS (
  SELECT cod_pessoa, cnpj_norm FROM pj_valida
  WHERE LEN(cnpj_norm) = 14 AND cnpj_norm NOT LIKE '%[^0-9]%'
),
casos AS (
  SELECT
    v.cnpj_norm,
    p.cod   AS cod_processo,
    p.ano   AS ano_processo,
    MAX(CASE WHEN rsij.cod IS NULL THEN 1 ELSE 0 END) AS sem_julgamento,
    MAX(CASE WHEN (UPPER(ISNULL(tc.descricao,'')) COLLATE Latin1_General_CI_AI LIKE '%IRREGULAR%'
               OR  UPPER(ISNULL(tc.descricao,'')) COLLATE Latin1_General_CI_AI LIKE '%MULTA%')
              AND rsij.data_fim_transito_julgado IS NULL THEN 1 ELSE 0 END) AS alerta_sem_transito,
    MAX(CASE WHEN ip.cod_tipo_interessado IS NULL AND ip.cod_tipo_qualificacao IS NULL THEN 1 ELSE 0 END) AS papel_indefinido
  FROM validas v
  INNER JOIN etce.interessado_processo ip ON ip.cod_pessoa = v.cod_pessoa
  INNER JOIN etce.processo p ON p.cod = ip.cod_processo
  LEFT JOIN etce.Resultado_Sessao_Item rsi ON rsi.cod_protocolo = p.cod_protocolo
  LEFT JOIN etce.Resultado_Sessao_Item_Julgamento rsij ON rsij.cod_sessao_item = rsi.cod
  LEFT JOIN comum.tipo_classificacao tc ON tc.cod = rsij.cod_julgamento
  GROUP BY v.cnpj_norm, p.cod, p.ano
)
SELECT TOP (100)
  LEFT(cnpj_norm, 2) + '.***.***/****-' + RIGHT(cnpj_norm, 2) AS cnpj_mascarado,
  'TC/****' + RIGHT('000000' + CONVERT(varchar(12), cod_processo), 2) + '/' + CONVERT(varchar(4), ano_processo) AS processo_mascarado,
  CASE
    WHEN alerta_sem_transito = 1 THEN 'ALERTA_FORTE_SEM_TRANSITO'
    WHEN sem_julgamento = 1      THEN 'PROCESSO_SEM_JULGAMENTO_LOCALIZADO'
    WHEN papel_indefinido = 1    THEN 'VINCULO_PROCESSUAL_SEM_PAPEL_CLARO'
  END AS motivo_revisao
FROM casos
WHERE alerta_sem_transito = 1 OR sem_julgamento = 1 OR papel_indefinido = 1
ORDER BY alerta_sem_transito DESC, sem_julgamento DESC, ano_processo DESC;


/* =============================================================================
   >>> SCRIPT: scripts/saneamento/14_amostra_validacao_sem_dados_sensiveis.sql
   (cabecalho OBJETIVO/ESCOPO/LIMITES/SEGURANCA no proprio script)
   ============================================================================= */

/* =============================================================================
   14_amostra_validacao_sem_dados_sensiveis.sql
   OBJETIVO : Gerar amostra estratificada (TOP 20 por estrato) para o protocolo
              de validacao humana (doc 07), SEM dados sensiveis: CNPJ mascarado,
              contagens e estrato. O validador confere na fonte oficial (eTCM)
              usando meios proprios.
   ESCOPO   : consolidacao por CNPJ (trilha dos scripts 06/12).
   LIMITES  : amostra por TOP (nao aleatoria); para sorteio real usar o export
              do pipeline com ORDER BY NEWID() e autorizado pelo DBA (custo).
   SEGURANCA: somente leitura; nenhuma coluna identificavel alem da mascara.
   ============================================================================= */

WITH pj_valida AS (
  SELECT
    pj.cod_pessoa,
    REPLACE(REPLACE(REPLACE(LTRIM(RTRIM(CONVERT(varchar(20), pj.cnpj))), '.', ''), '/', ''), '-', '') AS cnpj_norm
  FROM comum.pessoa_juridica pj
  WHERE pj.cnpj IS NOT NULL AND LTRIM(RTRIM(CONVERT(varchar(20), pj.cnpj))) <> ''
),
validas AS (
  SELECT cod_pessoa, cnpj_norm FROM pj_valida
  WHERE LEN(cnpj_norm) = 14 AND cnpj_norm NOT LIKE '%[^0-9]%'
),
consolidado AS (
  SELECT
    v.cnpj_norm,
    COUNT(DISTINCT v.cod_pessoa)    AS total_cod_pessoa,
    COUNT(DISTINCT ip.cod_processo) AS total_processos
  FROM validas v
  LEFT JOIN etce.interessado_processo ip ON ip.cod_pessoa = v.cod_pessoa
  GROUP BY v.cnpj_norm
),
amostra AS (
  SELECT TOP (20) 'SEM_PROCESSO_CANDIDATO_MODELO_1' AS estrato, cnpj_norm, total_cod_pessoa, total_processos
  FROM consolidado WHERE total_processos = 0
  UNION ALL
  SELECT TOP (20) 'COM_PROCESSO', cnpj_norm, total_cod_pessoa, total_processos
  FROM consolidado WHERE total_processos BETWEEN 1 AND 10
  UNION ALL
  SELECT TOP (20) 'MULTIPLOS_COD_PESSOA', cnpj_norm, total_cod_pessoa, total_processos
  FROM consolidado WHERE total_cod_pessoa > 1
)
SELECT
  estrato,
  LEFT(cnpj_norm, 2) + '.***.***/****-' + RIGHT(cnpj_norm, 2) AS cnpj_mascarado,
  total_cod_pessoa,
  total_processos
FROM amostra
ORDER BY estrato, total_processos DESC;


/* =============================================================================
   >>> SCRIPT: scripts/saneamento/15_resumo_executivo_saneamento.sql
   (cabecalho OBJETIVO/ESCOPO/LIMITES/SEGURANCA no proprio script)
   ============================================================================= */

/* =============================================================================
   15_resumo_executivo_saneamento.sql
   OBJETIVO : Painel executivo em uma unica saida: volumes de cadastro,
              qualidade de CNPJ, cadastros sem CNPJ com processo, possiveis
              PJ-como-PF e cobertura de julgamento/transito. Consolida os
              indicadores dos scripts 01-10 para apresentacao (CP/NTI/DBA).
   ESCOPO   : subconsultas agregadas independentes; rodar em janela (varre
              tabelas grandes mais de uma vez — preferir o relatorio do
              pipeline `saneamento:profile` no dia a dia).
   LIMITES  : mesmos dos scripts de origem (trilha/termos nao homologados).
   SEGURANCA: somente leitura; saida 100% agregada, sem identificaveis.
   ============================================================================= */

-- Janela MOVEL de 8 anos com piso no corte de MIGRACAO dos legados
-- (2016-08-19 = carga migrada; a base so e completa a partir dela).
DECLARE @corte_migracao date     = '2016-08-19';
DECLARE @inicio_janela  datetime = DATEADD(year, -8, GETDATE());
IF @inicio_janela < @corte_migracao SET @inicio_janela = @corte_migracao;

SELECT
  (SELECT COUNT(*) FROM comum.pessoa)                                            AS pessoas_total,
  (SELECT COUNT(*) FROM comum.pessoa_juridica)                                   AS pessoas_juridicas_total,
  (SELECT COUNT(*) FROM comum.pessoa_fisica)                                     AS pessoas_fisicas_total,
  (SELECT COUNT(*) FROM comum.pessoa_fisica pf WHERE pf.cpf IS NULL)             AS pf_com_cpf_nulo,
  (SELECT COUNT(*)
     FROM comum.pessoa_juridica pj
    WHERE pj.cnpj IS NULL OR LTRIM(RTRIM(CONVERT(varchar(20), pj.cnpj))) = '')   AS pj_com_cnpj_ausente,
  (SELECT COUNT(DISTINCT REPLACE(REPLACE(REPLACE(LTRIM(RTRIM(CONVERT(varchar(20), pj.cnpj))), '.', ''), '/', ''), '-', ''))
     FROM comum.pessoa_juridica pj
    WHERE pj.cnpj IS NOT NULL AND LTRIM(RTRIM(CONVERT(varchar(20), pj.cnpj))) <> '') AS cnpjs_distintos_normalizados,
  (SELECT COUNT(*) FROM etce.processo)                                           AS processos_total,
  (SELECT COUNT(*) FROM etce.interessado_processo)                               AS vinculos_interessado_total,
  (SELECT COUNT(*) FROM etce.Resultado_Sessao_Item_Julgamento)                   AS julgamentos_total,
  (SELECT COUNT(*)
     FROM etce.Resultado_Sessao_Item_Julgamento rsij
    WHERE rsij.data_fim_transito_julgado IS NOT NULL)                            AS julgamentos_com_transito,
  (SELECT COUNT(*)
     FROM etce.Resultado_Sessao_Item_Julgamento rsij
    INNER JOIN comum.tipo_classificacao tc ON tc.cod = rsij.cod_julgamento
    WHERE (UPPER(tc.descricao) COLLATE Latin1_General_CI_AI LIKE '%IRREGULAR%'
        OR UPPER(tc.descricao) COLLATE Latin1_General_CI_AI LIKE '%MULTA%')
      AND rsij.data_fim_transito_julgado >= @inicio_janela
      AND rsij.data_fim_transito_julgado <= GETDATE())                           AS julgamentos_alerta_janela_8_anos;


/* =============================================================================
   >>> SCRIPT: scripts/saneamento/16_descoberta_consolidacao_pessoas.sql
   (cabecalho OBJETIVO/ESCOPO/LIMITES/SEGURANCA no proprio script)
   ============================================================================= */

/* ============================================================================
   16 — Descoberta (somente leitura) das estruturas do sistema
        "Consolidacao de Registros de Pessoas" do eTCM
   ----------------------------------------------------------------------------
   Contexto: a tela legada Consolidacao_Cod_Pessoa.aspx (ASP.NET WebForms +
   DevExpress) sugere um cabecalho de consolidacao (campos cod,
   cod_pessoa_principal, Status, UsuarioSolicitante, DataHoraInicio/Fim
   Processamento) e itens substituidos (colecao tConsolidacaoPessoaItem, com
   cod_pessoa por item). Ver docs/saneamento/13_analise_codigo_legado_consolidacao_pessoas.md.

   REGRAS ABSOLUTAS:
   - SOMENTE LEITURA: apenas SELECT sobre catalogos (INFORMATION_SCHEMA/sys).
   - NAO retorna dados de negocio: nada de nomes, CPF, CNPJ, apenas METADADOS
     (nomes de tabelas/colunas/tipos/relacionamentos).
   - Sem SELECT *; sem EXEC; sem escrita.
   ============================================================================ */

-- 1) Tabelas e views candidatas (consolidacao / pessoa / interessado / alias /
--    unificacao / merge / vinculo / relacionamento)
SELECT TOP (200)
  t.TABLE_SCHEMA,
  t.TABLE_NAME,
  t.TABLE_TYPE
FROM INFORMATION_SCHEMA.TABLES t
WHERE LOWER(t.TABLE_NAME) LIKE '%consolida%'
   OR LOWER(t.TABLE_NAME) LIKE '%pessoa%'
   OR LOWER(t.TABLE_NAME) LIKE '%interessado%'
   OR LOWER(t.TABLE_NAME) LIKE '%alias%'
   OR LOWER(t.TABLE_NAME) LIKE '%unifica%'
   OR LOWER(t.TABLE_NAME) LIKE '%merge%'
   OR LOWER(t.TABLE_NAME) LIKE '%vinculo%'
   OR LOWER(t.TABLE_NAME) LIKE '%relacionamento%'
ORDER BY t.TABLE_SCHEMA, t.TABLE_NAME;

-- 2) Colunas das tabelas de consolidacao (estrutura esperada: cabecalho com
--    cod + cod_pessoa_principal + status; item com cod_consolidacao_pessoa +
--    cod_pessoa)
SELECT TOP (500)
  c.TABLE_SCHEMA,
  c.TABLE_NAME,
  c.COLUMN_NAME,
  c.DATA_TYPE,
  c.CHARACTER_MAXIMUM_LENGTH,
  c.IS_NULLABLE
FROM INFORMATION_SCHEMA.COLUMNS c
WHERE LOWER(c.TABLE_NAME) LIKE '%consolida%'
ORDER BY c.TABLE_SCHEMA, c.TABLE_NAME, c.ORDINAL_POSITION;

-- 3) Colunas que referenciam pessoa em qualquer tabela candidata
--    (cod_pessoa, cod_pessoa_principal, cod_pessoa_substituida...)
SELECT TOP (500)
  c.TABLE_SCHEMA,
  c.TABLE_NAME,
  c.COLUMN_NAME,
  c.DATA_TYPE
FROM INFORMATION_SCHEMA.COLUMNS c
WHERE LOWER(c.COLUMN_NAME) LIKE 'cod_pessoa%'
  AND (
        LOWER(c.TABLE_NAME) LIKE '%consolida%'
     OR LOWER(c.TABLE_NAME) LIKE '%alias%'
     OR LOWER(c.TABLE_NAME) LIKE '%unifica%'
     OR LOWER(c.TABLE_NAME) LIKE '%vinculo%'
     OR LOWER(c.TABLE_NAME) LIKE '%relacionamento%'
      )
ORDER BY c.TABLE_SCHEMA, c.TABLE_NAME, c.ORDINAL_POSITION;

-- 4) Chaves estrangeiras envolvendo as tabelas candidatas (linhagem
--    cabecalho -> item -> comum.pessoa)
SELECT TOP (200)
  fk.name               AS fkName,
  sch_parent.name       AS parentSchema,
  tab_parent.name       AS parentTable,
  col_parent.name       AS parentColumn,
  sch_ref.name          AS refSchema,
  tab_ref.name          AS refTable,
  col_ref.name          AS refColumn
FROM sys.foreign_keys fk
INNER JOIN sys.foreign_key_columns fkc ON fkc.constraint_object_id = fk.object_id
INNER JOIN sys.tables tab_parent ON tab_parent.object_id = fkc.parent_object_id
INNER JOIN sys.schemas sch_parent ON sch_parent.schema_id = tab_parent.schema_id
INNER JOIN sys.columns col_parent ON col_parent.object_id = fkc.parent_object_id AND col_parent.column_id = fkc.parent_column_id
INNER JOIN sys.tables tab_ref ON tab_ref.object_id = fkc.referenced_object_id
INNER JOIN sys.schemas sch_ref ON sch_ref.schema_id = tab_ref.schema_id
INNER JOIN sys.columns col_ref ON col_ref.object_id = fkc.referenced_object_id AND col_ref.column_id = fkc.referenced_column_id
WHERE LOWER(tab_parent.name) LIKE '%consolida%'
   OR LOWER(tab_ref.name) LIKE '%consolida%'
ORDER BY sch_parent.name, tab_parent.name, fk.name;

-- 5) Volumetria segura (apenas contagem de linhas por tabela candidata; nao
--    expoe nenhum dado de negocio)
SELECT TOP (100)
  sch.name AS tableSchema,
  tab.name AS tableName,
  SUM(p.rows) AS totalRows
FROM sys.tables tab
INNER JOIN sys.schemas sch ON sch.schema_id = tab.schema_id
INNER JOIN sys.partitions p ON p.object_id = tab.object_id AND p.index_id IN (0, 1)
WHERE LOWER(tab.name) LIKE '%consolida%'
GROUP BY sch.name, tab.name
ORDER BY sch.name, tab.name;

-- 6) Distribuicao de STATUS da consolidacao (se a tabela cabecalho existir com
--    esse nome; ajustar schema/nome conforme resultado das consultas 1-2).
--    A tela legada mostra "Rascunho" e "Solicitado" — hipotese central: a
--    consolidacao da Fundacao Dorina Nowill ainda NAO foi processada, logo os
--    processos continuam espalhados pelos cod_pessoa antigos.
-- SELECT TOP (20) CONVERT(varchar(80), Status) AS statusConsolidacao, COUNT(*) AS total
-- FROM <schema>.<tabela_cabecalho_consolidacao>
-- GROUP BY CONVERT(varchar(80), Status)
-- ORDER BY total DESC;
