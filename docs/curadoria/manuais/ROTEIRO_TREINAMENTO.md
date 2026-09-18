# Roteiro de treinamento assistido

Para conduzir a primeira sessão com os dois servidores da Coordenadoria
Processual. Duração estimada: **90 minutos**, incluindo os exercícios.

Todo o treinamento usa **casos sintéticos**: os dados são inventados e ficam numa
fila separada (*Investigação de regra*). Nada do que for decidido aqui alcança
dado real.

---

## Preparação (quem conduz, antes da sessão)

1. Confirmar que o módulo está habilitado nesta instalação.
2. Criar os casos de treinamento:
   ```powershell
   npm run curadoria:treino
   ```
   O script recusa rodar se a instalação estiver lendo a fonte institucional —
   semear dados falsos ao lado de casos reais seria a forma mais rápida de
   alguém decidir sobre uma empresa que não existe.
3. **Provisionar cada servidor pela tela `Usuários`** (perfil `admin`), com os
   perfis `revisor_cp` e `conferente_cp`. Eles alternam os papéis, então os dois
   recebem os dois perfis.

   O passo a passo completo está em `../RUNBOOK_PROVISIONAMENTO.md`, e o
   tutorial correspondente é o **Tutorial 1** de `TUTORIAIS.md`.

   A tela faz as duas coisas de uma vez: o cadastro que permite entrar no sistema
   e a **projeção** que permite assinar uma decisão. A senha inicial é gerada
   pelo servidor, aparece **uma única vez** e o sistema obriga a troca no
   primeiro acesso.

   Sem perfil atribuído, a pessoa entra em **modo de leitura**: vê a fila e não
   consegue assumir nem decidir. A própria tela avisa.

   > **Atualização (18/09/2026).** A limitação registrada aqui antes — "a
   > aplicação não tem tela nem comando para criar usuário, e o cadastro vive em
   > dois bancos sem sincronia" — **deixou de existir**. Ver ADR-022. Se a tela
   > mostrar **pendente de sincronização**, o botão *Reconciliar agora* retoma
   > de onde parou, sem duplicar nada.
   >
   > `npm run curadoria:perfis` continua existindo para diagnóstico e recuperação
   > assistida. Usá-lo rotineiramente para provisionar significa que algo na tela
   > quebrou — e isso é um defeito a reportar, não um procedimento.

4. Na tela **Curadoria**, mudar o seletor **Fila** para
   **"Treinamento e investigação de regra"**. Os casos sintéticos só aparecem
   ali: a fila de **Operação** continua vazia enquanto o detector não roda sobre
   a base institucional. Um aviso permanente no alto da tela lembra, o tempo
   todo, que aquela não é a fila de operação.

5. Ao final da sessão, remover os casos:
   ```powershell
   npm run curadoria:treino -- --limpar
   ```

---

## Módulo 1 — Por que este trabalho existe (15 min)

**Objetivo:** entender o risco que o trabalho reduz.

**Pontos a cobrir:**

- A base histórica tem cadastros sem CNPJ, com grafias diferentes e possíveis
  duplicidades.
- Numa certidão, **um vínculo que não é encontrado equivale a dizer que não
  existe**. É esse o dano.
- O robô aponta; ele não corrige. A decisão é humana e fica registrada com nome,
  data, motivo e evidência.
- O e-TCM **não é alterado**. A correção da origem é outro processo.

**Resultado esperado:** os dois conseguem explicar, com as próprias palavras, por
que uma fusão indevida é mais perigosa do que deixar dois cadastros separados.

---

## Módulo 2 — A tela e o ciclo (15 min)

**Objetivo:** percorrer o caminho completo uma vez.

**Passos (cada servidor no próprio computador):**

1. Abrir *Curadoria* no menu.
2. Ir a *Investigação de regra* e ver os seis casos de treino.
3. Abrir o caso de prioridade mais alta e ler cada seção da tela.
4. Assumir a tarefa. Observar que ele sai de *Casos disponíveis*.
5. **Liberar** a tarefa sem decidir. Observar que ele volta para a fila.

**Resultado esperado:** ambos sabem assumir e liberar, e entendem que a reserva
impede trabalho duplicado.

**Erro comum:** assumir vários casos "para garantir". Cada caso assumido fica
indisponível para o colega.

---

## Módulo 3 — As oito conclusões (20 min)

**Objetivo:** escolher a conclusão certa, inclusive a de abster-se.

