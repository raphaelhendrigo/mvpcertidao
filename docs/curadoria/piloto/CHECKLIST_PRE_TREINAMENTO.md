# Checklist de prontidão — antes da sessão de treinamento sintético

> **Para quem.** O responsável técnico que prepara a máquina e o ambiente antes
> de os dois servidores da CP sentarem para o treinamento.
>
> **Regra de uso.** Cada item recebe **responsável, evidência, data** e um dos
> estados **APROVADO**, **REPROVADO** ou **NÃO EXECUTADO**. Item sem evidência é
> **NÃO EXECUTADO** — não é APROVADO por parecer óbvio.
>
> **Regra de parada.** Qualquer item **REPROVADO** entre 1 e 12 suspende a
> sessão. Os itens 13 a 16 podem ficar pendentes se a limitação for registrada
> e comunicada aos participantes na abertura.

| | |
|---|---|
| Versão | 1.0 |
| Commit implantado | preencher (`git rev-parse --short HEAD`) |
| Data da verificação | preencher |
| Responsável técnico | preencher |
| Sessão a que se refere | preencher |

---

## A. Ambiente e código

| # | Item | Como comprovar | Resp. | Evidência | Data | Estado |
|---|---|---|---|---|---|---|
| 1 | **Versão/commit implantado é a esperada** | `git rev-parse --short HEAD` e `git status --porcelain` vazio | | | | |
| 2 | **`npm run check` exit 0** na máquina da sessão | saída do comando | | | | |
| 3 | **`npm run build` exit 0** | saída do comando | | | | |
| 4 | **Destino SQL é o laboratório** | `APP_DB_DATABASE` = banco de laboratório; **não** `etcm` | | | | |
| 5 | **Identidade de runtime não é privilegiada** | `npm run appdb:permissoes` em terminal **não elevado**; a matriz fecha | | | | |
| 6 | **Flags seguras** | `CURADORIA_ENABLED` ligada **apenas** nesta instância; `ENABLE_SANEAMENTO_LAYER=false`; `FONTE_MODO` **não** é `production_readonly` | | | | |

> **Sobre o item 5.** Se o terminal estiver elevado, o próprio script **recusa** e
> essa recusa é o comportamento correto — mas ela **não** substitui a execução.
> Sem a matriz fechada, o item é **NÃO EXECUTADO**, não APROVADO.

## B. Dados e separação

| # | Item | Como comprovar | Resp. | Evidência | Data | Estado |
|---|---|---|---|---|---|---|
| 7 | **Fila `TREINO` identificada na tela** | o aviso de fila sintética aparece em todas as telas do exercício | | | | |
| 8 | **Fila `OPERACAO` vazia** | tela de indicadores declara fila vazia | | | | |
| 9 | **Seis casos sintéticos no estado inicial** | seis casos em `NOVO`, sem reserva e sem decisão | | | | |
| 10 | **Nenhum registro real no ambiente** | nenhuma execução de detector contra réplica; `FONTE_MODO` não é `replica` | | | | |

> **O item 10 é o mais importante desta seção.** Um único registro real na fila de
> treinamento transforma um exercício didático em tratamento de dado da
> instituição, sem base autorizada. Se houver dúvida, a sessão não começa.

## C. Disponibilidade e recuperação

| # | Item | Como comprovar | Resp. | Evidência | Data | Estado |
|---|---|---|---|---|---|---|
| 11 | **Health/readiness respondendo** | endpoint de saúde da instância da sessão | | | | |
| 12 | **Backup do banco próprio feito hoje** | arquivo de backup com data e tamanho | | | | |
| 13 | **Restauração ensaiada em cópia** | `npm run curadoria:recuperacao` | | | | |
| 14 | **Plano de contingência escrito** | quem aciona, por qual canal, e o que se faz se a instância cair | | | | |

## D. Pessoas e acesso

| # | Item | Como comprovar | Resp. | Evidência | Data | Estado |
|---|---|---|---|---|---|---|
| 15 | **Contas individuais provisionadas pela aplicação** | uma conta por pessoa, criada pela tela de Provisionamento | | | | |
| 16 | **Perfis atribuídos** | Revisor (CP) e Conferente (CP) para cada participante | | | | |
| 17 | **Senha inicial entregue uma única vez, com troca obrigatória** | a pessoa confirma que recebeu; a senha **não** aparece em documento, captura ou commit | | | | |
| 18 | **Terceira pessoa para adjudicação designada pela CP** | designação registrada — **ou** registro de que não há, e a divergência ficará pendente | | | | |
| 19 | **Duas estações ou dois navegadores independentes** | sessões que não compartilham cookie (máquinas distintas, ou perfis/janelas anônimas separadas) | | | | |

> **Sobre o item 19.** Duas abas do mesmo navegador **não** servem: elas
> compartilham a sessão, e o exercício de concorrência mediria nada. Quando não
> houver duas máquinas, use dois navegadores diferentes ou dois perfis separados,
> e registre qual arranjo foi usado.
>
> **Sobre o item 18.** Sem terceira pessoa designada, a divergência **permanece
> pendente** — inclusive no treinamento. Isso é o comportamento correto e deve
> ser dito aos participantes, não contornado.

## E. Apoio e encerramento

| # | Item | Como comprovar | Resp. | Evidência | Data | Estado |
|---|---|---|---|---|---|---|
| 20 | **Manual e ajuda acessíveis durante a sessão** | `manuais/TUTORIAIS.md` aberto e ajuda na tela funcionando | | | | |
| 21 | **Canal de suporte definido** | quem responde dúvida técnica durante a sessão, e como é chamado | | | | |
| 22 | **HTTPS quando houver acesso por rede** | certificado válido — **ou** registro de que a sessão foi estritamente local | | | | |
| 23 | **Logs sanitizados e retenção definida** | nenhum CNPJ completo, senha, token ou *connection string*; prazo de descarte escrito | | | | |
| 24 | **Limpeza pós-treinamento combinada** | `npm run curadoria:piloto:limpar -- --confirmar` e destino das fichas de observação | | | | |

---

## Declaração de encerramento do checklist

| | |
|---|---|
| Itens APROVADOS | \_\_\_ de 24 |
| Itens REPROVADOS | \_\_\_ — listar |
| Itens NÃO EXECUTADOS | \_\_\_ — listar e justificar |
| Limitações que serão ditas na abertura | |
| A sessão está autorizada a começar? | SIM / NÃO |
| Responsável técnico | |
| Data e hora | |

> **Esta folha não é homologação institucional.** Ela atesta que o ambiente
> técnico está pronto para um exercício com dados sintéticos. Não autoriza uso de
> dado real, não conecta emissão de certidão e não substitui decisão da
> Coordenadoria Processual.
