import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, existsSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { createServer } from 'node:net'
import type { AddressInfo } from 'node:net'

test('无效驱动、缺少 URL、PostgreSQL 连接失败时均不回退 SQLite', async () => {
  const dir=mkdtempSync(path.join(tmpdir(),'huobao-fail-closed-')),file=path.join(dir,'must-not-exist.sqlite3')
  const listener=createServer();await new Promise<void>(resolve=>listener.listen(0,'127.0.0.1',resolve))
  const port=(listener.address() as AddressInfo).port;await new Promise<void>(resolve=>listener.close(()=>resolve()))
  const scenarios=[
    {driver:'mysql',url:undefined,message:/DB_DRIVER 仅支持/},
    {driver:'postgres',url:undefined,message:/必须提供 POSTGRES_URL/},
    {driver:'postgres',url:`postgresql://synthetic:synthetic-test-password@127.0.0.1:${port}/never`,message:/PostgreSQL 连接失败/},
  ]
  try {for(const scenario of scenarios){
    const result=spawnSync(process.execPath,['--import','tsx','--input-type=module','--eval',"await import('./src/db/index.ts')"],{env:{...process.env,DB_DRIVER:scenario.driver,POSTGRES_URL:scenario.url,SQLITE_PATH:file,DOTENV_CONFIG_PATH:path.join(dir,'no-env')},encoding:'utf8',windowsHide:true,timeout:25000})
    assert.notEqual(result.status,0);assert.match(result.stderr,scenario.message)
    assert.doesNotMatch(result.stderr,/synthetic-test-password/);assert.equal(existsSync(file),false)
  }}finally{rmSync(dir,{recursive:true,force:true})}
})
