<template>
  <h2>等待加入公司</h2>
  <p>{{ user?.email }}</p><p>请联系公司管理员，将此邮箱添加为公司成员。</p>
  <p><NuxtLink to="/company">查看或选择所属公司</NuxtLink></p>
  <p v-if="user?.platform_role === 'admin'"><NuxtLink to="/platform">平台用户与公司管理</NuxtLink></p>
  <button class="btn" @click="logout">退出登录</button>
</template>
<script setup lang="ts">
definePageMeta({ layout: 'auth' })
const { user, logout } = useAuth()
</script>
