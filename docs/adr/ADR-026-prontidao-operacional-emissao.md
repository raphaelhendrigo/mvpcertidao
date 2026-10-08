# ADR-026 — Prontidão operacional da emissão: frescor, verificação estruturada, capacidade e métricas

Data: 2026-10-07/08. Estado: aceita e aplicada somente ao piloto isolado (8099, banco `mvp_certidoes_piloto_real_202609`). Migrations 0014 e 0015 (aditivas). Complementa a ADR-025.

## Contexto

A emissão por CNPJ (ADR-025) subiu em 07/10/2026 com três fragilidades operacionais:

1. a cópia do eTCM que alimenta o recorte está parada em 23/06/2026, e a conferência do período posterior era só um item de checklist, sem registro do que foi pesquisado;
2. o disco não comporta o mês seguinte da base da RFB, e o SQL Server Express limita cada banco a 10 GB;
3. não havia medida do que a ADR-025 exige antes de discutir emissão sem conferência.

## Decisão

1. **Frescor visível.** Faixa permanente "Dados do eTCM até DD/MM/AAAA (N dias)" na emissão e na conferência (verde até 7 dias, amarela acima de 7, vermelha acima de 30). O servidor registra a idade ao iniciar, sem recusar a partida, e grava um arquivo de estado lido pelo `status.mjs`. Um diagnóstico somente leitura mede a réplica (`diagnosticar-frescor-etcm.ts`); `emissao.ts --verificar-frescor` registra a medição e diz se vale recoletar.
2. **Verificação do trecho descoberto como evidência estruturada.** Sempre que há trecho descoberto acima da tolerância, emitir exige um formulário: data e hora da consulta na produção, critérios usados, período (do dia seguinte ao corte até o dia do pedido) e resultado, com a quantidade de processos quando houver. O número do processo não é pedido nem gravado. "Nenhum processo" exige pelo menos a raiz e a razão social, e o nome fantasia quando a Receita registra um. A minuta registra quem verificou e quando.
3. **Processo na produção não emite.** O resultado "processo(s) encontrado(s)" leva o pedido a `NAO_EMITIR_POR_CONFERENCIA_PRODUCAO`. A troca do recorte reavalia o pedido; só um recorte que mostre o processo o encerra como "consta". Recusa e processo na produção são decisões humanas e não são desfeitas pela máquina.
4. **Anexo opcional** da verificação (PDF ou imagem), em pasta restrita fora do Git e do banco, com SHA-256 registrado, tipo conferido pelo conteúdo e leitura só pela capacidade de conferência.
5. **Troca do recorte reavalia** os pedidos não emitidos e marca os que mudaram de desfecho (evento `REAVALIACAO`, motivo `RECORTE`). Roda no próprio servidor, a cada 10 minutos e na partida; o projeto continua sem tarefa agendada e sem serviço Windows.
6. **Capacidade com preflight.** Baixador e importador recusam a execução sem espaço (dados + log + ZIPs + 20%) ou acima de 95% do limite do Express, dizendo quanto falta e o que pode ser liberado. Modo "baixa, importa e descarta" por arquivo. Redução do log depois da carga. Rotação mensal em um comando, com o piloto ligado até a troca e parada se houver operação de outra sessão. Descarte de ZIPs e do banco anterior só com `--confirmo`.
7. **Métricas.** Painel "Indicadores da emissão" (só contagens) e simulação sem efeito colateral sobre amostra reprodutível da base RFB local.
8. **Candidatos explicados, regra de redução só proposta.** Cada candidato mostra campo, termos em comum e nível de evidência, agrupado por cadastro e ordenado (regra `2026.10.07-evidencia-1`). A ordem nunca tira candidato. O filtro de termos genéricos existe, **desligado** (`EMISSAO_AMPLIADA_FILTRO_GENERICOS=false`), porque reduzir candidatos pode tornar um pedido emissível; ligar depende da CP.

## Segurança feita na mesma fatia

- Prazo da senha provisória (72 h, configurável), sem bloqueio retroativo (ver ADR-024).
- `robo` e `admin_tecnico` revogados de raphael, ramon e marcelo pelo `revogarCompetencia` auditado.
- `PILOTO_IPS_PERMITIDOS` disponível e vazio; o bind `0.0.0.0:8099` não mudou (decisão do responsável).
- `releases.json` registra a anterior só quando a release nova sobe.

## Defeitos achados pelos ensaios e corrigidos

- Colunas `estado` e `decisao` curtas para os valores da 0014 (ensaio SQL real) → migration 0015.
- Consulta da base RFB local com dois parâmetros falhava ("@p1 já declarado"); CNPJ existente caía no espelho (simulação) → parâmetros renomeados; a verificação da base passou a consultar um CNPJ existente.
- CLIs do piloto dependiam do `.env` do diretório para confiar no certificado da instância local → valores do `piloto.env` fixados nos CLIs.
- Teste de propriedade do ensaio de atos humanos lançava `TypeError` sem entidades ativas (intermitente, latente antes) → passa a ser recusa.

## Como desligar ou reverter

- Formulário e estado novo: não há chave de desligar sem código; a volta é a release anterior (`releases.json`), com o `piloto.env` de antes (`piloto.env.antes-p5-20261007`). As migrations 0014 e 0015 são aditivas.
- Anexos: `EMISSAO_ANEXOS_DIR=` (vazio) desliga; as rotas respondem 503.
- Lista de IPs: `PILOTO_IPS_PERMITIDOS=` (vazio).
- Prazo da senha: aumentar `SENHA_PROVISORIA_VALIDADE_HORAS` (até 720) ou redefinir pelo CLI de bootstrap.
