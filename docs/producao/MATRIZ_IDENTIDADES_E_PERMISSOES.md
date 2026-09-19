# Matriz de identidades e permissões

> **Para o DBA.** Este documento define **quatro identidades distintas** e o que
> cada uma pode fazer. Os scripts em
> [`scripts/dba/`](../../scripts/dba/) são revisáveis e idempotentes.
>
> **Nada aqui foi executado.** A instância de laboratório está em modo
> **somente Windows** (`IsIntegratedSecurityOnly = 1`), e a decisão de mudar isso
> é do dono do sistema, não da equipe técnica. Ver bloqueio **B-01** em
> [`BASELINE_PRODUCAO.md`](BASELINE_PRODUCAO.md).

---

## 1. Por que quatro identidades, e não uma

Hoje a aplicação, as migrações e o diagnóstico usam a **mesma** identidade
Windows do desenvolvedor (`TCM\20386`), que é `sysadmin` por pertencer a
`BUILTIN\Administradores`. A consequência medida:

- com terminal **elevado**, a guarda de runtime recusa conectar — corretamente,
  mas quatro gates deixam de rodar (`appdb:permissoes`, `curadoria:piloto`,
  `curadoria:reinicio`, prova de menor privilégio);
- com terminal **não elevado**, a prova de menor privilégio passa — mas ela está
  provando o comportamento de um **token restrito**, não o de uma conta que
  nunca teve o privilégio. São coisas diferentes: um token pode ser elevado de
  novo; uma conta sem o grant, não.

Em produção isso não é aceitável: o runtime precisa ser uma identidade que
**nunca** teve DDL, `sysadmin` nem `db_owner`.

---

## 2. As quatro identidades

| Identidade | Função | Pode | **Não pode** |
|---|---|---|---|
| `mvp_migrator` | aplica migrações | DDL nos schemas `app`, `dq`, `stage`, `curated`, `audit`; escrever em `audit.schema_migrations` | executar a aplicação HTTP (o startup recusa `APP_DB_OPERATION_MODE=migrator`) |
| `mvp_app_runtime` | API e jobs de curadoria | o que a migração `0002` concede ao papel `mvp_runtime` | DDL; `sysadmin`; `db_owner`; `DELETE` na trilha; `UPDATE/DELETE` em `audit.*`; ler a réplica |
| `mvp_source_reader` | leitura da réplica | `SELECT` **apenas** nas views/tabelas aprovadas da réplica | qualquer escrita; qualquer objeto fora da allowlist; acesso ao banco gravável do MVP |
| `mvp_backup_operator` | backup e restauração | `BACKUP DATABASE`/`BACKUP LOG` | ler dados de negócio; escrever nas tabelas |

**Separação essencial:** `mvp_app_runtime` e `mvp_source_reader` são contas
**distintas, em servidores distintos**. A aplicação nunca tem credencial que
alcance a origem, e o leitor da origem nunca tem credencial que escreva.

---

## 3. Pré-requisito: modo de autenticação

O laboratório está em **somente Windows**. Há dois caminhos, e a escolha é do
dono do sistema:

**Caminho A — login SQL dedicado.** Exige `LoginMode = 2` (misto) e reinício do
serviço. É a rota que os scripts abaixo assumem, porque é a que funciona
independentemente do domínio e a que `APP_DB_AUTH_MODE=sql` já suporta no código.

**Caminho B — conta de serviço Windows dedicada.** Mantém a autenticação
integrada. Exige uma conta de domínio (ou local) **sem privilégio
administrativo**, e que o serviço da aplicação rode sob ela. Não exige mudar o
`LoginMode`. É o caminho preferível **em produção** se a NTI já opera contas de
serviço.

Os grants dos §4 e §5 são **idênticos** nos dois caminhos; muda apenas a criação
do principal (`CREATE LOGIN ... WITH PASSWORD` vs. `CREATE LOGIN [DOMINIO\conta]
FROM WINDOWS`).

---

## 4. Verificação obrigatória após a criação

Rodar `scripts/dba/03_verificar_identidades.sql` com **cada** identidade. O
resultado esperado está no próprio script. Resumo do que **tem** que falhar:

| Teste | Identidade | Resultado exigido |
|---|---|---|
| `IS_SRVROLEMEMBER('sysadmin')` | runtime | **0** |
| `IS_MEMBER('db_owner')` | runtime | **0** |
| `CREATE TABLE` | runtime | **erro de permissão** |
| `DELETE FROM audit.audit_logs` | runtime | **erro de permissão** |
| `UPDATE audit.schema_migrations` | runtime | **erro de permissão** |
| `INSERT INTO app.rule_versions` | runtime | **erro de permissão** |
| `SELECT` em objeto fora da allowlist | source_reader | **erro de permissão** |
| qualquer `INSERT/UPDATE/DELETE` na réplica | source_reader | **erro de permissão** |

> Um teste de permissão que só verifica o que **funciona** não prova menor
> privilégio. O que prova é a lista acima — o que tem de **falhar**.

Depois disso, `npm run appdb:permissoes` deve fechar **86/86** com a conta de
runtime, **em terminal comum**, sem depender de token restrito.

---

## 5. Onde a senha vive

- **Nunca** no Git, no `package.json`, em linha de comando, no front-end ou em
  log.
- Em laboratório: só no `.env` (já em `.gitignore`, verificado).
- Em produção: no cofre institucional. Enquanto ele não for informado, o gate
  **PRD-12** fica `NÃO EXECUTADO` — não "aprovado com .env".
- A rotação não pode exigir recompilação: `APP_DB_PASSWORD` é lido do ambiente
  no start.

---

## 6. O que continua bloqueado depois disto

Criar as contas **não** destrava a réplica. Continuam pendentes:

- **B-02** conta de leitura na réplica (DBA) — o `mvp_source_reader` do §2 é a
  especificação dela;
- **B-03** rota de rede até a réplica (NTI);
- **B-04** mecanismo e periodicidade de atualização da réplica (DBA).

Sem B-04 a publicação continua recusada com `FONTE_DESATUALIZADA`, e **isso está
correto**: publicar achado de fonte com idade desconhecida é o que a guarda
existe para impedir.
