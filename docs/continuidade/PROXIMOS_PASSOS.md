# Próximos passos — prontidão da emissão (08/10/2026)

1. **Até 10/10/2026 às 18h06:** Ramon, Marcelo, Raphael e Caio trocam a senha provisória (depois disso o login é recusado e o operador redefine).
2. **Responsável:** enviar `docs/infra/PEDIDO_ATUALIZACAO_REPLICA_ETCM.md` ao DBA/NTI (cópia do `etcm` criada em 24/06/2026 e nunca atualizada; conta dedicada só de leitura).
3. **Responsável:** decidir a liberação de espaço antes da base de novembro: remover os ZIPs de 2026-09 (`remover-zips-conferidos.ts --mes 2026-09 --confirmo remover-zips-2026-09`, 6,30 GB) e podar releases antigas. Sem isso, a rotação de novembro não cabe.
4. **CP:** responder o quadro da nota técnica (`docs/entregas/NOTA_TECNICA_CP_EMISSAO_POR_CNPJ.md`): pendências 13, 14, 15, 17, 18 e 19.
5. **Primeiro uso real assistido:** 10 CNPJs combinados com a CP, pelo `ROTEIRO_PRIMEIRO_USO_EMISSAO.md`. Registrar os indicadores ao final.
6. **Responsável e infraestrutura:** bind `0.0.0.0:8099` ou lista de IPs (`configurar.mjs --ips-permitidos`), hibernação e tamanho do arquivo de paginação (CAPACIDADE.md).
7. **Quando a réplica for atualizada:** diagnóstico de frescor → `--verificar-frescor` → coletar e carregar o recorte (v2, com data de autuação). O piloto reavalia sozinho os pedidos pendentes.
8. **TCC (prazo 02/11):** anotação cega segundo o protocolo; a simulação é resultado técnico observado, e as métricas de conferência são coleta em andamento.

Próximo comando seguro (somente leitura): `node scripts/piloto-real/release/status.mjs`.

# Próximos passos — emissão por CNPJ (7/10/2026)

1. Os quatro revisores trocam a senha provisória. Até lá, nenhuma conta usa a emissão, porque a guarda global de troca de senha bloqueia.
2. Primeiro uso real assistido: um revisor consulta CNPJs combinados com a CP e outro confere. Registrar as divergências na conferência, que é a métrica exigida pela ADR-025.
3. Decisões da CP:
   - situação cadastral não ativa (pendência 13);
   - emissão sem conferência (14), só depois de medir a recusa nas conferências;
   - validade oficial e assinatura (15).
4. DBA/NTI: atualizar a réplica do eTCM, parada em 23/06/2026 (pendência 17), e criar a conta de conexão dedicada.
5. Todo mês: baixar e importar o mês novo da RFB em `rfb_cnpj_AAAAMM`, rodar `configurar.mjs --rfb-banco rfb_cnpj_AAAAMM` e fazer a release. Descartar o banco do mês anterior depois da troca.
6. Quando a réplica for atualizada: recoletar e recarregar o recorte do eTCM (ver OPERACAO_EMISSAO.md).
7. API oficial: só com contrato (ver docs/receita/ACESSO_API_OFICIAL.md).

# Próximos passos (fatia anterior)

Revisores plenos entregues (ADR-024; release `06b59d0d9b3d` no 8099). Consolidação integral: run `56138442-13d5-408f-b812-0477a3bc91fd` com 17 fusões e zero decisões humanas. Não repetir migration, bootstrap, reset ou restore.

1. **Hoje:** os quatro (Ramon, Marcelo, Raphael e Caio) entram em http://127.0.0.1:8099 (ou pelo endereço da máquina, se o firewall permitir) e trocam a senha provisória. Até a troca, quem conhece a provisória pode fazer o primeiro login no lugar do titular.
2. Revogar o perfil `robo` (e `admin_tecnico`, se não for desejado) das três contas provisionadas antes, pelo fluxo de Usuários com motivo.
3. Anotação cega segundo [PROTOCOLO_ANOTACAO_TCC.md](PROTOCOLO_ANOTACAO_TCC.md): censo dos 17 grupos e amostra integral de 60 unidades. Anotadores Ramon, Marcelo e Caio; Raphael adjudica. Decisões feitas na tela não são rótulos.
4. TCC (Metodologia e Projeto III, prazo 02/11): PDF com introdução, revisão bibliográfica, metodologia (seção 21-D do documento acadêmico) e coleta iniciada, no modelo USPSC.
5. Pendências institucionais: conta de conexão dedicada com grants mínimos; decisão entre bind `0.0.0.0:8099` e `127.0.0.1`; expurgo físico, se um dia for desejado, exige nova decisão; expiração automática da senha provisória não foi implementada.

Próximo comando seguro (somente leitura): `node scripts/piloto-real/release/status.mjs`, ou `powershell -NoProfile -File scripts/piloto-real/rebaixado.ps1 -Comando "npx tsx scripts/piloto-real/consolidar.ts --status --run 56138442-13d5-408f-b812-0477a3bc91fd" -Saida ../piloto-real/evidencias/integral-status.txt`.
