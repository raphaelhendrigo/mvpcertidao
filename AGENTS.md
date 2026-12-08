# Instruções do repositório

- Leia `docs/HANDOFF_AGENTES.md`, `docs/INDICE_DOCUMENTACAO.md` e o plano da frente ativa antes de trabalhar.
- A réplica `etcm` é somente leitura. Use SQL parametrizado e confirme tabelas/colunas no esquema e em `docs/MAPA_TABELAS_RELACIONAMENTOS.md`; lacunas vão para `docs/saneamento/06_pedidos_para_dba.md`.
- Na dúvida, abstenha e encaminhe para revisão humana. O sistema prepara prévias/minutas; nunca emite certidão oficial automaticamente.
- Só altere resultado `EMITIR/NAO_EMITIR/ABSTER` com aprovação expressa registrada no plano da frente. Atualize as versões de regra afetadas.
- CNPJ completo, nomes, razões sociais e outros dados reais ficam somente em `data/` (ignorada pelo git). Logs/relatórios versionados usam CNPJ mascarado/hash e não contêm nomes reais. Testes versionados usam dados sintéticos.
- Não amplie dados expostos por rota pública anônima. Dados detalhados, minutas e histórico exigem autenticação, RBAC e auditoria.
- Textos ao usuário em português, UTF-8 sem BOM e LF. Identificadores e scripts PowerShell em ASCII. Não adicione dependências sem aprovação.
- Homologação somente por `npm run homolog:start` e `npm run homolog:stop`; nunca encerre `node` genericamente. Não execute CLI que escreve no SQLite enquanto o servidor está ativo.
- Antes de cada commit: `npm run check`, `npm run lint:bom` e `npm run lint:ps1`; revise o diff separadamente para segurança/LGPD, consultas/DBA/desempenho e QA/regressão.
- Atualize o plano e faça um commit em português por item concluído, no padrão do repositório e com `Agente: Codex` no corpo. Não faça push. Ao encerrar, atualize os handoffs.
