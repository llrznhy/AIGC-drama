<template>
  <h2>{{ en ? 'Create account' : '注册账号' }}</h2>
  <form @submit.prevent="submit">
    <label>{{ en ? 'Email' : '邮箱' }}<input v-model="email" class="input" type="email" autocomplete="username" maxlength="254" required></label>
    <label>{{ en ? 'Password' : '密码' }} <small>{{ en ? 'At least 8 characters; include at least three of: uppercase, lowercase, numbers and symbols.' : '至少8位，包含大写字母、小写字母、数字、符号中的至少三类' }}</small><input v-model="password" class="input" type="password" autocomplete="new-password" minlength="8" required></label>
    <label>{{ en ? 'Confirm password' : '确认密码' }}<input v-model="confirm" class="input" type="password" autocomplete="new-password" minlength="8" required></label>
    <p v-if="message" role="status">{{ message }}</p><p v-if="error" class="auth-error" role="alert">{{ error }}</p>
    <button class="btn btn-primary" :disabled="busy">{{ busy ? (en ? 'Creating…' : '注册中…') : (en ? 'Register' : '注册') }}</button>
  </form>
  <p>{{ en ? 'Already registered? ' : '已有账号？' }}<NuxtLink to="/login">{{ en ? 'Log in' : '前往登录' }}</NuxtLink></p>
</template>
<script setup lang="ts">
import { api } from '~/composables/useApi'
import { passwordIssue, passwordMessage } from '~/utils/password-policy'
import { useI18n } from 'vue-i18n'
const { locale } = useI18n()
const en = computed(() => locale.value.startsWith('en'))
definePageMeta({ layout: 'auth' })
const email = ref(''), password = ref(''), confirm = ref(''), error = ref(''), message = ref(''), busy = ref(false)
async function submit() {
  error.value = ''; message.value = ''
  const issue = passwordIssue(password.value)
  if (issue) { error.value = passwordMessage(issue, locale.value); return }
  if (password.value !== confirm.value) { error.value = passwordMessage('mismatch', locale.value); return }
  busy.value = true
  try { await api.post('/auth/register', { email: email.value, password: password.value }); message.value = en.value ? 'Account created. Log in and ask your company administrator to add you.' : '账号已创建，请登录并等待公司管理员添加成员。' }
  catch (e: unknown) { error.value = e instanceof Error ? e.message : en.value ? 'Registration failed' : '注册失败' }
  finally { busy.value = false; password.value = ''; confirm.value = '' }
}
</script>
