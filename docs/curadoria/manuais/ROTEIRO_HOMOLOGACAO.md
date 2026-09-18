# Roteiro de homologação pelos dois servidores

Para a Coordenadoria Processual aceitar — ou recusar — o módulo de curadoria.
Quem executa são os **dois servidores da CP**, não a equipe técnica: o que se
homologa é se o fluxo serve ao trabalho deles.

Cada item tem **o que fazer**, **o que deve acontecer** e um espaço para o
veredito. Um item que falhe **não invalida os demais** — registre e siga.

---

## Antes de começar

- [ ] Módulo habilitado nesta instalação.
- [ ] Um usuário para cada servidor, com perfis `revisor_cp` e `conferente_cp`.
- [ ] Um terceiro usuário com `supervisor_cp`, ou a decisão registrada de que a
      adjudicação ficará pendente até a CP indicar o responsável.
- [ ] Casos de treinamento criados (`npm run curadoria:treino`).
- [ ] Usuários **provisionados pela tela `Usuários`**, com projeção **Ativo** e
      os perfis visíveis na coluna *Competências*. Ver `../RUNBOOK_PROVISIONAMENTO.md`.
- [ ] Nenhum usuário em **pendente de sincronização**. Se houver, use
      *Reconciliar agora* antes de seguir.
- [ ] Cada servidor **definiu a própria senha** no primeiro acesso (a coluna
      *deve trocar a senha* não pode estar marcada para quem vai decidir).
- [ ] Seletor **Fila** em *"Treinamento e investigação de regra"* — os casos
      sintéticos não aparecem na fila de Operação, que hoje está vazia.
- [ ] Se a tela avisar que o usuário **não está provisionado**, a homologação
      para aqui: reconcilie primeiro. Insistir só produziria recusa sem trabalho
      feito.
- [ ] Tela **Indicadores** acessível, mostrando a procedência da fila e os
      percentuais como *não calculável* onde não há denominador.

> **A ausência de um supervisor indicado é um resultado válido de homologação**,
> e deve ser registrada como pendência da CP, não contornada com um nome
> qualquer.

---

## Parte 1 — O fluxo básico

| # | O que fazer | O que deve acontecer | Veredito |
|---|---|---|---|
| 1.1 | Abrir *Curadoria* | A área abre e mostra as seções | ☐ ok ☐ falhou |
| 1.2 | Ver *Casos disponíveis* | A lista mostra o total e a página atual | ☐ ok ☐ falhou |
| 1.3 | Abrir um caso | A tela explica o problema em linguagem comum, sem jargão técnico | ☐ ok ☐ falhou |
| 1.4 | Assumir a tarefa | O caso sai de *Disponíveis* e entra em *Minha fila* | ☐ ok ☐ falhou |
| 1.5 | Liberar sem decidir | O caso volta para *Disponíveis* | ☐ ok ☐ falhou |

**Pergunta de homologação:** a tela de análise apresenta as informações na ordem
em que você raciocina? Se não, o que deveria vir antes?

---

## Parte 2 — As decisões

| # | O que fazer | O que deve acontecer | Veredito |
|---|---|---|---|
| 2.1 | Abrir a lista de conclusões | As oito opções aparecem com explicação | ☐ ok ☐ falhou |
| 2.2 | Escolher **Confirmo que há um problema** e marcar "estou propondo um valor" | O sistema **recusa** e explica | ☐ ok ☐ falhou |
| 2.3 | Escolher **Falta evidência** | O caso fica *Aguardando evidência* | ☐ ok ☐ falhou |
| 2.4 | Afirmar identidade sem registrar evidência | O sistema **recusa** | ☐ ok ☐ falhou |
| 2.5 | Afirmar identidade com evidência | Pede **confirmação** mostrando o efeito | ☐ ok ☐ falhou |
| 2.6 | Resolver o caso marcado como ARMADILHA | A relação correta é *estabelecimentos da mesma empresa* | ☐ ok ☐ falhou |

**Pergunta de homologação:** os rótulos das oito conclusões correspondem ao que
vocês chamam essas situações no dia a dia da CP? Liste os que mudariam.

