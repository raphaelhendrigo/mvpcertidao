# Melhorias originadas no Teams — novembro de 2026

Atualizado em 2026-12-08. Evidência da conversa e resultados reais detalhados ficam em `data/diagnostico-fase0/` (diretório ignorado pelo git); este plano não contém CNPJs, nomes ou TCs reais.

## Situação

| Item | Status | Commit | Observação |
|---|---|---|---|
| Fase 0 — diagnóstico somente leitura | Concluído | — | Réplica consultada em read-only. Causa e esquema registrados em relatório restrito sob `data/`; resumo sanitizado abaixo. |
| P0-1 — busca por nomes ligados ao CNPJ e razão social da RFB | Implementado; commit aguardando validação completa | — | Aprovado pelo autor em 2026-12-08. Consultas PJ por CNPJ combinam a raiz do CNPJ com nomes do cadastro e razão social RFB, quando habilitada. Achado somente por nome, ausência de nome ou cobertura incompleta encaminha para conferência. Respostas anônimas por CNPJ não exibem detalhes nem prévia; a conferência fica no canal autenticado. |
| P0-2 — acentuação dos textos ao usuário | Parcial | — | Prévia, aviso MVP, títulos e mensagens principais foram acentuados e há teste de “não”. Restam avisos/motivos históricos e uma revisão visual completa; o critério recebido foi truncado, sem completar requisitos por suposição. |
| Teams — detalhar processos e motivos para conferência | Implementado; commit aguardando validação completa | — | Consultas autenticadas mostram origem do vínculo, relator, localização atual, última tramitação e indicação de conferência humana. A busca anônima por CNPJ não expõe esses detalhes. |
| Teams — localizar pedido/expediente de certidão anterior | Implementado com limite explícito | — | A consulta read-only lista até 100 pedidos mais recentes e avisa quando a lista é limitada. A réplica não informa o resultado da análise nem o número CERT-nnn/aaaa; a tela não presume emissão nem exclui achados atuais. |

## Resumo sanitizado da Fase 0

- A consulta somente por CNPJ retorna zero processos no caso-controle crítico, embora a busca pelo nome oficial localize processos em cadastros legados sem CNPJ. Os cinco TCs informados pelo analista aparecem na réplica; há outros vínculos que exigem revisão por nome/grafia.
- Os processos antigos testados não são removidos por truncamento, situação ou escopo administrativo. A situação da tabela processual diz “Processo em andamento”, enquanto as visões consultadas mostram localização “ARQUIVO”; não usar `cod_situacao` como proxy de arquivamento.
- O segundo caso de controle localiza os dois processos esperados pela busca direta por CNPJ.
- Esquema verificado: relator em `dmzInternet.vwProcesso_relator` (maior sequência); localização em `dmzInternet.vwLocalizacaoAtualProcesso`; tramitação em `dmzInternet.vwTramitacao` (maior data de entrada).
- Pedido de certidão: `etce.interessado_documento` → `etce.protocolo` → `etce.tipo_documento`; `protocolo.cod_TCE` contém o expediente. O resultado do pedido não foi localizado nessas tabelas.
- O código atual chama busca por nome somente quando nome é critério informado. A razão social da RFB é consultada depois da busca; as rotas internas por CNPJ também não passam nome. Versão vigente do serviço PJ na linha de base: `2026.09.15-pj-nao-consta-2`.
- A réplica está acessível por Windows Auth e permissões somente leitura. Não foi necessário executar consultas por comando manual do usuário.

## Decisão aprovada pelo autor

| Data | Texto |
|---|---|
| 2026-12-08 | “segue o que se pede e quero que seha tudo automatizado com conferencia humana posterior” — autoriza implementar o fluxo proposto de busca automática pelos nomes dos cadastros associados ao CNPJ e pela razão social oficial da RFB, com conferência humana obrigatória quando houver achado apenas por nome ou faltar nome pesquisável. A automação prepara resultado preliminar; não emite certidão oficial. |

Risco residual aprovado e mantido: mudança histórica de razão social pode deixar cadastro antigo fora das chaves atuais. Achados por nome devem ser tratados conservadoramente para revisão humana.

## Implementação e validação desta rodada

- Repositório: branch atual `feat/saneamento-assistido-curadoria`; alterações anteriores da interface foram preservadas. Nenhum commit ou push foi feito.
- P0-1: nomes pesquisáveis são deduplicados e limitados a 50; lista truncada, sem nome ou com processo encontrado apenas por nome exige abstenção. A modalidade automatizada permanece a busca PJ “não consta como interessada”; regras da modalidade temporal não foram alteradas por esta busca.
- Contexto: leitura parametrizada das visões de relator, localização e tramitação; pedidos anteriores lidos pelas tabelas verificadas na Fase 0. SQL Server continua somente leitura.
- Resposta anônima por CNPJ: exige conferência no canal autenticado e não entrega razão social RFB, minuta, evidências detalhadas ou lista de processos. A rota autenticada `POST /api/certidoes/pj/consulta-interna` alimenta a tela de consulta com a prévia e as razões para revisão.
- `npm run lint:bom` e `npm run lint:ps1`: passaram. A execução completa imediatamente anterior teve 1.611 testes aprovados e 4 falhas (três falhas de emissão já presentes na linha de base; um timeout PowerShell). Na execução mais recente, sob carga, 1.587 passaram, 19 foram ignorados e 9 falharam: as três falhas de emissão e seis timeouts/hook; o teste da nova rota passou na execução direcionada. A linha de base era 1.607 aprovados e 6 falhas. As consultas diretamente relacionadas à frente passaram.
- As duas consultas novas foram executadas contra a réplica com parâmetros sintéticos inexistentes; ambas compilaram e retornaram sem erro. Nenhuma migration foi executada.
- `npm run check` não está verde. O commit solicitado pelo autor será registrado apesar das falhas preexistentes e dos timeouts variáveis; corrigir os testes de emissão e estabilizar a suíte segue pendente.

## Perguntas abertas

1. O restante do backlog após o trecho truncado do P0-2 não foi recebido. Não inventar novos itens nem critérios de aceite.
2. A mensagem do Teams com as três etapas da pesquisa manual está truncada; preservar apenas a etapa legível e não automatizar etapas desconhecidas.
3. A chefia ainda precisa decidir se resultados positivos anteriores a pedido/certidão negativa podem ser desconsiderados. Até lá, não filtrar achados com base em expediente anterior.
4. A equipe responsável (Helga/Marcelo, conforme a conversa) ainda precisa confirmar critérios objetivos para excluir processos administrativos. Até lá, manter o escopo vigente e expor as exclusões para conferência, sem mudar regra.
5. O resultado/desfecho de pedido anterior e o identificador CERT-nnn/aaaa não foram encontrados na réplica; solicitar confirmação ao DBA antes de alegar que houve certidão emitida.

## Próximo passo exato

Concluir P0-1: preparar a busca combinada CNPJ + todos os nomes dos cadastros encontrados pela raiz + razão social RFB, garantir abstenção com conferência humana para achados somente por nome ou sem nome pesquisável, fechar as rotas autenticadas e anônimas sem ampliar dados públicos, cobrir modo demo e casos sintéticos, e atualizar a versão PJ e demais versões afetadas. Depois fazer as três revisões exigidas e rodar os três comandos de validação antes do commit.
