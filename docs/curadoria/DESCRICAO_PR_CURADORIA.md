# Descrição de PR — curadoria assistida do saneamento

> **Pronta para uso quando o autor decidir publicar.** Nada foi enviado ao
> GitHub: a branch é local, não há PR aberto e não houve merge.

---

## Título sugerido

```
feat(curadoria): revisao humana assistida do saneamento, com identidade projetada,
detector retomavel e publicacao auditada
```

## Resumo

Acrescenta um módulo de **curadoria humana** para os dois servidores da
Coordenadoria Processual revisarem, em dupla, os achados de qualidade cadastral
do e-TCM. O módulo tem banco próprio, autorização por capacidade e por objeto,
concorrência otimista, trilha *append-only* e uma camada curada que só recebe
conteúdo aprovado por decisão humana.

**Nada nesta branch altera a emissão de certidão**, e nada escreve na base
institucional `etcm`.

## Por que

O diagnóstico registrou dois achados de risco alto que o modelo antigo não
conseguia corrigir:

- **2.B — hash de nome usado como identidade.** 22.039 dos 25.542 cadastros
  históricos não têm CNPJ válido, e a chave canônica caía no hash do nome.
  Homônimos colidiam. O caminho majoritário era o errado.
- **2.C — "run concluído" lido como aprovação.** `status = 'concluido'` significa
  que o robô terminou sem exceção. Não significa que alguém conferiu.

O módulo corrige os dois **no modelo novo**, ao lado do legado, sem migrar dado
histórico por decisão de esquema.

## O que muda

| Área | Mudança |
|---|---|
| Banco próprio | migrations `0003` a `0007`, todas **aditivas** |
| Domínio | máquina de estados, decisões tipadas, capacidades por objeto, política de dupla revisão, detecção com prioridade explicável, elegibilidade de publicação |
| Identidade | **projeção explícita de principal** (ADR-022), provisionamento pela aplicação, revogação auditada |
| Detector | job **retomável**, com checkpoint, cancelamento seguro e cobertura declarada |
| Publicação | escrita real em `curated.*`, em transação única, com reabertura que suspende sem apagar |
| Interface | área de curadoria, indicadores, provisionamento e troca obrigatória de senha |
| Documentação | ADRs, três runbooks, pacote DBA/NTI, dez tutoriais e capturas reais |

## O que NÃO muda

- `pjCertidaoService.ts`, `chaveCanonica()` e `saneamentoRoutes.ts` seguem
  intactos — verificado por diff, não assumido.
- `rbac.ts` **aparece no diff**, e o diff é exatamente **dois campos novos** em
  `AuthUser` (`ativo` e `deveTrocarSenha`). Nenhuma regra de autorização foi
  alterada. A redação anterior desta linha dizia "intacto", o que era impreciso.
- `ENABLE_SANEAMENTO_LAYER` continua `false`; `CURADORIA_ENABLED` continua
  `false`.
- `APP_PERSISTENCE_PROVIDER` continua `sqljs`, com os mesmos **9** consumidores
  síncronos pendentes. **Ligar `CURADORIA_ENABLED` não é o corte de provider.**
- A base `etcm` não é tocada em nenhum caminho.

## Decisões de projeto que merecem revisão atenta

1. **O principal da curadoria não é o id da sessão** (ADR-022). Os dois só
   coincidiam por efeito colateral do `IDENTITY_INSERT` da migração *shadow*, e
   esse número é a chave de autoria de uma decisão institucional.
2. **Não há transação distribuída entre os dois bancos, e o código não finge que
   há.** Falha parcial é o estado `PENDENTE_SINCRONIZACAO`, com retomada
   idempotente e resposta HTTP 202.
3. **Revogar é UPDATE, nunca DELETE.** O runtime não tem DELETE na área nova.
4. **A chave de idempotência é consultada antes de qualquer guarda**, e o hash
   contém apenas ator + caso + payload do cliente. Um hash com dado derivado do
   servidor transforma reenvio legítimo em acusação de conflito.
5. **Quem decide se uma execução do detector "concluiu" é uma função pura**, que
   recusa `CONCLUIDO` com truncamento, lote perdido ou contagem que não fecha.
