# Operação da emissão por CNPJ no piloto (ADR-025)

Tela: **Emitir certidão por CNPJ** no menu do piloto (http://127.0.0.1:8099). É preciso ter entrado com a própria conta, já com a senha provisória trocada, e o perfil `curador_pleno`. Todo documento sai como **MINUTA**, sujeita a conferência e assinatura da Coordenadoria Processual. A verificação responde "minuta, não certidão".

## Um CNPJ

1. Aba **Consultar CNPJ**: digite o CNPJ, numérico ou alfanumérico, com ou sem máscara, e clique em **Consultar**. CNPJ com dígito verificador errado é recusado na hora, sem consulta externa.
2. Leia a ficha:
   - **Receita Federal**: fonte e natureza. "Base oficial (dados abertos da RFB)" mostra o mês de referência; "Espelho de terceiro" **não** é consulta oficial e exige comprovante. Também aparecem situação e data, razão social, nome fantasia e data de abertura.
   - **eTCM**: base com registros até a data de corte, trecho descoberto (dias), **N cadastro(s) pela raiz**, **N candidato(s) por nome** e processos aplicáveis.
   - **Cobertura**: o que foi e o que não foi pesquisado (ex.: Texto no Arquivo).
3. O que fazer em cada desfecho:

| Desfecho | O que significa | O que exige |
|---|---|---|
| Não emitir — consta processo | Há processo de controle externo com a requerente (raiz ou cadastro vinculado) como interessada. | Nada a emitir. |
| Emitir (cadastro localizado) | Cadastro pela raiz, sem processo aplicável. | Conferência (no piloto) por outra pessoa. |
| Elegível com conferência | Receita confirma; 0 cadastros pela raiz; 0 candidatos por nome. | Conferência por outra pessoa, com o checklist. |
| Abster — saneamento | Cadastros candidatos (sem CNPJ, CNPJ inválido, outro CNPJ, grupo). | Um revisor decide o caso; o pedido é reavaliado sozinho. |
| Abster | Política ou base não permitem concluir. | Revisão humana. |
| Situação não ativa na Receita | Baixada, inapta, suspensa ou nula. | Não emite; regra definitiva pendente com a CP. |
| CNPJ não encontrado na Receita | Digitação ou CNPJ inexistente. | Conferir a digitação. |
| Receita indisponível | Base local e espelho fora do ar. | Tentar mais tarde (falha fechada). |

4. **Conferência** (aba **Pedidos e conferência**, filtro "Aguardando conferência", **Abrir**):
   - Faça cada verificação e marque o item correspondente.
   - **Verificação do trecho descoberto** (formulário obrigatório sempre que a faixa mostra trecho descoberto acima da tolerância): consulte o **eTCM de produção** no período posterior à data de corte e preencha:
     - data e hora da consulta;
     - critérios usados: raiz do CNPJ, razão social e nome fantasia (para "nenhum processo", marque pelo menos a raiz e a razão social, e o nome fantasia quando a Receita registra um);
     - período verificado, do dia seguinte à data de corte até o dia do pedido (o formulário já vem preenchido assim);
     - resultado: **nenhum processo** ou **processo(s) encontrado(s)**, com a quantidade. Nunca informe o número do processo.
     - Opcional: o comprovante (PDF ou imagem da tela, até 5 MB). Ele fica numa pasta restrita fora do Git e do banco, com SHA-256 registrado, e só quem confere abre.
   - Escreva a justificativa (10 caracteres ou mais) e escolha:
     - **Conferir e emitir minuta**: exige o checklist completo e, com trecho descoberto, o formulário com "nenhum processo". A minuta registra quem verificou, quando, o período e os critérios.
     - **Não emitir: processo na produção**: exige o formulário com "processo(s) encontrado(s)". O pedido vai para `NAO_EMITIR_POR_CONFERENCIA_PRODUCAO`, sem minuta, e é reavaliado sozinho quando o recorte do eTCM for atualizado. Se o recorte novo mostrar o processo, ele passa a "consta processo".
     - **Recusar**: escolha o motivo (dados da Receita divergentes, cadastro no eTCM não confere, cobertura insuficiente ou outro). O motivo alimenta os indicadores.
   - Quem solicitou não confere a própria emissão quando há dois ou mais conferentes ativos.
   - O servidor confere tudo de novo: sem o formulário, a resposta é `VERIFICACAO_TRECHO_INCOMPLETA`.
5. Com a minuta emitida, aparecem o número (`MINUTA-AAAA-NNNNNN`), a validade de 30 dias, o código de verificação e o link **Baixar PDF da minuta**.

## Lote (até 500 CNPJs)

1. Aba **Lotes**: cole os CNPJs (um por linha, com ou sem máscara) ou envie um CSV/TXT e clique em **Processar lote**. Duplicados e inválidos são contados e listados mascarados.
2. Abra o lote. O processamento é persistente e continua depois de um reinício do piloto. Acompanhe as contagens por desfecho.
3. Para emitir em massa:
   - selecione os pedidos "aguardando conferência" e marque os itens do checklist que você conferiu para **todos**;
   - escreva a justificativa e digite `EMITIR N` (N = quantidade selecionada).
   Pedido cujo checklist exige item não marcado não é emitido e aparece no resultado.
   **Enquanto houver trecho descoberto**, cada pedido precisa do próprio formulário de verificação (CNPJ, razão social e período são de cada um). A emissão em massa recusa esses pedidos com `VERIFICACAO_TRECHO_INCOMPLETA`; confira-os um a um pela ficha.
4. Downloads: **Relatório CSV/XLSX** (contagens e CNPJ mascarado; a lista completa fica só na tela) e **ZIP das minutas emitidas**.

## Faixa de frescor e indicadores

- No topo da tela de emissão (inclusive na ficha de conferência) fica a faixa **"Dados do eTCM até DD/MM/AAAA (N dias)"**: verde até 7 dias, amarela acima de 7, vermelha acima de 30. Abaixo dela aparece a última medição da réplica e se vale recoletar o recorte.
- Aba **Indicadores** (só contagens): pedidos por desfecho e por dia, fila de conferência e idade do mais antigo, recusas e motivo, verificações com processo na produção, casos de saneamento abertos, decididos e desfeitos, tempo do pedido até a minuta (p50/p95), uso do espelho, idade do recorte e mês da RFB. São as medidas que a ADR-025 exige antes de discutir emissão sem conferência.
- Na ficha do caso de saneamento, cada candidato mostra por que foi encontrado (fonte × campo do cadastro e termos em comum), o nível de evidência e os processos aplicáveis com as datas do primeiro e do último, sem número de processo. A ordem segue a evidência (regra `2026.10.07-evidencia-1`) e nunca tira candidato.

## Saneamento originado de certidão

Tela **Consolidação do robô** → aba **Casos originados de pedido de certidão**. Para cada cadastro candidato:

- **Vincular**: é a mesma pessoa jurídica. O cadastro passa a contar na busca pela raiz: com processo, o desfecho vira "não emitir"; sem processo, "emitir" com conferência.
- **Não é a mesma**: o candidato sai da busca ampliada daquele CNPJ (memória negativa). Sem candidatos restantes, o desfecho vira "elegível com conferência".
- **Desfazer / Refazer**: pilha por cadastro. Justificativa obrigatória.

A decisão reavalia automaticamente os pedidos parados em saneamento daquela raiz.

## Operador (comandos em uma linha)

Os comandos rebaixados abaixo rodam no worktree da emissão: use sempre `-Diretorio C:\Users\20386\certidao\mvp-emissao` (sem ele, o `rebaixado.ps1` executa no checkout principal, com o código dele).

Frescor da réplica (somente leitura) e registro da medição, que diz se vale recoletar:

```powershell
node --env-file=../mvp-certidoes-etcm/.env --import tsx scripts/piloto-real/diagnosticar-frescor-etcm.ts --saida ../piloto-real/evidencias/frescor-etcm-AAAAMMDD.json
powershell -NoProfile -File scripts/piloto-real/rebaixado.ps1 -Diretorio C:\Users\20386\certidao\mvp-emissao -Comando "npx tsx scripts/piloto-real/emissao.ts --verificar-frescor ../piloto-real/evidencias/frescor-etcm-AAAAMMDD.json" -Saida ../piloto-real/evidencias/verificar-frescor-AAAAMMDD.txt
```

Simulação sem efeito colateral (amostra da base RFB local, sem espelho; saída agregada e tabelas LaTeX fora do Git):

```powershell
powershell -NoProfile -File scripts/piloto-real/rebaixado.ps1 -Diretorio C:\Users\20386\certidao\mvp-emissao -TimeoutSeg 3600 -Comando "npx tsx scripts/piloto-real/emissao.ts --simular --amostra 2000 --semente SIM-EMISSAO-AAAAMMDD-v1" -Saida ../piloto-real/evidencias/simulacao-emissao-console.txt
```

Quando o recorte é trocado com o piloto no ar, o servidor reavalia em até 10 minutos os pedidos não emitidos do recorte antigo (evento `REAVALIACAO`, motivo `RECORTE`), sem desfazer recusa nem processo achado na produção.

Recorte do eTCM. A coleta é somente leitura, usa o `.env` do checkout principal e roda no worktree:

```powershell
node --env-file=../mvp-certidoes-etcm/.env --import tsx scripts/piloto-real/coletar-fonte-emissao.ts --saida ../piloto-real/evidencias/fonte-emissao-AAAAMMDD.json
```

Carga do recorte, em processo rebaixado. Mantém o anterior até o novo estar reconciliado, e só então o substitui:

```powershell
powershell -NoProfile -File scripts/piloto-real/rebaixado.ps1 -Comando "npx tsx scripts/piloto-real/emissao.ts --carregar-fonte ../piloto-real/evidencias/fonte-emissao-AAAAMMDD.json --confirmo mvp_certidoes_piloto_real_202609" -Saida ../piloto-real/evidencias/emissao-carga-AAAAMMDD.txt
```

Status e ensaio sintético (transação sempre desfeita; confere resíduo zero):

```powershell
powershell -NoProfile -File scripts/piloto-real/rebaixado.ps1 -Comando "npx tsx scripts/piloto-real/emissao.ts --status" -Saida ../piloto-real/evidencias/emissao-status.txt
powershell -NoProfile -File scripts/piloto-real/rebaixado.ps1 -Comando "npx tsx scripts/piloto-real/emissao.ts --ensaio" -Saida ../piloto-real/evidencias/emissao-ensaio.txt
```

Base mensal da Receita (terminal elevado). Detalhes em [BASE_DADOS_ABERTOS_RFB.md](../receita/BASE_DADOS_ABERTOS_RFB.md):

```powershell
npx tsx scripts/receita/baixar-dados-abertos-cnpj.ts --mes AAAA-MM --pasta C:\Users\20386\certidao\rfb-dados-abertos\AAAA-MM
npx tsx scripts/receita/importar-dados-abertos-cnpj.ts --mes AAAA-MM --pasta C:\Users\20386\certidao\rfb-dados-abertos\AAAA-MM --confirmo rfb_cnpj_AAAAMM
```

Trocar o mês em uso: `node scripts/piloto-real/release/configurar.mjs --rfb-banco rfb_cnpj_AAAAMM`, depois a release e o reinício pelo procedimento normal.

Migrations da emissão (0013, 0014 e 0015, já aplicadas no piloto): terminal elevado, piloto parado e backup pareado antes. O CLI aceita só essas e recusa base com outra migration pendente:

```powershell
npx tsx scripts/piloto-real/emissao.ts --migrar --confirmo mvp_certidoes_piloto_real_202609
```

## O que não fazer

- Não ligar `CERTIDAO_VALIDADE_OFICIAL` nem `EMISSAO_SEM_CADASTRO_AUTOMATICA`. O manifesto do piloto recusa a partida.
- Não emitir pela rota pública e não mexer no 8081.
- Não usar decisão de saneamento da tela como rótulo científico: o protocolo cego continua valendo.
- Não reiniciar uma release antiga com o `piloto.env` novo: o código antigo não aceita a política nova. Para voltar, restaure antes o `piloto.env` salvo (`piloto.env.antes-emissao-*`).
