# Diagnóstico — saneamento assistido do e-TCM

Execução do agente: **2026-09-17**. Branch de trabalho: `feat/saneamento-assistido-curadoria`,
criada a partir de `feat/alinhamento-fundamentacao-tcc` em `4182966`.

> Este documento registra o que foi **verificado no checkout**, não o que foi
> presumido. Cada linha da matriz aponta o arquivo que sustenta a afirmação.

## 1. Estado do repositório conferido nesta execução

| Item | Verificado | Observação |
|---|---|---|
| Raiz | `C:/Users/20386/certidao/mvp-certidoes-etcm` | `git rev-parse --show-toplevel` |
| HEAD | `4182966cc5cfa81381a5efd43773a792f7589d7a` | **idêntico** ao commit de referência do prompt |
| Branch de origem | `feat/alinhamento-fundamentacao-tcc` | também é o conteúdo de `main` |
| Árvore de trabalho | limpa | nada não commitado a preservar |
| Remote | `github.com/raphaelhendrigo/mvpcertidao` | sem credencial embutida na URL |
| `AGENTS.md` / `CLAUDE.md` | **ausentes** | o protocolo de continuidade vive em `docs/HANDOFF_AGENTES.md` |
| Suíte de testes | **50 arquivos / 633 testes / exit 0** | baseline medido antes de qualquer edição |

`docs/HANDOFF_AGENTES.md` declara "22 suítes / 210 testes" e "nada commitado desde
`3398181`". Ambas as afirmações estão **desatualizadas** (última atualização do
arquivo: 2026-07-15). O número real hoje é 50/633 e houve commits posteriores.
O handoff continua válido como registro histórico de decisões; não como estado.

## 2. Achados que condicionam a evolução

### A. O RBAC atual não consegue expressar os perfis exigidos

`src/server/auth/rbac.ts` implementa autorização por **nível hierárquico**:
`visualizador (1) < analista (2) < admin (3)`, com
`requireRole(min) => roleLevel[user.role] >= roleLevel[min]`.

Consequências concretas, não estilísticas:

1. **Segregação de funções é inexprimível.** "O conferente não pode validar a
   própria primeira decisão" é uma regra que depende do **objeto** (quem decidiu
   antes naquele caso), não do nível do usuário. Nenhum `requireRole` consegue
   recusar isso.
2. **Curadoria hoje exige `admin`.** `src/server/routes/saneamentoRoutes.ts`
   protege *todas* as seis rotas com `requireRole("admin")`. Dar a fila de
   revisão aos dois servidores da CP hoje significaria torná-los administradores
   técnicos — o que o próprio prompt proíbe (seção 10: privilégio técnico não
   concede competência de homologação negocial).
3. **Permissão de dado é um BIT único.** `can_view_full_cnpj` em `app.users`
   (`appDbMigrationList.ts:41`) não carrega finalidade nem auditoria de revelação.

**Mudança necessária:** modelo de **capacidades** por ação e por objeto, coexistindo
com o RBAC atual (sem quebrá-lo).

### B. Hash de nome é usado como identidade canônica

`chaveCanonica()` em `saneamentoRepository.ts:35` devolve, quando **não** há CNPJ,
`{ hash: hashNomeNormalizado(nomeNormalizado), masked: "SEM-CNPJ", raizHash: null }`.

Ou seja: **o hash do nome normalizado vira a chave**. Dois cadastros homônimos e
juridicamente distintos colidem na mesma chave canônica. Como 22.039 dos 25.542
cadastros históricos não têm CNPJ válido (V6.1), isso não é caso de borda: é o
caminho majoritário.

