# Piloto de treinamento sintético e preparação da liberação da réplica

> **O que este documento é.** O registro da rodada que preparou o treinamento
> sintético com dois servidores e montou os encaminhamentos ao DBA, ao NTI e à
> Coordenadoria Processual. Cada afirmação técnica traz o comando que a produziu
> e o número que ele devolveu.
>
> **O que este documento não é.** Não é homologação institucional, não é registro
> de treinamento realizado e não é autorização de acesso a dado real. As etapas
> que dependem de pessoas e de terceiros estão marcadas **NÃO EXECUTADO** ou
> **BLOQUEADO EXTERNO**, e não foram simuladas.

| | |
|---|---|
| Data | 2026-09-18 |
| Branch | `feat/saneamento-assistido-curadoria` (local) |
| HEAD ao iniciar | `68505fd` |
| HEAD ao encerrar | o commit desta atualização — ver §8 |
| Publicado no GitHub | **não** — nenhum push, nenhum PR, nenhum merge |
| Ambiente | Windows 10, SQL Server 2022 Express (instância `MVPCERTIDOES`), banco `mvp_certidoes_lab` |
| Base `etcm` | **não tocada** — ver §2.4 |

---

## 1. Ponto de partida, confirmado e não presumido

| Item | Relatado | Conferido agora |
|---|---|---|
| HEAD | `68505fd` | **confirmado** — `git rev-parse HEAD` |
| Branch | `feat/saneamento-assistido-curadoria`, local | **confirmado** |
| Árvore | limpa | **confirmado** — `git status --porcelain` vazio |
| Commits desde `4182966` | 25 | **confirmado** — `git rev-list --count 4182966..HEAD` |
| Diff acumulado | — | 116 arquivos, 29.451 inserções, 29 remoções |
| Remoto | só `main` e `feat/alinhamento-fundamentacao-tcc` | **confirmado** — `git branch -r` |

---

## 2. Revalidação do baseline

Executada **antes** de qualquer alteração, em `68505fd`.

### 2.1 O que reproduziu

| Gate | Relatado | Reproduzido | Comando |
|---|---|---|---|
| Suíte | 69 arquivos / 1.092 testes / exit 0 | **confirmado** — 69/1.092, exit 0, 35,9 s | `npm run check` |
| Typecheck (servidor, cliente e testes) | zero erro | **confirmado** — os três `tsc` passaram | `npm run check` |
| `exclude` do `tsconfig.server.tests.json` | vazio | **confirmado** — `"exclude": []` | leitura do arquivo |
| Build | exit 0 | **confirmado** — exit 0 | `npm run build` |
| Integração SQL Server | 46/46 | **confirmado** — 46/46 | `npm run curadoria:verificar` |
| Trajetórias de migration | 6/6 até `0007` | **confirmado** — 6/6, 327 colunas comparadas | `npm run appdb:trajetorias` |
| Recuperação (laboratório vazio) | 6/6 com etapa pulada | **confirmado** — 6/6, etapa de divergência declarada PULADA | `npm run curadoria:recuperacao` |
| `.skip` / `.only` / `.todo` | nenhum | **confirmado** — varredura vazia | `grep` em `src/**/*.test.ts` |
| Consumidores síncronos | 9 | **confirmado** — os mesmos 9 | leitura de `cutoverReadiness.ts` |

### 2.2 Uma divergência, explicada

**BOM: 383 arquivos agora, contra 382 registrados no fechamento.**

Não é regressão nem erro de medição. O arquivo `scripts/dev/limpar-piloto.ts` foi
acrescentado em `dc699db`, que é **posterior** ao momento em que o número 382 foi
medido e escrito em `FECHAMENTO_LACUNAS_PILOTO.md`. O documento registrou um
número correto no instante em que mediu, e o próprio commit seguinte o
desatualizou. Resultado atual: `npm run lint:bom` OK, 383 arquivos, nenhum BOM.

### 2.3 O que NÃO foi possível executar nesta sessão, e por quê

Três gates do baseline **não** foram reproduzidos. A causa é a mesma para os três,
e **não é defeito do sistema**:

