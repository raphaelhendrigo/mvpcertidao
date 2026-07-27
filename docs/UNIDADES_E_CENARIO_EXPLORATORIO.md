# Unidades de medida e cenário exploratório

> Registro metodológico para o TCC. Nenhum identificador real aparece aqui —
> apenas contagens, unidades e veredictos.
>
> Data: 2026-07-26 · Artefato: inventário restrito V6 (`6554e65`).

## 1. Linha, processo e par: três unidades distintas

O mesmo conjunto de dados admite três contagens legítimas e incompatíveis:

| unidade | o que conta | valor na V6 |
|---|---|---|
| **linha do grão** | um caminho percorrido até o dado | 71.713 processuais · 5.981 candidatas |
| **processo** | `cod_processo` distinto | 56.827 diretos · 5.468 candidatos |
| **par CNPJ–processo** | `(cnpj_normalizado, cod_processo)` distinto | 70.433 diretos · 5.487 candidatos |

As três medem a mesma realidade e nenhuma é redundante:

- **linhas > pares** porque a mesma dupla (CNPJ, processo) é alcançada por
  caminhos diferentes — dois cadastros do mesmo CNPJ, ou papéis distintos no
  mesmo processo;
- **pares > processos** porque um processo com duas partes de CNPJs diferentes
  conta duas vezes por par e uma só por processo.

## 2. Somar unidades diferentes produz um número sem referente

A V5 escreveu no Resumo:

```
56.827 + 5.104
```

Os dois números estavam corretos. 56.827 são **processos distintos**; 5.104 são
**pares (CNPJ, processo) novos**. A soma não tem referente: não existe grandeza
no domínio que valha 61.931.

O erro é insidioso porque **cada parcela sobrevive à revisão isolada**. Só a
declaração da unidade ao lado do valor o torna visível.

### O que a V6 passou a fazer

Cada universo é medido em separado, com unidade e universo declarados na própria
linha do Resumo, e a agregação entre diretos e candidatos é **união dentro de um
mesmo universo** — nunca soma entre universos:

```
processos: 56.827 diretos ∪ 5.026 ausentes do universo direto = 61.853
pares:     70.433 diretos ∪ 5.104 novos                       = 75.537
```

O incremento também é por universo, e os valores **divergem**: 8,84% em
processos, 7,25% em pares. Reportar um só deles como "o incremento" já seria
impreciso. `CONS-18` bloqueia a exportação se alguma dessas identidades falhar.

### A soma que sobreviveu à própria correção

A primeira geração da V6 **ainda continha a soma** — e passou pela auditoria
independente. O Resumo dizia `56827 diretos + 5104 par(es)` e o manifesto trazia
a forma literal `56827 + 5104`. `AUD-36` exigia os dois números adjacentes, e as
palavras no meio bastaram para a regex não casar; o manifesto sequer era lido.

Foi encontrada por leitura humana, depois do veredicto `APROVADO COM ATENCAO`.
Três travas passaram a existir: guarda no próprio exportador (relê o Resumo
gravado e recusa a soma), `AUD-36` tolerando texto entre os operandos e varrendo
também o manifesto, e `AUD-36b` recusando o nome aposentado como campo ativo. As
três ignoram dígitos entre os operandos, para não acusar as igualdades legítimas
*dentro* de um universo que `CONS-18` exige.

Detalhamento em `docs/LICOES_VALIDACAO_INDEPENDENTE.md` §11. A lição: uma
verificação escrita a partir do defeito conhecido mede a distância até aquele
defeito, não até a propriedade que se quer garantir.

## 3. Reconciliação por igualdade, não por desigualdade

`linhas_exportadas <= censo_bruto` é verdadeiro mesmo quando linhas desaparecem
por defeito. Só a igualdade obriga a nomear cada linha ausente:

```
6.030 brutas
  −    0 exclusões documentais
  −    0 exclusões estruturais
  −   49 duplicidades exatas no grão
  = 5.981 linhas exportadas
```

As 49 são colisões reais na chave de oito componentes: o mesmo caminho aparece
duas vezes quando `interessado_processo` tem linhas repetidas para o mesmo papel.
Elas são **contadas**, e não escondidas por um `DISTINCT` no banco. `CONS-15`
bloqueia se a igualdade não fechar; `AUD-37` reconfere lendo o artefato.

## 4. Grupo estruturalmente íntegro ≠ identidade

Os 9 grupos de consolidação da réplica passam em todos os testes estruturais:

| medida | valor |
|---|---|
| grupos sem principal | 0 |
| grupos com múltiplas principais | 0 |
| relações autorreferentes | 0 |
| itens duplicados | 0 |
| substituídas ausentes de `comum.pessoa` | 0 |

E, ainda assim, **nenhum deles pode ser usado como identidade**. Dois fatos, que
só aparecem ao olhar status e tipo:

1. **Todos em `Rascunho`.** O domínio tem cinco status
   (`Rascunho`, `Solicitado`, `Processado_com_sucesso`, `Processado_com_erro`,
   `Lista_de_suspensos`) e nenhum grupo foi sequer solicitado. Rascunho é
   trabalho em andamento, não decisão.
2. **Todos do tipo `Unidade Gestora`.** O domínio tem o tipo `Empresa`, e ele
   está vazio. Unidade gestora agrega cadastros que podem não ser a mesma pessoa
   jurídica: usar esse grupo para inferir identidade empresarial **troca a
   pergunta**.

### A falsa sensação de solidez

Este é o achado metodológico central desta rodada. Um relatório que informasse
apenas "0 anomalias estruturais" transmitiria confiança — e estaria certo no que
mediu e errado no que sugere. Integridade de esquema responde *"a relação está
bem formada?"*; identidade responde *"a relação significa a mesma entidade?"*.

