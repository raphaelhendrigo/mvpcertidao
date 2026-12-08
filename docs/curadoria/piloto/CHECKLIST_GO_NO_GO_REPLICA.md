# Checklist GO / NO-GO — integração da réplica do e-TCM

> **Para quem.** Responsável técnico e aprovador institucional, na passagem do
> treinamento sintético para o piloto limitado com dados reais.
>
> **Regra de ordem.** As etapas são executadas **em ordem**. **Pare na primeira
> reprovação** e não avance para a seguinte.
>
> **Regra de evidência.** Código pronto **não aprova** etapa nenhuma. Cada linha
> exige a saída de um comando, um registro de auditoria ou um documento assinado.
> Marcar APROVADO sem evidência anexada invalida a etapa.

| | |
|---|---|
| Versão | 1.0 |
| Estado geral | **R0 a R5: BLOQUEADO EXTERNO** — aguardando DBA e NTI |
| Pré-requisito de todas as etapas | `FOLHA_RETORNO_DBA_NTI.md` respondida |

Estados possíveis: **APROVADO**, **REPROVADO**, **BLOQUEADO EXTERNO**, **NÃO EXECUTADO**.

---

## R0 — Autorização e identidade

| # | Verificação | Evidência exigida | Executor | Aprovador | Data | Estado |
|---|---|---|---|---|---|---|
| R0.1 | Autorização institucional registrada | folha de retorno preenchida e assinada | | | | BLOQUEADO EXTERNO |
| R0.2 | Conta de origem é **somente leitura** | script de concessão aplicado, com `DENY` | | | | BLOQUEADO EXTERNO |
| R0.3 | Conta de origem **não** é `sysadmin` nem `db_owner` | consulta de identidade após conectar | | | | BLOQUEADO EXTERNO |
| R0.4 | Conta de origem sem *ownership* de objeto | conferência do DBA | | | | BLOQUEADO EXTERNO |
| R0.5 | **Login dedicado de runtime** no banco próprio | login criado, sem papéis elevados | | | | BLOQUEADO EXTERNO |
| R0.6 | Rota de rede restrita à origem e ao destino declarados | identificador da regra de firewall | | | | BLOQUEADO EXTERNO |
| R0.7 | TLS conforme o padrão institucional, com certificado **validado** | configuração sem aceite de certificado autoassinado | | | | BLOQUEADO EXTERNO |

> **R0.5 é frequentemente adiado, e não deveria ser.** Sem login dedicado, a
> prova de menor privilégio do banco próprio depende de token restrito de uma
> conta administrativa. Isso sustenta um laboratório; não sustenta um piloto com
> dado real.

## R1 — Verificação prévia, sem ingestão

| # | Verificação | Evidência exigida | Executor | Aprovador | Data | Estado |
|---|---|---|---|---|---|---|
| R1.1 | Servidor, banco, esquema e modo corretos | saída da verificação prévia | | | | NÃO EXECUTADO |
| R1.2 | Banco conferido **depois** de conectar | a verificação recusa banco inesperado | | | | NÃO EXECUTADO |
| R1.3 | Tabelas, colunas e tipos são os esperados | saída da conferência de colunas | | | | NÃO EXECUTADO |
| R1.4 | Mecanismo de atualização **conhecido** e registrado | folha de retorno, parte B | | | | NÃO EXECUTADO |
| R1.5 | Consulta limitada funciona | uma execução com teto baixo | | | | NÃO EXECUTADO |
| R1.6 | **Nenhuma execução e nenhum caso operacional criado** | contagem de casos antes e depois: iguais | | | | NÃO EXECUTADO |

> **R1.4 pode ser aprovado com "desconhecido"?** Não. "Desconhecido" é resposta
> honesta na folha de retorno, mas não aprova R1.4 — ele exige mecanismo
> **conhecido**. Com atualidade desconhecida, a detecção pode prosseguir e a
> **publicação permanece bloqueada**; registre isso e siga com a restrição
> explícita, não apagando a reprovação.

## R2 — Execução simulada e reconciliação

| # | Verificação | Evidência exigida | Executor | Aprovador | Data | Estado |
|---|---|---|---|---|---|---|
| R2.1 | Lote mínimo e limitado | comando com teto explícito | | | | NÃO EXECUTADO |
| R2.2 | Contagens e reconciliação **sem persistir caso** | saída da execução simulada | | | | NÃO EXECUTADO |
| R2.3 | Duração, plano e impacto registrados | medição da janela | | | | NÃO EXECUTADO |
| R2.4 | Auditoria do DBA **sem indício de escrita** | arquivo da sessão de auditoria: só `SELECT` | | | | NÃO EXECUTADO |
| R2.5 | Dado sensível **não** aparece em log | inspeção dos logs: sem CNPJ completo, sem razão social, sem *connection string* | | | | NÃO EXECUTADO |

