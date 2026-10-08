# ADR-024 — Revisores plenos e senha provisória comum de bootstrap

Data: 2026-10-06. Estado: aceita e aplicada somente ao piloto isolado (8099, banco `mvp_certidoes_piloto_real_202609`).

## Contexto

O responsável pelo projeto (Raphael, 06/10/2026) decidiu que quatro pessoas nominais revisam a consolidação derivada do piloto: Ramon, Marcelo, Raphael e Caio. Os quatro precisam de **plenos poderes** sobre a camada derivada (`curated.consolidacao_*`): consultar dados empresariais integrais, confirmar, corrigir (nome e sobrevivente), separar, rejeitar, unir manualmente, excluir, restaurar, desfazer e refazer decisões e reverter uma execução. Também decidiu que todos começam com a **mesma senha provisória**, comunicada fora do sistema, com troca obrigatória no primeiro acesso.

A decisão cria exceções deliberadas a políticas anteriores (ADR-022, ADR-023 e `provisionamento.ts`). Esta ADR registra cada exceção, onde ela vale e como desfazê-la.

## Decisão

1. **Perfil `curador_pleno`.** Competência negocial com todas as capacidades da curadoria e as novas capacidades nomeadas da consolidação (`consolidacao.entidade.ler|unir|excluir|restaurar`, `consolidacao.decisao.registrar|desfazer|refazer`, `consolidacao.execucao.reverter|reverterComDecisoes`), inclusive visão integral, adjudicação e publicação na camada curada. Não existe capacidade nova de exportação: a exportação cadastral continua desligada. `revisor_cp`, `conferente_cp` e `supervisor_cp` mantêm na consolidação só o que já podiam (registrar decisão e desfazer). `admin_tecnico` e `auditor` não recebem mutação. A leitura continua aberta a qualquer conta ativa autenticada, como definido na fatia integral.
2. **Atos humanos na camada derivada.** Todos são transacionais, exigem a versão esperada (controle otimista) e justificativa (pelo menos 10 caracteres; pelo menos 20 nos destrutivos: excluir, reverter execução e unir sobre recusa). Cada ato aceita chave de idempotência, gera histórico com antes e depois, tem o autor vindo do principal da sessão e respeita a memória negativa de pares.
   - **Unir**: cria uma entidade sucessora com todos os membros e a regra `UNIAO_HUMANA`; as origens ficam inativas com estado `UNIDO`. Avisa, sem bloquear, quando os CNPJs diferem. Recusa um par já separado ou rejeitado por pessoa, a menos que `forcarSobreRecusa` seja informado com justificativa destrutiva; esse forçamento também fica auditado. A união **não** vira evidência positiva para o robô em outro corte.
   - **Excluir** é lógico (estado técnico `EXCLUIDA`, vínculos inativos, entidade fora da lista padrão). **Restaurar** é o inverso e é recusado (409) se algum membro já tem vínculo ativo em outra entidade.
   - **Desfazer/Refazer** funcionam em pilha por entidade. Uma decisão nova invalida a pilha de refazer. Atos que criaram ou inativaram outras entidades só voltam se essas entidades não tiverem decisão humana vigente.
   - **Reverter execução** continua recusado por padrão quando há decisão humana. A variante com decisões exige a capacidade `reverterComDecisoes`, flag explícita, confirmação digitada e justificativa destrutiva. Ela preserva o histórico e a memória negativa.
3. **Senha provisória comum, só no bootstrap.** O CLI `scripts/piloto-real/provisionar-revisores.ts` lê a senha somente da variável de ambiente efêmera `PILOTO_SENHA_INICIAL_REVISORES` e a remove do ambiente do processo logo após a leitura. A senha nunca vai para argv, código, `.env` versionado, log, stdout ou `.cmd` temporário: `rebaixado.ps1` recusa nomes de segredo em `-Variaveis`, e o processo rebaixado herda o ambiente. A conta fica sempre com `deve_trocar_senha = 1`. O fluxo HTTP de Usuários continua gerando senha aleatória no servidor.
4. **Troca obrigatória imposta pelo servidor.** Uma guarda global (`security/trocaSenhaPendente.ts`) deixa uma conta com senha provisória alcançar somente `GET /api/auth/me`, `POST /api/auth/senha`, login, logout, a faixa do piloto, as rotas públicas de emissão e os arquivos estáticos. O resto da API responde 403 `TROCA_SENHA_PENDENTE`. A troca encerra todas as sessões, inclusive a usada para trocar; depois é preciso entrar de novo.
5. **Bootstrap como ato de operador.** Exige `--confirmo mvp_certidoes_piloto_real_202609` e o piloto parado, porque o servidor regravaria o SQLite de autenticação. Também exige `--vincular-existente <nome>` explícito para cada nome que já exista e não tenha vindo deste bootstrap ("nome igual não é a mesma pessoa"). Grava `BOOTSTRAP_REVISOR` (e `BOOTSTRAP_REDEFINIR_SENHA`, quando há redefinição) em `audit.provisionamento_eventos`, com o operador e a justificativa citando esta ADR, sem senha nem hash.
6. **Migration 0012 aditiva**: amplia CHECKs (`curador_pleno`, `EXCLUIDA`, `SEPARADO`, `UNIDO`) e acrescenta `chave_idempotencia` única ao histórico. Foi aplicada só no banco do piloto, depois de backup pareado SQL+SQLite (COPY_ONLY/CHECKSUM/VERIFYONLY).

