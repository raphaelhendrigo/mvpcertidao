# Resultado real da consolidação integral — 6 de outubro de 2026

O robô materializou, na camada derivada `curated.consolidacao_*` do banco `mvp_certidoes_piloto_real_202609` (instância local `MVPCERTIDOES`), **17 fusões reais** de cadastros empresariais com o mesmo CNPJ completo válido e nome empresarial compatível: 17 grupos, 35 cadastros-membro (16 grupos de 2 e 1 grupo de 3). Os outros 3.282 cadastros ficaram individuais. Todas as 3.299 entidades estão `ATIVO / NAO_CONFERIDO`, versão humana zero. Não houve conferência humana, aprovação nem publicação institucional. A origem `etcm`, o serviço 8081 e a certidão oficial não foram alterados.

Este documento separa três coisas: (1) o algoritmo funciona nas fixtures e no ensaio SQL; (2) ele foi aplicado tecnicamente ao recorte real; (3) a **qualidade** das fusões **não foi validada por pessoas**. CNPJ sintaticamente válido e testes passando não provam correção semântica.

## Execução, fonte e código

| Item | Valor |
|---|---|
| Execução | `56138442-13d5-408f-b812-0477a3bc91fd`, `CONCLUIDA`, checkpoint 3.299/3.299 |
| Escopo | `PJ_ESTABELECIMENTO_ETCM_INTEGRAL_ATUAL` (o run histórico `acaff399-…` segue em `PJ_ALIASES_ULTIMO_RUN`) |
| Regras | `2026.10.06-cnpj-integral-estabelecimento-1`, lotes de 20, `codigoSha256` `3e31cee27b70e91a8b1da1100912a6601218c47394afa01b4a8252f19b4c9b31` |
| Código aplicado | `864d596c2552269f370d14d10ab5008ac6d0ae40` |
| Fonte | recorte `INTPJ-20261006T175835Z-9652640d`, `SQL2022-4/etcm`, `comum.pessoa_juridica` × `comum.pessoa` por `cod_pessoa`, leitura SERIALIZABLE de `17:58:34.795Z` a `17:58:35.057Z` |
| Inventário (SHA-256 do arquivo) | `03cebbb823c178507ccd2160d84a1c17d0c754d0cff16ef2d579aee6b33742b8` |
| Natureza | estado observado na coleta; não é o corte de julho nem prova de réplica atualizada |

Contrato da fonte e política: [FONTE_INTEGRAL.md](FONTE_INTEGRAL.md).

## Resultado agregado (consulta independente no banco)

| Unidade / medida | Resultado |
|---|---:|
| Linhas lidas / PJ elegíveis / indeterminados PJ∩PF excluídos | 3.532 / 3.317 / 215 |
| Entidades / individuais / grupos ≥2 | 3.299 / 3.282 / 17 |
| Membros em grupos fundidos / vínculos ativos | 35 / 3.317 |
| Distribuição de tamanho | 1: 3.282 · 2: 16 · 3: 1 |
| Abstenções de fusão (cadastros em blocos de mesmo CNPJ com nomes incompatíveis) | 272 em 83 blocos |
| CNPJ com dígito verificador inválido (sem chave forte) | 29 |
| Entidades com conflito | 301 (272 + 29) |
| Pares candidatos (mesmo CNPJ válido) / pares possíveis | 4.068 / 5.499.586 |
| Grupos com CNPJ divergente entre membros | 0 |
| Origens com dois vínculos ativos no mesmo escopo / vínculo sem membro | 0 / 0 |
| Não conferidas / com revisão humana | 3.299 / 0 |
| Eventos de histórico do run (todos técnicos) | 3.466 |

Consulta: `agregados-integral-final-20261006.txt` na área restrita. Uma das abstenções é um bloco de 89 cadastros com o mesmo CNPJ e nomes distintos (padrão compatível com unidades que compartilham o CNPJ de um ente); a regra de bloco inteiro não funde nenhum deles. Oito blocos em abstenção contêm subconjuntos de nomes idênticos que a política deliberadamente **não** funde; isso é perda de recall aceita, não erro.

Diagnóstico estrutural dos 17 grupos (contagens, sem julgamento de nomes): 7 com razão social idêntica, 2 diferem só em caixa, 7 em acento/pontuação, 1 dependeu da remoção de sufixo societário; 3 grupos têm membro sem razão social (comparado pelo nome registrado, que coincide com a razão social em todos os registros que têm ambos). Todos os 3.317 CNPJs vieram como 14 dígitos numéricos; não houve perda de zero à esquerda a corrigir.

## Comparação com o run histórico

Os universos não são comparáveis por inteiro: o histórico tem 206 cadastros de um corte de julho pseudonimizado; o atual tem 3.317 cadastros observados hoje. Na única subpopulação comparável (os mesmos 206 `cod_pessoa`, todos encontrados entre as PJ atuais), **nenhum** ficou em grupo fundido; 14 ficaram individuais com conflito e 192 sem conflito. Não somar os dois runs para contar empresas.

## Operação real

O agente anterior aplicou o primeiro lote (checkpoint 20; preflight 35 ms, motor 91 ms, persistência 370 ms), consultou o checkpoint `EXECUTANDO / 20` e retomou os 3.279 restantes (persistência 108.623 ms; `duracaoMs` 109.805 ms, iniciado depois do preflight; RSS 227.028.992 bytes; Node 24.14.1, Xeon Cascadelake, 4 núcleos; uma observação, sem intervalo de confiança). Esta retomada confirmou `CONCLUIDA` por consulta independente. Com o código novo, `--retomar` do mesmo run foi recusado (`CONSOLIDACAO_RETOMADA_MANIFESTO_DIVERGENTE`) e um novo manifesto no mesmo escopo foi recusado (“Reverta a execução anterior…”), sem escrita: os agregados permaneceram idênticos.

