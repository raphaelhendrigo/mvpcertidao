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

Retomar com `--retomar --run UUID --fonte-integral <mesmo arquivo> --confirmo mvp_certidoes_piloto_real_202609`, configuração de lote original e código equivalente. Status/amostra/cancelar/reverter seguem os comandos abaixo; amostra usa arquivo novo, sem substituir a antiga. O hash de código agora inclui os módulos integrais: não reexecutar a CLI atual para retomar o manifesto conservador antigo com hash diferente. A execução antiga já concluída continua consultável. Código anterior permanece no Git/release para recuperação dirigida.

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

Conferência operacional: entrar com a própria conta, perfil de revisor/conferente/supervisor explicitamente atribuído; usar a tela de consolidação. Administrador técnico e auditor podem ler, mas não validam dados. A autoria vem da sessão e do principal projetado, nunca de parâmetro enviado pelo cliente. A interface mantém máscaras; não há exportação cadastral.

Fonte contém nomes parciais. Correção do atributo derivado não é atualização da razão social institucional. A publicação existente continua com gates próprios. O resultado não participa da emissão de certidão.

Ao migrar ou instalar uma release, não rodar `npm run build` no checkout utilizado pelo serviço 8081. Instalar SHA já publicado com `scripts/piloto-real/release/instalar.mjs`; o build ocorre em diretório imutável separado. Parar/iniciar somente o piloto pelo PID verificado e pelos scripts próprios quando a atualização estiver pronta; preservar o SQLite, sessões, contas e banco. Não executar reset, indisponibilidade ou restauração como smoke.
