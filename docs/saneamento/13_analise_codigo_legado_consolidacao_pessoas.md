# 13 — Análise do código legado: "Consolidação de Registros de Pessoas"

Data: 2026-07-10. Uso exclusivo como material de aprendizado/engenharia
reversa funcional. Nada do código legado foi copiado; nenhum ViewState,
EventValidation, cookie, token, URL interna ou credencial foi reaproveitado.

## 1. Arquivo analisado

`C:\Users\20386\Downloads\codigos analista de negocios.txt` — arquivo externo
ao workspace, 409.865 bytes, modificado em 2026-07-10 11:13:41 (horário
local), SHA-256
`0AF8FC90B94AF7C51E5A8AA48B42744505AF93565887376925FE3E298A6E058C`.
Contém HTML renderizado da `Consolidacao_Cod_Pessoa.aspx` (eTCM interno, em
estados de grid e edição/pesquisa) e do portal público "Pesquisar Processo —
Visões" do TCM-SP. O arquivo não foi copiado para o projeto.

## 2. Tecnologia legada

- (a) **ASP.NET WebForms + DevExpress** (ASPxGridView/`dxgv*`, `ASPxClientButton`,
  callbacks `cbpPage.PerformCallback`, `__VIEWSTATE`/`__EVENTVALIDATION`),
  jQuery 1.10.2, toastr, Bootstrap.
- (b) **ASP.NET MVC** + Bootstrap + jQuery DataTables (filtros via AJAX
  `chamaAjaxEspecial` → endpoints `/ConsultaProcesso/*`).

## 3. Tela/funcionalidade identificada

"Consolidação de Registros de Pessoas": administra grupos em que um
**Registro Principal** substitui **Registros a serem substituídos** do
cadastro de pessoas, com fluxo por status e processamento assíncrono
(Início/Fim Proces.).

## 4. Campos identificados na interface

- Grid de consolidações (`gvConsolidacaoPessoa`): Nome Pessoa Principal,
  `cod_pessoa`, Qtd. Pessoas Substituídas, Solicitante, **Status** (valores
  observados: "Rascunho", "Solicitado"), Início Proces., Fim Proces.
  `columnProp` revela o modelo: `cod`, `pessoa.nome`, `cod_pessoa_principal`,
  **`tConsolidacaoPessoaItem.Count`**, `UsuarioSolicitante`, `Status`,
  `DataHoraInicioProcessamento`, `DataHoraFimProcessamento`.
- Grid de pesquisa de pessoas (`gv_pessoas`): `cod`, `nome`, `sigla`,
  `situacao` (ex.: "Validado"), `Fisica_Juridica` (Tipo Pessoa), `UG`,
  **`CPF_CNPJ`**, `Origem` (ex.: "eTCM"), `Externo_ID`, `data_criacao`
  (Início Vig.), `data_extincao` (Fim Vig.), `DtProcessoMaisVelho`,
  `DtProcessoMaisNovo`.
- Grids "Registro Principal:" e "Registros a serem substituídos:" com as
  mesmas colunas.
- Tipo de pessoa por radio: **Unidade Gestora / Pessoa Física / Empresa**.

## 5. Campos relevantes para o MVP

`cod_pessoa` / `cod_pessoa_principal` / itens substituídos; `CPF_CNPJ`;
`Fisica_Juridica`; `situacao`; `Status` da consolidação; datas
`DtProcessoMaisVelho`/`DtProcessoMaisNovo` (evidência de vínculo processual
por cadastro — útil para conferência humana).

## 6. Indícios de regra de pesquisa

- "Termos para pesquisa": o usuário adiciona termos um a um; cada termo vira um
  botão (`btnTermos`) ligado por operadores **E / Ou / Exceto** (`rb_juncao`,
  `AlterarOperador`), com checkbox **"Exato"**. Ex. da captura: `Fundação e
  Dorina e Nowill e Cegos`. A interface comprova a composição por termos e
  operadores; o HTML não contém o SQL/backend e, portanto, não prova que a
  implementação física seja `AND` de `LIKEs`. É uma inferência funcional
  plausível que a ausência de "para" entre os termos permita alcançar o
  cadastro "P/ CEGOS", pendente de confirmação com o responsável do legado.
- Filtro "Mostrar": Possíveis Principais / Possíveis Substitutos / Nenhum dos
  Anteriores (pré-classificação de candidatos à consolidação).