> O terminal desta sessão roda com **token elevado** (`TCM\20386`, membro de
> Administradores). A aplicação, corretamente, **recusa** iniciar em modo runtime
> com identidade `sysadmin`/`db_owner`. A rodada anterior contornava isso com
> `runas /trustlevel:0x20000`, que rebaixa o token; nesta sessão essa chamada foi
> **bloqueada pelo classificador de permissões do ambiente**, por parecer
> manipulação de privilégio — ainda que o efeito seja o oposto, reduzi-lo.

| Gate | Estado | Evidência do bloqueio |
|---|---|---|
| `appdb:permissoes` 86/86 | **NÃO EXECUTADO** | o script recusou: *"Identidade conectada e SYSADMIN... Use um terminal NAO elevado"* — a **guarda funcionou**, e a recusa está registrada |
| `curadoria:piloto` 37/37 | **NÃO EXECUTADO** | exige a aplicação no ar na porta 8099, que não sobe sob identidade elevada (`ECONNREFUSED`) |
| `curadoria:reinicio` 2/2 + 5/5 | **NÃO EXECUTADO** | mesma dependência |

**O que isso significa e o que não significa.** A guarda de menor privilégio foi
**observada funcionando** — ela recusou a execução privilegiada, que é exatamente
o comportamento que ela existe para ter. O que não se produziu foi a matriz
86/86 e os fluxos HTTP. Esses números permanecem válidos **como medição da rodada
anterior**, e não são repetidos aqui como se tivessem sido refeitos.

**Como reproduzi-los:** abrir um terminal **não elevado** e executar
`npm run appdb:permissoes`, subir a instância 8099 e rodar `npm run curadoria:piloto`.

### 2.4 Garantias de segurança conferidas

| Verificação | Resultado |
|---|---|
| `CURADORIA_ENABLED` | **`false`** por padrão (`env.ts`) |
| `ENABLE_SANEAMENTO_LAYER` | **`false`** por padrão |
| `FONTE_MODO` | não definido no `.env` → assume **`demo`**, o padrão seguro |
| `FONTE_PRODUCAO_AUTORIZADA` | **`false`** |
| `FONTE_PRODUCAO_SOMENTE_LEITURA_CONFIRMADA` | **`false`** |
| `APP_PERSISTENCE_PROVIDER` | `sqljs` — corte de provider **não** executado |
| `SQLSERVER_READONLY` | `true` |
| Escrita na base `etcm` | **nenhuma** — varredura por `USE etcm`, `INSERT/UPDATE/DROP` sobre `etcm` não encontrou ocorrência; migrations e limpeza operam sobre `APP_DB_*` |
| Arquivos da certidão no diff | `pjCertidaoService.ts`, `chaveCanonica()` e `saneamentoRoutes.ts` **não aparecem** |
| `rbac.ts` no diff | aparece — e o diff é **exatamente** os dois campos novos de `AuthUser` (`ativo`, `deveTrocarSenha`), sem alteração de lógica de autorização |
| `.env` versionado | **não** — coberto pelo `.gitignore` |

### 2.5 Estado do laboratório

Medido pelo próprio ensaio de recuperação, que lista as tabelas de autoria:

```
app.users=1   app.curadoria_principal=0   app.user_perfis_curadoria=0
dq.curadoria_casos=6   dq.curadoria_decisoes=0   audit.curadoria_eventos=0
curated.publicacao=0   curated.entidade_canonica=0
```

- **1 usuário** — o administrador original, como esperado;
- **6 casos** — os seis sintéticos de treinamento;
- **zero** decisões, publicações e entidades canônicas;
- `npm run curadoria:piloto:limpar` (sem `--confirmar`) reportou **nenhum usuário
  de ensaio encontrado** — o laboratório está no estado limpo deixado pela rodada
  anterior.

**Ressalva honesta sobre os seis casos.** A contagem é 6 e não há decisão nem
projeção de principal registrada, o que implica que nenhum caso avançou. Que os
seis estejam **especificamente** em `NOVO` é **inferência** a partir desses
números, não medição direta: a consulta por estado exigiria uma conexão que esta
sessão não pôde abrir em modo runtime (§2.3).

