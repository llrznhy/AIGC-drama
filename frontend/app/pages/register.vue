<template>
  <h2>注册账号</h2>
  <form @submit.prevent="submit">
    <label>邮箱<input v-model="email" class="input" type="email" autocomplete="username" maxlength="254" required></label>
    <label>密码（至少 12 位）<input v-model="password" class="input" type="password" autocomplete="new-password" minlength="12" required></label>
    <label>确认密码<input v-model="confirm" class="input" type="password" autocomplete="new-password" minlength="12" required></label>
    <p v-if="message" role="status">{{ message }}</p><p v-if="error" class="auth-error" role="alert">{{ error }}</p>
    <button class="btn btn-primary" :disabled="busy">{{ busy ? '注册中…' : '注册' }}</button>
  </form>
  <p>已有账号？<NuxtLink to="/login">前往登录</NuxtLink></p>
</template>
<script setup lang="ts">
import { api } from '~/composables/useApi'
definePageMeta({ layout: 'auth' })
const email = ref(''), password = ref(''), confirm = ref(''), error = ref(''), message = ref(''), busy = ref(false)
async function submit() {
  error.value = ''; message.value = ''
  if (password.value !== confirm.value) { error.value = '两次密码不同'; return }
  busy.value = true
  try { await api.post('/auth/register', { email: email.value, password: password.value }); message.value = '账号已创建，请登录并等待公司管理员添加成员。' }
  catch (e: any) { error.value = e.message }
  finally { busy.value = false; password.value = ''; confirm.value = '' }
}
</script>
