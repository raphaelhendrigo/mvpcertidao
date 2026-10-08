# Nota técnica — Emissão de certidão por CNPJ: decisões pendentes da Coordenadoria Processual

Data: 08/10/2026. Para: Coordenadoria Processual (CP). De: equipe do projeto de certidões (piloto).

## Resumo

O piloto já consulta um CNPJ, confere a empresa na Receita Federal, procura a empresa no eTCM (pelo CNPJ e pelo nome) e prepara uma **minuta** de "Certidão de Não Consta como Interessado em Processo de Controle Externo – Pessoa Jurídica". Nada sai como certidão: toda minuta passa pela conferência de um servidor e depende da assinatura da CP.

Para avançar, o sistema precisa de seis respostas da CP. Esta nota explica cada uma, mostra as opções e recomenda uma delas. No fim há um quadro para preenchimento.

## O que a simulação mostrou

Simulamos 2.000 empresas **ativas**, escolhidas ao acaso na base oficial da Receita (1.000 da capital e 1.000 de outros municípios), e mais 500 empresas **não ativas**. Nada foi gravado: o sistema só fez as consultas e contou os resultados.

| Resultado para as 2.000 empresas ativas | Quantidade | % |
|---|---:|---:|
| Pode emitir minuta, depois da conferência humana | 1.768 | 88,4% |
| Precisa de saneamento antes (o sistema achou cadastro parecido pelo nome) | 231 | 11,6% |
| Não emitir: consta processo | 1 | 0,05% |

- A grande maioria das empresas sorteadas não tem cadastro no eTCM. É o esperado numa amostra de empresas quaisquer; o retrato muda quando quem pede certidão são empresas que já se relacionam com o Tribunal.
- Em cada pedido com cadastros parecidos, o revisor analisa em média 5 nomes; metade dos casos tem só 1. Houve um caso extremo, com 408 nomes, porque a empresa tem nome muito comum.
- Metade das consultas leva menos de 0,1 s; 95% levam até 1,1 s (as mais lentas são as de nomes muito comuns).

Também verificamos o eTCM. A cópia que o sistema lê foi criada em 24/06/2026 e **nunca foi atualizada**: o último processo nela é de 23/06/2026. Por isso, em toda conferência o servidor precisa consultar o eTCM de produção do período de 24/06 até o dia do pedido. O sistema agora obriga essa verificação e registra o que foi pesquisado.

---

## Pendência 13 — Empresa com situação não ativa na Receita

**Situação.** Quando a Receita diz que a empresa está baixada, inapta, suspensa ou nula, o sistema não emite e manda para revisão humana. Se a empresa aparece como interessada em processo, o resultado é "consta processo", qualquer que seja a situação.

**O que vimos.** Das 500 empresas não ativas simuladas, 381 estavam baixadas, 115 inaptas e 4 suspensas. Nenhuma tinha cadastro no eTCM pelo CNPJ; 103 (21%) tinham algum cadastro parecido pelo nome. Na amostra da base da Receita, cerca de 6 em cada 10 estabelecimentos não estão ativos, então o tema vai aparecer com frequência.

| Opção | A favor | Contra |
|---|---|---|
| (a) Nunca emitir para empresa não ativa | simples; evita certidão para empresa extinta | nega documento a quem precisa comprovar a situação de empresa já encerrada (por exemplo, em inventário ou prestação de contas) |
| (b) Emitir com ressalva da situação e da data | atende a quem precisa; a certidão continua verdadeira, porque fala de processos, não da situação da empresa | exige texto novo e conferência atenta |
| (c) Emitir só para baixada, informando a data da baixa; inapta, suspensa e nula não | cobre o caso mais comum (76% da amostra) com risco baixo | inapta e suspensa ficam sem resposta |

**Recomendação técnica:** (c), com a frase "Situação cadastral na Receita Federal: BAIXADA em DD/MM/AAAA", sempre com conferência humana. CNPJ nulo, nunca.

