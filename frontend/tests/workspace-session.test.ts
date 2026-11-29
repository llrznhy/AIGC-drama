import { test } from 'node:test'
import assert from 'node:assert/strict'
import { announceWorkspaceChange, workspaceSessionListeners, WORKSPACE_CHANGED } from '../app/utils/workspace-session.ts'

test('公司切换通知其他标签页；后退缓存恢复时刷新；不清除主题语言偏好', () => {
  const values = new Map([['theme', 'dark'], ['locale', 'zh']])
  announceWorkspaceChange({ setItem: (key, value) => { values.set(key, value) } })
  assert.ok(values.get(WORKSPACE_CHANGED)); assert.equal(values.get('theme'), 'dark'); assert.equal(values.get('locale'), 'zh')
  const listeners = new Map<string, Function>()
  let reloads = 0
  const dispose = workspaceSessionListeners({ addEventListener: (event: string, listener: any) => { listeners.set(event, listener) }, removeEventListener: (event: string) => { listeners.delete(event) } } as any, () => { reloads++ })
  listeners.get('storage')!({ key: 'theme', newValue: 'light' }); assert.equal(reloads, 0)
  listeners.get('storage')!({ key: WORKSPACE_CHANGED, newValue: 'changed' }); assert.equal(reloads, 1)
  listeners.get('pageshow')!({ persisted: false }); assert.equal(reloads, 1)
  listeners.get('pageshow')!({ persisted: true }); assert.equal(reloads, 2)
  dispose(); assert.equal(listeners.size, 0)
  assert.doesNotThrow(() => announceWorkspaceChange({ setItem: () => { throw new Error('storage blocked') } }))
})
