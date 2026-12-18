$regPath = 'HKCU:\Software\Classes\Directory\shell\WiFiDrop'
if (Test-Path $regPath) {
  Remove-Item -Path $regPath -Recurse -Force
  Write-Host "Removed 'Share with Wi-Fi Drop' from Windows Explorer context menu."
} else {
  Write-Host 'Context menu entry not found.'
}
