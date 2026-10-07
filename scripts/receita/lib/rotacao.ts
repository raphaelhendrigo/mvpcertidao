/**
 * GUARDAS da rotação mensal da base RFB e da liberação de espaço. Módulo PURO
 * (testado em rotacao.test.ts): os scripts medem, este módulo decide.
 */

export type EntradaManifestoZip = { nome: string; bytes: number; sha256: string };

/**
 * ZIPs de um mês podem sair do disco quando: o arquivo local ainda confere com o
 * SHA-256 do manifesto (então é reabaixável e auditável), o banco do mês tem o
 * arquivo CONCLUIDO com o mesmo SHA e o mês foi publicado (troca atômica feita).
 */
export function conferirZipsParaRemocao(e: {
  mes: string;
  manifesto: EntradaManifestoZip[];
  locais: Array<{ nome: string; bytes: number; sha256: string }>;
  concluidosNoBanco: Array<{ nome: string; sha256: string }>;
  mesPublicado: string | null;
}): { removiveis: Array<{ nome: string; bytes: number }>; problemas: string[] } {
  const problemas: string[] = [];
  if (e.mesPublicado !== e.mes) problemas.push(`O banco do mês ${e.mes} não está publicado (rfb.metadados = ${e.mesPublicado ?? "nenhum"}).`);
  const removiveis: Array<{ nome: string; bytes: number }> = [];
  for (const l of e.locais) {
    const m = e.manifesto.find((x) => x.nome === l.nome);
    const c = e.concluidosNoBanco.find((x) => x.nome === l.nome);
    if (!m) problemas.push(`${l.nome}: ausente do manifesto (não seria reabaixável com conferência).`);
    else if (m.sha256 !== l.sha256 || m.bytes !== l.bytes) problemas.push(`${l.nome}: SHA-256 ou tamanho diverge do manifesto.`);
    else if (!c) problemas.push(`${l.nome}: não consta como CONCLUIDO no banco do mês.`);
    else if (c.sha256 !== l.sha256) problemas.push(`${l.nome}: importado com outro SHA-256.`);
    else removiveis.push({ nome: l.nome, bytes: l.bytes });
  }
  return { removiveis: problemas.length ? [] : removiveis, problemas };
}

/** Descartar um banco rfb_cnpj_AAAAMM: nunca o que o piloto usa nem o do manifesto em execução. */
export function avaliarDescarteBanco(e: { banco: string; confirmo: string | undefined; existe: boolean; emUsoPiloto: string | null; emUsoManifesto: string | null }): string[] {
  const p: string[] = [];
  if (!/^rfb_cnpj_\d{6}$/.test(e.banco)) p.push("Banco fora do padrão rfb_cnpj_AAAAMM.");
  if (e.confirmo !== e.banco) p.push(`Confirme com --confirmo ${e.banco}.`);
  if (!e.existe) p.push("Banco inexistente.");
  if (e.banco === e.emUsoPiloto) p.push("É o banco configurado no piloto.env (RFB_BASE_LOCAL_BANCO).");
  if (e.banco === e.emUsoManifesto) p.push("É o banco fixado no manifesto da release em execução.");
  return p;
}

/**
 * Operação de outra sessão em andamento? (processo rebaixado aberto, ou
 * consolidar.ts/emissao.ts/importador vivos). Com qualquer uma, NÃO reiniciar o
 * piloto. As linhas são linhas de comando de processos (Win32_Process).
 */
export function operacoesConcorrentes(linhasDeComando: string[], meuPid: number, pids: number[]): string[] {
  const alvo = /rebaixado-[\w-]+\.cmd|consolidar\.ts|emissao\.ts|ensaio-[\w-]+\.ts|importar-dados-abertos-cnpj\.ts|provisionar-revisores\.ts/i;
  return linhasDeComando.flatMap((l, i) => (pids[i] !== meuPid && alvo.test(l) ? [l.match(alvo)![0]] : []));
}

export type PassoRotacao = { id: string; descricao: string; comando: string; exigePilotoParado: boolean; automatico: boolean };

/**
 * PLANO da rotação mensal, com o piloto LIGADO até a troca: importar e verificar
 * não param nada; só a troca (configurar → instalar → parar → iniciar) reinicia,
 * e só depois de conferir que não há operação de outra sessão. O descarte do mês
 * anterior é OFERECIDO no fim, nunca automático.
 */
export function planejarRotacao(e: { mes: string; bancoAtual: string | null; descartarZips: boolean; sha?: string }): PassoRotacao[] {
  const banco = `rfb_cnpj_${e.mes.replace("-", "")}`;
  const pasta = `C:\\Users\\20386\\certidao\\rfb-dados-abertos\\${e.mes}`;
  const passos: PassoRotacao[] = [
    { id: "importar", descricao: `Importar ${e.mes} em ${banco} (preflight de disco e do limite do Express)`, exigePilotoParado: false, automatico: true,
      comando: `npx tsx scripts/receita/importar-dados-abertos-cnpj.ts --mes ${e.mes} --pasta ${pasta} --confirmo ${banco}${e.descartarZips ? " --baixar --descartar-zip-apos-importar" : ""}` },
    { id: "verificar", descricao: "Verificar a base com a identidade do runtime (rebaixado)", exigePilotoParado: false, automatico: true,
      comando: `powershell -NoProfile -File scripts/piloto-real/rebaixado.ps1 -Comando "npx tsx scripts/receita/verificar-base-local.ts --banco ${banco}" -Saida ../piloto-real/evidencias/rfb/verificacao-${banco}.txt` },
    { id: "concorrencia", descricao: "Conferir que não há operação de outra sessão (rebaixado-*.cmd, consolidar.ts, emissao.ts)", exigePilotoParado: false, automatico: true, comando: "(interno)" },
    { id: "configurar", descricao: `Apontar o piloto para ${banco} (piloto.env)`, exigePilotoParado: false, automatico: true,
      comando: `node scripts/piloto-real/release/configurar.mjs --rfb-banco ${banco}` },
    { id: "instalar", descricao: "Regerar o manifesto da release (o banco RFB é fixado nele)", exigePilotoParado: false, automatico: true,
      comando: `node scripts/piloto-real/release/instalar.mjs${e.sha ? ` --sha ${e.sha}` : ""}` },
    { id: "parar", descricao: "Parar o piloto (só ele; o 8081 não é tocado)", exigePilotoParado: false, automatico: true, comando: "node scripts/piloto-real/release/parar.mjs" },
    { id: "iniciar", descricao: "Iniciar o piloto com o token rebaixado", exigePilotoParado: true, automatico: true, comando: "powershell -NoProfile -File scripts/piloto-real/release/iniciar.ps1" },
    { id: "status", descricao: "Conferir status e smoke", exigePilotoParado: false, automatico: true,
      comando: "node scripts/piloto-real/release/status.mjs && node scripts/piloto-real/release/smoke.mjs" }
  ];
  if (e.bancoAtual && e.bancoAtual !== banco) {
    passos.push({ id: "descartar-anterior", descricao: `Oferecer o descarte de ${e.bancoAtual} (backup opcional)`, exigePilotoParado: false, automatico: false,
      comando: `npx tsx scripts/receita/descartar-banco-rfb.ts --banco ${e.bancoAtual} --confirmo ${e.bancoAtual} [--backup C:\\sqlbackup\\MVPCERTIDOES\\rfb]` });
  }
  return passos;
}
