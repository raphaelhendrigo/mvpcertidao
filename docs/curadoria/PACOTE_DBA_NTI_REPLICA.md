# Pacote DBA/NTI — leitura da réplica pelo detector de curadoria

| | |
|---|---|
| Versão | 1.0 — 18/09/2026 |
| Solicitante | equipe técnica do MVP de certidões (TCM-SP) |
| Objeto | autorizar **leitura** de um recorte da réplica do e-TCM por um job de detecção |
| Escrita na origem | **nenhuma**, em nenhum modo, por construção |
| Estado | **aguardando decisão do DBA e do NTI** |

> Este documento é para ser lido pelo DBA e pelo NTI. Ele descreve o que a
> aplicação precisa ler, com quais permissões, e como comprovar que nada é
> escrito. Não pede acesso a produção: pede acesso à **réplica**.

---

## 1. O que se pede, em uma frase

Uma conta de banco com **`SELECT` em duas tabelas** de um esquema, e autorização
de rede para que a aplicação alcance o servidor da réplica.

Nada além disso. Sem DDL, sem DML, sem `db_datareader` no banco inteiro, sem
acesso à produção.

---

## 2. O recorte, e por que este e não outro

O robô procura **um** padrão nesta primeira integração:

> **o mesmo CNPJ aparecendo em vários cadastros de pessoa jurídica.**

A escolha é deliberada e está registrada no código (`deteccao.ts`). O padrão de
maior volume — CNPJ ausente — alcança **22.039 dos 25.542** cadastros históricos
e **não** é acionável item a item: uma fila com 22 mil itens indistintos garante
que ninguém revise nada. O recorte pedido aqui produz poucas centenas de casos,
cada um com evidência suficiente para uma pessoa decidir.

### 2.1 Consulta de leitura (paginada)

```sql
SELECT TOP (@lote)
  pj.cnpj                         AS chave,
  COUNT(DISTINCT pe.cod)          AS cadastros,
  MIN(pe.nome)                    AS nomeExemplo,
  COUNT(DISTINCT pj.razao_social) AS razoesSociaisDistintas
FROM comum.pessoa_juridica pj
INNER JOIN comum.pessoa pe ON pe.cod = pj.cod_pessoa
WHERE pj.cnpj IS NOT NULL
  AND LEN(LTRIM(RTRIM(pj.cnpj))) > 0
  AND pj.cnpj > @ultimaChave
GROUP BY pj.cnpj
HAVING COUNT(DISTINCT pe.cod) > 1
ORDER BY pj.cnpj;
```

**Decisões que afetam o impacto na fonte, e o motivo de cada uma:**

- **`TOP (@lote)` limita no servidor.** O padrão é 200 linhas por lote. Sem isso,
  um recorte maior que o esperado viria inteiro para a memória da aplicação.
- **Paginação por `cnpj > @ultimaChave`, e não por `OFFSET`.** `OFFSET` relê e
  descarta as páginas anteriores a cada lote: o custo cresce com o quadrado do
  número de lotes. A chave é comparada como **texto** — convertê-la para número
  faria CNPJs com zero à esquerda colidirem.
- **Sem `NOLOCK`.** `NOLOCK` não é "ler sem atrapalhar": é ler linhas que podem
  estar sendo escritas. Um detector que lê sujo produz achado sobre um estado que
  nunca existiu, e um revisor decidiria sobre ele. Se a concorrência for uma
  preocupação real na réplica, a solicitação é que o DBA avalie
  `READ_COMMITTED_SNAPSHOT` **no banco**, e não que a aplicação leia sujo.
- **Teto por execução.** No máximo 50 lotes e 200 casos criados por execução
  (`--max-lotes`, `--teto`). Execução que alcança o teto é marcada `PARCIAL`, não
  "concluída".
- **Timeout** por requisição, herdado de `SQLSERVER_REQUEST_TIMEOUT_MS`.

