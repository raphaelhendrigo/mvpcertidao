# Próximos passos

Fatia integral aplicada: run `56138442-13d5-408f-b812-0477a3bc91fd` (17 fusões, 35 membros) e release `2b774fbd6249` no 8099; ver [RESULTADOS_INTEGRAL_20261006.md](RESULTADOS_INTEGRAL_20261006.md). Fatia conservadora histórica em [RESULTADOS_20261006.md](RESULTADOS_20261006.md). Não repetir coleta, apply, migration, reset ou restore.

1. Responsável abre http://127.0.0.1:8099 com a própria conta, troca a senha provisória se pedida, abre **Consolidação do robô**, seleciona `56138442` e confirma visualmente CNPJ/razão social integrais. Registrar que houve navegação humana (ainda não houve).
2. Provisionar pelo fluxo de Usuários os perfis de conferência (principal + `curadoria.decisao.registrar`) para pessoas reais; não usar perfil técnico para homologar.
3. Avaliação independente da amostra `amostra-integral-20261006.json` (60 unidades, 6 estratos) segundo AVALIACAO_TCC.md; censo dos 17 grupos fundidos. Rótulos cegos antes de revelar a decisão do robô; adjudicação de discordâncias.
4. Só depois dos rótulos: precisão por estrato das fusões, taxa de fusão incorreta e estimativa de fragmentação nos pares fora do blocking. Recall populacional exige desenho com ponderação.
5. Nova coleta da fonte integral exige desenho de sucessão de escopo que carregue decisões humanas (a trava de pares recusados já impede reaplicação); hoje o escopo atual bloqueia outro manifesto até reversão, e a reversão é recusada depois de conferência humana.
6. Pendências institucionais: conta de conexão dedicada com grants mínimos; decisão sobre bind `0.0.0.0:8099` versus `127.0.0.1`, conforme quem deve acessar o piloto pela rede.

Próximo comando seguro (somente leitura): `powershell -NoProfile -File scripts/piloto-real/rebaixado.ps1 -Comando "npx tsx scripts/piloto-real/consolidar.ts --status --run 56138442-13d5-408f-b812-0477a3bc91fd" -Saida ../piloto-real/evidencias/integral-status.txt`, ou `node scripts/piloto-real/release/status.mjs`.
