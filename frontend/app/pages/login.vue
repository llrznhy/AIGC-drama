<template>
  <h2>登录</h2>
  <form @submit.prevent="submit">
    <label>邮箱<input v-model="email" class="input" type="email" autocomplete="username" required maxlength="254"></label>
    <label>密码<input v-model="password" class="input" type="password" autocomplete="current-password" required minlength="12"></label>
    <p v-if="error" class="auth-error" role="alert">{{ error }}</p>
    <button class="btn btn-primary" :disabled="busy">{{ busy ? '登录中…' : '登录' }}</button>
  </form>
  <p>还没有账号？<NuxtLink to="/register">注册账号</NuxtLink></p>
</template>
<script setup lang="ts">
import { api } from '~/composables/useApi'
definePageMeta({ layout: 'auth' })
const email = ref(''), password = ref(''), error = ref(''), busy = ref(false)
const { user, restore } = useAuth()
async function submit() {
  busy.value = true; error.value = ''
  try {
    await api.post('/auth/login', { email: email.value, password: password.value })
    password.value = ''
    await restore()
    if (!user.value) throw new Error('会话恢复失败，请检查 Cookie 设置')
    await navigateTo(user.value.platform_role === 'admin' ? '/' : '/workspace-pending')
  } catch (e: any) { error.value = e.message } finally { password.value = ''; busy.value = false }
}
</script>
