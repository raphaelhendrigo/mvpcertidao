# Protocolo da amostra-ouro

> **Para quem.** Quem for desenhar e conduzir a avaliação de qualidade do
> saneamento assistido — e quem for revisar esse desenho antes de autorizá-lo.
>
> **Estado.** **Desenho proposto. Nenhuma rotulação foi feita e nenhuma será
> feita antes da autorização da CP** (item D-09 da matriz de decisões) e da
> liberação da réplica.
>
> **Este protocolo é separado do treinamento.** As decisões tomadas pelos
> servidores durante o treinamento sintético **não** compõem amostra-ouro: os
> seis casos de treinamento foram construídos para ensinar, não para medir, e
> quem os resolveu conhecia o objetivo didático.

| | |
|---|---|
| Versão | 1.0 |
| Depende de | D-09 homologada; réplica liberada (R0–R3) |
| Ferramentas instaladas para isto | **nenhuma** — ver seção final |

---

## 1. O que esta amostra mede, e o que não mede

**Mede:** com que qualidade o conjunto *robô + duas pessoas + interface* conclui
sobre relações entre cadastros, num recorte definido.

**Não mede:** qualidade do robô isolado, produtividade individual, nem "quanto o
sistema melhorou a base". Esta última só seria mensurável com uma referência
independente do próprio processo que se quer avaliar.

## 2. Unidade de análise

A unidade precisa ser declarada **antes** de rotular, porque muda toda a
contagem.

| Tarefa | Unidade |
|---|---|
| "estes dois cadastros são a mesma entidade?" | **par** de cadastros |
| "este agrupamento está correto?" | **cluster** |
| "este cadastro tem CNPJ correto?" | **registro** |
| "esta suspeita levantada procede?" | **caso** |

**Escolha para a primeira avaliação:** o **par**, porque é a unidade da decisão
que os revisores efetivamente tomam e a única em que falso *merge* e falso
*split* são contáveis sem ambiguidade.

> Misturar unidades é o erro mais comum e o mais difícil de perceber depois:
> precisão medida em pares e recall medido em clusters não se comparam, e a
> combinação dos dois não significa nada.

## 3. Composição da amostra — o ponto que decide a validade

A amostra **não pode** ser formada apenas por aquilo que o robô sinalizou.

| Estrato | Por que precisa estar |
|---|---|
| **Candidatos sinalizados pelo robô** | permite medir precisão |
| **Pares NÃO sinalizados pelo robô** | **sem eles não existe recall** — só se mede o que o robô já encontrou |
| **Negativos difíceis** (parecidos, mas distintos) | mede falso *merge*, o erro mais caro |
| **Negativos fáceis** | calibra a linha de base |

> **Esta é a diferença entre avaliar e se auto-elogiar.** Uma amostra composta só
> de candidatos do robô produz um número alto e sem significado: ela não pode,
> por construção, revelar o que o robô deixou passar.

### 3.1 Estratificação

Estratificar por, no mínimo:

- CNPJ **válido**, **ausente** e **inválido**;
- presença de **homonímia**;
- **mesma raiz** × **estabelecimentos distintos**;
- **período** do cadastro;
- **tipo de vínculo** com processo;
- **origem** do registro;
- **dificuldade** estimada.

Registrar o tamanho de cada estrato **antes** de rotular, e não redistribuir
depois para "equilibrar" — redistribuir depois de ver o resultado é como escolher
a hipótese depois do experimento.

## 4. Procedimento de rotulação

1. **Dois revisores independentes**, sem ver a decisão um do outro.
2. **Ocultar, na primeira passagem:** *score* do robô, sugestão automática e voto
   anterior. O objetivo é reduzir viés de automação — a tendência de concordar
   com o que a máquina já sugeriu.
3. **Preservar `INCONCLUSIVO`.** Não force conclusão. Abstenção é resultado, e a
   taxa de abstenção é uma das medidas mais informativas.
4. **Adjudicação por terceira pessoa**, conforme a decisão D-05 da CP. Enquanto
   ela não for homologada, vale a regra conservadora: quem votou não adjudica.
5. **Registrar esforço** (tempo por unidade), porque um ganho de qualidade que
   custa cinco vezes mais tempo não é o mesmo resultado.

## 5. Divisão em treino, desenvolvimento e teste

| Partição | Uso |
|---|---|
| **Treino dos servidores** | exercício e calibração humana |
| **Desenvolvimento** | ajustar regras e limiares |
| **Teste** | medir **uma vez**, ao final |

### 5.1 A regra que não pode ser violada

