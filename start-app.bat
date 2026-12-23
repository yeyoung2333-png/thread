@echo off
REM Threads 스튜디오 실행 — 더블클릭하면 서버+터널이 켜지고 접속주소가 뜹니다.
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0start-app.ps1"
echo.
echo 위 '접속 주소'를 브라우저에 붙여넣으세요. 이 창은 닫아도 됩니다.
pause
