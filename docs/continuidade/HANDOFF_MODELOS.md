# Handoff — consolidação automática antes da conferência

Estado mais recente (6/10/2026, fim da fatia integral): leia ESTADO_ATUAL.md e RESULTADOS_INTEGRAL_20261006.md. Run integral `56138442-13d5-408f-b812-0477a3bc91fd` CONCLUIDA com 17 fusões/35 membros sobre o recorte `INTPJ-20261006T175835Z-9652640d`; código aplicado `864d596c2552`; correções posteriores (trava de fusão recusada por pessoa, senha provisória, amostra integral) em `2b774fbd6249`, que é a release ativa no 8099 (PID 29484). 8081 PID 21180 intocado. Zero conferências humanas, zero principais de curadoria, zero contas criadas. Não reaplicar o run; o código atual recusa retomada e novo manifesto no escopo. Próximo: navegação autenticada pelo responsável e avaliação cega da amostra integral.

Seção abaixo: estado da fatia conservadora anterior, preservado.

Leia ESTADO_ATUAL.md, RESULTADOS_20261006.md, OPERACAO_CONSOLIDACAO.md, ADR023 eAVALIACAO_TCC.md. O autor autorizou código, dados reais no piloto, migration aditiva, push normal e release exclusiva 8099. Não escrever origem nem registrar aprovação por outra pessoa.

Código a655a1ef552ecf911b4457a7476df790fb3b67c0, release a655a1ef552e, branch feat/saneamento-assistido-curadoria; documentação em commit posterior. Conferir status/remoto e PID/release atuais.

Arquivos: src/server/domain/consolidacao/{motor, fonte, repository, somenteLeitura}.ts, migration 0011, CLI scripts/piloto-real/consolidar.ts, ensaio-consolidacao.ts, rotas consolidacaoRoutes.ts, página/API React Consolidacao.tsx/consolidacao.ts. Camada independente da emissão/publicação.

migration 0011 JÁ APLICADA exclusivamente ao piloto. Run acaff399-2186-4c02-b450-db2e3bfa09db concluído206/206:206 indivíduos, 206 vínculos, zero revisões/fusões; 246 exclusõesPF. Fonte parcial impede reconhecimento positivo por CNPJ completo; esse motor ainda requer evolução para uma fonte completa. Não declarar fusões comprovadas.

Executados: npm run check(1.438 testes/quatro tsc), lints, ensaio SQL 13 provas rollback, dry-run real, apply 20, status 20, retomada 206, reentrada idempotente, amostra 15, reconciliação4.164linhas sem diferenças, instalação/build/SBOM isolados, stop/start somente piloto, smoke 14/14, rotas anônimas401. Zero pessoas fictícias. Evidências em ../piloto-real/evidencias. duracaoMs exclui preflight.

Falhas corrigidas antes da entrega: checkpoint reservadoSQL, UUID ODBC maiúsculo, trustGit específico por chamada e blocking de ausência nominal. Migration aplicada não deve mudar. Candidatos preservados após correção/desfazer.

Não repetir reset/restore/carga/migration, não compilar dist do checkout8081, não encerrar PID histórico, não criar humanos artificiais, não integrar resultados pendentes à certidão. Reversão lógica protege revisão posterior. Jobs rebaixado+piloto_runtime; terminal migrador só nas operações apropriadas. Residual da conexão fora impersonação ainda lê laboratório; conta dedicada depende de instituição.

Próximo comando seguro: status do run via rebaixado.ps1(runbook), ou abrir http://127.0.0.1:8099 com própria conta. Provisionar perfil no fluxo existente antes de conferir:zero principais reais. Amostra congelada sem rótulos; coletar julgamento independente. PROXIMOS_PASSOS.md registra lacunas. Documentação final deve estar enviada, árvore limpa; confirmar git status.