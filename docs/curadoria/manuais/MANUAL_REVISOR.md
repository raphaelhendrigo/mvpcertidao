# Manual do revisor — curadoria do saneamento

Para os servidores da Coordenadoria Processual que revisam os apontamentos do
robô. Não é preciso saber SQL, programação ou estatística para usar o sistema.

> **Sobre as imagens.** Este manual não traz capturas de tela. Elas devem ser
> feitas a partir da versão realmente instalada, com os casos sintéticos de
> treinamento, e inseridas depois. Mostrar uma tela desenhada como se fosse a
> tela existente induziria ao erro.

---

## 1. Para que serve este trabalho

A base histórica do e-TCM tem cadastros sem CNPJ, com grafias diferentes, e
alguns que podem ser a mesma empresa registrada mais de uma vez. Isso importa
porque, na hora de emitir uma certidão, **um vínculo processual que não é
encontrado equivale a dizer que ele não existe**.

O robô lê a base e aponta o que parece errado. Ele não corrige nada. Quem decide
é você, e a decisão fica registrada com seu nome, a data, o motivo e as
evidências que você conferiu.

**O e-TCM não é alterado.** As correções aprovadas alimentam uma camada de apoio
do próprio sistema. Corrigir a origem é um processo à parte, com o DBA e a área
de negócio.

---

## 2. Antes de começar

**Pré-requisitos:**

- Ter um usuário no sistema com perfil de curadoria atribuído pelo administrador.
- Ter feito o roteiro de treinamento com os casos sintéticos.
- Saber consultar o processo no e-TCM para conferir evidências.

**Como saber se você tem acesso:** abra *Curadoria* no menu. Se a tela disser
"Você está em modo de leitura", seu perfil ainda não foi atribuído. Peça ao
administrador — ele precisa fazer isso explicitamente, não acontece sozinho.

Se a tela disser **"Seu usuário ainda não foi cadastrado no banco da
curadoria"**, é outra coisa: seu login existe, mas falta um cadastro técnico sem
o qual nenhuma decisão sua poderia ser gravada com autoria. Também é com a
equipe técnica, e também não acontece sozinho.

**Em qual fila você está.** No alto da tela há um seletor **Fila**:

| Fila | Para que serve |
|---|---|
| **Operação** | o trabalho real. É a fila padrão. |
| **Treinamento e investigação de regra** | casos sintéticos. Nada aqui é uma empresa de verdade. |
| **Amostra-ouro (avaliação)** | avaliação científica, com revisão às cegas. |

Quando a fila escolhida não é a de operação, um aviso permanente fica visível no
alto da tela. Se ele estiver lá, **nada do que você decidir vale como trabalho
real** — e o contrário também: sem o aviso, vale.

---

## 3. Assumir uma tarefa

**Quando usar:** sempre que for trabalhar num caso.

**Passos:**

1. Abra *Curadoria* → *Casos disponíveis*.
2. Veja a lista. Os casos mais importantes aparecem primeiro, e a coluna
   *Prioridade* traz o número; o motivo aparece ao abrir o caso.
3. Clique em **Abrir** no caso escolhido.
4. Clique em **Assumir esta tarefa**.

**Resultado esperado:** o caso passa a aparecer em *Minha fila* e ninguém mais
consegue decidir sobre ele enquanto for seu.

**Erros comuns:**

- *"Outro usuário assumiu este caso primeiro"* — alguém clicou no mesmo instante.
  Escolha outro caso.
- *"O caso está em … e não pode ser assumido agora"* — o caso já avançou. Atualize
  a lista.
- **Assumir e sair sem decidir.** A reserva expira sozinha depois de um tempo e o
  caso volta para a fila, mas outra pessoa fica esperando à toa. Se você não vai
  concluir, volte e libere.

---

## 4. Ler o caso

A tela de análise segue sempre a mesma ordem:

1. **O que precisa ser conferido** — o problema, em uma frase.
2. **Situação, prioridade e origem** — de qual execução do robô o caso veio e
   qual versão da fonte foi usada.
3. **Revisão exigida** — se o caso precisa de duas pessoas.
4. **Afeta a certidão?** — se a decisão pode mudar o resultado de uma pesquisa.
5. **Decisões já registradas** — o que foi decidido antes, por quem e quando.

**Atenção ao campo "Versão da fonte".** Se disser *Não registrada*, o sistema não
sabe de quando são os dados. Isso não impede revisar, mas impede concluir que
algo **não existe**.

---

## 5. Conferir as evidências

**Evidência é o que sustenta a sua decisão.** Semelhança de nome não é evidência.

O que serve:

