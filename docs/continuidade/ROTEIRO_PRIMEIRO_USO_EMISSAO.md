# Roteiro do primeiro uso real assistido da emissão por CNPJ

Para: Ramon, Marcelo, Raphael e Caio (revisores com perfil `curador_pleno`). Duração prevista: uma manhã, com os quatro conectados ao mesmo tempo e uma chamada aberta.

Tudo o que sair daqui é **minuta**, sem validade de certidão. O objetivo é medir: quantas conferências, quantas recusas e por quê, quanto tempo leva e se a verificação do período descoberto encontra processo.

## 0. Antes de começar (cada um, até 10/10/2026 às 18h)

1. Abra http://127.0.0.1:8099 na estação do piloto (ou o endereço combinado com a infraestrutura).
2. Entre com o seu nome de usuário e a senha provisória recebida.
3. O sistema obriga a trocar a senha: use 12 caracteres ou mais, que não contenham a provisória. Depois da troca, todas as sessões são encerradas; entre de novo com a senha nova.
4. **Prazo:** a senha provisória expira em **10/10/2026 às 18h06**. Depois disso o login é recusado com a mensagem "A senha provisória expirou"; peça ao operador uma nova.

## 1. Os 10 CNPJs

A Coordenadoria Processual escolhe 10 CNPJs e os entrega fora do sistema (não por e-mail aberto). Sugestão de composição, para cobrir os desfechos:

| Quantidade | Perfil | Desfecho esperado |
|---:|---|---|
| 3 | PJ com processo de controle externo conhecido | "Não emitir — consta processo" |
| 3 | PJ sem relação conhecida com o Tribunal, ativa | "Elegível com conferência" ou "Abster — saneamento" |
| 2 | PJ antiga, que pode ter cadastro legado sem CNPJ | "Abster — saneamento" |
| 1 | CNPJ baixado na Receita | "Situação não ativa" |
| 1 | CNPJ com dígito errado (de propósito) | recusado na digitação |

Anote numa planilha **fora do sistema** (pasta restrita): número de 1 a 10, o desfecho que a CP espera e quem consultou. Não anote o CNPJ junto com o resultado em local aberto.

## 2. Quem faz o quê

| Pessoa | Papel nesta rodada |
|---|---|
| Ramon | consulta os CNPJs 1 a 5 |
| Caio | consulta os CNPJs 6 a 10 |
| Marcelo | confere os pedidos de Caio |
| Raphael | confere os pedidos de Ramon e acompanha o tempo |

Quem consulta não confere o próprio pedido (o sistema bloqueia quando há dois ou mais conferentes). Se um caso for para saneamento, quem não consultou decide o caso na tela **Consolidação do robô → Casos originados de pedido de certidão**.

**Atenção para o TCC:** decisões tomadas nessas telas são operacionais. Elas **não** são rótulos da avaliação e não substituem o protocolo de anotação cega ([PROTOCOLO_ANOTACAO_TCC.md](PROTOCOLO_ANOTACAO_TCC.md)). Quem decidir um caso de saneamento deve registrar isso, para que o item seja excluído da amostra de avaliação.

## 3. Consultar

1. Menu **Emitir certidão por CNPJ** → aba **Consultar CNPJ**.
2. Repare na faixa no topo: "Dados do eTCM até 23/06/2026 (N dias)", em vermelho. Ela significa que a base do eTCM está atrasada e que **todo pedido emissível exige a verificação do período posterior no eTCM de produção**.
3. Digite o CNPJ e clique em **Consultar**. Leia a ficha: Receita Federal (fonte, situação, razão social), eTCM (cadastros pela raiz, candidatos por nome, processos) e cobertura.
4. Anote na planilha o desfecho e quanto tempo levou para entender a ficha.

## 4. Conferir (com a verificação do período descoberto)

1. Aba **Pedidos e conferência** → filtro "Aguardando conferência" → **Abrir**.
2. Marque os itens do checklist depois de conferi-los.
3. Abra o **eTCM de produção** em outra janela e pesquise:
   - pela **raiz do CNPJ** (8 primeiros dígitos);
   - pela **razão social** que a Receita mostra;
   - pelo **nome fantasia**, se houver;
   - no período **do dia seguinte à data de corte até hoje**.
4. Preencha o formulário **Verificação do trecho descoberto**:
   - data e hora em que você consultou;
   - os critérios que realmente usou;
   - o período (já vem preenchido);
   - o resultado. Se encontrou processo, informe **só a quantidade**; o número do processo não vai para o sistema.
   - Se quiser, anexe a tela (PDF ou imagem até 5 MB).
5. Escreva a justificativa e escolha:
   - **Conferir e emitir minuta**, se não encontrou processo e tudo confere;
   - **Não emitir: processo na produção**, se encontrou processo;
   - **Recusar**, com o motivo, se algo não confere (dados da Receita, cadastro, cobertura).
6. Com a minuta emitida, baixe o PDF e confira o texto: ele diz até que data a base cobre e quem verificou o período posterior.

## 5. O que anotar quando houver divergência

Para cada caso em que o sistema e a sua leitura discordarem, anote na planilha restrita:

- o número do caso (1 a 10), não o CNPJ;
- em que etapa discordou (Receita, cadastro pela raiz, candidato por nome, processo na produção, texto da minuta);
- o que o sistema mostrou e o que você esperava;
- se a justificativa da recusa explica a diferença;
- tempo gasto.

## 6. Como reportar problema

- Erro na tela: copie o **código de correlação** que aparece na mensagem (ex.: `[a1b2c3…]`) e a hora. Não copie dados da empresa.
- Envie ao Raphael pelo canal combinado: código, hora, tela, o que estava fazendo.
- Senha expirada ou conta bloqueada: peça ao operador; ele redefine pelo procedimento auditado.
- Problema no eTCM de produção (fora do ar, lento): registre no formulário como recusa com motivo "Cobertura insuficiente".

## 7. Ao final

O operador abre a aba **Indicadores** e registra os números da rodada (conferências, recusas por motivo, verificações com processo na produção, tempo até a minuta). Esses números entram na nota para a CP e no TCC como coleta em andamento.
