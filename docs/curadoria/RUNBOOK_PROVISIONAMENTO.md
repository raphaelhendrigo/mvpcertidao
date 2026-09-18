# Runbook — provisionar, revogar e reconciliar usuários da curadoria

**Para quem:** administração técnica do MVP.
**Pré-requisito:** perfil `admin` no sistema e o módulo de curadoria habilitado.
**Base:** ADR-022.

---

## 0. O que você precisa saber antes de clicar em qualquer coisa

A autenticação e a curadoria guardam dados em **bancos diferentes**. Criar o
usuário só num deles produz alguém que entra no sistema, abre a fila e **falha no
primeiro clique que grava** — sem explicação útil.

A tela **Usuários** faz as duas coisas de uma vez:

1. cria o cadastro que permite entrar no sistema (fonte de autenticação);
2. cria a **projeção** que permite assinar uma decisão (banco da curadoria).

Se o segundo passo falhar, o pedido fica **pendente de sincronização** e aparece
em destaque no topo da tela. Ele **não** se resolve sozinho, e **não** some.

---

## 1. Provisionar um servidor da CP

1. Entre como administrador e abra **Usuários**.
2. Preencha o **nome de usuário**: minúsculas, dígitos, ponto, hífen e
   sublinhado. Sem espaço.
3. Escolha o **papel no sistema**. Para os servidores da CP: `Analista`.
   > O papel do sistema **não** concede competência de curadoria. Administrador
   > técnico não decide, não confere e não publica.
4. Marque as **competências de curadoria**:
   - os dois servidores da CP recebem **Revisor (CP)** e **Conferente (CP)** — os
     dois, porque eles alternam os papéis caso a caso;
   - quem resolve divergência e publica recebe também **Supervisor (CP)**;
   - quem só acompanha recebe **Auditor**.
5. Clique **Provisionar**.
6. **Anote a senha inicial que aparece na tela.** Ela é exibida **uma única vez**,
   não fica guardada em lugar nenhum e não pode ser consultada depois.
7. Entregue a senha **pessoalmente**. O sistema obriga a troca no primeiro acesso.

### O que pode aparecer, e o que fazer

| Mensagem | O que significa | O que fazer |
|---|---|---|
| `USUARIO_JA_EXISTE` | já existe alguém com esse nome | **Nome igual não prova que é a mesma pessoa.** Se for a mesma, marque a caixa de vínculo explícito. Se não for, escolha outro nome |
| `AUTOCONCESSAO_VEDADA` | você tentou dar competência negocial a si mesmo | peça a outro administrador. Competência de homologação é atribuída por outra pessoa |
| **Pendente de sincronização** | o usuário foi criado; a projeção não | ver §3 |
| `IDEMPOTENCY_KEY_OBRIGATORIA` | a tela não enviou a chave | recarregue a página; se persistir, é defeito |

---

## 2. Primeiro acesso do servidor

1. O servidor entra com o nome e a senha inicial.
2. O sistema **não deixa passar**: abre direto a tela de definir senha. Não é um
   aviso que se possa ignorar.
3. Ele digita a senha atual e escolhe a nova (mínimo 12 caracteres; uma frase de
   quatro ou cinco palavras é melhor que símbolos).
4. Ao concluir, **todas as sessões são encerradas**, inclusive a dele. Ele entra
   de novo com a senha nova.

> Por que assim: se a senha que um terceiro digitou continuasse valendo, a trilha
> diria que foi aquela pessoa quem decidiu.

---

## 3. Provisionamento pendente de sincronização

**O que aconteceu:** o usuário existe e entra no sistema; a projeção no banco da
curadoria não foi criada, quase sempre porque aquele banco não respondeu.

**O que ele consegue fazer:** entrar, ver a fila.
**O que ele não consegue:** assumir caso, decidir, conferir, publicar.

**Como resolver:**

1. Confirme que o banco da curadoria voltou (`npm run curadoria:verificar` deve
   conectar).
2. Na tela **Usuários**, clique **Reconciliar agora**.
3. A tela informa quantos foram concluídos e quantos continuam pendentes.

A reconciliação é **idempotente**: ela pergunta se o principal já existe antes de
criar. Rodar duas vezes não cria duas identidades.

**Se continuar pendente:** o banco ainda não respondeu. A mensagem diz isso. Não
crie o usuário de novo com outro nome — isso sim produziria duas pessoas.

---

## 4. Revogar competência

1. Abra **Usuários** e clique **Revogar competência** na linha da pessoa.
2. Escreva o **motivo** (mínimo 10 caracteres). A trilha precisa dizer por quê,
   não só quando.
3. Decida se também **desabilita o acesso**:
   - **não desabilitar**: a pessoa continua entrando, deixa de decidir;
   - **desabilitar**: a pessoa deixa de entrar e as sessões são encerradas.
4. Confirme.

### O que a revogação NÃO faz

- **Não apaga as decisões.** Elas continuam atribuídas à pessoa, e a trilha é
  permanente. Uma decisão registrada é o fato de que alguém decidiu algo num
  momento; isso não deixa de ser verdade porque a pessoa mudou de função.
- **Não apaga a linha do perfil.** Ela fica marcada como revogada e aparece na
  tela ao lado das vigentes. Esconder o revogado faria a revogação parecer
  apagamento.

### Revogação com a pessoa trabalhando

A sessão aberta **continua aberta**; o que ela perde é a **capacidade**,
verificada no momento da gravação. Na prática:

- a próxima ação que grave é recusada;
- se o acesso foi desabilitado, a sessão cai na requisição seguinte.

Verificado: `npm run curadoria:piloto` cobre este caso explicitamente.

---

## 5. Reabilitar acesso

Botão **Reabilitar acesso** na linha da pessoa.

**Atenção:** reabilitar devolve o acesso, e **não** as competências de curadoria.
Reconceder competência é um ato separado e explícito — passe pela §1 de novo.

---

## 6. Ferramenta de linha de comando (diagnóstico e recuperação)

`npm run curadoria:perfis` continua existindo, roda em modo **migrator** e exige
`--confirmar` para escrever. Use para diagnóstico e recuperação assistida.

**Não é o caminho normal.** Se você estiver usando a linha de comando para
provisionar rotineiramente, alguma coisa na tela está quebrada — e isso é um
defeito a reportar, não um procedimento.

---

## 7. Verificação periódica sugerida

| Quando | Comando | O que esperar |
|---|---|---|
| Depois de qualquer mudança de esquema | `npm run appdb:trajetorias` | 6/6 |
| Semanalmente | `npm run appdb:permissoes` (terminal **não** elevado) | 86/86, "menor privilégio confirmado" |
| Antes de liberar acesso a alguém novo | `npm run curadoria:verificar` | 46/46 |
| Depois de restaurar backup | `npm run curadoria:recuperacao` e reconciliar | ver `RUNBOOK_DETECTOR_E_RECUPERACAO.md` |
