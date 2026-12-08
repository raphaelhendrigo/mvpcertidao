# Dez tutoriais da curadoria do e-TCM

> **Como usar este arquivo.** Cada tutorial é independente e tem sempre a mesma
> estrutura: objetivo, quem faz, o que precisa antes, passos com os rótulos
> **exatos** da tela, exercício, o que deve acontecer, o erro mais comum, como
> sair dele e a quem recorrer. Faça na ordem na primeira vez; depois, volte
> direto ao que precisar.
>
> **Os exercícios usam a fila de treinamento.** Nada ali corresponde a uma empresa
> ou processo real, e nenhuma decisão tomada ali alimenta a camada de apoio. A
> tela avisa isso permanentemente, em amarelo, no topo.

## Vocabulário que muda o sentido da frase

Estas seis palavras não são sinônimos. Trocar uma pela outra muda o que você
está afirmando:

| Palavra | O que significa |
|---|---|
| **Suspeita** | o robô achou um padrão. Ninguém conferiu nada ainda |
| **Problema confirmado** | uma pessoa olhou e confirmou que há algo errado. **Não** diz qual é o valor certo |
| **Proposta comprovada** | uma pessoa afirma **qual** é o valor correto, com evidência registrada |
| **Publicação na camada de apoio** | a proposta foi gravada no banco **do MVP**, com dupla revisão. **O e-TCM continua igual** |
| **Correção no e-TCM** | alguém com competência alterou o cadastro institucional. **Isto não acontece por esta tela** |
| **Prévia x certidão oficial** | esta ferramenta faz triagem preliminar. Ela **não** emite certidão |

---

# Tutorial 1 — Entender o trabalho e acessar a fila

**Objetivo.** Entrar no sistema, definir sua senha e reconhecer as três filas.

**Quem faz.** Todo servidor da CP, no primeiro dia.

**Antes de começar.** Seu nome de usuário e a senha inicial, entregues
pessoalmente pela equipe técnica.

**Passos.**

1. Abra o endereço da aplicação e entre com seu usuário e a senha inicial.
2. O sistema abre direto **Defina a sua senha**. Não dá para pular: enquanto você
   usar a senha que outra pessoa digitou, a trilha diria que foi aquela pessoa
   quem decidiu.
3. Digite a senha atual, escolha a nova (mínimo 12 caracteres) e repita.
4. Ao concluir, **todas as sessões são encerradas**. Entre de novo com a nova.
5. No menu à esquerda, clique **Curadoria**.
6. No alto à direita, veja o seletor **Fila**:
   - **Operação** — casos reais. Hoje está vazia (tutorial 10);
   - **Treinamento e investigação de regra** — casos sintéticos. É onde você
     treina;
   - **Amostra-ouro (avaliação)** — usada em medição, com a decisão do outro
     revisor oculta.
7. Escolha **Treinamento e investigação de regra** e veja o aviso amarelo.
8. Percorra as abas: **Minha fila**, **Casos disponíveis**, **Segunda
   conferência**, **Dúvidas e divergências**, **Concluídos**, **Ajuda**.

**Exercício.** Abra **Casos disponíveis** e conte quantos casos aparecem. Abra
**Ajuda** e leia a explicação das oito conclusões. Não decida nada ainda.

**Resultado esperado.** Você entra com a sua senha, vê o aviso amarelo de fila
sintética e a lista de casos `TREINO-...`.

**Erro mais comum.** Trabalhar na fila errada. O aviso amarelo é a única coisa
que distingue um caso de treino de um caso real, e ele fica na tela o tempo todo.

**Recuperação.** Troque o seletor **Fila** e clique **Atualizar**.

**Apoio.** Equipe técnica do MVP.

---

# Tutorial 2 — Possível duplicidade com o mesmo CNPJ

**Objetivo.** Decidir um caso em que vários cadastros compartilham o mesmo CNPJ.

**Quem faz.** Revisor.

**Antes de começar.** Tutorial 1 concluído; perfil **Revisor (CP)**.

**Passos.**

1. Fila **Treinamento**, aba **Casos disponíveis**.
2. Abra um caso cujo assunto seja `MESMO_CNPJ_VARIOS_CADASTROS`.
3. Leia **O que precisa ser conferido**: assunto, **Prioridade** (com o motivo
   escrito por extenso), **Origem**, **Versão da fonte** e **Afeta a certidão?**.
