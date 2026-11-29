<template>
  <div class="studio-fullscreen">
    <div class="studio-account"><AuthAccount /></div>
    <slot />
  </div>
</template>

<style scoped>
.studio-fullscreen { height: 100vh; display: flex; flex-direction: column; overflow: hidden; background: var(--bg-base); }
.studio-account { display: flex; justify-content: flex-end; flex-shrink: 0; padding: 10px 20px; border-bottom: 1px solid var(--border); background: var(--header-bg); color: var(--text-2); }
</style>
