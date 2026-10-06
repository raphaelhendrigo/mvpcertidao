# Protocolo de anotação — avaliação humana da consolidação

Versão 1, 06/10/2026. Base: [AVALIACAO_TCC.md](AVALIACAO_TCC.md) e [ADR-024](../adr/ADR-024-revisores-plenos-e-senha-provisoria.md). **Nenhum rótulo foi coletado.** Precisão, recall, F1, taxa de fusão incorreta e fragmentação continuam não avaliados.

## Separação obrigatória

Há dois registros distintos, que nunca se misturam:

| Registro | Onde fica | Para que serve | Pode virar verdade de referência? |
|---|---|---|---|
| **Decisão operacional** (Confirmar, Corrigir, Separar, Rejeitar, Unir, Excluir…) | tela "Consolidação do robô"; `curated.consolidacao_historico` | operar a camada derivada | **Não**, sem passar por este protocolo |
| **Rótulo de avaliação** | formulário cego fora da tela operacional, arquivo restrito em `piloto-real/evidencias` | medir qualidade do robô | Sim, depois da adjudicação |

A tela operacional mostra a decisão do robô e as evidências dele, e isso ancora o julgamento. Por isso o rótulo é coletado **antes** de qualquer contato do anotador com a decisão do robô sobre aquele item.

## Papéis

- **Anotadores independentes:** Ramon, Marcelo e Caio. Dois anotadores por item, sorteados com semente fixa e registrada; um terceiro só entra em caso de empate técnico.
- **Adjudicador:** Raphael, autor do TCC. Ele não anota itens de avaliação e decide só as discordâncias, por escrito, conhecendo os dois rótulos. Isso reduz o viés do autor sobre o resultado.
- Ninguém anota um item sobre o qual já tenha tomado decisão operacional. Se isso acontecer, o item é registrado como contaminado e excluído do denominador.

## Unidades e amostras

1. **Censo dos 17 grupos fundidos** do run `56138442-13d5-408f-b812-0477a3bc91fd`: pergunta "os membros são o mesmo estabelecimento?".
2. **Amostra integral** `amostra-integral-20261006.json` (60 unidades, 6 estratos, semente `TCC-20261006-integral-v1`), com os denominadores registrados no próprio arquivo. Os pares fora do blocking são a única fonte de evidência sobre fragmentação.
3. A amostra antiga de 15 entidades (`amostra-consolidacao-20261006.json`) é preservada e analisada à parte, porque o universo é outro.

## Instrumento por item

`item_tecnico, versao_entidade, unidade, estrato, anotador, instante_inicio, instante_fim, identidade (MESMA | DISTINTA | INSUFICIENTE), atributo_nome (ADEQUADO | SUSPEITO | INSUFICIENTE), justificativa, evidencia_consultada`.

O formulário apresenta só os registros-membro autorizados (CNPJ, razão social, nome registrado), em ordem aleatória, **sem** a regra aplicada, o estado do robô, conflitos ou histórico. A tela operacional não deve ser aberta para esse item antes de o rótulo ser gravado. Os dados integrais ficam em área restrita; o relatório público usa só identificadores técnicos e contagens.

## Concordância e adjudicação

- Por estrato: concordância observada e **kappa de Cohen** entre os dois anotadores, com o número de pares. Com menos de 10 pares no estrato, reportar só a concordância bruta.
- Na discordância, o adjudicador registra `resultado_adjudicado`, `justificativa_adjudicacao` e `instante`. A versão da entidade continua a do momento do rótulo.
- `INSUFICIENTE` é categoria própria: não é contado como acerto nem como erro, e aparece no relatório.

## Métricas permitidas depois dos rótulos

- Precisão das fusões do robô no censo dos 17 grupos (proporção de grupos MESMA após adjudicação), com intervalo de Wilson.
- Por estrato da amostra: proporção de cada rótulo com seu denominador; os estratos não são somados sem ponderação pelo tamanho da população.
- Fragmentação: proporção de pares fora do blocking rotulados MESMA, por estrato. Recall populacional só com ponderação explícita e com as exclusões PJ∩PF declaradas como não cobertas.
- Tempo humano: mediana e intervalo interquartil de `instante_fim - instante_inicio`, por unidade.

Enquanto os rótulos estiverem vazios, o relatório escreve "não avaliado".