- Não há indício, no HTML analisado, de full-text nem de equivalência de
  abreviações no legado; a robustez observável vem da interface de termos +
  curadoria humana. A implementação do backend continua não verificada.
- Portal de visões (b): filtros Interessado/Objeto/Ementa também usam listas de
  termos com E/OU/EXCETO (`tipo@texto`), reforçando o padrão institucional.

## 7. Indícios de regra de consolidação

Cabeçalho + itens (`tConsolidacaoPessoaItem.Count`), fluxo por status com
processamento em lote (datas de início/fim; loading "Em processamento...");
confirmação de exclusão de "registro de consolidação com todas as pessoas
definidas"; botões "Salvar como Rascunho" / "Salvar para Processamento".

## 8-10. Relações confirmadas na réplica (metadados, somente leitura)

- Pessoa principal → `comum.tConsolidacaoPessoa.cod_pessoa_principal` (FK para `comum.pessoa.cod`).
- Pessoas substituídas → `comum.tConsolidacaoPessoaItem.cod_pessoa_substituido`
  + `cod_ConsolidacaoPessoa` (FK para o cabeçalho).
- Status → `cod_status` → `comum.tStatusConsolidacaoPessoa.Descricao`.
- Foram localizadas por metadados as tabelas
  `tControleConsolidacaoPessoaCampo` / `tControleConsolidacaoPessoaRegistro`
  (Tabela/Campo/ValorAnterior/ValorNovo). Os nomes são indício de controle de
  alterações, mas não comprovam, sozinhos, que o processamento reaponta todas
  as referências nem qual histórico é preservado; confirmar com o DBA.
- `CPF_CNPJ` da tela corresponde a `comum.pessoa_juridica.cnpj` /
  `comum.pessoa_fisica.cpf` conforme `Fisica_Juridica`.

## 11. O que foi aproveitado conceitualmente

- Modelo principal + substituídos para expandir `cod_pessoa` na busca
  (camada 2 da busca ampliada, `pessoaConsolidationRepository.ts`).
- Busca por termos com E/OU/Exato como explicação da divergência 36 x 37 e
  inspiração das variantes OU (o MVP implementa OU entre variantes; E/Exceto
  ficam documentados para fase posterior).
- Status do grupo como sinal de confiança (Rascunho/Solicitado ≠ processado).
- `DtProcessoMaisVelho/MaisNovo` como ideia de evidência por cadastro (backlog).

## 12. O que NÃO deve ser copiado

ViewState/EventValidation/cookies; IDs/URLs internas (`/paginas/...`,
`DXR.axd`, `WebResource.axd`); tokens (Google Analytics, HandTalk);
`callbackState` (blobs opacos); qualquer automação de login/scraping da tela;
dependência do runtime DevExpress.

## 13. Riscos técnicos

Nomes de tabela não confirmados oficialmente (descoberta por metadados +
whitelist de identificadores, com fallback); réplica defasada em relação à
produção (grupo da Dorina "Solicitado" ainda não consta); semântica exata do
processamento (reaponta `interessado_processo`?) não confirmada; busca por
termos ampla pode trazer homônimos (mitigada por revisão manual).

## 14. Riscos LGPD

A tela legada exibe CPF/CNPJ completos em grade — o MVP **não** reproduz isso:
CNPJ mascarado/hash, CPF nunca exposto, nomes só como preview truncado em
evidência de conferência; nada disso vai para logs técnicos. O arquivo legado
contém código de produção e não deve ser distribuído fora do contexto interno.

## 15-16. Perguntas pendentes

Analista de negócios: confirmação do 37º processo e do total oficial; regra de
uso dos operadores E/Ou/Exceto na prática; se a consolidação afeta emissão de
certidão ou só pesquisa; validação do dicionário de abreviações.
DBA: itens 16–30 do `10_checklist_reuniao_dba.md` (oficialidade das tabelas,
semântica dos status, efeito do processamento, aliases, atualização da réplica).

## 17. Plano de implementação no MVP (entregue em 2026-07-10)

Busca ampliada em camadas com explicabilidade: CNPJ normalizado →
consolidação (principal + substituídos, com status) → nome normalizado →
variantes de abreviação (OU entre variantes; busca exata disponível por
igualdade pós-normalização; E/Exceto documentados para fase posterior) →
consolidação final sem duplicidade com origem/confiança por processo. Detalhes
em `12_descoberta_consolidacao_pessoas_e_abreviacoes.md`.