**O que muda no sistema.** (a) nada muda; (b) e (c): novo modelo de texto da minuta com a ressalva, e o desfecho passa a "elegível com conferência" para as situações aceitas.

---

## Pendência 14 — Emitir sem conferência humana

**Situação.** Hoje toda minuta exige que um servidor confira, e o sistema recusa emitir sem isso. Esta trava não deve ser retirada sem medir o trabalho real.

**Critérios objetivos propostos para um dia considerar a emissão sem conferência**, todos ao mesmo tempo:

1. pelo menos **300 conferências reais** registradas no sistema;
2. **taxa de recusa abaixo de 2%** nas últimas 200 conferências, sem nenhuma recusa por "cadastro no eTCM não confere";
3. **cópia do eTCM com atraso de até 1 dia**, de forma estável, por 30 dias seguidos;
4. **nenhum caso de "processo encontrado na produção"** nos últimos 500 pedidos;
5. auditoria por amostragem mensal das minutas emitidas.

| Opção | A favor | Contra |
|---|---|---|
| Manter desligada até cumprir os critérios | segurança; o erro mais grave de uma certidão negativa é dizer "não consta" quando consta | mais trabalho dos servidores |
| Ligar agora para a classe "sem cadastro no eTCM" | menos trabalho | com a cópia do eTCM parada desde junho, não há como garantir o período recente |

**Recomendação técnica:** manter desligada. Os números para decidir aparecem sozinhos na tela "Indicadores da emissão".

**O que muda no sistema.** Ligar exige registro formal do ato (quem autorizou, data) e a cópia do eTCM atualizada; o próprio sistema recusa ligar sem esse registro.

---

## Pendência 15 — Validade oficial e assinatura

**Situação.** O documento sai como "MINUTA — sujeita a conferência e assinatura da Coordenadoria Processual", com numeração própria (MINUTA-AAAA-NNNNNN). A verificação pública responde "minuta, não certidão". Na resposta 1 do questionário, o nome oficial da certidão ficou com "?".

**O que a CP precisa definir:**

1. o **nome oficial** da certidão;
2. a **numeração oficial** (sequência, prefixo, por ano);
3. **quem assina** (cargo) e se a assinatura será eletrônica (qual sistema);
4. o **texto final** do modelo, a partir da minuta atual;
5. o **ato** que autoriza a validade oficial (quem, qual ato, data).

**Recomendação técnica:** manter como minuta até o primeiro uso real assistido terminar e o texto ser aprovado. A assinatura eletrônica pode usar o sistema já adotado pelo Tribunal para outros documentos.

**O que muda no sistema.** Numeração e texto passam a ser os oficiais, e a verificação pública passa a dizer "certidão autêntica". Tudo isso fica atrás de uma chave que exige o registro do ato.

---

## Pendência 17 — Cópia do eTCM desatualizada

**Situação medida em 07/10/2026.** A cópia do eTCM usada pelo sistema foi criada em 24/06/2026, a partir de uma carga pontual, e não recebe dados novos. Até junho, o eTCM registrava de 230 a 650 processos novos por mês; na cópia, julho, agosto, setembro e outubro aparecem com zero.

**Impacto.** Cada conferência exige consultar o eTCM de produção para o período posterior a 23/06/2026 (106 dias em 08/10/2026). Um processo novo só é percebido se o servidor o encontrar.

**O que já foi preparado.** Um pedido ao DBA/NTI, pronto para envio pelo responsável pelo projeto: atualizar a cópia ao menos uma vez por dia e criar uma conta técnica só de leitura (`docs/infra/PEDIDO_ATUALIZACAO_REPLICA_ETCM.md`).

**Recomendação técnica:** que a CP apoie o pedido junto ao NTI. É a medida que mais reduz trabalho e risco.

**O que muda no sistema.** Com a cópia em dia, a faixa vermelha some, a verificação manual do período deixa de ser exigida (tolerância de 1 dia) e o sistema reavalia sozinho os pedidos pendentes.

