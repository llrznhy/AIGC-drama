<template>
  <div class="studio-fullscreen">
    <div class="studio-account"><AuthAccount /></div>
    <slot />
  </div>
</template>

<style scoped>
.studio-fullscreen { height: 100vh; display: flex; flex-direction: column; overflow: hidden; background: var(--bg-base); }
.studio-account { display: flex; justify-content: flex-end; padding: 4px 16px; color: var(--text-2); }
</style>