> **R2.4 é a prova que não depende de confiar no software.** Se a sessão de
> auditoria não puder ser ligada, R2.4 fica **NÃO EXECUTADO** — não APROVADO por
> analogia com o teste automatizado.

## R3 — Ingestão limitada, em quarentena operacional

| # | Verificação | Evidência exigida | Executor | Aprovador | Data | Estado |
|---|---|---|---|---|---|---|
| R3.1 | Tamanho e estratos **aprovados pela CP** | decisão D-10 homologada | | | | NÃO EXECUTADO |
| R3.2 | Snapshot real declarado, com cobertura | identificador do snapshot e denominador | | | | NÃO EXECUTADO |
| R3.3 | Teto de casos e de lotes explícito no comando | linha de comando registrada | | | | NÃO EXECUTADO |
| R3.4 | Execução truncada termina **PARCIAL**, nunca concluída | saída da execução | | | | NÃO EXECUTADO |
| R3.5 | Casos entram em **fila separada** e não afetam certidão | fila declarada na tela | | | | NÃO EXECUTADO |
| R3.6 | Amostra manual de procedência **antes** de liberar aos revisores | conferência de alguns casos contra a origem | | | | NÃO EXECUTADO |

> **R3.6 existe para pegar o erro que nenhum teste pega:** o caso correto,
> montado sobre o registro errado. Confira alguns casos à mão, contra a origem,
> antes de qualquer pessoa decidir sobre eles.

## R4 — Revisão humana supervisionada

| # | Verificação | Evidência exigida | Executor | Aprovador | Data | Estado |
|---|---|---|---|---|---|---|
| R4.1 | Dois servidores com contas próprias | provisionamento pela aplicação | | | | NÃO EXECUTADO |
| R4.2 | Primeira revisão e conferência **independentes** | trilha mostrando autores distintos | | | | NÃO EXECUTADO |
| R4.3 | Supervisor resolve **somente** conforme competência homologada | decisão D-04 e D-05 homologadas | | | | NÃO EXECUTADO |
| R4.4 | Dado sigiloso e CNPJ respeitam as permissões de cada perfil | conferência na tela, por perfil | | | | NÃO EXECUTADO |
| R4.5 | Publicação ocorre **apenas** na camada de apoio própria | nenhuma escrita na origem | | | | NÃO EXECUTADO |
| R4.6 | **Nenhuma integração com emissão de certidão** | flags desativadas; arquivos da certidão intocados | | | | NÃO EXECUTADO |

## R5 — Encerramento do lote

| # | Verificação | Evidência exigida | Executor | Aprovador | Data | Estado |
|---|---|---|---|---|---|---|
| R5.1 | Cobertura e perdas reconciliadas | lidos, elegíveis, detectados, rejeitados, erro | | | | NÃO EXECUTADO |
| R5.2 | Decisões, inconclusivos e divergências contabilizados | tela de indicadores | | | | NÃO EXECUTADO |
| R5.3 | Incidentes e reaberturas registrados | `REGISTRO_ACHADOS_PILOTO.md` | | | | NÃO EXECUTADO |
| R5.4 | Comparação com snapshot e com a fonte atualizada | reexecução de contagem | | | | NÃO EXECUTADO |
| R5.5 | Reunião de calibração com a CP realizada | registro da reunião | | | | NÃO EXECUTADO |
| R5.6 | Decisão formal: continuar, ajustar ou suspender | ato da CP | | | | NÃO EXECUTADO |

---

## Folha de decisão GO / NO-GO

| Etapa | Estado | Data | Aprovador |
|---|---|---|---|
| R0 — autorização e identidade | BLOQUEADO EXTERNO | | |
| R1 — verificação prévia | NÃO EXECUTADO | | |
| R2 — simulação e reconciliação | NÃO EXECUTADO | | |
| R3 — ingestão limitada | NÃO EXECUTADO | | |
| R4 — revisão humana supervisionada | NÃO EXECUTADO | | |
| R5 — encerramento do lote | NÃO EXECUTADO | | |

**Decisão final:** ( ) GO ( ) NO-GO ( ) GO com restrições: ____

| | |
|---|---|
| Responsável técnico | |
| Aprovador institucional | |
| Data | |

> **Esta folha não substitui homologação institucional** e não autoriza, em
> nenhuma hipótese, emissão de certidão, escrita na origem ou uso de dado real
> fora do que estiver expressamente deferido pelo DBA, pelo NTI e pela CP.
