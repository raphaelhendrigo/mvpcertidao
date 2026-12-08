# Roteiro da sessão de treinamento — dois servidores, duas estações

> **Para quem.** O facilitador que conduz a sessão. Os participantes não
> precisam ler este arquivo: eles usam `manuais/TUTORIAIS.md` e a ajuda da tela.
>
> **Duração.** 90 a 120 minutos, com pausa de 10 minutos por volta do minuto 55.
> Se a sessão atrasar, corte o bloco 7 (falhas controladas) antes de cortar os
> blocos 5 e 6 — são eles que fecham a ressalva P17.
>
> **Pré-requisito absoluto.** `CHECKLIST_PRE_TREINAMENTO.md` concluído, com a
> linha "a sessão está autorizada a começar" marcada **SIM**.

| | |
|---|---|
| Versão | 1.0 |
| Dados | **sintéticos** — seis casos na fila `TREINO` |
| Participantes | dois servidores da CP, contas individuais |
| Facilitador | responsável técnico (não decide, não adjudica) |
| Terceira pessoa (adjudicação) | designada pela CP — **ou** ausente, e então a divergência fica pendente |

---

## Como este roteiro trata o erro

O objetivo **não** é que os participantes acertem. É descobrir onde a interface,
o vocabulário ou a regra levam uma pessoa competente a errar. Um exercício em que
ninguém erra não mede nada.

Por isso: **a resposta esperada não aparece na tela do participante** durante a
execução independente. O facilitador a conhece; o participante não. E o registro
da ficha é **pseudonimizado**, sem ranking nominal.

---

## Bloco 1 — Abertura e limites (10 min)

Diga, nesta ordem, e confirme que foi entendido:

1. **Os dados são sintéticos.** Nenhum caso desta fila veio do e-TCM.
2. **O treinamento não altera o e-TCM.** Nada do que for decidido aqui muda
   qualquer cadastro da instituição.
3. **Nada aqui produz certidão.** A emissão de certidão não está conectada a
   este módulo, e continuará desconectada depois do treinamento.
4. **O que vocês decidirem fica registrado com o nome de vocês.** É assim no
   treinamento porque é assim na operação — a autoria é o ponto.
5. **Errar aqui é o objetivo.** Quem encontrar um lugar onde o sistema confunde
   está entregando o resultado mais valioso da sessão.

Pergunte se alguém tem objeção a ter as próprias ações registradas. Se houver,
resolva antes de começar — não durante.

## Bloco 2 — Familiarização (15 min)

Cada participante, na sua estação:

- entra com a conta individual e **troca a senha** (o sistema obriga);
- abre a fila e localiza o aviso de fila sintética;
- abre a ajuda da tela;
- explica **em voz alta** o que significam `NOVO`, `EM_ANALISE`,
  `AGUARDANDO_CONFERENCIA`, `VALIDADO` e `DIVERGENTE`;
- assume e **libera** um caso, para ver a reserva aparecer e sumir.

> **Ponto de observação.** Anote se a pessoa entendeu que *reservar não é
> decidir*. Confundir os dois é o erro de navegação mais provável.

## Bloco 3 — Execução guiada (20 min)

Tutoriais **1 a 4**, com o facilitador acompanhando e respondendo. Os dois
participantes fazem os mesmos tutoriais, cada um na sua estação.

Registre, por tutorial: concluído sem ajuda / com ajuda / não concluído.

## Bloco 4 — Execução independente (20 min)

**Tarefas diferentes para cada participante.** O facilitador distribui os casos
de modo que ninguém trabalhe no mesmo caso que o outro neste bloco.

Regras deste bloco:
- o facilitador **não** dá a resposta; registra a dúvida e devolve "decida com o
  que está na tela";
- se a pessoa travar por mais de 5 minutos, o facilitador ajuda e a ficha
  registra **"concluída com ajuda"**;
- a resposta esperada não é revelada até o encerramento.

## Bloco 5 — Segunda revisão cruzada (15 min) — **fecha P17**

Cada participante **confere uma decisão do outro**.

O que deve acontecer, e que o facilitador precisa ver na tela:
- quem decidiu **não consegue** assumir a conferência do próprio caso
  (`SEGREGACAO_FUNCOES`);