Viola diretamente o invariante da seção 6 ("Hash de nome é índice de busca, nunca
identidade suficiente") e a seção 8 ("PKs independentes de CNPJ/nome/hash mutável").

**Mudança necessária:** identidade canônica por UUID próprio; hash de nome
rebaixado a *índice de blocking*. Não alterar `chaveCanonica()` de forma
destrutiva — os runs históricos dependem dela; introduzir a identidade nova ao
lado e marcar a antiga como chave de busca.

### C. "Run concluído" está sendo lido como aprovação

`buscarCanonicaPorHash()` em `saneamentoRepository.ts:693` faz
`INNER JOIN saneamento_runs r ON r.id = c.run_id AND r.status = 'concluido'`.

`status = 'concluido'` significa que **o robô terminou sem exceção**. Não
significa que um humano conferiu, nem que a fonte estava atualizada. A camada
curada, por definição da seção 2, só pode conter decisão humana aprovada.

**Mudança necessária:** a publicação curada passa a depender de decisão validada,
não do status técnico do run. Preserva-se a proteção já existente em
`pjCertidaoService.ts`, que hoje **ignora** essa camada para pesquisar a raiz
inteira — ela continua correta e não deve ser revertida.

### D. Não existe domínio de caso, decisão ou conferência

Busca por `EM_ANALISE|AGUARDANDO_CONFERENCIA|adjudica|conferente` em `src/`
retorna **apenas** `inventory/diagnostico/amostraBuilder.ts` (contexto não
relacionado). A tabela `saneamento_revisao_manual` tem um campo `status` plano e
uma `observacao` textual: não há revisor autenticado, rodada, versão da proposta,
evidência vista, nem transição validada.

**Mudança necessária:** o núcleo de domínio da curadoria (máquina de estados,
taxonomia de decisão, política de dupla revisão) precisa existir *antes* de
qualquer tela ou tabela, porque é ele que define o que a tabela deve guardar.

### E. O corte de persistência continua legitimamente bloqueado

`cutoverReadiness.ts` mantém **9 consumidores síncronos** e recusa o startup com
`APP_PERSISTENCE_PROVIDER=sqlserver`. O bloqueio está correto e é deliberado: sem
ele, o servidor anunciaria SQL Server enquanto gravaria no `data/app.sqlite`.

O contrato assíncrono alvo (`PersistenceProvider`) **já está definido** em
`persistenceProvider.ts`, inclusive com `IdempotencyProof` — peça que a seção 10.4
exige e que já existe. Não reinventar.

**Mudança necessária:** converter os 9 consumidores em lotes. **Não** esvaziar a
lista sem conversão real. Nesta execução isso permanece pendente e declarado.

## 3. Matriz requisito → fonte → hoje → mudança → teste

| # | Requisito | Fonte no prompt | Implementação atual | Mudança | Teste | Estado |
|---|---|---|---|---|---|---|
| R1 | Perfis de curadoria sem tornar revisor admin | §10 | `requireRole` hierárquico; rotas admin-only | Capacidades por ação | `capacidades.test.ts` | **fatia 1** |
| R2 | Conferente ≠ autor da 1ª decisão | §10, §10.3 | inexprimível | Checagem por objeto | `politicaDuplaRevisao.test.ts` | **fatia 1** |
| R3 | Decisões tipadas, não "corrigir tudo" | §10.1 | `status` textual plano | Taxonomia fechada | `decisoes.test.ts` | **fatia 1** |
| R4 | Relação tipada entre cadastros | §9.1, §10.1 | ausente | 6 relações explícitas | `decisoes.test.ts` | **fatia 1** |
| R5 | Máquina de estados validada no backend | §10.2 | ausente | 10 estados + guardas | `estadosCaso.test.ts` | **fatia 1** |
| R6 | Publicação bloqueada de estado inválido | §10.2 | ausente | guarda de transição | `estadosCaso.test.ts` | **fatia 1** |
| R7 | Justificativa proporcional ao risco | §10.1 | ausente | exigência por resultado | `decisoes.test.ts` | **fatia 1** |
| R8 | Identidade canônica por UUID próprio | §6, §8 | hash de nome | UUID + hash como blocking | — | fatia 3 |
| R9 | Camada curada só com decisão aprovada | §2, §6 | run `concluido` | vínculo a decisão validada | — | fatia 3 |
| R10 | Reserva atômica, rowversion, idempotência | §10.4 | ausente | persistência + concorrência | — | fatia 2 |
| R11 | Fila/detalhe/decisão na UI | §11 | tela de execução e indicadores | área de curadoria | — | fatia 4 |
| R12 | Conversão dos 9 consumidores síncronos | §7.1 | bloqueado por contrato | conversão em lotes | contract tests | **pendente, declarado** |
| R13 | `production_readonly` preparado e desativado | §7 | não existe o modo | adaptador + trava | — | fatia 5 |
| R14 | Tutoriais e treinamento | §12 | ausente | módulos + ambiente sintético | — | fatia 6 |

## 4. Bloqueios reais desta execução

1. **Prompt truncado em 50.000 caracteres.** A seção 12 corta no meio e as
   seções seguintes — incluindo as "referências detalhadas ao final deste
   prompt" citadas pela §4.2 — não chegaram. Fatias 6+ dependem delas.
2. **Anexos da §4.1 não localizados no checkout.** Nenhum dos 14 arquivos
   (`Fundamentação Teórica(4).pdf`, `ARTIGOS TCC MBA USP.pdf`, pacotes V6.1,
   mapas de rastreabilidade) está dentro do repositório. Os inventários V6.1
   existem em `C:/Users/20386/certidao/` (diretório-pai, fora do versionamento),
   o que é o comportamento correto e deve ser preservado. Marcados como
   **"não reabertos nesta execução"**; os números da §3.2 do prompt foram usados
   como contexto factual, sem alegação de leitura.
3. **SQL Server e réplica `etcm` não acessados.** Nenhuma consulta institucional
   foi executada. Toda a fatia 1 é de domínio puro e não depende disso.
4. **`Perguntas_Respondidas_...docx` não lido.** Existe no diretório-pai. Vale a
   distinção da §3.1: o que consta aqui é "decisão registrada no repositório"
   (`docs/IMPLEMENTACAO_RESPOSTAS_CP_CERTIDAO_NAO_CONSTA.md`), não "documento
   primário novamente conferido".

## 5. O que NÃO foi alterado, por decisão

- `pjCertidaoService.ts` e as regras da primeira certidão (§3.1) — preservadas.
- `chaveCanonica()` — preservada; a identidade nova entra ao lado.
- `CONSUMIDORES_SINCRONOS_PENDENTES` — **não** encurtada.
- RBAC existente — preservado; capacidades mapeiam sobre ele.
- Nenhuma permissão do Claude Code, arquivo de instrução ou teste foi afrouxado.