Por isso a V6 separa **confiança estrutural** de **confiança semântica** em toda
coluna e em toda aba. Na réplica atual elas divergem em 100% dos casos:
estrutural ALTA, semântica NÃO AVALIÁVEL. Fundi-las num único "grau de
confiança" produziria exatamente a leitura errada.

A coluna `permite_uso_como_identidade` responde **NÃO** para todos os 9 grupos,
com os impedimentos listados por extenso — e `AUD-40` bloqueia a exportação se
algum grupo sair diferente disso.

## 5. Cenário exploratório ≠ cobertura confirmada

`cobertura_ampliada_experimental` foi renomeado para
`cenario_exploratorio_relacoes_nao_homologadas`.

"Cobertura" tem peso operacional: sugere alcance efetivo da busca, algo que a
certidão pode invocar. O que existe é um **cenário** construído sobre relações
que ninguém homologou. A troca de palavra não é cosmética — é a diferença entre
um número que pode ser citado numa decisão e um que não pode.

| | cobertura direta | cenário exploratório |
|---|---|---|
| origem | FK confirmada | grupo em `Rascunho`, tipo `Unidade Gestora` |
| entra em `quantidade_processos_distintos` | sim | **nunca** |
| sustenta certidão | é a base atual | **não** |
| homologação | não requerida | **pendente** |

## 6. Ausência de impacto sobre os 373 CNPJs sem vínculo

O dado que mais importa para a decisão negocial:

- 373 CNPJs válidos não têm nenhum vínculo processual direto;
- **nenhum deles** ganharia processo pelo cenário exploratório;
- os 9 CNPJs com candidato novo **já têm** vínculo direto.

Ou seja: mesmo que a consolidação fosse homologada amanhã, **nenhum CNPJ passaria
de "sem processo" para "com processo"**. O impacto de 8,84% em processos se
concentra em entidades que já estão cobertas.

Isso reduz a urgência da decisão — e **não** a elimina, porque a réplica não
contém todos os grupos (o caso Dorina já demonstrou isso: seu grupo, em
`Solicitado`, foi criado após o clone).

## 7. Amostra estratificada determinística

Amostra aleatória simples sobre 3.162 CNPJs quase não pegaria os casos raros que
mais importam. Os estratos garantem presença, e os pequenos entram **por censo**:

| estrato | critério |
|---|---|
| CNPJ válido sem processo direto | sorteio (quota 20) |
| CNPJ em múltiplos cadastros | sorteio (quota 15) |
| nome em múltiplos CNPJs | sorteio (quota 10) |
| maior cardinalidade processual | top 10 determinístico |
| processo sem julgamento | sorteio (quota 10) |
| trânsito invertido | **censo** |
| processo anterior ao escopo | **censo** |
| data futura extrema | **censo** |
| grupos de consolidação | **censo** |
| candidatos novos / sobreposições / ambíguas | sorteio |

Determinismo por semente fixa (`20260726`) e PRNG próprio — `Math.random()` não
aceita semente. Sem isso, dois revisores discutindo "o caso 47" olhariam
registros diferentes e o TCC não poderia declarar como a amostra foi obtida.

**Nenhuma decisão de revisor é preenchida.** As colunas de decisão, concordância
e adjudicação saem vazias: preenchê-las simularia a validação humana que a
amostra existe para obter. `AUD-43` bloqueia se alguma vier preenchida.

## 8. Decisões pendentes de homologação

15 questões na aba `Matriz_Homologacao_Negocial`, cada uma com achado técnico,
evidência quantitativa desta execução, três opções com impacto, risco e área
responsável. As colunas de decisão saem vazias por princípio: oferecer opções é
análise técnica; decidir é competência de quem responde institucionalmente.

Temas: efeito do status de consolidação · diferença entre `Unidade Gestora` e
`Empresa` · status habilitante · identidade canônica · atribuição de processos ·
retroatividade · grupo vazio · CNPJs sem processo · cadastros sem CNPJ ·
trânsito invertido · escopo temporal · datas futuras · homologação do join por
protocolo · uso da classificação textual · casos de abstenção obrigatória.

## 9. Achados operacionais desta rodada

**Mojibake confirmado na V5.** O em-dash escrito no código chegou ao XLSX como
`â€"` — UTF-8 relido como Latin-1. A correção não foi consertar a leitura: foi
**não depender de codificação**. Todo texto de artefato passa a ser ASCII, com
conversão explícita e marcador visível para o que não tiver equivalente.
`AUD-45` bloqueia a reincidência.

**Falso positivo de CPF no auditor.** A checagem de LGPD acusou 2.038 ocorrências
na aba de fontes. A investigação mostrou serial de data do Excel lido sem estilos
(`45484.65763059028` — a parte fracionária forma 11 dígitos). Terceira vez que
esse padrão aparece. A correção deixou de ser por lista de nomes e passou a ser
**por tipo**: um CPF nunca é um número fracionário. A isenção por nome resolveria
o caso; a isenção por tipo resolve a classe.

**Escopo declarado desatualizado.** O manifesto ainda listava
`Evidencias_Criticas`, `Fontes_Por_CNPJ`, `Pendencias_Qualidade` e gráficos como
*pendentes* — quatro entregas desta mesma versão. Texto de escopo copiado da
versão anterior é uma forma silenciosa de relatório errado: os números estavam
certos e a descrição do que existe, não.

**ExcelJS não cria gráficos nativos.** Não há API na versão 4.x. A aba
`Graficos_Diagnosticos` entrega barras 2D em ASCII com cor semântica na célula,
mais os dados tabulados prontos para inserir um gráfico nativo em dois cliques.
Declarar a limitação é melhor que simulá-la.
