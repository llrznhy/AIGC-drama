export default defineNuxtRouteMiddleware(async to => {
  const { user, restored, restore } = useAuth()
  if (!restored.value) await restore()
  const publicPage = ['/login', '/register'].includes(to.path)
  if (!user.value && !publicPage) return navigateTo('/login')
  if (user.value && publicPage) return navigateTo(user.value.platform_role === 'admin' ? '/' : '/workspace-pending')
  if (user.value?.platform_role !== 'admin' && !publicPage && to.path !== '/workspace-pending') return navigateTo('/workspace-pending')
})
