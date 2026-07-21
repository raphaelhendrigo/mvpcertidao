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

## 7. Pendências estratégicas

Re-executar runs com regra >= `san-3` (critério temporal novo); resposta do
DBA sobre consolidação oficial (efeito sobre `interessado_processo`);
política institucional para 22.039 sem CNPJ e 153 duplicados (dono do dado —
ver relatório de negócio em `docs/entregas/2026-07-14_dba_e_negocio/`).
