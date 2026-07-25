# ADR-021 — Pseudonimização de CNPJ e rotação de chaves

- **Status:** ACEITA (2026-07-25) — implementação **parcial e deliberada**: o
  mecanismo (HMAC + `key_id`) está pronto; a **rotação efetiva** aguarda decisão
  do autor, porque destrói correspondência de dados e invalida sessões.
- **Motivador:** `docs/seguranca/INCIDENTE_EMPACOTAMENTO_2026_07_25.md` — o
  `AUDIT_HASH_SALT` esteve presente em um pacote compartilhado externamente.
- **Relacionado:** ADR-020; `docs/lgpd-e-seguranca.md`; FT §2.11 (minimização) e §2.12.

## Contexto

O MVP pseudonimiza o CNPJ com `SHA-256(salt || ":" || cnpj)` e guarda apenas
`cnpj_hash`, `cnpj_masked` (`12.***.***/****-99`) e previews truncados de nome.
Nenhum CNPJ completo é persistido. Isso é adequado **enquanto o sal for secreto**.

O sal deixou de ser secreto.

## O problema: hash com sal conhecido não pseudonimiza CNPJ

Três fatos que, combinados, invalidam a proteção:

1. **O espaço do CNPJ é enumerável.** São 10¹² raízes possíveis (mais
   ordem/filial e 2 dígitos verificadores **determinísticos**). O conjunto
   efetivamente atribuído pela RFB é bem menor e há listas públicas.
2. **SHA-256 é rápido de propósito.** Não tem fator de custo. Hardware comum
   calcula bilhões de digests por segundo.
3. **O sal é fixo e único para toda a base.** Não há sal por registro, então uma
   única tabela pré-computada resolve **todos** os registros de uma vez.

Consequência: quem tiver o par (sal, base) reverte `cnpj_hash` → CNPJ por
enumeração, em tempo trivial. O `cnpj_hash` deixa de ser pseudônimo e volta a ser
**dado identificável**.

Sob a LGPD, pseudonimização reversível com meio disponível ao agente **não é**
anonimização (art. 12; art. 13 §4º). O dado permanece dado pessoal de pessoa
jurídica com sócios identificáveis, e a medida de segurança precisa ser refeita.

> Observação importante: o `cnpj_masked` já expõe os 2 primeiros e os 2 últimos
> dígitos **por desenho** (é requisito de usabilidade da triagem). Isso reduz o
> espaço de busca em ~4 ordens de grandeza mesmo sem o sal. Ou seja: máscara +
> hash com sal exposto é uma combinação particularmente fraca.

## Decisão

### 1. Migrar de `SHA-256(salt:cnpj)` para **HMAC-SHA256(chave, cnpj)**

HMAC é a construção correta para pseudonimização com chave: foi projetada para
uso com material secreto, resiste a extensão de comprimento e separa claramente
"chave" de "mensagem" — enquanto `hash(salt || dado)` é um padrão frágil.

Isso **não** elimina a enumerabilidade: com a chave, ainda se reverte. O que
muda é que a proteção passa a depender de uma **chave gerenciada e rotacionável**,
não de um sal colado ao dado.

### 2. Versionamento por `HASH_KEY_ID` (obrigatório)

Todo hash novo carrega o identificador da chave que o gerou. Sem isso a rotação
é impossível: não há como saber qual hash pertence a qual chave, e a base vira
um amontoado de valores incomparáveis.

- Formato persistido: `v<key_id>:<hex>` (ex.: `v2:9f3a…`).
- Hashes **legados** (sem prefixo) são reconhecidos como `v1` = esquema antigo,
  `SHA-256(salt:cnpj)`.
- `hashCnpj()` produz sempre o formato novo; a comparação aceita ambos durante a
  convivência (§4).

### 3. O que **não** é possível — e por que isso é decisivo

**Não há como recalcular os hashes existentes.** O MVP, por desenho de
minimização, **não armazena o CNPJ original** — só o hash e a máscara. Reprocessar
exigiria os identificadores de origem, que estão apenas na base institucional
`etcm` (somente leitura) e nos arquivos autorizados de saneamento.

Portanto, rotacionar a chave **não migra dados**: separa-os em dois universos.
As opções reais são:

