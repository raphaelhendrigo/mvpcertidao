<#
.SYNOPSIS
  Gera um pacote ZIP SEGURO do projeto, a partir do conteudo VERSIONADO.

.DESCRIPTION
  Motivo: docs/seguranca/INCIDENTE_EMPACOTAMENTO_2026_07_25.md. Um ZIP feito a
  partir do DIRETORIO inclui tudo o que esta em disco - inclusive `.env`,
  `data/`, `logs/`, `.git/` e `node_modules/`, que o `.gitignore` protege no
  repositorio mas nao no sistema de arquivos.

  Este script NAO copia arquivos do diretorio. Ele usa `git archive`, que exporta
  exatamente o que esta RASTREADO no commit - arquivos ignorados e nao rastreados
  ficam de fora por construcao, nao por lista de exclusao.

  Defesa em profundidade, nesta ordem:
    1. exige working tree limpo (o pacote precisa corresponder a um commit);
    2. `git archive` do commit (nunca do diretorio);
    3. remocao de padroes proibidos que porventura estejam rastreados;
    4. ABERTURA do ZIP final e varredura das entradas;
    5. FALHA (e apaga o pacote) se qualquer padrao proibido estiver presente.

  Nao le nem imprime valores de segredo.

.EXAMPLE
  npm run project:bundle:safe
  .\scripts\export-project-safe.ps1 -Saida C:\temp -PermitirSujo
#>
[CmdletBinding()]
param(
  # Diretorio onde o ZIP sera gravado. Padrao: pasta acima do repositorio, para
  # que o pacote NAO caia dentro da arvore do projeto.
  [string]$Saida = "",
  # Gera mesmo com working tree suja (o pacote seguira o ultimo commit; o que
  # nao estiver commitado NAO entra). Use conscientemente.
  [switch]$PermitirSujo
)

$ErrorActionPreference = "Stop"

function Info($m) { Write-Host "[bundle] $m" -ForegroundColor Cyan }
function Warn($m) { Write-Host "[bundle] $m" -ForegroundColor Yellow }
function Falha($m) { Write-Host "[bundle] FALHA: $m" -ForegroundColor Red }

# Padroes que JAMAIS podem estar no pacote. Avaliados contra o caminho de cada
# entrada do ZIP, em minusculas e com barras normais.
$PROIBIDOS = @(
  # `.env` real e variantes locais. `.env.example` / `.env.sample` sao TEMPLATES
  # sem segredo, rastreados de proposito, e devem entrar no pacote.
  @{ Nome = ".env";            Regex = '(^|/)\.env$|(^|/)\.env\.(?!example$|sample$|template$)' },
  @{ Nome = "diretorio data/"; Regex = '(^|/)data/' },
  @{ Nome = "logs";            Regex = '(^|/)logs?/' },
  @{ Nome = "node_modules";    Regex = '(^|/)node_modules/' },
  @{ Nome = "dist";            Regex = '(^|/)dist/' },
  @{ Nome = "diretorio .git";  Regex = '(^|/)\.git/' },
  @{ Nome = "banco SQLite";    Regex = '\.sqlite(-|$)' },
  @{ Nome = "backup .bak";     Regex = '\.bak$' },
  @{ Nome = "lock de escrita"; Regex = '\.writelock$' },
  @{ Nome = "ZIP aninhado";    Regex = '\.zip$' },
  # Inventario restrito de CNPJs: contem CNPJ completo e nome empresarial.
  # Ja e ignorado pelo Git, mas o padrao fica aqui como defesa em profundidade.
  @{ Nome = "planilha restrita (xlsx)"; Regex = '\.xlsx$' },
  @{ Nome = "Fundamentacao Teorica (direito autoral)"; Regex = 'fundamenta.*te.*rica.*\.pdf$' },
  @{ Nome = "chave privada";   Regex = '\.(pem|pfx|p12|key)$' }
)

