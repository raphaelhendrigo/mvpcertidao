# Operação da consolidação derivada no piloto

## Recorte empresarial integral

Contrato e política: [FONTE_INTEGRAL.md](FONTE_INTEGRAL.md). A leitura integral foi autorizada para contas ativas autenticadas; a regra antiga de máscara na consolidação foi substituída. Conferência/admin/exportação continuam separadas. As instruções históricas de ampliação abaixo descrevem a release anterior.

Coleta institucional usa as credenciais configuradas normalmente, sem ler senha de administrador:

```powershell
npx tsx scripts/piloto-real/diagnosticar-fonte-integral.ts
npx tsx scripts/piloto-real/coletar-fonte-integral.ts --saida ../piloto-real/evidencias/fonte-integral-NOVA.json
```

Não sobrescrever a coleta existente. Fonte atual congelada no arquivo `fonte-integral-20261006.json`; os comandos seguintes usam esse mesmo arquivo/manifesto e só escrevem no piloto:

```powershell
powershell -NoProfile -File scripts/piloto-real/rebaixado.ps1 -Comando "npx tsx scripts/piloto-real/consolidar.ts --dry-run --fonte-integral ../piloto-real/evidencias/fonte-integral-20261006.json" -Saida ../piloto-real/evidencias/integral-dry-run.txt
powershell -NoProfile -File scripts/piloto-real/rebaixado.ps1 -Comando "npx tsx scripts/piloto-real/consolidar.ts --executar --fonte-integral ../piloto-real/evidencias/fonte-integral-20261006.json --confirmo mvp_certidoes_piloto_real_202609 --max-lotes 1" -Saida ../piloto-real/evidencias/integral-primeiro-lote.txt
```

Run real aplicado: `56138442-13d5-408f-b812-0477a3bc91fd`, CONCLUIDA 3.299/3.299, código `864d596c2552`; resultado em [RESULTADOS_INTEGRAL_20261006.md](RESULTADOS_INTEGRAL_20261006.md). **Não reaplicar**: com o código atual (`codigoSha256` diferente) a retomada é recusada e um novo manifesto no mesmo escopo também. Consultas seguras do run:

```powershell
powershell -NoProfile -File scripts/piloto-real/rebaixado.ps1 -Comando "npx tsx scripts/piloto-real/consolidar.ts --status --run 56138442-13d5-408f-b812-0477a3bc91fd" -Saida ../piloto-real/evidencias/integral-status.txt
powershell -NoProfile -File scripts/piloto-real/rebaixado.ps1 -Comando "npx tsx scripts/piloto-real/consolidar.ts --amostra --run 56138442-13d5-408f-b812-0477a3bc91fd --semente NOVA-SEMENTE --saida ../piloto-real/evidencias/amostra-NOVA.json" -Saida ../piloto-real/evidencias/amostra-NOVA.txt
```

A amostra recusa sobrescrever arquivo existente. Reversão lógica do run inteiro (somente se nenhuma pessoa conferiu; desativa vínculos/entidades, preserva histórico): `--reverter --run 56138442-13d5-408f-b812-0477a3bc91fd --motivo "<texto>" --confirmo mvp_certidoes_piloto_real_202609`. Para desfazer uma fusão específica, usar a conferência humana (Separar/Rejeitar), não a reversão do run. Fusão separada/rejeitada por pessoa não é rematerializada automaticamente em nenhum escopo ou corte: `aplicarLote` recusa o lote.

Retomar um run integral interrompido com `--retomar --run UUID --fonte-integral <mesmo arquivo> --confirmo mvp_certidoes_piloto_real_202609`, configuração de lote original e código equivalente. Status/amostra/cancelar/reverter seguem os comandos abaixo; amostra usa arquivo novo, sem substituir a antiga. O hash de código agora inclui os módulos integrais: não reexecutar a CLI atual para retomar o manifesto conservador antigo com hash diferente. A execução antiga já concluída continua consultável. Código anterior permanece no Git/release para recuperação dirigida.

## Recorte histórico e controles comuns

Destino exclusivo: `mvp_certidoes_piloto_real_202609`, instância local `MVPCERTIDOES`, porta SQL 14333. Fonte congelada: `mvp_certidoes_snapshot_real_20260923`, por usuário SELECT-only. O comando fixa esses alvos, recusa divergência e desliga conexão com a réplica. Não toca o serviço 8081.

