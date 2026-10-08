# Protocolo inicial de avaliação — consolidação do snapshot

Perguntas: qual proporção de cadastros elegíveis tem resultado materializado? Quantos permanecem individuais por evidência insuficiente? Que correções os revisores precisam fazer? A política nova acrescenta segurança em relação ao agrupamento legado por CNPJ e por nome?

Unidades distintas: linha de alias de origem, cadastro (`cod_pessoa`), pseudônimo de bloco legado, entidade resultante, par candidato, grupo aplicado, atributo parcial escolhido e evento de revisão. Nenhuma dessas contagens substitui outra. A fonte fornece somente prévias truncadas e pseudônimos; não permite medir qualidade da razão social completa nem revalidar dígitos de CNPJ por linha. A marca histórica de CNPJ válido é contexto, não nova validação realizada.

Baseline disponível: agrupamento legado do último run, contendo ligação por CNPJ e por equivalência nominal. O código existente é a referência de engenharia; sua eficácia não é ground truth. Separar os aliases com suspeita de pessoa física e os vínculos por nome sem identificador evita tratar mistura antiga como verdade validada.

Amostra: seleção determinística por semente `TCC-20261006-v1`, estratos por regra aplicada, conflito/abstenção, tamanho e exclusão. Guardar UUID de entidade, versão e estrato em arquivo restrito fora do Git; não publicar hashes cadastrais. Antes de ler qualquer rótulo, congelar o manifesto e a previsão. Reservar a amostra de avaliação; não ajustar regras sobre ela. Se houver poucos itens por estrato, reportar censo daquele estrato. Publicar resultados por estrato; não extrapolar sem ponderação e desenho amostral.

Formulário independente: `item_tecnico, versao, unidade, estrato, revisor, instante_inicio, instante_fim, identidade_mesma/separada/insuficiente, atributo_adequado/suspeito/insuficiente, justificativa, adjudicador, resultado_adjudicado`. Campos de pessoa identificada permanecem em área restrita. A interface operacional mostra evidências do robô e pode ancorar o julgamento: para avaliação independente, apresentar primeiro os registros autorizados sem previsão/explicação, coletar rótulo e só depois revelar o resultado robótico. Não reutilizar confirmação operacional automaticamente como rótulo cego.

Não existem rótulos independentes nesta rodada inicial. Precisão, recall, F1, taxas de fusão incorreta e fragmentação permanecem **não avaliados**. Revisões históricas sem autoria também não constituem rótulos. Com apenas pares candidatos rotulados, recall da população continua não observável.

Métricas de engenharia: lidos/elegíveis/excluídos por motivo; cadastros distintos; entidades individuais/grupos e membros; candidatos comparáveis; abstenções; preservação de originais; checkpoint; tempo observado da fase e configuração do lote. Execução concluída exige reconciliação da materialização com o plano. O relatório separa preflight/leitura/persistência; `duracaoMs` inicia após preflight e não é tempo total da CLI nem tempo humano. Qualidade humana mede correções, separações/rejeições e tempos registrados, quando existirem. A amostra operacional atual estratifica apenas entidades materializadas: exclusões e pares externos ao blocking exigem amostras adicionais, sem reutilizar o teste para calibrar regras.

Referências efetivamente consultadas nesta fatia: implementação `saneamentoRules.ts`, contrato `leitorSnapshotReal.ts`, `mascaramento.ts`, abstração `persistenceProvider.ts` e requisitos fornecidos pelo autor. Nenhuma obra bibliográfica foi lida nesta etapa; não há citação científica fabricada. Completar a fundamentação bibliográfica antes de redigir conclusões acadêmicas.

## Fatia integral — run 56138442

Unidades: cadastro `cod_pessoa` (3.317 PJ elegíveis), entidade (3.299), grupo fundido (17, 35 membros), bloco de mesmo CNPJ em abstenção (83 blocos, 272 cadastros), CNPJ inválido (29), par fora do blocking (21 mesmo nome/CNPJ distinto; 407 mesma raiz/estabelecimento distinto). Exclusões PJ∩PF (215) não foram materializadas nem amostradas.

