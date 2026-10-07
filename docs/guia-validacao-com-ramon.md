# Guia de validacao com Ramon / Coordenadoria Processual

Objetivo da reuniao: transformar as **hipoteses tecnicas** do MVP em **regras de negocio homologadas**. Nada aqui e decisao juridica; tudo esta implementado como regra conservadora reversivel e versionada.

## 1. Checklist juridico (do deep-research-report.md)

1. Qual e o criterio institucional minimo para um CNPJ "nao constar": ausencia de processo, ausencia de decisao desfavoravel, ausencia de debito/multa, ou transito em julgado?
2. Processo em andamento entra como impedimento, alerta ou mera informacao?
3. Irregularidade ou multa sem transito cai em fila de revisao ou ja impede?
4. Contratado, responsavel e consorciado tem pesos iguais ou distintos?
5. UJ e orgao externo devem ser separados da analise de empresa privada?
6. Processos previdenciarios/pessoal devem ser excluidos da logica de certidao de CNPJ?
7. Quando a base estiver indefinida ou sem julgamento localizado, a saida correta e obrigatoriamente revisao manual?
8. Quais motivos minimos precisam aparecer na tela para a CP confiar: classe, transito, papel processual, quantidade de processos, tipo de julgamento, duplicidade de CNPJ?

## 2. Dicionario de julgamento a homologar

Versao atual: `2026.07.02-dic-1` (`src/server/domain/rules/julgamentoDicionario.ts`, visivel em `GET /api/admin/rules`).

| Categoria | Termos atuais (hipotese) | Pergunta para a CP |
|---|---|---|
| Alerta forte | IRREGULAR, MULTA | Faltam termos (ex.: DEBITO, INABILITACAO, INIDONEIDADE, RESSARCIMENTO)? |
| Ambiguo | SEM CLASSIFICACAO, OUTROS, DETERMINACAO, PRESCRICAO, RECURSO NEGADO | PRESCRICAO deveria ser favoravel, ambiguo ou alerta? |
| Favoravel | APROVAD, ACOLHID, IMPROCEDENTE, /IMPROC, PREJUDICADA | REGULAR / REGULARIDADE COM RESSALVA entram aqui? |
| Previdenciario/pessoal | PREVID, PESSOAL, APOSENT, PENSAO, ADMI | "ADMI" (admissao) pode capturar falso positivo? |

Como calibrar: editar somente o dicionario, registrar nova versao (`2026.MM.DD-dic-N`) e rodar `npm run check` — os casos de prova acusam qualquer mudanca de comportamento nao intencional.

## 3. Roteiro de demonstracao (modo demo, sem banco real)

Com `ENABLE_MOCK_DATA=true`, o sufixo (2 ultimos digitos) do CNPJ define o cenario. Sugestao de roteiro na tela Consulta:

| Cenario a demonstrar | Como provocar (sufixo) | O que mostrar |
|---|---|---|
| CNPJ nao localizado no cadastro | final `00` | Classe informativa, previa Nada Consta |
| Cadastro sem vinculo processual | multiplo de 7 (ex.: `07`, `14`) | `SEM_VINCULO_LOCALIZADO`, fila 7 |
| Alerta forte com transito | par, nao multiplo de 4/6 (ex.: `02`) | Bloqueio da automacao, evidencia bloqueante |
| Alerta forte sem transito | multiplo de 4 (ex.: `04`) | Revisao com verificacao de andamento |
| Julgamento ambiguo (prescricao) | multiplo de 3, impar (ex.: `03`, `09`) | Fila de revisao por dicionario |
| Favoravel com transito | impar, nao multiplo de 3 (ex.: `01`) | Candidato a automacao futura |
| Sem julgamento localizado | multiplo de 6 (ex.: `06`) | Revisao por trilha alternativa |

Os mesmos 8 cenarios estao congelados como testes em `src/server/domain/rules/casosProva.test.ts` (rec. 11 do relatorio).

## 3.1 Certidoes PJ implementadas a partir da decisao do Ramon (2026-07-02)

As duas modalidades definidas pelo Ramon estao implementadas na pagina publica `/emissao-certidoes` (sem login) e no endpoint `POST /api/public/certidoes/pj/consultar`, versao de regra `2026.07.02-pj-1`:

| Modalidade | Regra implementada | Saida |
|---|---|---|
| 1. "Nao ha processo autuado tendo como interessada a requerente" | Cadastro consolidado por CNPJ; zero vinculos em `interessado_processo` => previa; qualquer vinculo => alerta + analise manual | `PJ_NAO_HA_PROCESSO_AUTUADO_INTERESSADA` / `PJ_CONSTA_PROCESSO_INTERESSADA` |
| 2. "Nao constam contas julgadas irregulares em processos transitados em julgado nos ultimos 8 anos" | Janela de 8 anos sobre `data_fim_transito_julgado` + termos de alerta forte do dicionario | `PJ_NAO_CONSTA_IRREGULAR_TRANSITO_8_ANOS` / `PJ_CONSTA_IRREGULAR_TRANSITO_8_ANOS` |
| Dados insuficientes/ambiguos | Processo sem julgamento localizado, julgamento ambiguo ou irregularidade sem data de transito | `PJ_REVISAO_MANUAL_DADOS_INSUFICIENTES` |

