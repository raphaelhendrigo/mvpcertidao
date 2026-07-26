# Identidade cadastral, entidade e consolidação: o que a evidência sustenta

> Registro metodológico para o TCC. Nenhum identificador real aparece neste
> documento — apenas contagens, tipos e nomes de coluna.
>
> Data: 2026-07-26 · Artefato: inventário restrito V5 (`c4f4b76`).

## 1. Identidade cadastral ≠ entidade

`comum.pessoa.cod` identifica um **registro cadastral**, não uma organização.
A mesma organização pode aparecer sob vários `cod_pessoa` — por grafias
divergentes, por migrações sucessivas, por cadastro sem CNPJ. Nada no esquema
prova que dois cadastros são a mesma entidade, e nada prova que são diferentes.

O inventário mede **3.162 CNPJs distintos** sobre **25.542 cadastros**, com
**153 CNPJs presentes em mais de um cadastro** e **24 nomes normalizados
associados a mais de um CNPJ**. Esses números não são conclusões: são a
dimensão do problema de resolução de entidades nesta base.

## 2. Grupos de consolidação como evidência institucional

O eTCM tem um cadastro próprio de consolidação: grupos com uma pessoa
**principal** e N **substituídas**, montados por usuários da casa. É a única
declaração institucional de identidade disponível na réplica.

Estrutura real, conferida no catálogo:

| coluna | tipo | nulo | FK |
|---|---|---|---|
| `tConsolidacaoPessoa.cod` | `int` PK | não | — |
| `tConsolidacaoPessoa.cod_pessoa_principal` | `int` | não | `comum.pessoa.cod` |
| `tConsolidacaoPessoa.cod_status` | `int` | não | `tStatusConsolidacaoPessoa.cod` |
| `tConsolidacaoPessoa.cod_tipo` | `int` | não | `tTipoConsolidacaoPessoa.cod` |
| `tConsolidacaoPessoaItem.cod_ConsolidacaoPessoa` | `int` | não | `tConsolidacaoPessoa.cod` |
| `tConsolidacaoPessoaItem.cod_pessoa_substituido` | `int` | não | **nenhuma** |

A ausência de FK em `cod_pessoa_substituido` importa: nada garante
estruturalmente que o cadastro substituído exista. Por isso `CONS-03` verifica
isso a cada execução em vez de presumir (nesta réplica: 0 ausentes).

### O que a medição mostra

| medida | valor |
|---|---|
| grupos | 9 |
| itens | 580 |
| pessoas principais distintas | 9 |
| pessoas substituídas distintas | 580 |
| grupos sem principal | 0 |
| grupos com múltiplas principais | 0 |
| grupos sem item | 1 |
| pessoas em múltiplos grupos | 0 |
| relações autorreferentes | 0 |
| itens duplicados | 0 |

Estruturalmente íntegros. **E, ainda assim, semanticamente inaplicáveis** — por
dois achados que só aparecem ao olhar status e tipo:

1. **Todos os 9 grupos estão em status `Rascunho`.** O domínio tem cinco valores
   (`Rascunho`, `Solicitado`, `Processado_com_sucesso`, `Processado_com_erro`,
   `Lista_de_suspensos`) e **nenhum** grupo foi sequer solicitado.
2. **Todos os 9 são do tipo `Unidade Gestora`.** O domínio tem o tipo `Empresa`,
   e ele **não tem nenhum grupo**. Usar consolidação de unidade gestora para
   inferir identidade empresarial troca uma pergunta pela outra.