---

## Pendência 18 — "Consultar Atos/Documentos – Texto no Arquivo"

**Situação.** A pesquisa do sistema cobre o cadastro de interessados do eTCM. Não pesquisa o conteúdo dos documentos ("Texto no Arquivo"), nem o Sistema Visões. Toda minuta declara isso na cobertura.

**O que fica descoberto.** Uma empresa citada apenas no texto de um documento, sem estar cadastrada como interessada, não é encontrada. Pelas respostas 33 a 35, esse caso exige análise humana.

**O que se precisa do Ramon:**

1. dizer se, na rotina atual, a CP consulta o "Texto no Arquivo" para esta certidão, e com que critério;
2. dizer se isso deve continuar manual (o servidor consulta e registra) ou se vale integrar ao sistema;
3. indicar quem no NTI responde pela base do "Texto no Arquivo".

**Recomendação técnica:** enquanto não houver integração, acrescentar ao formulário de conferência um item "consultei o Texto no Arquivo" (sim/não), opcional, para medir quanto ele muda o resultado.

---

## Pendência 19 — Regra para reduzir os cadastros parecidos pelo nome

**Situação.** O sistema procura nomes parecidos de propósito: deixar passar um cadastro antigo, sem CNPJ e com processo, levaria a uma certidão errada. Quanto mais larga a busca, mais trabalho de saneamento.

**O que vimos.** A carga é baixa na maioria dos pedidos (mediana de zero nomes por pedido), mas 11,6% dos pedidos vão para saneamento, com média de 5 nomes cada. Testamos, sem ligar, uma regra que ignora palavras genéricas ("COMÉRCIO", "SERVIÇOS", "BRASIL" e outras):

| Medida | Sem a regra | Com a regra |
|---|---:|---:|
| Nomes por pedido em saneamento (média) | 5,2 | 3,1 |
| Nomes por pedido em saneamento (mediana) | 1 | 1 |
| Pedidos que deixariam de ir a saneamento | — | 54 de 231 (23%) |

Esses 54 pedidos passariam a "elegível com conferência" sem que ninguém olhasse os nomes parecidos. É exatamente o risco que a busca existe para evitar.

| Opção | A favor | Contra |
|---|---|---|
| Manter a regra desligada | nenhum risco novo | mais casos de saneamento |
| Ligar a regra de palavras genéricas | 40% menos nomes para analisar | 23% dos casos deixariam de ser vistos por uma pessoa |
| Regra intermediária: ignorar palavras genéricas só nas coincidências parciais | reduz o ruído sem tirar nomes iguais ou quase iguais | precisa ser medida antes |

**Recomendação técnica:** manter desligada e medir a regra intermediária no primeiro uso real. Nenhuma regra fará um pedido com cadastro parecido virar emissível sem decisão humana.

---

## Quadro de respostas

| # | Pergunta | Resposta da CP | Responsável | Data |
|---|---|---|---|---|
| 13 | Empresa não ativa: (a) nunca, (b) com ressalva, (c) só baixada com data | | | |
| 13 | Se (b) ou (c): texto da ressalva aprovado? | | | |
| 14 | Concorda com os critérios para discutir emissão sem conferência? Alterações? | | | |
| 15 | Nome oficial da certidão | | | |
| 15 | Numeração oficial e quem assina | | | |
| 15 | Assinatura eletrônica: sim/não, qual sistema | | | |
| 15 | Quem autoriza a validade oficial e por qual ato | | | |
| 17 | A CP apoia o pedido ao NTI para atualizar a cópia do eTCM? | | | |
| 18 | O "Texto no Arquivo" é consultado hoje para esta certidão? Com que critério? | | | |
| 18 | Manter manual ou integrar? Contato no NTI | | | |
| 19 | Regra de nomes parecidos: desligada, genéricas ou intermediária (medir) | | | |
