# Incidente interno — empacotamento inseguro do projeto (2026-07-25)

> **Registro interno.** Nenhum valor de segredo foi lido, copiado ou reproduzido
> na elaboração deste documento. A classificação abaixo é feita por **nome de
> variável e de artefato**, nunca por conteúdo.

## 1. Classificação

| Campo | Valor |
|---|---|
| **Tipo** | Exposição potencial de segredos e de dados locais por **empacotamento** |
| **Data do registro** | 2026-07-25 |
| **Origem** | Compartilhamento do projeto em arquivo ZIP |
| **Vetor** | Cópia recursiva do diretório de trabalho, incluindo artefatos ignorados pelo Git |
| **Severidade** | **Alta** para segredos de aplicação; **média** para dados locais (pseudonimizados) |
| **Vazamento por Git?** | **Não.** `.env`, `data/`, `logs/` e `node_modules/` estão corretamente ignorados |
| **Base institucional `etcm` afetada?** | **Não.** Nenhuma cópia da base institucional integra o pacote |

## 2. O que ocorreu

O projeto foi compartilhado como ZIP gerado a partir do **diretório de trabalho**,
e não a partir do conteúdo versionado. Um ZIP de diretório inclui tudo o que está
em disco — inclusive o que o `.gitignore` protege. Foram incluídos:

- `.env` (segredos de aplicação);
- `data/app.sqlite` (banco local do MVP);
- `data/backup/` (cópias do banco local);
- `logs/`;
- `.git/` (histórico completo, incluindo commits locais não enviados);
- `node_modules/`;
- PDFs e artefatos locais.

**O controle que falhou não foi o `.gitignore`** — ele funcionou. Faltava um
procedimento de empacotamento que respeitasse esse mesmo limite.

## 3. Artefatos classificados como POTENCIALMENTE EXPOSTOS

| Artefato | Natureza | Consequência se conhecido por terceiro |
|---|---|---|
| `SESSION_SECRET` | Chave de assinatura de cookie de sessão | Forjar cookie de sessão válido e se passar por usuário autenticado |
| `ADMIN_INITIAL_PASSWORD` | Senha inicial do administrador | Acesso administrativo, se a senha ainda estiver em uso |
| `AUDIT_HASH_SALT` | Sal de pseudonimização de CNPJ | **Reversão do pseudônimo por força bruta** — ver §4 |
| `data/app.sqlite` e `data/backup/*.sqlite` | Banco local do MVP | Hashes, máscaras, previews truncados, sessões e trilha de auditoria |
| Sessões persistidas (`app.sessions` / tabela `sessions`) | Tokens de sessão (hash) | Combinadas com o `SESSION_SECRET`, ampliam o risco de sequestro de sessão |
| `logs/` | Registros de execução | Metadados operacionais; a política de redação impede identificador completo |
| `.git/` | Histórico | Nenhum segredo versionado; expõe o histórico de desenvolvimento |

**Não expostos:** credenciais da base `etcm` (a conexão é por **autenticação
Windows integrada** — não há usuário/senha em `.env`); a própria base `etcm`
(nunca copiada); credenciais do SQL Server local (também Windows integrado).

## 4. Por que o `AUDIT_HASH_SALT` é o item mais grave

O CNPJ tem **espaço enumerável**: são ~10¹⁴ combinações numéricas, e apenas uma
fração é atribuída. Um hash com sal **conhecido** pode ser revertido por
enumeração — basta calcular o hash de cada CNPJ candidato e comparar. Ou seja,
com o sal exposto, `cnpj_hash` **deixa de ser pseudônimo** e volta a ser dado
pessoal/identificável para quem tiver o par (sal, base).

Isso muda a natureza do dado sob a LGPD: pseudonimização que pode ser revertida
com meio disponível ao agente **não é** anonimização (art. 12 e art. 13, §4º).
O tratamento e as medidas de segurança são endereçados no
`docs/adr/ADR-021-pseudonimizacao-e-rotacao-de-chaves.md`.

## 5. Ações imediatas (esta rodada)

| # | Ação | Situação |
|---|---|---|
| 1 | Criar procedimento de empacotamento seguro (`scripts/export-project-safe.ps1`) que parte de `git archive`, nunca do diretório | ✅ feito |
| 2 | Verificação automática **dentro** do ZIP gerado: falha se encontrar padrão proibido | ✅ feito |
| 3 | Adicionar `*.zip` e `Fundamentação Teórica*.pdf` ao `.gitignore` | ✅ feito |
| 4 | Registrar plano de rotação de chaves com análise de impacto | ✅ `ADR-021` |
| 5 | Comando administrativo de troca de senha do admin (não depende de `.env`) | ✅ `npm run admin:senha` |
| 6 | Rotação efetiva de `SESSION_SECRET` / `ADMIN_INITIAL_PASSWORD` / `AUDIT_HASH_SALT` | ⏳ **exige decisão do autor** (invalida sessões e/ou dados) |

