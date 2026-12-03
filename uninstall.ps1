$ErrorActionPreference = 'Stop'
$ScriptDir = Split-Path -Parent $MyInvocation.MyCommand.Path
Write-Host "正在卸载 agy-family-quota..." -ForegroundColor Yellow
node (Join-Path $ScriptDir "scripts\install.mjs") --uninstall @args
