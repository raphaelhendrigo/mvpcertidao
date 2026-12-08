# Capturas de tela — como foram feitas, e o que elas provam

| | |
|---|---|
| Geradas em | 2026-09-18 |
| Instância | `localhost:8099`, **isolada**, com SQLite próprio em diretório temporário |
| Identidade do runtime | token restrito (`runas /trustlevel:0x20000`), **não** privilegiada |
| Dados | **sintéticos**: os seis casos `TREINO-*` da fila `INVESTIGACAO_REGRA` |
| Homologação (8081) | **não tocada** |
| Base institucional `etcm` | **não tocada** |
| Comando | `npm run curadoria:capturas` |

## O que foi verificado antes de publicar cada imagem

- **Nenhuma credencial aparece.** O roteiro de captura não digita senha em tela:
  ele faz login pela API e injeta o cookie no contexto do navegador. A senha
  inicial gerada pelo servidor não aparece em nenhuma imagem.
- **Nenhuma topologia aparece.** Host, instância, nome de banco e caminho de
  arquivo não são exibidos pela aplicação (a política de erros já proíbe
  topologia na resposta HTTP), e nada disso está nas capturas.
- **Nenhum dado institucional aparece.** Todos os casos visíveis têm o prefixo
  `TREINO-` e o aviso permanente de fila sintética.
- **Cada arquivo corresponde ao passo que o nome diz.** Duas correções foram
  feitas por causa disto: a captura de indicadores estava nomeada como
  "treinamento" e mostrava a fila de operação, e a captura do formulário era
  byte a byte idêntica à da tela inteira. As duas foram refeitas.

## As imagens

| Arquivo | Tela | O que ela mostra |
|---|---|---|
| `01-fila-treinamento.png` | Curadoria → Minha fila | Seletor de fila e o **aviso permanente** de que os casos são sintéticos |
| `02-casos-disponiveis.png` | Curadoria → Casos disponíveis | Quatro casos `TREINO-*`, com assunto, prioridade e a marca "afeta certidão" |
| `03-detalhe-do-caso.png` | Curadoria → detalhe | Procedência (origem, versão da fonte), prioridade **explicada** e o botão de assumir |
| `04-ajuda-na-tela.png` | Curadoria → Ajuda | A ajuda embutida, sem sair da tela de trabalho |
| `05-indicadores-operacao-vazia.png` | Indicadores → Operação | Fila vazia com **"não calculável"** em todo percentual, e o aviso de que nada foi *procurado* |
| `06-indicadores-treinamento.png` | Indicadores → Treinamento | Números reais da fila de treino; divergência e escalonamento **separados** |
| `07-provisionamento.png` | Usuários | Estado da projeção por usuário, competências vigentes **e revogadas** |
| `08-cadastro-de-servidor.png` | Usuários → formulário | Cadastro **sem campo de senha**, com a explicação de cada competência |

## Limite honesto destas imagens

Elas provam que a interface existe, funciona e diz o que deve dizer. **Não**
provam nada sobre dados reais: a fila de operação está vazia porque o detector
ainda não leu a réplica autorizada, e é exatamente isso que a captura `05`
mostra.
