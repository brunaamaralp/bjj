@echo off
rem ===========================================================================
rem  Configura a catraca Control iD (iDBlock) para falar com o Nave (Push + Monitor).
rem  Roda UMA vez, num PC Windows na MESMA rede da catraca. Usa so cmd + curl.exe
rem  (curl vem no Windows 10 1803+ e no Windows 11). Nao usa PowerShell.
rem
rem  Uso:
rem    catraca-configurar.bat <IP> "<SENHA>" <TOKEN> [PERIODO] [LOGIN]
rem
rem    IP       IP da catraca na rede local (ex.: 192.168.18.147)
rem    SENHA    senha da interface web da catraca. Use aspas. Nao pode conter " nem \
rem    TOKEN    valor de CATRACA_MONITOR_TOKEN (letras, numeros, - e _)
rem    PERIODO  push_request_period em segundos. Padrao 15 (producao). Use 5 nos testes.
rem    LOGIN    usuario da interface web. Padrao: Admin
rem
rem  Variavel opcional: CATRACA_HOST (padrao catraca.navefit.com)
rem
rem  Etapas: login -> backup da configuracao atual em arquivo -> mostra o que muda ->
rem  pede confirmacao -> set_configuration -> le de novo e mostra -> logout.
rem  Para desfazer: catraca-restaurar.bat <IP> "<SENHA>" <arquivo-de-backup>
rem ===========================================================================
setlocal DisableDelayedExpansion

set "IP=%~1"
set "SENHA=%~2"
set "TOKEN=%~3"
set "PERIODO=%~4"
set "LOGIN=%~5"
if "%PERIODO%"=="" set "PERIODO=15"
if "%LOGIN%"=="" set "LOGIN=Admin"
if "%CATRACA_HOST%"=="" (set "HOST=catraca.navefit.com") else (set "HOST=%CATRACA_HOST%")

if "%IP%"=="" goto :uso
if "%SENHA%"=="" goto :uso
if "%TOKEN%"=="" goto :uso

where curl >nul 2>nul || (echo [ERRO] curl.exe nao encontrado. Precisa do Windows 10 1803 ou mais novo. & exit /b 1)

echo %IP%| findstr /r /x "[0-9.:]*" >nul || (echo [ERRO] IP invalido: %IP% & exit /b 1)
echo %TOKEN%| findstr /r /x "[A-Za-z0-9_-]*" >nul || (echo [ERRO] TOKEN so pode ter letras, numeros, - e _ & exit /b 1)
echo %PERIODO%| findstr /r /x "[0-9]*" >nul || (echo [ERRO] PERIODO deve ser um numero de segundos & exit /b 1)

set "PASTA=%TEMP%\catraca-nave-%RANDOM%"
mkdir "%PASTA%" >nul 2>nul
for /f "tokens=1-3 delims=/:. " %%a in ("%TIME: =0%") do set "HORA=%%a%%b%%c"
set "BACKUP=%~dp0catraca-backup-%IP::=-%-%DATE:/=-%-%HORA%.json"
set "BACKUP=%BACKUP: =%"

setlocal EnableDelayedExpansion
rem --- Corpos JSON (delayed expansion: & | < > na senha nao quebram o cmd) ---
> "%PASTA%\login.json" echo {"login":"!LOGIN!","password":"!SENHA!"}
> "%PASTA%\campos.json" echo {"push_server":["push_remote_address","push_request_period","push_request_timeout"],"monitor":["hostname","port","path","request_timeout","infer","alive_interval"]}
> "%PASTA%\nova.json" echo {"push_server":{"push_remote_address":"!HOST!:80","push_request_period":"!PERIODO!","push_request_timeout":"15000"},"monitor":{"hostname":"!HOST!","port":"80","path":"api/catraca/notif/!TOKEN!","request_timeout":"5000","infer":"0","alive_interval":"60000"}}
endlocal

echo.
echo == 1/5 Login em http://%IP%/login.fcgi
curl -sS -f --max-time 10 -H "Content-Type: application/json" --data-binary "@%PASTA%\login.json" "http://%IP%/login.fcgi" -o "%PASTA%\sessao.json"
if errorlevel 1 (echo [ERRO] Login falhou. Confira IP, usuario e senha. & goto :fim_erro)
set "SESSION="
for /f usebackq^ tokens^=4^ delims^=^" %%a in ("%PASTA%\sessao.json") do set "SESSION=%%a"
if "%SESSION%"=="" (echo [ERRO] Resposta sem session: & type "%PASTA%\sessao.json" & goto :fim_erro)
echo     ok

echo.
echo == 2/5 Backup da configuracao atual
curl -sS -f --max-time 10 -H "Content-Type: application/json" --data-binary "@%PASTA%\campos.json" "http://%IP%/get_configuration.fcgi?session=%SESSION%" -o "%BACKUP%"
if errorlevel 1 (echo [ERRO] get_configuration falhou. & goto :fim_erro)
echo     salvo em: %BACKUP%

echo.
echo == 3/5 O que vai mudar
echo --- ATUAL:
type "%BACKUP%"
echo.
echo --- NOVO:
type "%PASTA%\nova.json"
echo.
echo     push_request_period = %PERIODO% s   (5 nos testes, 15 em producao)
echo.
set "OK="
set /p "OK=Digite SIM para aplicar: "
if /i not "%OK%"=="SIM" (echo Nada foi alterado. & goto :logout)

echo.
echo == 4/5 Aplicando set_configuration
curl -sS -f --max-time 10 -H "Content-Type: application/json" --data-binary "@%PASTA%\nova.json" "http://%IP%/set_configuration.fcgi?session=%SESSION%" -o "%PASTA%\set.json"
if errorlevel 1 (echo [ERRO] set_configuration falhou. Nada deve ter mudado; confira com o backup. & goto :logout_erro)
type "%PASTA%\set.json"
echo.

echo.
echo == 5/5 Configuracao lida de novo da catraca
curl -sS -f --max-time 10 -H "Content-Type: application/json" --data-binary "@%PASTA%\campos.json" "http://%IP%/get_configuration.fcgi?session=%SESSION%"
echo.
echo.
echo Pronto. Guarde o backup: %BACKUP%
echo Para desfazer: catraca-restaurar.bat %IP% "SENHA" "%BACKUP%"

:logout
curl -sS --max-time 5 -H "Content-Type: application/json" --data-binary "{}" "http://%IP%/logout.fcgi?session=%SESSION%" >nul 2>nul
rmdir /s /q "%PASTA%" >nul 2>nul
endlocal
exit /b 0

:logout_erro
curl -sS --max-time 5 -H "Content-Type: application/json" --data-binary "{}" "http://%IP%/logout.fcgi?session=%SESSION%" >nul 2>nul
:fim_erro
rmdir /s /q "%PASTA%" >nul 2>nul
endlocal
exit /b 1

:uso
echo Uso: catraca-configurar.bat ^<IP^> "^<SENHA^>" ^<TOKEN^> [PERIODO] [LOGIN]
echo Ex.: catraca-configurar.bat 192.168.18.147 "minhasenha" abc123token 5
exit /b 1
