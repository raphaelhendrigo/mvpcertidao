# 12 — Descoberta: consolidação de pessoas e abreviações de nome (caso 36 x 37)

Data: 2026-07-10. Fonte: conversa com o analista de negócios + tela legada
"Consolidação de Registros de Pessoas" do eTCM (`Consolidacao_Cod_Pessoa.aspx`)
+ validação real na réplica. Análise do código legado em
`13_analise_codigo_legado_consolidacao_pessoas.md`.

## 1. Descrição do problema

A busca de processos vinculados a uma Pessoa Jurídica por CNPJ + nome literal
("busca simples") perde processos quando o interessado foi cadastrado com
**grafia variante** — em especial **abreviações** ("Para" grafado como "p/").
O mesmo interessado pode ter **vários `cod_pessoa`** (cadastros legados sem
CNPJ, com acentuação/grafia diferente), e o eTCM possui um sistema interno de
**consolidação de pessoas** que agrupa um cadastro principal e cadastros
substituídos — ainda não incorporado ao MVP até esta sessão.

## 2. Caso Fundação Dorina Nowill Para Cegos

- CNPJ (mascarado): **60.\*\*\*.\*\*\*/\*\*\*\*-30** (máscara padrão do
  MVP; nunca registrar o CNPJ completo em logs, console ou relatórios). A
  única exceção é o inventário Excel interno `*RESTRITO*.xlsx`, criado em
  `data/saneamento/exports/`, ignorado pelo Git e sujeito aos controles
  específicos documentados na seção de exportação do README/LGPD.
- MVP (busca CNPJ + nome completo com "Para"): **36 processos**.
- Sistema do analista de negócios (portal de consulta de processos): **37 processos**.

### 3. Diferença 36 x 37 — explicação da divergência "para" x "p/"

Confirmado na réplica (2026-07-10, somente leitura): existem 4 cadastros
(`cod_pessoa` 1001485 validado com CNPJ; 328057, 328058 e 445021 legados sem
CNPJ). O cadastro **445021** está grafado **"FUNDACAO DORINA NOWILL P/ CEGOS"**
e possui 1 processo exclusivo (**TC/004673/1992**). O `LIKE
'%FUNDACAO DORINA NOWILL PARA CEGOS%'` não alcança "P/ CEGOS", logo a busca
pelo nome completo parava em 36. A busca ampliada com a variante controlada
"PARA" ↔ "P/" localizou o 37º processo (relatório:
`data/saneamento/reports/validacao_fundacao_dorina_nowill.md`).

## 4. Importância da consolidação de pessoas

A tela legada registra grupos com `cod_pessoa_principal` (Registro Principal)
e itens substituídos (`tConsolidacaoPessoaItem`, `cod_pessoa_substituido`).
Estrutura real localizada por metadados na réplica (oficialidade pendente de
confirmação do DBA):

| Tabela | Colunas-chave |
|---|---|
| `comum.tConsolidacaoPessoa` | `cod`, `cod_pessoa_principal`, `cod_status`, `UsuarioSolicitante`, `DataHoraInicio/FimProcessamento`, `cod_tipo` |
| `comum.tConsolidacaoPessoaItem` | `cod`, `cod_ConsolidacaoPessoa`, `cod_pessoa_substituido` |
| `comum.tStatusConsolidacaoPessoa` | `cod`, `Descricao` (Rascunho/Solicitado/…) |

Por segurança, a busca expande principal e substituídos mesmo quando o grupo
não está claramente processado. A hipótese de que todas as referências
continuam nos `cod_pessoa` antigos em Rascunho/Solicitado é compatível com a
tela e os dados observados, mas o efeito físico do processamento ainda precisa
ser confirmado pelo DBA. Observação de campo: a consolidação da Dorina foi
relatada como criada com status "Solicitado" **após o clone**; a execução de
2026-07-10 encontrou na réplica 9 grupos (todos "Rascunho", 580 itens) e não
encontrou o grupo da Dorina.

## 5. Impactos nas certidões

- **Modelo 1 ("não há processo autuado tendo como interessada a requerente")**:
  impacto direto — um processo perdido por grafia gera certidão negativa
  INDEVIDA (falso negativo jurídico). A busca ampliada reduz esse risco; se
  houver processo, a classe vira `PJ_CONSTA_PROCESSO_INTERESSADA` (revisão).
- **Modelo 2 ("não constam contas julgadas irregulares transitadas em 8 anos")**:
  impacto indireto — processos perdidos escondem julgamentos irregulares.
  A janela de 8 anos passa a ser avaliada sobre a união de todos os
  `cod_pessoa` do grupo + variantes de nome.

## 6. Riscos

- **Falso negativo** (não achar processo que existe): grafias não cobertas
  pelo dicionário; consolidação desatualizada na réplica; cadastros sem CNPJ e
  com nome muito divergente. Mitigação: dicionário versionado e expansível,
  avisos explícitos, comparação busca simples x ampliada na resposta.
- **Falso positivo** (atribuir processo de homônimo): abreviações ampliam o
  alcance do LIKE. Mitigação: match por abreviação tem confiança **média**,
  gera evidência `MATCH_ABREVIACAO`/origem `ABREVIACAO` e **sempre** exige
  revisão manual; exclusão de homônimos PF com CPF preenchido mantida; nunca
  decide certidão automaticamente com base só em abreviação.

## 7. Plano técnico (implementado em 2026-07-10)

1. Dicionário controlado e versionado de abreviações
   (`src/server/domain/saneamento/nameAbbreviationDictionary.ts`, `2026.07.10-abrev-1`).
2. Normalizador de nomes PJ (`pessoaJuridicaNameNormalizer.ts`): acentos,
   caixa, espaços, pontuação, termos societários (S.A./S/A), expansão de
   abreviações, geração de variantes (máx. 16), comparação explicável
   (exato | normalizado | abreviação).
3. Repositório de consolidação somente leitura com descoberta por metadados e
   fallback seguro (`pessoaConsolidationRepository.ts`); SQL exploratório em
   `scripts/saneamento/16_descoberta_consolidacao_pessoas.sql`.
4. Busca em camadas com explicabilidade (`pjBuscaAmpliadaService.ts`,
   `2026.07.10-busca-1`): CNPJ → consolidação → nome normalizado →
   abreviações; fuzzy NÃO implementado (sem biblioteca segura no projeto;
   casos incertos vão para revisão manual).
5. API (`buscaAmpliada` na resposta) e UI (painel de origem dos matches).
6. Golden test + relatório de validação (37 atingido em real-readonly).

O relatório `validacao_fundacao_dorina_nowill.md` é evidência sanitizada de
uma execução anterior sobre o clone, não homologação institucional. O total e
o processo adicional ainda dependem de confirmação do analista, e a estrutura
de consolidação depende de confirmação do DBA. Reexecuções registram data,
modo, versões e resultado sem expor CNPJ/CPF.

## 8. Perguntas pendentes (DBA / analista de negócios)

Consolidadas no checklist `10_checklist_reuniao_dba.md` (itens 16–30). As
principais: oficialidade das tabelas `tConsolidacaoPessoa*`; semântica dos
status; se o processamento reaponta `interessado_processo.cod_pessoa` para o
principal; atualização da réplica; se 37 é a referência oficial; qual campo
define oficialmente o "interessado"; se a consolidação afeta emissão de
certidão ou apenas pesquisa.