Amostra `amostra-integral-20261006.json`, semente `TCC-20261006-integral-v1`, até 10 por estrato, 60 unidades, rótulos vazios, versão de cada entidade registrada; denominadores no próprio arquivo. Para grupos fundidos, fazer censo (17). Pares fora do blocking são a única evidência sobre fragmentação; sem rótulos neles, não reportar recall. Comparação com o baseline apenas na subpopulação comparável dos 206 `cod_pessoa` antigos (nenhum em grupo fundido). Precisão, recall, F1, fusões incorretas, fragmentação e tempo humano permanecem **não avaliados**.

## Revisão humana (ADR-024)

Quatro revisores com plenos poderes operam a camada derivada. A avaliação científica usa o protocolo cego em [PROTOCOLO_ANOTACAO_TCC.md](PROTOCOLO_ANOTACAO_TCC.md): Ramon, Marcelo e Caio anotam e Raphael adjudica. Decisões operacionais não são convertidas em rótulo. Nenhum rótulo foi coletado até agora.


## Emissão por CNPJ — segundo uso aplicado do saneamento (ADR-025)

A emissão por CNPJ é o segundo uso aplicado do saneamento. A busca ampliada transforma candidatos por nome em casos de saneamento, e a decisão humana (vincular / não é a mesma) muda o desfecho da certidão. Unidades: pedido (um CNPJ consultado), lote, caso de saneamento (por raiz), decisão de caso, conferência e minuta.

Métricas a coletar, **sem estimar valores** (painel `/api/piloto/emissao/indicadores`, tabelas `emissao.*`):

- distribuição de desfechos por lote (`NAO_EMITIR`, `EMITIR`, `ELEGIVEL_COM_CONFERENCIA`, `ABSTER_SANEAMENTO`, `RFB_*`);
- taxa de `ABSTER_SANEAMENTO` (pedidos com candidato / pedidos com Receita válida);
- quantos casos originados de certidão mudaram o desfecho (evento `REAVALIACAO` com `motivo=SANEAMENTO` e `mudou=true`);
- divergências na conferência (`RECUSADO` / conferências), por classe;
- tempo por emissão (criação do pedido até a minuta) — inclui espera em fila, não é tempo humano de trabalho.

Na data de registro (07/10/2026) não há pedido de uso real: as métricas estão **não observadas**.

### Desenho de avaliação da emissão (08/10/2026)

| Tipo | O que é | Estado |
|---|---|---|
| Resultado técnico observado | simulação agregada sem efeito colateral (2.000 ativos + 500 não ativos, semente `SIM-EMISSAO-20261008-v1`), por estrato: município, matriz/filial, natureza jurídica e faixa de abertura | observado: 88,4% elegível com conferência, 11,6% saneamento, 0,05% consta; candidatos por pedido p50 0, p95 2, máx. 408; latência p50 51 ms, p95 1,1 s |
| Coleta em andamento | conferências, recusas por motivo, processo achado na produção, casos de saneamento originados de certidão, tempo até a minuta (painel de indicadores) | não observado (nenhum pedido real) |
| Qualidade da consolidação | precisão, recall e F1 por rótulos cegos (PROTOCOLO_ANOTACAO_TCC.md) | não avaliado |

A simulação descreve o sistema sobre empresas quaisquer da base da Receita (São Paulo sobre-representado; fração no quadro ativo: 9,7%, registrada para ponderação). Ela não mede acerto, porque não há verdade de referência sobre a existência de processo para essas empresas fora do próprio eTCM. Tabelas LaTeX (só contagens) em `piloto-real/entregas/tcc-tabelas-simulacao-emissao.tex`, fora do Git. As decisões operacionais dos casos continuam fora dos rótulos científicos (protocolo cego). A taxa de divergência na conferência é a medida que a ADR-025 exige antes de qualquer discussão sobre emissão sem conferência.
