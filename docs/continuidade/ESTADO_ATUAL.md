# Estado atual — 8 de outubro de 2026

**Prontidão operacional da emissão e do saneamento (ADR-026) no piloto.**

- **Release:** `af6ec19feb8d` no 8099 (PID 29464), merge `af6ec19` na `feat/saneamento-assistido-curadoria`. O 8081 (PID 21180) não foi tocado. `releases.json`: em execução `af6ec19feb8d`, anterior `15562401c493` (a anterior agora só muda quando a nova sobe; o apontamento antigo para `756115a74e49`, que nunca subiu, foi corrigido com evidência dos PIDs).
- **Releases instaladas nesta fatia:** `988c1efca18e` → `326f9a691ac1` (migration 0015) → `741d010dc734` (consulta RFB com dois parâmetros) → `15562401c493` (consulta da mesma raiz por faixa) → `af6ec19feb8d` (consultas do leitor). Cada troca: status, checagem de operação concorrente (nenhuma), parar, lock órfão removido após confirmar o PID morto, iniciar, smoke 21/21.
- **Migrations** 0014 (prazo da senha, formulário da verificação, anexos, frescor, data de autuação) e 0015 (colunas `estado`/`decisao` alargadas) só no piloto, cada uma após backup pareado (`20261007T205811843Z`, `20261008T101725724Z`).
- **Segurança:** `robo` e `admin_tecnico` revogados de raphael, ramon e marcelo (auditado; `curador_pleno` mantido). Prazo da senha provisória ativo: as quatro contas expiram em 10/10/2026 21h06 UTC (sem bloqueio retroativo). `PILOTO_IPS_PERMITIDOS` disponível e vazio; bind `0.0.0.0:8099` inalterado.
- **PII:** 26 CNPJs reais (7 de empresário individual) trocados por sintéticos nas fixtures e documentos; processos reais da documentação mascarados (inclusive `04_dicionario_dados_certidoes.md:76`). Varredura completa: 0 valores reais, 0 CNPJs; restam 103 números de processo e 7 CPFs-exemplo em testes. Os valores antigos permanecem no histórico do Git (repositório privado; limpeza é a pendência 21).
- **Frescor:** a cópia `etcm` em `SQL2022-4` foi criada em 24/06/2026, não é assinante de replicação e não recebe dados desde 23/06/2026 (curva mensal zerada a partir de julho). Faixa vermelha "Dados do eTCM até 23/06/2026 (106 dias)". Medição registrada: `SEM_NOVIDADE`. Pedido ao DBA/NTI pronto em `docs/infra/PEDIDO_ATUALIZACAO_REPLICA_ETCM.md`.
- **Capacidade:** 6,6 GB livres. Log de `rfb_cnpj_202609` reduzido de 968 para 264 MB. A base de novembro só cabe depois de remover os ZIPs de 2026-09 (6,30 GB, conferidos; comando pronto, não executado). `docs/infra/CAPACIDADE.md`.
- **Simulação** (2.000 ativos + 500 não ativos, sem efeito colateral): 88,4% elegível com conferência, 11,6% saneamento, 0,05% consta; candidatos por pedido p50 0, p95 2, máx. 408; latência total p50 51 ms, p95 1,1 s. O filtro de termos genéricos (desligado) tiraria 54 de 231 pedidos do saneamento.
- **Defeitos achados e corrigidos:** colunas curtas para os estados novos (ensaio SQL); consulta à base RFB com dois parâmetros falhava e CNPJ existente caía no espelho desde 07/10 (simulação); busca da mesma raiz varria 73 milhões de linhas por conversão implícita; cadastros pela raiz sem usar o índice filtrado; CLIs dependentes do `.env` do diretório; teste de propriedade do ensaio de atos humanos com `TypeError` intermitente.
- **Gates:** quatro `tsc`, 1.613 testes em 109 arquivos, `lint:bom`, `lint:ps1`, build isolado; ensaio SQL da emissão 28 provas (18 + 10) e resíduo zero; ensaio da consolidação 45 provas (5 rodadas seguidas); smoke 21/21.
- **Consolidação inalterada:** 17 grupos, 35 membros, 3.523 vínculos ativos (dois runs), 0 decisões humanas, antes e depois.
- **Pendente:** troca de senha dos quatro; primeiro uso assistido; respostas da CP (nota técnica); DBA/NTI; decisão sobre ZIPs, releases, bind e histórico do Git.

Fatias anteriores preservadas abaixo.

# Estado atual — 7 de outubro de 2026

**Emissão por CNPJ com validação na Receita (ADR-025) no piloto.**

