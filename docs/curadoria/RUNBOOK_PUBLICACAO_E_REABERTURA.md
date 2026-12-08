# Runbook — publicação na camada curada, reabertura e incidentes

**Para quem:** supervisor da CP e administração técnica.
**Base:** migrations `0003`/`0004`, `publicacaoRepository.ts`, `publicacaoCurada.ts`.

---

## 1. O que a publicação é, e o que ela não é

**É:** gravar, no banco **próprio** do MVP, um conteúdo aprovado por decisão
humana, vinculado às decisões que o sustentam e à versão da fonte de onde ele
nasceu.

**Não é:**

- não é correção no e-TCM — a origem continua exatamente como estava;
- não é emissão de certidão — nada nesta camada está ligado à certidão hoje;
- não é "o robô terminou" — execução técnica concluída não é homologação de dado.

> A camada curada é **camada de apoio**. Quem corrige o cadastro institucional é
> a área competente, pelo processo dela.

---

## 2. As barreiras, e por que cada uma existe

Publicar exige **todas** estas condições, verificadas duas vezes: no serviço,
antes de escrever, e **dentro da transação**, contra o estado daquele instante.

| Barreira | Código | O que ela impede |
|---|---|---|
| Caso em `VALIDADO` | `ESTADO_NAO_VALIDADO` | publicar algo ainda em discussão |
| Proposta com valor a gravar | `SEM_PROPOSTA` | "confirmei que há um problema" virar conteúdo |
| Duas decisões aprovadoras | `DUPLA_REVISAO_AUSENTE` | uma pessoa sozinha alterar o cadastro canônico |
| Revisores **distintos** | `REVISORES_NAO_DISTINTOS` | a mesma pessoa se conferir |
| Evidência registrada | `SEM_EVIDENCIA` | decisão sem lastro documental |
| Fonte com atualidade conhecida | `FONTE_DESATUALIZADA` | afirmar sobre dado de idade desconhecida |
| Fila de **operação** | `FILA_NAO_PUBLICAVEL` | caso de treino alcançar a camada de apoio |
| `snapshotId` presente | `SNAPSHOT_AUSENTE` | publicar sem saber de qual versão da fonte veio |
| Versão do caso conferida | `CONFLITO_VERSAO` | publicar sobre um caso que mudou na sua tela |
| Capacidade de publicar | `CAPACIDADE_AUSENTE` | quem revisa, mas não supervisiona, publicar |
| Motivo com ao menos 15 caracteres | `MOTIVO_OBRIGATORIO` | registro sem o porquê |

**Hoje, no laboratório, a barreira que efetivamente bloqueia é a da fonte.** O
mecanismo de atualização da réplica não foi confirmado com o DBA, então
`fonteSustentaPublicacao()` devolve `false`. Isso é **correto** e não deve ser
contornado. Ver `PACOTE_DBA_NTI_REPLICA.md` §6.

---

## 3. Publicar

1. Abra o caso (ele precisa estar em **Validado**).
2. Role até **Camada curada**.
3. Escreva o **motivo** — no mínimo 15 caracteres, dizendo por que este conteúdo
   deve alimentar a consulta institucional de apoio.
4. Clique **Publicar na camada curada**.

O que acontece, **tudo numa transação só**:

- revalidação do estado, da versão, da decisão, da proposta e da fonte;
- gravação da publicação, com número de versão global crescente;
- vínculo com as **decisões** que a sustentam;
- gravação da entidade canônica (a anterior do mesmo identificador é marcada
  como superada, **não** apagada);
- transição do caso para `PUBLICADO_NA_CAMADA_CURADA`;
- evento de auditoria *append-only*;
- marca de idempotência.

Se qualquer etapa falhar, **nenhuma** acontece. Não existe caso publicado sem
auditoria, nem auditoria de publicação sem conteúdo.

### Se a resposta se perder

Clique de novo. O reenvio com a mesma chave devolve **a publicação já criada** e
não cria uma segunda versão. A mensagem diz explicitamente: *"Esta publicação já
havia sido registrada; nada foi gravado de novo."*

