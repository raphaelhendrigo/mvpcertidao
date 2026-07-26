# Histórico de atualização — SQL Server 2022 Express (instância `MVPCERTIDOES`)

Registro de versão, decisões e evidências de patching. Nenhuma atualização é
aplicada sem backup verificado, checkpoint Git e plano de rollback.

## Estado atual

| Campo | Valor | Verificado em |
|---|---|---|
| `ProductVersion` | **`16.0.1000.6`** | 2026-07-26 |
| `ProductLevel` | **RTM** | 2026-07-26 |
| `ProductUpdateLevel` | *(vazio — nenhum CU/GDR aplicado)* | 2026-07-26 |
| Edição | Express Edition (64-bit) | 2026-07-26 |

## Consulta oficial (2026-07-26)

Página consultada:
`https://learn.microsoft.com/en-us/troubleshoot/sql/releases/sqlserver-2022/build-versions`

A instância está em **RTM**, o build inicial. A página oficial lista cumulative
updates para SQL Server 2022 até pelo menos **CU26**, ou seja, a instância está
**muitos CUs atrás** do disponível.

## Decisão: NÃO aplicar nesta rodada

**Status: BLOQUEIO DOCUMENTADO — pendente de janela e de confirmação do NTI.**

Razões, na ordem de peso:

1. **Requer reinício de serviço e possivelmente da máquina.** O patch para o
   engine derruba `MSSQL$MVPCERTIDOES`. Antes disso é preciso encerrar o Node,
   liberar o lock do SQLite e registrar o estado — passos que exigem a
   confirmação explícita do autor, que não pode ser presumida.
2. **Política institucional não verificada.** A estação está no domínio
   `tcm.gov.br`. Instalar atualização de servidor de banco fora da janela e do
   canal do NTI pode conflitar com a gestão de patches da instituição. Isso é
   decisão do autor com o NTI, não do agente.
3. **O risco mitigado é baixo neste contexto.** A instância só escuta em
   `localhost,14333`, sem regra de firewall, sem SQL Browser, com autenticação
   Windows e `sa` desabilitado. A superfície remota é **nula**: um atacante
   precisaria já estar autenticado na máquina. Isso **não** dispensa o patch —
   apenas retira a urgência de aplicá-lo sem janela.
4. **A rodada priorizou defeitos exploráveis já confirmados** (escrita no
   arquivo de rollback, retry duplicando escrita, privilégio acima do
   documentado, CSP ausente), todos corrigidos e testados.

## Pré-requisitos já satisfeitos para quando a janela existir

- [x] **Backup FULL verificado** — executado em 2026-07-26,
      `mvp_certidoes_lab-FULL-20260726-040618.bak` (9,9 MB),
      SHA-256 `09D7F251…6209A7`, `RESTORE VERIFYONLY WITH CHECKSUM` OK.
- [x] **Restore testado** em `mvp_certidoes_lab_restore_test`: 16 tabelas,
      66 constraints, contagens, migrations e amostra **idênticas** ao original;
      banco de teste removido após a validação; backups preservados.
- [x] **Checkpoint Git** — commits locais da rodada (sem push).
- [x] **Rollback** documentado em `SQL_SERVER_LOCAL_ROLLBACK.md`.
- [x] **Versão anterior registrada** — `16.0.1000.6` (esta tabela).

## Procedimento para aplicar (quando autorizado)

1. Confirmar na página oficial o **CU/GDR vigente** e o **número KB** no dia.
2. Baixar **somente** de `download.microsoft.com` / Microsoft Update Catalog.
3. **Validar antes de executar**:
   ```powershell
   Get-FileHash  .\SQLServer2022-KB<KB>-x64.exe -Algorithm SHA256
   Get-AuthenticodeSignature .\SQLServer2022-KB<KB>-x64.exe   # deve ser Valid / Microsoft Corporation
   ```
   Conferir que o pacote se aplica à **edição Express** e à versão instalada.
4. Novo **backup FULL + VERIFYONLY** imediatamente antes.
5. Encerrar o Node, confirmar que nenhum `*.writelock` está ativo, registrar o estado.
6. Aplicar o pacote em **PowerShell elevado**; não desativar UAC, firewall, EDR
   nem política de domínio em nenhum momento.
7. Se pedir reinício: **pedir confirmação**, reiniciar, e ao voltar executar
   `npm run preflight` e `npm run diagnostics`.
8. Registrar aqui: data, KB, versão anterior → nova, duração, reinício (s/n) e
   resultado do preflight.

## Registro de aplicações

| Data | KB | De | Para | Reinício | Backup prévio | preflight | Observação |
|---|---|---|---|---|---|---|---|
| — | — | — | — | — | — | — | *nenhuma atualização aplicada até o momento* |
