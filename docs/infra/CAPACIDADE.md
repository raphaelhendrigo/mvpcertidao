# Capacidade da estação do piloto (disco e SQL Server Express)

Medição de 07 e 08/10/2026, estação `WKS-RAMON`, SQL Server 2022 **Express** (instância `MVPCERTIDOES`), volume único `C:` de cerca de 200 GB. Este inventário vale para o piloto atual; os números mudam a cada carga e a cada release.

## 1. O que ocupa o disco

| Item | Tamanho | Observação |
|---|---:|---|
| `rfb_cnpj_202609` (dados) | 7,30 GB | base mensal da RFB; **73% do limite de 10 GB do Express** |
| `rfb_cnpj_202609` (log) | 0,26 GB | reduzido de 0,97 GB em 07/10 (`reduzir-log-rfb.ts`; recuperação SIMPLE) |
| ZIPs da RFB de 2026-09 (`rfb-dados-abertos\2026-09`) | 6,30 GB | reabaixáveis; SHA-256 no manifesto; remoção conferida pronta, não executada |
| Releases do piloto (`piloto-real\releases`, 11) | 2,6 GB | 0,24 GB cada; três precisam ficar (atual, anterior, última que subiu) |
| `mvp_certidoes_piloto_real_202609` | 0,20 GB + 0,14 GB de log | banco de trabalho do piloto |
| `mvp_certidoes_snapshot_real_20260923` | 0,08 GB | snapshot-base imutável |
| Bancos de ensaio e laboratório | 0,17 GB | `mvp_certidoes_ensaio*`, `mvp_certidoes_lab` |
| Backups pareados (`C:\sqlbackup\MVPCERTIDOES`) | 0,50 GB | cerca de 140 MB por backup; retenção do script: 10 |
| Evidências (`piloto-real\evidencias`) | 0,03 GB | só agregados, manifestos e logs |
| SQLite de autenticação | 0,2 MB | |
| `pagefile.sys` | 18,6 GB | gerenciado pelo Windows |
| `hiberfil.sys` | 6,4 GB | hibernação ligada |
| **Livre** | **6,6 GB** | oscilou entre 6,6 e 8,1 GB nos dois dias, sem ação do projeto (memória virtual e sistema) |

## 2. Distância de cada banco até os 10 GB do Express

| Banco | Dados | Folga até 10 GB | Crescimento esperado |
|---|---:|---:|---|
| `rfb_cnpj_202609` | 7,30 GB | 2,70 GB (27%) | a base da RFB cresce poucos centésimos de GB por mês (novos CNPJs); um mês novo é um banco novo, não crescimento deste |
| `mvp_certidoes_piloto_real_202609` | 0,20 GB | 9,8 GB | cada pedido guarda a avaliação completa (dezenas de KB); 10 mil pedidos ≈ 0,3 GB |
| `mvp_certidoes_snapshot_real_20260923` | 0,08 GB | 9,9 GB | imutável |

O limite de 10 GB vale por banco de dados (arquivos de dados; o log não conta). O risco real está só na base da RFB: o importador recusa a carga se o banco estimado passar de 95% (9,5 GB) e aborta em 92% de uso durante a carga.

## 3. Quando o disco acaba

- **No ritmo atual do piloto** (sem carga mensal), o crescimento é pequeno: releases (0,24 GB por instalação) e backups pareados (0,14 GB cada). Duas instalações por semana consomem cerca de 0,8 GB por semana; em cerca de 8 semanas o disco ficaria sem folga se nada for podado.
- **A carga do mês seguinte da RFB não cabe hoje.** O preflight calcula 7,3 GB de dados + 1,0 GB de log, com 20% de margem: 10 GB. Há 6,6 GB livres.

## 4. Rotação de novembro (base de 2026-10): viável com duas condições

| Cenário | Precisa (com margem) | Livre | Resultado |
|---|---:|---:|---|
| Hoje, baixando todos os ZIPs e mantendo-os | 18,1 GB | 6,6 GB | não cabe |
| Hoje, baixa-importa-descarta (pico = maior ZIP de 2,24 GB + banco) | 12,6 GB | 6,6 GB | não cabe |
| Depois de remover os ZIPs de 2026-09 (+6,3 GB), baixa-importa-descarta | 12,6 GB | 12,9 GB | **cabe**, com folga pequena (0,3 GB) |
| Idem, podando também as releases antigas (+1,9 GB) | 12,6 GB | 14,8 GB | cabe com 2,2 GB de folga |

Durante a rotação os dois meses coexistem. Depois da troca e da conferência, o descarte de `rfb_cnpj_202609` devolve 7,6 GB.

Comandos prontos (o responsável executa; nada foi apagado):

```powershell
npx tsx scripts/receita/remover-zips-conferidos.ts --mes 2026-09
npx tsx scripts/receita/remover-zips-conferidos.ts --mes 2026-09 --confirmo remover-zips-2026-09
node scripts/piloto-real/release/podar-releases.mjs --confirmo podar-releases
npx tsx scripts/receita/rotacionar-mes-rfb.ts --mes 2026-10 --descartar-zips --plano
```

O primeiro só mostra o plano. Em 07/10 ele conferiu 23 ZIPs: SHA-256 local igual ao do manifesto, todos `CONCLUIDO` com o mesmo SHA no banco e o mês publicado. A remoção libera 6,30 GB.

## 5. Opções de médio prazo para a infraestrutura

| Opção | Resolve | Custo e observação |
|---|---|---|
| Desligar a hibernação (`powercfg /h off`) | +6,4 GB imediatos | decisão da infraestrutura; a estação não precisa hibernar |
| Fixar o tamanho do `pagefile.sys` | estabiliza o espaço livre (hoje 18,6 GB e variável) | decisão da infraestrutura |
| Disco maior (ou um segundo volume para dados e ZIPs) | elimina a falta de espaço na rotação | o preflight já sabe tratar dados e ZIPs em volumes diferentes |
| SQL Server Standard, ou banco em servidor institucional | remove o limite de 10 GB por banco | licença ou hospedagem institucional |
| Base da RFB em servidor institucional, compartilhada | tira 7 a 15 GB desta estação e evita uma cópia por sistema | exige acordo com o NTI; o piloto passa a ler pela mesma interface (`ProvedorReceitaCnpj`) |
| API oficial da RFB (pendência 16) | dispensa a base mensal | contrato ou convênio |

Recomendação técnica: no curto prazo, remover os ZIPs de 2026-09 e podar as releases antes de novembro; no médio prazo, levar a base da RFB a um servidor institucional, que resolve disco e limite ao mesmo tempo.
