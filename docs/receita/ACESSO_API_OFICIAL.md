# Acesso à API oficial de consulta CNPJ (o que pedir)

Estado em 07/10/2026: **não contratada**. O adaptador `ApiOficialRfb` (`src/server/domain/emissao/receitaFontes.ts`) existe, responde `NAO_CONFIGURADO` e não faz chamada. O projeto mantém a decisão de não acrescentar API paga (DECISOES.md). Este documento serve para quem for pedir o acesso.

## Por que seria útil

A base de dados abertos da RFB é mensal: um CNPJ aberto depois da referência só aparece no espelho de terceiro, que exige conferência humana. A situação cadastral também pode mudar dentro do mês. Uma API oficial em tempo real resolveria as duas coisas com natureza `OFICIAL_API`.

## Caminhos conhecidos (a confirmar com o NTI e a área de contratos)

- **Serpro — Consulta CNPJ** (API comercial do Serpro): contrato com o Serpro e cobrança por consulta, conforme a tabela vigente. Os valores não estão neste documento: confirmar na proposta.
- **Conecta gov.br** (catálogo de APIs do governo federal): o catálogo indica acesso para órgãos da administração pública federal. Para um tribunal de contas municipal, o acesso provavelmente depende de convênio ou acordo de cooperação. Confirmar elegibilidade e custo.

## O que pedir

1. **Instrumento:** contrato (Serpro) ou convênio/adesão (Conecta), com a finalidade descrita: emissão da Certidão de Não Consta como Interessado – PJ pela Coordenadoria Processual.
2. **Base legal (LGPD):** execução de competência legal pelo poder público (art. 7º, III, e art. 23). Validar com o encarregado de dados do TCM-SP. Só o CNPJ é enviado.
3. **Volume estimado:** consultas por mês, a partir das métricas do piloto (`/api/piloto/emissao/metricas`; um lote tem até 500 CNPJs).
4. **Campos necessários** (só estes): razão social, nome fantasia, situação cadastral e data, motivo, data de abertura, natureza jurídica, matriz/filial, município/UF. O QSA **não** é necessário.
5. **Rede:** IP(s) de saída do TCM-SP a liberar no provedor (informar pelo NTI) e o endereço de destino a liberar no proxy/firewall do TCM-SP.
6. **Credenciais:** chave e segredo (OAuth client credentials ou equivalente) entregues por canal seguro e guardados no cofre do NTI. Nunca em `.env` versionado, código, log ou handoff.
7. **Ambiente de homologação** (ou cota de teste) antes da produção.
8. **SLA e limites:** disponibilidade, limite de requisições por segundo e comportamento em indisponibilidade. A emissão é de falha fechada (`RFB_INDISPONIVEL`).
9. **Auditoria:** o que o provedor registra, por quanto tempo, e como o TCM-SP obtém o registro.

## Como ligar depois do contrato (sem mudar a regra)

1. Implementar `ApiOficialRfb.consultar` com a autenticação contratada, devolvendo `natureza: "OFICIAL_API"`.
2. Colocá-la como fonte `local` em `contexto.ts`, ou antes da base local, conforme decisão registrada. A regra `rfb-emissao-1` já trata `OFICIAL_API` como oficial.
3. Novas variáveis no `piloto.env`/manifesto (URL, nome do segredo no cofre) e atualização desta seção e da ADR-025.
