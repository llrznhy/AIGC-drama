<template>
  <h2>账号已创建，工作空间暂未开放</h2>
  <p>{{ user?.email }}</p><p>租户隔离完成后将开放工作空间。</p>
  <button class="btn" @click="logout">退出登录</button>
</template>
<script setup lang="ts">
definePageMeta({ layout: 'auth' })
const { user, logout } = useAuth()
</script>
