# Solicitação ao NTI — liberação de rota de rede até a réplica do e-TCM

> **Para quem.** Núcleo de Tecnologia da Informação do TCM-SP.
>
> **Estado.** **Minuta pronta para tramitação interna. Não enviada.**
>
> **Este documento não contém senha nem *connection string* completa**, e não
> deve passar a conter. As credenciais são tratadas pelo DBA, por canal próprio,
> e configuradas fora do repositório.

| | |
|---|---|
| Solicitante | equipe técnica do MVP de certidões — TCM-SP |
| Objeto | liberação de rota de rede entre a estação/servidor da aplicação e o servidor da réplica do e-TCM |
| Sentido | **unidirecional** — origem alcança destino; não se pede o inverso |
| Volume | baixo: leitura paginada, poucas centenas de registros por execução |
| Data | ____ |

---

## 1. Finalidade

A Coordenadoria Processual conduz saneamento de cadastros de pessoa jurídica do
e-TCM. Uma aplicação de apoio precisa **ler** um recorte da réplica para
apresentar suspeitas a dois servidores da CP, que decidem caso a caso.

A solicitação de permissões no banco é tratada em documento próprio, dirigido ao
DBA. Aqui se pede apenas a **rota de rede**.

## 2. O que se pede

| Campo | Valor |
|---|---|
| Origem (host/IP da aplicação) | ____ |
| Destino (host/IP da réplica) | ____ |
| Protocolo | TCP |
| Porta | ____ (porta do serviço SQL Server da réplica, conforme configuração aprovada pelo DBA) |
| Sentido | origem → destino, unidirecional |
| Autenticação | integrada (domínio) ou login dedicado, conforme o DBA definir |

> A porta é preenchida com o valor que o DBA informar. Este documento não fixa
> porta por conta própria: instalações usam porta padrão ou porta nomeada, e
> registrar a errada gera retrabalho nos dois lados.

## 3. Janela e vigência

| Item | Valor |
|---|---|
| Janela de uso pretendida | ____ (sugere-se fora do horário de maior uso) |
| Início da vigência | ____ |
| **Expiração da liberação** | ____ — pede-se prazo determinado, com renovação mediante nova solicitação |
| Frequência de uso | execuções pontuais, acompanhadas; não é serviço contínuo |

> **Pede-se prazo determinado de propósito.** Uma regra de firewall sem data de
> expiração sobrevive ao projeto que a motivou. Se o piloto for encerrado ou
> suspenso, a regra deve cair sozinha.

## 4. Transporte e certificado

| Item | Valor |
|---|---|
| TLS | **exigido**, conforme padrão institucional |
| Certificado | emitido pela autoridade da instituição; a aplicação deve **validar** o certificado |
| Nome DNS do destino | ____ — pede-se que a conexão use nome DNS, não IP fixo |

> **Sobre validar o certificado.** A configuração de laboratório atual aceita
> certificado autoassinado, e **não** deve ser transportada para o ambiente
> institucional. A liberação de rede é a ocasião certa para fixar isso.

## 5. Monitoramento

Solicita-se, na medida do que o NTI já pratica:

- registro das conexões estabelecidas por essa regra;
- alerta em caso de volume fora do esperado;
- possibilidade de revogação imediata, sem aviso prévio.

A aplicação é tolerante à revogação: a execução em curso falha de forma
controlada, com ponto de retomada gravado, e nada é corrompido.

## 6. O que esta liberação não autoriza

- **não** autoriza acesso à base de produção do e-TCM;
- **não** autoriza escrita — a proibição é imposta pelo banco, em pedido separado
  ao DBA;
- **não** autoriza tráfego do destino para a origem;
- **não** autoriza emissão de certidão nem qualquer alteração no e-TCM.

## 7. Contato e reversão

| Item | Valor |
|---|---|
| Responsável técnico | ____ |
| Contato | ____ |
| Como reverter | remover a regra; nenhuma ação é necessária do lado da aplicação |
| Em caso de incidente | acionar o responsável técnico; a execução pode ser cancelada por comando |

## 8. Resposta

Pede-se que a resposta seja registrada em `FOLHA_RETORNO_DBA_NTI.md`.

---

| Solicitante | Data | Assinatura/registro |
|---|---|---|
| | | |

| Manifestação do NTI | Data | Assinatura/registro |
|---|---|---|
| ( ) deferido ( ) deferido com ressalvas ( ) indeferido | | |
