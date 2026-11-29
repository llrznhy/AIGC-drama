// 由隔离服务测试在指定临时库环境中执行，不连接模型厂商。
import assert from 'node:assert/strict'
import { tenantContext } from '../src/services/tenant-context.js'
import { buildAgentRequestContext } from '../src/agents/context.js'
import { imagePromptTools } from '../src/agents/tools/image-prompt-tools.js'
import { scriptTools } from '../src/agents/tools/script-tools.js'
import { storyboardTools } from '../src/agents/tools/storyboard-tools.js'
import { sqlite } from '../src/db/index.js'
const [tenant, ownDrama, ownEpisode, foreignDrama, foreignEpisode, foreignCharacter, foreignStoryboard] = process.argv.slice(2)
await tenantContext.run({ tenantId: tenant }, async () => {
  const own = { requestContext: await buildAgentRequestContext({ dramaId: Number(ownDrama), episodeId: Number(ownEpisode) }) }
  const foreign = { requestContext: await buildAgentRequestContext({ dramaId: Number(foreignDrama), episodeId: Number(foreignEpisode) }) }
  const read = await (imagePromptTools.readCharacters.execute as any)({}, own)
  assert.ok(read.characters.length > 0)
  const denied = await (imagePromptTools.readCharacters.execute as any)({}, foreign)
  assert.equal(denied.characters.length, 0)
  assert.ok((await (imagePromptTools.saveCharacterFinalPrompt.execute as any)({ character_id: Number(foreignCharacter), prompt: 'bad' }, own)).error)
  assert.ok((await (scriptTools.readEpisodeScript.execute as any)({}, foreign)).error)
  assert.ok((await (storyboardTools.updateStoryboard.execute as any)({ storyboard_id: Number(foreignStoryboard), video_prompt: 'bad' }, own)).error)
})
await sqlite.close()
console.log('Agent 工具跨公司读写拒绝，当前公司读取通过')
