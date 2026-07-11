import { AlertTriangle, CheckCircle2, ClipboardList, Database, FileText, Scale, ShieldCheck } from "lucide-react";

const usoInteligente = [
  "Execute o diagnostico/preflight antes de usar em producao: a prioridade tecnica e confirmar driver, rede, autenticacao e permissao somente leitura no SQL Server.",
  "Use Consulta para analisar um CNPJ individual, ler a classe preliminar, conferir motivos, flags e processos relacionados.",
  "Use Lote para priorizar filas de revisao quando houver muitos CNPJs. O lote nao substitui a leitura das evidencias em casos sensiveis.",
  "Use Nada Consta apenas como previa nao oficial quando o CNPJ nao existir na base replicada analisada.",
  "Registre Feedback quando a classificacao estiver errada ou incompleta; isso alimenta a evolucao das regras."
];

const pretensoesAcademicas = [
  "Demonstrar como uma base institucional replicada pode apoiar triagem preliminar de certidoes com rastreabilidade.",
  "Reduzir trabalho manual repetitivo sem remover a responsabilidade de validacao humana nos casos de risco.",
  "Separar evidencias objetivas, regras de negocio e decisao administrativa para permitir auditoria do resultado.",
  "Criar um caminho de automacao progressiva, medido por falsos positivos, falsos negativos, tempo de resposta e completude dos dados."
];

const passosAutomacao = [
  "Conta tecnica somente leitura, preferencialmente de dominio, com permissao minima e auditoria de acesso.",
  "Fonte canonica definida: tabelas, campos, views e regra oficial sobre quais registros entram na certidao.",
  "Dicionario homologado de julgamentos: quais textos bloqueiam, quais liberam, quais exigem revisao e como tratar transito em julgado.",
  "Teste retrospectivo com amostra grande e validacao manual independente, medindo principalmente falso negativo.",
  "Trilha de auditoria imutavel: CNPJ, regra, versao, fatos encontrados, usuario, horario e hash do resultado.",
  "Assinatura/validacao oficial da certidao, com numero de controle e pagina publica de autenticidade.",
  "Monitoramento continuo de mudanca de schema, queda de conexao, dados incompletos e divergencia entre bases.",
  "Fluxo de contestacao, anulacao e reemissao quando a base for corrigida ou a regra mudar."
];

const decisoesPendentes = [
  "Quem e a autoridade responsavel por homologar a regra automatica e responder pelo ato oficial.",
  "Se o escopo sera somente CNPJ, somente CPF, ou ambos, e se pessoas juridicas podem receber fluxo automatico equivalente ao ja documentado para CPF.",
  "Qual tolerancia institucional para falso positivo e, principalmente, para falso negativo.",
  "Como classificar consorciado, contratado, responsavel, unidade jurisdicionada, orgao externo e vinculos sem perfil definido.",
  "Se CNPJ nao localizado gera certidao automatica, negativa condicionada, ou apenas informacao de ausencia na base.",
  "Qual validade do documento, formato de autenticacao, assinatura, retencao de logs e politica de LGPD.",
  "Qual procedimento seguir quando houver processo sem julgamento classificado, sem transito localizado ou com dados conflitantes."
];

const baseNormativa = [
  {
    fonte: "Regimento Interno TCMSP",
    dispositivo: "Art. 132",
    uso: "Preve que o Presidente do Tribunal expedira certidoes e prestara informacoes mediante requerimento escrito e fundamentado, observados limites constitucionais e sigilo."
  },
  {
    fonte: "Regimento Interno TCMSP",
    dispositivo: "Art. 133",
    uso: "Define prazo maximo de 15 dias para fornecimento das certidoes, contado da entrada do pedido."
  },
  {
    fonte: "Regimento Interno TCMSP",
    dispositivo: "Art. 134, caput, §§ 1o e 2o",
    uso: "Trata de indeferimento liminar quando requisitos nao forem atendidos, intimacao do resultado e disponibilidade das certidoes/informacoes por 30 dias."
  },
  {
    fonte: "Regimento Interno TCMSP",
    dispositivo: "Art. 31, paragrafo unico, inciso VI",
    uso: "Delimita competencia do Pleno para julgar contas anuais da Mesa da Camara e entidades da Administracao Indireta selecionadas pelo Pleno; entra no motor apenas se esse tipo de julgamento for fato relevante."
  },
  {
    fonte: "Resolucao TCMSP 21/2018",
    dispositivo: "Arts. 1o a 19",
    uso: "Estabelece regras para pedidos de informacoes de processos e certidoes ao TCMSP, incluindo listagem de processos e certidao de objeto e pe."
  },
  {
    fonte: "Portaria SG/GAB 04/2021",
    dispositivo: "Arts. 1o a 3o",
    uso: "Regulamenta o protocolo eletronico de pedidos de informacoes sobre processos e certidoes de objeto e pe."
  },
  {
    fonte: "Carta de Servicos TCMSP",
    dispositivo: "Servicos de certidao",
    uso: "Diferencia certidao sobre existencia de processo, que menciona CPF/CNPJ, e certidao negativa automatica de contas julgadas irregulares, descrita para CPF."
  }
];

