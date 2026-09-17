# Descrição de PR — saneamento assistido (curadoria humana)

> **Rascunho. O PR não foi aberto e nada foi publicado no GitHub.** Este arquivo
> existe para que a abertura, quando o autor decidir, não dependa de reconstruir
> o contexto de memória. Cole o conteúdo abaixo da linha no corpo do PR.

---

## O que este PR faz

Introduz o módulo de **curadoria humana** do saneamento: a revisão, por duas
pessoas da Coordenadoria Processual, dos achados que hoje o robô produz sem que
ninguém confirme.

O problema que ele resolve está medido no diagnóstico da mesma pasta: a camada
"saneada" atual é alimentada por `saneamento_runs.status = 'concluido'`, que
significa apenas que o robô terminou sem exceção — não que um humano conferiu,
não que a fonte estava atualizada, não que havia evidência. E a identidade
canônica é indexada por hash do nome quando falta CNPJ, o que faz homônimos
colidirem: 22.039 dos 25.542 cadastros históricos não têm CNPJ válido, então
esse é o caminho majoritário.

**Nada da certidão vigente muda.** `pjCertidaoService.ts`, `chaveCanonica()`,
`rbac.ts` e `saneamentoRoutes.ts` não são tocados, e não existe caminho pelo qual
dado de curadoria alcance a certidão.

## Como está organizado

10 commits: 8 de implementação, em fatias verticais, e 2 de correção vindos de
uma revisão independente adversarial.

| Commit | Entrega |
|---|---|
| `2163218` | Núcleo de domínio: máquina de estados, taxonomia de decisão, capacidades, política de dupla revisão |
| `ac7687d` | Persistência, reserva atômica e concorrência otimista (migration `0003`) |
| `7468346` | Correções encontradas ao rodar contra o SQL Server real |
| `4b068b6` | Identidade canônica por UUID e camada curada por decisão (migration `0004`) |
| `c30360f` | Correção de estado defasado na continuidade |
| `07a55dd` | Serviço, rotas e tela de curadoria (migration `0005`) |
| `8973318` | Contrato de fonte; `production_readonly` preparado e **desativado** |
| `22d39c2` | Detecção priorizada, ambiente de treino e manuais |
| `24d0d55` | **Revisão:** idempotência resiste a resposta perdida; cobertura HTTP real |
| `f9aa9aa` | **Revisão:** assumir tarefa não funcionava no navegador; guarda de identidade |

## O que revisar com mais atenção

1. **`estadosCaso.ts`** — a máquina é de lista branca, e `PUBLICACAO_EXIGE_ESTADO`
   é o invariante mais caro de violar. Publicar a partir de `DIVERGENTE` ou de
   `EM_ANALISE` colocaria na camada curada algo que ninguém aprovou.
2. **`capacidades.autorizarNoCaso`** — a autorização que o `requireRole` atual
   não consegue exprimir, porque depende do **objeto** (quem já decidiu neste
   caso), não do nível do usuário.
3. **`curadoriaRepository.registrarDecisao`** — decisão, transição, proposta,
   evento de auditoria e marca de idempotência numa transação única, com trava
   por `rowversion`. Repare em `escritaComRetorno()`: `provider.all` tem retry
   automático e por isso **não** pode ser usada em `UPDATE ... OUTPUT`.
4. **A ordem das guardas em `decidir`** — a idempotência é consultada antes de
   autorização, estado e versão. A ordem inversa fazia o reenvio de uma decisão
   já gravada ser recusado com `SEGREGACAO_FUNCOES`.

## O que este PR deliberadamente NÃO faz

- **Não liga o corte de provider.** `CURADORIA_ENABLED` (padrão `false`) faz o
  módulo abrir a própria conexão SQL Server. `APP_PERSISTENCE_PROVIDER` continua
  `sqljs`, os 9 consumidores síncronos continuam pendentes e `cutoverReadiness`
  continua recusando o corte.
- **Não escreve na camada curada.** O esquema e o avaliador de elegibilidade
  existem; a gravação é a próxima fatia.
- **Não lê a base institucional.** `deteccao.ts` é um módulo puro; o job que leria
  a réplica não existe, e a fila de operação está vazia por isso.
- **Não instala Splink, LLM nem modelo nenhum.** Sem amostra-ouro rotulada, o
  protocolo em `COMPARACAO_DE_METODOS.md` diz que não adotar método é um
  resultado legítimo.
- **Não altera as migrations já aplicadas** nem remove objeto do esquema legado.

## Verificações

```
npm run check              62 arquivos / 947 testes / exit 0
npm run check:tests        typecheck dos testes do servidor (gate novo)
npm run build              exit 0
npm run lint:bom           OK, 342 arquivos
npm run curadoria:verificar   27/27 contra SQL Server de laboratório
npm run appdb:trajetorias     6/6 (instalação nova, upgrade da 0002, reentrada)
npm run appdb:permissoes      74/74 com a identidade de runtime (terminal NÃO elevado)
```

Além disso, o fluxo foi exercitado na **aplicação em execução**, com identidade de
runtime não privilegiada e SQL Server de laboratório: assumir, decidir, reenviar
com a mesma chave de idempotência, reusar a chave com decisão diferente, tentar
conferir a própria decisão e requisição de origem estranha.

## Riscos conhecidos, em aberto

1. **Não existe rota nem script para criar usuário**, e o cadastro de usuário da
   curadoria vive num banco diferente do cadastro de login. Os dois servidores da
   CP precisam ser provisionados pela equipe técnica nos dois lugares. A aplicação
   recusa com mensagem clara (`USUARIO_NAO_PROVISIONADO`) em vez de estourar
   violação de FK, mas a decisão de fundo continua pendente.
2. **A camada legada continua sendo lida pela certidão** atrás de
   `ENABLE_SANEAMENTO_LAYER` (padrão `false`), com o critério antigo
   `status = 'concluido'`. O achado foi resolvido no modelo novo, que ainda não
   tem dados.
3. **Dívida de typecheck pré-existente** em três arquivos de teste, nomeada em
   `tsconfig.server.tests.json`.

## Antes de aprovar, confira

- [ ] A política de dupla revisão é **proposta operacional**, não regra
      homologada. A CP precisa homologá-la.
- [ ] `production_readonly` continua exigindo dois reconhecimentos separados.
- [ ] Nenhum dado institucional, credencial ou captura real entrou no repositório.
- [ ] `docs/curadoria/REVISAO_INDEPENDENTE_SANEAMENTO_ASSISTIDO.md` lista os
      achados da revisão e o que ficou em aberto.
