param([string]$PgBin = 'D:\PostgreSQL\bin', [int]$Port = 55439)
$ErrorActionPreference = 'Stop'
# 从 PATH 使用当前 Node；执行前请切换 Node 22。仅启动独立测试集群，不访问应用数据库。
if ((& node --version) -notmatch '^v22\.') { throw '请先切换 Node 22' }
foreach ($exe in @('initdb.exe','pg_ctl.exe')) { if (!(Test-Path -LiteralPath (Join-Path $PgBin $exe))) { throw "找不到 $exe；请指定已安装的 PostgreSQL 16 bin 目录" } }
if ((& (Join-Path $PgBin 'postgres.exe') --version) -notmatch '16\.') { throw '本地测试固定 PostgreSQL 16' }
if (Get-NetTCPConnection -LocalPort $Port -State Listen -ErrorAction SilentlyContinue) { throw '测试端口已被占用，请使用 -Port 指定空闲端口' }
$repo = Split-Path (Split-Path $PSScriptRoot -Parent) -Parent
$testRoot = Join-Path $repo ('tmp\postgres-test-' + [guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Path $testRoot -Force | Out-Null
$bytes = New-Object byte[] 24
$rng = [Security.Cryptography.RandomNumberGenerator]::Create(); $rng.GetBytes($bytes); $rng.Dispose()
$password = [BitConverter]::ToString($bytes).Replace('-','').ToLowerInvariant()
$passwordFile = Join-Path $testRoot 'password.txt'
[IO.File]::WriteAllText($passwordFile,$password)
$cluster = Join-Path $testRoot 'data'
$previous = $env:POSTGRES_TEST_URL
$started = $false
try {
  & (Join-Path $PgBin 'initdb.exe') -D $cluster -U huobao_test --auth=scram-sha-256 "--pwfile=$passwordFile" --encoding=UTF8 --locale=C
  if ($LASTEXITCODE -ne 0) { throw '临时集群初始化失败' }
  & (Join-Path $PgBin 'pg_ctl.exe') -D $cluster -l (Join-Path $testRoot 'server.log') -o "-h 127.0.0.1 -p $Port" -w start
  if ($LASTEXITCODE -ne 0) { throw '临时集群启动失败' }; $started = $true
  $env:POSTGRES_TEST_URL = "postgresql://huobao_test:${password}@127.0.0.1:${Port}/postgres"
  Push-Location (Join-Path $repo 'backend')
  try { & node --import tsx scripts/test-databases.ts; if ($LASTEXITCODE -ne 0) { throw '数据库验收未通过' } } finally { Pop-Location }
} finally {
  $env:POSTGRES_TEST_URL = $previous
  if ($started) { & (Join-Path $PgBin 'pg_ctl.exe') -D $cluster -m fast -w stop }
  Remove-Item -LiteralPath $passwordFile -Force -ErrorAction SilentlyContinue
  # 保留临时集群目录供排查，不递归删除；位于 Git 忽略的 tmp 下。
  $password = $null
}
