# Continuidade — saneamento assistido do e-TCM

> **Arquivo de retomada.** Quem assumir o trabalho depois de uma compactação de
> contexto lê **este** arquivo primeiro, depois `DIAGNOSTICO_...md` e
> `PLANO_...md` na mesma pasta. Não depender de memória de conversa.

Última atualização: **2026-09-17**, fim da fatia 1.

## Onde o trabalho está

| Item | Valor |
|---|---|
| Branch de trabalho | `feat/saneamento-assistido-curadoria` |
| Criada a partir de | `feat/alinhamento-fundamentacao-tcc` @ `4182966` |
| Fatia concluída | **1 — núcleo de domínio da curadoria** |
| Próxima fatia | **2 — persistência, reserva e concorrência** |
| Suíte | **54 arquivos / 727 testes / exit 0** (baseline antes da fatia: 50/633) |
| `npm run lint:bom` | OK, 294 arquivos |
| Publicado no GitHub | **não** — a branch é local até o autor decidir |

## O que existe agora (fatia 1)

Quatro módulos puros em `src/server/domain/curadoria/`, cada um com teste:

| Arquivo | Responsabilidade | Não faz |
|---|---|---|
| `estadosCaso.ts` | Máquina de 10 estados, guarda de publicação | autorização, persistência |
| `decisoes.ts` | Taxonomia de decisão e de relação, justificativa por risco | autorização, transição |
| `capacidades.ts` | Autorização por capacidade **e por objeto** | validar decisão |
| `politicaDuplaRevisao.ts` | Exigência de dois usuários, desfecho da conferência | persistir, autorizar |

As fronteiras são propositais: cada módulo recusa o que é de outro. `capacidades`
é o único que sabe **quem**; `estadosCaso` é o único que sabe **para onde**.

### Decisões de projeto que a próxima fatia não deve desfazer

1. **`admin_tecnico` não decide, não adjudica, não publica.** Se alguém precisar
   dessas ações, atribua um perfil de curadoria — não amplie `admin_tecnico`.
2. **Papel legado não vira revisor.** `perfisDerivadosDoPapelLegado` mapeia
   `admin → admin_tecnico` e `analista|visualizador → auditor`. Atribuir
   curadoria é ato explícito do administrador.
3. **Publicar exige `VALIDADO` *e* proposta elegível.** Confirmar um problema
   não gera valor publicável. Ver `PUBLICACAO_SEM_PROPOSTA_ELEGIVEL`.
4. **Concordância exige mesmo resultado *e* mesma relação.** Dois revisores que
   confirmam o problema mas discordam entre "mesmo estabelecimento" e
   "estabelecimentos da mesma raiz" **divergem**. É aí que mora a fusão indevida.
5. **A adjudicação foi incluída na segregação de funções** por escolha
   conservadora (a §10 não é explícita). Se a CP homologar o contrário, o único
   ponto a mudar é `ACOES_COM_SEGREGACAO` em `capacidades.ts`.
6. **`exigeDoisUsuarios` não recebe volume, prazo ou tamanho de fila.** A §10.3
   proíbe reduzir revisão por produtividade; a informação nem chega à função.

### Ponto aberto para homologação da CP

`avaliarConferencia` roteia **duplo encaminhamento à supervisão** para o estado
`DIVERGENTE`, com o tipo `ESCALONAMENTO` para não acusar conflito inexistente.
Motivo: a §10.2 prescreve 10 estados e não prevê "aguardando supervisão"; não
inventamos um 11º. Se a CP quiser um estado próprio, é uma alteração pequena em
`estadosCaso.ts` + `politicaDuplaRevisao.ts`.

## O que NÃO foi tocado

- `pjCertidaoService.ts` e as regras da primeira certidão.
- `chaveCanonica()` — a identidade por UUID entra **ao lado**, na fatia 3.
- `CONSUMIDORES_SINCRONOS_PENDENTES` — continua com os **9** itens.
- `src/server/auth/rbac.ts` — intacto; capacidades coexistem.
- Nenhuma rota, tabela ou tela foi criada nesta fatia. Domínio primeiro.

## Bloqueios ativos

1. **Prompt de evolução truncado em 50.000 caracteres.** Corta no meio da §12
   (tutoriais). As seções seguintes e as "referências detalhadas ao final" que a
   §4.2 manda usar **não foram recebidas**. A fatia 6 está bloqueada por isso.
   *Ação: pedir o restante ao autor.*
2. **Anexos da §4.1 não estão no repositório** e não foram abertos. Os
   inventários V6.1 existem em `C:/Users/20386/certidao/` (diretório-pai, fora do
   versionamento — manter assim). Marcados "não reabertos nesta execução".
3. **SQL Server / réplica `etcm` não acessados** nesta execução. A fatia 1 não
   dependia disso; as fatias 2, 3 e 5 dependem.
4. **Corte de persistência continua bloqueado** e corretamente: 9 consumidores
   síncronos. Não esvaziar a lista sem conversão real.

## Próxima ação recomendada

Fatia 2. Antes de escrever migração, decidir com o autor:

- se a fatia 2 escreve contra o contrato assíncrono `PersistenceProvider` (não
  aumenta a dívida, mas não roda hoje sem o corte) ou contra o `sql.js` atual
  (roda hoje, aumenta a lista de consumidores síncronos);
- se o SQL Server próprio está acessível nesta VM para os testes de integração.

## Comando para retomar

```powershell
cd c:\Users\20386\certidao\mvp-certidoes-etcm
git status
git log --oneline -5
npm run check                 # esperado: 54 arquivos / 727 testes verdes
# ler: docs/curadoria/CONTINUIDADE_SANEAMENTO_ASSISTIDO.md (este)
#   -> docs/curadoria/DIAGNOSTICO_SANEAMENTO_ASSISTIDO.md
#   -> docs/curadoria/PLANO_SANEAMENTO_ASSISTIDO.md
#   -> docs/curadoria/REGISTRO_PROGRESSO.md
```