Decisoes conservadoras que PRECISAM de confirmacao do Ramon:

- [x] **VALIDADO (autor, 2026-07-02):** CNPJ nao localizado no cadastro gera a previa da modalidade 1 (sem cadastro nao ha vinculo possivel); implementado na regra `2026.07.02-pj-2`. Na modalidade 2 segue para revisao manual. O PDF sai no molde oficial (brasao, autoridades, numeracao e-TCM em branco para o protocolo) com linha discreta de rastreabilidade do MVP no rodape.
- [ ] Processo vinculado sem julgamento localizado => hoje bloqueia a modalidade 2. Confirmar (a cobertura da trilha e conhecida como parcial).
- [ ] "Contas julgadas irregulares" esta aproximada pelos termos IRREGULAR/MULTA do dicionario. Confirmar termos exatos.
- [ ] A janela de 8 anos conta a partir da data da consulta sobre `data_fim_transito_julgado`. Confirmar marco temporal correto.

Roteiro demo da pagina publica (mock): sufixo `91` => previa "nao ha processo autuado"; `01` => consta processo (mod. 1) e previa negativa de 8 anos (mod. 2); `02` => irregular transitado (bloqueia); `09` => ambiguo (revisao); `00` => CNPJ nao localizado.

## 4. Rodada com dados reais (quando houver credencial)

1. `npm run preflight` precisa passar (leitura somente).
2. Selecionar amostra curada: 3-5 CNPJs por cenario (sem vinculo, alerta com/sem transito, ambiguo, previdenciario, duplicado, favoravel, indefinido).
3. Para cada CNPJ: comparar a classe do MVP com a leitura manual da CP; registrar concordancia/divergencia na tela Feedback.
4. Meta: medir falso positivo (alerta indevido) e falso negativo (pendencia nao capturada) antes de qualquer conversa sobre automacao de saida.

## 5. Decisoes a registrar na saida da reuniao

- [ ] Criterio minimo de "nao constar" (pergunta 1).
- [ ] Nova versao do dicionario (se houver ajuste de termos).
- [ ] Pesos por papel processual (pergunta 4) — hoje contratado/responsavel/consorciado tem peso igual.
- [ ] Destino da massa previdenciaria (pergunta 6) — hoje rebaixada quando nao ha perfil empresarial.
- [ ] Motivos minimos de tela (pergunta 8).
- [ ] Proxima data para rodada com dados reais.

## Adendo 2026-07-07 — validacao da camada de saneamento

Nova rodada de validacao (alem das certidoes): validar as CLASSES do saneamento com amostra real.

1. Rodar `$env:SANEAMENTO_MAX_ROWS='200'; npm run saneamento:run` e `npm run saneamento:export`.
2. Entregar o CSV mascarado (data/saneamento/exports) ao validador com o roteiro de `docs/saneamento/07_protocolo_validacao_amostra.md`.
3. O validador confere no eTCM (acesso proprio) e registra veredito por caso: classe correta? falso positivo? falso negativo?
4. Metas: falso negativo ZERO em CANDIDATO_AUTOMACAO_CERTIDAO_1/2; cobertura >= 90% dos processos nos casos-controle (Dorina Nowill CNPJ da fundação (caso-controle; número na evidência restrita); CNPJ CNPJ do caso-controle com processos (número na evidência restrita)).
5. Registrar feedback via saneamentoLearningService (gera relatorio de aprendizado com sugestoes de regra para o Ramon homologar).

## Adendo 2026-07-10 — pontos novos para validar (caso 36 x 37 Dorina Nowill)

1. A busca ampliada localizou 37 processos (36 na busca simples); o 37o (TC/******/1992) veio do cadastro grafado "P/ CEGOS". Confirmar com Marcelo/UTPA que 37 e a referencia oficial e que o processo pertence a Fundacao.
2. Matches por abreviacao ("para" <-> "p/") hoje SEMPRE exigem revisao manual. Validar se a regra pode evoluir (ex.: abreviacao + mesmo CNPJ = automatico).
3. A consolidacao de pessoas do eTCM passou a ser considerada na busca. Validar com Ramon se ela deve afetar tambem o texto/emissao da certidao ou apenas a pesquisa.
4. Dicionario de abreviacoes inicial (12 pares) — colher com a CP/UTPA outros padroes recorrentes de grafia.
