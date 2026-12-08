# Resultado real da consolidação — 6 de outubro de 2026

O robô materializou 206 entidades individuais e 206 vínculos ativos em `curated.consolidacao_*`, banco `mvp_certidoes_piloto_real_202609`, instância local `MVPCERTIDOES`. Todas estão `ATIVO / NAO_CONFERIDO`, versão humana zero. Não houve fusão automática, aprovação humana nem publicação institucional. O mecanismo de fusão por identificador individual completo ainda exige evolução e uma fonte que contenha esse identificador; esta entrega comprova materialização conservadora e conferência posterior.

Código aplicado e release: `a655a1ef552ecf911b4457a7476df790fb3b67c0`, branch `feat/saneamento-assistido-curadoria`. Execução: `acaff399-2186-4c02-b450-db2e3bfa09db`, estado `CONCLUIDA`, checkpoint 206/206. Regras: `2026.10.06-pj-snapshot-conservador-1`. Manifesto: política conservadora, lotes de 20, código SHA-256 `c4b7376ab511dc1f13c7fb6ca6ae43219fb8182a1e4afe3dad6f4cc363d1baa2`.

Fonte: snapshot congelado `SNAPREAL-20260923-F4002A2B`, banco `mvp_certidoes_snapshot_real_20260923`, corte `2026-07-14T16:20:01.193Z`, coleta efetiva `2026-09-23T11:41:02.570Z`. O corte tinha 84 dias: os resultados não representam dados atuais. Inventário aplicável SHA-256 `39daa4fa74e3ad21b0c02ccafcacf1cd890fe269f8531d93cabcc0fada617141`. Escopo: aliases do último run concluído, sem limite da amostra antiga de 24 casos.

| Unidade / medida | Resultado |
|---|---:|
| Linhas lidas / cadastros distintos no último run | 452 / 452 |
| Elegíveis / excluídos | 206 / 246 |
| Motivo de todas as exclusões | possível PF migrada, fora do recorte PJ |
| Entidades individuais / grupos fundidos | 206 / 0 |
| Vínculos ativos / resultados não conferidos | 206 / 206 |
| Abstenções de fusão | 206 |
| Pares candidatos únicos / pares possíveis | 7 / 21.115 |
| Entidades com conflito | 5 |
| Prévias nominais alteradas adicionalmente | 0 |
| Execuções persistidas / eventos técnicos de histórico | 1 / 219 |
| Eventos humanos / publicações | 0 / 0 |

A fonte traz pseudônimos de blocos, máscaras e nomes truncados; não contém CNPJ completo por cadastro nem razão social completa. Coincidência do bloco legado ou do hash nominal produz candidato, sem comprovar identidade. A normalização foi aplicada ao atributo parcial preservando o original; as prévias já estavam normalizadas, portanto nenhuma alteração adicional foi observada. Não se revalidaram dígitos de CNPJ a partir de máscara/hash.

Operação real: primeiro apply terminou em checkpoint 20; consulta independente confirmou `EXECUTANDO / 20`; retomada materializou os 186 restantes; repetição da execução concluída não emitiu lotes nem duplicou resultados. Consulta agregada final: uma execução concluída, 206 entidades, 206 vínculos, 219 eventos, todos técnicos. Reconciliação bidirecional das sete tabelas copiadas: 4.164 linhas, zero diferenças; snapshot ONLINE e READ_ONLY. Os 24 casos e 24 propostas antigos foram preservados, com zero decisões, principais e publicações.

Tempos observados, sem benchmark ou comparação causal: primeiro lote, preflight 414 ms, leitura 53 ms, motor 6 ms, persistência 250 ms; retomada dos 186 restantes, 399/50/5/1.435 ms; reentrada concluída, 369/59/4/34 ms. O campo `duracaoMs` começa **depois** do preflight: 569/1.835/354 ms, incluindo Git e processamento; não somá-lo às fases nem chamá-lo de tempo total de startup. Ambiente: Node 24.14.1, Windows, Xeon Cascadelake, quatro núcleos; RSS observado na retomada 123.731.968 bytes. Uma observação por fase, sem intervalo de confiança.

