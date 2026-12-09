# AI-assisted: see AI-ATTRIBUTION.md
# Run locally in PowerShell; password is prompted securely, never saved or printed.
param([switch]$CleanupOnly)
$ErrorActionPreference = 'Stop'
$previousPassword = $env:JP_PASSWORD
$previousOptIn = $env:RUN_CURRENT_DATA_BASELINE
$previousCleanup = $env:BASELINE_CLEANUP_ONLY
$secret = $null
Push-Location (Join-Path $PSScriptRoot '../..')
try {
    $env:RUN_CURRENT_DATA_BASELINE = 'true'
    $env:BASELINE_CLEANUP_ONLY = $CleanupOnly.IsPresent.ToString().ToLowerInvariant()
    if (-not $CleanupOnly -and -not $env:JP_PASSWORD) {
        $secret = Read-Host 'Password for existing @jp account' -AsSecureString
        $pointer = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($secret)
        try { $env:JP_PASSWORD = [Runtime.InteropServices.Marshal]::PtrToStringBSTR($pointer) }
        finally { [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($pointer) }
    }
    & npm.cmd run test:baseline:current
    if ($LASTEXITCODE -ne 0) { throw 'Baseline failed; inspect the report and use -CleanupOnly if cleanup was not verified.' }
}
finally {
    $env:JP_PASSWORD = $previousPassword
    $env:RUN_CURRENT_DATA_BASELINE = $previousOptIn
    $env:BASELINE_CLEANUP_ONLY = $previousCleanup
    if ($secret) { $secret.Dispose() }
    Pop-Location
}
