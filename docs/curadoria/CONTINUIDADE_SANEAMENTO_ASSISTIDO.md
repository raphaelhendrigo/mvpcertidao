# Continuidade — saneamento assistido do e-TCM

> **Arquivo de retomada.** Quem assumir o trabalho depois de uma compactação de
> contexto lê **este** arquivo primeiro, depois `DIAGNOSTICO_...md` e
> `PLANO_...md` na mesma pasta. Não depender de memória de conversa.

Última atualização: **2026-09-17**, fim da fatia 3.

## Onde o trabalho está

| Item | Valor |
|---|---|
| Branch de trabalho | `feat/saneamento-assistido-curadoria` |
| Criada a partir de | `feat/alinhamento-fundamentacao-tcc` @ `4182966` |
| Fatias concluídas | **1 — domínio**; **2 — persistência**; **3 — identidade canônica e camada curada** |
| Próxima fatia | **4 — API e interface de curadoria** |
| Suíte | **57 arquivos / 810 testes / exit 0** (baseline inicial: 50/633) |
| `npm run lint:bom` | OK |
| Migrações aplicadas no banco? | **SIM.** `0003` (427 ms) e `0004` (133 ms) em `mvp_certidoes_lab` |
| Integração contra o SQL Server | **12/12 OK** — `npm run curadoria:verificar` |
| Publicado no GitHub | **não** — a branch é local até o autor decidir |

## Fatia 1 — núcleo de domínio (`src/server/domain/curadoria/`)

| Arquivo | Responsabilidade | Não faz |
|---|---|---|
| `estadosCaso.ts` | Máquina de 10 estados, guarda de publicação | autorização, persistência |
| `decisoes.ts` | Taxonomia de decisão e de relação, justificativa por risco | autorização, transição |
| `capacidades.ts` | Autorização por capacidade **e por objeto** | validar decisão |
| `politicaDuplaRevisao.ts` | Exigência de dois usuários, desfecho da conferência | persistir, autorizar |

### Decisões que a próxima fatia não deve desfazer

1. **`admin_tecnico` não decide, não adjudica, não publica.** Precisa dessas
   ações? Atribua um perfil de curadoria — não amplie `admin_tecnico`.
2. **Papel legado não vira revisor.** `admin → admin_tecnico`,
   `analista|visualizador → auditor`. Atribuir curadoria é ato explícito.
3. **Publicar exige `VALIDADO` *e* proposta elegível.** Confirmar um problema não
   gera valor publicável (`PUBLICACAO_SEM_PROPOSTA_ELEGIVEL`).
4. **Concordância exige mesmo resultado *e* mesma relação.** Confirmar o problema
   discordando entre "mesmo estabelecimento" e "mesma raiz" é **divergência**.
5. **A adjudicação entra na segregação de funções** por escolha conservadora.
   Ponto único de mudança: `ACOES_COM_SEGREGACAO` em `capacidades.ts`.
6. **`exigeDoisUsuarios` não recebe volume, prazo ou tamanho de fila.**

## Fatia 2 — persistência e concorrência

- **`src/server/db/appDb/migrations/0003_curadoria_casos.ts`** — aditiva.
  `dq.curadoria_casos`, `dq.curadoria_decisoes`, `dq.curadoria_propostas`,
  `dq.curadoria_idempotencia`, `audit.curadoria_eventos`, índices e GRANT/DENY no
  padrão da `0002`. Registrada em `appDbMigrationList.ts`.
- **`src/server/domain/curadoria/curadoriaRepository.ts`** — escrito contra o
  contrato **assíncrono** `PersistenceProvider`. Consequência: **não** entra em
  `CONSUMIDORES_SINCRONOS_PENDENTES` e não aumenta a dívida do corte.

### Decisões da fatia 2

1. **`rowversion` trafega como string hexadecimal** (`0x` + 16 dígitos) e é
   convertido **no banco** por `CONVERT(BINARY(8), @v, 1)`. Nunca vira `number`:
   8 bytes não cabem em `number` sem perder precisão. Há teste para isso.
2. **`escritaComRetorno()` existe por um motivo de segurança, não de estilo.**
   `provider.all()` é LEITURA e passa por `executeRead`, que **reexecuta** em
   erro transitório. Usar `all` para `UPDATE ... OUTPUT` tornaria uma escrita
   repetível — poderia aplicar a reserva duas vezes. Dentro de transação o
   provider usa `tentativas = 1`, então a função envolve a escrita numa
   transação. **Não troque por `provider.all` direto.**
3. **Reserva é UPDATE condicional com OUTPUT**, nunca `SELECT` seguido de
   `UPDATE`. A condição `reservado_ate < SYSUTCDATETIME()` reaproveita reserva
   expirada sem job de limpeza.
4. **`UPDLOCK/READPAST` não aparecem em lugar nenhum.** A reserva vive nas
   tabelas da aplicação, como a §10.4 exige.
