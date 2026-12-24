param([string]$DataRoot = (Join-Path $HOME '.duo-bridge'), [switch]$Refresh)
$ErrorActionPreference = 'Stop'
$env:PSModulePath = (Join-Path $PSHOME 'Modules') + ';' + $env:PSModulePath
Import-Module (Join-Path $PSHOME 'Modules\Microsoft.PowerShell.Utility\Microsoft.PowerShell.Utility.psd1')
Import-Module (Join-Path $PSHOME 'Modules\Microsoft.PowerShell.Security\Microsoft.PowerShell.Security.psd1')
$architecture = [System.Runtime.InteropServices.RuntimeInformation]::OSArchitecture.ToString()
$platform = switch ($architecture) {
  'X64' { 'windows_amd64' }
  'ARM64' { 'windows_arm64' }
  default { throw 'Antigravity CLI is not available for this processor.' }
}
$cliDir = Join-Path $DataRoot 'bin'
$cliPath = Join-Path $cliDir 'agy.exe'
$globalCli = Join-Path $env:LOCALAPPDATA 'agy\bin\agy.exe'
if (!$Refresh) {
  if (Test-Path -LiteralPath $globalCli -PathType Leaf) { return $globalCli }
  if (Test-Path -LiteralPath $cliPath -PathType Leaf) { return $cliPath }
  $installed = Get-Command agy.exe -ErrorAction SilentlyContinue | Select-Object -First 1
  if ($installed) { return $installed.Source }
}
$repo = Split-Path -Parent $PSScriptRoot
$staged = Join-Path $repo '.tools\agy.exe'
$manifestUrl = "https://antigravity-cli-auto-updater-974169037036.us-central1.run.app/manifests/$platform.json"
$manifest = (curl.exe --fail --silent --show-error --max-time 40 --retry 2 $manifestUrl) | ConvertFrom-Json
if ($LASTEXITCODE -ne 0 -or $manifest.sha512 -notmatch '^[a-fA-F0-9]{128}$' -or
    ([uri]$manifest.url).Scheme -ne 'https' -or ([uri]$manifest.url).Host -ne 'storage.googleapis.com') {
  throw 'Cannot verify the official Google CLI manifest.'
}
[void](New-Item -ItemType Directory -Path $cliDir -Force)
$download = Join-Path $cliDir ('agy-download-' + [guid]::NewGuid().ToString() + '.exe')
if ((Test-Path -LiteralPath $staged -PathType Leaf) -and ((Get-FileHash -LiteralPath $staged -Algorithm SHA512).Hash -eq $manifest.sha512)) {
  Copy-Item -LiteralPath $staged -Destination $download
} else {
  Write-Host 'Downloading the official Antigravity CLI...'
  curl.exe --fail --silent --show-error --location --proto '=https' --max-time 420 --retry 2 $manifest.url -o $download
  if ($LASTEXITCODE -ne 0) { throw 'CLI download failed.' }
}
if ((Get-FileHash -LiteralPath $download -Algorithm SHA512).Hash -ne $manifest.sha512) { throw 'CLI hash does not match.' }
$signature = Get-AuthenticodeSignature -LiteralPath $download
if ($signature.Status -ne 'Valid' -or $signature.SignerCertificate.Subject -notmatch '(^|, )CN=Google LLC(,|$)') {
  throw 'CLI is not signed by Google LLC.'
}
if (Test-Path -LiteralPath $cliPath) {
  if (!$Refresh) { throw 'Another installation already exists.' }
  $backupName = 'agy-' + (Get-Date -Format 'yyyyMMddHHmmss') + '.exe.bak'
  Rename-Item -LiteralPath $cliPath -NewName $backupName
}
Rename-Item -LiteralPath $download -NewName 'agy.exe'
return $cliPath
