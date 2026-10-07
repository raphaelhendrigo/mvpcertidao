# REGRAS DE NEGÓCIO CONSOLIDADAS — Certidão PJ (MVP eTCM/TCM-SP)

> **Regra vigente para a primeira etapa (2026-09-15):** somente a Certidao de
> Nao Consta Como Interessado em Processo de Controle Externo esta exposta. As
> respostas posteriores da Coordenadoria Processual substituem, para esta
> modalidade, trechos historicos abaixo que tratavam as duas certidoes em
> conjunto. A consulta publica aceita somente CNPJ ou somente nome/razao social;
> nome isolado localiza candidatos, mas exige revisao humana. Consulte
> `IMPLEMENTACAO_RESPOSTAS_CP_CERTIDAO_NAO_CONSTA.md`.

Versão 1.2 · Última revisão: 2026-07-21 · Regras pendentes: `docs/pendencias-regra-negocio.md`

Toda regra tem VERSÃO no código; cada resposta da API grava a versão que a
produziu (reprodutibilidade). Versões vigentes: certidão `2026.07.21-pj-11`,
temporal `2026.07.15-corte-3`, saneamento `2026.07.15-san-4`, dicionário de
julgamentos `2026.07.02-dic-1`, RFB `2026.07.14-rfb-1`, abreviações
`2026.07.10-abrev-1`.

> **Ajuste 2026-07-21 (alinhamento à Fundamentação Teórica do TCC)**: `pj-11`
> é superconjunto de `pj-10` na CLASSIFICAÇÃO (lógica inalterada); acrescenta ao
> contrato de resposta a **tríade decisória** explícita (§8), o **escopo
> declarado** da pesquisa (§9) e o suporte a **CNPJ alfanumérico** da RFB (§10).
> O marcador de alinhamento `certidaoPj: pj-10` em `saneamentoRules.ts`
> permanece válido porque a classificação não mudou.

## 1. Regras absolutas (invariantes)

| # | Regra | Status |
|---|---|---|
| A1 | O MVP NUNCA emite certidão oficial: toda saída é prévia para validação humana; PDFs carregam disclaimer de MVP; emissão em modo teste é forçável mas marcada | CONFIRMADA (autor) |
| A2 | Base `etcm` é SOMENTE LEITURA (guard `executeReadOnlyQuery` bloqueia DML/DDL) | CONFIRMADA |
| A3 | "Processo encontrado" ≠ impedimento: distinguir sem vínculo / com processos / irregular definitivo / fora do período / ambíguo / insuficiente | CONFIRMADA (006520/2026: 14 processos e certidão negativa emitida) |
| A4 | Ambiguidade ⇒ revisão manual, nunca decisão automática (termo desconhecido = ambíguo) | CONFIRMADA |
| A5 | Ausência de evidência ≠ evidência de ausência: cobertura incompleta/truncamento bloqueia negativa automática | CONFIRMADA |
| A6 | LGPD: CNPJ só mascarado+hash em logs; nome de busca nunca logado; relatórios agregados | CONFIRMADA |

## 2. REGRA TEMPORAL — ✅ DECISÃO REGISTRADA (autor, 2026-07-15)

**Formulação vigente**: critério da modalidade 2 = **janela MÓVEL de 8 anos**
(início = data da consulta − 8 anos); **corte de MIGRAÇÃO fixo = 2018-08-19**
(19/08/2018, data da carga migrada dos legados definida com o DBA), atuando
como **limite de completude** — não como critério.

**TRECHO DESCOBERTO** (vigente até 19/08/2026): enquanto o início da janela
móvel preceder o corte (hoje: janela desde ~15/07/2018 < 19/08/2018), o
trecho entre as duas datas não é coberto pela base migrada. Comportamento
implementado (`corte-3`/`pj-10`):

- **evidência POSITIVA encontrada no trecho CONTA** (trânsito irregular dentro da janela bloqueia a negativa mesmo sendo anterior ao corte — presença de evidência vale sempre);
- a **negativa é emitida como prévia, porém com revisão manual OBRIGATÓRIA** do trecho descoberto nos sistemas de origem (ausência de registro nesse trecho não é afirmável automaticamente);
- a situação se normaliza sozinha em 19/08/2026, quando a janela móvel passa a começar depois do corte.