5. **Idempotência grava na mesma transação da decisão.** Fora dela, uma falha
   entre a decisão e a marca permitiria gravar duas vezes.
6. **A proposta é tabela separada da decisão**, e `elegivel_publicacao` só vira
   `1` quando o estado alvo é `VALIDADO`.

## Fatia 3 — identidade canônica e camada curada

Ataca os dois achados de maior risco do diagnóstico.

- **`identidadeCanonica.ts`** (achado 2.B). A identidade é um **UUID próprio**
  que não deriva de nada. O hash de nome vira **índice de blocking**, e
  `resolverPorHashDeNome` devolve uma LISTA de candidatos: **não existe** um
  desfecho "identidade confirmada" na assinatura do tipo. `compararPorRaiz`
  separa "mesmo estabelecimento" de "estabelecimentos da mesma raiz" — matriz e
  filial são pesquisadas juntas e **não** se fundem.
- **`publicacaoCurada.ts`** (achado 2.C). A elegibilidade é função das
  **decisões**. O tipo `ContextoPublicacao` **não tem campo** para status de run:
  quem quiser publicar com base em "o robô terminou" não encontra por onde.
- **Migração `0004`** — `curated.entidade_canonica`, `entidade_origem`,
  `restricao_nao_ligar`, `indice_blocking_nome`, `publicacao` e
  `publicacao_decisao`. Aditiva; a `0001` segue intacta.

### Decisões da fatia 3

1. **Fusão exige evidência para TODO par do cluster**, não uma árvore geradora.
   A §6 diz que "A parece B e B parece C não basta". Um cluster de 3 precisa de 3
   pares com evidência. É caro de propósito: separar depois é muito mais difícil
   do que não fundir agora.
2. **`criado_por_publicacao_id` é NOT NULL.** Não existe entidade canônica sem a
   publicação que a criou — e a publicação carrega as decisões. Não há caminho,
   no esquema, para o robô criar identidade.
3. **`curated.indice_blocking_nome` NÃO tem unique em `nome_hash` sozinho.** É
   1:N de propósito. Acrescentar essa unique reintroduz o achado 2.B.
4. **CNPJs válidos diferentes impedem fusão automática** — pode ser sucessão ou
   entidades distintas, e nenhuma das duas se resolve por semelhança de nome.

## Verificação de integração — `npm run curadoria:verificar`

`scripts/dev/verificar-concorrencia-curadoria.ts` roda contra o SQL Server vivo,
no padrão de `concorrencia-sqlite.ts`. Não é teste de vitest de propósito:
`npm run check` precisa rodar em qualquer máquina. **Resultado: 12/12 OK.**

| Verificado | Resultado |
|---|---|
| `CONVERT(VARCHAR(34), CAST(versao AS BINARY(8)), 1)` ↔ `CONVERT(BINARY(8), ?, 1)` são inversos | OK, 8 bytes |
| O token casa com `ehTokenVersaoValido()` | OK |
| `OUTPUT inserted.versao` devolve a versão **nova** | OK (`7EA` → `7EB`) |
| Token desatualizado afeta ZERO linhas | OK |
| Token atual casa e atualiza | OK |
| Reserva concorrente: exatamente um vencedor | OK (`[1, 0, 0]`) |
| `fingerprint` UNIQUE deduplica a redetecção | OK |
| O banco recusa a inserção duplicada | OK |
| `CHECK` recusa estado fora da máquina | OK |
| Entidade canônica **exige** publicação | OK |
| Blocking por nome é 1:N — dois homônimos sob o mesmo hash | OK (2 entidades) |
| `restricao_nao_ligar` recusa par fora da ordem canônica | OK |

### Dois bugs que SÓ a integração pegou

1. **Placeholders.** O provider converte **`?` posicional** em `@mvpPn`
   (`toNamedParameters`). O repositório escrevia `@p0` à mão: o provider contava
   zero parâmetros e recusava com `APP_DB_PARAM_MISMATCH`. Corrigido em todo o
   repositório. **O `FakeProvider` dos testes passou a validar a contagem com a
   mesma função do provider real**, então a classe de erro agora cai na suíte.
2. **`rowversion` para hexadecimal.** `CONVERT(VARCHAR(34), versao, 1)` numa
   coluna `timestamp` **ignora o estilo** e devolve os bytes crus. É preciso
   `CAST(versao AS BINARY(8))` antes. O bug era silencioso: produzia um token
   inválido que só falharia na comparação seguinte.

### Ainda pendente de integração

Dependem de um caso e uma decisão reais no banco, e de rodar sob a identidade de
runtime — o script roda como **migrator**, que ignora `DENY`:

1. `UQ_dq_curadoria_decisoes_rodada` impede voto duplo na mesma rodada.
2. Os `DENY UPDATE, DELETE` tornam `curadoria_decisoes`, `curadoria_eventos`,
   `entidade_origem` e `restricao_nao_ligar` append-only **para o runtime**.
