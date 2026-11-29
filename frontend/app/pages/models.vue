<template>
  <main class="models-page"><header class="page-heading"><div><p class="page-eyebrow">工作空间</p><h1>公司模型配置</h1><p class="page-description">管理公司创作使用的文本、图片与视频模型。</p></div><span class="count-badge">{{ configs.length }} 个配置</span></header><p v-if="error" class="page-alert" role="alert">{{ error }}</p>
    <p v-if="!manager" class="panel-note">模型由公司管理员配置，可在创作页面选择使用。</p>
    <section v-if="manager" class="card panel"><div class="panel-heading"><div><h2>{{ editId ? '编辑模型' : '添加模型' }}</h2><p class="panel-description">密钥仅用于服务端调用，保存后不会显示原文。</p></div></div>
      <form class="model-form" @submit.prevent="save"><label>名称<input v-model="form.name" class="input" required></label>
        <label>类型<select v-model="form.service_type" class="input" @change="form.provider = providers[form.service_type][0]"><option value="text">文本</option><option value="image">图片</option><option value="video">视频</option></select></label>
        <label>厂商<select v-model="form.provider" class="input"><option v-for="provider in providers[form.service_type]" :key="provider">{{ provider }}</option></select></label>
        <label>Base URL<input v-model="form.base_url" class="input" type="url" required></label><label>模型名称（逗号分隔）<input v-model="models" class="input" required></label>
        <label>API Key<input v-model="form.api_key" class="input" type="password" autocomplete="new-password" :placeholder="editId ? '留空保留原密钥' : '输入密钥'" :required="!editId"></label>
        <label>优先级<input v-model.number="form.priority" class="input" type="number"></label><div class="form-actions"><button class="btn btn-primary">保存配置</button><button class="btn" type="button" @click="reset">取消编辑</button></div>
      </form>
    </section>
    <section v-for="item in configs" :key="item.id" class="card panel"><div class="panel-heading"><div><h2>{{ item.name }}</h2><p class="panel-description">{{ ({ text: '文本', image: '图片', video: '视频' })[item.service_type] || item.service_type }} · {{ item.provider }} · {{ item.has_api_key ? '已配置密钥' : '未配置密钥' }}</p></div><span class="status-badge" :class="{ 'is-disabled': !item.is_active }">{{ item.is_active ? '已启用' : '已停用' }}</span></div><p class="model-names">{{ item.model.join('、') }}</p>
      <div v-if="manager" class="panel-actions"><button class="btn btn-sm" @click="edit(item)">编辑</button><button class="btn btn-sm" @click="toggle(item)">{{ item.is_active ? '停用' : '启用' }}</button><button class="btn btn-sm remove-button" @click="remove(item.id)">删除</button></div>
    </section>
  </main>
</template>
<script setup lang="ts">
import { aiConfigAPI } from '~/composables/useApi'
const { user } = useAuth()
const manager = computed(() => ['owner','admin'].includes(user.value?.tenant_role || ''))
const providers: Record<string, string[]> = { text: ['openai','gemini','volcengine'], image: ['openai','gemini','volcengine'], video: ['volcengine','minimax','aliyun'] }
const form = reactive({ name: '', service_type: 'text', provider: 'openai', base_url: '', api_key: '', priority: 0 }), models = ref(''), configs = ref<any[]>([]), error = ref(''), editId = ref<number | null>(null)
async function load() { try { configs.value = await aiConfigAPI.list() } catch (e: any) { error.value = e.message } }
onMounted(load)
function reset() { editId.value = null; models.value = ''; Object.assign(form, { name: '', service_type: 'text', provider: 'openai', base_url: '', api_key: '', priority: 0 }) }
function edit(item: any) { editId.value = item.id; models.value = item.model.join(', '); for (const key of ['name','service_type','provider','base_url','priority']) (form as any)[key] = item[key]; form.api_key = '' }
async function save() { try { const payload = { ...form, model: models.value.split(',').map(v => v.trim()).filter(Boolean) }; if (editId.value) await aiConfigAPI.update(editId.value, payload); else await aiConfigAPI.create(payload); reset(); error.value = ''; await load() } catch (e: any) { error.value = e.message } finally { form.api_key = '' } }
async function toggle(item: any) { try { await aiConfigAPI.update(item.id, { is_active: !item.is_active }); await load() } catch (e: any) { error.value = e.message } }
async function remove(id: number) { if (!window.confirm('确认删除此配置？')) return; try { await aiConfigAPI.del(id); await load() } catch (e: any) { error.value = e.message } }
</script>