4. Clique **Assumir esta tarefa**. O caso passa a ser seu por tempo limitado.
5. No formulário, escolha a **conclusão**. As duas que importam aqui:
   - *A correção sugerida está certa* — você afirma **qual** é o valor correto;
   - *Confirmo que há um problema* — você confirma a suspeita e **não** afirma o
     valor correto.
6. Escolha a **relação entre os cadastros**. Esta é a parte que mais erra, e os
   rótulos na tela são exatamente estes:
   - *O mesmo estabelecimento, cadastrado duas vezes* — a mesma unidade, o mesmo
     CNPJ completo;
   - *Estabelecimentos da mesma empresa (matriz e filial)* — **não** são a mesma
     unidade;
   - *Mesma entidade, nome antigo ou abreviado* — a empresa mudou de nome;
   - *São empresas diferentes*;
   - *Pode haver sucessão — precisa de análise*;
   - *Não consegui concluir*.
7. Escreva a **justificativa** citando onde você viu: processo, folha, documento.
8. Marque as **evidências vistas**.
9. Clique em registrar a decisão.

**Exercício.** Decida um caso `MESMO_CNPJ_VARIOS_CADASTROS` escolhendo *O mesmo
estabelecimento, cadastrado duas vezes*, com justificativa citando um número de
processo sintético.

**Resultado esperado.** O caso fica **Aguardando conferência** e some da sua
fila: ele agora espera **outra pessoa**.

**Erro mais comum.** Escolher *O mesmo estabelecimento, cadastrado duas vezes*
quando são matriz e filial. São dois estabelecimentos distintos com a mesma raiz
de CNPJ, e tratá-los como um só funde duas unidades no cadastro canônico.

**Recuperação.** Se você percebeu depois de registrar, **não** tente registrar
de novo: avise a conferência pela justificativa do caso e peça à supervisão. A
trilha é permanente e a correção é uma decisão nova, não um apagamento.

**Apoio.** Supervisor da CP.

---

# Tutorial 3 — Tratar CNPJ ausente

**Objetivo.** Decidir um caso em que o cadastro não tem CNPJ.

**Quem faz.** Revisor.

**Antes de começar.** Tutorial 2 concluído.

**Passos.**

1. Abra um caso com assunto `CNPJ_AUSENTE`.
2. Antes de decidir, responda três perguntas:
   - o CNPJ **existe** e não foi digitado?
   - o CNPJ **não existia** à época do cadastro?
   - o cadastro é de **pessoa física** e entrou aqui por engano?
3. Escolha conforme a resposta:
   - achou o CNPJ com evidência → *A correção certa é outra* e registre a
     evidência;
   - não achou → *Não dá para decidir: falta evidência*;
   - o campo não era exigido no período → *A regra não se aplica a este registro*.
4. Justifique sempre.

**Exercício.** Decida um caso `CNPJ_AUSENTE` como *falta evidência* e observe
para onde ele vai.

**Resultado esperado.** O caso fica **Aguardando evidência**. Ele não está
parado por falta de gente: está parado por falta de documento.

**Erro mais comum.** Preencher o CNPJ "por dedução", a partir do nome. Nome
parecido não é prova. Sem documento, a resposta é *falta evidência*.

**Recuperação.** Um caso em **Aguardando evidência** volta a ser decidível quando
a evidência aparecer. Ninguém precisa "desfazer" nada.

**Apoio.** Supervisor da CP.

---

# Tutorial 4 — Distinguir homônimo, filial e nome histórico

**Objetivo.** Não fundir duas empresas diferentes.

**Quem faz.** Revisor e conferente.

**Antes de começar.** Tutorial 3 concluído.

**Passos.**

1. Abra um caso com assunto `NOME_SEMELHANTE_CNPJS_DIFERENTES`.
2. Compare, nesta ordem:
   - **CNPJ completo** igual → *O mesmo estabelecimento, cadastrado duas vezes*;
   - **raiz igual, sufixo diferente** → *Estabelecimentos da mesma empresa
     (matriz e filial)*, e são **distintos**;
   - **CNPJ diferente, nome igual** → homônimos: *São empresas diferentes*, até
     prova em contrário;
   - **nome diferente, mesmo CNPJ** → *Mesma entidade, nome antigo ou abreviado*.
3. Escolha a relação que corresponde ao que você **verificou**, não ao que
   parece.
4. Se não deu para concluir: *Não dá para decidir: falta evidência*, ou
   *Encaminhar à supervisão*.

