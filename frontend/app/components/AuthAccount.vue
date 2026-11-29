<template>
  <div v-if="user" class="account">
    <div class="account-workspace"><Building2 :size="15" aria-hidden="true" />
    <select :value="user.tenant_id || ''" aria-label="切换公司" @change="switchCompany">
      <option disabled value="">请选择公司</option><option v-for="item in workspaces" :key="item.id" :value="item.id">{{ item.name }}</option>
    </select>
    <ChevronDown :size="13" class="workspace-chevron" aria-hidden="true" /></div>
    <nav class="account-nav" aria-label="公司与平台管理">
      <NuxtLink to="/company" class="account-link"><Users :size="15" /><span>公司成员</span></NuxtLink>
      <NuxtLink v-if="user.tenant_id" to="/settings" class="account-link"><Settings2 :size="15" /><span>公司模型</span></NuxtLink>
      <NuxtLink v-if="user.platform_role === 'admin'" to="/platform" class="account-link platform-link"><ShieldCheck :size="15" /><span>平台管理</span></NuxtLink>
    </nav>
    <div class="account-user"><span class="account-email" :title="user.email">{{ user.email }}</span>
      <button type="button" class="account-logout" @click="logout"><LogOut :size="15" /><span>退出登录</span></button>
    </div>
    <span v-if="error" class="account-error" role="alert">{{ error }}</span>
  </div>
</template>
<script setup lang="ts">
import { api } from '~/composables/useApi'
import { announceWorkspaceChange } from '~/utils/workspace-session'
import { Building2, ChevronDown, Users, Settings2, ShieldCheck, LogOut } from 'lucide-vue-next'
const { user, logout } = useAuth()
const workspaces = ref<{ id: string; name: string }[]>([]), error = ref('')
onMounted(async () => { try { workspaces.value = await api.get('/workspaces') } catch { error.value = '公司列表加载失败' } })
async function switchCompany(event: Event) {
  try { await api.post('/workspaces/switch', { tenant_id: (event.target as HTMLSelectElement).value }); announceWorkspaceChange(() => window.localStorage); window.location.replace('/') }
  catch (e: any) { error.value = e.message }
}
</script>
<style scoped>
.account { display: flex; align-items: center; justify-content: flex-end; gap: 12px; min-width: 0; font-size: 12px; }
.account-workspace { position: relative; display: flex; align-items: center; flex: 0 1 180px; min-width: 128px; height: 36px; border: 1px solid var(--border-strong); border-radius: 10px; background: var(--surface-input); color: var(--text-2); }
.account-workspace > svg:first-child { position: absolute; left: 10px; pointer-events: none; }
.account-workspace select { appearance: none; width: 100%; min-width: 0; height: 100%; padding: 0 28px 0 32px; border: 0; border-radius: inherit; background: transparent; color: var(--text-0); font: inherit; font-weight: 600; text-overflow: ellipsis; cursor: pointer; }
.account-workspace option { background: var(--surface-raised); color: var(--text-0); }
.workspace-chevron { position: absolute; right: 10px; pointer-events: none; }
.account-nav, .account-user { display: flex; align-items: center; gap: 4px; flex-shrink: 0; }
.account-link, .account-logout { display: inline-flex; align-items: center; justify-content: center; gap: 6px; height: 36px; padding: 0 10px; border: 1px solid transparent; border-radius: 9px; background: transparent; color: var(--text-2); font: inherit; font-weight: 600; text-decoration: none; white-space: nowrap; cursor: pointer; transition: background .15s, color .15s; }
.account-link:hover, .account-logout:hover { background: var(--bg-hover); color: var(--text-0); }
.account-link.router-link-active { background: var(--accent-bg); color: var(--accent-text); }
.platform-link { color: var(--accent-text); border-color: var(--border); background: var(--accent-bg); }
.account-user { border-left: 1px solid var(--border); padding-left: 12px; gap: 8px; }
.account-email { max-width: 140px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; color: var(--text-3); }
.account-logout { border-color: var(--border); }
.account-error { color: var(--danger, #dc4545); font-size: 12px; }
.account :is(a, button, select):focus-visible { outline: 2px solid var(--border-focus); outline-offset: 3px; }
@media (max-width: 1500px) { .account-email { display: none; } }
@media (max-width: 680px) { .account { flex-wrap: wrap; justify-content: flex-start; gap: 8px; width: 100%; }.account-workspace { flex: 1; }.account-nav { order: 3; width: 100%; }.account-user { border: 0; padding-left: 0; }.account-link { flex: 1; }.account-error { width: 100%; } }
</style>
