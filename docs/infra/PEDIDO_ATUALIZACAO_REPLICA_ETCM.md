# Pedido ao DBA/NTI: atualização da cópia do eTCM usada pelo piloto de certidões

Texto pronto para envio pelo responsável pelo projeto. Medição feita em 07/10/2026 com a conta de leitura já configurada (sem sysadmin e sem db_owner), sem pedir nem tentar privilégio novo. A evidência completa, só com datas e contagens, está fora do Git: `piloto-real/evidencias/frescor-etcm-20261007.json`.

---

**Assunto:** atualização da cópia do banco `etcm` (`SQL2022-4:1433`) usada pelo piloto de certidões — parada em 23/06/2026

Prezados,

O piloto de emissão de certidões do Tribunal lê uma cópia do banco `etcm` na instância `SQL2022-4` (porta 1433), banco `etcm`. Essa cópia parou em **23/06/2026** e não recebeu nenhum dado novo desde então.

## 1. O que observamos

| Evidência (leitura comum, sem privilégio especial) | Valor |
|---|---|
| Última autuação (`etce.processo.data_autuacao`) | 23/06/2026 |
| Última alteração cadastral (`comum.pessoa.data_ultima_alteracao`) | 23/06/2026 |
| Última inclusão de pessoa (`comum.pessoa.data_inclusao`) | 23/06/2026 |
| Data de criação do banco `etcm` nesta instância (`sys.databases.create_date`) | **24/06/2026 17h38** |
| Modelo de recuperação | SIMPLE |
| Banco assinante de replicação (`is_subscribed`) | não |
| Última alteração de objeto do esquema (`sys.objects.modify_date`) | 23/06/2026 22h06 |
| Histórico de restauração visível em `msdb.dbo.restorehistory` | nenhum registro |

A curva mensal deixa a parada evidente (linhas por mês):

| Mês | Processos autuados | Alterações cadastrais | Pessoas incluídas |
|---|---:|---:|---:|
| nov/2025 | 647 | 511 | 515 |
| dez/2025 | 229 | 333 | 192 |
| jan/2026 | 231 | 253 | 192 |
| fev/2026 | 400 | 412 | 351 |
| mar/2026 | 510 | 442 | 425 |
| abr/2026 | 491 | 690 | 488 |
| mai/2026 | 429 | 489 | 350 |
| jun/2026 (até dia 23) | 275 | 382 | 265 |
| jul/2026 | 0 | 0 | 0 |
| ago/2026 | 0 | 0 | 0 |
| set/2026 | 0 | 0 | 0 |
| out/2026 | 0 | 0 | 0 |

A leitura que fazemos (a confirmar por vocês): o banco foi **criado em 24/06/2026 a partir de uma carga pontual** feita depois do expediente de 23/06, e não é uma replicação contínua que parou. Ele não é assinante de replicação e não há restauração registrada visível para a nossa conta.

## 2. Impacto

- Toda minuta de certidão emitida pelo piloto exige que um servidor confira manualmente, no eTCM de produção, o período posterior a 23/06/2026. Em 08/10/2026 esse trecho já tinha 106 dias.
- Um processo autuado depois de 23/06/2026 não aparece para o sistema. A certidão afirma a inexistência de processo, então esse é exatamente o erro que ela não pode cometer. Hoje ele é coberto só pela conferência humana.
- Enquanto a cópia estiver parada, não há como medir a emissão sem conferência (pendência 14 da Coordenadoria Processual).

## 3. O que pedimos

1. **Atualizar a cópia do `etcm`** em `SQL2022-4` com a produção e **mantê-la atualizada**. A forma é decisão de vocês: replicação transacional, log shipping, restauração agendada de backup ou carga ETL.
2. **Frequência mínima diária**, de preferência com a atualização concluída antes das 8h. Com atraso de até 1 dia, o sistema deixa de exigir a conferência do trecho descoberto (tolerância configurada: 1 dia).
3. **Manter o mesmo servidor, banco e nomes de tabela** (`SQL2022-4`, banco `etcm`, esquemas `comum` e `etce`). Se algo mudar, nos avisem antes.
4. **Informar quando a atualização for retomada**, para recoletarmos o recorte do piloto.

## 4. Conta de conexão dedicada (consolida o pedido anterior)

Hoje o piloto usa a conta de rede de uma pessoa, sem sysadmin e sem db_owner. Pedimos uma **conta técnica dedicada, só de leitura**, com SELECT apenas no que o piloto usa:

| Tabela | Colunas |
|---|---|
| `comum.pessoa` | `cod`, `nome`, `data_ultima_alteracao`, `data_inclusao` |
| `comum.pessoa_juridica` | `cod_pessoa`, `cnpj`, `razao_social` |
| `comum.pessoa_fisica` | `cod_pessoa` e o predicado de existência de `cpf` (o valor do CPF não é lido) |
| `etce.interessado_processo` | `cod_pessoa`, `cod_processo` |
| `etce.processo` | `cod`, `ano`, `cod_nivel_sigilo`, `cod_competencia`, `cod_tipo_processo`, `data_autuacao` |
| `etce.tipo_processo` | `cod`, `sigla`, `nome` |
| `comum.tipo_classificacao` | `cod`, `descricao` |
| Consolidação de pessoas (`comum.tConsolidacaoPessoa` e itens, status) | colunas de chave, pessoa principal, pessoa substituída e status |

Sem permissão de escrita, sem `VIEW SERVER STATE`, sem acesso a `msdb`. A conta seria usada só pelos jobs de coleta, que rodam em transação de leitura e não guardam CPF.

## 5. Como validaremos

Depois da atualização, rodaremos o mesmo diagnóstico somente leitura:

```powershell
node --env-file=../mvp-certidoes-etcm/.env --import tsx scripts/piloto-real/diagnosticar-frescor-etcm.ts --saida ../piloto-real/evidencias/frescor-etcm-AAAAMMDD.json
```

Esperamos ver a última autuação e a última alteração cadastral na véspera (ou no próprio dia) e a curva mensal sem o degrau de julho. Em seguida, o sistema registra a medição e recomenda recoletar:

```powershell
powershell -NoProfile -File scripts/piloto-real/rebaixado.ps1 -Diretorio C:\Users\20386\certidao\mvp-emissao -Comando "npx tsx scripts/piloto-real/emissao.ts --verificar-frescor ../piloto-real/evidencias/frescor-etcm-AAAAMMDD.json" -Saida ../piloto-real/evidencias/verificar-frescor-AAAAMMDD.txt
```

Ficamos à disposição para explicar o uso e mostrar o diagnóstico.

Atenciosamente,

(responsável pelo projeto)