---

## Parte 3 — Dupla revisão e segregação

| # | O que fazer | O que deve acontecer | Veredito |
|---|---|---|---|
| 3.1 | Servidor A decide num caso que exige dois | Caso vai para *Aguardando conferência* | ☐ ok ☐ falhou |
| 3.2 | A tenta **assumir** a conferência do próprio caso | O sistema **recusa** e explica | ☐ ok ☐ falhou |
| 3.3 | B assume e confere concordando | Caso vai para *Validado* | ☐ ok ☐ falhou |
| 3.4 | Em outro caso, B confere discordando | Caso vai para *Divergente* | ☐ ok ☐ falhou |
| 3.5 | A e B concordam na conclusão mas divergem na relação | Caso vai para *Divergente* | ☐ ok ☐ falhou |

**Pergunta de homologação:** a lista de ações que exigem duas pessoas está certa
para a CP? Falta alguma? Sobra alguma?

---

## Parte 4 — O que o sistema recusa

| # | O que fazer | O que deve acontecer | Veredito |
|---|---|---|---|
| 4.1 | Dois servidores abrem o mesmo caso e ambos clicam em assumir | Só um consegue; o outro recebe mensagem clara | ☐ ok ☐ falhou |
| 4.2 | Abrir um caso, esperar o colega decidir, e então decidir | Mensagem de que o caso mudou; pede recarregar | ☐ ok ☐ falhou |
| 4.3 | Clicar duas vezes em registrar | Não duplica a decisão | ☐ ok ☐ falhou |
| 4.4 | Verificar publicação de um caso validado sem proposta | Recusa com **Sem proposta** | ☐ ok ☐ falhou |

**Pergunta de homologação:** as mensagens de recusa dizem **o que fazer em
seguida**, ou só que algo deu errado?

---

## Parte 5 — Linguagem e acessibilidade

| # | O que verificar | Veredito |
|---|---|---|
| 5.1 | Nenhum nome de tabela, comando ou erro técnico aparece no fluxo comum | ☐ ok ☐ falhou |
| 5.2 | Nenhuma informação é transmitida **só** por cor | ☐ ok ☐ falhou |
| 5.3 | Dá para percorrer a tela inteira pelo teclado, com foco visível | ☐ ok ☐ falhou |
| 5.4 | Nenhum texto sugere que a IA "tem certeza" ou está "100% correta" | ☐ ok ☐ falhou |
| 5.5 | Ampliar a página em 200% não quebra a leitura | ☐ ok ☐ falhou |

> A acessibilidade tem como alvo WCAG 2.2 nível AA. Estes itens são verificação
> **manual**; nenhuma ferramenta automática comprova conformidade integral, e o
> projeto não a declara.

---

## Parte 6 — Os três fatos distintos

Pergunta oral a cada servidor, ao final:

> "Um caso está validado. O que já é verdade e o que ainda não é?"

**Resposta esperada:** o saneamento foi aprovado na camada de apoio. A correção
**não** foi aplicada no e-TCM. A emissão de certidão **não** está autorizada por
isso. São três fatos diferentes.

☐ ambos responderam corretamente ☐ é preciso reforçar no treinamento

---

## Registro final

**Data:** ______________
**Servidores:** ______________________________________________
**Itens aprovados:** ____ / ____

**Pendências que impedem o uso:**

_______________________________________________________________

**Pendências que não impedem, mas precisam de acompanhamento:**

_______________________________________________________________

**Pontos submetidos à homologação da CP** (já conhecidos):

1. A política de dupla revisão é **proposta operacional do piloto** — a CP
   confirma a lista de ações que exigem dois servidores?
2. Um encaminhamento à supervisão na primeira rodada hoje segue para a segunda
   conferência, porque não existe um estado próprio de "aguardando supervisão".
   A CP quer um estado separado?
3. Quem adjudica não pode ter votado no caso. Foi escolha conservadora da
   implementação, não exigência expressa. A CP confirma?
4. Quem será o responsável pela adjudicação na CP?

**Parecer:** ☐ aprovado ☐ aprovado com ressalvas ☐ não aprovado