### 2.2 Consulta do total declarado (uma vez por execução)

```sql
SELECT COUNT(*) AS total
FROM (
  SELECT pj.cnpj
  FROM comum.pessoa_juridica pj
  INNER JOIN comum.pessoa pe ON pe.cod = pj.cod_pessoa
  WHERE pj.cnpj IS NOT NULL
    AND LEN(LTRIM(RTRIM(pj.cnpj))) > 0
  GROUP BY pj.cnpj
  HAVING COUNT(DISTINCT pe.cod) > 1
) AS recorte;
```

Ela existe para a **cobertura ter denominador**. Sem este número, a execução
**nunca** pode ser marcada `CONCLUIDO` — e esse é o comportamento correto:
"li tudo o que apareceu" não é o mesmo que "li tudo o que existe".

### 2.3 Consultas do preflight

```sql
-- identidade verificada DEPOIS de conectar
SELECT DB_NAME() AS bancoConectado,
       CAST(SERVERPROPERTY('InstanceName') AS nvarchar(128)) AS instancia,
       SUSER_SNAME() AS principal,
       IS_SRVROLEMEMBER('sysadmin') AS ehSysadmin,
       IS_ROLEMEMBER('db_owner')    AS ehDbOwner,
       CAST(SERVERPROPERTY('ProductVersion') AS nvarchar(60)) AS versaoProduto;

-- colunas exigidas pelo read model
SELECT c.TABLE_SCHEMA, c.TABLE_NAME, c.COLUMN_NAME, c.DATA_TYPE
FROM INFORMATION_SCHEMA.COLUMNS c
WHERE (c.TABLE_SCHEMA = 'comum' AND c.TABLE_NAME = 'pessoa'
         AND c.COLUMN_NAME IN ('cod', 'nome'))
   OR (c.TABLE_SCHEMA = 'comum' AND c.TABLE_NAME = 'pessoa_juridica'
         AND c.COLUMN_NAME IN ('cod_pessoa', 'cnpj', 'razao_social'));
```

---

## 3. Permissões mínimas

```sql
-- No servidor da RÉPLICA, no banco da réplica:
CREATE LOGIN [TCM\svc_mvp_curadoria_ro] FROM WINDOWS;   -- ou login SQL dedicado
GO
USE [<banco_da_replica>];
GO
CREATE USER [TCM\svc_mvp_curadoria_ro] FOR LOGIN [TCM\svc_mvp_curadoria_ro];
GO

-- SELECT em DUAS tabelas. Nao no schema, nao no banco.
GRANT SELECT ON OBJECT::comum.pessoa           TO [TCM\svc_mvp_curadoria_ro];
GRANT SELECT ON OBJECT::comum.pessoa_juridica  TO [TCM\svc_mvp_curadoria_ro];

-- O preflight precisa enxergar as colunas que vai ler.
GRANT VIEW DEFINITION ON OBJECT::comum.pessoa          TO [TCM\svc_mvp_curadoria_ro];
GRANT VIEW DEFINITION ON OBJECT::comum.pessoa_juridica TO [TCM\svc_mvp_curadoria_ro];

-- Defesa em profundidade: nega explicitamente o que a aplicacao nunca faz.
DENY INSERT, UPDATE, DELETE, ALTER ON SCHEMA::comum TO [TCM\svc_mvp_curadoria_ro];
GO
```

**O que NÃO se pede, e por quê:**

| Não se pede | Motivo |
|---|---|
| `db_datareader` | dá leitura no banco inteiro; o job precisa de duas tabelas |
| `sysadmin` / `db_owner` | **o preflight da aplicação RECUSA rodar com essa identidade** — com privilégio de escrita, "zero escrita" seria promessa do código e não propriedade do banco |
| acesso a produção | `production_readonly` existe no código e está **desativado**, exigindo dois reconhecimentos separados para ligar |
| `VIEW SERVER STATE` | não é necessário |

