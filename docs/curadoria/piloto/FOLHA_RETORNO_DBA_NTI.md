# Folha de retorno — resposta do DBA e do NTI

> **Para quem.** DBA e NTI, para registrar a resposta às solicitações.
>
> **Por que existe.** Para que a configuração do sistema seja feita a partir de
> uma resposta **escrita**, e não de uma conversa de corredor. Cada campo abaixo
> corresponde a um parâmetro que o sistema precisa, ou a uma decisão que muda o
> comportamento dele.
>
> **Não escreva senha nesta folha.** Credenciais seguem por canal próprio do
> DBA. Esta folha é documento de projeto e circula entre mais pessoas.

| | |
|---|---|
| Versão | 1.0 |
| Estado | **em branco — nenhuma resposta recebida** |
| Referência | `SOLICITACAO_DBA_REPLICA.md`, `SOLICITACAO_NTI_REDE.md` |

---

## Parte A — Identidade da réplica (DBA)

| Campo | Resposta |
|---|---|
| Nome do servidor / instância | |
| Nome do banco da réplica | |
| Esquema que contém as tabelas | |
| A réplica é de qual ambiente de origem? | |
| Nome DNS a ser usado pela aplicação | |
| Porta do serviço | |

## Parte B — Atualidade da réplica (DBA) — **campos que destravam a publicação**

| Campo | Resposta |
|---|---|
| **Mecanismo de atualização** — assinalar um | ( ) cópia restaurada (estática) ( ) replicação transacional ( ) secundária AlwaysOn ( ) *log shipping* ( ) CDC ( ) *change tracking* ( ) outro: ____ ( ) **desconhecido** |
| **Periodicidade** da atualização | |
| Existe **instante consultável** da última atualização dentro do próprio banco? | ( ) sim — como consultar: ____ ( ) não |
| **Tolerância de idade** aceitável para uso pela CP | |
| Há **tabelas ou períodos não cobertos** pela réplica? | ( ) não ( ) sim — quais: ____ |

> **Por que estes campos importam mais que os outros.** Enquanto o mecanismo não
> for informado, a aplicação trata a atualidade como **desconhecida** e
> **bloqueia** a publicação de conclusões. A detecção funciona; a publicação não.
>
> **"Desconhecido" é resposta válida** e não é campo mal preenchido: é a resposta
> correta enquanto ninguém tiver medido. O que o sistema não fará é presumir
> atualidade porque a conexão funcionou.
>
> Uma **cópia restaurada é estática**: ela não recebe nada depois da restauração,
> e a idade dela cresce todo dia. Se for esse o caso, diga — muda o que a CP pode
> concluir.

## Parte C — Conta de leitura (DBA)

| Campo | Resposta |
|---|---|
| Nome do login criado | |
| Tipo de autenticação | ( ) integrada (Windows/domínio) ( ) login SQL |
| `SELECT` concedido em `comum.pessoa`? | ( ) sim ( ) não — motivo: ____ |
| `SELECT` concedido em `comum.pessoa_juridica`? | ( ) sim ( ) não — motivo: ____ |
| `VIEW DEFINITION` concedido nos dois objetos? | ( ) sim ( ) não |
| `DENY INSERT/UPDATE/DELETE/ALTER` aplicado? | ( ) sim ( ) não |
| A conta é `sysadmin` ou `db_owner`? | ( ) **não** ( ) sim — **a aplicação recusará iniciar** |
| Validade do acesso | |

## Parte D — Login dedicado de runtime no banco próprio (DBA)

| Campo | Resposta |
|---|---|
| Login dedicado criado? | ( ) sim ( ) não ( ) em análise |
| Nome do login | |
| Confirma que **não** é `sysadmin` nem `db_owner`? | ( ) sim ( ) não |
| Instância e banco a que se aplica | |

> Enquanto este item não for atendido, a prova de menor privilégio do banco
> próprio continua dependente de token restrito de uma conta administrativa, e
> permanece registrada como ressalva técnica.

## Parte E — Rede (NTI)

| Campo | Resposta |
|---|---|
| Regra de firewall criada? | ( ) sim ( ) não ( ) em análise |
| Identificador da regra | |
| Origem autorizada | |
| Destino autorizado | |
| Protocolo e porta | |
| **Data de expiração da liberação** | |
| TLS exigido e certificado institucional disponível? | ( ) sim ( ) não |
| Monitoramento ativo sobre a regra? | ( ) sim ( ) não |

## Parte F — Autorizações de execução

| Etapa | Autorizada? | Por quem | Data | Observação |
|---|---|---|---|---|
| Verificação prévia (nenhuma leitura de dado) | ( ) sim ( ) não | | | |
| Execução simulada (lê, conta, **não grava**) | ( ) sim ( ) não | | | |
| Sessão de auditoria do DBA durante a simulação | ( ) sim ( ) não | | | |
| Execução com gravação | ( ) sim ( ) não | | | |

## Parte G — Restrições e observações

| Campo | Resposta |
|---|---|
| Janela em que a leitura é permitida | |
| Limite de carga ou de volume imposto | |
| Restrições adicionais | |
| Contato do DBA | |
| Contato do NTI | |
| Observações livres | |

---

## Encerramento

| | |
|---|---|
| Data da resposta | |
| Responsável pelo preenchimento | |
| Assinatura/registro conforme o processo interno | |

> **Recebida esta folha**, a equipe técnica configura o sistema **estritamente**
> com o que está escrito aqui, executa a verificação prévia e retorna o resultado
> antes de qualquer leitura de dado.
>
> **Campo em branco é tratado como "não informado"**, e o comportamento
> conservador correspondente permanece ativo. Nenhum campo é preenchido por
> inferência da equipe técnica.