const fontes = [
  {
    label: "Regimento Interno do TCMSP",
    href: "https://portal.tcm.sp.gov.br/Management/GestaoPublicacao/DocumentoId?idFile=8a14a77b-e914-4b93-b962-745d7346059c"
  },
  {
    label: "Carta de Servicos - Pedidos de Certidoes",
    href: "https://portal.tcm.sp.gov.br/Pagina/15435"
  },
  {
    label: "Resolucao TCMSP 21/2018",
    href: "https://portal.tcm.sp.gov.br/Pagina/18916"
  },
  {
    label: "Portaria SG/GAB 04/2021",
    href: "https://portal.tcm.sp.gov.br/Pagina/31601"
  }
];

export function Sobre() {
  return (
    <section className="page-stack about-page">
      <div className="page-title-row">
        <div>
          <h1>Sobre o MVP</h1>
          <p>Guia de uso, objetivo academico, automacao e base normativa preliminar.</p>
        </div>
      </div>

      <section className="about-hero panel">
        <div>
          <span className="about-kicker">Triagem preliminar</span>
          <h2>O sistema organiza evidencias; a certidao oficial exige regra homologada.</h2>
          <p>
            Este MVP foi desenhado para consultar a base replicada em modo somente leitura,
            classificar CNPJs por regras transparentes e encaminhar automaticamente apenas o
            que estiver tecnicamente seguro. Casos com risco, dado incompleto ou efeito juridico
            devem permanecer em revisao manual ate decisao institucional.
          </p>
        </div>
        <div className="about-status-grid">
          <span><Database size={17} /> SQL Server somente leitura</span>
          <span><ShieldCheck size={17} /> Auditoria local</span>
          <span><ClipboardList size={17} /> Evidencias por processo</span>
          <span><Scale size={17} /> Base normativa em validacao</span>
        </div>
      </section>

      <div className="about-grid">
        <section className="panel">
          <div className="section-heading">
            <CheckCircle2 size={19} />
            <h2>Como usar de forma inteligente</h2>
          </div>
          <ol className="number-list">
            {usoInteligente.map((item) => <li key={item}>{item}</li>)}
          </ol>
        </section>

        <section className="panel">
          <div className="section-heading">
            <FileText size={19} />
            <h2>Pretensao academica</h2>
          </div>
          <ul className="compact-list plain about-list">
            {pretensoesAcademicas.map((item) => <li key={item}>{item}</li>)}
          </ul>
        </section>
      </div>

      <section className="panel">
        <div className="section-heading">
          <ShieldCheck size={19} />
          <h2>Passos para chegar o mais perto possivel de 100% automatico</h2>
        </div>
        <div className="timeline-list">
          {passosAutomacao.map((item, index) => (
            <div className="timeline-item" key={item}>
              <span>{String(index + 1).padStart(2, "0")}</span>
              <p>{item}</p>
            </div>
          ))}
        </div>
      </section>

      <section className="panel">
        <div className="section-heading">
          <AlertTriangle size={19} />
          <h2>Decisoes que precisam ser tomadas</h2>
        </div>
        <div className="decision-grid">
          {decisoesPendentes.map((item) => (
            <div className="decision-item" key={item}>{item}</div>
          ))}
        </div>
      </section>

      <section className="panel">
        <div className="section-heading">
          <Scale size={19} />
          <h2>Base normativa inicial</h2>
        </div>
        <p className="about-note">
          Mapa preliminar para o trabalho academico. Antes de emitir certidao oficial automatica,
          estes dispositivos devem ser confirmados pela area juridica/Secretaria Geral na redacao vigente.
        </p>
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>Fonte</th>
                <th>Artigo/inciso</th>
                <th>Uso no MVP</th>
              </tr>
            </thead>
            <tbody>
              {baseNormativa.map((row) => (
                <tr key={`${row.fonte}-${row.dispositivo}`}>
                  <td>{row.fonte}</td>
                  <td>{row.dispositivo}</td>
                  <td>{row.uso}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <section className="about-callout">
        <strong>Ponto critico para CNPJ</strong>
        <p>
          A Carta de Servicos cita CPF/CNPJ para certidao sobre existencia de processo, mas a emissao
          negativa automatica de contas julgadas irregulares ali descrita aparece vinculada ao CPF.
          Portanto, para CNPJ, a automacao oficial depende de decisao expressa sobre escopo, regra,
          autoridade emissora e forma de autenticacao.
        </p>
      </section>

      <section className="panel">
        <h2>Fontes oficiais usadas nesta tela</h2>
        <div className="source-links">
          {fontes.map((fonte) => (
            <a key={fonte.href} href={fonte.href} target="_blank" rel="noreferrer">
              {fonte.label}
            </a>
          ))}
        </div>
      </section>
    </section>
  );
}
