import {test} from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {strongPassword,passwordIssue,passwordMessage} from '../src/services/password-policy.js'
test('前后端新密码规则一致，拒绝简单密码并保留登录兼容',()=>{
 assert.equal(readFileSync('src/services/password-policy.ts','utf8'),readFileSync('../frontend/app/utils/password-policy.ts','utf8'))
 for(const value of ['123456789012','onlylowercasepass','Short1!'])assert.equal(strongPassword(value),false)
 assert.equal(strongPassword('Synthetic-Example-29!'),true)
 assert.equal(strongPassword('Aa1!abcd'),true)
 assert.equal(strongPassword('Aa1!abc'),false)
 assert.equal(passwordIssue('界'.repeat(84)+'Aa1!'),null)
 assert.equal(passwordIssue('界'.repeat(84)+'Aa1!x'),'long')
 assert.equal(passwordMessage('long'),'密码过长，请缩短后重试')
 assert.equal(passwordMessage('mismatch'),'两次密码不一致')
})
