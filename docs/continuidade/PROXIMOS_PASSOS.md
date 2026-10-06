# Próximos passos

Revisores plenos entregues (ADR-024; release `06b59d0d9b3d` no 8099). Consolidação integral: run `56138442-13d5-408f-b812-0477a3bc91fd` com 17 fusões e zero decisões humanas. Não repetir migration, bootstrap, reset ou restore.

1. **Hoje:** os quatro (Ramon, Marcelo, Raphael e Caio) entram em http://127.0.0.1:8099 (ou pelo endereço da máquina, se o firewall permitir) e trocam a senha provisória. Até a troca, quem conhece a provisória pode fazer o primeiro login no lugar do titular.
2. Revogar o perfil `robo` (e `admin_tecnico`, se não for desejado) das três contas provisionadas antes, pelo fluxo de Usuários com motivo.
3. Anotação cega segundo [PROTOCOLO_ANOTACAO_TCC.md](PROTOCOLO_ANOTACAO_TCC.md): censo dos 17 grupos e amostra integral de 60 unidades. Anotadores Ramon, Marcelo e Caio; Raphael adjudica. Decisões feitas na tela não são rótulos.
4. TCC (Metodologia e Projeto III, prazo 02/11): PDF com introdução, revisão bibliográfica, metodologia (seção 21-D do documento acadêmico) e coleta iniciada, no modelo USPSC.
5. Pendências institucionais: conta de conexão dedicada com grants mínimos; decisão entre bind `0.0.0.0:8099` e `127.0.0.1`; expurgo físico, se um dia for desejado, exige nova decisão; expiração automática da senha provisória não foi implementada.

Próximo comando seguro (somente leitura): `node scripts/piloto-real/release/status.mjs`, ou `powershell -NoProfile -File scripts/piloto-real/rebaixado.ps1 -Comando "npx tsx scripts/piloto-real/consolidar.ts --status --run 56138442-13d5-408f-b812-0477a3bc91fd" -Saida ../piloto-real/evidencias/integral-status.txt`.