**Aliases e entidades relacionadas não podem cair em lados diferentes do
*split*.**

Se dois cadastros da mesma entidade ficarem um em desenvolvimento e outro em
teste, o ajuste feito no primeiro vaza para o segundo, e a medição de teste fica
otimista sem que nada indique o problema.

**Como garantir:** particionar por **componente conexo** — agrupar antes todos os
cadastros ligados por qualquer relação conhecida (mesmo CNPJ, mesma raiz, alias
declarado, decisão anterior) e alocar o **grupo inteiro** a uma única partição.
Nunca particionar par a par.

## 6. Congelamento e versionamento

Antes de qualquer medição, registrar e **congelar**:

| Item | Por quê |
|---|---|
| Versão da fonte (snapshot, data, mecanismo de atualização) | a base muda; a medição precisa saber sobre qual estado foi feita |
| Versão das regras de detecção | mudou a regra, mudou o que se está medindo |
| Versão da interface | a tela faz parte do que está sendo avaliado |
| Evidências apresentadas ao revisor | a mesma decisão com evidência diferente não é a mesma decisão |
| Data e responsáveis | |

Amostra congelada **não é alterada** depois. Se for preciso corrigir um rótulo
errado, a correção é registrada como versão nova, com justificativa, e a medição
anterior permanece publicada.

## 7. Métricas

| Métrica | O que responde |
|---|---|
| **Precisão de pares** | dos pares afirmados como mesma entidade, quantos estavam certos |
| **Recall de pares** | dos pares que eram mesma entidade, quantos foram encontrados |
| **Falsos *merges*** | entidades distintas unidas indevidamente — **o erro mais caro** |
| **Falsos *splits*** | mesma entidade mantida separada |
| **Danos introduzidos** | casos que estavam corretos e pioraram após o processo |
| **Taxa de abstenção** | quanto permaneceu inconclusivo |
| **Concordância entre revisores** | quanto os dois convergem antes da adjudicação |
| **Esforço** | tempo por unidade |

> **"Danos introduzidos" é a métrica que não pode faltar.** Um processo pode
> melhorar a média e ainda assim piorar casos que estavam corretos. Sem essa
> medida, o prejuízo fica invisível atrás do ganho agregado.
>
> **Falso *merge* e falso *split* não têm o mesmo custo.** Unir indevidamente duas
> entidades pode fazer um vínculo processual aparecer onde não deveria — ou
> desaparecer. Relate os dois separadamente, nunca só a média.

## 8. Limitações que precisam constar de qualquer relatório

1. **Dois revisores.** A concordância medida é entre **duas pessoas específicas**,
   não entre "revisores do TCM-SP". Não generalize.
2. **Um recorte.** A avaliação cobre o padrão detectado, não a base inteira.
3. **A referência é humana.** A amostra-ouro é o que dois servidores e um
   adjudicador concluíram — não uma verdade externa. Onde a evidência disponível
   não permite concluir, a "verdade" continua desconhecida.
4. **Sem grupo de controle.** Não há comparação com um processo alternativo
   conduzido em paralelo.

## 9. Ferramentas: nada foi instalado, e isso é deliberado

**Não foram instalados** — e não devem ser, nesta fase — Splink, LLM, modelo
local, banco vetorial ou framework de agentes.

**Por quê:** sem amostra rotulada e congelada, não há como saber se um método é
melhor que o atual. Instalar a ferramenta antes de ter a medida produz uma
demonstração, não um resultado. A sequência correta é: autorizar → rotular →
congelar → **então** comparar métodos.

> **Não adotar método novo continua sendo resultado válido.** Se a comparação
> mostrar que o processo atual, com duas pessoas e regras explícitas, entrega
> qualidade suficiente, a conclusão é registrar isso — não procurar um método que
> justifique a ferramenta.

## 10. Sequência de execução

| Passo | Depende de | Estado |
|---|---|---|
| 1. Homologar D-09 | CP | **pendente** |
| 2. Liberar réplica (R0–R3) | DBA, NTI | **bloqueado externo** |
| 3. Definir unidade e estratos | CP + equipe técnica | pronto neste documento, aguardando aprovação |
| 4. Sortear e congelar a amostra | passos 1–3 | não iniciado |
| 5. Rotular com dois revisores | passo 4 | não iniciado |
| 6. Adjudicar | D-05 homologada | não iniciado |
| 7. Medir uma vez, na partição de teste | passos 5–6 | não iniciado |
| 8. Comparar métodos | passo 7 | não iniciado |