Daí a separação, adotada em toda a aba, entre **confiança estrutural** ("a
relação está bem formada?") e **confiança semântica** ("a relação significa
mesma entidade?"). Hoje elas divergem, e tratá-las como uma só produziria uma
falsa sensação de solidez.

### Vocabulário recusado

A pessoa marcada como principal **não** é chamada de "entidade canônica
oficial". O que a fonte diz é que alguém marcou aquele cadastro como principal
num rascunho. Chamar isso de canônico transformaria intenção de usuário em fato
do domínio — e é assim que um artefato técnico contamina uma decisão jurídica.

## 3. Estrutura em estrela, um salto

A fonte declara arestas **principal ↔ substituída**. Duas substituídas do mesmo
grupo **não têm aresta declarada entre si**: estão ligadas apenas por
transitividade.

O inventário percorre **um salto** e não faz fecho transitivo. Afirmar a ligação
transitiva seria ir além do que a fonte declara — e, num grupo de 580
substituídas, produziria uma explosão combinatória de relações que ninguém
declarou.

## 4. Vínculo direto × processo candidato

| | vínculo direto | processo candidato |
|---|---|---|
| origem | `interessado_processo` do próprio cadastro do CNPJ | processo de um cadastro do mesmo grupo |
| relacionamento | FK confirmada | grupo não homologado |
| entra em `quantidade_processos_distintos` | **sim** | **nunca** |
| sustenta certidão | é a base atual | **não** |
| status | `OK - VINCULO LOCALIZADO` | `PROCESSO CANDIDATO LOCALIZADO VIA CONSOLIDACAO — PENDENTE DE HOMOLOGACAO` |

Medição do impacto potencial:

| medida | valor |
|---|---|
| linhas candidatas exportadas | 5.981 |
| processos candidatos distintos | 5.468 |
| pares (CNPJ, processo) candidatos | 5.487 |
| **candidatos novos** | 5.104 |
| sobreposições com o bloco direto | 383 |
| CNPJs com candidato | 9 |
| CNPJs com candidato novo | 9 |
| CNPJs sem vínculo direto, com candidato | 0 |

A **sobreposição** é registrada de propósito. Sem ela, os 383 pares que já
existem no bloco direto seriam contados como novidade e o impacto sairia
inflado em 7,5%. `CONS-10` e `CONS-11` garantem que as duas categorias sejam
mutuamente exclusivas e exaustivas; `AUD-29` recalcula a classificação a partir
das duas abas do arquivo, de forma independente.

## 5. Risco de falsa fusão

Tratar um grupo não homologado como identidade confirmada juntaria entidades
distintas. Numa certidão, isso produz **acusação indevida**: a entidade A
receberia o histórico processual da entidade B.

O risco é concreto aqui: os grupos existentes são de `Unidade Gestora`, não de
`Empresa`. Uma unidade gestora pode agregar cadastros que **não** são a mesma
pessoa jurídica.

## 6. Risco de falsa separação

O inverso também é erro. Ignorar um grupo legítimo deixa de localizar processos
que existem — **falso negativo**, exatamente o que uma certidão negativa não pode
cometer, e o risco que a regra R-ENL (`D44`) já reconhece.

Por isso os candidatos são **exibidos**, não descartados. A planilha mostra 5.104
pares que a busca direta não alcança, com o caminho completo percorrido, para que
a decisão de homologar ou recusar seja tomada **com evidência**.

Esta é a assimetria que define o desenho: *exibir sem incorporar*. Descartar
esconderia o risco de falsa separação; incorporar criaria o risco de falsa fusão.

## 7. Necessidade de homologação

Nada aqui é decidível tecnicamente. As perguntas pendentes são institucionais:

1. o que significa cada status de consolidação na prática operacional?
2. um grupo em `Rascunho` tem algum valor probatório?
3. grupos de `Unidade Gestora` dizem algo sobre identidade de pessoa jurídica?
4. a réplica contém todos os grupos? (o caso Dorina mostrou que **não**: o grupo
   dela, em `Solicitado`, foi criado após o clone)
5. quem é a autoridade para homologar?

Enquanto não houver resposta, toda linha das duas abas sai marcada
`SEMANTICA_STATUS_PENDENTE_HOMOLOGACAO` e `requer_revisao_manual = SIM`.

## 8. Impacto potencial sobre a cobertura

- **Cobertura direta confirmada**: 56.827 processos distintos. É a única válida.
- **Cobertura ampliada experimental**: 56.827 + 5.104 pares candidatos novos.
- **Alcance**: 9 de 3.134 CNPJs válidos (0,29%).

O impacto é **concentrado**: nove CNPJs, todos já com vínculo direto. Nenhum CNPJ
passaria de "sem processo" para "com processo" — o que reduz o risco imediato,
mas não elimina a questão, porque a réplica não contém todos os grupos.

Apresentar a cobertura ampliada como confirmada seria transformar hipótese em
resultado. O Resumo, o LEIA_ME e o dicionário repetem isso em cada ponto de
leitura, porque um número numa planilha circula sem o seu contexto.

## 9. Impossibilidade de alterar automaticamente a emissão

Nenhum candidato pode alterar a emissão de certidão de forma automática. Três
travas, em camadas independentes:

1. **de dados** — `CONS-12` compara os totais diretos antes e depois da montagem
   do bloco de candidatos e bloqueia a exportação em caso de divergência;
2. **de vocabulário** — onde só há candidato, o status é
   `PROCESSO CANDIDATO LOCALIZADO VIA CONSOLIDACAO — PENDENTE DE HOMOLOGACAO`,
   nunca `PROCESSO LOCALIZADO`; e
   `SEM PROCESSO LOCALIZADO NA FONTE CONSULTADA` não é substituído por candidato;
3. **de processo** — `requer_revisao_manual = SIM` em toda linha, e a decisão
   pertence à Coordenadoria Processual.

Nenhum cadastro foi fundido, alterado ou unificado (`CONS-13`). O inventário não
escreve na base institucional.

## 10. Achado operacional: o limite de 31 caracteres do Excel

O nome pretendido para a segunda aba — `Processos_Via_Consolidacao_Candidatos`,
37 caracteres — excede o limite de 31 do formato. O ExcelJS **truncou em
silêncio** na gravação e só falhou na releitura, com a mensagem enganosa
`Worksheet name already exists`.

Vale como registro do mesmo padrão já visto no defeito de `cod_processo`: uma
biblioteca que "resolve" um problema em silêncio transfere o custo para o momento
mais caro. O nome adotado é `Candidatos_Via_Consolidacao` (27), com o completo
documentado no LEIA_ME, e há agora uma guarda no carregamento do catálogo mais um
teste que impedem a reincidência.
