# Matriz de decisões para homologação da Coordenadoria Processual

> **Para quem.** Coordenadoria Processual do TCM-SP. Este documento não é
> técnico: cada item é uma decisão de trabalho que só a CP pode tomar.
>
> **Como o sistema se comporta enquanto não há decisão.** Ele mantém sempre a
> **opção mais conservadora** — a que menos altera cadastro e a que mais exige
> confirmação humana. Isso significa que **nenhum item abaixo está travando o
> treinamento**: o sistema funciona hoje, apenas de forma mais restritiva do que
> a CP talvez queira.
>
> **Nada aqui está homologado.** As colunas de responsável, data e registro estão
> em branco de propósito. Preenchê-las é ato da CP, conforme o processo interno
> que o TCM-SP indicar.

| | |
|---|---|
| Versão | 1.0 |
| Origem | rodada de preparação do piloto de treinamento sintético |
| Situação | **aguardando apreciação da CP** — nenhum item homologado |

---

## Antes da matriz: o que este módulo faz e o que não faz

Três frases que mudam a leitura de tudo o que vem depois:

1. **O sistema não altera o e-TCM.** Ele registra o que servidores da CP
   concluíram sobre cadastros, numa **camada de apoio própria**. A correção no
   e-TCM, quando couber, continua sendo ato do processo de sempre.
2. **O sistema não emite certidão.** A emissão não está conectada a este módulo.
3. **Hoje a fila de operação está vazia**, porque o acesso à réplica do e-TCM
   ainda não foi liberado pelo DBA e pelo NTI. As decisões abaixo valem desde já,
   mas só produzem efeito quando houver caso real na fila.

> **Fora do escopo desta matriz.** A regra temporal da segunda modalidade de
> certidão **não** é tratada aqui. A primeira modalidade permanece **sem corte de
> oito anos** e **sem corte em 19/08/2018**, conforme a decisão mais recente
> registrada no projeto. Este documento não altera, não revisa e não reabre
> aquele ponto.

---

## D-01 — Quais tipos de caso exigem duas pessoas

**Decisão atual do sistema.** Exigem obrigatoriamente duas pessoas distintas
(uma decide, outra confere) as ações que mexem em identidade ou vínculo:

- afirmar que dois cadastros são a mesma entidade;
- afirmar que cadastros tratados como um são entidades distintas;
- associar um CNPJ a cadastro que estava sem identificador;
- trocar um identificador existente por outro;
- incluir ou remover vínculo entre entidade e processo.

Ficam fora da exigência: normalização que preserva o original e classificação
sem efeito sobre identidade ou vínculo.

**O que o sistema deliberadamente não faz.** A exigência de dupla revisão **não**
considera tamanho de fila, prazo nem volume. Não existe caminho para "liberar
revisão única porque a fila está grande" — a informação sequer chega à regra.

| Alternativas | Impacto |
|---|---|
| **(a) Manter como está** | mais trabalho por caso; erro de identidade exige duas pessoas concordando |
| (b) Ampliar a exigência às duas ações hoje isentas | elimina o julgamento sobre "baixo impacto"; aumenta o custo de casos triviais |
| (c) Reduzir a exigência para alguma das seis | acelera; abre caminho para alteração de identidade por uma pessoa só |

**Recomendação técnica:** (a). | **Responsável:** ____ | **Data:** ____ | **Registro:** ____

---

## D-02 — O que cada relação significa, em linguagem de trabalho

O sistema **não** usa "duplicado sim/não". Usa seis relações, porque forçar essas
situações a um booleano foi exatamente o que produziu o risco que o projeto tenta
remover. A CP precisa confirmar que os significados abaixo são os corretos.

| Relação | Significado proposto | Consequência prática |
|---|---|---|
| **MESMO_ESTABELECIMENTO** | o mesmo estabelecimento foi cadastrado duas vezes | afirma identidade; os cadastros passam a ser tratados como um |
| **ESTABELECIMENTOS_MESMA_RAIZ** | mesma raiz de CNPJ, estabelecimentos diferentes (matriz e filial) | **não é duplicidade**; os cadastros permanecem separados |
| **ALIAS_DENOMINACAO_HISTORICA** | mesma entidade sob nome antigo ou abreviação | afirma identidade; o nome histórico é preservado, não apagado |
| **ENTIDADES_DISTINTAS** | entidades juridicamente distintas | registra proibição explícita de ligar; protege contra fusão futura indevida |
| **POSSIVEL_SUCESSAO_A_ANALISAR** | indício de incorporação, cisão ou sucessão | exige análise temporal; não conclui identidade |
| **INCONCLUSIVO** | não foi possível concluir | o caso não avança; **não** admite valor proposto junto |