## 6. Ações pendentes de decisão do autor

Rotacionar não é gratuito e não deve ser feito às cegas:

- **`SESSION_SECRET`** — rotação **invalida todas as sessões**; todos precisam
  fazer login de novo. Impacto baixo (ambiente de laboratório), mas é interrupção.
- **`ADMIN_INITIAL_PASSWORD`** — trocar a variável **não altera** o usuário já
  criado: a senha em uso é o hash gravado no banco. Exige o comando explícito.
- **`AUDIT_HASH_SALT`** — **não trocar cegamente**. Hashes antigos não podem ser
  recalculados sem os identificadores originais, e o MVP não os armazena. Trocar
  o sal sem plano quebra a correspondência entre dados novos e antigos. Ver
  `ADR-021`: convivência por `key_id` + regeneração do laboratório a partir de
  fonte autorizada.

## 7. Contenção recomendada para o pacote já compartilhado

1. Tratar os três segredos como **comprometidos** para qualquer uso futuro que
   não seja o laboratório atual.
2. Solicitar a exclusão do ZIP nos destinos onde foi compartilhado, registrando a
   solicitação (a exclusão não garante que não houve cópia).
3. **Não** reutilizar nenhum desses valores em ambiente institucional/produtivo.
4. Usar `npm run project:bundle:safe` em todo compartilhamento futuro.

## 8. Lição registrada

Um `.gitignore` correto protege o **repositório**, não o **diretório**. Toda saída
de dados do projeto (ZIP, cópia, anexo, upload) precisa de um caminho único,
automatizado e verificado — e a verificação tem de olhar **dentro** do artefato
final, não confiar na intenção de quem o gerou.

---

## 9. REINCIDENCIA — 2026-07-26

O incidente **se repetiu**. Um novo ZIP compartilhado voltou a conter `.env`,
`.git`, `node_modules`, `data/app.sqlite`, backups, `*.writelock`, `logs/` e o PDF
da Fundamentacao Teorica. Nenhum valor de segredo foi lido para este registro.

**O que a reincidencia demonstra:** ter o procedimento seguro disponivel nao
impede o empacotamento manual. Enquanto compactar a pasta continuar sendo o
caminho mais facil, ele voltara a ser usado. A conferencia deixou de ser manual.

### Contencao adicional aplicada

| Acao | Situacao |
|---|---|
| `npm run project:bundle:verify` — gera o pacote e o AUDITA de forma independente | ✅ feito |
| Verificacao de que o ZIP fica **fora** do repositorio | ✅ feito |
| Comparacao das entradas com `git ls-tree` do commit: nem arquivo a mais nem a menos | ✅ feito |
| Validacao do manifesto contra a realidade (commit, SHA-256 recalculado, contagem) | ✅ feito |
| `.gitignore` cobre `*.zip` e `Fundamentacao Teorica*.pdf` | ✅ desde 2026-07-25 |

Resultado da execucao: **232 arquivos**, correspondencia exata com o commit,
manifesto consistente, nenhum padrao proibido. O pacote gerado pelo caminho
seguro NAO contem `.env`, `data/`, `logs/`, `node_modules/`, `dist/` nem `.git/`.

### Classificacao de exposicao — INALTERADA e agora com segunda ocorrencia

`SESSION_SECRET`, `ADMIN_INITIAL_PASSWORD`, `AUDIT_HASH_SALT`, o banco SQLite,
as sessoes locais e os logs seguem classificados como **potencialmente
expostos** — agora por **duas** ocorrencias distintas, o que aumenta a
probabilidade de copia persistente em destino de terceiro.

### Estado da rotacao (continua pendente de decisao do autor)

| Segredo | Mecanismo | Execucao |
|---|---|---|
| `SESSION_SECRET` | pronto: gerar chave forte, apagar sessoes em SQLite e SQL Server, exigir novo login | ⏳ **exige confirmacao** (invalida todas as sessoes) |
| Senha administrativa | pronto: `npm run admin:senha` (prompt oculto, nunca em argv nem log) | ⏳ **exige confirmacao** |
| `AUDIT_HASH_SALT` | chaveiro de N eras implementado (Fase 7): rotacionar deixou de orfanar hashes antigos | ⏳ **exige reprocessamento autorizado** (ADR-021 §3) |

O `AUDIT_HASH_SALT` **nao deve** ser trocado antes do reprocessamento: hashes
antigos nao podem ser recalculados porque o CNPJ original nao e armazenado.
