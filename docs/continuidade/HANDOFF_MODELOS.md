# Handoff da consolidação robótica

Leia `ESTADO_ATUAL.md`, `OPERACAO_CONSOLIDACAO.md`, ADR-023 e `AVALIACAO_TCC.md`, depois confira `git status`, SHA e a release ativa. O texto mestre do autor autoriza consolidação derivada no piloto isolado, migrations aditivas e push normal na branch; não autoriza escrever na origem nem aprovar em nome de servidores.

Arquivos novos em implementação: `domain/consolidacao/{motor,fonte,repository}.ts`, migration 0011, `scripts/piloto-real/consolidar.ts`, `routes/consolidacaoRoutes.ts` e tela/API React. A execução técnica é independente da publicação validada existente. O serviço de certidão não deve importar essa camada.

Fatos iniciais atuais: base Git `1440170`; snapshot `SNAPREAL-20260923-F4002A2B`; piloto com 904 aliases históricos, último run com 452 linhas (206 com CNPJ informado e 246 suspeitas de PF), sem decisões/publicações. Esses números são da leitura inicial, não da execução nova. Hash do inventário aplicável registrado: `39daa4fa74e3ad21b0c02ccafcacf1cd890fe269f8531d93cabcc0fada617141`. Corte dos dados: 2026-07-14T16:20:01.193Z; coleta: 2026-09-23T11:41:02.569Z. O texto de prévia não contém nome completo.

Backup anterior SQL/SQLite teve hashes conferidos nesta sessão. Nenhuma restauração/reset foi feita. Os gates anteriores continuam valendo. O terminal atual é migrador elevado; job e HTTP exigem token rebaixado e impersonação. Conta dedicada continua necessária para resolver acesso residual fora do contexto efetivo.

Não repetir reset/restauração, não encerrar PID antigo baseado em número histórico, não compilar `dist/` no checkout do serviço 8081 e não criar revisores fictícios na base real. Ensaios humanos e adversariais usam fixtures e transação de rollback em tabelas novas, sem registros humanos reais.

Checkpoint após retomada: código integrado; migration 0011 aplicada somente no piloto após backup SQL verificado. Treze provas sintéticas SQL Server passaram novamente, com rollback integral. Dry-run completo leu 452 linhas e planejou 206 entidades individuais, excluindo 246 suspeitas de PF. A coleta efetiva no SQL é .570Z, corrigindo o relato inicial .569Z acima. Ainda falta materialização real e instalação da release; consultar o relatório final desta pasta quando existir. Os ensaios não medem acurácia real.
