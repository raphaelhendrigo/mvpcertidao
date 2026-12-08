# Solicitação ao DBA — acesso somente leitura à réplica do e-TCM

> **Para quem.** Administrador de banco de dados responsável pela réplica do
> e-TCM.
>
> **Estado.** **Minuta pronta para tramitação interna. Não enviada.** O
> detalhamento técnico completo, com as consultas, está em
> `../PACOTE_DBA_NTI_REPLICA.md`; este documento é a peça curta de
> encaminhamento.

| | |
|---|---|
| Solicitante | equipe técnica do MVP de certidões — TCM-SP |
| Objeto | conta de **leitura** sobre duas tabelas da réplica do e-TCM |
| Escrita na origem | **nenhuma**, em nenhum modo |
| Acesso a produção | **não se pede** |
| Anexo técnico | `PACOTE_DBA_NTI_REPLICA.md` |
| Data | ____ |

---

## 1. Finalidade e escopo

A Coordenadoria Processual conduz um trabalho de saneamento de cadastros de
pessoa jurídica do e-TCM. Um programa de apoio percorre um recorte da base,
levanta **suspeitas** de inconsistência e as apresenta a dois servidores da CP,
que decidem caso a caso.

O programa **não corrige nada**. Ele lê, propõe e registra o que as pessoas
decidiram, numa base própria da aplicação. A correção no e-TCM, quando couber,
segue o processo de sempre.

Pede-se acesso **à réplica**, não à produção.

## 2. O que se pede, concretamente

Uma conta de banco com **`SELECT` em duas tabelas**:

- `comum.pessoa` — colunas `cod`, `nome`
- `comum.pessoa_juridica` — colunas `cod_pessoa`, `cnpj`, `razao_social`

Mais `VIEW DEFINITION` nesses dois objetos, para que a verificação prévia
consiga conferir que as colunas são as esperadas.

O recorte lido é: **o mesmo CNPJ aparecendo em vários cadastros de pessoa
jurídica**. São poucas centenas de casos.

### Não se pede

| Não se pede | Motivo |
|---|---|
| `db_datareader` | dá leitura no banco inteiro; bastam duas tabelas |
| `sysadmin` / `db_owner` | **a aplicação recusa iniciar com essa identidade** — com privilégio de escrita, "zero escrita" seria promessa do software, não propriedade do banco |
| acesso a produção | o modo de produção existe no código, está desativado e exige dois reconhecimentos separados para ligar |
| `VIEW SERVER STATE` | desnecessário |

O script de concessão, pronto para revisão, está na seção 3 do anexo técnico e
inclui `DENY INSERT, UPDATE, DELETE, ALTER` explícito.

## 3. Proibição de DDL e DML

A aplicação não executa DDL nem DML na réplica em nenhum caminho de código. Pede-se
que essa garantia seja imposta **pelo banco**, com o `DENY` acima, e não apenas
confiada ao software.

## 4. Login dedicado de runtime no banco próprio

Pedido **separado e independente** do anterior.

A aplicação mantém a própria base (decisões, trilha de auditoria, camada de
apoio), hoje em instância local de laboratório. A verificação de menor privilégio
dessa base depende hoje de um artifício: executar sob token restrito de uma conta
que, quando elevada, é administrativa.

Pede-se um **login dedicado de runtime**, sem `sysadmin` e sem `db_owner`, com
permissões apenas sobre os objetos da aplicação. Enquanto ele não existir, a prova
de menor privilégio permanece dependente desse artifício — e está registrada como
ressalva.

## 5. Atualização da réplica — o ponto que mais importa

Esta é a pendência que mais afeta o resultado, e ela **não é técnica**: é uma
informação que só o DBA tem.

Enquanto o mecanismo de atualização não for confirmado, a aplicação **bloqueia**
a publicação de qualquer conclusão. A detecção funciona; a publicação não. Esse
bloqueio é deliberado: um revisor que decide sobre cadastro desatualizado pode
concluir "não consta" onde o correto seria "não coberto".

As quatro perguntas estão na folha de retorno (`FOLHA_RETORNO_DBA_NTI.md`):
mecanismo, periodicidade, instante consultável da última atualização e lacunas de
cobertura.

## 6. Janela, carga e limites

| Item | Proposta |
|---|---|
| Janela sugerida | fora do horário de maior uso, a combinar |
| Leitura por lote | 200 linhas, limitadas **no servidor** |
| Teto por execução | 50 lotes e 200 casos criados |
| Paginação | por chave, **sem** `OFFSET` (evita reler páginas anteriores) |
| Isolamento | **sem** `NOLOCK` — ver observação abaixo |
| Tempo limite | por requisição, configurável |

> **Sobre `NOLOCK`.** Não é "ler sem atrapalhar": é ler linhas que podem estar
> sendo escritas. Um detector que lê sujo produz achado sobre um estado que nunca
> existiu, e um servidor decidiria sobre ele. Se a concorrência na réplica for
> preocupação real, pede-se que o DBA avalie `READ_COMMITTED_SNAPSHOT` **no
> banco**, em vez de a aplicação ler sujo.

## 7. Transporte

Pede-se TLS conforme o padrão institucional, com certificado válido da
instituição. A aplicação deve ser configurada para **validar** o certificado; a
configuração atual de laboratório aceita certificado autoassinado e **não** deve
ser levada para o ambiente institucional.

## 8. Sequência proposta — três etapas, com parada entre elas

1. **Verificação prévia**, sem qualquer leitura de dado: confere servidor, banco,
   esquema, colunas e identidade conectada. Prova que a permissão está correta
   antes de ler qualquer registro.
2. **Execução simulada**, que lê, conta e **não grava nada**. É a etapa em que se
   pede que o DBA acompanhe.
3. **Execução com gravação**, apenas depois de as duas anteriores serem aceitas.

Entre cada etapa há parada e conferência. A etapa 3 não é iniciada sem
autorização registrada.

## 9. Como comprovar que nada foi escrito

Sugere-se que o DBA mantenha sessão de auditoria filtrando o login dedicado
durante a execução simulada. Ao final, **todo** comando registrado deve começar
por `SELECT`. Qualquer outra coisa é defeito a ser reportado à equipe técnica.

O script da sessão de auditoria está na seção 4 do anexo técnico.

## 10. Contato, encerramento e revogação

| Item | Valor |
|---|---|
| Responsável técnico | ____ |
| Contato | ____ |
| Duração pretendida do acesso | ____ |
| Revogação ao final | a conta pode ser desabilitada a qualquer momento, sem aviso prévio, sem risco de perda de dado — o que já foi lido está na base própria |
| Em caso de incidente | a execução pode ser cancelada por comando; ela para no limite do lote seguinte, com ponto de retomada gravado |

## 11. Resposta

Pede-se que a resposta seja registrada em `FOLHA_RETORNO_DBA_NTI.md`, que tem os
campos necessários para configurar o sistema sem interpretação informal.

> **Importante:** a aplicação **não** tratará a réplica como atualizada apenas
> porque a conexão funcionou. Sem a resposta sobre o mecanismo de atualização, a
> publicação continua bloqueada — corretamente.

---

| Solicitante | Data | Assinatura/registro |
|---|---|---|
| | | |

| Manifestação do DBA | Data | Assinatura/registro |
|---|---|---|
| ( ) deferido ( ) deferido com ressalvas ( ) indeferido | | |
