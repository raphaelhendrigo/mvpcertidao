# ESTRATÉGIA DE SANEAMENTO (documento consolidador)

Versão 1.0 · Última revisão: 2026-07-15

> Este documento CONSOLIDA a estratégia; o detalhamento operacional já existe
> em `docs/saneamento/00–13` (não duplicar — atualizar lá e refletir a síntese
> aqui). Plano da camada curada: doc 05 · pedidos ao DBA: docs 06/10 ·
> protocolo de validação de amostra: doc 07 · implantação: doc 08 · riscos
> LGPD: doc 09 · handoff da frente: doc 11 · consolidação de pessoas: docs 12/13.

## 1. Problemas encontrados (medidos — ver DATA_PROFILING.md)

Ausência de CNPJ (86%), fragmentação multi-cadastro (153 CNPJs), PJ-como-PF
(cpf nulo), abreviações de grafia, documentos inválidos (28), réplica
desatualizada p/ consolidação, processos sem julgamento na trilha, datas de
trânsito futuras.

## 2. Priorização

P0: nada que gere falso negativo silencioso (cobertura de busca; trilha de
julgamento). P1: consolidação por CNPJ/nome com revisão humana; enriquecimento
de CNPJ. P2: dicionários homologados; correção física na fonte (fora do MVP,
via dono do dado/NTI).

## 3. Regra de saneamento (princípios)

1. NUNCA substituição silenciosa: preservar original + saneado + regra + versão + timestamp + confiança + origem (implementado nos runs SQLite: `saneamento_*`).
2. Determinístico e reproduzível: mesma entrada + mesma versão de regra ⇒ mesmo resultado; runs identificados por id.
3. Ambiguidade ⇒ revisão manual com motivo codificado e priorizado.
4. Correção humana futura: registrar quem/quando/antes/depois/motivo (estrutura prevista; UI de feedback pendente — doc 11).
5. Rollback lógico: runs são imutáveis; "desfazer" = novo run com regra anterior (versões preservadas).

## 4. Arquitetura (decisão: ADR-001)

SOURCE (réplica read-only) → STAGING (extração parametrizada, keyset/batch,
dry-run por default, `SANEAMENTO_ALLOW_REAL_RUN` para volume) → CLEAN (SQLite
local versionado: entidade canônica por CNPJ-hash, aliases, qualidade,
candidaturas às certidões 1/2, motivos de revisão) → CURATED/APP (visão
canônica servida à certidão sob flag `ENABLE_SANEAMENTO_LAYER`, com fallback à
consulta direta e aviso de proveniência run/versão).

## 5. Dados originais × derivados

Originais NUNCA saem da réplica; derivados carregam `runId`, `ruleVersion`,
`createdAt`, hash/máscara de CNPJ (nunca em claro fora do XLSX restrito
autorizado). Auditoria por regex anti-vazamento em exports e logs (testada).

## 6. Validação

(a) testes automatizados das regras puras (210 no total do projeto);
(b) casos de prova curados; (c) amostra mascarada para validação humana
(protocolo doc 07 — PENDENTE de execução com UTPA); (d) comparação
busca simples × ampliada em caso real (Dorina 36→37, meta atingida).

## 6-A. Validação independente como parte da estratégia (2026-07-26)

O saneamento produz números que sustentam decisão institucional. Isso muda o
padrão de verificação exigido: comparar agregado contra detalhe **dentro do mesmo
pipeline** mede apenas a consistência interna — inclusive a consistência de um
erro. A V3 provou isso na prática (ver `docs/LICOES_VALIDACAO_INDEPENDENTE.md`).

Regime adotado, em três camadas:

1. **Referência externa obrigatória.** Censos `COUNT_BIG` medidos na própria
   execução, por caminho de consulta distinto do que monta as linhas, com
   equações de reconciliação bloqueantes. A ausência do censo reprova.
2. **Verificações de cardinalidade.** Colapso de cardinalidade é a assinatura de
   uma chave destruída — sintoma que nenhuma comparação interna enxerga.
3. **Auditor externo versionado**, proibido de importar o exportador.

Consequência estratégica: nenhum número do saneamento deve ser citado
institucionalmente sem que a execução que o produziu tenha passado pelas três
camadas. E divergência entre exportador e auditor é **pedido de investigação**,
nunca prova de qual lado está certo — na primeira execução do V4, três das quatro
reprovações eram defeitos do próprio auditor.

## 6-B. Resolução de entidades: exibir sem incorporar (2026-07-26)

A frente de saneamento chegou ao ponto em que precisa decidir **o que fazer com
uma identidade declarada mas não homologada**. Detalhamento em
`docs/IDENTIDADE_CADASTRAL_E_CONSOLIDACAO.md`.

Os grupos de consolidação do eTCM são a única declaração institucional de que
cadastros distintos são a mesma entidade. Na réplica há 9 grupos, todos
estruturalmente íntegros — e todos em status `Rascunho`, todos do tipo
`Unidade Gestora` (o tipo `Empresa` existe e está vazio).

**Postura adotada: exibir sem incorporar.**

| opção | risco |
|---|---|
| incorporar candidatos aos totais | *falsa fusão* — junta entidades distintas e produz acusação indevida |
| descartar candidatos | *falsa separação* — deixa de localizar processos existentes: falso negativo |
| **exibir em aba própria, fora dos totais** | nenhum dos dois; transfere a decisão a quem tem competência |

Consequências práticas para a estratégia:

1. **Duas confianças, não uma.** Estrutural ("a relação está bem formada?") e
   semântica ("significa mesma entidade?") são medidas separadamente. Hoje
   divergem, e fundi-las produziria falsa sensação de solidez.
2. **Sobreposição sempre medida.** Dos 5.487 pares candidatos, 383 já estavam no
   bloco direto. Sem esse registro, o impacto sairia inflado em 7,5%.
3. **Impacto quantificado, não estimado.** 5.104 pares novos, concentrados em 9
   de 3.134 CNPJs válidos (0,29%), todos já com vínculo direto — nenhum passaria
   de "sem processo" para "com processo".
4. **A réplica não basta.** O grupo da Dorina, em `Solicitado`, foi criado após o
   clone e não está aqui. Qualquer conclusão sobre cobertura via consolidação
   depende de SLA de replicação.

A contribuição defensável do saneamento aqui não é decidir a identidade — é
**quantificar o que a decisão mudaria** e entregar isso à área responsável.

## 7. Pendências estratégicas

Re-executar runs com regra >= `san-3` (critério temporal novo); resposta do
DBA sobre consolidação oficial (efeito sobre `interessado_processo`);
política institucional para 22.039 sem CNPJ e 153 duplicados (dono do dado —
ver relatório de negócio em `docs/entregas/2026-07-14_dba_e_negocio/`).