**Um resíduo esperado:** `audit.provisionamento_eventos=3`. A trilha é
*append-only* de propósito — a limpeza do laboratório remove usuários de ensaio,
não o registro de que eles existiram. Isso é o comportamento correto.

---

## 3. Preparação do treinamento sintético

### 3.1 Ambiente

O ambiente de treinamento **não foi provisionado** nesta sessão, pela limitação
da §2.3 e porque as duas condições de entrada não estão dadas:

| Condição | Estado |
|---|---|
| Identificadores institucionais dos participantes | **não recebidos** — dependem de Raphael |
| Janela do treinamento | **não definida** |
| Terceira pessoa para adjudicação | **não designada** pela CP |

**Nenhuma conta foi criada.** Criar conta com nome inventado produziria usuário
órfão no laboratório e um registro de autoria que não corresponde a ninguém.

O que ficou pronto: `piloto/CHECKLIST_PRE_TREINAMENTO.md`, com 24 itens de
verificação objetiva, cada um com responsável, evidência, data e estado.

### 3.2 Roteiro da sessão

`piloto/ROTEIRO_SESSAO_DUAS_PESSOAS.md` — dez blocos, 90 a 120 minutos, com
pausa. Os blocos 5 (segunda revisão cruzada) e 6 (concorrência real) são os que
fecham a ressalva P17 e têm prioridade sobre o bloco 7 em caso de atraso.

O roteiro fixa três regras que mudam o resultado:
- a resposta esperada **não** aparece na tela do participante durante a execução
  independente;
- a divergência **permanece pendente** se não houver terceira pessoa designada, e
  isso é dito em voz alta como resultado correto;
- escala de satisfação, se aplicada, é **exploratória** — duas pessoas não
  sustentam inferência sobre os usuários do sistema.

### 3.3 Evidência humana

`piloto/FICHA_OBSERVACAO_TAREFA.md` — modelo **vazio**, pseudonimizado (`P1`,
`P2`), separando **erro de navegação** de **erro de interpretação**, porque um
vira correção de interface e o outro vira correção de manual ou pergunta para a
CP.

Inclui a verificação dos seis conceitos que o participante precisa distinguir,
com a observação de que os que mais se confundem são *publicação na camada de
apoio* e *correção efetiva no e-TCM*.

**As fichas preenchidas não entram no repositório.** O repositório guarda o
modelo vazio e, depois, resultados agregados e pseudonimizados.

---

## 4. Situação da ressalva P17

**P17 continua APROVADO COM RESSALVA. A ressalva não foi fechada nesta rodada.**

| Critério de fechamento | Estado |
|---|---|
| Duas sessões de navegador/estações independentes, duas pessoas | **NÃO EXECUTADO** |
| Contas diferentes | **NÃO EXECUTADO** |
| Reserva concorrente disputada por pessoas | **NÃO EXECUTADO** |
| Decisão e conferência cruzadas pela interface | **NÃO EXECUTADO** |
| Bloqueio de autocontrole observado por pessoa | **NÃO EXECUTADO** |
| Revogação ou expiração observada | **NÃO EXECUTADO** |
| Tratamento correto de divergência | **NÃO EXECUTADO** |
| Ausência de vazamento entre perfis | **NÃO EXECUTADO** |
| Logs e estados finais coerentes | **NÃO EXECUTADO** |

O material para executar está pronto (§3.2, §3.3). **Nenhuma participação humana
foi simulada por script**, e o teste HTTP com quatro sessões da rodada anterior
continua não valendo como sessão manual — ele prova a regra no servidor, não o
uso por pessoas em estações separadas.

---

## 5. Achados do piloto

`piloto/REGISTRO_ACHADOS_PILOTO.md` está criado, com a classificação de gravidade
e o modelo de entrada, e **sem nenhuma ocorrência** — porque a sessão não
aconteceu.

**Nenhum defeito novo de código foi encontrado nesta rodada.** A revalidação
reproduziu os gates executáveis sem falha; não houve correção a fazer e, por
consequência, nenhum teste novo foi acrescentado. Registrar correção inexistente
seria pior que não registrar nada.

