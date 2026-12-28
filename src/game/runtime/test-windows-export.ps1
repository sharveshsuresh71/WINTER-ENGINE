# WINTER ENGINE Windows export acceptance runner.
# Run from PowerShell: .\scripts\test-windows-export.ps1 -ProjectRoot . -ExportDirectory .\build\MyGame
[CmdletBinding()]
param(
  [string]$ProjectRoot = (Resolve-Path (Join-Path $PSScriptRoot "..")).Path,
  [Parameter(Mandatory=$true)][string]$ExportDirectory,
  [string]$GameExecutable = "",
  [switch]$LaunchGame
)
$ErrorActionPreference = "Stop"
$ProjectRoot = (Resolve-Path $ProjectRoot).Path
if (-not (Get-Command node -ErrorAction SilentlyContinue)) { throw "Node.js is required." }
$ExportPath = [System.IO.Path]::GetFullPath((Join-Path $ProjectRoot $ExportDirectory))
if (-not (Test-Path $ExportPath -PathType Container)) { throw "Export directory not found: $ExportPath" }
$Verifier = Join-Path $ProjectRoot "scripts\verify-windows-export.mjs"
$Args = @($Verifier, $ExportPath)
if ($GameExecutable) { $Args += "--require-exe" }
& node @Args
if ($LASTEXITCODE -ne 0) { throw "Export integrity verification failed." }
if ($GameExecutable) {
  $ExePath = [System.IO.Path]::GetFullPath((Join-Path $ExportPath $GameExecutable))
  if (-not (Test-Path $ExePath -PathType Leaf)) { throw "Game executable not found: $ExePath" }
  if ($LaunchGame) {
    $Process = Start-Process -FilePath $ExePath -WorkingDirectory (Split-Path $ExePath) -PassThru
    Start-Sleep -Seconds 5
    if ($Process.HasExited) { throw "Game exited during startup (exit code $($Process.ExitCode))." }
    Write-Host "Game launch smoke test passed; process id $($Process.Id). Close the game when finished."
  }
}
Write-Host "Windows export structural acceptance passed."
Write-Host "Manual checks still required: input, UI, audio, rendering, save/load, GPU device and long-session stability."
