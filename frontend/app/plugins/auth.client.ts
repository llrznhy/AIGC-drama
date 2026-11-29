import { workspaceSessionListeners } from '~/utils/workspace-session'

export default defineNuxtPlugin(() => {
  const dispose = workspaceSessionListeners(window, () => window.location.replace('/'))
  if (import.meta.hot) import.meta.hot.dispose(dispose)
  window.addEventListener('auth-expired', () => {
    const { user, restored } = useAuth()
    user.value = null
    restored.value = true
    if (!['/login', '/register'].includes(window.location.pathname)) void navigateTo('/login')
  })
})