> Isto foi um defeito real, encontrado ao rodar a verificação contra o SQL Server
> e corrigido: o serviço avaliava a elegibilidade **antes** de consultar a chave,
> e o reenvio recebia "o caso não está validado" — levando o supervisor a
> concluir que a publicação não acontecera.

---

## 4. Reabrir um caso publicado

1. Abra o caso publicado.
2. Em **Camada curada**, escreva a **justificativa** (mínimo 20 caracteres).
3. Clique **Reabrir caso publicado**.

### O que acontece com a publicação anterior

**Ela não é apagada.** Esta é a decisão de projeto, e ela está registrada aqui
porque consumidores precisam saber distinguir os estados:

| | Depois da reabertura |
|---|---|
| A publicação | continua existindo, marcada com `revertida_em`, `revertida_por` e a justificativa |
| A entidade canônica | fica **suspensa** (`ativa = 0`) |
| O contrato de conteúdo aprovado | **deixa de encontrar** aquela entidade |
| A auditoria | continua encontrando tudo |
| O caso | volta para `REABERTO` e pode ser reanalisado |

**Por que suspender, e não deixar valendo até a próxima publicação:** manter em
circulação um dado que a CP acabou de declarar duvidoso é pior do que não ter
dado nenhum.

**Por que suspender, e não apagar:** apagar destruiria a resposta de *"o que a
camada de apoio afirmava naquela data"*, que é a pergunta que uma auditoria faz.

A tela mostra as publicações vigentes **e** as revertidas, lado a lado.

---

## 5. O limite com a certidão — o que NÃO está ligado

Esta é a parte que precisa ficar sem ambiguidade:

- **A certidão não consulta a camada curada nova.** Nenhum caminho de código liga
  uma coisa à outra hoje.
- **O contrato de conteúdo aprovado** (`buscarAprovadaPorCnpjHash`) seleciona por
  **decisão humana vigente**: entidade ativa, criada por uma publicação não
  revertida.
- **O contrato legado** (`buscarCanonicaPorHash`) continua selecionando por
  `run.status = 'concluido'` — ou seja, "o robô terminou sem exceção". Ele segue
  atrás de `ENABLE_SANEAMENTO_LAYER`, que está **desligado**.
- **Não há *fallback* de um para o outro.** Quando não há publicação aprovada, a
  resposta é "não há" — nunca "então use o último run concluído". Um *fallback*
  silencioso faria uma API que promete curadoria entregar saída de robô.

A integração futura exige gates de regressão próprios e **não** foi feita nesta
rodada.

---

## 6. Incidentes

| Sintoma | Causa | Ação |
|---|---|---|
| `FONTE_DESATUALIZADA` | atualidade não confirmada com o DBA | **correto.** Não contornar. Ver `PACOTE_DBA_NTI_REPLICA.md` §6 |
| `CONFLITO_VERSAO` | o caso mudou enquanto a tela estava aberta | recarregar e **conferir o que mudou** antes de publicar |
| `ESTADO_MUDOU` | alguém reabriu ou publicou nesse intervalo | recarregar |
| `IDEMPOTENCIA_CONFLITO` | a mesma chave foi usada para outro motivo | recarregar a tela para gerar chave nova |
| `FILA_NAO_PUBLICAVEL` | o caso é de treino | **correto.** Dado sintético não alcança a camada de apoio |
| `SNAPSHOT_AUSENTE` | o caso não registra de qual versão da fonte nasceu | casos criados à mão ou por semeadura não publicam. Só os do detector têm snapshot |
| Publicou e o conteúdo não aparece | publicação revertida | conferir o histórico no próprio caso |

---

## 7. Conferir contra o banco

```bash
npm run curadoria:verificar
```

Cobre, entre outras coisas: publicação completa, vínculo com as decisões, evento
*append-only* na mesma transação, contrato de conteúdo aprovado, reenvio
idempotente, conflito de chave, reabertura, publicação preservada, entidade
suspensa e histórico.

Resultado verificado em 18/09/2026: **46/46**.