---

## 4. Como comprovar zero escrita

Três provas independentes, em ordem de força:

1. **Permissão.** Com o `DENY` acima, uma tentativa de escrita falha no banco,
   independentemente do que o código faça. É a prova que não depende de
   confiança no software.
2. **Preflight.** Antes do primeiro lote, a aplicação consulta a própria
   identidade e **recusa executar** se ela for `sysadmin` ou `db_owner`
   (`IDENTIDADE_PRIVILEGIADA`). Também recusa se o banco ao qual a conexão
   chegou não for o configurado (`BANCO_INESPERADO`) — verificado **depois** de
   conectar, porque o nome no arquivo de configuração não prova onde a conexão
   foi parar.
3. **Auditoria do DBA.** Sugere-se ligar uma sessão de Extended Events filtrando
   o login dedicado por `sql_batch_completed` durante o *dry run*:

```sql
CREATE EVENT SESSION [auditoria_mvp_curadoria] ON SERVER
ADD EVENT sqlserver.sql_batch_completed (
  ACTION (sqlserver.client_app_name, sqlserver.database_name, sqlserver.username)
  WHERE sqlserver.username = N'TCM\svc_mvp_curadoria_ro'
)
ADD TARGET package0.event_file (SET filename = N'auditoria_mvp_curadoria.xel');
GO
ALTER EVENT SESSION [auditoria_mvp_curadoria] ON SERVER STATE = START;
```

Ao final, todo comando registrado deve começar por `SELECT` ou `RESTORE
FILELISTONLY`. Qualquer outra coisa é um defeito a reportar.

---

## 5. Execução em *dry run* — o primeiro passo pedido

```
npm run curadoria:detectar -- --escopo operacao:cnpj-varios-cadastros --fila OPERACAO
```

**Sem `--confirmar`, o job roda em *dry run*:** lê, aplica a triagem, conta e
**não cria nenhum caso**. É o modo que se pede para autorizar primeiro, porque
ele prova que a leitura funciona sem alimentar fila nenhuma.

Resultado esperado no *dry run*:

```
[deteccao] escopo=operacao:cnpj-varios-cadastros fila=OPERACAO modo=replica snapshot=replica-...
[deteccao] regras=deteccao-v1 DRY RUN (nada sera gravado)
[deteccao] execucao <uuid> — CONCLUIDO | PARCIAL
[deteccao] lidos=N elegiveis=N detectados=N duplicados=0 rejeitados=N erro=0 lotes=N
[deteccao] cobertura: ...
```

Para gravar, depois de autorizado:

```
npm run curadoria:detectar -- --escopo operacao:cnpj-varios-cadastros --fila OPERACAO --confirmar
```

### 5.1 Configuração que o NTI precisa liberar

| Variável | Valor | O que significa |
|---|---|---|
| `SQLSERVER_HOST` | servidor da réplica | rede: a VM da aplicação precisa alcançar a porta |
| `SQLSERVER_DATABASE` | banco da réplica | conferido **depois** de conectar |
| `SQLSERVER_AUTH_MODE` | `windows` ou `sql` | com a conta dedicada da §3 |
| `SQLSERVER_READONLY` | `true` | bloqueio adicional na aplicação |
| `FONTE_MODO` | `replica` | sem isto, a fila `OPERACAO` **recusa** receber casos |

---

## 6. Atualidade da réplica — a pergunta que ainda não tem resposta

Esta é a pendência que mais importa, e ela **não é técnica**: é uma informação
que só o DBA tem.

O repositório registra que a réplica **não tem SLA de atualização declarado**. A
aplicação trata isso com honestidade: enquanto o mecanismo não for confirmado,
`fonteSustentaPublicacao()` devolve `false` e **a publicação na camada curada
fica bloqueada** — verificado contra o banco real.

