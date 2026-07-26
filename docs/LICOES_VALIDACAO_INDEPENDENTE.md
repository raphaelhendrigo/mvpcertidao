# Validacao independente: o defeito que passou por doze checagens

> Registro metodologico para o TCC. Nenhum identificador real aparece neste
> documento — apenas contagens, nomes de coluna e tipos.
>
> Data: 2026-07-26 · Artefatos: inventario restrito V3 (`112914b`) e V4 (`f83e26d`).

## 1. O defeito

`etce.interessado_processo.cod_processo` e `etce.processo.cod` sao `varchar(20)`:
identificadores TEXTUAIS no formato `SS/NNNNNN/AAAA` (sigla, numero, ano). O
codigo os declarava `number` e aplicava `Number()`.

`Number("TC/010885/2017")` devolve `NaN`. E `NaN` tem uma propriedade que o torna
especialmente perigoso aqui: `new Set([NaN, NaN]).size === 1`. A igualdade
`NaN === NaN` e falsa, mas `Set` e `Map` usam SameValueZero, que trata `NaN` como
igual a si mesmo.

Consequencia em cadeia:

| medida | valor produzido | valor correto |
|---|---|---|
| processos distintos | 1 | 56.827 |
| linhas descartadas como "duplicadas" | 66.625 | 13 |
| linhas exportadas | 5.101 | 71.713 |

## 2. Por que os testes internos nao detectaram

Esta e a parte que interessa metodologicamente.

Havia **doze checagens cruzadas**, todas aprovadas. Elas comparavam:

- agregado por CNPJ contra recontagem do detalhe;
- soma dos agregados contra o total de linhas;
- ordem dos totais distintos (`processos <= vinculos <= linhas`);
- unicidade da chave do grao.

Todas continuaram verdadeiras depois do defeito, porque **agregado e detalhe
vinham do mesmo pipeline e estavam igualmente errados**. Um sistema que se valida
contra si mesmo confirma a sua propria versao dos fatos, seja ela qual for.

A checagem que teria pego — comparar o lido contra um censo `COUNT_BIG` da
fonte — existia com o identificador `PROC-10`, mas estava marcada `ATENCAO:
censo nao informado nesta execucao`. Ou seja: a unica verificacao com referencia
externa era a unica que nunca rodava.

O defeito foi encontrado por leitura humana do console: `processos_distintos=1`
e implausivel para 5.101 linhas. Nenhum teste automatizado o denunciou.

## 3. O conceito: validacao independente

A correcao nao foi "consertar o `Number()`". Foi remover a possibilidade de o
pipeline ser a referencia de si mesmo:

1. **Censo na propria execucao.** Os `COUNT_BIG` passaram a ser medidos por um
   caminho de consulta diferente do que monta as linhas, em cada exportacao.
   `PROC-10` deixou de ser pendencia tolerada e virou BLOQUEANTE — inclusive
   quando o censo nao e medido, porque a ausencia de referencia externa e, ela
   propria, motivo de reprovacao.

2. **Equacoes de reconciliacao bloqueantes.** Nenhum numero fixado em codigo:

   ```
   censo_bruto = linhas_excluidas (documento invalido) + linhas_elegiveis
   elegiveis   = duplicidades_no_grao                  + linhas_exportadas
   ```

   Na V4: `71.762 = 49 + 71.713` no bloco processual (49 = 36 linhas de cadastros
   com digito verificador invalido + 13 duplicidades exatas) e
   `88.538 = 102 + 88.436` no bloco de julgamentos.

3. **Auditor externo versionado** (`scripts/auditoria/auditar-inventario-v4.ts`).
   Le o XLSX gravado como um arquivo qualquer, escreve as suas PROPRIAS consultas
   de censo e recalcula tudo. Nao importa o exportador, seus agregadores nem seus
   normalizadores de identificador — so a infraestrutura generica de conexao
   somente leitura, que nao conhece regra de negocio.

## 4. Verificacoes de cardinalidade

Checagens novas, desenhadas a partir do defeito e nao a partir do que era facil
verificar:

| id | o que verifica |
|---|---|
| PROC-13 | todo `cod_processo` e identificador textual valido (nem vazio, nem `NaN`) |
| PROC-14 | a cardinalidade nao colapsou (muitas linhas para um unico valor distinto) |
| PROC-15 | o tipo SQL no catalogo e compativel com identificador textual |
| PROC-16/17/18 | as tres equacoes de reconciliacao |
| PROC-19 | nenhuma coluna 100% vazia sem status explicito |
| JULG-02/14 | mesma protecao para item de sessao e registro de julgamento |

`PROC-14` merece nota: colapso de cardinalidade e uma **assinatura** de chave
destruida por conversao de tipo. Nao prova a causa, mas denuncia o sintoma que
nenhuma comparacao interna consegue ver.

## 5. Identificadores opacos

A licao de fundo nao e "cuidado com `Number()`". E que **identificador nao e
quantidade**: nao soma, nao tem ordem aritmetica util e nao pode perder zeros a
esquerda. Tratar identificador como numero e erro de MODELAGEM, e o compilador
pode impedi-lo.