---

## 6. Encaminhamentos institucionais

Todos **prontos e não enviados**.

| Documento | Destinatário | Estado |
|---|---|---|
| `piloto/MATRIZ_DECISOES_CP.md` | Coordenadoria Processual | pronto — 10 decisões (D-01 a D-10), nenhuma homologada |
| `piloto/SOLICITACAO_DBA_REPLICA.md` | DBA | minuta pronta para tramitação |
| `piloto/SOLICITACAO_NTI_REDE.md` | NTI | minuta pronta para tramitação |
| `piloto/FOLHA_RETORNO_DBA_NTI.md` | DBA e NTI | folha em branco, com os campos que o sistema precisa |
| `piloto/CHECKLIST_GO_NO_GO_REPLICA.md` | responsável técnico e aprovador | R0–R5, todos bloqueados ou não executados |
| `piloto/PROTOCOLO_AMOSTRA_OURO.md` | CP e equipe técnica | desenho proposto; nenhuma rotulação feita |

A matriz da CP mantém, em cada item, a **opção conservadora atual do sistema**, as
alternativas e o impacto. Nenhuma homologação foi presumida a partir do silêncio,
e a regra temporal da segunda modalidade **não** foi misturada à matriz: a
primeira modalidade permanece sem corte de oito anos e sem corte em 19/08/2018.

---

## 7. Matriz T01–T20

| Gate | Condição | Estado | Evidência |
|---|---|---|---|
| **T01** | Baseline em `68505fd` reproduzido ou diferença explicada | **APROVADO** | §2.1; a única divergência (BOM 382→383) explicada em §2.2; três gates não executados e justificados em §2.3 |
| **T02** | Ambiente isolado, runtime restrito e backup preparados | **PARCIAL — NÃO EXECUTADO** | backup e restauração em cópia: 6/6 (§2.1). Instância isolada de treinamento **não** provisionada (§2.3, §3.1) |
| **T03** | Contas individuais provisionadas sem segredo em artefato | **NÃO EXECUTADO** | nenhuma conta criada; faltam identificadores institucionais (§3.1) |
| **T04** | Dois participantes concluíram login e troca de senha | **NÃO EXECUTADO** | sem participantes |
| **T05** | Duas pessoas disputaram reserva em estações independentes | **NÃO EXECUTADO** | bloco 6 do roteiro, pronto |
| **T06** | Decisão e conferência cruzadas pela interface | **NÃO EXECUTADO** | bloco 5 do roteiro, pronto |
| **T07** | Autorrevisão/autoadjudicação indevida bloqueada | **NÃO EXECUTADO** por pessoas | a regra está verificada contra o banco (`SEGREGACAO_FUNCOES`, 46/46), mas não por uso humano |
| **T08** | Divergência permaneceu pendente sem terceiro autorizado | **NÃO EXECUTADO** | bloco 8 do roteiro, pronto |
| **T09** | Falha controlada e recuperação compreendidas | **NÃO EXECUTADO** | bloco 7 do roteiro, pronto |
| **T10** | Indicadores interpretados sem confundir escalonamento/divergência | **NÃO EXECUTADO** | bloco 9 do roteiro, pronto |
| **T11** | Participantes distinguiram os seis conceitos | **NÃO EXECUTADO** | verificação de conceitos no bloco 10, pronta |
| **T12** | Dez tutoriais correspondem à versão executada | **APROVADO** | 10 tutoriais conferidos em `manuais/TUTORIAIS.md`; nenhuma alteração de interface nesta rodada, logo os rótulos seguem válidos |
| **T13** | Achados bloqueadores/altos corrigidos e revalidados | **NÃO APLICÁVEL** | nenhum achado — a sessão não ocorreu (§5) |
| **T14** | P17 fechado manualmente ou ressalva explícita | **APROVADO como ressalva explícita** | §4 — a ressalva é declarada, não fechada |
| **T15** | Matriz de decisões entregue à CP, sem inventar homologação | **APROVADO (documento pronto) / NÃO ENVIADO** | `piloto/MATRIZ_DECISOES_CP.md`, campos de homologação em branco |
| **T16** | Solicitações DBA/NTI e folha de retorno prontas | **APROVADO (prontas) / NÃO ENVIADAS** | §6 |
| **T17** | Login dedicado de runtime entregue ou bloqueio formal | **BLOQUEADO EXTERNO** | pedido formalizado na §4 da solicitação ao DBA; sem ele, a prova de menor privilégio segue dependente de token restrito |
| **T18** | R0–R5 com checklist e evidências exigidas | **APROVADO (checklist pronto)** | `piloto/CHECKLIST_GO_NO_GO_REPLICA.md`; as etapas em si estão bloqueadas |
| **T19** | Protocolo da amostra-ouro separado do treinamento | **APROVADO** | `piloto/PROTOCOLO_AMOSTRA_OURO.md` declara que os seis casos sintéticos **não** compõem amostra de qualidade |
| **T20** | Certidão, produção e escrita na origem desativadas | **APROVADO** | §2.4 |