## Revisão independente e correções desta rodada

Verificados sem defeito: fonte por contrato e hash de consulta (sem desmascarar hash); chave `cod_pessoa`; exclusão PJ∩PF com campos nulos na própria consulta; CNPJ como texto, original e canônico, validação numérica/alfanumérica; granularidade estabelecimento (raiz comum nunca funde); igualdade exata, sem ponte transitiva; bloco inteiro compatível; plano global antes dos lotes; sobrevivência por data com alternativos preservados; checkpoint na mesma transação do lote; idempotência; reversão lógica bloqueada por revisão humana.

Corrigido no commit `2b774fbd6249…`:

1. **Fusão recusada por pessoa podia voltar em outro corte/escopo.** A proteção dependia só da trava procedural de escopo. Agora `aplicarLote` recusa materializar grupo cujo par de `cod_pessoa` foi separado ou rejeitado por pessoa, decisão vigente (considerando `DESFAZER`), em qualquer escopo. Provas: teste da regra de pares e ensaio SQL `fusao_rejeitada_nao_reaplicada_em_outro_corte_ou_escopo`.
2. **Senha provisória lia dados integrais pela API.** A interface exigia troca, o servidor não. Agora leitura e conferência retornam 403 `TROCA_SENHA_PENDENTE`. Teste de rota.
3. Amostra integral com estratos por motivo e pares fora do blocking; ficha mostra razão social por membro.

Não foram alterados limiares nem a regra de compatibilidade nominal.

## Leitura pelos usuários

Release exclusiva `2b774fbd6249` instalada a partir do SHA remoto (npm ci, build próprio, SBOM, manifesto de 166 arquivos, `arquivosHash` prefixo `f40d9e5471b6c210`). Piloto reiniciado pelos scripts que verificam PID e linha de comando: PID observado 29484, porta 8099; PID 21180 continuou atendendo 8081. Smoke 14/14; rotas de consolidação sem sessão retornam 401 com `no-store`.

Qualquer conta ativa autenticada do piloto, sem senha provisória pendente, lê CNPJ completo, razão social, nome registrado e nomes alternativos em **Consolidação do robô** (selecionar a execução `56138442`). Não exige principal de curadoria. Conferir exige principal ativo e `curadoria.decisao.registrar`. Exportação permanece desligada (`PILOTO_EXPORTACAO_HABILITADA=false`). Prova por conta sintética: teste com sessão real de `AuthService` (visualizador sem principal lê, todas as mutações 403, conta desativada 401, senha provisória 403). Não foram criadas contas no piloto e **não houve navegação autenticada humana** nesta rodada.

Procedimento para o responsável: abrir `http://127.0.0.1:8099`, entrar com a própria conta (trocar a senha provisória se solicitado), abrir **Consolidação do robô**, escolher a execução `56138442 · CONCLUIDA · 3299/3299` e filtrar/buscar por nome ou CNPJ sem pontuação. A busca vai no corpo POST; a auditoria registra a rota sem o termo.

## Amostra para avaliação

Arquivo `amostra-integral-20261006.json` (fora do Git), semente `TCC-20261006-integral-v1`, 60 unidades, rótulos vazios:

| Estrato | População | Selecionados |
|---|---:|---:|
| Grupos fundidos | 17 | 10 |
| Abstenção (mesmo CNPJ, nomes incompatíveis) | 272 | 10 |
| CNPJ inválido | 29 | 10 |
| Individuais sem conflito | 2.981 | 10 |
| Par fora do blocking: mesmo nome normalizado, CNPJ distinto | 21 | 10 |
| Par fora do blocking: mesma raiz, estabelecimento distinto | 407 | 10 |

A amostra antiga (15 entidades) foi preservada. Os 215 indeterminados PJ∩PF não estão na amostra (não materializados). Como os grupos fundidos são só 17, recomenda-se **censo** desse estrato. Precisão, recall, F1, fusões incorretas, fragmentação e tempo humano: **não avaliados**.

## Verificações

`npm run check` (quatro projetos TypeScript, 89 arquivos / 1.453 testes), `lint:bom` (502 arquivos), `lint:ps1` (14 arquivos) e `git diff --cached --check`, todos com saída 0. Ensaio SQL real com rollback obrigatório: 20 provas; agregados idênticos antes e depois. Aviso não fatal de sourcemap de dependência permanece.

## Residual e limites

- O piloto escuta em `0.0.0.0:8099` (configuração pré-existente, igual na release anterior); não há regra de firewall de entrada para 8099. O acesso exige sessão; não foi ampliado para anônimo.
- A conexão rebaixada (sysadmin=0/db_owner=0) ainda lê o laboratório fora da impersonação; a conta dedicada continua pendente conforme `docs/producao/MATRIZ_IDENTIDADES_E_PERMISSOES.md`.
- Cadastros PJ∩PF excluídos podem compartilhar CNPJ com PJ incluídas; a consulta nula esses campos por desenho, então isso não é observável.
- Separar/rejeitar exige principal de curadoria, que ainda não existe no banco real.

Evidências restritas em `C:\Users\20386\certidao\piloto-real\evidencias`: `fonte-integral-20261006.json(.manifesto.json)`, `integral-dry-run-final-*`, `integral-primeiro-lote-*`, `integral-checkpoint-*`, `integral-resultado-*`, `integral-status-retomada-*`, `agregados-integral-independente-*`, `agregados-pos-ensaio-trava-*`, `agregados-integral-final-*`, `comparacao-subpopulacao-206-*`, `ensaio-trava-humana-*`, `integral-reentrada-codigo-novo-*`, `integral-novo-manifesto-mesmo-escopo-*`, `amostra-integral-20261006.*`.