```ts
type OpaqueIdentifier<K extends string> = string & { readonly __brand: K };
type ProcessoId = OpaqueIdentifier<"ProcessoId">;
```

Marcas diferentes nao se misturam. A conversao acontece uma unica vez, na
fronteira com o driver, e a unica direcao permitida e `int -> texto`.

Varias colunas sao `int` no banco (`cod_protocolo`, `cod_sessao_item`,
`Resultado_Sessao_Item_Julgamento.cod`) e ainda assim entram como texto: ser
inteiro no armazenamento nao torna um identificador uma quantidade.

Um **teste arquitetural por AST** (compilador do TypeScript) reprova `Number()`,
`parseInt()`, `parseFloat()` e o operador unario `+` sobre campo identificador,
com allowlist expressa para os campos realmente quantitativos. O teste inclui duas
provas sobre si mesmo — detecta o defeito historico quando reintroduzido e nao
acusa conversao legitima —, porque uma varredura quebrada passaria despercebida
para sempre.

## 6. O auditor independente tambem erra

Na primeira execucao contra o V4, o auditor reprovou quatro checagens. **Tres
eram defeitos dele**:

- montou a chave do grao com `cod_julgamento` em vez de `cod_registro_julgamento`
  — exatamente a armadilha do nome enganoso que o grao do exportador precisou
  evitar (`cod_julgamento` tem 224 valores distintos para 327.095 registros: e
  codigo de dominio, nao identificador);
- comparou registros DISTINTOS com contagem de LINHAS;
- classificou como bloqueio uma medida de qualidade do dado da fonte.

A quarta era defeito real do exportador: nove colunas 100% vazias nas abas de
cadastro.

Isso nao enfraquece o metodo — reforca. Divergencia entre duas implementacoes
independentes e um **pedido de investigacao**, nunca prova de que uma delas esta
certa. Neste caso a investigacao foi uma medicao direta sobre o arquivo, que deu
88.436 chaves para 88.436 linhas e absolveu o exportador.

## 7. Assimetria da distribuicao

Os dados nao sao homogeneos, e isso invalida qualquer raciocinio por media:

- 3.162 CNPJs distintos, dos quais 2.761 tem processo e 2.226 tem julgamento;
- 71.713 linhas processuais concentradas em 2.761 CNPJs;
- 88.436 linhas de julgamento em 2.226 CNPJs;
- 9.572 processos com mais de um item de sessao;
- distribuicao temporal fortemente assimetrica: 1 processo em 1975, 18 em 1985,
  6.824 em 1986.

## 8. A amostra inicial nao era extrapolavel

Uma fase anterior usou os **50 menores `cod_pessoa`** como teste tecnico de
consulta. Esse recorte nao e amostra probabilistica: `cod_pessoa` e sequencial de
cadastro, logo os menores sao os mais antigos, com perfil sistematicamente
diferente do universo.

A medicao censitaria confirmou: a amostra sugeria 580 linhas de consolidacao
quando o universo tem 13 associacoes (pessoa, grupo) expandidas em 585 linhas —
grandezas que nem sequer respondiam a mesma pergunta.

**Nenhum numero deste inventario vem de extrapolacao.** Todos sao censitarios.

## 9. Abstencao diante de cobertura insuficiente

O inventario nunca conclui a partir de ausencia:

| observado | o que NAO se pode afirmar |
|---|---|
| nenhum vinculo localizado | que a entidade nao tem processo |
| nenhum julgamento localizado | que a entidade e regular |
| decisao sem transito mapeado | que a decisao e definitiva |
| texto sem termo reconhecido | que o julgamento foi favoravel |
| documento com DV invalido | qualquer coisa: nao houve consulta |

Cada caso recebe um codigo de ausencia distinto, porque cada um exige acao
diferente do analista. E a coluna `cobertura_*` declara em toda linha ate onde a
busca foi.

A classificacao textual de julgamentos e explicitamente rotulo de TRIAGEM: carrega
regra, versao, evidencia, confianca (BAIXA ou MEDIA, nunca ALTA) e a marca
`PENDENTE DE HOMOLOGACAO INSTITUCIONAL`. Alerta vence favoravel quando os dois
termos coexistem no mesmo texto — na duvida, prevalece o risco.

## 10. Achados de qualidade do dado institucional

Preservados e sinalizados, nunca corrigidos ou descartados por conta propria:

| achado | quantidade | tratamento |
|---|---|---|
| datas de transito invertidas (inicio > fim) | 35 | `DADO CONFLITANTE` nas duas colunas de status |
| processos anteriores a 1986 | 2 no inventario (40 na fonte) | `OUTLIER_TEMPORAL`, valor preservado |
| registros de julgamento sem texto | maioria | `NAO_AVALIAVEL` |
| itens de sessao sem processo | 15 | ficam fora do join, contados no inventario |

Descartar exigiria decidir qual dado esta errado. Nao ha como saber isso a partir
da replica, e a decisao pertence a area responsavel.
