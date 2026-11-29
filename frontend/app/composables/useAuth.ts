import { api } from './useApi'
export interface AuthUser { id: string; email: string; platform_role: 'user' | 'admin'; tenant_id: string | null; tenant_role?: 'owner' | 'admin' | 'member' }
export function useAuth() {
  const user = useState<AuthUser | null>('auth-user', () => null)
  const restored = useState('auth-restored', () => false)
  async function restore() {
    try { user.value = await api.get<AuthUser>('/auth/me') }
    catch { user.value = null }
    finally { restored.value = true }
  }
  async function logout() {
    await api.post('/auth/logout')
    user.value = null
    await navigateTo('/login')
  }
  return { user, restored, restore, logout }
}
