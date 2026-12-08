# Dicionário de regras — snapshot parcial

Evolução integral: [FONTE_INTEGRAL.md](FONTE_INTEGRAL.md). A política abaixo permanece como histórico do primeiro recorte; a nova política une CNPJs completos válidos com nomes globalmente compatíveis, preserva alternativas e abstém em conflitos. Suas provas estão em `integral.test.ts` e no ensaio SQL atualizado.

Versão `2026.10.06-pj-snapshot-conservador-1`; implementação `src/server/domain/consolidacao/motor.ts`. Estas regras tratam uma fonte parcial. Não implementam reconhecimento positivo por CNPJ completo, matching aproximado ou sobrevivência multirregistro automática.

| Evidência | Ação / limite | Verificação |
|---|---|---|
| Unicode, espaços, caixa, placeholder em prévia | NFC, caixa pt-BR, espaços uniformes; ausências não concordam; preserve original e qualificadores | `motor.test.ts`: Unicode, nulos, placeholders, zero inicial |
| Possível PF migrada | excluir explicitamente do recorte PJ | exclusões reconciliadas |
| Origem match desconhecida | excluir com motivo próprio | contrato e exclusões |
| Bloco legado ou hash nominal não vazio comum | gerar candidato sem fusão; ausência nominal não constitui concordância | mesmos nomes/hashes; vazio; ponte A–B–C |
| Bloco acima de 200 membros | declarar não comparado; preservar todos os indivíduos | bloco sintético de 201, sem corte silencioso |
| CNPJ ausente/inválido segundo marca histórica | registrar conflito, sem chave forte | matriz/filial em blocos distintos e invalidez |
| Identificador completo individual indisponível | indivíduo com abstenção explícita de fusão | dois aliases do mesmo bloco permanecem separados |
| Chave de origem imutável | chave estável independe de nome/ordem; original copiado | determinismo e preservação |
| Revisão humana autenticada e versão esperada | confirmação/correção/separação/rejeição compensáveis; não sobrescrever alteração posterior | ensaio SQL: 13 provas; testes de rota |

Proveniência conserva snapshot, run de origem, vínculo de alias, original e atributo derivado. A marca `cnpjValido` é histórica, não nova validação do documento completo. Candidatos persistidos continuam como hipótese. O sistema de saneamento legado permanece referência de implementação; nenhum agrupamento dele virou aprovação humana.

## Atos humanos sobre o resultado (ADR-024)

| Regra | Garantia | Prova |
|---|---|---|
| Pilha desfazer/refazer por entidade; decisão nova invalida refazer | `pilhaDecisoes` | `pilha.test.ts`; ensaio `refazer_invalidado_por_decisao_nova` |
| Unir recusa par separado/rejeitado por pessoa, salvo forçamento auditado | memória negativa por `cod_pessoa` | ensaio `unir_par_recusado_bloqueado`, `unir_forcado_aceito_e_auditado` |
| CNPJs distintos numa união geram alerta, sem bloquear | `CNPJS_DISTINTOS_CONFIRME_MESMA_EMPRESA` | ensaio `unir_alerta_cnpjs_distintos` |
| Excluir é lógico; restaurar recusa membro já vinculado em outra entidade | `EXCLUIDA`, índice único de vínculo ativo | ensaio `excluir_logico_sai_da_lista`, `restaurar_bloqueado_por_vinculo_novo` |
| Desfazer separação só com sucessoras sem decisão vigente | dependência verificada | ensaio `desfazer_separacao_com_sucessora_alterada_bloqueado` |
| Nenhum cadastro com dois vínculos ativos, em qualquer sequência | invariante | teste de propriedade com 80 passos e semente 20261006 |
| Reenvio com a mesma chave devolve o mesmo desfecho | `chave_idempotencia` única | ensaio `idempotencia_por_chave` |
