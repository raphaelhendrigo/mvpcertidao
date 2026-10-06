# Estado atual — 6 de outubro de 2026

Nova fatia em andamento: fonte integral encontrada em SQL2022-4/etcm, coleta INTPJ-20261006T175835Z-9652640d; contrato em FONTE_INTEGRAL.md. Dry-run:3.532 lidos,3.317 PJ elegíveis,215 conflitos PJ/PF excluídos,17 grupos propostos/35 membros. Contas ativas comuns leem dados integrais; ensaio de sessão isolada passou. Ainda não houve apply real deste novo recorte nem release nova. Preservar os resultados históricos abaixo. Atualizar este checkpoint após apply/gates.

Branch feat/saneamento-assistido-curadoria, remoto raphaelhendrigo/mvpcertidao. Código publicado e aplicado: a655a1ef552ecf911b4457a7476df790fb3b67c0. Release ativa no piloto 8099: a655a1ef552e; commits posteriores desta rodada são documentação. Conferir HEAD/status antes de continuar.

Run acaff399-2186-4c02-b450-db2e3bfa09db CONCLUIDA, checkpoint 206/206: 452 aliases do último run, 206 elegíveis materializados individualmente e246 possíveis PF excluídas. Zero fusões e revisões humanas; 206 vínculos ativos, 219 eventos técnicos. Relatório completo: [RESULTADOS_20261006.md](RESULTADOS_20261006.md). Matching positivo por identificador individual completo continua pendente; a fonte contém apenas pseudônimos/máscaras/prévias.

migration 0011 já aplicada SOMENTE no banco mvp_certidoes_piloto_real_202609, instância MVPCERTIDOES, após checksums e backup SQL COPY_ONLY/CHECKSUM/VERIFYONLY. Não editar migration aplicada. Backup pareado antigo teve hashes SQL/SQLite e VERIFYONLY conferidos; backup atual pré0011 é SQL-only. Nenhuma restauração/reset.

Fonte mvp_certidoes_snapshot_real_20260923 READ_ONLY, snapshot SNAPREAL-20260923-F4002A2B, corte 2026-07-14T16:20:01.193Z, coleta efetiva 2026-09-23T11:41:02.570Z. Inventário39daa4fa74e3ad21b0c02ccafcacf1cd890fe269f8531d93cabcc0fada617141. Reconciliação final:4.164 linhas/sete tabelas/zero diferenças. Piloto legado:24 casos, 24 propostas, zero decisões/principais/publicações. Idade do corte84dias.

Gates atuais: quatro tsc, 1.438 testes/88 arquivos, lints, build isolado, smoke 14/14 passaram. Treze provas SQL sintéticas com rollback. Primeiro lote real20, retomada 206, reentrada sem duplicação. amostra 15 em dois estratos foraGit com rótulos vazios; precisão/recall/F1 não avaliados. Release com manifesto164 arquivos e SBOM; PID25304 observado8099, PID21180 mantido8081. Não encerrar PIDs históricos.

Não compilar dist no checkout usado por 8081. Não criar humanos fictícios nem integrar resultado pendente à certidão. Própria conta/perfil via fluxo existente de Usuários antes de conferir; navegação autenticada ainda não ensaiada.

Terminal migrador elevado. Jobs usam rebaixado.ps1+piloto_runtime. Conexão rebaixada sysadmin=0/db_owner=0 ainda lê laboratório fora impersonação; contexto efetivo db_owner=0/CONTROL=0 não lêlab. Conta dedicada continua pendente; não esconder residual. Diagnóstico de reconciliação usou migrador somente leitura por necessidade de metadados.

Materialização/implantação desta fatia conservadora concluídas. Próximo: avaliação humana independente e contrato de fonte completa autorizada. Sem declaração de qualidade das fusões, produção ou homologação.