- o processo no e-TCM, com número e folha;
- documento anexado ao processo;
- consulta na fonte autorizada, identificada.

O que **não** serve sozinho:

- "os nomes são parecidos";
- "o endereço é o mesmo";
- "a raiz do CNPJ é igual";
- "o robô deu 95% de confiança".

No campo **Evidências conferidas**, escreva uma por linha, por exemplo:

```
TC/999123/2099 fls. 12
TC/999456/2099 fls. 3 — contrato social
```

---

## 6. Decidir

**Passos:**

1. Escolha **uma** das oito conclusões.
2. Se a conclusão for sobre a relação entre cadastros, escolha a relação.
3. Preencha as evidências conferidas.
4. Escreva a justificativa quando ela estiver marcada com asterisco.
5. Clique em **Registrar decisão**.
6. Se a decisão afirmar ou negar identidade, o sistema pede uma confirmação e
   mostra o efeito concreto. Leia antes de confirmar.

**Resultado esperado:** uma mensagem dizendo de qual situação para qual o caso
passou. Casos importantes vão para *Aguardando conferência*.

### A distinção que mais causa erro

| Situação | Resposta certa |
|---|---|
| `11.111.111/0001-70` e `11.111.111/0001-70` em dois cadastros | **O mesmo estabelecimento, cadastrado duas vezes** |
| `11.111.111/0001-70` e `11.111.111/0002-51` | **Estabelecimentos da mesma empresa** — não é duplicidade |
| `11.111.111/0001-70` e `99.970.014/0001-03`, nomes parecidos | **São empresas diferentes** ou **Não consegui concluir** |

Matriz e filial são pesquisadas juntas na certidão, mas **não se fundem**. Cada
estabelecimento mantém a própria individualidade.

---

## 7. Erros comuns, e o que fazer

**"Confirmei que falta o CNPJ e quis preencher."**
O sistema recusa, e está certo. Confirmar que um dado está ausente não autoriza
inventar qual é. Se você *sabe* o valor e tem evidência, use **A correção certa
é outra** e registre a evidência.

**"Não tenho como decidir, mas não quero deixar pendente."**
Use **Falta evidência**. O caso fica aguardando evidência, o que é a situação
verdadeira. Escolher qualquer outra coisa para "resolver" cria um registro falso.

**"Já decidi este caso e agora ele pede conferência para mim."**
Não é possível, e o sistema bloqueia. A segunda conferência existe justamente
para trazer outro olhar. Peça ao colega.

**"O sistema disse que o caso mudou desde que abri."**
Alguém decidiu ou alterou o caso enquanto você estava na tela. Recarregue, veja o
que mudou e decida de novo. Sua decisão anterior não foi perdida — ela não chegou
a ser gravada.

**"Cliquei duas vezes em registrar."**
Não duplica. O sistema reconhece o reenvio e devolve o resultado original.

**"A fila está enorme e preciso produzir."**
Fila grande é assunto de planejamento. Nenhuma regra de revisão diminui por causa
de volume, e a qualidade do seu registro é o que dá valor ao trabalho.

---

## 8. Exercício

> **Caso:** dois cadastros, ambos com o CNPJ `33.333.333/0001-12`. No primeiro, a
> razão social é `TRANSPORTES SAO JOAO LTDA`. No segundo,
> `TRANSPORTES S. JOAO LTDA ME`. Há três processos no primeiro e um no segundo.
> Você abriu o processo `TC/999321/2099` e, na folha 8, há contrato social com o
> CNPJ e a razão social `TRANSPORTES SAO JOAO LTDA`.
>
> Qual é a sua decisão?

**Resposta comentada**

Conclusão: **A correção sugerida está certa** (ou **Confirmo que há um
problema**, se o robô não propôs valor).
Relação: **O mesmo estabelecimento, cadastrado duas vezes**.
Evidência: `TC/999321/2099 fls. 8 — contrato social`.

*Por quê:* o CNPJ completo é idêntico nos dois cadastros — mesma raiz **e** mesmo
estabelecimento (`0001`). A diferença está só na grafia da razão social, e há
documento no processo que confirma a denominação. Não é homonímia, porque o
identificador coincide integralmente.

*Onde o erro apareceria:* se o segundo cadastro fosse `33.333.333/0002-01`, a
resposta correta seria **Estabelecimentos da mesma empresa**, e fundir os dois
seria um erro capaz de esconder o processo de um dos estabelecimentos numa
certidão futura.

*Se não houvesse o contrato social:* a resposta seria **Falta evidência**.
Identidade idêntica de CNPJ é forte, mas o sistema exige evidência registrada
para alterar identidade — e o revisor precisa poder apontar onde conferiu.
