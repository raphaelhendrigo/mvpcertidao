# 06 — Pedidos formais para o DBA

Pedidos objetivos, todos reversiveis e sem impacto na base `etcm` original. Levar junto o doc 10 (checklist de reuniao).

## P1 — Homologacao da trilha de leitura (sem custo)

Confirmar por `VIEW DEFINITION`/documentacao oficial:
- trilha CNPJ -> `comum.pessoa_juridica.cod_pessoa` -> `etce.interessado_processo` -> `etce.processo`;
- julgamento oficial em `etce.Resultado_Sessao_Item_Julgamento` (via `cod_protocolo`);
- transito oficial em `data_fim_transito_julgado`;
- codigos `comum.tipo_classificacao` que representam "contas julgadas irregulares".

## P2 — Login de leitura dedicado para o saneamento

- Login SQL (ou conta AD) com `db_datareader` APENAS em `etcm`;
- `DENY` explicito de escrita/DDL;
- justificativa: separar auditoria do saneamento em lote da consulta interativa do MVP.

## P3 — Banco/schema paralelo (fase 3, condicionado)

- Criar banco `certidoes_saneamento` (ou schema homonimo em banco utilitario) NA REPLICA, jamais em producao;
- login de escrita restrito a esse banco;
- ~alguns GB; tabelas descritas no doc 05;
- indices sugeridos: `(cnpj_hash)`, `(run_id)`, `(classe_certidao_1)`, `(classe_certidao_2)`.

## P4 — Politica de atualizacao da replica

- Qual a periodicidade de restore/refresh de `etcm`?
- O refresh derruba conexoes/objetos? (impacta agendamento dos runs)
- Existe janela recomendada para leitura em lote?

## P5 — Estatisticas para dimensionamento (leitura unica, pode ser rodada pelo proprio DBA)

- `COUNT(*)` de `comum.pessoa`, `comum.pessoa_juridica`, `comum.pessoa_fisica`, `etce.interessado_processo`, `etce.processo`, `etce.Resultado_Sessao_Item_Julgamento`;
- distribuicao de `pessoa.cod_tipo`;
- % de `pessoa_fisica.cpf` nulo (apenas contagem, sem conteudo).

Os SQLs de `scripts/saneamento/` (01-15) sao somente leitura, parametrizados com TOP/agregacao e podem ser auditados linha a linha antes da execucao.
