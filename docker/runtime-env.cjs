const fs = require('node:fs')
const { spawn } = require('node:child_process')
try {
  if (process.env.DB_DRIVER === 'postgres' && process.env.POSTGRES_PASSWORD_FILE) {
    if (process.env.POSTGRES_URL) throw new Error('禁止同时指定连接串和密码文件')
    const password = fs.readFileSync(process.env.POSTGRES_PASSWORD_FILE, 'utf8').trim()
    if (!password) throw new Error('密码文件为空')
    const url = new URL('postgresql://db:5432/huobao')
    url.hostname = process.env.POSTGRES_HOST || 'db'
    url.port = process.env.POSTGRES_PORT || '5432'
    url.pathname = '/' + encodeURIComponent(process.env.POSTGRES_DB || 'huobao')
    url.username = encodeURIComponent(process.env.POSTGRES_USER || 'huobao')
    url.password = encodeURIComponent(password)
    process.env.POSTGRES_URL = url.toString()
  }
  const args = process.argv.slice(2)
  if (!args.length) throw new Error('缺少生产或管理命令')
  // secret 由入口 root 读取，数据库密码不进入命令参数；实际进程降权为 node。
  const child = spawn('gosu', ['node', ...args], { env: process.env, stdio: 'inherit' })
  for (const signal of ['SIGTERM', 'SIGINT']) process.on(signal, () => child.kill(signal))
  child.on('error', () => { console.error('容器命令启动失败'); process.exitCode = 1 })
  child.on('exit', (code, signal) => { process.exitCode = code ?? (signal === 'SIGTERM' ? 143 : 1) })
} catch { console.error('容器启动配置错误：请检查命令、密码文件及数据库配置；未输出凭据'); process.exitCode = 1 }