Amostra técnica congelada fora do Git: 15 entidades, dois estratos (cinco com conflito, dez selecionadas entre 201 sem conflito), semente `TCC-20261006-v1`, versões registradas e rótulos vazios. Não inclui as exclusões nem uma amostra de pares externos ao blocking; avaliação dessas unidades exige desenho adicional. Precisão, recall, F1, fusões incorretas, fragmentação e tempo humano **não avaliados**. As 714 revisões históricas não foram convertidas em verdade de referência.

Verificações atuais: `npm run check`, exit 0, quatro projetos TypeScript, 88 arquivos / 1.438 testes; `lint:bom`, 494 arquivos sem BOM; `lint:ps1`, 14 arquivos sem problemas; `git diff --cached --check`, exit 0. Ensaio SQL real, exit 0: 13 provas sintéticas com rollback obrigatório, incluindo concorrência entre execuções, idempotência de lote, checkpoint, edição, separação, rejeição, desfazimento, cancelamento e proteção de revisão humana. Falhas encontradas e corrigidas antes da entrega: palavra SQL reservada `checkpoint`, UUID ODBC em maiúsculas e trust Git específico do checkout rebaixado. Aviso não fatal de sourcemap ausente em dependência TypeScript permaneceu; a suíte terminou com sucesso. Não foram executados reset, restauração sobre banco vivo, indisponibilidade do serviço antigo ou avaliação por pessoas reais.

Consulta local: `http://127.0.0.1:8099`, entrar com a própria conta e abrir **Consolidação do robô**. Perfis técnicos podem ler; conferir exige principal ativo e capacidade `curadoria.decisao.registrar`, atribuídos pelo fluxo existente de Usuários. O banco real ainda não tem principais de curadoria; não foram criadas contas fictícias. Confirmar/corrigir/separar/rejeitar/desfazer exige motivo e versão atual. Separação de grupo gera sucessores mantendo os vínculos; desfazimento recompõe o estado anterior se não houver alterações humanas dependentes. Esta política real só produziu indivíduos: não há fusão real para separar nesta execução.

Retomada e reversão: comandos em [OPERACAO_CONSOLIDACAO.md](OPERACAO_CONSOLIDACAO.md). Para este run, usar `--retomar --run acaff399-2186-4c02-b450-db2e3bfa09db`; a identidade do manifesto é preservada em commits apenas documentais. Reversão técnica é lógica, exige alvo/run/motivo explícitos e recusa apagar revisão humana posterior. Não restaurar banco para corrigir cadastro.

Evidências operacionais restritas: `C:\Users\20386\certidao\piloto-real\evidencias`, arquivos `consolidacao-primeiro-lote-20261006.*`, `consolidacao-checkpoint-20261006.txt`, `consolidacao-resultado-20261006.*`, `consolidacao-idempotencia-20261006.*`, `agregados-consolidacao-20261006.json`, `amostra-consolidacao-20261006.json`, `ensaio-final-20261006.txt` e `reconciliacao-pos-consolidacao-20261006.json`. Backups/SQLite/credenciais/cadastros não foram enviados ao Git.

Residual medido: conexão rebaixada sysadmin=0/db_owner=0 ainda lê laboratório fora da impersonação; contexto efetivo `piloto_runtime` db_owner=0/CONTROL=0 não lê laboratório. A menor intervenção institucional é uma conta de conexão dedicada com grants exatos conforme o pacote existente em `docs/producao/MATRIZ_IDENTIDADES_E_PERMISSOES.md`, sem alterar por conta própria a política da instância. Matching por CNPJ completo requer acesso adicional autorizado e implementação específica. Para o TCC, o próximo passo imediato é provisionar contas próprias pelo fluxo existente e coletar avaliação independente segundo [AVALIACAO_TCC.md](AVALIACAO_TCC.md), preservando a amostra de teste.

Release `a655a1ef552e` instalada a partir do SHA remoto: npm ci e build próprio com saída 0, SBOM CycloneDX e manifesto de 164 arquivos (`arquivosHash` prefixo `38260eaa66f21267`). Piloto reiniciado pelos scripts que verificam proprietário e linha de comando: PID observado 25304, porta 8099, release confirmada no runtime, início `2026-10-06T17:35:01.855Z`. O processo 21180 continuou atendendo 8081. Smoke HTTP 14/14; emissão pública recusada e no-store preservado; novas rotas de execução/listagem retornaram 401 sem sessão. Build e testes de API passaram; navegação autenticada e conferência por pessoas reais ainda não executadas. Commits documentais posteriores não alteram o código desta release.