Aplicar somente a migration nova com identidade de migração, depois de verificar o backup existente e os checksums:

```powershell
npx tsx scripts/piloto-real/consolidar.ts --migrar --confirmo mvp_certidoes_piloto_real_202609
```

O job exige identidade não privilegiada. Do terminal elevado, usar o lançador existente; os caminhos de evidências ficam fora do Git. Os comandos abaixo usam a mesma configuração de lote e SHA, portanto podem retomar o mesmo manifesto:

```powershell
powershell -NoProfile -File scripts/piloto-real/rebaixado.ps1 -Comando "npx tsx scripts/piloto-real/consolidar.ts --dry-run --saida ../piloto-real/evidencias/consolidacao-dry-run.json" -Saida ../piloto-real/evidencias/consolidacao-dry-run.txt
powershell -NoProfile -File scripts/piloto-real/rebaixado.ps1 -Comando "npx tsx scripts/piloto-real/consolidar.ts --executar --confirmo mvp_certidoes_piloto_real_202609 --max-lotes 1" -Saida ../piloto-real/evidencias/consolidacao-primeiro-lote.txt
powershell -NoProfile -File scripts/piloto-real/rebaixado.ps1 -Comando "npx tsx scripts/piloto-real/consolidar.ts --executar --confirmo mvp_certidoes_piloto_real_202609 --saida ../piloto-real/evidencias/consolidacao-resultado.json" -Saida ../piloto-real/evidencias/consolidacao-resultado.txt
powershell -NoProfile -File scripts/piloto-real/rebaixado.ps1 -Comando "npx tsx scripts/piloto-real/consolidar.ts --status" -Saida ../piloto-real/evidencias/consolidacao-status.txt
```

Sem `--executar`, o fluxo apenas lê e calcula. `--max-lotes` limita a operação entre commits; a próxima chamada do mesmo manifesto retoma o checkpoint. Lotes são operacionais: o plano global é calculado antes de particioná-lo. Cancelar exige `--cancelar --run UUID --motivo texto --confirmo banco`; preserva lotes gravados. Reverter exige `--reverter` com os mesmos parâmetros, desativa resultados sem apagar histórico e bloqueia quando existe conferência humana posterior. Não usar backup integral para desfazer agrupamento.

Apply exige checkout limpo e publicado pelo procedimento de release. Para retomar uma execução identificada após commits apenas documentais, usar `--retomar --run UUID --confirmo mvp_certidoes_piloto_real_202609`; o comando verifica fonte, inventário, regras, configuração e hash dos arquivos do motor/CLI antes de conservar o manifesto original. Mudança de código relevante bloqueia a retomada. `--ensaio` executa apenas fixtures em transação sempre desfeita. `--amostra --run UUID --saida ../piloto-real/evidencias/amostra-consolidacao.json` congela seleção técnica estratificada com rótulos vazios; não publica cadastros.

Operar a CLI pelo checkout de trabalho limpo. A release instalada contém SBOM gerado não rastreado, portanto o gate de árvore limpa recusa apply diretamente dela. Não modificar a release imutável nem ignorar genericamente alterações para contornar esse gate. Run real já concluído: `acaff399-2186-4c02-b450-db2e3bfa09db`; estado e evidências em [RESULTADOS_20261006.md](RESULTADOS_20261006.md).

Conferência operacional: entrar com a própria conta, perfil de revisor/conferente/supervisor explicitamente atribuído; usar a tela de consolidação. Administrador técnico e auditor podem ler, mas não validam dados. A autoria vem da sessão e do principal projetado, nunca de parâmetro enviado pelo cliente. Não há exportação cadastral. (Até a release a655a1ef552e a interface mascarava nomes; desde 864d596/2b774fbd6249 a leitura integral vale para contas ativas autenticadas sem senha provisória pendente.)

O recorte histórico contém nomes parciais; o integral, razão social e nome registrado completos. Correção do atributo derivado não é atualização da razão social institucional. A publicação existente continua com gates próprios. O resultado não participa da emissão de certidão.

