# Inventário do host — pré-requisito para SQL Server 2022 local (AF-13)

- **Agente:** Opus 4.8 · **Data:** 2026-07-24 · **Coleta:** somente leitura (nenhum controle de segurança alterado).
- **Método:** PowerShell não-elevado (CIM/registro/Get-NetTCPConnection/Get-OdbcDriver).

> ⚠️ **RESULTADO: instalação BLOQUEADA neste host.** Ver §3. A classificação do
> ambiente **não pôde ser confirmada** como "somente pesquisa/desenvolvimento/
> homologação", e faltam pré-requisitos obrigatórios (privilégio administrativo).

## 1. Dados coletados

| Item | Valor observado | Observação |
|---|---|---|
| SO | Windows 10 Pro 10.0.19045 (build 19045), x64 | **Workstation**, não Windows Server |
| Hostname | `WKS-RAMON` | Nome de **estação de trabalho** (padrão de máquina de usuário) |
| Domínio | `tcm.gov.br` (`PartOfDomain=True`) | Máquina **ingressada no domínio institucional** |
| DomainRole | `1` (member workstation) | **Não** é controlador de domínio (bom) e **não** é servidor |
| RAM | 32,0 GB | Adequado |
| CPUs lógicas | 4 | Adequado |
| Disco C: | livre 99,2 GB / 199,5 GB | **≥ 15 GB livres: OK** |
| Setor do disco | lógico 512 / físico 512 | — |
| **Privilégio admin** | **`IsElevatedAdmin = False`** | **Sem elevação — não é possível instalar** |
| Instância SQL existente | Nenhuma registrada | Sem conflito de instância |
| Serviços MSSQL | Nenhum | — |
| Portas 1433/1434/14333 | Nenhuma em LISTEN | Porta-alvo 14333 livre |
| sqlcmd | Ausente | Precisaria instalar (Command Line Utilities) |
| SSMS | Ausente | Precisaria instalar (opcional) |
| Driver ODBC | Genérico "SQL Server" (legado) | **Falta "ODBC Driver 18 for SQL Server"** (necessário p/ Windows Auth via `msnodesqlv8`) |
| Firewall (perfis) | Domain/Private/Public = `Enabled False` na leitura não-elevada | **Não confiável sem elevação**; provável gestão por **GPO de domínio** |
| Defender | `AMServiceEnabled=False`, `RealTime=False` | Sugere **EDR/AV de terceiros gerenciado** (Defender recua) ou leitura sem elevação |

## 2. Discrepância relevante com a decisão do autor

A decisão do autor menciona instalar SQL Server 2022 **"na VM"** dedicada,
paralela e gravável. O host efetivamente inspecionado, porém, é **`WKS-RAMON`**,
uma **estação de trabalho Windows 10 ingressada no domínio institucional
`tcm.gov.br`** — aparentemente a máquina de um usuário (validador do projeto),
**não** uma VM de laboratório dedicada e isolada.

Isso é registrado explicitamente (princípio "não inventar a classificação"):
o ambiente inspecionado **não corresponde** ao ambiente pressuposto pela decisão.

## 3. Condições de interrupção acionadas (não instalar)

Conforme as **CONDIÇÕES DE INTERRUPÇÃO** da tarefa, PARAR antes de instalar:

1. **Sem autorização/privilégio administrativo** (`IsElevatedAdmin=False`) — bloqueio direto.
2. **Classificação do ambiente não confirmável** como não-produtivo: é uma
   **estação de usuário no domínio institucional**, não uma VM de pesquisa
   isolada. A edição **Developer** só é permitida em ambiente **comprovadamente
   não produtivo**; aqui não é possível comprovar.
3. **Provável política institucional** de domínio regendo instalação de software
   e controles de segurança (firewall por GPO; possível EDR de terceiros) — não
   desativar, não contornar.

Gates que **passariam** (favoráveis, para um host adequado): disco ≥ 15 GB,
RAM/CPU suficientes, ausência de instância conflitante, host não é DC.

## 4. Recomendação

Não instalar em `WKS-RAMON`. Encaminhar ao autor + NTI/TCM-SP a **provisão de um
host adequado**:

- uma **VM dedicada não produtiva** (idealmente Windows Server) para
  pesquisa/homologação, **ou** autorização administrativa formal + verificação de
  política em um host aprovado;
- com **conta administrativa** disponível para a instalação;
- confirmação por escrito de que o ambiente é **não produtivo** (habilita Developer)
  ou definição de edição licenciada (Express/Standard) se houver uso produtivo.

Enquanto isso, o MVP permanece em **sql.js** com a mitigação de concorrência
descrita no ADR-020 (§interina). Toda a preparação de software (guardas anti-etcm,
env de provider, resolução de provider, testes) foi entregue e fica pronta para
quando o SQL Server existir — ver `docs/adr/ADR-020-persistencia-sql-server-local.md`
e `docs/infra/SQL_SERVER_LOCAL_PLANO_INSTALACAO.md`.

## 5. Nota de privacidade
Este inventário registra apenas atributos técnicos do host (não há dado pessoal
de terceiros nem CPF/CNPJ). O hostname é um identificador de sistema necessário
para a decisão de infraestrutura e vive em repositório privado.
