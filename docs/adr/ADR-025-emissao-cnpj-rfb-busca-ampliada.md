# ADR-025 — Emissão por CNPJ com validação na Receita Federal e busca ampliada

Data: 2026-10-07. Estado: aceita para o piloto isolado (8099, banco `mvp_certidoes_piloto_real_202609`). Branch `feat/emissao-cnpj-rfb`.

## Contexto

O responsável pelo projeto (Raphael, 07/10/2026) pediu uma tela autenticada "Emitir certidão por CNPJ". Ela deve conduzir o caso até a Certidão de Não Consta como Interessado em Processo de Controle Externo – Pessoa Jurídica, quando cabível, inclusive para CNPJ que **não consta** da base do eTCM. A validação na Receita Federal passa de informativa a pré-requisito.

O ponto sensível já está escrito em `noEntityMatchPolicy.ts` e na regra R-ENL: "não localizei o cadastro" não prova "não há processo". A base histórica tem PJ sem CNPJ (147.365 cadastros legados migrados como "pessoa física sem CPF"), duplicidades, aliases e vínculos migrados com erro. Um falso negativo é o único erro que uma certidão negativa não pode cometer. As respostas 17-20 e 28 da Coordenadoria Processual (CP) exigem que associação só por nome seja analisada caso a caso, com revisão humana.

## Decisão

1. **Política nova e estreita, não `COMPAT_NADA_CONSTA`.** `NO_ENTITY_MATCH_POLICY=EMITIR_COM_RFB_E_BUSCA_AMPLIADA` (versão `no-entity-match-2.0.0`) exige `NO_ENTITY_MATCH_JUSTIFICATIVA`; sem ela a inicialização falha. Justificativa registrada no piloto: decisão do responsável de 07/10/2026, precedente do expediente 006797/2026 e esta ADR. A política só tem efeito no pipeline da tela de emissão. Na consulta genérica ela se comporta como `ABSTER`. `ABSTER` continua o padrão do código e de todo outro ambiente, e `COMPAT_NADA_CONSTA` fica intacta.
   - Por que não `COMPAT_NADA_CONSTA`: ela trata qualquer ausência de cadastro como ausência de processo, sem Receita e sem busca por nome. A política nova só produz a classe `PJ_SEM_CADASTRO_ETCM_RFB_CONFIRMADA` com quatro condições:
     - a Receita confirma o CNPJ ativo;
     - a busca forte não acha cadastro;
     - a busca ampliada não acha candidato;
     - uma pessoa confere.
2. **Pipeline puro e versionado** (`domain/emissao/pipeline.ts`, regra `2026.10.07-emissao-cnpj-1`). As etapas:
   - **Entrada:** DV, numérico ou alfanumérico.
   - **Receita** (regra `2026.10.07-rfb-emissao-1`): falha fechada.
   - **Busca forte:** raiz do CNPJ e todos os `cod_pessoa`, mais os vínculos humanos de saneamento e as entidades da consolidação com decisão humana vigente, com o filtro processual da CP.
   - **Busca ampliada** (regra `2026.10.07-ampliada-1`): razão social e nome fantasia da Receita, e os nomes fantasia da mesma raiz, contra nomes e razões sociais do eTCM (inclusive legados sem CNPJ), nomes corrigidos na consolidação e grupos de consolidação do eTCM.
   - **Desfechos:** `NAO_EMITIR`, `EMITIR`, `ELEGIVEL_COM_CONFERENCIA`, `ABSTER_SANEAMENTO`, `ABSTER`, `RFB_NAO_ENCONTRADO`, `RFB_INDISPONIVEL`, `RFB_SITUACAO_NAO_ATIVA`.
   - **Situação não ativa:** baixada, inapta, suspensa ou nula vai para revisão humana. Um vínculo como interessado prevalece e resulta em `NAO_EMITIR`.
3. **Conferência humana antes de toda emissão da classe nova.**
   - Capacidade `certidao.emissao.conferir`, atribuída só ao `curador_pleno`.
   - Checklist exigido pelo servidor: dados da Receita; comprovante quando a fonte é espelho; trecho descoberto; cadastro no eTCM de produção; cobertura lida.
   - Quem solicitou não confere a própria emissão quando há dois ou mais conferentes ativos (`EMISSAO_SEGREGACAO_CONFERENCIA=SE_HOUVER_DOIS`, configurável).
   - A classe com cadastro localizado também exige conferência no piloto (`EMISSAO_CONFERENCIA_CADASTRO_ENCONTRADO=true`).
   - A emissão sem conferência é recusada no servidor (409 `CONFERENCIA_OBRIGATORIA`).
   - `EMISSAO_SEM_CADASTRO_AUTOMATICA=false`. Ligar exige `EMISSAO_SEM_CADASTRO_AUTOMATICA_ATO`, e o manifesto do piloto recusa `true`.
4. **Minuta, não certidão.**
   - `CERTIDAO_VALIDADE_OFICIAL=false`: o documento sai como `MINUTA-AAAA-NNNNNN`, com a marca "MINUTA — sujeita a conferência e assinatura da Coordenadoria Processual" e "SEM VALIDADE — PILOTO".
   - A verificação (token v2 ou código impresso) responde "Minuta, não certidão".
   - `true` só com `CERTIDAO_VALIDADE_OFICIAL_ATO` (quem autorizou, ato e data), registrado nesta ADR. O manifesto do piloto recusa `true`.
   - O 8081 não emite, e a rota pública anônima continua sem emissão.