| Opção | O que acontece | Custo |
|---|---|---|
| **A. Regenerar o laboratório** | Reexecutar o pipeline a partir da fonte autorizada, gerando hashes `v2`; descartar os `v1` | Reprocessamento; é a opção **correta** e a recomendada |
| **B. Convivência por `key_id`** | `v1` e `v2` coexistem; comparações entre eras ficam impossíveis | Métricas históricas ficam incomparáveis |
| **C. Não rotacionar** | Mantém a exposição | Inaceitável fora do laboratório |

**Decisão: A, com B como estado transitório** — e apenas para o banco de
laboratório, jamais para dado institucional.

### 4. Política de convivência temporária

- Leitura: aceita `v1` e `v2`; a comparação usa o `key_id` presente no valor.
- Escrita: **sempre** com a chave corrente (`HASH_KEY_ID`).
- Relatórios que cruzem eras devem declarar o `key_id`; agregações que misturem
  `v1` e `v2` do mesmo CNPJ **contariam a mesma entidade duas vezes** e por isso
  são recusadas na camada de métrica.
- Prazo: a convivência existe para a janela de reprocessamento, não como estado
  permanente.

### 5. Política de destruição dos dados antigos

Depois da regeneração validada:

1. Backup do laboratório antigo (`backup-mvpcertidoes.ps1`), preservado até a
   validação da nova base;
2. `DELETE` dos registros `v1` no laboratório — executado pela identidade de
   **migração**, nunca pela aplicação (que tem `DENY DELETE` em `dq`/`curated`);
3. Descarte dos backups `v1` após o aceite, com registro no diário técnico;
4. O `data/app.sqlite` legado permanece como rollback **enquanto o corte não for
   concluído**; depois entra na mesma política de descarte.

Nada disso se aplica à base `etcm`: ela é **somente leitura** e não contém hashes
do MVP.

### 6. `SESSION_SECRET`

- A chave assina cookies de sessão: exposta, permite **forjar sessão**.
- Rotação **invalida todas as sessões** — em SQLite e no SQL Server —, exigindo
  novo login de todos.
- O procedimento apaga as sessões nas duas persistências **antes** de trocar a
  variável, para não deixar cookie assinado pela chave antiga sendo aceito.
- **Não é executado automaticamente**: exige confirmação objetiva do autor.

### 7. `ADMIN_INITIAL_PASSWORD`

Erro comum a evitar: **mudar o `.env` não altera o usuário existente.** A senha
em uso é o hash gravado em `users.password_hash`; `ADMIN_INITIAL_PASSWORD` só é
consultada na criação do primeiro admin. Por isso existe um comando explícito
(`npm run admin:senha`) que:

- lê a nova senha por **prompt oculto** ou variável de ambiente efêmera;
- **nunca** imprime, ecoa ou registra a senha;
- exige comprimento mínimo e recusa valores placeholder;
- grava apenas o hash (bcrypt) e registra o evento na auditoria **sem** a senha;
- opcionalmente encerra as sessões do usuário alterado.

## Consequências

**Positivas:** construção criptográfica correta; rotação passa a ser *possível*
(hoje não é); a dependência de uma chave versionada fica explícita no dado;
o comando de senha remove uma crença falsa perigosa.

**Negativas / custos:** o formato do hash muda (`v<id>:<hex>`) e todo consumidor
precisa usar o comparador, não `===`; a rotação real exige reprocessamento; e
enquanto o reprocessamento não ocorrer, a base de laboratório continua com
hashes cuja chave esteve exposta.

**Limitação honesta:** HMAC **não** torna o CNPJ irreversível para quem tem a
chave. Pseudonimização não é anonimização. A proteção real continua sendo
minimização (não guardar o identificador completo), controle de acesso e
gestão da chave — não a função de hash em si.

## Pendências (exigem decisão do autor)

- [ ] Autorizar a **regeneração** do laboratório a partir de fonte autorizada.
- [ ] Autorizar a **rotação do `SESSION_SECRET`** (invalida todas as sessões).
- [ ] Executar `npm run admin:senha` para o administrador existente.
- [ ] Definir onde a chave HMAC será guardada quando o MVP sair do laboratório
      (hoje: `.env`; adequado seria cofre/DPAPI/Key Vault institucional).