**A detecção funciona mesmo assim.** Casos nascem com procedência declarada e
atualidade `DESCONHECIDA`; o que não acontece é publicar a partir deles.

### 6.1 O que se pede que o DBA responda

| Pergunta | Por que importa |
|---|---|
| Qual o **mecanismo** de atualização? | cópia restaurada é **estática**: não recebe nada depois da restauração |
| Com que **periodicidade**? | define a tolerância de idade aceitável |
| Existe um **instante** consultável da última atualização? | um instante **medido** no banco vale mais que um declarado no arquivo de configuração |
| Há tabelas ou períodos **não cobertos**? | um revisor que não sabe da lacuna conclui "não consta" onde o correto é "não coberto" |

Mecanismos que o sistema reconhece: `COPIA_RESTAURADA` (estático),
`REPLICACAO_TRANSACIONAL`, `ALWAYS_ON_SECUNDARIA`, `LOG_SHIPPING`, `CDC`,
`CHANGE_TRACKING` (contínuos) e `DESCONHECIDO` — que é o padrão e **não** é um
campo mal preenchido: é a resposta correta enquanto ninguém tiver perguntado.

---

## 7. Cancelamento, retomada e reconciliação

| Situação | O que fazer | O que acontece |
|---|---|---|
| Precisa parar agora | `npm run curadoria:detectar -- --cancelar <id> --motivo "..."`, ou o botão na tela de indicadores | o job para **no limite do lote seguinte**, com checkpoint gravado. Nenhum lote fica pela metade |
| A conexão caiu | nada | a execução vira `FALHOU`; o que foi confirmado até o checkpoint permanece |
| Retomar | rodar o mesmo comando | retoma **a mesma execução**, do checkpoint, sem duplicar caso (o `fingerprint` reencontra o existente) |
| Começar do zero | acrescentar `--nova` | abre execução nova; a anterior fica registrada |
| O processo morreu sem encerrar | nada | o *lease* expira e a execução vira `FALHOU`, liberando o escopo. Sem isso, o escopo ficaria travado para sempre |
| Conferir o que aconteceu | `npm run curadoria:detectar -- --status` | estado, cobertura, contagens e checkpoint de cada execução |

**Duas execuções do mesmo escopo não rodam juntas.** A exclusão é um índice
único filtrado no banco **próprio** — nenhuma tabela da réplica é travada.

---

## 8. Matriz de responsabilidade

| Item | DBA | NTI | CP | Equipe técnica |
|---|---|---|---|---|
| Criar a conta de leitura dedicada (§3) | **executa** | — | — | solicita |
| Confirmar o mecanismo e a periodicidade (§6) | **responde** | — | — | registra na configuração |
| Autorizar a rota de rede até a réplica | — | **decide** | — | solicita |
| Autorizar a execução em *dry run* | concorda | **decide** | — | executa |
| Autorizar a execução com gravação | concorda | **decide** | ciente | executa |
| Auditar zero escrita (§4) | **executa** | — | — | fornece a janela |
| Homologar a política de dupla revisão | — | — | **decide** | implementa |
| Avaliar os casos detectados | — | — | **executa** | dá suporte |
| Definir a tolerância de idade da fonte | opina | — | **decide** | configura |
| Backup e restauração do banco próprio | **executa** | — | — | fornece o runbook |

---

## 9. Classificação honesta do estado atual

Três coisas diferentes, que este documento não mistura:

| | Estado |
|---|---|
| **Implementação pronta** | **sim** — job retomável, checkpoint, preflight, cancelamento, cobertura declarada e teste automatizado da retomada |
| **Integração na réplica executada** | **não** — depende da conta de leitura e da autorização de rede |
| **Dados avaliados pela CP** | **não** — depende do item anterior |

Nenhum *fixture* é apresentado como integração. A fila de `OPERACAO` está
vazia, e a tela de indicadores diz isso com todas as letras: *"a fila está
vazia; isto NÃO significa que não há problemas na base"*.
