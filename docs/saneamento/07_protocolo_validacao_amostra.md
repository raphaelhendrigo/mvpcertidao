# 07 — Protocolo de validacao por amostra

Objetivo: medir a confiabilidade das classes do saneamento com validacao humana ANTES de qualquer uso operacional, alimentando `saneamento_feedback_validacao` (base do aprendizado local).

## Desenho da amostra

1. Rodar `npm run saneamento:run` (dry-run capado ou real autorizado) e `npm run saneamento:export`.
2. Usar `scripts/saneamento/14_amostra_validacao_sem_dados_sensiveis.sql` OU o export CSV mascarado como fonte da amostra.
3. Estratos minimos (n≈20 por estrato quando existirem):
   - `CANDIDATO_AUTOMACAO_CERTIDAO_1`;
   - `CANDIDATO_AUTOMACAO_CERTIDAO_2`;
   - `IRREGULAR_TRANSITO_8_ANOS`;
   - `REVISAO_MANUAL_OBRIGATORIA` (por motivo mais frequente);
   - `POSSIVEL_PJ_CADASTRADA_COMO_PF`;
   - `CNPJ_VALIDO_DUPLICADO` / `POSSIVEL_DUPLICIDADE_POR_NOME`.
4. O validador (CP/UTPA) recebe: `cnpj_masked`, `nome_preview`, contagens, classes e evidencias mascaradas + codigo de consulta eTCM proprio para conferir na fonte oficial. NUNCA recebe CPF; CNPJ completo apenas dentro do proprio eTCM, fora deste sistema.

## Roteiro por caso (validador)

1. Conferir no eTCM se a entidade consolidada esta correta (aliases pertencem a mesma PJ?).
2. Conferir se a lista de processos bate (especialmente aliases sem CNPJ).
3. Conferir julgamento/transito dos casos de alerta.
4. Registrar veredito: classe validada + falso positivo/negativo + observacao.

## Registro do feedback

Via rota admin (`POST /api/admin/saneamento/run` nao — usar o servico de aprendizado):
- funcao `registrarFeedbackValidacao` (`saneamentoLearningService.ts`), exposta hoje por script/console e pela UI admin em iteracao futura;
- campos: `run_id`, `cnpj_hash`, `classe_sistema`, `classe_validada`, `falso_positivo`, `falso_negativo`, `observacao`, `usuario`.

## Criterios de aceite da fase 2

| Metrica | Meta inicial |
|---|---|
| Falso negativo em `CANDIDATO_AUTOMACAO_CERTIDAO_1` (tinha processo e nao vimos) | 0 tolerancia — qualquer caso reprova a regra e vira ajuste |
| Falso negativo em `CANDIDATO_AUTOMACAO_CERTIDAO_2` | 0 tolerancia |
| Falso positivo (mandou para revisao sem necessidade) | < 30% aceitavel no MVP (custo: trabalho humano, nao risco juridico) |
| Cobertura da consolidacao por nome (aliases achados vs eTCM) | >= 90% dos processos do caso-controle |

Casos-controle ja conhecidos: Fundacao Dorina Nowill (CNPJ da fundação (caso-controle; número na evidência restrita); 6 processos por CNPJ, 37 por nome) e CNPJ CNPJ do caso-controle com processos (número na evidência restrita) (interessado em processos; nao deve ser candidato ao modelo 1).

## Saida da fase

`gerarRelatorioAprendizado` produz o consolidado (FP/FN por classe + sugestoes de termos/regras) em `data/saneamento/reports/`. A decisao de promover regras e humana (CP + autor), com bump de `SANEAMENTO_RULE_VERSION`.
