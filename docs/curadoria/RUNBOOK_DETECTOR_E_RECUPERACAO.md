# Runbook — detector, backup, restauração e incidentes

**Para quem:** administração técnica do MVP.
**Base:** migration `0007`, `jobDeteccao.ts`, ADR-020, ADR-022.

---

## 1. O detector, em uma página

| | |
|---|---|
| Aciona por | linha de comando (`npm run curadoria:detectar`) |
| Acompanha por | tela **Indicadores** e `-- --status` |
| Cancela por | tela **Indicadores** ou `-- --cancelar <id>` |
| Escreve em | **apenas** no banco próprio do MVP |
| Lê de | a réplica, **somente leitura**, com preflight |

**Por que não há botão de "executar" na tela:** a leitura da réplica dura
minutos e a aplicação é de processo único — disparar dali faria o sistema inteiro
parar de responder para todo mundo.

---

## 2. Executar

```bash
# 1) ENSAIO. Le, tria, conta e NAO grava nada.
npm run curadoria:detectar -- --escopo operacao:cnpj-varios-cadastros --fila OPERACAO

# 2) GRAVANDO. Exige --confirmar, sempre.
npm run curadoria:detectar -- --escopo operacao:cnpj-varios-cadastros --fila OPERACAO --confirmar

# 3) Conferir o que aconteceu.
npm run curadoria:detectar -- --status
```

### Opções que importam

| Opção | Padrão | Quando mexer |
|---|---|---|
| `--lote N` | 200 | o DBA pedir lotes menores por causa de carga |
| `--max-lotes N` | 50 | limitar o tempo total de uma execução |
| `--teto N` | 200 | limitar quantos casos entram na fila de uma vez |
| `--lease N` | 10 min | ambiente lento; é o prazo sem sinal de vida antes de o escopo ser liberado |
| `--nova` | — | começar do zero em vez de retomar |
| `--exigir-atualidade` | — | recusar rodar se a fonte não sustentar conclusão negativa |

### O escopo

O escopo é a **unidade de exclusividade**: duas execuções do mesmo escopo não
rodam ao mesmo tempo. Use um nome estável por recorte
(`operacao:cnpj-varios-cadastros`), e não um nome com data — senão a retomada
nunca encontra a execução anterior.

---

## 3. Ler o resultado

```
[deteccao] execucao <uuid> — CONCLUIDO
[deteccao] lidos=1240 elegiveis=1240 detectados=87 duplicados=1153 rejeitados=0 erro=0 lotes=7
[deteccao] cobertura: Cobertura completa do recorte declarado (1240/1240).
```

**As contagens fecham por construção**, e o job recusa dizer "concluído" quando
não fecham:

- `lidos = elegíveis + rejeitados + com erro`
- `elegíveis = detectados + duplicados`

| Estado | O que significa | O que fazer |
|---|---|---|
| `CONCLUIDO` | cobriu o recorte declarado, sem truncar e sem lote perdido | nada |
| `PARCIAL` | **parte do recorte não foi avaliada** | ver §4 |
| `CANCELADO` | alguém mandou parar | retomar quando quiser |
| `FALHOU` | erro no meio | retomar: continua do checkpoint |
| `EM_EXECUCAO` | rodando | acompanhar |

> **`PARCIAL` não é "concluído com menos resultados".** O que não aparece na fila
> pode simplesmente não ter sido lido. Comunicar isso à CP é obrigatório.

---

## 4. Por que uma execução saiu `PARCIAL`

| Causa | Como reconhecer | O que fazer |
|---|---|---|
| Teto de casos | `truncado` marcado, `detectados` = valor de `--teto` | rodar de novo: retoma do checkpoint e pega o resto |
| Teto de lotes | `truncado` marcado, `lotes` = `--max-lotes` | idem |
| Total não declarado | `cobertura: não calculável` | a consulta de total falhou ou a fonte não respondeu; conferir com o DBA |
| Lote perdido | problema `LOTE_PERDIDO` no relatório | **investigar**: um lote foi lido e não confirmado. Não retomar cegamente |
| Contagem não fecha | `LIDOS_NAO_FECHAM` ou `ELEGIVEIS_NAO_FECHAM` | **é defeito**. Registrar e reportar |

---

## 5. Cancelar com segurança

```bash
npm run curadoria:detectar -- --cancelar <execucaoId> --motivo "janela de manutencao do DBA"
```

Ou pelo botão na tela **Indicadores** (exige competência de administração
técnica — operar o detector não é curadoria negocial).

O cancelamento **não mata** o processo: marca o pedido, e o job para **no limite
do lote seguinte**, com checkpoint gravado. Nenhum lote fica pela metade.

---

## 6. Retomada

Rodar o mesmo comando, com o mesmo escopo. O job:

1. encontra a execução `FALHOU` ou `PARCIAL` mais recente daquele escopo;
2. **reabre a mesma execução** — mesmo id, mesmas contagens acumuladas;
3. continua do checkpoint (lote e última chave confirmados).

**Execução `CANCELADO` não é retomada automaticamente.** Alguém mandou parar, e
reabrir sozinho contrariaria a decisão. Para retomar um cancelado, use `--nova`.

**Reprocessar não duplica**: o `fingerprint` do achado reencontra o caso
existente. Verificado em teste automatizado.

