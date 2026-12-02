<template>
  <main class="company-page">
    <header class="page-heading"><div><p class="page-eyebrow">工作空间</p><h1>公司与成员</h1><p class="page-description">选择所属公司，管理成员及其访问权限。</p></div><span class="count-badge">{{ workspaces.length }} 家公司</span></header>
    <p v-if="error" class="page-alert" role="alert">{{ error }}</p>
    <p v-if="!workspaces.length" class="empty-state">尚未加入公司，请联系公司管理员添加你的注册邮箱。</p>
    <section v-for="workspace in workspaces" :key="workspace.id" class="card company-card">
      <div class="panel-heading"><div><h2>{{ workspace.name }}</h2><p class="panel-description">我的权限 <span class="role-badge">{{ companyRoleLabel(workspace.role) }}</span></p></div>
      <div class="panel-actions"><button class="btn" @click="switchTo(workspace.id)">进入公司</button>
      <button v-if="['owner','admin'].includes(workspace.role)" class="btn" @click="prepareDemo(workspace.id)">准备原创示例</button>
      <button v-if="['owner','admin'].includes(workspace.role)" class="btn btn-primary" @click="loadMembers(workspace.id)">{{ selected === workspace.id ? '刷新成员' : '管理成员' }}</button></div></div>
      <template v-if="['owner','admin'].includes(workspace.role)">
        <div v-if="selected === workspace.id" class="member-panel">
          <form class="member-form" @submit.prevent="add(workspace.id)">
            <label>成员邮箱<input v-model="email" class="input" type="email" placeholder="输入已注册用户的邮箱" required></label>
            <label>成员权限<select v-model="role" class="input"><option value="member">普通成员</option><option value="admin">公司管理员</option><option v-if="workspace.role === 'owner'" value="owner">公司所有者</option></select></label>
            <button class="btn btn-primary">添加成员</button>
          </form>
          <div class="table-caption">公司成员 <span>{{ members.length }} 人</span></div>
          <div class="table-scroll"><table class="member-table"><colgroup><col class="email-column"><col class="status-column"><col class="role-column"><col class="action-column"></colgroup><thead><tr><th>成员邮箱</th><th>账号状态</th><th>成员权限</th><th class="align-right">操作</th></tr></thead><tbody>
            <tr v-for="member in members" :key="member.id"><td class="email-cell" :title="member.email">{{ member.email }}</td><td><span class="status-badge" :class="{ 'is-disabled': member.status !== 'active' }">{{ userStatusLabel(member.status) }}</span></td>
              <td><select class="input role-select" :value="member.role" :aria-label="`${member.email}的成员权限`" :disabled="workspace.role !== 'owner' && member.role === 'owner'" @change="changeRole(workspace.id, member.id, $event)"><option value="member">普通成员</option><option value="admin">公司管理员</option><option v-if="workspace.role === 'owner' || member.role === 'owner'" value="owner">公司所有者</option></select></td>
              <td class="align-right"><button class="btn btn-sm remove-button" :disabled="workspace.role !== 'owner' && member.role === 'owner'" @click="remove(workspace.id, member.id)">移除成员</button></td></tr>
          </tbody></table></div>
          <p class="panel-note">公司所有者可调整所有成员权限；公司管理员可管理非所有者成员。最后一位公司所有者必须保留。</p>
        </div>
      </template>
    </section>
  </main>
</template>
<script setup lang="ts">
async function prepareDemo(id: string) {
  try { const result = await api.post(`/companies/${id}/demo`, {}); window.alert(result.created ? '示例已准备，请进入该公司打开“示例｜晚归的灯”。未生成任何图片或视频。' : '示例已存在，未覆盖原项目。') }
  catch (e: unknown) { error.value = e instanceof Error ? e.message : '示例准备失败' }
}
import { api } from '~/composables/useApi'
import { announceWorkspaceChange } from '~/utils/workspace-session'
import { companyRoleLabel, userStatusLabel } from '~/utils/roles'
const workspaces = ref<any[]>([]), members = ref<any[]>([]), selected = ref(''), email = ref(''), role = ref('member'), error = ref('')
onMounted(async () => { try { workspaces.value = await api.get('/workspaces') } catch (e: any) { error.value = e.message } })
async function loadMembers(id: string) { try { members.value = await api.get(`/companies/${id}/members`); selected.value = id } catch (e: any) { error.value = e.message } }
async function switchTo(id: string) { try { await api.post('/workspaces/switch', { tenant_id: id }); announceWorkspaceChange(() => window.localStorage); window.location.replace('/') } catch (e: any) { error.value = e.message } }
async function add(id: string) { try { await api.post(`/companies/${id}/members`, { email: email.value, role: role.value }); email.value = ''; error.value = ''; await loadMembers(id) } catch (e: any) { error.value = e.message } }
async function remove(id: string, userId: string) { if (!window.confirm('确认移除此公司成员？')) return; try { await api.del(`/companies/${id}/members/${userId}`); await loadMembers(id) } catch (e: any) { error.value = e.message } }
async function changeRole(id: string, userId: string, event: Event) { try { await api.put(`/companies/${id}/members/${userId}`, { role: (event.target as HTMLSelectElement).value }); await loadMembers(id) } catch (e: any) { error.value = e.message; await loadMembers(id) } }
</script>
