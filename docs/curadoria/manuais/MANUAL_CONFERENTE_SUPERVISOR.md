# Manual do conferente e do supervisor

Complementa o **Manual do revisor**, que deve ser lido antes. Aqui estão as duas
funções que existem para reduzir o risco de uma decisão isolada: a **segunda
conferência** e a **adjudicação**.

> Sem capturas de tela, pelo mesmo motivo do manual do revisor: elas devem sair
> da versão instalada, com dados sintéticos.

---

## 1. Por que existe uma segunda conferência

Uma decisão que altera identidade ou vínculo pode mudar quais processos aparecem
numa certidão. Errar para mais cria constrangimento; errar para menos pode
esconder um processo de controle externo.

Por isso a política inicial exige **dois servidores distintos** para:

- afirmar que dois cadastros são a mesma empresa (fusão);
- afirmar que cadastros tratados como um são empresas distintas (separação);
- associar um CNPJ a um cadastro que estava sem;
- trocar um identificador;
- incluir ou remover um vínculo com processo;
- **qualquer** alteração capaz de mudar o resultado da pesquisa da certidão.

> Esta política é **proposta operacional do piloto** e está sujeita à homologação
> da Coordenadoria Processual. Ela não diminui por causa de volume de fila:
> o sistema não tem nem por onde receber essa informação.

---

## 2. Conferir (segunda revisão)

**Quando usar:** quando um caso aparece em *Segunda conferência*.

**Pré-requisito:** você **não** pode ter registrado a primeira decisão daquele
caso. O sistema recusa, e recusa já na hora de assumir — para você não travar o
caso sem poder concluí-lo.

**Passos:**

1. *Curadoria* → *Segunda conferência*.
2. Abra o caso e **assuma** a tarefa.
3. Leia o caso do zero. Confira as evidências você mesmo.
4. Registre a sua conclusão.

**Resultado esperado:**

| Se você e o primeiro revisor… | O caso vai para |
|---|---|
| concluíram a mesma coisa | **Validado** (ou **Rejeitado**) |
| concluíram coisas diferentes | **Divergente**, aguardando adjudicação |
| ambos disseram "falta evidência" | **Aguardando evidência** |
| ambos encaminharam à supervisão | fila de adjudicação |

### Concordar exige concordar em tudo

Dois revisores que confirmam o problema mas discordam entre **"mesmo
estabelecimento"** e **"estabelecimentos da mesma empresa"** estão **divergindo**,
não concordando. É exatamente aí que mora o risco de uma fusão indevida, e o
sistema trata como divergência de propósito.

### Revisão às cegas

Nos casos da amostra de qualidade, a decisão do primeiro revisor fica **oculta**
até você concluir a sua. Isso é intencional: reduz o efeito de ver a resposta
antes de pensar. A tela avisa quando está nesse modo.

**Erro comum:** tentar "descobrir" o que o colega decidiu antes de decidir. Não
há como, e tentar contraria o objetivo da amostra.

---

## 3. Adjudicar (resolver divergência)

**Quando usar:** casos em *Dúvidas e divergências*.

**Pré-requisitos:**

- perfil de supervisor;
- **não** ter votado naquele caso. Quem votou não adjudica a própria divergência.

**Passos:**

1. *Curadoria* → *Dúvidas e divergências*.
2. Abra o caso. Leia as duas decisões, os motivos e as evidências de cada uma.
3. Assuma a tarefa.
4. Registre a decisão final. **A justificativa é obrigatória**, sempre.
5. Se faltar evidência para resolver, escolha **Falta evidência**: o caso volta a
   aguardar, o que é honesto.

**Resultado esperado:** o caso vai para **Validado** ou **Rejeitado**, com a
trilha completa preservada. A adjudicação **não apaga** as decisões anteriores —
elas continuam no histórico, com autoria e data.

**Erro comum:** adjudicar "pela maioria" ou "pelo mais experiente". A adjudicação
é uma decisão fundamentada sobre o caso, não uma contagem de votos. O texto que
você escreve é o que sustenta a versão final.

---

## 4. Publicação na camada de apoio

Um caso **Validado** ainda não foi publicado. A publicação é um passo à parte, e
o sistema recusa quando:

| Recusa | Significa |
|---|---|
| **Estado não validado** | o caso não passou pela aprovação |
| **Sem proposta** | confirmou-se o problema, mas não há valor aprovado para gravar |
| **Dupla revisão ausente** | falta a segunda decisão |
| **Revisores não distintos** | as duas decisões são da mesma pessoa |
| **Sem evidência** | há decisão aprovadora sem evidência registrada |
| **Fonte desatualizada** | não se sabe de quando são os dados de origem |

> **"Sem proposta" não é um erro seu.** Confirmar que existe um problema encerra
> a investigação, mas não completa o cadastro. São coisas diferentes, e o sistema
> as mantém separadas de propósito.

---

## 5. Três fatos que não devem ser confundidos

1. **Saneamento aprovado** na camada de apoio.
2. **Correção aplicada no e-TCM** — processo externo, com o DBA e a área de negócio.
3. **Autorização para emitir certidão** — decisão de outra alçada.

Nenhum dos três implica o outro. Se alguém perguntar "já está corrigido?", a
resposta precisa dizer **qual** dos três.

---

## 6. Exercício

> **Caso:** dois cadastros com CNPJs `44.444.444/0001-55` e `44.444.444/0002-36`,
> razões sociais quase idênticas, mesmo endereço.
>
> O revisor A concluiu: **Confirmo que há um problema** · *O mesmo
> estabelecimento, cadastrado duas vezes*, com evidência `TC/000888/2021 fls. 4`.
>
> O revisor B concluiu: **Confirmo que há um problema** · *Estabelecimentos da
> mesma empresa*, com a mesma evidência.
>
> O caso caiu em **Divergente**. Você é o supervisor e não votou. O que faz?

**Resposta comentada**

Os dois concordam que há um problema, mas **divergem na relação** — e é essa
divergência que importa. Os CNPJs têm a mesma raiz (`44.444.444`) e
estabelecimentos **diferentes** (`0001` e `0002`).

Decisão correta: acompanhar o revisor B — **estabelecimentos da mesma empresa**.

Justificativa a registrar, por exemplo: *"Os identificadores compartilham a raiz
44.444.444 mas correspondem a estabelecimentos distintos (0001 e 0002). Conforme
fls. 4 do TC/000888/2021, trata-se de matriz e filial. Não há duplicidade: os
cadastros devem permanecer separados, com relação tipada entre eles."*

*Por que a decisão de A seria danosa:* fundir os dois faria os estabelecimentos
virarem um só na camada de apoio. Numa certidão futura, processos de um dos
estabelecimentos poderiam ser atribuídos ao outro — ou deixar de ser localizados.
Endereço igual e nome parecido são o que se espera de matriz e filial; não são
prova de que sejam o mesmo estabelecimento.

*Se a evidência não esclarecesse:* **Falta evidência**, e o caso volta a aguardar.
