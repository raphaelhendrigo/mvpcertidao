# Comparação de métodos — protocolo, e por que nada foi instalado ainda

Registrado em **2026-09-17**, ao fim da fatia 6.

## A decisão

**Nenhum framework, modelo ou banco vetorial foi instalado nesta execução.**

Não é omissão: é o que a §5 do prompt determina — *"Implemente o baseline e o
fluxo humano completos primeiro. (…) Não instale todos os frameworks, modelos e
bancos vetoriais apenas porque foram citados."*

Instalar Splink, Jellyfish ou um banco vetorial agora produziria dependências
novas, superfície de ataque nova e nenhuma medição — porque **falta o insumo**.

## O que falta, concretamente

1. **Extração autorizada.** A comparação precisa de um conjunto de pares
   candidatos com rótulo humano. Ele não existe: a amostra de 120 casos em 12
   estratos da V6.1 é descrita no próprio inventário como tendo as **decisões
   humanas pendentes**. Sem rótulo, não há o que medir.
2. **Amostra-ouro decidida.** O sistema agora tem a fila `AMOSTRA_OURO`, a
   revisão às cegas e a segregação de funções — ou seja, tem como **produzir** a
   amostra-ouro. Ela ainda não foi produzida.
3. **Acesso e autorização.** Rodar resolução de entidades sobre dados reais exige
   extração autorizada, e o modo de fonte segue em `demo` por padrão.

## Por que o baseline vem antes, e não é uma formalidade

Sem amostra-ouro, qualquer comparação mede o método contra a **opinião do próprio
robô** — o que confirma o que já se acredita e não descobre nada. Pior: um
resultado assim tende a parecer bom, porque os dois lados compartilham o mesmo
viés.

O baseline auditável já está no repositório e é o que qualquer método terá de
superar:

| Peça | Onde | O que faz |
|---|---|---|
| Normalização de CNPJ | `src/server/domain/cnpj.ts` | preserva zeros, aceita alfanumérico, nunca converte a número |
| Comparação por raiz | `identidadeCanonica.compararPorRaiz` | separa mesmo estabelecimento de matriz/filial |
| Blocking por nome | `curated.indice_blocking_nome` | 1:N — um hash aponta para várias entidades |
| Restrição cannot-link | `curated.restricao_nao_ligar` | o que os revisores afirmaram **não** ser a mesma coisa |
| Regra de fusão | `identidadeCanonica.avaliarFusaoDeCluster` | exige evidência para **todo par** do cluster |

## Protocolo para quando o insumo existir

### Passo 1 — Produzir a amostra-ouro

Usar a fila `AMOSTRA_OURO`, que já aplica revisão independente e cegamento do
primeiro voto. Registrar quando o voto foi revelado.

Tamanho e estratificação devem sair do inventário V6.1 (12 estratos), mas a
amostra antiga **não é amostra-ouro pronta** — as decisões humanas eram pendentes.

### Passo 2 — Definir o que "melhor" significa

A §5 é explícita, e a ordem importa:

1. **menor risco de associação indevida** (fundir empresas distintas);
2. **menor risco de falso negativo** (deixar de encontrar um vínculo);
3. menor esforço humano;
4. custo sustentável;
5. ganho medido em amostra independente.

Acurácia global **não** é o critério: um método que acerta 99% mas erra
justamente nos casos ambíguos é pior do que um que abstém nesses casos.

### Passo 3 — Medir o baseline primeiro

Rodar o baseline contra a amostra-ouro e registrar os números. Sem isso não há
com o que comparar, e qualquer método novo pareceria bom.

### Passo 4 — Comparar um método por vez

Ordem sugerida, do mais barato ao mais caro:

1. **Similaridade textual + blocking** — já parcialmente no projeto. Medir
   quantos pares verdadeiros o blocking **perde**, que é o risco silencioso.
2. **Fellegi–Sunter / Splink** — baseline probabilístico. Avaliar em Python sobre
   extração autorizada. Não pressupor backend SQL Server nativo, e não usar como
   se uma única coluna de nomes bastasse.
3. **Modelo local especializado (Jellyfish)** — só depois, e condicionado a
   licença, memória, hardware e benchmark próprio. Execução local não garante
   conformidade nem qualidade.
4. **LLM para agrupamentos pequenos (LLM-CER)** — testar estabilidade a ordem,
   tamanho e composição dos lotes. Preservar revisão humana e restrições
   negativas.

### Passo 5 — Medir o dano, não só o ganho

Referência: *Automatic Data Repair: Are We Ready to Deploy?*

Medir **antes e depois**, incluindo **registros corretos alterados
indevidamente**. Um método que corrige 100 erros e estraga 10 acertos pode ser
pior do que não fazer nada, dependendo de quais 10.

### Passo 6 — Decidir a adoção

Adotar apenas o método que:

- supere o baseline nos critérios do passo 2, medido na amostra independente;
- passe pelos controles de segurança (nada executa SQL arbitrário na origem,
  nada escreve no e-TCM, nada aprova sem humano);
- tenha custo sustentável para a operação da CP.

**Não adotar nada é um resultado legítimo** deste protocolo.

## Limites que valem para qualquer método

- Anomalia **não** é erro confirmado. Medir falsos alertas e o custo de rotulação.
- Zero-training **não** significa ausência de supervisão.
- Alinhamento de ontologias **não** equivale a deduplicação de empresas.
- Nenhum método imputa identificador, identidade ou vínculo jurídico.
- Nenhum agente autônomo executa SQL na origem.
- A indicação de uso destas técnicas no e-TCM é **adaptação proposta**, não
  resultado demonstrado pelos autores nessa base.

## Onde isto encosta no TCC

O recorte deste trabalho é **qualidade, resolução de entidades, curadoria humana
e segurança de recuperação de vínculos**. Não é previsão de julgamento nem
análise de jurisprudência — os outros temas da turma. A comparação de métodos
serve ao recorte; se ela não produzir benefício medido, esse também é um
resultado publicável, e mais honesto do que adotar um método por ser moderno.
