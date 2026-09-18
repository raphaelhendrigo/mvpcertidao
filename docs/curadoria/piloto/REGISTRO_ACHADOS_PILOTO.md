# Registro de achados do piloto

> **O que este documento é.** O registro de tudo que a sessão de treinamento
> revelar: defeito, ambiguidade de regra e barreira de uso. Uma linha por
> ocorrência, com reprodução suficiente para outra pessoa repetir.
>
> **O que este documento não é.** Não é avaliação de pessoas. Nenhuma entrada
> nomeia participante — a origem é registrada como `P1`/`P2` apenas quando
> importa para reproduzir.
>
> **Regra de preservação.** Achado corrigido **não é apagado**: muda de estado e
> ganha a evidência da correção. Versões anteriores deste relatório são
> preservadas no histórico do repositório.

| | |
|---|---|
| Versão | 1.0 |
| Estado | **nenhuma ocorrência registrada** — a sessão de treinamento com duas pessoas ainda não foi executada |
| Sessões cobertas | nenhuma |

---

## Classificação de gravidade

| Gravidade | Definição | O que ela obriga |
|---|---|---|
| **BLOQUEADOR** | impede a conclusão segura da tarefa **ou** permite ação indevida (decidir sem competência, conferir o próprio caso, adjudicar a própria divergência, publicar o que não devia) | corrigir e revalidar **antes** de nova sessão |
| **ALTO** | pode gerar decisão incorreta, perda de autoria, violação de segregação ou publicação inadequada | corrigir e revalidar **antes** de nova sessão |
| **MÉDIO** | causa erro operacional, retrabalho relevante ou barreira de acessibilidade | corrigir **ou** registrar mitigação explícita antes de nova sessão, quando estiver no fluxo do piloto |
| **BAIXO** | clareza ou consistência, sem risco imediato | pode aguardar; não bloqueia sessão |

> **Por que BLOQUEADOR inclui "permite ação indevida".** Uma tela que deixa a
> pessoa conferir o próprio caso não trava ninguém — ela conclui a tarefa
> rapidamente. O dano é invisível no momento e destrói a dupla revisão inteira.
> Por isso a gravidade não é medida pelo incômodo, e sim pelo que a ação produz.

---

## Modelo de entrada

```
### A-NN — <título curto>

| Campo | Valor |
|---|---|
| Sessão / data | |
| Tarefa | |
| Origem | participante P_ / facilitador / revalidação técnica |
| Gravidade | BLOQUEADOR / ALTO / MÉDIO / BAIXO |
| Impacto | o que acontece de errado, em termos do trabalho |
| Reprodução | passos numerados, com os rótulos exatos da tela |
| Evidência | captura, trecho de log sanitizado, id do caso sintético |
| Decisão | corrigir agora / corrigir depois / mitigar / não é defeito |
| Correção | commit, arquivo e teste de regressão |
| Revalidado em | comando e resultado |
| Estado | ABERTO / EM CORREÇÃO / CORRIGIDO / MITIGADO / NÃO PROCEDE |
```

---

## Ocorrências

*Nenhuma até o momento.* A primeira entrada será criada durante ou logo após a
primeira sessão com os dois servidores.

| ID | Título | Gravidade | Estado | Revalidado |
|---|---|---|---|---|
| — | — | — | — | — |

---

## Procedimento depois de uma correção de interface

Quando um achado for corrigido e a correção mudar a tela:

1. atualizar o tutorial afetado em `manuais/TUTORIAIS.md`, com o **rótulo novo**;
2. refazer **apenas** as capturas afetadas (`npm run curadoria:capturas`),
   conferindo uma a uma que a imagem corresponde ao passo que o nome anuncia;
3. registrar aqui o antes e o depois do rótulo;
4. reexecutar o conjunto de verificação pertinente e a regressão afetada —
   não a suíte inteira por hábito, e não menos do que o necessário;
5. só então marcar o achado como **CORRIGIDO**.

> **Não esconda defeito corrigido.** O valor deste registro para a próxima
> instituição que repetir o trabalho está justamente nos defeitos que apareceram
> e em como foram encontrados — não numa lista vazia.
