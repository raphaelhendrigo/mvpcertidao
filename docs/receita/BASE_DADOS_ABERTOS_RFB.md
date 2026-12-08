# Base pública do CNPJ (Receita Federal) em banco próprio

Fonte primária da validação na Receita na emissão por CNPJ (ADR-025), com natureza **OFICIAL_ARQUIVO**.

## Origem

- **Onde baixar (verificado em 07/10/2026):** compartilhamento público da RFB `https://arquivos.receitafederal.gov.br/index.php/s/gn672Ad4CF8N6TK`, pasta `Dados/Cadastros/CNPJ/AAAA-MM/`, acessível por WebDAV em `https://arquivos.receitafederal.gov.br/public.php/webdav/` (usuário = token do compartilhamento, senha vazia).
- **Endereços antigos que deixaram de valer:** `https://dadosabertos.rfb.gov.br/CNPJ/dados_abertos_cnpj/` (sem resposta) e `https://arquivos.receitafederal.gov.br/dados/cnpj/dados_abertos_cnpj/` (404). Se mudar de novo, o baixador aceita `--base` e `--token`; se a rede bloquear, baixe os ZIPs para `C:\Users\20386\certidao\rfb-dados-abertos\AAAA-MM\`, porque o importador aceita a pasta local.
- **Mês carregado:** `2026-09`, publicado pela RFB em 14/09/2026 (o mais recente em 07/10/2026). Manifesto com URL, data de modificação e SHA-256 de cada ZIP: `C:\Users\20386\certidao\rfb-dados-abertos\2026-09\manifesto-download.json` (fora do Git).
- **Layout:** metadados oficiais do CNPJ publicados pela RFB. Os CSV não têm cabeçalho, usam `;` como separador, campos entre aspas e ISO-8859-1. O código está em `scripts/receita/lib/layoutRfb.ts` (versão `rfb-cnpj-dados-abertos-layout-2023`).

## O que é importado (minimização)

| Arquivo | Colunas guardadas | Tabela |
|---|---|---|
| Empresas0–9 | CNPJ básico, razão social (sem o CPF do empresário individual), natureza jurídica | `rfb.empresa` (chave `cnpj_basico`) |
| Estabelecimentos0–9 | CNPJ completo, matriz/filial, nome fantasia, situação, data da situação, motivo, início de atividade, município, UF | `rfb.estabelecimento` (chave `cnpj`) |
| Naturezas, Motivos, Municípios | código, descrição | `rfb.natureza`, `rfb.motivo`, `rfb.municipio` |

**Não** são importados: Sócios/QSA e Simples/MEI (dados de pessoas físicas), CNAE, país, endereço, telefone e e-mail. O CPF que a RFB anexa ao nome do empresário individual (natureza 213-5) é removido, e a contagem fica na evidência.

## Como é importado

`scripts/receita/importar-dados-abertos-cnpj.ts`, em terminal elevado:

- **Streaming:** ZIP lido pelo diretório central (com suporte a Zip64), inflado em blocos e decodificado em latin1, sem extrair para disco. As aspas da RFB podem vir sem escape, então só fecham campo antes de `;` ou do fim de linha. Linha com número de colunas diferente é rejeitada e contada.
- **Ordem da chave:** os arquivos vêm ordenados e com faixas disjuntas. O importador ordena o plano pela primeira chave de cada arquivo e carrega direto na tabela já clusterizada (compressão PAGE, `INSERT ... WITH (TABLOCK)` em lotes OPENJSON de 5.000 linhas). Não há heap intermediária nem reconstrução de índice, o que importa porque o SQL Server Express limita cada banco a 10 GB.
- **Idempotente e retomável por arquivo** (`ctl.arquivo`): arquivo concluído com o mesmo SHA-256 não é relido; com outro SHA, a importação é recusada. Se cair no meio, as linhas parciais daquele arquivo são apagadas e o arquivo é refeito.
- **Reconciliação:** linhas lidas = inseridas + rejeitadas, e inseridas = linhas na tabela para aquele arquivo, contadas por faixa de chave. Qualquer diferença aborta.
- **Troca atômica:** quando todos os arquivos planejados terminam, as tabelas passam de `stage` para `rfb` numa única transação (`ALTER SCHEMA ... TRANSFER`), e `rfb.metadados` recebe o mês de referência.
- **Identidades:** `rfb_leitor` (sem login) tem SELECT só em `rfb`. O login do processo rebaixado do piloto (`--login-leitura`, padrão `TCM\20386`) só tem CONNECT e IMPERSONATE, no mesmo padrão do snapshot-base.

## Rotina mensal

Um comando faz a rotação inteira, com o piloto ligado até a troca (terminal elevado):

```powershell
npx tsx scripts/receita/rotacionar-mes-rfb.ts --mes AAAA-MM --descartar-zips --plano
npx tsx scripts/receita/rotacionar-mes-rfb.ts --mes AAAA-MM --descartar-zips --confirmo rotacionar-AAAA-MM
```

Passos: importar em `rfb_cnpj_AAAAMM` (com preflight) → verificar com a identidade do runtime → conferir que não há operação de outra sessão (se houver, para antes de reiniciar qualquer coisa) → `configurar.mjs --rfb-banco` → `instalar.mjs` (regera o manifesto) → parar → iniciar → status e smoke. O descarte do banco do mês anterior só é oferecido, com o comando pronto:

```powershell
npx tsx scripts/receita/descartar-banco-rfb.ts --banco rfb_cnpj_AAAAMM --confirmo rfb_cnpj_AAAAMM --backup C:\sqlbackup\MVPCERTIDOES\rfb
```

Ele recusa o banco configurado no `piloto.env` e o fixado no manifesto em execução. Os passos isolados continuam valendo (baixar, importar e `configurar.mjs --rfb-banco`). Para ensaiar, use `--apenas Empresas1.zip`: importa um arquivo, não publica, e a execução completa aproveita o que foi feito.

## Capacidade (preflight, descarte de ZIPs e log)

- **Preflight** no baixador e no importador: recusa se o disco não comportar dados + log + ZIPs que ficarão no disco + 20%, ou se o banco estimado passar de 95% dos 10 GB do Express. A mensagem diz quanto falta e o que pode ser liberado (ZIPs de meses anteriores, bancos fora de uso, releases antigas, hibernação). Valores medidos em 2026-09: fator de 1,08 entre ZIPs e dados e log de 1,0 GB. Só o cálculo: `--so-preflight`.
- **Baixa, importa e descarta** (`--baixar --descartar-zip-apos-importar`): por arquivo, baixa, confere o SHA-256, importa, reconcilia e só então apaga o ZIP. O manifesto guarda URL, tamanho e SHA-256 para auditoria e novo download. O pico de disco cai de cerca de 14 GB (todos os ZIPs + banco) para o maior ZIP (2,24 GB) + banco. A ordem de carga segue a ordem de chave do mês anterior (evidência da última importação).
- **Log**: depois de publicar, o importador reduz o log (recuperação SIMPLE, `CHECKPOINT` + `SHRINKFILE` para 256 MB). Para um banco já carregado: `npx tsx scripts/receita/reduzir-log-rfb.ts --banco rfb_cnpj_AAAAMM --confirmo rfb_cnpj_AAAAMM` (em 07/10/2026: 968 MB → 264 MB em `rfb_cnpj_202609`).
- **ZIPs de um mês já publicado**: `npx tsx scripts/receita/remover-zips-conferidos.ts --mes AAAA-MM` mostra o plano; com `--confirmo remover-zips-AAAA-MM`, apaga só se o SHA-256 local, o do manifesto e o do banco (`ctl.arquivo` CONCLUIDO) coincidirem e o mês estiver publicado.

Inventário completo: [CAPACIDADE.md](../infra/CAPACIDADE.md).

## Correção de 08/10/2026: consulta com dois parâmetros

Até a release `741d010dc734`, a consulta de um CNPJ **existente** na base local falhava: o driver ODBC declara internamente `@p1, @p2…`, e o parâmetro `p1` da aplicação colidia ("variável @p1 já declarada"). O pedido caía no espelho de terceiro (falha segura, com comprovante exigido). Não houve pedido real nesse período. A verificação passou a consultar também um CNPJ existente da própria base (sem imprimi-lo) e espera `ENCONTRADO`.

## Tamanho, tempo e reconciliação do mês 2026-09

Execução real em 07/10/2026, na estação com SQL Server 2022 Express. Evidências fora do Git: `../piloto-real/evidencias/rfb/importacao-rfb_cnpj_202609-20261007T153602.json` e `verificacao-runtime-rfb_cnpj_202609.txt`.

| Medida | Valor |
|---|---|
| ZIPs usados (23) | 6,76 GB; download de 26 min (cerca de 4 a 5 MB/s) |
| Empresas | 70.085.592 linhas (Empresas0 com 29.631.852; Empresas1 a 9 com 4.494.860 cada) |
| Estabelecimentos | 73.366.140 linhas (Estabelecimentos0 com 30.585.236 lidas) |
| Domínios | 91 naturezas, 63 motivos, 5.572 municípios |
| Linhas rejeitadas (colunas divergentes) | 14, contadas na reconciliação (lidas = inseridas + rejeitadas em todos os arquivos) |
| CPF removido do nome do empresário individual | 18.771.495 razões sociais (5.561 no ensaio e 18.765.934 na carga) |
| Ordem da chave | 0 arquivos fora da ordem global |
| Duplicidade de chave | 1 `cnpj_basico` repetido em Empresas, vindo da própria RFB. O índice não é único e a consulta lê uma linha |
| Tamanho do banco | 7,26 GB de dados (Express: 10 GB) e log de cerca de 1 GB |
| Disco | 14,9 GB livres antes da carga e 7,65 GB depois (ZIPs mantidos) |
| Tempo | Ensaio com Empresas1: 103 s para 4,49 milhões de linhas. Carga completa: 2 h 37 min (Empresas a cerca de 40 mil linhas/s; Estabelecimentos de 7 a 20 mil linhas/s, caindo com o tamanho do índice) |
| Verificação com a identidade do runtime | Publicação 2026-09 `OFICIAL_ARQUIVO`; contagens conferem; consulta de CNPJ sintético = `NAO_ENCONTRADO`; leitura fora do esquema `rfb` recusada. Refeita em 08/10/2026 com a correção dos parâmetros: CNPJ existente = `ENCONTRADO`, com estabelecimentos da mesma raiz |

Verificar de novo, como o runtime:

```powershell
powershell -NoProfile -File scripts/piloto-real/rebaixado.ps1 -Comando "npx tsx scripts/receita/verificar-base-local.ts --banco rfb_cnpj_AAAAMM" -Saida ../piloto-real/evidencias/rfb/verificacao-AAAAMM.txt
```

Os ZIPs ocupam 6,8 GB. Depois de conferido o SHA-256 no manifesto, podem ser apagados se o espaço apertar; a importação aceita baixá-los de novo.
