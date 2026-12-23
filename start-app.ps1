# Threads 스튜디오 실행기 — 서버 + cloudflared 터널을 띄우고 접속 URL을 출력.
# 더블클릭(start-app.bat)으로 언제든 다시 실행 가능. (PC 켜져 있는 동안 유지)
$ErrorActionPreference = 'SilentlyContinue'
$dir = Split-Path -Parent $MyInvocation.MyCommand.Path
Set-Location $dir

Write-Output "[1/3] 서버 확인/시작..."
$srvUp = $false
try { $srvUp = (Invoke-WebRequest "http://localhost:3000/api/status" -TimeoutSec 3 -UseBasicParsing).StatusCode -eq 200 } catch {}
if (-not $srvUp) {
  Start-Process -FilePath "node" -ArgumentList "server.js" -WorkingDirectory $dir -WindowStyle Hidden -RedirectStandardOutput "$dir\server.out.log" -RedirectStandardError "$dir\server.err.log"
  Start-Sleep 4
  Write-Output "    서버 새로 시작함"
} else { Write-Output "    서버 이미 실행 중" }

Write-Output "[2/3] 터널(cloudflared) 시작..."
Get-Process cloudflared -ErrorAction SilentlyContinue | Stop-Process -Force -ErrorAction SilentlyContinue
Remove-Item "$dir\tunnel.log","$dir\tunnel.out.log" -ErrorAction SilentlyContinue
Start-Process -FilePath "C:\Program Files (x86)\cloudflared\cloudflared.exe" -ArgumentList "tunnel --url http://localhost:3000 --no-autoupdate" -WindowStyle Hidden -RedirectStandardOutput "$dir\tunnel.out.log" -RedirectStandardError "$dir\tunnel.log"

Write-Output "[3/3] 접속 URL 생성 대기..."
$url = $null
for ($i = 0; $i -lt 25; $i++) {
  Start-Sleep 2
  $c = ""
  if (Test-Path "$dir\tunnel.log") { $c += (Get-Content "$dir\tunnel.log" -Raw) }
  if (Test-Path "$dir\tunnel.out.log") { $c += (Get-Content "$dir\tunnel.out.log" -Raw) }
  $m = [regex]::Match($c, "https://[a-z0-9-]+\.trycloudflare\.com")
  if ($m.Success) { $url = $m.Value; break }
}
if ($url) {
  Set-Content "$dir\current-url.txt" $url
  Write-Output ""
  Write-Output "======================================================"
  Write-Output "  접속 주소:  $url"
  Write-Output "  (current-url.txt 에도 저장됨)"
  Write-Output "======================================================"
} else {
  Write-Output "URL 생성 실패 — tunnel.log 확인 필요"
}