- **Release:** `1cae30d3f108` no 8099 (PID 27088). É o commit de merge `1cae30d` na branch `feat/saneamento-assistido-curadoria`, merge normal da `feat/emissao-cnpj-rfb` sem rebase. O 8081 (PID 21180) não foi tocado.
- **Migration** `0013_emissao_cnpj` aplicada só em `mvp_certidoes_piloto_real_202609`, depois do backup pareado `20261007T135806391Z` (59,9 MB, VERIFYONLY OK, SHA-256 do `.bak` e do SQLite no manifesto).
- **Recorte do eTCM** `EMISETCM-20261007T132200Z-13cfb9f0` carregado e ativo:
  - 150.904 cadastros: 3.532 PJ, 147.365 legados "pessoa física sem CPF" e 7 sem tipo;
  - 382.922 vínculos, dos quais 210.815 estão no universo da CP;
  - 9 grupos de consolidação.

  A data de corte é **23/06/2026**: a réplica está parada, e todo pedido emissível exige a conferência do trecho descoberto no eTCM de produção.
- **Base RFB** `rfb_cnpj_202609` (mês 2026-09): publicada pela troca atômica com 70.085.592 empresas, 73.366.140 estabelecimentos e os domínios; 7,26 GB; 2 h 37 min; 14 linhas rejeitadas e contadas; 18,77 milhões de CPFs de empresário individual removidos da razão social. Verificada com a identidade do runtime (`rfb_leitor`).
- **Gates:**
  - quatro `tsc`, 1.557 testes em 98 arquivos, lints e build;
  - varredura de PII sem achados (1.707 valores reais carregados);
  - ensaio SQL do fluxo completo com 18 provas e resíduo zero;
  - smoke 17/17.
- **Consolidação inalterada:** run `56138442` com 17 grupos, 35 membros, 3.317 vínculos ativos e 0 decisões humanas, antes e depois.
- **Divergências encontradas ao retomar e implantar:**
  - o upstream da branch de emissão apontava para a de saneamento (corrigido);
  - o piloto não lê a réplica, e por isso a emissão usa um recorte congelado;
  - a réplica do eTCM está parada em 23/06/2026;
  - a URL dos dados abertos da RFB mudou;
  - o SQL Server é Express, com limite de 10 GB por banco, e o disco tinha 20,8 GB livres;
  - o ensaio achou falha na reavaliação depois de DESFAZER, corrigida antes da subida (commit `f76dcf8`, release `1cae30d3f108`);
  - um lock órfão do SQLite de autenticação, deixado pelo `parar.mjs`, foi removido depois de confirmar o PID morto.
- **Rollback:** restaurar `runtime\config\piloto.env.antes-emissao-20261007` e rodar `iniciar.ps1 -Release 06b59d0d9b3d`. O `releases.json` aponta `anterior=756115a74e49`, release intermediária que nunca subiu.
- **Pendente:** nenhuma minuta real emitida; as contas nominais continuam com troca de senha pendente; métricas não observadas; pendências 13 a 18 em `pendencias-regra-negocio.md`.

Fatias anteriores preservadas abaixo.

# Estado — 6 de outubro de 2026

**Revisores plenos (ADR-024) entregues no piloto.** Release ativa no 8099: `06b59d0d9b3d` (PID observado 25860); 8081 (PID 21180) não foi tocado. Commits de código: `750df83` (revisores plenos) e `06b59d0` (correção do bootstrap). Migration `0012_revisores_plenos` aplicada só em `mvp_certidoes_piloto_real_202609`, depois do backup pareado `20261006T195154281Z` (VERIFYONLY OK; SHA-256 do `.bak` e do SQLite no manifesto em `C:\sqlbackup\MVPCERTIDOES\piloto-real`).

Contas: `ramon`, `marcelo`, `raphael` e `caio` estão ativos, com papel analista, visão integral, perfil `curador_pleno`, principal ATIVO e `deve_trocar_senha=1`. Nenhuma sessão foi aberta. **Divergência encontrada ao retomar:** o handoff dizia "zero principais", mas `admin.piloto` já tinha provisionado raphael, ramon e marcelo às 18:42–18:43 UTC pelo fluxo de Usuários, com 6 perfis cada. Foram vinculados explicitamente (`--vincular-existente`) e voltaram à senha provisória comum (`--redefinir-senha-provisoria`); `caio` foi criado. Os perfis anteriores, inclusive `robo` e `admin_tecnico`, foram mantidos.

Consolidação inalterada pela fatia (consulta independente antes = depois): run `56138442-13d5-408f-b812-0477a3bc91fd` com 17 grupos/35 membros, 3.282 individuais, 3.317 vínculos ativos e zero decisões humanas. Gates: quatro tsc, 1.477 testes/92 arquivos, lints e ensaio SQL de 45 provas com rollback e teste de propriedade (80 passos, semente 20261006); agregados idênticos antes e depois; smoke 14/14. Varredura de PII com valores reais (1.707 carregados): nenhum valor real nas linhas desta fatia; os únicos padrões genéricos nelas são os dois CNPJs sintéticos de fixture já usados desde 864d596, ausentes da fonte integral. Achado de valor real pré-existente, fora da fatia: `docs/saneamento/04_dicionario_dados_certidoes.md:76` (processo mascarado), a tratar. Ainda não houve navegação humana nem rótulo.

