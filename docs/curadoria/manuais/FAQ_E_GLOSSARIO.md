# Perguntas frequentes e glossário

---

## Perguntas frequentes

### O que eu decido aqui muda o e-TCM?

**Não.** Nenhum caminho do sistema escreve na base do e-TCM. As decisões
aprovadas alimentam uma camada de apoio do próprio sistema. Corrigir a origem é
um processo separado, conduzido pelo DBA e pela área de negócio.

### Se eu confirmar que falta um CNPJ, o sistema descobre qual é?

Não, e ele recusa se você tentar preencher junto com essa conclusão. Confirmar
que um dado está ausente e saber qual é o valor correto são duas coisas
diferentes. Se você tem o valor **e** a evidência, use **A correção certa é
outra**.

### Posso conferir um caso que eu mesmo decidi?

Não. O sistema bloqueia, e bloqueia já na hora de assumir — para você não ficar
com o caso reservado sem poder concluí-lo. A segunda conferência existe para
trazer outro olhar.

### E se nós dois discordarmos?

O caso fica **Divergente** e aguarda adjudicação por um responsável autorizado,
que não tenha votado. Discordar não é erro de ninguém: é o processo funcionando.

### A fila está enorme. Posso simplificar a revisão?

Não. Nenhuma exigência de revisão diminui por causa de volume — a função que
decide isso nem recebe informação sobre tamanho de fila. Fila grande é assunto de
planejamento e priorização, não motivo para baixar o critério.

### Por que às vezes não vejo a decisão do meu colega?

Nos casos da amostra de qualidade, o primeiro voto fica oculto até você concluir
o seu. É intencional, para reduzir a influência de ver a resposta antes de
pensar. A tela avisa quando está nesse modo.

### O robô disse que tem 95% de certeza. Isso basta?

Não. Um número de confiança do robô não é evidência e não sustenta uma conclusão
jurídica. Evidência é o processo, a folha, o documento.

### A tela diz "nenhum caso encontrado". O trabalho acabou?

Só se a mensagem for exatamente essa. **"Nenhum caso nesta seção"** significa que
a consulta funcionou e o resultado é zero. **"Não foi possível carregar"**
significa que o sistema não respondeu — pode haver casos que você não está vendo.
São situações diferentes de propósito.

### Cliquei duas vezes em "Registrar decisão". Gravou duas?

Não. O sistema reconhece o reenvio e devolve o resultado original.

### Perdi a conexão bem na hora de registrar. E agora?

Recarregue o caso e veja a situação. Se a decisão foi gravada, ela aparece no
histórico. Se não, registre de novo.

### O caso "mudou desde que eu abri". Perdi meu trabalho?

Sua decisão não chegou a ser gravada — por isso a recusa. Recarregue, veja o que
mudou (alguém pode ter decidido ou a origem pode ter sido atualizada) e decida de
novo. A recusa existe para você não decidir sobre uma versão que já não existe.

### Um caso foi validado. A certidão já pode sair?

Não. São três fatos distintos: **saneamento aprovado** na camada de apoio,
**correção aplicada no e-TCM** e **autorização para emitir certidão**. Nenhum
implica o outro.

### Por que o sistema pede justificativa em alguns casos e em outros não?

A exigência é proporcional ao risco. Alterar identidade, contrariar uma evidência,
adjudicar ou reabrir exigem texto. Uma classificação de baixo impacto não exige —
burocracia desnecessária faz as pessoas escreverem qualquer coisa.

---

## Glossário

**Achado** — apontamento do robô. Ainda não é problema confirmado.

**Adjudicação** — decisão final de um responsável autorizado sobre um caso em que
os revisores divergiram.

**Amostra de qualidade (amostra-ouro)** — conjunto de casos separado para medir a
qualidade do processo, com revisão independente e às cegas. Não se mistura com a
fila de operação.

**Caso** — unidade de trabalho da revisão. Um caso tem estado, histórico e
responsável.

**Camada curada (camada de apoio)** — onde ficam as decisões humanas aprovadas.
Não é o e-TCM.

**Conferência (segunda revisão)** — revisão por uma segunda pessoa, obrigatória
nos casos que alteram identidade ou vínculo.

**CNPJ — raiz** — as oito primeiras posições. Identifica a empresa.

**CNPJ — estabelecimento** — as quatro posições seguintes (`0001`, `0002`…).
Identifica a unidade: matriz ou filial.

**Divergente** — situação do caso quando os revisores concluíram coisas
diferentes. Aguarda adjudicação.

**Evidência** — documento, processo ou consulta identificada que sustenta a
decisão. Semelhança de nome não é evidência.

**Fila** — agrupamento de casos. *Operação* é o trabalho cotidiano;
*Investigação de regra* recebe os casos de treinamento e estudo.

**Fonte** — de onde o robô leu os dados. Pode ser demonstração (sintética),
réplica ou, no futuro, produção somente leitura.

**Fonte desatualizada / desconhecida** — situações **diferentes**. "Desatualizada"
é saber que os dados são velhos; "desconhecida" é não saber a idade deles.
Nenhuma das duas sustenta uma conclusão negativa.

**Homonímia** — empresas diferentes com nomes iguais ou parecidos. Comum na base
histórica, e a razão pela qual nome não serve como identidade.

**Prioridade** — número que ordena a fila, calculado a partir de fatores
explicados na tela: se afeta certidão, quantos processos estão em jogo, se há
evidência disponível, há quanto tempo está pendente, e o quanto o robô ficou
incerto.

**Proposta** — valor que se pretende gravar. É separada da decisão: confirmar um
problema não cria proposta.

**Publicação** — aplicar uma decisão validada à camada de apoio. Exige estado
validado, proposta elegível, dupla revisão quando cabível e fonte de idade
conhecida.

**Reserva** — período em que um caso fica atribuído a você. Expira sozinha se
você sair sem concluir.

**Revisão às cegas** — modo em que o voto do primeiro revisor fica oculto até o
segundo concluir.

**Segregação de funções** — regra que impede a mesma pessoa de decidir e de
conferir o mesmo caso.

**Sucessão** — incorporação, cisão ou alteração de razão social. Exige análise
temporal e evidência específica; nunca é inferida automaticamente.

**Superado** — situação de um caso substituído por outra versão. O caso antigo
não é apagado: aponta para o que o substituiu.
