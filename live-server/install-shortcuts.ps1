# Ярлик Cinema King LIVE на робочому столі та автозапуск сервера разом із Windows
$dir = Split-Path -Parent $MyInvocation.MyCommand.Path
$sh = New-Object -ComObject WScript.Shell

$desk = $sh.CreateShortcut((Join-Path ([Environment]::GetFolderPath('Desktop')) 'Cinema King LIVE.lnk'))
$desk.TargetPath = Join-Path $dir 'start.bat'
$desk.WorkingDirectory = $dir
$desk.Description = 'Cinema King LIVE: сервер TikTok + Telegram-бот'
$desk.Save()

$auto = $sh.CreateShortcut((Join-Path ([Environment]::GetFolderPath('Startup')) 'Cinema King LIVE server.lnk'))
$auto.TargetPath = Join-Path $dir 'server-only.bat'
$auto.WorkingDirectory = $dir
$auto.WindowStyle = 7
$auto.Description = 'Cinema King LIVE: автозапуск сервера'
$auto.Save()

Write-Host 'Ярлики створено:' $desk.FullName '|' $auto.FullName
