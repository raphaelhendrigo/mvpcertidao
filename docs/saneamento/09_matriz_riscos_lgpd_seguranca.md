# 09 — Matriz de riscos LGPD e seguranca (frente de saneamento)

Complementa `docs/lgpd-e-seguranca.md` (MVP geral). Escala: Probabilidade/Impacto = B(baixo) M(medio) A(alto).

| # | Risco | P | I | Controle implementado | Controle pendente |
|---|---|---|---|---|---|
| 1 | Escrita acidental na base `etcm` | B | A | `assertReadOnly` (regex DML/DDL) em toda query; `ApplicationIntent=ReadOnly`; nenhuma rota/script monta SQL de escrita p/ SQL Server | login dedicado com DENY explicito (doc 06 P2) |
| 2 | CNPJ completo em logs/SQLite/relatorios ou exports nao restritos | B | A | apenas `cnpj_hash` + `cnpj_masked` em tabelas, CSV/JSON e relatorios; excecao unica: XLSX restrito `inventario_cnpjs_empresas_RESTRITO_*.xlsx`, ignorado pelo Git e sem CPF | revisao periodica de amostras de log e controle de acesso ao XLSX restrito |
| 3 | Exposicao de CPF | B | A | CPF NUNCA aparece em SELECT de conteudo (somente `IS NULL` em predicado/contagem); nenhuma coluna local guarda CPF | homologar com DBA que nenhuma view usada exponha CPF |
| 4 | Razao social completa em log | B | M | logs nunca recebem nome; SQLite guarda `nome_hash` + `nome_preview` (<=20 chars) | avaliar reduzir preview em exports externos |
| 5 | Reidentificacao por hash | B | M | hash com salt secreto (`AUDIT_HASH_SALT`), mesmo padrao da auditoria ja aprovada | rotacao de salt documentada (invalida cruzamentos antigos) |
| 6 | SQL livre / injecao | B | A | zero SQL de usuario; parametros bind; fragmentos LIKE do dicionario com whitelist de caracteres; colunas explicitas (sem `SELECT *`) | — |
| 7 | Sobrecarga da replica em run real | M | M | TOP + paginacao por chave + `SANEAMENTO_BATCH_SIZE`/`MAX_ROWS` + timeout 30s + dry-run capado por default | janela de execucao acordada com DBA (doc 06 P4) |
| 8 | Vazamento por rotas admin | B | A | RBAC `admin` obrigatorio, auditoria por request, respostas so com dados mascarados | 2FA/asset interno (fora de escopo MVP) |
| 9 | Export sensivel versionado por engano | B | A | exports em `data/saneamento/` (coberto por `data/` no `.gitignore`); sem git no momento | ao adotar git, conferir `.gitignore` antes do 1o commit |
| 10 | Decisao automatica indevida (falso negativo juridico) | M | A | ambiguidade SEMPRE vira revisao manual; candidatos a automacao exigem validacao humana (doc 07 com FN=0) | homologacao CP das classes |
| 11 | Uso de IA/API externa com dado real | B | A | nenhuma chamada externa no codigo de saneamento; aprendizado 100% local | — |
| 12 | Retencao indevida de dados locais | M | B | runs deletaveis por `run_id`; expurgo documentado | definir prazo de retencao com CP/DPO |

## Base legal e finalidade (LGPD)

- Finalidade: exercicio regular de competencias do Tribunal (emissao de certidoes, art. 7o III LGPD / interesse publico art. 23), com minimizacao: dados de PJ, identificadores hasheados, sem CPF.
- Dados pessoais tangenciados: nomes de pessoas fisicas homonimAs podem transitar em MEMORIA durante a consolidacao; nao sao persistidos alem de hash/preview e sao descartados do resultado quando `cpf IS NOT NULL`.
- Titulares: nenhuma decisao automatizada com efeito sobre titular sem revisao humana (art. 20 preservado — tudo passa por validacao manual).

## Auditoria e rastreabilidade

- Toda execucao gera `saneamento_runs` (quem disparou fica na auditoria da rota admin; scripts CLI registram `notes`).
- Toda evidencia carrega origem (schema/tabela/campo) e `run_id`.
- Reversibilidade: descarte de run e completo e nao afeta nenhuma outra base.