3. As FKs de `curated.entidade_origem` e `curated.restricao_nao_ligar` para
   `dq.curadoria_decisoes` (hoje o teste de ordem dispara antes da FK).

## Lacuna conhecida na verificação do projeto

`tsconfig.server.json` tem `exclude: ["src/server/**/*.test.ts"]`. **Os arquivos
de teste não passam por typecheck** no `npm run check` — apenas são transpilados
pelo vitest. Os módulos de produção da curadoria **são** checados. Os testes da
curadoria foram checados à parte nesta execução e estão limpos.

*Sugestão para o autor (não aplicada, por ser mudança de política do projeto):
um segundo projeto tsc que inclua os testes. Hoje isso quebraria, porque
`FakeProvider` em `appDbMigrations.test.ts` não implementa `runIdempotent`.*

## O que NÃO foi tocado

- `pjCertidaoService.ts` e as regras da primeira certidão.
- `chaveCanonica()` — **preservada**; a identidade por UUID entrou ao lado.
- `curated.saneamento_pj_canonica` / `_alias` — preservadas, servindo aos runs
  históricos. Migrar esses dados para `entidade_canonica` é decisão de negócio.
- `buscarCanonicaPorHash()` — ainda lê `status = 'concluido'`. **Só deve ser
  trocada quando a camada nova tiver dados**, senão a pesquisa fica sem lastro.
- `CONSUMIDORES_SINCRONOS_PENDENTES` — continua com os **9** itens.
- `src/server/auth/rbac.ts` e `saneamentoRoutes.ts` — intactos.
- `dq.saneamento_revisao_manual` e as procedures da `0002` — intactas.
- Nenhuma rota nem tela foi criada ainda.

## Bloqueios ativos

1. **Prompt de evolução truncado em 50.000 caracteres.** Corta no meio da §12.
   As seções seguintes e as "referências detalhadas ao final" citadas pela §4.2
   **não foram recebidas**. Fatia 6 bloqueada. *Ação: pedir o restante ao autor.*
2. **Anexos da §4.1 não estão no repositório** e não foram abertos. Os
   inventários V6.1 estão em `C:/Users/20386/certidao/` (diretório-pai, fora do
   versionamento — manter assim). Marcados "não reabertos nesta execução".
3. **Testes de integração do banco** — ver lista acima.
4. **Corte de persistência** continua bloqueado e corretamente: 9 consumidores.

## Próxima ação recomendada

**Fatia 4 — API e interface de curadoria.** É a primeira fatia que os dois
servidores da CP efetivamente usam: até aqui existe o domínio, o esquema e a
persistência, mas nenhuma rota e nenhuma tela.

Ordem sugerida dentro da fatia, e o motivo:

1. **Serviço de aplicação** (`curadoriaService.ts`), que amarra
   `capacidades` → `decisoes` → `politicaDuplaRevisao` → `estadosCaso` →
   `curadoriaRepository`. Hoje cada peça é correta isoladamente e ninguém as
   compõe. O autor da decisão vem da sessão, nunca do corpo (§6).
2. **Rotas** (`curadoriaRoutes.ts`), com autorização por **capacidade**, não por
   `requireRole("admin")` — ver a decisão 1 da fatia 1. Precisam de
   `Idempotency-Key`, token de versão opaco e proteção CSRF compatível com o
   cookie de sessão.
3. **Área "Saneamento"** com as sete navegações da §11, distinguindo "nenhum caso
   encontrado" de "não foi possível carregar".

Dependência de dados: a fila estará vazia até existir um detector que chame
`registrarCasoDetectado`. Para a fatia 4 ser demonstrável, ou se gera carga
sintética em modo `demo`, ou se liga o detector a um run existente.

### Antes da fatia 4, dois itens baratos

- Fechar os três testes de integração pendentes (exigem um caso e uma decisão
  reais, e a identidade de **runtime** — o script roda como migrator e ignora
  `DENY`). Isso precisa de um usuário não elevado no banco.
- Decidir se `canViewFullCnpj` ganha finalidade declarada e auditoria de
  revelação (§8.1) agora ou junto com a tela que a consome.

## Comando para retomar

```powershell
cd c:\Users\20386\certidao\mvp-certidoes-etcm
git status
git log --oneline -6
npm run check                 # esperado: 57 arquivos / 810 testes verdes
npm run curadoria:verificar   # esperado: 12/12 OK (exige o SQL Server de laboratorio)
# ler: docs/curadoria/CONTINUIDADE_SANEAMENTO_ASSISTIDO.md (este)
#   -> docs/curadoria/DIAGNOSTICO_SANEAMENTO_ASSISTIDO.md
#   -> docs/curadoria/PLANO_SANEAMENTO_ASSISTIDO.md
#   -> docs/curadoria/REGISTRO_PROGRESSO.md
```
