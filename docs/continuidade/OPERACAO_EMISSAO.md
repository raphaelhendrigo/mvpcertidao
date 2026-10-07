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
   - Faça cada verificação e marque o item correspondente. Se houver trecho descoberto, confira no **eTCM de produção**, pelo CNPJ (raiz) e pela razão social/nome fantasia, o período posterior à data de corte.
   - Escreva a justificativa (10 caracteres ou mais) e clique em **Conferir e emitir minuta**, ou em **Recusar**.
   - Quem solicitou não confere a própria emissão quando há dois ou mais conferentes ativos.
5. Com a minuta emitida, aparecem o número (`MINUTA-AAAA-NNNNNN`), a validade de 30 dias, o código de verificação e o link **Baixar PDF da minuta**.

## Lote (até 500 CNPJs)

1. Aba **Lotes**: cole os CNPJs (um por linha, com ou sem máscara) ou envie um CSV/TXT e clique em **Processar lote**. Duplicados e inválidos são contados e listados mascarados.
2. Abra o lote. O processamento é persistente e continua depois de um reinício do piloto. Acompanhe as contagens por desfecho.
3. Para emitir em massa:
   - selecione os pedidos "aguardando conferência" e marque os itens do checklist que você conferiu para **todos**;
   - escreva a justificativa e digite `EMITIR N` (N = quantidade selecionada).
   Pedido cujo checklist exige item não marcado não é emitido e aparece no resultado.
4. Downloads: **Relatório CSV/XLSX** (contagens e CNPJ mascarado; a lista completa fica só na tela) e **ZIP das minutas emitidas**.

## Saneamento originado de certidão

Tela **Consolidação do robô** → aba **Casos originados de pedido de certidão**. Para cada cadastro candidato:

- **Vincular**: é a mesma pessoa jurídica. O cadastro passa a contar na busca pela raiz: com processo, o desfecho vira "não emitir"; sem processo, "emitir" com conferência.
- **Não é a mesma**: o candidato sai da busca ampliada daquele CNPJ (memória negativa). Sem candidatos restantes, o desfecho vira "elegível com conferência".
- **Desfazer / Refazer**: pilha por cadastro. Justificativa obrigatória.

A decisão reavalia automaticamente os pedidos parados em saneamento daquela raiz.

## Operador (comandos em uma linha)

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

Migration 0013, uma vez só: terminal elevado, piloto parado e backup pareado antes. O CLI aceita só a 0013 e recusa base com outra migration pendente:

```powershell
npx tsx scripts/piloto-real/emissao.ts --migrar --confirmo mvp_certidoes_piloto_real_202609
```

## O que não fazer

- Não ligar `CERTIDAO_VALIDADE_OFICIAL` nem `EMISSAO_SEM_CADASTRO_AUTOMATICA`. O manifesto do piloto recusa a partida.
- Não emitir pela rota pública e não mexer no 8081.
- Não usar decisão de saneamento da tela como rótulo científico: o protocolo cego continua valendo.
- Não reiniciar uma release antiga com o `piloto.env` novo: o código antigo não aceita a política nova. Para voltar, restaure antes o `piloto.env` salvo (`piloto.env.antes-emissao-*`).
