$ErrorActionPreference = 'Stop'
$ScriptDir = Split-Path -Parent $MyInvocation.MyCommand.Path
Write-Host "正在安装 agy-family-quota（家庭周额度统计插件）..." -ForegroundColor Cyan
node (Join-Path $ScriptDir "scripts\install.mjs")
