# 05 — Plano da camada curada

## Hoje (fase 1): camada curada no SQLite local

A camada curada e materializada por `npm run saneamento:run` nas tabelas `saneamento_pj_canonica` / `saneamento_pj_alias` / `saneamento_evidencias`, versionada por `run_id` + `rule_version`. O MVP pode consulta-la via `ENABLE_SANEAMENTO_LAYER=true` (lookup por `cnpj_hash`, fallback para consulta direta registrado e sinalizado na resposta).

Limitacoes conhecidas desta fase:
- cobertura parcial (ate `SANEAMENTO_MAX_ROWS` entidades por run);
- busca por NOME nao usa a camada curada (chave e `cnpj_hash`); sempre cai no fallback direto;
- defasagem temporal: a camada reflete o momento do run (carimbado), nao o estado atual da replica.

## Futuro (fase 3): schema paralelo `certidoes_saneamento` na replica

Pre-condicoes OBRIGATORIAS (nenhuma implementada nesta entrega — sem autorizacao, sem codigo de escrita):
1. Autorizacao formal do DBA/NTI (doc 06, perguntas 14-16).
2. `SANEAMENTO_SQLSERVER_DATABASE` apontando para banco paralelo distinto de `etcm` (a variavel existe e fica vazia por padrao).
3. Login de escrita EXCLUSIVO para o banco paralelo, sem nenhum privilegio em `etcm`.
4. Validacao humana da amostra (doc 07) concluida com taxa de erro aceita pela CP.

Estrutura proposta no schema paralelo (espelho tipado das tabelas SQLite):
- `certidoes_saneamento.pj_canonica`, `pj_alias`, `evidencias`, `revisao_manual`, `runs`, `metrics`;
- mesmas convencoes de mascaramento/hash (nenhum CNPJ completo — o hash continua sendo a chave);
- carga via job dedicado que le o SQLite validado e insere no schema paralelo (fase 3, codigo novo, revisado);
- indices: `(cnpj_hash)`, `(run_id)`, `(classe_certidao_1)`, `(classe_certidao_2)` — sujeitos a aprovacao do DBA.

## Plano de correcao cadastral (`PlanoCorrecaoCadastral`)

O saneamento NAO corrige o cadastro oficial. Para cada achado corrigivel ele registra uma proposta (tipo `PlanoCorrecaoCadastral` em `saneamentoTypes.ts`, exportavel via relatorio):

| Achado | Proposta para NTI |
|---|---|
| PJ cadastrada como PF (cpf nulo, tipo 27) | reclassificar para tipo 28 e criar linha em `pessoa_juridica` com CNPJ conferido |
| Cadastro sem CNPJ com equivalente validado | preencher CNPJ do cadastro validado (lote supervisionado) |
| Multiplos cod_pessoa mesmo CNPJ | unificacao cadastral ou vinculo de equivalencia oficial |
| Nomes divergentes mesmo CNPJ | padronizar razao social conforme Receita |

Cada proposta sai com evidencias (`saneamento_evidencias`) e nunca e aplicada automaticamente.

## Politica de refresh

- Cada run e imutavel; um novo run gera novo `run_id` (a UI e a API sempre mostram o mais recente concluido).
- Runs antigos podem ser expurgados por `run_id` (delete em cascata) — reversibilidade.
- Quando existir schema paralelo, a promocao de um run local para la deve ser 1:1 e auditada (quem, quando, qual run).