try {
  # --- 0) Contexto do repositorio -------------------------------------------
  $raiz = (& git rev-parse --show-toplevel 2>$null)
  if (-not $raiz) { throw "Este diretorio nao e um repositorio Git." }
  $raiz = $raiz.Trim()
  Set-Location $raiz

  $branch = (& git rev-parse --abbrev-ref HEAD).Trim()
  $commit = (& git rev-parse HEAD).Trim()
  $commitCurto = $commit.Substring(0, 7)

  # --- 1) Working tree limpo -------------------------------------------------
  $sujo = & git status --porcelain
  if ($sujo) {
    $rastreadosSujos = $sujo | Where-Object { $_ -notmatch '^\?\?' }
    if ($rastreadosSujos -and -not $PermitirSujo) {
      Falha "working tree suja. O pacote deve corresponder a um commit."
      $rastreadosSujos | ForEach-Object { Write-Host "         $_" }
      throw "Commite (ou descarte) as alteracoes, ou use -PermitirSujo cientemente."
    }
    if ($rastreadosSujos) { Warn "working tree suja: o pacote seguira o commit $commitCurto, nao o disco." }
    $naoRastreados = ($sujo | Where-Object { $_ -match '^\?\?' } | Measure-Object).Count
    if ($naoRastreados -gt 0) { Info "$naoRastreados arquivo(s) nao rastreado(s) ficarao de FORA (correto)." }
  }

  # --- 2) Destino ------------------------------------------------------------
  if ($Saida -eq "") { $Saida = Split-Path -Parent $raiz }
  if (-not (Test-Path $Saida)) { New-Item -ItemType Directory -Force $Saida | Out-Null }
  $nomeRepo = Split-Path -Leaf $raiz
  $carimbo = Get-Date -Format 'yyyyMMdd-HHmmss'
  $zip = Join-Path $Saida "$nomeRepo-$commitCurto-$carimbo.zip"
  if ((Resolve-Path $Saida).Path.StartsWith((Resolve-Path $raiz).Path, [StringComparison]::OrdinalIgnoreCase)) {
    Warn "O destino esta DENTRO do repositorio. `*.zip` esta no .gitignore, mas prefira uma pasta externa."
  }

  # --- 3) git archive: exporta o COMMIT, nunca o diretorio -------------------
  Info "Gerando pacote a partir de git archive ($branch @ $commitCurto)..."
  & git archive --format=zip --output="$zip" HEAD
  if ($LASTEXITCODE -ne 0) { throw "git archive falhou (exit $LASTEXITCODE)." }
  if (-not (Test-Path $zip)) { throw "git archive nao produziu o arquivo." }

  # --- 4) Auditoria DENTRO do ZIP -------------------------------------------
  Info "Auditando as entradas do pacote..."
  Add-Type -AssemblyName System.IO.Compression.FileSystem | Out-Null
  $arquivo = [System.IO.Compression.ZipFile]::OpenRead($zip)
  try {
    $entradas = @($arquivo.Entries | ForEach-Object { $_.FullName })
  } finally {
    $arquivo.Dispose()
  }

  $violacoes = @()
  foreach ($entrada in $entradas) {
    $normalizado = ($entrada -replace '\\', '/').ToLowerInvariant()
    foreach ($p in $PROIBIDOS) {
      if ($normalizado -match $p.Regex) {
        $violacoes += "[$($p.Nome)] $entrada"
      }
    }
  }

  if ($violacoes.Count -gt 0) {
    Falha "padroes proibidos encontrados DENTRO do pacote:"
    $violacoes | Select-Object -First 40 | ForEach-Object { Write-Host "         $_" -ForegroundColor Red }
    Remove-Item $zip -Force
    throw "Pacote APAGADO por conter $($violacoes.Count) item(ns) sensivel(is)."
  }

  Info "Auditoria OK: $($entradas.Count) entradas, nenhum padrao proibido."

  # --- 5) Manifesto ----------------------------------------------------------
  $hash = (Get-FileHash $zip -Algorithm SHA256).Hash
  $tamanhoMb = [math]::Round((Get-Item $zip).Length / 1MB, 2)
  $manifesto = Join-Path $Saida ([System.IO.Path]::GetFileNameWithoutExtension($zip) + ".MANIFESTO.txt")

  @"
PACOTE SEGURO - $nomeRepo
==================================================================
Gerado em      : $(Get-Date -Format 'yyyy-MM-dd HH:mm:ss K')
Branch         : $branch
Commit         : $commit
Arquivo        : $(Split-Path -Leaf $zip)
Tamanho        : $tamanhoMb MB
SHA-256        : $hash
Entradas       : $($entradas.Count)
Origem         : git archive HEAD (conteudo VERSIONADO; nunca o diretorio)

EXCLUIDO POR CONSTRUCAO (nao rastreado / ignorado):
  .env, data/, logs/, node_modules/, dist/, .git/, *.sqlite, *.bak,
  *.writelock, *.zip, Fundamentacao Teorica*.pdf, chaves privadas

AUDITORIA: as entradas do ZIP foram verificadas uma a uma contra a lista de
padroes proibidos. Nenhuma correspondencia. Caso houvesse, o pacote teria sido
APAGADO e o script falharia.

AVISO: este pacote contem o codigo-fonte do MVP. Nao contem segredos, banco
local, logs nem a base institucional etcm. Ainda assim, trate-o conforme a
politica de compartilhamento do TCM-SP.
"@ | Set-Content -Path $manifesto -Encoding utf8

  Info "Pacote   : $zip"
  Info "Manifesto: $manifesto"
  Info "SHA-256  : $hash"
  Info "Concluido."
  exit 0
}
catch {
  Falha $_.Exception.Message
  exit 1
}