**Histórico do conflito (preservado para o TCC/auditoria):**

| Formulação | Origem | Vigência |
|---|---|---|
| Corte FIXO 2018-08-19, sem janela móvel (`corte-1`/`pj-6`) | Reunião com DBA, 2026-07-14 manhã (commit `3398181`) | Superada em 2026-07-14 (tarde) |
| Janela móvel + corte de migração 2016-08-19 (`corte-2`/`pj-7..9`) | Instrução do autor, 2026-07-14 tarde | Superada em 2026-07-15 |
| **Janela móvel + corte de migração 2018-08-19 (`corte-3`/`pj-10`)** | **Decisão registrada do autor, 2026-07-15** | **VIGENTE** |

Pendências remanescentes (item 1 de `docs/pendencias-regra-negocio.md`):
evidência técnica formal da data de migração (Q1 do dossiê ao DBA) e
formalização normativa da janela (Ramon/ato institucional).

## 3. Modalidades e modelos de certidão (por OCORRÊNCIA)

- Modalidade 1: "não há processo autuado tendo como interessada a requerente".
- Modalidade 2: "não constam contas julgadas irregulares em processos transitados em julgado nos últimos oito anos".
- **Modelo do texto/PDF segue a ocorrência** (padrão institucional confirmado pelos expedientes):
  - nenhuma ocorrência (inclusive cadastro não localizado, nas DUAS modalidades) ⇒ modelo NADA_CONSTA (CERT-195/2026);
  - processos localizados sem decisão definitiva irregular no período ⇒ modelo SEM_IRREGULAR (CERT-199/2026);
  - irregular no período / ambíguo / cobertura incompleta ⇒ SEM prévia (revisão manual).
- Cadastro não localizado ⇒ "não há processo autuado" é afirmável (sem cadastro não há vínculo possível) — validada 2026-07-02 (mod. 1) e estendida à mod. 2 em 2026-07-14 (espelha o 006797/2026).

## 4. Busca ampliada (cobertura)

Camadas: CNPJ normalizado → consolidação de pessoas (principal+substituídos) → nome exato/normalizado (CI/AI) → abreviações controladas (dicionário versionado) → termos E/OU/Exceto (replica o legado). Match por abreviação/consolidação NUNCA decide sozinho ⇒ revisão manual. Fuzzy NÃO implementado (só com homologação). Busca só por CNPJ é insuficiente (86% sem CNPJ) — aviso recomenda incluir nome.

## 5. Dicionário de julgamentos (PROXY textual, pendente de homologação)

alerta_forte: IRREGULAR, MULTA · ambíguo: SEM CLASSIFICACAO, OUTROS, DETERMINACAO, PRESCRICAO, RECURSO NEGADO · favorável: APROVAD, ACOLHID, IMPROCEDENTE, /IMPROC, PREJUDICADA · previdenciário/pessoal: PREVID, PESSOAL, APOSENT, PENSAO, ADMI. Termo fora do dicionário ⇒ ambíguo ⇒ revisão. Homologação: Ramon (pendências 2–4).

## 6. Validação RFB (informativa)

Envia SOMENTE o CNPJ ao provedor de dados públicos (default BrasilAPI); razão social OFICIAL da RFB é a impressa na certidão (digitada = fallback); situação não-ativa ou não-encontrado ⇒ marca revisão manual SEM suprimir prévia; indisponibilidade ⇒ aviso, consulta segue. Homologação institucional do provedor: pendência 9.

## 7. Fontes reconhecidamente NÃO cobertas (toda pesquisa é parcial)

"Consultar Atos/Documentos – Texto no Arquivo" (relatórios de auditoria) e sistema Visões — usados pela rotina da UTPA, não integrados (pendência 8). Registrado como aviso metodológico permanente.

## 8. Tríade decisória explícita — `decisaoAutomatica` (Fundamentação Teórica §2.3, §2.8)

A teoria pede que a automação confiável seja capaz de **EMITIR, NÃO EMITIR ou ABSTER-SE** conforme a qualidade da evidência. A resposta passa a expor esse campo (derivado das flags já existentes, sem mudar a classificação):