**Exercício.** Abra o caso `NOME_SEMELHANTE_CNPJS_DIFERENTES` e decida *São
empresas diferentes*, justificando pela diferença de CNPJ.

**Resultado esperado.** O caso registra que **não** deve haver fusão. Isso é uma
decisão de valor, e não uma recusa.

**Erro mais comum.** Tratar mesma razão social como prova de identidade. Nomes se
repetem, especialmente nomes genéricos.

**Recuperação.** Se a conferência discordar, o caso vai para **Dúvidas e
divergências** e a supervisão decide — que é exatamente o desenho.

**Apoio.** Supervisor da CP.

---

# Tutorial 5 — Segunda revisão e divergência

**Objetivo.** Conferir a decisão de outra pessoa e entender o que acontece quando
vocês discordam.

**Quem faz.** O outro servidor da CP (o que **não** decidiu).

**Antes de começar.** Um caso em **Aguardando conferência**, deixado pelo colega.

**Passos.**

1. Aba **Segunda conferência**. Abra o caso.
2. Leia **Decisões já registradas**: quem decidiu, o quê, com qual relação e com
   qual justificativa.
3. Clique **Assumir esta tarefa**.
4. Decida com o **seu** julgamento. Concordar por educação anula a dupla revisão.
5. Registre.

**Exercício.** Confira o caso do Tutorial 2. Depois, peça ao colega para conferir
um caso seu escolhendo uma **relação diferente** da sua.

**Resultado esperado.**

- mesma conclusão **e** mesma relação → o caso fica **Validado**;
- conclusões ou relações diferentes → o caso fica **Divergente** e aparece na aba
  **Dúvidas e divergências**.

**Erro mais comum.** Achar que "conclusão igual" basta. **Não basta.** Confirmar
o problema discordando entre *O mesmo estabelecimento, cadastrado duas vezes* e
*Estabelecimentos da mesma empresa (matriz e filial)* é divergência de verdade —
é exatamente aí que mora a fusão indevida.

**Recuperação.** Se você tentar conferir um caso que **você** decidiu, o sistema
recusa com *segregação de funções*, e não deixa nem assumir. Isso é proteção, e
não defeito: peça à outra pessoa.

**Apoio.** Supervisor da CP.

---

# Tutorial 6 — Dado antigo, fonte indisponível e concorrência

**Objetivo.** Reconhecer três situações em que **não decidir** é a resposta certa.

**Quem faz.** Revisor e conferente.

**Antes de começar.** Tutorial 5 concluído.

**Passos.**

1. **Fonte indisponível.** Se a tela mostrar *Não foi possível carregar*, isso é
   **diferente** de *Nenhum caso encontrado*. Não conclua que o trabalho acabou:
   o sistema não conseguiu responder. Clique **Tentar de novo** e avise a equipe
   técnica se persistir.
2. **Dado antigo.** No detalhe, confira **Versão da fonte**. Se estiver *Não
   registrada*, você não sabe de quando é o dado. Para negar a existência de algo
   ("não consta"), isso importa; para confirmar o que **está** lá, não.
3. **Concorrência.** Se ao registrar aparecer *o caso mudou desde que você o
   abriu*, alguém trabalhou nele em paralelo. **Recarregue e leia o que mudou
   antes de decidir de novo.** Não repita a decisão às cegas.
4. **Reserva de outra pessoa.** *O caso está reservado por outro usuário*
   significa que alguém está com ele agora. Pegue outro caso.

**Exercício.** Abra o mesmo caso em duas janelas. Assuma numa, e tente assumir na
outra. Leia a mensagem.

**Resultado esperado.** Só uma das janelas consegue. A outra recebe recusa
explicando o motivo, e nada é sobrescrito.

**Erro mais comum.** Clicar de novo depois de um erro de rede, sem ler. Se a
decisão **foi** gravada, o reenvio devolve o mesmo desfecho e avisa *"nada foi
gravado de novo"*. Se não foi, ela é gravada uma vez.

**Recuperação.** Recarregue o caso: a tela sempre mostra o estado real.

**Apoio.** Equipe técnica do MVP.

---

# Tutorial 7 — Datas e registros históricos incomuns

**Objetivo.** Não tratar uma diferença de época como erro de cadastro.

**Quem faz.** Revisor.

**Antes de começar.** Tutorial 6 concluído.

**Passos.**

