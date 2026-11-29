export async function hiddenPassword(prompt: string): Promise<string> {
  if (!process.stdin.isTTY) throw new Error('请在交互终端输入密码，不支持重定向或命令行密码')
  process.stdout.write(prompt)
  process.stdin.setRawMode(true)
  process.stdin.resume()
  return new Promise((resolve, reject) => {
    let value = ''
    const done = (error?: Error) => {
      process.stdin.off('data', onData)
      process.stdin.setRawMode(false)
      process.stdin.pause()
      process.stdout.write('\n')
      error ? reject(error) : resolve(value)
    }
    const onData = (chunk: Buffer) => {
      for (const char of chunk.toString('utf8')) {
        if (char === '\u0003') { done(new Error('已取消')); return }
        if (char === '\r' || char === '\n') { done(); return }
        if (char === '\u007f' || char === '\b') value = Array.from(value).slice(0, -1).join('')
        else if (char >= ' ') value += char
      }
    }
    process.stdin.on('data', onData)
  })
}
