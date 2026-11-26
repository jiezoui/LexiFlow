param(
  [string]$ApiBase = "http://127.0.0.1:18080"
)

$WorkerDir = Split-Path -Parent $MyInvocation.MyCommand.Path
$PythonExe = Join-Path $WorkerDir ".venv\Scripts\python.exe"
if (-not (Test-Path $PythonExe)) {
  Write-Error "Missing .venv at $PythonExe"
  exit 1
}

if (-not $env:LEXIFLOW_API_BASE) { $env:LEXIFLOW_API_BASE = $ApiBase }
if (-not $env:LEXIFLOW_WHISPER_DEVICE) { $env:LEXIFLOW_WHISPER_DEVICE = "auto" }
if (-not $env:LEXIFLOW_WHISPER_COMPUTE_TYPE) { $env:LEXIFLOW_WHISPER_COMPUTE_TYPE = "auto" }
if (-not $env:LEXIFLOW_WHISPER_EN_MODEL -and $env:LEXIFLOW_WHISPER_MODEL -and
    (Test-Path -LiteralPath $env:LEXIFLOW_WHISPER_MODEL -PathType Container)) {
  $env:LEXIFLOW_WHISPER_EN_MODEL = $env:LEXIFLOW_WHISPER_MODEL
}
if (-not $env:HF_HUB_DISABLE_XET) { $env:HF_HUB_DISABLE_XET = "1" }
if (-not $env:HF_HUB_DOWNLOAD_TIMEOUT) { $env:HF_HUB_DOWNLOAD_TIMEOUT = "600" }
if (-not $env:HF_ENDPOINT) { $env:HF_ENDPOINT = "https://hf-mirror.com" }

& $PythonExe -u (Join-Path $WorkerDir "worker.py")