1. Abra um caso com assunto `CONFLITO_TEMPORAL`.
2. Separe duas coisas que a tela mostra lado a lado:
   - **quando o fato ocorreu** (a vigência do que está registrado);
   - **quando o registro foi feito** (o instante do cadastro).
3. Pergunte: a regra que o robô aplicou **existia** na época do registro?
4. Cadastro dos anos 1990 sem CNPJ frequentemente não é erro: o campo não era
   exigido. Nesse caso, *A regra não se aplica a este registro*.
5. Data de registro **anterior** ao fato, ou fato no futuro, é sinal de erro de
   digitação — mas só com evidência. Sem ela, *falta evidência*.

**Exercício.** Decida o caso `CONFLITO_TEMPORAL` como *A regra não se aplica a
este registro*, justificando pela época.

**Resultado esperado.** O caso é encerrado sem afirmar que existe erro, e sem
afirmar que está tudo certo. É a terceira resposta possível, e ela é legítima.

**Erro mais comum.** Aplicar a regra de hoje a um cadastro de trinta anos atrás.

**Recuperação.** Se você já decidiu como *problema confirmado* e depois percebeu
que era questão de época, informe a supervisão: a correção é uma decisão nova.

**Apoio.** Supervisor da CP.

---

# Tutorial 8 — Publicação, reabertura e correção na origem

**Objetivo.** Publicar um caso validado na camada de apoio, reabrir quando
necessário, e saber o que **não** acontece.

**Quem faz.** Supervisor da CP.

**Antes de começar.** Perfil **Supervisor (CP)** e um caso em **Validado**.

**Passos.**

1. Abra o caso validado. Role até **Camada curada**.
2. Escreva o **motivo** (mínimo 15 caracteres), dizendo por que este conteúdo
   deve alimentar a consulta de apoio.
3. Clique **Publicar na camada curada**.
4. Para reabrir: abra o caso publicado, escreva a **justificativa** (mínimo 20
   caracteres) e clique **Reabrir caso publicado**.

**Exercício.** Tente publicar um caso da fila de **treinamento**.

**Resultado esperado do exercício.** O sistema **recusa**: a fila de treinamento
não publica. Dado sintético não alcança a camada que a consulta institucional vai
usar. Esta recusa é o resultado esperado — não é uma falha.

**No laboratório de hoje, a publicação também é recusada por outro motivo:**
*a fonte que sustentou a decisão mudou desde então*. O mecanismo de atualização
da réplica ainda não foi confirmado com o DBA. Isso é intencional: uma afirmação
sobre dado de idade desconhecida não se sustenta.

**O que a publicação NÃO faz — leia isto em voz alta:**

- **não corrige o e-TCM.** A origem continua exatamente como estava;
- **não emite certidão.** Nada desta camada está ligado à certidão hoje;
- **não apaga nada** ao reabrir: a publicação anterior fica registrada com quem
  reverteu, quando e por quê, e o conteúdo fica **suspenso**.

**Erro mais comum.** Achar que publicar corrigiu o cadastro. Não corrigiu. A
correção no e-TCM é feita pela área competente, pelo processo dela. O que a
publicação faz é registrar, com dupla revisão e evidência, qual seria a correção.

**Recuperação.** Publicou e percebeu que estava errado? Reabra com justificativa.
O conteúdo sai de circulação imediatamente e o registro permanece.

**Apoio.** Equipe técnica do MVP e a chefia da CP.

---

# Tutorial 9 — Indicadores e encerramento do dia

**Objetivo.** Ler os indicadores sem tirar conclusão que eles não sustentam.

**Quem faz.** Todos; o supervisor com mais atenção.

**Antes de começar.** Tutorial 8 concluído.

**Passos.**

1. Menu **Indicadores**.
2. Escolha a **Fila**. Se não for **Operação**, um aviso amarelo diz que aqueles
   números medem treinamento, e não trabalho real.
3. Leia a tabela **Situação da fila**. Ela tem quatro colunas, e a terceira é a
   que impede erro de leitura:
   - **Indicador** e o que ele significa;
   - **Valor**;
   - **Sobre** — o **denominador**. O percentual sempre diz sobre o quê;
   - **Percentual**, ou **não calculável** com o motivo.
4. Repare em dois indicadores **separados**:
   - **Divergência entre revisores** — os dois decidiram e não concordaram;
   - **Aguardando orientação da supervisão** — os dois concordaram em pedir
     apoio. **Não é conflito.**