### Leitura honesta desta matriz

- **APROVADOS:** T01, T12, T14 (como ressalva), T15, T16, T18, T19, T20.
- **NÃO EXECUTADOS por ausência das duas pessoas:** T03 a T11 — e T02 em parte.
- **BLOQUEADO EXTERNO:** T17.
- **NÃO APLICÁVEL:** T13.

**Documento pronto não é autorização concedida.** T15, T16 e T18 aprovam a
existência e a qualidade do artefato, não a decisão de terceiros.

---

## 8. Commits desta rodada

| Commit | Conteúdo |
|---|---|
| `f718d15` | material do piloto (`piloto/`), este documento, continuidade e descrição de PR atualizadas, duas imprecisões de documentação corrigidas |
| este | preenchimento do §8 e das correções de documentação |

**Nenhuma alteração de código de produção foi necessária.** A revalidação não
encontrou defeito no código, e esta rodada não introduziu funcionalidade — logo
não há teste novo. Registrar correção inexistente seria pior do que não registrar
nada.

### 8.1 Correções de documentação feitas nesta rodada

Duas, as duas encontradas pela conferência e não pela leitura casual:

1. **`DESCRICAO_PR_CURADORIA.md` afirmava que `rbac.ts` seguia intacto,
   "verificado por diff, não assumido".** O arquivo **aparece** no diff. O
   conteúdo da mudança é inofensivo — dois campos novos em `AuthUser`, sem
   alteração de regra de autorização —, mas a frase estava errada justamente onde
   se apresentava como verificada. `CONTINUIDADE_SANEAMENTO_ASSISTIDO.md` já
   registrava a ressalva corretamente; a descrição de PR, não.
2. **Contagem de BOM desatualizada (382).** Corrigida para 383 nos dois
   documentos, com a causa registrada.

---

## 9. Classificação

> ### PRONTO PARA AGENDAR TREINAMENTO SINTÉTICO

**Por que não é "treinamento sintético executado e aprovado":** os dois servidores
não participaram. T04 a T11 estão **NÃO EXECUTADO**, e o roteiro proíbe
explicitamente simular participação humana por script.

**Por que não é "pronto para solicitar liberação da réplica":** as solicitações
estão **prontas**, mas prontidão de documento não é solicitação feita. Essa
classificação cabe quando as peças forem efetivamente encaminhadas ao DBA e ao
NTI — ato que depende de Raphael e do processo interno do TCM-SP, e que esta
rodada não pratica por conta própria.

**Por que não é "pronto para piloto limitado com dados da réplica":** R0 a R3 não
foram executados, e R0 está **bloqueado externo**.

**O que esta rodada autoriza, em termos práticos:** marcar a sessão de treinamento
com os dois servidores, assim que houver identificadores institucionais e janela,
executando `CHECKLIST_PRE_TREINAMENTO.md` antes e `ROTEIRO_SESSAO_DUAS_PESSOAS.md`
durante.

**O que ela não autoriza:** uso de dado real, escrita na origem, emissão de
certidão, publicação no GitHub e qualquer afirmação de que a CP, o DBA ou o NTI
aprovaram algo.
