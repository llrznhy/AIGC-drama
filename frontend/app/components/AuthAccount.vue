<template><span v-if="user">{{ user.email }} <button class="btn" @click="logout">退出登录</button></span></template>
<script setup lang="ts">
const { user, logout } = useAuth()
</script>
