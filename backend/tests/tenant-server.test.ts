import { postgresConnection } from '../src/db/connection.js'
import { migratePostgres } from '../src/db/postgres-migrations.js'
import { importSqlite } from '../src/db/postgres-import.js'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { spawn, execFileSync } from 'node:child_process'
import { createServer as netServer } from 'node:net'
import { createServer } from 'node:http'
import Database from 'better-sqlite3'
import { migrateAuth } from '../src/db/auth-migrations.js'
import { migrateTenants } from '../src/db/tenant-migrations.js'
import { initSqliteSchema } from '../src/db/sqlite-schema.js'
import { createAccount } from '../src/services/auth.js'
import { signedMediaUrl } from '../src/services/media-signatures.js'
import { tenantContext } from '../src/services/tenant-context.js'

test((process.env.TEST_DB_DRIVER || 'sqlite') + '：两家公司实际 HTTP 隔离、权限即时失效及并发模拟生图', { timeout: 60000 }, async () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'huobao-company-server-')), file = path.join(dir, 'test.sqlite3')
  const db = new Database(file)
  migrateAuth(db); initSqliteSchema(db)
  await createAccount(db, 'platform@example.test', 'platform-test-password', 'admin')
  migrateTenants(db)
  db.close()
  const driver = process.env.TEST_DB_DRIVER || 'sqlite'
  if (driver === 'postgres') { const target = await postgresConnection(process.env.POSTGRES_URL!); try { await migratePostgres(target); await importSqlite(file,target) } finally { await target.close() } }
  mkdirSync(path.join(dir, 'static')); mkdirSync(path.join(dir, 'frontend'))
  writeFileSync(path.join(dir, 'static', 'history.txt'), 'historical-media')
  writeFileSync(path.join(dir, 'frontend', 'index.html'), 'frontend fixture')
  const calls: string[] = []
  const upstream = createServer((req, res) => {
    if (req.url === '/movie.mp4') { res.setHeader('Content-Type','video/mp4'); res.end(Buffer.from('000000186674797069736f6d0000000069736f6d6d703432','hex')); return }
    calls.push(req.headers.authorization || '')
    let payload = ''; req.on('data', chunk => payload += chunk)
    req.on('end', () => {
      if (payload.includes('older-writeback')) { setTimeout(() => { res.setHeader('Content-Type','application/json'); res.end(JSON.stringify({data:[{b64_json:'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a9S8AAAAASUVORK5CYII='}]})) },600); return }
 res.setHeader('Content-Type','application/json'); res.end(JSON.stringify(req.url === '/videos' ? {video_url:upstreamBase+'/movie.mp4'} : { data: [{ b64_json: 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a9S8AAAAASUVORK5CYII=' }] })) })
  })
  await new Promise<void>(resolve => upstream.listen(0, '127.0.0.1', resolve))
  const upstreamBase = `http://127.0.0.1:${(upstream.address() as any).port}`
  const listener = netServer()
  await new Promise<void>(resolve => listener.listen(0, '127.0.0.1', resolve))
  const port = (listener.address() as any).port
  await new Promise<void>(resolve => listener.close(() => resolve()))
  const startService = () => spawn(process.execPath, ['--import','tsx','src/index.ts'], { cwd: process.cwd(), env: {
    ...process.env, DB_DRIVER: driver, SQLITE_PATH: file, HUOBAO_DATA_DIR: dir, STORAGE_PATH: path.join(dir, 'static'), FRONTEND_DIST: path.join(dir, 'frontend'),
    DOTENV_CONFIG_PATH: path.join(dir, 'no-env-file'), MYSQL_AUTO_IMPORT: 'false', PORT: String(port),
  }, stdio: 'ignore' })
  let child = startService()
  const base = `http://127.0.0.1:${port}`
  const request = (url: string, method = 'GET', body?: any, cookie?: string) => fetch(base + url, { method, headers: {
    Origin: base, 'Content-Type': 'application/json', ...(cookie ? { Cookie: cookie } : {}),
  }, body: body === undefined ? undefined : JSON.stringify(body) })
  async function data(url: string, method: string, body: any, cookie: string, expected = 200) {
    const response = await request('/api/v1' + url, method, body, cookie)
    const json = await response.json() as any
    assert.equal(response.status, expected, `${method} ${url}: ${JSON.stringify(json)}`)
    return json.data
  }
  async function login(email: string, password = 'Regular-test-password-29!') {
    const response = await request('/api/v1/auth/login', 'POST', { email, password })
    assert.equal(response.status, 200)
    return response.headers.get('set-cookie')!.split(';')[0]
  }
  try {
    let ready = false
    for (let i = 0; i < 150; i++) {
      try { ready = (await request('/api/v1/health')).ok } catch { /* waiting */ }
      if (ready) break
      if (child.exitCode !== null) throw new Error('临时公司服务启动失败')
      await new Promise(resolve => setTimeout(resolve, 100))
    }
    assert.ok(ready)
    for (const email of ['a@example.test','b@example.test','member@example.test','member-b@example.test']) {
      assert.equal((await request('/api/v1/auth/register', 'POST', { email, password: 'Regular-test-password-29!' })).status, 201)
    }
    assert.equal((await request('/api/v1/dramas')).status,401)
    assert.equal((await request('/api/v1/auth/register','POST',{email:'a@example.test',password:'Regular-test-password-29!'})).status,409)
    assert.equal((await request('/api/v1/auth/login','POST',{email:'a@example.test',password:'wrong-test-password'})).status,401)
    const temporary = await login('member-b@example.test')
    assert.equal((await request('/api/v1/auth/logout','POST',{},temporary)).status,200)
    assert.equal((await request('/api/v1/auth/me','GET',undefined,temporary)).status,401)
    const platform = await login('platform@example.test', 'platform-test-password')
    const a = await login('a@example.test'), b = await login('b@example.test'), member = await login('member@example.test')
    const memberB = await login('member-b@example.test')
    assert.equal((await request('/api/v1/dramas', 'GET', undefined, a)).status, 403)
    assert.equal((await data('/workspaces','GET',undefined,a)).length, 0)
    assert.equal((await request('/api/v1/platform/companies','POST',{ name:'bad',admin_email:'a@example.test' },a)).status, 403)
    const ca = await data('/platform/companies','POST',{ name:'公司 A',admin_email:'a@example.test' },platform,201)
    const cb = await data('/platform/companies','POST',{ name:'公司 B',admin_email:'b@example.test' },platform,201)
    await data('/workspaces/switch','POST',{ tenant_id:ca.id },a)
    await data('/workspaces/switch','POST',{ tenant_id:cb.id },b)
    assert.equal((await request('/api/v1/workspaces/switch','POST',{ tenant_id:cb.id },a)).status,403)
    const users = await data('/platform/users','GET',undefined,platform)
    const aId = users.find((u: any) => u.email === 'a@example.test').id
    const mId = users.find((u: any) => u.email === 'member@example.test').id
    assert.equal((await request(`/api/v1/companies/${ca.id}/members/${aId}`,'DELETE',undefined,a)).status,409)
    assert.equal((await request(`/api/v1/companies/${ca.id}/members/${aId}`,'PUT',{ role:'member' },a)).status,409)
    await data(`/companies/${ca.id}/members`,'POST',{ email:'member@example.test',role:'member' },a,201)
    await data(`/companies/${cb.id}/members`,'POST',{ email:'member-b@example.test',role:'member' },b,201)
    await data('/workspaces/switch','POST',{ tenant_id:cb.id },memberB)
    await data('/workspaces/switch','POST',{ tenant_id:ca.id },member)
    assert.equal((await request(`/api/v1/companies/${ca.id}/members`,'GET',undefined,member)).status,403)
    assert.equal((await request(`/api/v1/companies/${cb.id}/members`,'GET',undefined,a)).status,403)
    for (const url of ['/storage','/server-update/state','/prompts','/skills']) assert.equal((await request('/api/v1'+url,'GET',undefined,a)).status,403)
    const fixtures: any[] = []
    for (const [cookie, company, label] of [[a, ca, 'A'],[b, cb, 'B']] as const) {
      const configs: any = {}
      for (const type of ['text','image','video']) configs[type] = await data('/ai-configs','POST',{
        service_type:type,provider:type === 'video' ? 'volcengine' : 'openai',name:`${label}-${type}`,
        base_url:upstreamBase,api_key:`synthetic-company-${label}-secret`,model:[type==='video'?'doubao-seedance-2-0-mini-260615':'gpt-image-1'],
      },cookie,201)
      const drama = await data('/dramas','POST',{ title:`${label}项目` },cookie,201)
      const episode = await data('/episodes','POST',{ drama_id:drama.id,title:`${label}集` },cookie)
      const character = await data('/characters','POST',{ drama_id:drama.id,episode_id:episode.id,name:`${label}角色` },cookie,201)
      const scene = await data('/scenes','POST',{ drama_id:drama.id,episode_id:episode.id,location:`${label}场景` },cookie,201)
      const prop = await data('/props','POST',{ drama_id:drama.id,episode_id:episode.id,name:`${label}道具` },cookie,201)
      const storyboard = await data('/storyboards','POST',{ episode_id:episode.id,scene_id:scene.id,character_ids:[character.id],prop_ids:[prop.id],title:'镜头' },cookie,201)
      fixtures.push({ cookie,company,configs,drama,episode,character,scene,prop,storyboard })
    }
    const [fa, fb] = fixtures
    assert.equal((await request('/drama/'+fa.drama.id)).status,200)
    assert.equal((await request('/api/v1/unknown-route','GET',undefined,a)).status,404)
    assert.equal((await request('/static/missing-media.mp4','GET',undefined,platform)).status,404)
    const probe = execFileSync(process.execPath, ['--import','tsx','tests/tenant-agent-probe.ts',ca.id,String(fa.drama.id),String(fa.episode.id),String(fb.drama.id),String(fb.episode.id),String(fb.character.id),String(fb.storyboard.id)], {
      env: { ...process.env, DB_DRIVER:driver, SQLITE_PATH:file, HUOBAO_DATA_DIR:dir, STORAGE_PATH:path.join(dir,'static'), DOTENV_CONFIG_PATH:path.join(dir,'no-env-file') }, stdio:'pipe',
    })
    assert.match(probe.toString(), /Agent/)
    assert.equal((await data('/dramas','GET',undefined,platform)).items.length,0)
    assert.equal((await data('/dramas','GET',undefined,member)).items[0].id,fa.drama.id)
    assert.equal((await data('/dramas','GET',undefined,a)).items.length,1)
    assert.equal((await data('/ai-configs','GET',undefined,member)).length,3)
    for (const [cookie, own, foreign] of [[member,fa,fb],[memberB,fb,fa]]) {
      const memberships = await data('/workspaces','GET',undefined,cookie)
      assert.equal(memberships.length,1); assert.equal(memberships[0].role,'member')
      const created = await data('/dramas','POST',{title:'普通成员创建项目'},cookie,201)
      await data(`/dramas/${created.id}`,'PUT',{title:'成员可修改本公司项目'},cookie)
      await data(`/dramas/${created.id}`,'DELETE',undefined,cookie)
      for (const method of ['GET','PUT','DELETE']) assert.equal((await request(`/api/v1/dramas/${foreign.drama.id}`,method,method==='PUT'?{title:'越权'}:undefined,cookie)).status,404)
      assert.equal((await request('/api/v1/characters','POST',{drama_id:own.drama.id,episode_id:foreign.episode.id,name:'越权关联'},cookie)).status,404)
      for (const type of ['image','video']) assert.equal((await request('/api/v1/tasks','POST',{type,prompt:'越权模型',config_id:foreign.configs[type].id},cookie)).status,404)
      assert.equal((await request(`/api/v1/merge/episodes/${foreign.episode.id}/merge`,'POST',{},cookie)).status,404)
      assert.equal((await request(`/api/v1/companies/${own.company.id}/members`,'POST',{email:'a@example.test',role:'admin'},cookie)).status,403)
      for (const method of ['PUT','DELETE']) assert.equal((await request(`/api/v1/ai-configs/${own.configs.image.id}`,method,method==='PUT'?{priority:5}:undefined,cookie)).status,403)
      const configResponse = await request('/api/v1/ai-configs','GET',undefined,cookie)
      assert.match(configResponse.headers.get('cache-control')!,/no-store/)
      const configText = await configResponse.text()
      assert.ok(!configText.includes('synthetic-company-')); assert.ok(!configText.includes('"api_key"'))
    }
    assert.equal((await request('/api/v1/ai-configs','POST',{},member)).status,403)
    await data(`/companies/${ca.id}/members/${mId}`,'PUT',{ role:'admin' },a)
    assert.equal((await request('/api/v1/ai-configs','POST',{},member)).status,400)
    assert.equal((await request(`/api/v1/companies/${ca.id}/members/${aId}`,'DELETE',undefined,member)).status,403)
    assert.equal((await request('/api/v1/platform/users','GET',undefined,member)).status,403)
    await data(`/companies/${ca.id}/members/${mId}`,'PUT',{ role:'member' },a)
    await data(`/companies/${cb.id}/members`,'POST',{ email:'member@example.test',role:'member' },b,201)
    await data('/workspaces/switch','POST',{ tenant_id:cb.id },member)
    assert.equal((await data('/dramas','GET',undefined,member)).items[0].id,fb.drama.id)
    await data('/workspaces/switch','POST',{ tenant_id:ca.id },member)
    for (const [route, id] of [['dramas',fb.drama.id],['episodes',fb.episode.id],['characters',fb.character.id],['scenes',fb.scene.id],['props',fb.prop.id],['storyboards',fb.storyboard.id],['ai-configs',fb.configs.image.id]]) {
      for (const method of ['GET','PUT','DELETE']) assert.equal((await request(`/api/v1/${route}/${id}`,method,method === 'PUT' ? {} : undefined,a)).status,404)
    }
    assert.equal((await request('/api/v1/episodes','POST',{ drama_id:fa.drama.id,image_config_id:fb.configs.image.id },a)).status,404)
    assert.equal((await request('/api/v1/characters','POST',{ drama_id:fa.drama.id,episode_id:fb.episode.id,name:'bad' },a)).status,404)
    assert.equal((await request(`/api/v1/storyboards/${fa.storyboard.id}`,'PUT',{ character_ids:[fb.character.id] },a)).status,404)
    assert.equal((await request('/api/v1/tasks','POST',{ type:'image',prompt:'bad',config_id:fb.configs.image.id },a)).status,404)
    assert.equal((await request('/api/v1/agent/extractor/chat','POST',{ drama_id:fb.drama.id,episode_id:fb.episode.id,message:'bad' },a)).status,404)
    assert.equal((await request('/api/v1/dramas','POST',{ title:'bad',tenant_id:cb.id },a)).status,400)
    // 实际上传写入公司目录；未授权读取和通过 JSON 路径引用均被拒绝。
    const fd = new FormData(); fd.append('file',new Blob(['test-video'],{ type:'video/mp4' }),'reference.mp4')
    const uploaded = await fetch(base+'/api/v1/upload/video',{ method:'POST',headers:{ Origin:base,Cookie:a },body:fd })
    assert.equal(uploaded.status,200)
    const upload = (await uploaded.json() as any).data
    assert.ok(upload.path.startsWith(`static/tenants/${ca.id}/`))
    assert.equal((await request(upload.url,'GET',undefined,a)).status,200)
    assert.equal((await request(upload.url,'GET',undefined,b)).status,403)
    const ranged = await fetch(base+upload.url,{headers:{Cookie:member,Range:'bytes=0-3'}})
    assert.equal(ranged.status,206); assert.equal(await ranged.text(),'test')
    for (const method of ['GET','HEAD']) assert.equal((await request(upload.url,method,undefined,memberB)).status,403)
    assert.equal((await request(upload.url)).status,401)
    const signingDb = new Database(file)
    const signed = await tenantContext.run({ tenantId:ca.id }, () => signedMediaUrl(signingDb,upload.path,base))
    signingDb.close()
    assert.equal((await fetch(signed)).status,200)
    const forged = new URL(signed); forged.pathname = forged.pathname.replace(ca.id,cb.id)
    assert.equal((await fetch(forged)).status,401)
    const expired = new URL(signed); expired.searchParams.set('me','1')
    assert.equal((await fetch(expired)).status,401)
    assert.equal((await request('/static/history.txt','GET',undefined,a)).status,403)
    assert.equal((await request('/static/history.txt','GET',undefined,platform)).status,200)
    assert.equal((await request(`/api/v1/characters/${fb.character.id}`,'PUT',{ image_url:upload.url },b)).status,403)
    // 真实后台执行流程对接本地模拟厂商，验证配置选择及落盘目录。
    const jobs = await Promise.all(fixtures.map(f => data('/tasks','POST',{ type:'image',prompt:'测试图片',drama_id:f.drama.id },f.cookie,201)))
    const ids = jobs.map(job => job.id)
    for (let i = 0; i < 100; i++) {
      const records = await Promise.all(fixtures.map((f, index) => data(`/tasks/${ids[index]}`,'GET',undefined,f.cookie)))
      if (records.every(record => record.status === 'completed')) {
        for (let j = 0; j < records.length; j++) assert.ok(records[j].localPath.startsWith(`static/tenants/${fixtures[j].company.id}/`))
        break
      }
      if (i === 99) assert.fail('模拟生成任务未完成')
      await new Promise(resolve => setTimeout(resolve,50))
    }
    assert.ok(calls.includes('Bearer synthetic-company-A-secret'))
    assert.ok(calls.includes('Bearer synthetic-company-B-secret'))
    const older = await data('/tasks','POST',{type:'image',prompt:'older-writeback',character_id:fa.character.id,drama_id:fa.drama.id},a,201)
    const newer = await data('/tasks','POST',{type:'image',prompt:'newer-writeback',character_id:fa.character.id,drama_id:fa.drama.id},a,201)
    let newerPath = ''
    for (let i=0;i<160;i++) {
      const oldRow=await data('/tasks/'+older.id,'GET',undefined,a),newRow=await data('/tasks/'+newer.id,'GET',undefined,a)
      if(oldRow.status==='completed' && newRow.status==='completed') { newerPath=newRow.localPath; break }
      await new Promise(resolve=>setTimeout(resolve,50))
    }
    assert.ok(newerPath)
    assert.equal((await data('/dramas/'+fa.drama.id,'GET',undefined,a)).characters.find((c:{id:number})=>c.id===fa.character.id).image_url,newerPath)
    const video = await data('/tasks','POST',{type:'video',prompt:'模拟视频',drama_id:fa.drama.id},member,201)
    let finished = false
    for(let i=0;i<400;i++) {
      const record = await data(`/tasks/${video.id}`,'GET',undefined,member)
      if(record.status==='completed') {
        assert.ok(record.localPath.startsWith(`static/tenants/${ca.id}/videos/`))
        assert.equal((await request('/'+record.localPath,'GET',undefined,member)).status,200)
        assert.equal((await request('/'+record.localPath,'GET',undefined,memberB)).status,403)
        const range=await fetch(base+'/'+record.localPath,{headers:{Cookie:member,Range:'bytes=0-3'}})
        assert.equal(range.status,206);assert.match(range.headers.get('content-range')!,/^bytes 0-3\//);assert.equal((await range.arrayBuffer()).byteLength,4)
        finished=true;break
      }
      assert.notEqual(record.status,'failed','模拟视频任务失败')
      await new Promise(resolve=>setTimeout(resolve,50))
    }
    assert.ok(finished)
    assert.equal((await request(`/api/v1/tasks/${video.id}`,'GET',undefined,memberB)).status,404)
    for (let j=0;j<ids.length;j++) {
      const ownCookie=j===0?member:memberB, foreignCookie=j===0?memberB:member
      const record=await data(`/tasks/${ids[j]}`,'GET',undefined,ownCookie)
      assert.equal((await request('/'+record.localPath,'GET',undefined,ownCookie)).status,200)
      assert.equal((await request('/'+record.localPath,'GET',undefined,foreignCookie)).status,403)
      assert.equal((await request(`/api/v1/tasks/${ids[j]}`,'DELETE',undefined,foreignCookie)).status,404)
    }
    assert.equal((await request(`/api/v1/tasks/${ids[1]}`,'GET',undefined,a)).status,404)
    await data(`/companies/${ca.id}/members/${mId}`,'DELETE',undefined,a)
    assert.equal((await request('/api/v1/dramas','GET',undefined,member)).status,401)
    assert.equal((await request(upload.url,'GET',undefined,member)).status,401)
    await data(`/platform/users/${aId}/status`,'PUT',{ status:'disabled' },platform)
    assert.equal((await request('/api/v1/dramas','GET',undefined,a)).status,401)
    assert.equal((await request(upload.url,'GET',undefined,a)).status,401)
    await data(`/platform/users/${aId}/status`,'PUT',{ status:'active' },platform)
    const aNew = await login('a@example.test')
    assert.equal((await request('/api/v1/dramas','GET',undefined,aNew)).status,200)
    // 模拟服务中断后留下的任务，重启按各自公司恢复，不能跨公司查询。
    const persisted = new Database(file)
    const recovered: number[] = []
    if (driver === 'postgres') {
      const pg = await postgresConnection(process.env.POSTGRES_URL!)
      try { for (const f of fixtures) recovered.push((await pg.get<{id:number}>("INSERT INTO sys_task(type,status,tenant_id,config_id,created_at,updated_at) VALUES('image','processing',?,?,?,?) RETURNING id",[f.company.id,f.configs.image.id,new Date().toISOString(),new Date().toISOString()]))!.id) } finally { await pg.close() }
    } else for (const f of fixtures) recovered.push(Number(persisted.prepare("INSERT INTO sys_task(type,status,tenant_id,config_id,created_at,updated_at) VALUES('image','processing',?,?,?,?)").run(f.company.id,f.configs.image.id,new Date().toISOString(),new Date().toISOString()).lastInsertRowid))
    persisted.close()
    child.kill(); await new Promise(resolve => child.once('exit',resolve))
    child = startService()
    for (let i = 0; i < 100; i++) {
      try { if ((await request('/api/v1/health')).ok) break } catch { /* waiting */ }
      await new Promise(resolve => setTimeout(resolve,100))
    }
    assert.equal((await data(`/tasks/${recovered[0]}`,'GET',undefined,aNew)).status,'failed')
    assert.equal((await data(`/tasks/${recovered[1]}`,'GET',undefined,b)).status,'failed')
    assert.equal((await request(`/api/v1/tasks/${recovered[1]}`,'GET',undefined,aNew)).status,404)
    const mbId = users.find((u: {email:string}) => u.email==='member-b@example.test').id
    const bId = users.find((u: {email:string}) => u.email==='b@example.test').id
    await data('/companies/'+cb.id+'/members/'+mbId,'PUT',{role:'owner'},b)
    const removal = await Promise.all([[b,bId],[memberB,mbId]].map(async ([cookie,id]) => (await request('/api/v1/companies/'+cb.id+'/members/'+id,'DELETE',undefined,cookie)).status))
    assert.deepEqual([...removal].sort(),[200,409])
    const survivor = removal[0]===409 ? b : memberB
    assert.equal((await data('/companies/'+cb.id+'/members','GET',undefined,survivor)).filter((m:{role:string})=>m.role==='owner').length,1)
  } finally {
    child.kill(); if (child.exitCode === null) await new Promise(resolve => child.once('exit',resolve))
    await new Promise<void>(resolve => upstream.close(() => resolve()))
    rmSync(dir,{ recursive:true,force:true })
  }
})