- **EMITIR** — `podeGerarPrevia && !requerValidacaoManual`: todos os critérios satisfeitos.
- **NÃO_EMITIR** — ocorrência inequívoca (`PJ_CONSTA_PROCESSO_INTERESSADA` ou `PJ_CONSTA_IRREGULAR_TRANSITO_8_ANOS`).
- **ABSTER** — qualquer outro caso: dado insuficiente/ambíguo, identidade não estabelecida, CNPJ inválido ou **trecho descoberto** (prévia com revisão manual obrigatória). Abstenção = encaminhamento humano, não falha.

## 9. Escopo declarado da pesquisa — `escopoPesquisa` (Fundamentação Teórica §2.8, §2.9)

"Nada consta" não pode significar inexistência absoluta. Cada resposta (e o PDF) declara: **finalidade**, **identificador consultado**, **data/hora**, **universo pesquisado** (tabelas/camadas de busca), **referência temporal** (janela móvel + corte de migração), **fontes NÃO cobertas** (§7 + Visões/Atos) e **meio de autenticação** (MVP sem validade oficial; código de consulta; versões de regra/base gravadas). Null apenas em consulta com parâmetro/CNPJ inválido.

## 10. CNPJ alfanumérico — formato aplicável no tempo (Fundamentação Teórica §2.5; IN RFB 2.229/2024)

A validação (`domain/cnpj.ts`) aceita **numérico (14 dígitos)** e **alfanumérico** (12 posições A-Z/0-9 + 2 DV numéricos), preservando exatamente o resultado dos numéricos históricos (DV pelo valor RFB `ASCII−48`, que coincide com o dígito quando é numérico). `cnpjFormato()` classifica o identificador. Cronograma RFB (consulta 21/07/2026): produção 27/07/2026, primeiro identificador 31/07/2026; os numéricos existentes permanecem válidos. Como a base histórica do eTCM **não contém** registros alfanuméricos, uma consulta por CNPJ nesse formato tende a ser parcial → aviso explícito recomendando busca por nome. **Não** se modifica nenhum identificador histórico.

## Regra R-ENL — Entidade nao localizada (vigente desde 2026-07-26)

**Versao da regra:** `no-entity-match-1.0.0` · **Configuracao:** `NO_ENTITY_MATCH_POLICY`

### Enunciado

Quando a busca **nao localiza** a pessoa juridica no cadastro, o MVP **ABSTEM-SE**.
Classe: `PJ_ENTIDADE_NAO_LOCALIZADA_ABSTENCAO`. Sem previa, sem modelo de
certidao, sem PDF, com encaminhamento obrigatorio a revisao humana.

### Fundamento

Ausencia de *match* nao prova ausencia de processo: prova que a busca **nao
estabeleceu a identidade**. A base historica admite:

- cadastro de pessoa juridica **sem CNPJ**;
- **duplicidade** de `cod_pessoa` para o mesmo CNPJ;
- **aliases** e variacoes de razao social;
- **consolidacao incompleta** de pessoas;
- vinculos **migrados incorretamente**;
- cadastro **apenas pelo nome**;
- **cobertura temporal parcial** (corte de migracao 2018-08-19).

Em qualquer desses casos, uma entidade que EXISTE e tem processos produz "nao
encontrado". Tratar isso como "nada consta" e um **falso negativo** — exatamente
o erro que uma certidao negativa nao pode cometer.

### Distincao obrigatoria entre dois fenomenos

| Situacao | Classe | Significado |
|---|---|---|
| Entidade **nao localizada** | `PJ_ENTIDADE_NAO_LOCALIZADA_ABSTENCAO` | **nao sei** — identidade nao estabelecida |
| Entidade **localizada, sem processos** | `PJ_NAO_HA_PROCESSO_AUTUADO_INTERESSADA` | **sei que nao** — identidade estabelecida e sem vinculo |

Usar uma unica classe para os dois apagaria a diferenca entre nao saber e saber
que nao.

### Historico e compatibilidade

De **2026-07-02** (modalidade 1) a **2026-07-26**, cadastro nao localizado gerava
previa "nada consta"; em **2026-07-14** a regra foi estendida a modalidade 2 com
base no precedente do expediente **006797/2026**. Esse comportamento **nao foi
apagado**: continua disponivel em `NO_ENTITY_MATCH_POLICY=COMPAT_NADA_CONSTA`.