- a conferência concordante leva o caso a `VALIDADO`;
- a conferência discordante leva a `DIVERGENTE`.

> **Se o bloqueio de autocontrole não aparecer, pare a sessão e registre um
> achado bloqueador.** É a garantia que sustenta a dupla revisão inteira.

## Bloco 6 — Concorrência real (10 min) — **fecha P17**

Os dois participantes, **ao mesmo tempo**, nas duas estações, tentam assumir o
**mesmo** caso. Conte "três, dois, um, agora".

Esperado: **uma** pessoa obtém a reserva; a outra recebe recusa explicando que o
caso já está reservado — não uma tela em branco nem um erro genérico.

Repita uma vez com os papéis trocados. Anote o texto exato que a pessoa que
perdeu a disputa viu, e se ela entendeu o que aconteceu.

## Bloco 7 — Falhas controladas (10 min)

Escolha **uma** destas, conforme o tempo:

- **perda de reserva**: o facilitador (perfil administrativo) libera a reserva de
  um caso enquanto a pessoa o tem aberto; ela tenta decidir e vê a recusa;
- **sessão expirada**: a pessoa troca a própria senha numa aba; a outra sessão é
  encerrada e ela precisa entrar de novo;
- **indisponibilidade prevista**: conforme o procedimento de parada registrado no
  checklist.

> **Não** derrube serviço compartilhado, **não** mate processo de homologação e
> **não** provoque falha destrutiva. O objetivo é que a pessoa reconheça a
> mensagem e saiba o que fazer, não medir a robustez do servidor.

## Bloco 8 — Divergência (10 min)

Crie uma divergência sintética: os dois decidem o mesmo caso com resultados
diferentes.

O que deve acontecer:
- o caso vai para `DIVERGENTE`;
- **nenhum dos dois** consegue adjudicar a própria divergência;
- se não houver terceira pessoa designada, o caso **permanece pendente** — e
  isso é o resultado correto, não uma falha.

Diga essa última frase em voz alta. É a que mais gera desconforto e a que mais
importa.

## Bloco 9 — Indicadores (10 min)

Abra a tela de indicadores com os dois. Verifique se cada um consegue explicar:

- por que um denominador zero aparece como **"não calculável"** e não como 100%;
- por que **divergência e escalonamento são dois números** e não um;
- por que a fila de operação vazia **não** significa que a base está limpa.

## Bloco 10 — Encerramento (10 min)

1. Dúvidas abertas e feedback livre.
2. **Verificação de conceitos** (abaixo) — é a evidência do gate T11.
3. Confirmação, com os participantes olhando a tela, de que **nenhuma fila real
   foi usada**.
4. Limpeza: `npm run curadoria:piloto:limpar -- --confirmar`.
5. Recolhimento das fichas de observação.

### Verificação de conceitos — os seis que precisam ser distinguidos

Peça que cada participante explique **com as próprias palavras**, sem consultar:

| # | Conceito | Distinguido? |
|---|---|---|
| 1 | suspeita levantada pelo robô | |
| 2 | problema confirmado por pessoa | |
| 3 | correção comprovada | |
| 4 | publicação na camada de apoio | |
| 5 | correção efetiva no e-TCM | |
| 6 | prévia × certidão oficial | |

> Os dois que mais se confundem são **4 e 5**. Publicar na camada de apoio **não**
> corrige o e-TCM. Se o participante achar que corrige, isso é um achado de
> treinamento — registre-o, não o corrija de passagem.

---

## Sobre medir satisfação ou usabilidade

Se aplicar alguma escala, identifique-a como **exploratória** na própria folha.

**Duas pessoas não sustentam inferência estatística sobre os usuários do
sistema.** O que uma amostra desse tamanho permite é descrever dificuldades
concretas e melhorar o fluxo — e isso já justifica a sessão. Não converta as
respostas em percentual, não compare participantes e **não** reproduza um
questionário validado (SUS ou outro) sem a fonte conferida e citada.

---

## O que este roteiro proíbe

- usar dado real para tornar o exercício "mais convincente";
- simular participação humana por script e registrar como sessão executada;
- revelar a resposta esperada durante a execução independente;
- publicar ranking nominal de desempenho;
- deixar a divergência resolvida por quem votou, "só para o exercício andar".