**Exercício 3.1 — o caso com evidência**
Caso `MESMO_CNPJ_VARIOS_CADASTROS` de prioridade mais alta.
Peça a conclusão antes de discutir.

> **Resposta comentada:** o mesmo CNPJ completo em dois cadastros, com grafias
> diferentes da razão social e evidência sugerida no processo. Conclusão:
> **A correção sugerida está certa** (ou **Confirmo que há um problema**),
> relação **O mesmo estabelecimento, cadastrado duas vezes**, com a evidência
> registrada. O identificador coincide integralmente — não é homonímia.

**Exercício 3.2 — a abstenção**
Caso `CNPJ_AUSENTE`, que vem **sem evidência disponível**.

> **Resposta comentada:** a resposta certa é **Falta evidência**. O cadastro tem
> processos vinculados, o que torna o caso importante, mas não há nada para
> conferir. Se alguém escolher **Confirmo que há um problema** e tentar preencher
> o CNPJ, o sistema recusa — confirmar uma ausência não autoriza inventar o
> valor. Discuta: por que registrar a abstenção é melhor do que pular o caso?
> Porque a abstenção fica registrada e sinaliza que falta insumo institucional.

**Exercício 3.3 — a armadilha**
Caso marcado como **ARMADILHA DE TREINO** na observação do robô: mesma raiz,
estabelecimentos `0001` e `0002`.

> **Resposta comentada:** a resposta certa é **Estabelecimentos da mesma
> empresa**, e **não** é duplicidade. Matriz e filial são pesquisadas juntas na
> certidão, mas mantêm individualidade. Quem respondeu "mesmo estabelecimento"
> deve refazer — este é o erro que o treinamento existe para prevenir.

**Resultado esperado:** ambos acertam a 3.3 na segunda tentativa e sabem explicar
a diferença entre raiz e estabelecimento.

---

## Módulo 4 — A segunda conferência (20 min)

**Objetivo:** exercitar a segregação de funções.

**Passos:**

1. O servidor A registra a primeira decisão num caso que exige dupla revisão.
2. **A tenta conferir o próprio caso.** O sistema recusa. Discuta por quê.
3. O servidor B assume a segunda conferência e decide **concordando**.
   O caso vai para *Validado*.
4. Repita em outro caso, com B decidindo **diferente** de A.
   O caso vai para *Divergente*.

**Resultado esperado:** ambos entendem que divergir **não é erro de ninguém** —
é o processo funcionando. E que o caso fica pendente até a adjudicação.

**Erro comum:** tentar combinar a resposta antes de registrar. Isso anula o valor
da segunda revisão. Se surgir dúvida genuína, o caminho é **Encaminhar à
supervisão**, não alinhar o voto.

---

## Módulo 5 — O que o sistema recusa, e por quê (15 min)

**Objetivo:** reconhecer as mensagens de recusa sem assustar.

Percorrer, provocando cada situação quando possível:

| Mensagem | O que fazer |
|---|---|
| Você já decidiu neste caso | chamar o colega |
| O caso mudou desde que você abriu | recarregar e decidir de novo |
| Outro usuário assumiu primeiro | escolher outro caso |
| Não foi possível carregar | avisar a equipe técnica — **não** é fila vazia |
| Nenhum caso nesta seção | não há casos mesmo |

**Resultado esperado:** ambos distinguem "não há casos" de "não consegui ver os
casos". É a distinção que evita alguém concluir que o trabalho acabou.

---

## Módulo 6 — Encerramento (5 min)

- Onde ficam os manuais e o guia rápido de uma página.
- Como pedir ajuda e a quem.
- Lembrete: **decidir devagar e registrar bem vale mais do que esvaziar a fila.**

---

## Checklist de domínio

Ao final, cada servidor deve conseguir, sem consultar:

- [ ] assumir e liberar uma tarefa;
- [ ] citar as oito conclusões e quando usar a abstenção;
- [ ] explicar a diferença entre "mesmo estabelecimento" e "estabelecimentos da
      mesma empresa";
- [ ] dizer por que não pode conferir o próprio caso;
- [ ] distinguir "nenhum caso encontrado" de "não foi possível carregar";
- [ ] dizer o que o sistema **não** faz (não escreve no e-TCM, não preenche CNPJ
      ausente, não funde por semelhança de nome).

> Este checklist mede **domínio do fluxo**, não produtividade. As duas coisas são
> separadas de propósito: número de casos por hora não é indicador de qualidade
> de revisão.