## Exceções às políticas existentes

| Política | Exceção | Limite |
|---|---|---|
| Senha mínima de 12 caracteres | A provisória comum tem 10 | Só no bootstrap, sempre com troca obrigatória. A provisória (e qualquer senha que a contenha) entra na lista de proibidas para senha definitiva. |
| O servidor gera a senha; quem provisiona não escolhe | Senha fixa e conhecida pelos quatro | Só pelo CLI; o fluxo HTTP não mudou. |
| Ninguém concede competência negocial a si mesmo | O operador (Raphael) é um dos quatro | Ato de operador fora do HTTP, auditado, com confirmação do banco. No HTTP, `curador_pleno` é negocial e continua sujeito à vedação de autoconcessão. |
| Reversão de execução bloqueada após conferência humana | Reversão com decisões | Só com `reverterComDecisoes` e flag; o histórico e a memória negativa permanecem. |
| A segregação "não conferir a própria decisão" | Não se aplica à consolidação derivada | Na curadoria legada de dupla revisão continua valendo (`autorizarNoCaso`): com quatro pessoas ela não bloqueia o trabalho e preserva a validade da avaliação do TCC. |
| Não há exclusão física | "Apagar" é exclusão lógica e reversível | O expurgo físico fica fora do escopo e exige nova decisão. A origem, o snapshot, o 8081 e a certidão nunca são tocados. |

## Riscos residuais

- Até cada pessoa trocar a senha, a provisória é conhecida pelos quatro e por quem a comunicou. A guarda global impede uso além da troca, mas quem conhece a provisória pode fazer o primeiro login no lugar do titular. **Recomendação: os quatro trocam no mesmo dia.** **Atualização de 07/10/2026 (ADR-026):** a provisória agora expira em `SENHA_PROVISORIA_VALIDADE_HORAS` (padrão 72 h) a partir da definição; vencida e não trocada, o login é recusado com `SENHA_PROVISORIA_EXPIRADA` e só o CLI de bootstrap redefine (`--redefinir-senha-provisoria <nome>`). As quatro contas, redefinidas em 06/10, não foram bloqueadas retroativamente: o prazo foi contado a partir da primeira partida da release que trouxe a regra (expiram em 10/10/2026 às 21h06 UTC).
- O piloto escuta em `0.0.0.0:8099`, configuração pré-existente. O acesso exige sessão, mas qualquer máquina que alcance a porta pode tentar a provisória até a troca.
- Os três usuários anteriores (raphael, ramon, marcelo), provisionados às 18:42–18:43 UTC pelo fluxo de Usuários, receberam também os perfis `robo` e `admin_tecnico`. Isso é anterior a esta ADR e não foi alterado aqui; recomenda-se revogar `robo` de pessoas. **Feito em 07/10/2026:** `robo` e `admin_tecnico` revogados das três contas pelo `revogarCompetencia` auditado (`revogar-perfis-indevidos.ts`), mantido `curador_pleno`.

## Como reverter esta decisão

- Retirar o poder: `revogarCompetencia` (fluxo de Usuários, revogação auditada) do perfil `curador_pleno`, ou desativar a conta.
- Forçar nova troca de senha: CLI com `--redefinir-senha-provisoria <nome>`.
- Atos sobre entidades: Desfazer/Restaurar na própria tela; a reversão de execução permanece lógica.
- A migration 0012 é aditiva; não há passo de reversão destrutivo. Restaurar o backup pareado `20261006T195154281Z` é último recurso e exige decisão própria.