6. **Denominador zero é "não calculável", nunca 100%**, em todos os indicadores.
7. **Divergência e escalonamento são dois números**, porque o estado persistido é
   o mesmo para os dois e somá-los inflaria a taxa de conflito.

## Como verificar

```bash
npm run check                 # servidor + cliente + TODOS os testes + suite
npm run build
npm run lint:bom

# exigem SQL Server de laboratorio
npm run appdb:migrate         # APP_DB_OPERATION_MODE=migrator
npm run appdb:trajetorias     # 6/6
npm run curadoria:verificar   # 46/46
npm run appdb:permissoes      # 86/86, em terminal NAO elevado
npm run curadoria:recuperacao # 8/8

# exigem a aplicacao em execucao
npm run curadoria:piloto      # 37/37
npm run curadoria:reinicio antes <arquivo>   # reinicie o servidor
npm run curadoria:reinicio depois <arquivo>  # 5/5
```

| Gate | Resultado em 18/09/2026 |
|---|---|
| Suíte | 69 arquivos / 1.092 testes / exit 0 |
| `npm run check` | exit 0 |
| Typecheck dos testes | exit 0, com `exclude` **vazio** |
| `npm run build` | exit 0 |
| BOM | OK, **383** arquivos (382 antes de `dc699db` acrescentar `limpar-piloto.ts`) |
| Integração SQL Server | 46/46 |
| Trajetórias de migration | 6/6 |
| Menor privilégio | 86/86 |
| Fluxo do piloto | 37/37 |
| Reinício | 2/2 + 5/5 |
| Backup e restauração | 8/8 com laboratório populado; 6/6 com a etapa de divergência declarada PULADA quando vazio |

> **Revalidação em 18/09/2026, a partir de `68505fd`:** suíte, typecheck, build,
> BOM, trajetórias (6/6), integração SQL (46/46) e recuperação (6/6, laboratório
> vazio) foram **reproduzidos**. Menor privilégio, fluxo do piloto e reinício
> **não** foram reexecutados naquela sessão, por ela rodar com token elevado — a
> guarda recusou, corretamente. Detalhe em
> `docs/curadoria/PILOTO_TREINAMENTO_E_LIBERACAO_REPLICA.md`, §2.3.

## Riscos conhecidos, e o que os contém

| Risco | Contenção |
|---|---|
| Fusão indevida de duas empresas | concordância exige mesmo resultado **e** mesma relação; *blocking* por nome é 1:N por construção |
| Dado do robô virar dado curado | `curated.entidade_canonica.criado_por_publicacao_id` é `NOT NULL`, e a publicação carrega as decisões |
| Decisão gravada com autoria errada | sem projeção, o principal é `null` e toda escrita é recusada |
| Execução parcial apresentada como completa | `decidirDesfecho` recusa `CONCLUIDO`; a tela mostra a cobertura e o motivo |
| Conclusão sobre fonte de idade desconhecida | `fonteSustentaPublicacao()` devolve `false` e bloqueia a publicação |
| Dado sintético alcançar a camada de apoio | a fila de treino não publica (`FILA_NAO_PUBLICAVEL`) |

## Pendências que este PR não resolve

- **Acesso à réplica** (DBA e NTI). Sem ele a fila de operação continua vazia.
  Pacote pronto em `docs/curadoria/PACOTE_DBA_NTI_REPLICA.md`.
- **Mecanismo de atualização da réplica** (DBA). Sem resposta, a publicação
  continua bloqueada — corretamente.
- **Homologação da política de dupla revisão** (CP).
- **Corte de persistência** — 9 consumidores síncronos, inalterados.

## Classificação do estado

**PRONTO PARA AGENDAR TREINAMENTO SINTÉTICO.** O fluxo completo roda com dois
servidores e dados sintéticos; a fila de operação depende de autorização externa.

- Matriz P01–P24 em `docs/curadoria/FECHAMENTO_LACUNAS_PILOTO.md`.
- Matriz T01–T20, preparação da sessão com duas pessoas e encaminhamentos a CP,
  DBA e NTI em `docs/curadoria/PILOTO_TREINAMENTO_E_LIBERACAO_REPLICA.md` e na
  pasta `docs/curadoria/piloto/`.

**P17 permanece com ressalva:** a sessão manual com duas pessoas em estações
independentes ainda não foi realizada. O roteiro e as fichas estão prontos.
