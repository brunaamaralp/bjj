@echo off
rem ===========================================================================
rem  Restaura na catraca Control iD a configuracao salva por catraca-configurar.bat.
rem  O arquivo de backup e a resposta de get_configuration, no mesmo formato que
rem  set_configuration aceita ({"push_server":{...},"monitor":{...}}).
rem
rem  Uso:
rem    catraca-restaurar.bat <IP> "<SENHA>" "<ARQUIVO-DE-BACKUP>" [LOGIN]
rem ===========================================================================
setlocal DisableDelayedExpansion

set "IP=%~1"
set "SENHA=%~2"
set "ARQ=%~3"
set "LOGIN=%~4"
if "%LOGIN%"=="" set "LOGIN=Admin"

if "%IP%"=="" goto :uso
if "%SENHA%"=="" goto :uso
if "%ARQ%"=="" goto :uso
if not exist "%ARQ%" (echo [ERRO] Arquivo nao encontrado: %ARQ% & exit /b 1)
where curl >nul 2>nul || (echo [ERRO] curl.exe nao encontrado. & exit /b 1)
echo %IP%| findstr /r /x "[0-9.:]*" >nul || (echo [ERRO] IP invalido: %IP% & exit /b 1)
findstr /c:"push_server" /c:"monitor" "%ARQ%" >nul || (echo [ERRO] O arquivo nao parece um backup de configuracao. & exit /b 1)

set "PASTA=%TEMP%\catraca-nave-%RANDOM%"
mkdir "%PASTA%" >nul 2>nul
setlocal EnableDelayedExpansion
> "%PASTA%\login.json" echo {"login":"!LOGIN!","password":"!SENHA!"}
endlocal

echo == Configuracao que sera restaurada:
type "%ARQ%"
echo.
set "OK="
set /p "OK=Digite SIM para restaurar: "
if /i not "%OK%"=="SIM" (echo Nada foi alterado. & rmdir /s /q "%PASTA%" & exit /b 0)

curl -sS -f --max-time 10 -H "Content-Type: application/json" --data-binary "@%PASTA%\login.json" "http://%IP%/login.fcgi" -o "%PASTA%\sessao.json"
if errorlevel 1 (echo [ERRO] Login falhou. & rmdir /s /q "%PASTA%" & exit /b 1)
set "SESSION="
for /f usebackq^ tokens^=4^ delims^=^" %%a in ("%PASTA%\sessao.json") do set "SESSION=%%a"
if "%SESSION%"=="" (echo [ERRO] Resposta sem session. & rmdir /s /q "%PASTA%" & exit /b 1)

curl -sS -f --max-time 10 -H "Content-Type: application/json" --data-binary "@%ARQ%" "http://%IP%/set_configuration.fcgi?session=%SESSION%"
if errorlevel 1 (echo [ERRO] set_configuration falhou.) else (echo. & echo Configuracao restaurada.)
curl -sS --max-time 5 -H "Content-Type: application/json" --data-binary "{}" "http://%IP%/logout.fcgi?session=%SESSION%" >nul 2>nul
rmdir /s /q "%PASTA%" >nul 2>nul
endlocal
exit /b 0

:uso
echo Uso: catraca-restaurar.bat ^<IP^> "^<SENHA^>" "^<ARQUIVO-DE-BACKUP^>" [LOGIN]
exit /b 1