---

## 7. Processo morreu sem encerrar

O *lease* expira (padrão 10 min sem sinal de vida) e a execução vira `FALHOU`,
liberando o escopo. Sem isso, o escopo ficaria travado para sempre e ninguém mais
poderia rodar aquele recorte.

O que foi confirmado até o último checkpoint **permanece válido**.

---

## 8. Backup e restauração

### 8.1 O que precisa ser salvo, e por quê

| O quê | Onde | Contém |
|---|---|---|
| Banco da curadoria (SQL Server) | `APP_DB_DATABASE` | casos, decisões, propostas, publicações, projeções de identidade, trilhas |
| Base de autenticação (sql.js) | `SQLITE_PATH` | usuários, sessões, **estado do provisionamento** |

**São dois backups, em dois instantes.** Não existe transação distribuída entre
eles (ADR-022), e é isso que cria o risco abaixo.

### 8.2 Ordem recomendada

1. **Primeiro a base de autenticação** (`data/app.sqlite`). Ela é pequena e
   contém a *intenção* de provisionamento.
2. **Depois o banco da curadoria.**

Nessa ordem, se os dois instantes divergirem, o banco da curadoria estará
**à frente** — e o efeito é uma projeção sem intenção correspondente, que é
inofensiva. Na ordem inversa, o efeito é uma **decisão sem autor projetado**,
que é pior.

### 8.3 RPO e RTO propostos (a homologar com a CP)

| | Proposta | Racional |
|---|---|---|
| **RPO** | 24 h durante o piloto | o volume é de dezenas de decisões por dia; perder um dia significa refazer o trabalho de um dia, não perder dado institucional — a origem continua intacta |
| **RTO** | 4 h | a curadoria não emite certidão; a operação principal do MVP continua funcionando com o módulo fora do ar |

Os dois números são **propostas da equipe técnica**, não decisões tomadas.

### 8.4 Ensaiar

```bash
npm run curadoria:recuperacao
```

O ensaio faz backup `COPY_ONLY`, restaura numa **cópia com outro nome** (o banco
de trabalho não é tocado), compara as tabelas que sustentam autoria, simula a
divergência de uma restauração para instante anterior e derruba a cópia.

Resultado verificado em 18/09/2026: **8/8**, backup de 12,9 MB em 945 ms e
restauração em 1 027 ms.

> O 8/8 exige o laboratório **populado**: a simulação de divergência precisa de
> ao menos uma projeção para apagar. Num laboratório limpo o script reporta
> **6/6** e declara a etapa como *PULADA*, dizendo qual comando rodar antes
> (`npm run curadoria:piloto`). Ele nunca "passa" fingindo ter testado.

### 8.5 Restauração de verdade — o que fazer depois

1. Restaure **os dois** lados para instantes tão próximos quanto possível.
2. Suba a aplicação.
3. Entre como administrador e abra **Usuários**.
4. Rode **Reconciliar agora**.
5. Confira a tela: qualquer pendente que restar significa que aquele usuário
   existe na fonte e não no banco da curadoria.

**O que a reconciliação recupera:** a projeção e os perfis, a partir da intenção
guardada na fonte de autenticação.

**O que ela NÃO recupera:** as **decisões** gravadas depois do instante do
backup do SQL Server. Elas existiam só lá. Não há como reconstruí-las, e a
equipe precisa comunicar à CP **quais casos** voltaram a um estado anterior.

**O que o sistema garante mesmo assim:** nenhuma decisão é gravada com autoria
errada. Sem projeção, `carregarSujeito` devolve principal nulo e toda escrita é
recusada com `USUARIO_NAO_PROVISIONADO` — verificado no ensaio.

---

## 9. Incidentes comuns

| Sintoma | Causa provável | Ação |
|---|---|---|
| `CURADORIA_SEM_BANCO` (503) | o banco próprio não respondeu | conferir o serviço; a tela distingue isso de "fila vazia" |
| Preflight `IDENTIDADE_PRIVILEGIADA` | a aplicação está rodando como `sysadmin` | subir com terminal **não** elevado ou conta dedicada. **Não** contornar |
| Preflight `BANCO_INESPERADO` | a conexão chegou a outro banco | conferir a configuração; a checagem é feita **depois** de conectar de propósito |
| `ESCOPO_OCUPADO` | outra execução do mesmo escopo está ativa | aguardar, cancelar a atual, ou usar outro escopo |
| Publicação recusada com `FONTE_DESATUALIZADA` | atualidade não confirmada com o DBA | **correto.** Ver `PACOTE_DBA_NTI_REPLICA.md` §6 |
| Fila de operação vazia | o detector nunca rodou na réplica | esperado hoje; a tela de indicadores diz isso |

---

## 10. O que os logs mostram, e o que eles não mostram

- Os logs **não** contêm senha, hash, CNPJ completo nem string de conexão.
- Erros de conexão registram a **classe** do erro, não a mensagem do driver (que
  costuma despejar host e usuário).
- Cada requisição tem um identificador de correlação, gravado em
  `audit.curadoria_eventos.correlacao` e em `audit.provisionamento_eventos`. É
  por ele que o suporte liga uma reclamação a uma linha da trilha.
