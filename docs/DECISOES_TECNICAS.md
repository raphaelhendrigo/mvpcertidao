# DECISÕES TÉCNICAS (registro consolidado)

Versão 1.0 · 2026-07-15 · ADRs formais em `docs/adr/`. Formato: problema →
decisão → justificativa → trade-off/risco.

| # | Decisão | Justificativa | Trade-off / risco |
|---|---|---|---|
| D1 | Arquitetura da base saneada: SQLite local agora, SQL Server institucional depois | **ADR-001** | Escritor único; migração futura |
| D2 | Raiz da busca em `comum.pessoa` com LEFT JOIN nas extensões | 86% das PJs sem CNPJ; PJ-como-PF com cpf nulo | Custo de LIKE não-sargable (conversa com DBA) |
| D3 | Resolução de cod_pessoa 1x + `VALUES` parametrizado nas demais queries | CTE repetido estourava timeout 30s na base real | Duas idas ao banco em vez de uma |
| D4 | TOP N+1 como detector de truncamento que BLOQUEIA prévia | Nunca decidir com dado truncado (anti-falso-negativo) | Casos grandes sempre vão a humano |
| D5 | Critério temporal aplicado NA APLICAÇÃO, não no WHERE | Fora do período deve permanecer rastreável (fora ≠ inexistente) | Mais linhas trafegadas (limitadas por TOP) |
| D6 | Dicionários (julgamento/abreviação) versionados em código com whitelist anti-injeção | Determinismo + auditoria; termos são proxy pendente de homologação | Recall limitado ao dicionário |
| D7 | Match por nome/abreviação/consolidação NUNCA decide sozinho | Risco de homônimo/falso positivo | Mais revisão manual |
| D8 | Fuzzy matching NÃO implementado | Sem homologação, fuzzy decide errado silenciosamente | Perde variações fora do dicionário |
| D9 | Modelo do texto da certidão segue a OCORRÊNCIA | Espelha os expedientes reais 006797/006520 | Depende da cobertura da busca |
| D10 | Validação RFB informativa (nunca bloqueia sozinha; não-ativa/não-encontrado ⇒ revisão) | Fonte externa não homologada; LGPD: envia só o CNPJ | Dependência de provedor (cache 12h; flag off) |
| D11 | Razão social da RFB impressa na certidão (digitada = fallback) | Fonte oficial do cadastro CNPJ | Se RFB indisponível, sai a digitada |
| D12 | Emissão de PDF forçada apenas como MODO TESTE marcado, com disclaimer | Necessidade de testes end-to-end do documento | Nunca apresentar como produção |
| D13 | Regra temporal: conflito NÃO alterado silenciosamente; RESOLVIDO por decisão do autor em 2026-07-15 (janela móvel + migração 2018-08-19) | Regra de ouro do projeto; histórico preservado em `REGRAS_NEGOCIO.md` §2 | — |
| D14 | Documentação canônica nova (HANDOFF_AGENTES etc.) SEM apagar docs históricos | Continuidade entre agentes + preservação de contexto | Dois níveis de docs (índice resolve) |
| D15 | TRECHO DESCOBERTO (janela precede o corte até 19/08/2026): evidência positiva CONTA (janela avaliada antes do corte); negativa sai como prévia com revisão manual OBRIGATÓRIA, em vez de bloqueio total | Bloqueio total tornaria a modalidade 2 inoperante por ~35 dias; ignorar o trecho criaria falso negativo; a prévia flagada mantém o humano no circuito | Fila de revisão maior até 19/08/2026 |
| D16 | CNPJ alfanumérico: validação aceita numérico E alfanumérico (DV pelo valor RFB `ASCII−48`), sem alterar identificadores históricos; `cnpjFormato()` classifica | Fundamentação Teórica §2.5: "regras exclusivamente numéricas se tornarão insuficientes"; cronograma RFB 27–31/07/2026; numéricos preservados exatamente | Base histórica não tem alfanuméricos ⇒ busca por CNPJ nesse formato é parcial (aviso) |
| D17 | Tríade decisória explícita `decisaoAutomatica` (EMITIR/NAO_EMITIR/ABSTER) derivada das flags existentes | Fundamentação Teórica §2.3/§2.8: automação confiável emite, nega ou se abstém conforme a evidência | Campo derivado (não muda classificação); mais um contrato a manter |
| D18 | Escopo declarado `escopoPesquisa` na resposta e no PDF (finalidade, identificador, universo, referência temporal, fontes NÃO cobertas, autenticação) | Fundamentação Teórica §2.8/§2.9: "nada consta" ≠ inexistência absoluta; escopo no próprio documento | PDF/tela mais densos; textos a revisar com a UTPA |
| D19 | Guarda de startup (falha segura): produção RECUSA iniciar com segredos placeholder; `trustProxy` configurável por `SECURITY_TRUST_PROXY` (era `true` fixo) | Fundamentação Teórica §2.12 (guardrails; falha segura; proxy confiável configurável); evita cookie/hash assináveis por segredo conhecido e spoof de X-Forwarded-For que contorna rate limit | Aditivo/reversível; produção precisa definir segredos reais e fixar hops/IPs do proxy |
| D20 | Modelo formal de métrica de qualidade (`dataQualityModel.ts`): Qr=nc/na com 4 categorias (conforme/não conforme/não aplicável/não avaliável), cobertura e IC de Wilson, separado das "contagens soltas" de `SaneamentoMetrica` | Fundamentação Teórica §2.3: dimensão≠regra≠métrica≠indicador≠limiar; denominador substantivo; IC quando cabível | Módulo de domínio puro ainda não persistido nem ligado ao pipeline (AF-04); coexiste com `saneamento_metrics` até a migração |
| D21 | AF-13: banco gravável próprio será **SQL Server 2022 Developer** (instância `MVPCERTIDOES`/`mvp_certidoes_lab`) em **host não produtivo confirmado** — `etcm` segue remota e SOMENTE LEITURA. **Instalação NÃO realizada** (host inspecionado `WKS-RAMON` é estação de domínio sem admin; classe não confirmada). Entregue: abstração de provider (`APP_PERSISTENCE_PROVIDER`, default `sqljs`), guardas anti-`etcm` (`etcmGuard.ts`) e ADR-020 | Decisão do autor (banco local paralelo); regra de licenciamento (Developer só não-produtivo); FT §2.6/§2.9 (temporal tables, auditoria) | Corte para SQL Server exige refatorar consumidores para **assíncrono** (sql.js é síncrono); mitigação interina do sql.js (lock) planejada (AF-13b) |