`COMPAT_NADA_CONSTA` exige o valor EXATO, **nunca** e o padrao, e o resultado sai
marcado como regra de compatibilidade, com cobertura declarada como PARCIAL,
justificativa institucional (`NO_ENTITY_MATCH_JUSTIFICATIVA`) e registro em
auditoria. O padrao em desenvolvimento, teste, homologacao e pesquisa e `ABSTER`.

### Pendencia institucional

Adotar `COMPAT_NADA_CONSTA` em qualquer contexto de decisao real exige:
validacao institucional formal e o experimento de amostra-ouro de entidades nao
localizadas (busca por CNPJ, por nome, aliases, consolidacoes, processos
recuperados posteriormente, medicao de falsos "nada consta" com intervalo de
confianca e estratificacao temporal). Ver `docs/pendencias-regra-negocio.md`.

## Regra R-EMI — Emissão por CNPJ com Receita obrigatória e busca ampliada (vigente no piloto desde 2026-10-07)

**Versões:** emissão `2026.10.07-emissao-cnpj-1`, Receita `2026.10.07-rfb-emissao-1`, busca ampliada `2026.10.07-ampliada-1`, política `no-entity-match-2.0.0`, recorte do eTCM `2026.10.07-fonte-emissao-1`, texto da minuta `2026.10.07-minuta-pj-1`. Decisão e limites: ADR-025. Operação: `docs/continuidade/OPERACAO_EMISSAO.md`.

| Etapa | Regra |
|---|---|
| Entrada | CNPJ numérico ou alfanumérico, com ou sem máscara; DV inválido é recusado sem consulta externa. |
| Receita | Base oficial mensal (OFICIAL_ARQUIVO) primeiro; espelho de terceiro (TERCEIRO_ESPELHO) quando a base não tem o CNPJ ou está fora. Não encontrado → `RFB_NAO_ENCONTRADO`; fontes fora → `RFB_INDISPONIVEL` (falha fechada); só o espelho encontrou → segue com conferência; situação não ativa → `RFB_SITUACAO_NAO_ATIVA` (revisão humana). |
| Busca forte | Raiz do CNPJ (todos os `cod_pessoa`, matriz e filiais) + cadastros vinculados por decisão humana de saneamento + membros de entidade com decisão humana vigente na consolidação; vínculo de interessado com o filtro da CP (exclui competência administrativa, aposentadoria e pensão; inclui sigilosos). Vínculo aplicável → `NAO_EMITIR`. Cadastro com a mesma raiz mas CNPJ inválido vira candidato de saneamento (respostas 17-20), salvo vínculo humano. |
| Busca ampliada | Razão social e nome fantasia da Receita (e fantasias da mesma raiz) contra nomes do eTCM, legados sem CNPJ inclusive, nomes corrigidos na consolidação e grupos de consolidação do eTCM. Critérios: igual, consulta contida, cadastro contido (sem score). Candidato → `ABSTER_SANEAMENTO` (caso por raiz). "Não é a mesma" → memória negativa. |
| Desfechos emissíveis | Cadastro pela raiz sem vínculo → `EMITIR`; 0 cadastros e 0 candidatos com a política nova → `ELEGIVEL_COM_CONFERENCIA` (classe `PJ_SEM_CADASTRO_ETCM_RFB_CONFIRMADA`). Com qualquer outra política → `ABSTER`. |
| Conferência | Obrigatória para a classe nova e, no piloto, para a classe com cadastro; checklist exigido pelo servidor; quem solicitou não confere com dois ou mais conferentes ativos. |
| Documento | MINUTA (`MINUTA-AAAA-NNNNNN`), razão social da Receita, raiz, data da Receita, data de corte do eTCM, 30 dias, código e link de verificação ("minuta, não certidão"), cargos da resposta 8. Nunca a expressão genérica de inexistência. |

Invariantes preservadas: `ABSTER` é o padrão do código (R-ENL); `COMPAT_NADA_CONSTA` intacta; o 8081 e a rota pública não emitem; resultado pendente de saneamento não integra a certidão; fusão do robô não conferida não muda desfecho.
