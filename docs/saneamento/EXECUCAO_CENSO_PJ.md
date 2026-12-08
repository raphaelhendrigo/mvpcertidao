# Censo provisorio de cadastros relacionados a pessoas juridicas

O comando `npm run saneamento:censo-pj` percorre `comum.pessoa` por lotes de chave (`cod`) e consulta as extensoes `comum.pessoa_juridica` e `comum.pessoa_fisica`. Os vinculos sao medidos por `etce.interessado_processo`. A execucao usa `executeReadOnlyQuery`, valida a identidade e as permissoes efetivas antes de extrair dados e confere as contagens antes e depois do percurso.

## Saidas locais

Cada execucao cria um diretorio novo em `data/saneamento/<run_id>/`, ignorado pelo Git, sem sobrescrever execucoes existentes. As saidas sao `manifest.json`, `profiling.csv`, `grupos_provisorios.csv`, `membros_grupos.csv`, `revisao_humana.csv`, `excecoes.csv` e `relatorio.md`. Os membros incluem nomes para conferencia restrita; nao incluem CPF nem CNPJ completo. Os hashes de CNPJ usam a funcao versionada `hashCnpj` e o fluxo recusa o segredo placeholder ou menor que 32 caracteres.

## Regras

- Grupo provisorio automatico exige CNPJ completo formalmente valido e identico, nome utilizavel identico pelo normalizador versionado e ausencia de conflito cadastral. A raiz do CNPJ nao e usada.
- CNPJ invalido, nomes divergentes, abreviacoes, nome compartilhado entre CNPJs, vinculos processuais e grupos legados nao autorizam agrupamento automatico. Sao candidatos ou excecoes para revisao.
- Nenhuma decisao e homologada automaticamente. A coluna de decisao humana deve receber `MESMA`, `DISTINTA` ou `INSUFICIENTE`, com revisor, data, fonte e justificativa.
- Nenhum cadastro e alterado na fonte. O processamento nao emite certidoes nem corrige registros institucionais.

## Reprodutibilidade e limites

O manifesto registra fonte, commit, versoes de regra, periodo, consulta, contagens e hashes dos arquivos. A sessao precisa ter SELECT e nao pode ter permissoes ou papeis de escrita. Se a replica mudar durante os lotes, contagens antes/depois podem detectar mudanca de populacao, mas nao substituem um snapshot consistente. Mesmo reconciliada, a saida e provisoria e exige conferencia humana.
