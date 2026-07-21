# ADR-001 — Arquitetura da base saneada

Status: ACEITA (fase atual) · Data: 2026-07-15 · Revisão prevista: quando o
saneamento sair de "operação assistida" para serviço institucional.

## Problema

Precisamos de liberdade para transformar/consolidar/versionar dados SEM
escrever na réplica institucional (read-only) e com reprodutibilidade
científica, num ambiente com: 1 estação Windows, SQL Server já existente
(somente leitura), volume modesto do recorte PJ (~25k empresas + vínculos),
equipe = 1 autor + agentes.

## Opções consideradas

- **A) Schema/banco separado no próprio SQL Server** — Pró: mesma tecnologia do DBA, joins nativos com a réplica, caminho natural de institucionalização. Contra: EXIGE autorização formal e credencial de escrita que NÃO temos hoje; acopla o experimento à governança institucional cedo demais.
- **B) PostgreSQL local** — Pró: robusto, aberto. Contra: mais um serviço para operar numa estação; sem vantagem clara sobre C no volume atual; menos familiar ao DBA da casa.
- **C) SQLite local (sql.js) — ESCOLHIDA para a fase atual** — Pró: zero infraestrutura, arquivo versionável/copiável (reprodutibilidade), já integrado ao MVP (auditoria/usuários/runs), suficiente para o volume, sem risco à base institucional. Contra: escritor único (servidor × CLI se sobrescrevem — regra operacional: escrever via rotas com o servidor no ar); sem paralelismo; não é o destino institucional.
- **D) DuckDB analítico** — Pró: excelente para profiling colunar. Contra: segunda tecnologia local sem necessidade no volume atual; pode entrar depois SÓ para análises pesadas, sem substituir C.

## Decisão

**C agora, com A como alvo institucional** (já previsto por configuração:
`SANEAMENTO_SQLSERVER_DATABASE/SCHEMA` vazios e inativos até autorização
formal do DBA — pedido documentado nos docs 06/10 de saneamento).

## Justificativa

Menor risco e maior reprodutibilidade por unidade de esforço; nenhuma
dependência de autorização para avançar a pesquisa; migração futura é
mecânica (o modelo canônico já é relacional e versionado).

## Trade-offs aceitos

Performance limitada (aceitável no volume), escritor único (mitigado por
regra operacional), retrabalho de migração futuro (baixo: schemas documentados).

## Riscos

Crescimento de volume além do previsto (gatilho de revisão: profiling
censitário de `etce.*`); corrupção de arquivo local (mitigar: backup de
`data/app.sqlite` — pendência operacional).