5. **Fontes da Receita em camadas**, atrás de `ProvedorReceitaCnpj`:
   - `DadosAbertosRfbLocal` (`OFICIAL_ARQUIVO`): base mensal da RFB importada em `rfb_cnpj_AAAAMM`. Detalhes em [BASE_DADOS_ABERTOS_RFB.md](../receita/BASE_DADOS_ABERTOS_RFB.md).
   - `ProvedorHttpEspelho` (`TERCEIRO_ESPELHO`, BrasilAPI): consultado quando a base local não tem o CNPJ ou está indisponível. Sempre exige conferência e nunca é apresentado como consulta oficial.
   - `ApiOficialRfb` (`OFICIAL_API`): vazio, ver [ACESSO_API_OFICIAL.md](../receita/ACESSO_API_OFICIAL.md).
   - Só o CNPJ sai para provedor externo. Em log aparecem só máscara e hash.
6. **Ponte com o saneamento.**
   - Candidatos da busca ampliada abrem (ou reaproveitam) um caso por **raiz**.
   - O revisor decide "Vincular CNPJ ao cadastro" ou "Não é a mesma pessoa jurídica", com autoria, versão, justificativa, chave de idempotência e pilha de desfazer/refazer (a mesma `pilhaDecisoes` da consolidação).
   - A decisão grava só na camada derivada (`emissao.caso_decisao`), nunca na origem, e reavalia os pedidos parados.
   - Fusão do robô não conferida não muda desfecho de certidão.
7. **Recorte congelado do eTCM no piloto.** O servidor do piloto não conecta na réplica (`PILOTO_COM_CONEXAO_ETCM`), e isso não muda. A emissão lê um recorte coletado por job somente leitura (`coletar-fonte-emissao.ts`) e carregado em `emissao.fonte_*`. O recorte contém cadastros de PJ, legados sem CPF e vínculos de interessado com o filtro da CP já aplicado pela mesma função da regra existente. A **data de corte** é a da última autuação ou alteração evidenciada na réplica, e a certidão a declara.

## Limites de cobertura (declarados em toda avaliação e na minuta)

- Não pesquisado:
  - "Consultar Atos/Documentos – Texto no Arquivo" (respostas 33-35; pendente com Ramon);
  - Sistema Visões;
  - fatos que só existam em peças;
  - pessoas físicas com CPF.
- **Réplica defasada.** Em 07/10/2026 a última autuação e a última alteração cadastral evidenciadas eram de **23/06/2026**. Todo pedido emissível exige a conferência do período posterior no eTCM de produção (item `TRECHO_DESCOBERTO`; tolerância `EMISSAO_FONTE_TOLERANCIA_DIAS=1`). O texto da minuta registra isso ("complementada pela conferência do período posterior no sistema de origem").
- A base da RFB é mensal: CNPJ aberto depois da referência só aparece no espelho e exige conferência.

## Desvios deliberados em relação ao pedido

- **Busca ampliada também quando a busca forte acha cadastro** (`EMISSAO_AMPLIADA_TAMBEM_COM_CADASTRO=true`). O pedido previa a ampliada só sem cadastro. O caso Dorina (6 processos pelo CNPJ contra 14 ou mais pelo nome) mostra que um cadastro legado sem CNPJ, com processos, convive com o cadastro novo. Sem a ampliada, `EMITIR` seria um falso negativo. A flag permite voltar ao comportamento literal.
- **Busca por nome contra o eTCM, não contra a RFB.** A base RFB não tem índice de nome: o Express limita o banco a 10 GB e o pipeline não pesquisa a RFB por nome. O item "b" (CNPJs da mesma raiz) usa os nomes fantasia dos outros estabelecimentos da raiz na RFB como consultas adicionais. Matriz e filiais cadastradas no eTCM com outro estabelecimento já são cobertas pela busca pela raiz.
- **Minimização na importação:** o CPF que a RFB anexa ao nome do empresário individual (natureza 213-5) é removido; QSA e Simples não são importados.

## LGPD

O recorte guarda os nomes dos 147.365 cadastros legados "pessoa física sem CPF", porque é ali que vivem PJ antigas sem CNPJ. Sem esses nomes, a busca ampliada falharia exatamente no caso que ela existe para pegar. Nenhuma coluna de CPF é selecionada, e para chaves com PJ e PF com CPF o nome da pessoa não é guardado. O acesso fica restrito ao `piloto_runtime` (impersonação) e à capacidade de emissão, e o recorte substituído tem as linhas apagadas. Evidência da Receita: hash do registro e os campos usados, sem resposta bruta do espelho.

## Como desligar

- Desligar a emissão: `EMISSAO_CNPJ_HABILITADA=false` em `piloto.env` (configurador), nova instalação e reinício. As rotas respondem 404 e os dados ficam.
- Voltar a abster sempre: `NO_ENTITY_MATCH_POLICY=ABSTER`. A classe nova vira `ABSTER`.
- Desligar o espelho: `EMISSAO_RFB_ESPELHO_HABILITADO=false`. Sem base local, tudo vira `RFB_INDISPONIVEL`.
- Revogar `curador_pleno` (ou a conta) tira solicitar, conferir e decidir.
- A migration 0013 é aditiva e sem passo destrutivo. A restauração do backup pareado é último recurso e exige decisão própria.
- O banco `rfb_cnpj_AAAAMM` é independente: pode ser descartado sem afetar o piloto (a emissão fica `RFB_INDISPONIVEL` se o espelho também estiver desligado).
