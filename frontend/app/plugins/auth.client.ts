export default defineNuxtPlugin(() => {
  window.addEventListener('auth-expired', () => {
    const { user, restored } = useAuth()
    user.value = null
    restored.value = true
    if (!['/login', '/register'].includes(window.location.pathname)) void navigateTo('/login')
  })
})