**O ponto que mais importa:** `ESTABELECIMENTOS_MESMA_RAIZ` **não é duplicidade**.
Matriz e filial compartilham os oito primeiros dígitos do CNPJ e são
estabelecimentos diferentes. Tratá-los como duplicidade uniria dois cadastros que
devem permanecer separados — e um vínculo processual poderia deixar de aparecer
onde deveria.

**Decisão pedida:** confirmar os seis significados, ou corrigir os que divergirem
da prática da Coordenadoria.

**Responsável:** ____ | **Data:** ____ | **Registro:** ____

---

## D-03 — Escalonamento deve ter estado próprio?

**Situação.** Um caso vai para `DIVERGENTE` em duas situações diferentes:

- **divergência real**: os dois revisores chegaram a conclusões incompatíveis;
- **escalonamento**: os dois **concordaram** que o caso excede a alçada deles e
  pediram orientação. Não houve discordância nenhuma.

**Decisão atual do sistema.** O estado gravado é o mesmo (`DIVERGENTE`), mas a
tela de indicadores **separa os dois números**, reconstruindo a natureza a partir
das decisões registradas. Somá-los inflaria a taxa de conflito com casos em que
ninguém discordou.

| Alternativas | Impacto |
|---|---|
| **(a) Manter um estado e dois indicadores** | nenhuma mudança de banco; a distinção existe onde é lida |
| (b) Criar estado próprio para escalonamento | mais clareza na fila; exige migração e revisão dos relatórios |

**Recomendação técnica:** (a) para o piloto; reavaliar se a CP observar confusão
na fila durante a operação real.

**Responsável:** ____ | **Data:** ____ | **Registro:** ____

---

## D-04 — Quem será supervisor e adjudicador

**Situação.** O perfil de supervisor é o único que resolve divergência e autoriza
publicação na camada de apoio. Hoje **não há ninguém designado**.

**Consequência de não designar:** toda divergência **permanece pendente**,
indefinidamente. Isso é o comportamento correto, e vale inclusive no treinamento.

**Decisão pedida:** nome e matrícula de quem exercerá a supervisão, e de um
substituto para ausências.

**Responsável:** ____ | **Data:** ____ | **Registro:** ____

---

## D-05 — O adjudicador pode ter votado na mesma rodada?

**Decisão atual do sistema: não pode.** Quem já registrou decisão num caso fica
impedido de adjudicar aquele mesmo caso.

**Por que está assim.** A norma interna não diz explicitamente que o adjudicador
não pode ter votado antes. A implementação adotou a leitura conservadora porque
um supervisor que resolve a divergência da qual ele próprio é parte decide **em
causa própria**.

**Custo dessa escolha.** Com equipe pequena, pode haver caso sem ninguém elegível
para adjudicar — e ele fica pendente até que outra pessoa seja designada.

| Alternativas | Impacto |
|---|---|
| **(a) Manter o impedimento** | protege a imparcialidade; pode travar casos em equipe reduzida |
| (b) Permitir que o adjudicador tenha votado | destrava; enfraquece a independência da terceira instância |
| (c) Permitir com registro destacado do conflito | destrava e deixa rastro; exige ajuste de tela e de auditoria |

**Recomendação técnica:** (a). Se a CP escolher (b) ou (c), a mudança é pontual e
está isolada em um único ponto do código.

**Responsável:** ____ | **Data:** ____ | **Registro:** ____

---

## D-06 — Quais decisões podem ser publicadas na camada de apoio

**Decisão atual do sistema.** Publicar exige, cumulativamente:

1. caso em estado **validado** (duas pessoas concordaram);
2. **proposta de valor** registrada — decisão sem valor proposto não publica;
3. **fonte com atualidade conhecida** — hoje isto **bloqueia** a publicação,
   porque o DBA ainda não confirmou o mecanismo de atualização da réplica;
4. caso **fora da fila de treinamento** — dado sintético nunca alcança a camada
   de apoio;
5. ato de quem tem competência de supervisão.

