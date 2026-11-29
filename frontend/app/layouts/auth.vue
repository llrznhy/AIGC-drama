<template>
  <main class="auth-shell"><section class="auth-card"><h1>火宝短剧</h1><slot /></section></main>
</template>
<style scoped>
.auth-shell { min-height: 100vh; display: grid; place-items: center; padding: 24px; background: var(--surface-base, var(--bg-base)); }
.auth-card { width: 100%; max-width: 420px; padding: 32px; border: 1px solid var(--border); border-radius: 16px; background: var(--surface-raised); color: var(--text-0); }
.auth-card :deep(form) { display: grid; gap: 18px; margin-top: 24px; }
.auth-card :deep(label) { display: grid; gap: 8px; }
.auth-card :deep(.auth-error) { color: var(--danger, #c93434); }
.auth-card :deep(p) { margin-top: 18px; line-height: 1.7; }
</style>