Ao migrar ou instalar uma release, não rodar `npm run build` no checkout utilizado pelo serviço 8081. Instalar SHA já publicado com `scripts/piloto-real/release/instalar.mjs`; o build ocorre em diretório imutável separado. Parar/iniciar somente o piloto pelo PID verificado e pelos scripts próprios quando a atualização estiver pronta; preservar o SQLite, sessões, contas e banco. Não executar reset, indisponibilidade ou restauração como smoke.

## Revisores e operações humanas (ADR-024)

Quatro contas nominais com `curador_pleno`: `ramon`, `marcelo`, `raphael` e `caio`. A entrada é por `http://127.0.0.1:8099` na própria máquina; o bind efetivo é `0.0.0.0:8099`, então outra máquina da rede pode alcançar a porta se o firewall permitir. A senha provisória comum foi comunicada pelo responsável fora do sistema e **não** está registrada em arquivo versionado. No primeiro login o servidor só permite trocar a senha. A nova senha precisa ter 12 caracteres ou mais, ser diferente da atual e não conter a provisória comum. A troca encerra todas as sessões; depois é preciso entrar de novo.

| Ação na tela | Capacidade | Efeito | Desfazível |
|---|---|---|---|
| Confirmar / Corrigir (nome ou sobrevivente) | `consolidacao.decisao.registrar` | altera só o derivado; originais e alternativos preservados | Desfazer |
| Separar / Rejeitar | idem | cria sucessoras; o par entra na memória negativa (o robô não o reaplica em corte nenhum) | Desfazer, se as sucessoras estiverem intocadas |
| Unir (seleção na lista) | `consolidacao.entidade.unir` | sucessora `UNIAO_HUMANA`; alerta de CNPJs distintos; par recusado só com "unir mesmo assim" | Desfazer na entidade resultante |
| Excluir (modal, digitar EXCLUIR, 20+ caracteres) | `consolidacao.entidade.excluir` | exclusão lógica; vínculos inativos; filtro "Excluídas" | Restaurar ou Desfazer |
| Restaurar | `consolidacao.entidade.restaurar` | reativa se nenhum membro tiver vínculo ativo em outra entidade | Desfazer |
| Desfazer / Refazer | `consolidacao.decisao.desfazer` / `refazer` | pilha por entidade; decisão nova invalida o refazer | — |
| Reverter execução (modal, digitar REVERTER) | `consolidacao.execucao.reverter` (+ `reverterComDecisoes` e flag, se houver decisão humana) | desativa logicamente o run inteiro; histórico e memória negativa preservados | não pela tela (nova execução) |

Toda mutação exige justificativa, versão esperada e chave de idempotência, que o cliente gera por clique. O autor vem do principal da sessão. A exclusão física não existe.

Bootstrap (ato de operador, com o piloto PARADO): `node scripts/piloto-real/release/parar.mjs`, depois o comando abaixo em PowerShell, depois `powershell -NoProfile -File scripts/piloto-real/release/iniciar.ps1`.

```powershell
$env:PILOTO_SENHA_INICIAL_REVISORES='<provisoria>'; powershell -NoProfile -File scripts/piloto-real/rebaixado.ps1 -Comando "npx tsx scripts/piloto-real/provisionar-revisores.ts --confirmo mvp_certidoes_piloto_real_202609" -Saida ../piloto-real/evidencias/provisionar-revisores.txt; Remove-Item Env:PILOTO_SENHA_INICIAL_REVISORES
```

O processo rebaixado herda o ambiente (verificado), e a senha nunca vai para o `.cmd` temporário. `--plano` lista sem escrever. Um nome existente que não veio do bootstrap recusa o lote inteiro até `--vincular-existente <nome>`. `--redefinir-senha-provisoria <nome>` volta a conta à provisória e derruba as sessões dela. Execução real de 06/10: vínculo e redefinição para raphael, ramon e marcelo; criação de caio. Evidências: `provisionar-revisores-*.txt`, `agregados-*-pre/pos-revisores-20261006.txt`, `ensaio-revisores-20261006.txt`, `migracao-0012-20261006.txt` e `usuarios-pos-revisores-20261006.json`.

Migration 0012: `npx tsx scripts/piloto-real/consolidar.ts --migrar --confirmo mvp_certidoes_piloto_real_202609` (terminal elevado), depois de `scripts/piloto-real/backup-restaurar-piloto.ps1 -Acao backup` com o piloto parado. O `--migrar` aceita somente as migrations 0011 e 0012.