5. Leia **Procedência da fila** no fim: qual foi a última execução do detector,
   qual a cobertura e qual a atualidade da fonte.
6. **Casos por estado** mostra a **espera máxima na fila** — o tempo desde a
   última mudança do caso. Não é tempo de análise: não existe marca separada de
   "comecei a trabalhar neste caso".

**Exercício.** Abra os indicadores da fila de **Operação** e leia o bloco
**Procedência da fila**.

**Resultado esperado.** Todos os percentuais aparecem como **não calculável**,
cada um com o motivo, e o aviso diz: *"A fila está vazia. Isto NÃO significa que
não há problemas na base: significa que nenhum caso foi detectado e colocado
aqui."*

**Erro mais comum.** Ler fila vazia como "está tudo certo". Fila vazia aqui
significa **nada foi procurado**, e não **nada foi encontrado**.

**Encerramento do dia — três perguntas:**

1. deixei algum caso **reservado** sem decidir? (aba **Minha fila**);
2. há caso em **Dúvidas e divergências** esperando a supervisão?;
3. há caso em **Aguardando evidência** cuja evidência já chegou?

**O que esta tela deliberadamente NÃO mostra:** acurácia, produtividade por
pessoa e ganho de qualidade. Não existe amostra que sustente esses números, e
"casos por hora" mede pressa, não qualidade. Um painel com ranking por revisor
faria as duas pessoas decidirem mais rápido — o oposto do que a dupla revisão
existe para conseguir.

**Apoio.** Supervisor da CP.

---

# Tutorial 10 — Supervisor e treinamento inicial

**Objetivo.** Conduzir o treinamento dos dois servidores e saber o que o piloto
ainda **não** cobre.

**Quem faz.** Supervisor da CP, com a equipe técnica.

**Antes de começar.** Os dois servidores provisionados (ver
`RUNBOOK_PROVISIONAMENTO.md`) e os casos sintéticos carregados
(`npm run curadoria:treino`).

**Passos.**

1. **Confirme o provisionamento.** Peça à equipe técnica a tela **Usuários**: os
   dois devem aparecer com projeção **Ativo** e competências
   `revisor_cp, conferente_cp`.
2. **Sessão 1 (1 h).** Tutoriais 1 a 4, cada um no seu computador. Ao fim, os
   dois devem ter decidido ao menos um caso cada.
3. **Sessão 2 (1 h).** Tutorial 5, **cruzado**: cada um confere o caso do outro.
   Provoque uma divergência de propósito — escolham relações diferentes para o
   mesmo caso — e olhem juntos onde ele foi parar.
4. **Sessão 3 (45 min).** Tutoriais 6 e 7. Faça o exercício das duas janelas.
5. **Sessão 4 (45 min).** Tutoriais 8 e 9, com o supervisor conduzindo.
6. **Combinem por escrito**, e registrem no grupo da CP:
   - quem confere o quê (os papéis alternam, e ninguém confere a si mesmo);
   - quando escalar em vez de decidir;
   - com que frequência olhar **Dúvidas e divergências**.

**Exercício.** Os dois servidores completam os tutoriais 1 a 7 na fila de
treinamento, e o supervisor acompanha o indicador **Divergência entre revisores**
subir e descer ao longo da sessão.

**Resultado esperado.** Ao fim, os dois conseguem: entrar com a própria senha,
assumir, decidir, conferir o caso do outro, reconhecer uma divergência e explicar
a diferença entre suspeita, problema confirmado e proposta comprovada.

**Erro mais comum na condução.** Tratar o treinamento como demonstração. As
pessoas precisam **errar** na fila sintética: é para isso que ela existe, e é
onde o erro não custa nada.

## O que o piloto ainda NÃO cobre — diga isto no primeiro dia

| | Estado |
|---|---|
| Casos reais na fila de operação | **não** — o detector ainda não leu a réplica autorizada (depende do DBA e do NTI) |
| Publicação na camada de apoio | **bloqueada** — a atualidade da fonte não foi confirmada com o DBA |
| Correção no e-TCM | **não faz parte** desta ferramenta, em nenhuma hipótese |
| Emissão de certidão | **não** — a curadoria não está ligada à certidão |

**O treinamento é real; os dados não são.** Enquanto a réplica não for liberada,
o piloto é de **treinamento sintético** — e dizer isso ao time no primeiro dia
evita a frustração de procurar casos reais que ainda não existem.

**Apoio.** Equipe técnica do MVP; coordenação da CP para as decisões de política.