**Decisão pedida:** confirmar que essas cinco condições correspondem ao que a CP
entende por "pronto para publicar", ou indicar o que falta.

**Responsável:** ____ | **Data:** ____ | **Registro:** ____

---

## D-07 — Quando uma decisão precisa ser reaberta

**Decisão atual do sistema.** A reabertura preserva o histórico: a publicação
anterior **não é apagada**, é marcada como revertida, e a entidade correspondente
fica suspensa. O histórico continua mostrando as duas.

**O que falta decidir:** *quando* reabrir. Hipóteses que a CP precisa classificar:

| Situação | Reabre? |
|---|---|
| O cadastro na origem mudou depois da decisão | ____ |
| Surgiu documento novo que contradiz a conclusão | ____ |
| A relação foi classificada errada (ex.: filial tratada como duplicidade) | ____ |
| A réplica foi atualizada e o caso foi decidido sobre versão antiga | ____ |
| Erro material de digitação na proposta | ____ |

**Responsável:** ____ | **Data:** ____ | **Registro:** ____

---

## D-08 — Ausência confirmada sem valor comprovado

**Situação.** O revisor confirma que o cadastro **não tem** CNPJ, mas não
consegue comprovar qual seria o correto. É o caso mais frequente da base: 22.039
de 25.542 cadastros históricos não têm CNPJ.

**Decisão atual do sistema.** O revisor registra "problema confirmado" **sem**
valor proposto. O caso pode chegar a validado, mas **não é publicável** — falta a
proposta exigida pelo item 2 de D-06.

**Decisão pedida:** confirmar que "confirmar a ausência sem propor valor" é
resultado útil e deve ser registrado, mesmo sem publicação. A alternativa —
exigir valor sempre — empurraria o revisor a arbitrar um CNPJ que ele não
comprovou.

**Recomendação técnica:** manter como está.

**Responsável:** ____ | **Data:** ____ | **Registro:** ____

---

## D-09 — Política de amostra independente de qualidade

**Situação.** O sistema tem uma fila separada para amostra de qualidade, que não
se mistura com a fila de operação. Ela está **vazia** e nenhuma rotulação foi
feita.

**Decisão pedida:**

| Ponto | Decisão |
|---|---|
| Haverá amostra independente de qualidade? | ____ |
| Quem rotula? (não pode ser quem decidiu o caso na operação) | ____ |
| Com que periodicidade | ____ |
| O resultado da amostra pode reabrir casos já decididos? | ____ |

O desenho metodológico está em `PROTOCOLO_AMOSTRA_OURO.md`. **Nenhuma rotulação
será feita antes desta decisão.**

**Responsável:** ____ | **Data:** ____ | **Registro:** ____

---

## D-10 — Critérios para iniciar e encerrar o piloto com dados da réplica

**Decisão pedida:** a partir de que ponto a CP considera o piloto com dados reais
iniciado, e o que a faria suspendê-lo.

| Ponto | Proposta técnica | Decisão da CP |
|---|---|---|
| Tamanho do primeiro lote | 50 a 100 casos | ____ |
| Como escolher os casos | estratos definidos pela CP, não "os primeiros da lista" | ____ |
| Quem confere a procedência antes de liberar aos revisores | supervisor designado | ____ |
| O que suspende o piloto | achado bloqueador, discordância acima do aceitável, ou dúvida sobre procedência | ____ |
| Duração do primeiro lote | até esgotar o lote, com reunião de calibração ao final | ____ |
| Quem decide continuar, ajustar ou suspender | CP, em reunião registrada | ____ |

**Responsável:** ____ | **Data:** ____ | **Registro:** ____

---

## Folha de homologação

| Item | Decisão | Responsável | Data | Registro |
|---|---|---|---|---|
| D-01 quais casos exigem duas pessoas | | | | |
| D-02 significado das seis relações | | | | |
| D-03 estado próprio para escalonamento | | | | |
| D-04 supervisor e adjudicador | | | | |
| D-05 adjudicador que votou antes | | | | |
| D-06 o que pode ser publicado | | | | |
| D-07 quando reabrir | | | | |
| D-08 ausência sem valor comprovado | | | | |
| D-09 amostra de qualidade | | | | |
| D-10 início e fim do piloto com réplica | | | | |

> Enquanto um item estiver em branco, o sistema mantém a opção conservadora
> descrita no próprio item. Nenhuma decisão é presumida a partir do silêncio.