Fatias anteriores preservadas abaixo.

Fatia integral concluída tecnicamente. Run `56138442-13d5-408f-b812-0477a3bc91fd` CONCLUIDA 3.299/3.299 no escopo `PJ_ESTABELECIMENTO_ETCM_INTEGRAL_ATUAL`, fonte `INTPJ-20261006T175835Z-9652640d`, código aplicado `864d596c2552`: **17 fusões reais (35 membros)**, 3.282 individuais, 272 abstenções, 29 CNPJ inválidos, 3.317 vínculos ativos, tudo NAO_CONFERIDO, zero revisões humanas. Relatório: [RESULTADOS_INTEGRAL_20261006.md](RESULTADOS_INTEGRAL_20261006.md).

Release ativa no piloto 8099: `2b774fbd6249` (PID observado 29484), com leitura integral para contas ativas autenticadas sem senha provisória pendente, trava contra reaplicação de fusão recusada por pessoa e amostra integral. 8081 (PID 21180) intocado. Gates: quatro tsc, 1.453 testes/89 arquivos, lints, ensaio SQL 20 provas com rollback, smoke 14/14. Amostra integral 60 unidades/6 estratos fora do Git, rótulos vazios. Qualidade das fusões não validada por pessoas; navegação autenticada humana não executada.

Histórico abaixo preservado (run conservador).

Branch feat/saneamento-assistido-curadoria, remoto raphaelhendrigo/mvpcertidao. Antes da fatia integral: código aplicado a655a1ef552ecf911b4457a7476df790fb3b67c0 e release a655a1ef552e (substituída no 8099 por 2b774fbd6249). Conferir HEAD/status antes de continuar.

Run acaff399-2186-4c02-b450-db2e3bfa09db CONCLUIDA, checkpoint 206/206: 452 aliases do último run, 206 elegíveis materializados individualmente e246 possíveis PF excluídas. Zero fusões e revisões humanas; 206 vínculos ativos, 219 eventos técnicos. Relatório completo: [RESULTADOS_20261006.md](RESULTADOS_20261006.md). Matching positivo por identificador individual completo continua pendente; a fonte contém apenas pseudônimos/máscaras/prévias.

migration 0011 já aplicada SOMENTE no banco mvp_certidoes_piloto_real_202609, instância MVPCERTIDOES, após checksums e backup SQL COPY_ONLY/CHECKSUM/VERIFYONLY. Não editar migration aplicada. Backup pareado antigo teve hashes SQL/SQLite e VERIFYONLY conferidos; backup atual pré0011 é SQL-only. Nenhuma restauração/reset.

Fonte mvp_certidoes_snapshot_real_20260923 READ_ONLY, snapshot SNAPREAL-20260923-F4002A2B, corte 2026-07-14T16:20:01.193Z, coleta efetiva 2026-09-23T11:41:02.570Z. Inventário39daa4fa74e3ad21b0c02ccafcacf1cd890fe269f8531d93cabcc0fada617141. Reconciliação final:4.164 linhas/sete tabelas/zero diferenças. Piloto legado:24 casos, 24 propostas, zero decisões/principais/publicações. Idade do corte84dias.

Gates atuais: quatro tsc, 1.438 testes/88 arquivos, lints, build isolado, smoke 14/14 passaram. Treze provas SQL sintéticas com rollback. Primeiro lote real20, retomada 206, reentrada sem duplicação. amostra 15 em dois estratos foraGit com rótulos vazios; precisão/recall/F1 não avaliados. Release com manifesto164 arquivos e SBOM; PID25304 observado8099, PID21180 mantido8081. Não encerrar PIDs históricos.

Não compilar dist no checkout usado por 8081. Não criar humanos fictícios nem integrar resultado pendente à certidão. Própria conta/perfil via fluxo existente de Usuários antes de conferir; navegação autenticada ainda não ensaiada.

Terminal migrador elevado. Jobs usam rebaixado.ps1+piloto_runtime. Conexão rebaixada sysadmin=0/db_owner=0 ainda lê laboratório fora impersonação; contexto efetivo db_owner=0/CONTROL=0 não lêlab. Conta dedicada continua pendente; não esconder residual. Diagnóstico de reconciliação usou migrador somente leitura por necessidade de metadados.

Materialização/implantação da fatia conservadora concluídas; fonte integral obtida e aplicada (ver topo). Próximo: avaliação humana independente da amostra integral. Sem declaração de qualidade das fusões, produção ou homologação.
