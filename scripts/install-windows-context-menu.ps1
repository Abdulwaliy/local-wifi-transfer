$ErrorActionPreference = 'Stop'
$batPath = (Resolve-Path (Join-Path $PSScriptRoot 'share-folder.bat')).Path
$regPath = 'HKCU:\Software\Classes\Directory\shell\WiFiDrop'
$cmdPath = Join-Path $regPath 'command'

New-Item -Path $regPath -Force | Out-Null
Set-ItemProperty -Path $regPath -Name '(Default)' -Value 'Share with Wi-Fi Drop'

New-Item -Path $cmdPath -Force | Out-Null
Set-ItemProperty -Path $cmdPath -Name '(Default)' -Value "`"$batPath`" `"%1`""

Write-Host "Installed Windows Explorer context menu: 'Share with Wi-Fi Drop'"
