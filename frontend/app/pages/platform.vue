<template>
  <main class="platform-page">
    <header class="page-heading"><div><p class="page-eyebrow">平台管理</p><h1>用户与公司</h1><p class="page-description">创建公司、指定公司所有者，以及管理平台账号状态。</p></div><span class="role-badge">平台管理员</span></header>
    <p v-if="error" class="page-alert" role="alert">{{ error }}</p>
    <section class="card panel"><div class="panel-heading"><div><h2>创建公司</h2><p class="panel-description">指定用户需已注册，创建后将成为公司所有者。</p></div></div><form class="company-form" @submit.prevent="createCompany"><label>公司名称<input v-model="name" class="input" placeholder="输入公司名称" required maxlength="100"></label><label>公司所有者邮箱<input v-model="adminEmail" class="input" type="email" placeholder="输入已注册用户的邮箱" required></label><button class="btn btn-primary">创建公司</button></form></section>
    <section class="card panel"><div class="panel-heading"><h2>平台用户</h2><span class="count-badge">{{ users.length }} 人</span></div><div class="table-scroll"><table><thead><tr><th>用户邮箱</th><th>平台权限</th><th>账号状态</th><th class="align-right">操作</th></tr></thead><tbody><tr v-for="item in users" :key="item.id"><td class="email-cell">{{ item.email }}</td><td>{{ platformRoleLabel(item.platform_role) }}</td><td><span class="status-badge" :class="{ 'is-disabled': item.status !== 'active' }">{{ userStatusLabel(item.status) }}</span></td><td class="align-right"><button class="btn btn-sm" @click="setStatus(item)">{{ item.status === 'active' ? '禁用账号' : '恢复账号' }}</button></td></tr></tbody></table></div></section>
    <section class="card panel"><div class="panel-heading"><div><h2>公司与历史记录</h2><p class="panel-description">历史兼容记录保留，不开放业务空间。</p></div><span class="count-badge">{{ companies.length }} 条</span></div><div class="table-scroll"><table><thead><tr><th>名称</th><th>类型</th></tr></thead><tbody><tr v-for="item in companies" :key="item.id"><td>{{ item.name }}</td><td><span class="role-badge">{{ item.kind === 'company' ? '公司' : '历史保留记录' }}</span></td></tr></tbody></table></div></section>
  </main>
</template>
<script setup lang="ts">
import { api } from '~/composables/useApi'
import { platformRoleLabel, userStatusLabel } from '~/utils/roles'
const name = ref(''), adminEmail = ref(''), users = ref<any[]>([]), companies = ref<any[]>([]), error = ref('')
async function load() { try { users.value = await api.get('/platform/users'); companies.value = await api.get('/platform/companies') } catch (e: any) { error.value = e.message } }
onMounted(load)
async function createCompany() { try { await api.post('/platform/companies', { name: name.value, admin_email: adminEmail.value }); name.value = ''; adminEmail.value = ''; error.value = ''; await load() } catch (e: any) { error.value = e.message } }
async function setStatus(item: any) { if (!window.confirm(`确认${item.status === 'active' ? '禁用' : '恢复'}此用户？`)) return; try { await api.put(`/platform/users/${item.id}/status`, { status: item.status === 'active' ? 'disabled' : 'active' }); await load() } catch (e: any) { error.value = e.message } }
</script>
