# Handoff — prontidão operacional da emissão (prompt 5, 07–08/10/2026)

Leia ESTADO_ATUAL.md, ADR-026, OPERACAO_EMISSAO.md, docs/infra/CAPACIDADE.md e docs/infra/PEDIDO_ATUALIZACAO_REPLICA_ETCM.md.

- Release no 8099: `af6ec19feb8d` (merge `af6ec19` na `feat/saneamento-assistido-curadoria`; código na `feat/emissao-cnpj-rfb`). 8081 (PID 21180) intocado.
- Migrations 0014 e 0015 aplicadas só no piloto, cada uma depois de backup pareado (`20261007T205811843Z` e `20261008T101725724Z`).
- Comandos rebaixados do worktree: sempre `-Diretorio C:\Users\20386\certidao\mvp-emissao`. Sem isso, o `rebaixado.ps1` roda o código do checkout principal.
- Merge sem tocar no checkout principal (pode haver outra sessão): worktree temporário destacado em `origin/feat/saneamento-assistido-curadoria`, merge `--no-ff`, gates, `git push origin HEAD:feat/saneamento-assistido-curadoria`. O checkout principal fica atrás do remoto até a outra sessão fazer `git pull`.
- Antes de parar o piloto: `status.mjs` e checagem de processos (`rebaixado-*.cmd`, `consolidar.ts`, `emissao.ts`). Depois de `parar.mjs`, o lock do SQLite fica órfão: confirmar o PID morto e remover.
- Invariantes da ADR-025 mantidos; novos: formulário do trecho descoberto obrigatório no servidor; `NAO_EMITIR_POR_CONFERENCIA_PRODUCAO` só sai por recorte que mostre o processo; decisão humana de conferência nunca é desfeita por reavaliação automática; filtro de termos genéricos desligado.

Próximo passo humano: os quatro trocam a senha até 10/10/2026 18h06; primeiro uso assistido pelo ROTEIRO_PRIMEIRO_USO_EMISSAO.md; CP responde a nota técnica; responsável envia o pedido ao DBA/NTI e decide a remoção dos ZIPs de 2026-09.

# Handoff — emissão por CNPJ (7/10/2026)

Leia ESTADO_ATUAL.md, ADR-025, OPERACAO_EMISSAO.md e docs/receita/.

Duas branches avançam em paralelo:

- `feat/saneamento-assistido-curadoria`, no checkout `mvp-certidoes-etcm`. É a branch do instalador de release.
- `feat/emissao-cnpj-rfb`, no worktree `C:\Users\20386\certidao\mvp-emissao`, com upstream próprio.

Para levar a emissão ao piloto: merge normal (sem rebase) da emissão na branch de saneamento, depois `instalar.mjs --sha`, `parar.mjs`, `iniciar.ps1`, `status.mjs` e `smoke.mjs`.

Invariantes:

- O documento é sempre MINUTA. O manifesto recusa `CERTIDAO_VALIDADE_OFICIAL` e `EMISSAO_SEM_CADASTRO_AUTOMATICA` ligados.
- `ABSTER` continua o padrão do código, e a política nova vale só na tela de emissão.
- A rota pública e o 8081 não emitem.
- Só o CNPJ sai para o espelho.
- Fusão do robô não conferida não muda desfecho; só decisão humana vigente conta.
- Toda conferência reavalia o pedido no servidor (409 `AVALIACAO_MUDOU`).

Próximo passo humano: os quatro revisores trocam a senha. Depois, dois deles exercitam consulta e conferência com CNPJs combinados com a CP, e a CP decide as pendências 13 a 15.

# Handoff — consolidação automática antes da conferência

Estado mais recente (6/10/2026, fim da fatia de revisores plenos): leia ESTADO_ATUAL.md, ADR-024 e a seção "Revisores e operações humanas" de OPERACAO_CONSOLIDACAO.md. Release `06b59d0d9b3d` no 8099 (PID 25860), 8081 (PID 21180) intocado. Quatro revisores `curador_pleno` com troca de senha obrigatória imposta pelo servidor; nenhuma sessão, decisão ou rótulo. Migration 0012 aplicada só no piloto. Consolidação integral inalterada (17 grupos). Não ler senha de administrador, não criar outros usuários, não usar decisões operacionais como verdade de referência. Próximo: os quatro trocam a senha no mesmo dia; depois a anotação cega segundo PROTOCOLO_ANOTACAO_TCC.md.

Fatia integral anterior: run integral `56138442-13d5-408f-b812-0477a3bc91fd` CONCLUIDA com 17 fusões/35 membros, código aplicado `864d596c2552`, correções em `2b774fbd6249`.

Seção abaixo: estado da fatia conservadora anterior, preservado.

Leia ESTADO_ATUAL.md, RESULTADOS_20261006.md, OPERACAO_CONSOLIDACAO.md, ADR023 eAVALIACAO_TCC.md. O autor autorizou código, dados reais no piloto, migration aditiva, push normal e release exclusiva 8099. Não escrever origem nem registrar aprovação por outra pessoa.

Código a655a1ef552ecf911b4457a7476df790fb3b67c0, release a655a1ef552e, branch feat/saneamento-assistido-curadoria; documentação em commit posterior. Conferir status/remoto e PID/release atuais.

Arquivos: src/server/domain/consolidacao/{motor, fonte, repository, somenteLeitura}.ts, migration 0011, CLI scripts/piloto-real/consolidar.ts, ensaio-consolidacao.ts, rotas consolidacaoRoutes.ts, página/API React Consolidacao.tsx/consolidacao.ts. Camada independente da emissão/publicação.

migration 0011 JÁ APLICADA exclusivamente ao piloto. Run acaff399-2186-4c02-b450-db2e3bfa09db concluído206/206:206 indivíduos, 206 vínculos, zero revisões/fusões; 246 exclusõesPF. Fonte parcial impede reconhecimento positivo por CNPJ completo; esse motor ainda requer evolução para uma fonte completa. Não declarar fusões comprovadas.

Executados: npm run check(1.438 testes/quatro tsc), lints, ensaio SQL 13 provas rollback, dry-run real, apply 20, status 20, retomada 206, reentrada idempotente, amostra 15, reconciliação4.164linhas sem diferenças, instalação/build/SBOM isolados, stop/start somente piloto, smoke 14/14, rotas anônimas401. Zero pessoas fictícias. Evidências em ../piloto-real/evidencias. duracaoMs exclui preflight.

Falhas corrigidas antes da entrega: checkpoint reservadoSQL, UUID ODBC maiúsculo, trustGit específico por chamada e blocking de ausência nominal. Migration aplicada não deve mudar. Candidatos preservados após correção/desfazer.

Não repetir reset/restore/carga/migration, não compilar dist do checkout8081, não encerrar PID histórico, não criar humanos artificiais, não integrar resultados pendentes à certidão. Reversão lógica protege revisão posterior. Jobs rebaixado+piloto_runtime; terminal migrador só nas operações apropriadas. Residual da conexão fora impersonação ainda lê laboratório; conta dedicada depende de instituição.

Próximo comando seguro: status do run via rebaixado.ps1(runbook), ou abrir http://127.0.0.1:8099 com própria conta. Provisionar perfil no fluxo existente antes de conferir:zero principais reais. Amostra congelada sem rótulos; coletar julgamento independente. PROXIMOS_PASSOS.md registra lacunas. Documentação final deve estar enviada, árvore limpa; confirmar git status.