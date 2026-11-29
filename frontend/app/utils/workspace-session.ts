export const WORKSPACE_CHANGED = 'huobao:workspace-changed'

export function announceWorkspaceChange(storage: Pick<Storage, 'setItem'> | (() => Pick<Storage, 'setItem'>)) {
  try { (typeof storage === 'function' ? storage() : storage).setItem(WORKSPACE_CHANGED, `${Date.now()}:${Math.random()}`) } catch { /* 禁用存储时仍刷新当前页面 */ }
}
export function workspaceSessionListeners(target: Pick<Window, 'addEventListener' | 'removeEventListener'>, reload: () => void) {
  const onStorage = (event: StorageEvent) => { if (event.key === WORKSPACE_CHANGED && event.newValue) reload() }
  const onPageShow = (event: PageTransitionEvent) => { if (event.persisted) reload() }
  target.addEventListener('storage', onStorage as EventListener)
  target.addEventListener('pageshow', onPageShow as EventListener)
  return () => {
    target.removeEventListener('storage', onStorage as EventListener)
    target.removeEventListener('pageshow', onPageShow as EventListener)
  }
}
