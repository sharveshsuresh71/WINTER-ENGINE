param(
    [string]$TestFile
)

# Make path absolute if relative
if (-not (Test-Path $TestFile)) {
    $TestFile = Join-Path (Get-Location -PSProvider FileSystem) $TestFile
}

Write-Host "Running tests from: $TestFile" -ForegroundColor Cyan

$cmd = "node --test --test-timeout=120000 `"$TestFile`""
Write-Host "Executing: $cmd" -ForegroundColor Yellow

$output = & powershell -Command $cmd 2>&1

Write-Host "`n=== OUTPUT ===`n$output`n=== END OUTPUT ===`n"