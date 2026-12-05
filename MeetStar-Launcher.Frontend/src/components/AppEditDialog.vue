<script setup lang="ts">
import { computed, reactive, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { pickExecutable, pickFolder, pickImage } from '../api/bridge'
import Input from './ui/Input.vue'
import Btn from './ui/Btn.vue'
import Icon from './ui/Icon.vue'
import ModalDialog from './ui/ModalDialog.vue'
import type { LauncherApp } from '../types'

const { t } = useI18n()

const props = defineProps<{ visible: boolean; app: LauncherApp | null; takenNames: string[] }>()
const emit = defineEmits<{
  'update:visible': [value: boolean]
  save: [app: LauncherApp]
  delete: [name: string]
}>()

const emptyForm = (): LauncherApp => ({
  name: '',
  executablePath: '',
  arguments: '',
  workingDirectory: '',
  iconPath: '',
})

// 表单内部全部使用 string：可选字段的 null 只在保存时产生
const form = reactive({
  name: '',
  executablePath: '',
  arguments: '',
  workingDirectory: '',
  iconPath: '',
})
const showMore = ref(false)
const isNew = computed(() => props.app === null)

const nameError = computed(() => {
  if (isNew.value && form.name.trim() !== '' && props.takenNames.includes(form.name.trim())) {
    return t('editor.nameTaken')
  }
  return ''
})

const canSave = computed(
  () => form.name.trim() !== '' && form.executablePath.trim() !== '' && nameError.value === '',
)

const iconPreview = computed(() => form.iconPath?.trim() ?? '')

watch(
  () => props.visible,
  (visible) => {
    if (!visible) return
    const source = props.app ?? emptyForm()
    Object.assign(form, {
      name: source.name,
      executablePath: source.executablePath,
      arguments: source.arguments ?? '',
      workingDirectory: source.workingDirectory ?? '',
      iconPath: source.iconPath ?? '',
    })
    // 编辑已有应用时，如果可选字段有值就直接展开，避免"看不到自己填过什么"
    showMore.value = Boolean(form.arguments || form.workingDirectory || form.iconPath)
  },
)

function save() {
  if (!canSave.value) return
  emit('save', {
    ...form,
    name: form.name.trim(),
    executablePath: form.executablePath.trim(),
    arguments: form.arguments?.trim() || null,
    workingDirectory: form.workingDirectory?.trim() || null,
    iconPath: form.iconPath?.trim() || null,
  })
}

function onEnter(event: KeyboardEvent) {
  // 只在输入框里回车才提交，避免在"浏览"按钮上回车误触发
  if ((event.target as HTMLElement).tagName !== 'INPUT') return
  event.preventDefault()
  save()
}

async function browseExecutable() {
  const path = await pickExecutable()
  if (path) form.executablePath = path
}

async function browseFolder() {
  const path = await pickFolder()
  if (path) form.workingDirectory = path
}

async function browseImage() {
  const path = await pickImage()
  if (path) form.iconPath = path
}
</script>

<template>
  <ModalDialog
    :open="visible"
    :title="isNew ? t('editor.addTitle') : t('editor.editTitle')"
    :width="460"
    @close="emit('update:visible', false)"
  >
    <div class="form" @keydown.enter="onEnter">
      <div class="field">
        <label class="field-label" for="app-name">{{ t('editor.name') }}</label>
        <Input
          id="app-name"
          v-model="form.name"
          :placeholder="t('editor.namePlaceholder')"
          :invalid="nameError !== ''"
          autofocus
        />
        <span v-if="nameError" class="field-error">{{ nameError }}</span>
      </div>

      <div class="field">
        <label class="field-label" for="app-exe">{{ t('editor.executable') }}</label>
        <div class="field-row">
          <Input
            id="app-exe"
            v-model="form.executablePath"
            class="grow"
            :placeholder="t('editor.executablePlaceholder')"
          />
          <Btn @click="browseExecutable">{{ t('editor.browse') }}</Btn>
        </div>
      </div>

      <button
        type="button"
        class="disclosure"
        :aria-expanded="showMore"
        @click="showMore = !showMore"
      >
        <Icon name="chevron-right" :size="12" />
        <span>{{ t('editor.moreOptions') }}</span>
        <span v-if="!showMore" class="disclosure-note">{{ t('editor.moreOptionsHint') }}</span>
      </button>

      <template v-if="showMore">
        <div class="field">
          <label class="field-label" for="app-args">{{ t('editor.arguments') }}</label>
          <Input
            id="app-args"
            v-model="form.arguments"
            :placeholder="t('editor.argumentsPlaceholder')"
          />
        </div>

        <div class="field">
          <label class="field-label" for="app-cwd">{{ t('editor.workingDirectory') }}</label>
          <div class="field-row">
            <Input
              id="app-cwd"
              v-model="form.workingDirectory"
              class="grow"
              :placeholder="t('editor.workingDirectoryPlaceholder')"
            />
            <Btn @click="browseFolder">{{ t('editor.browse') }}</Btn>
          </div>
        </div>

        <div class="field">
          <label class="field-label" for="app-icon">{{ t('editor.icon') }}</label>
          <div class="field-row">
            <span class="icon-preview">
              <img v-if="iconPreview" :src="iconPreview" alt="" />
              <Icon v-else name="device-gamepad-2" :size="18" />
            </span>
            <Input
              id="app-icon"
              v-model="form.iconPath"
              class="grow"
              :placeholder="t('editor.iconPlaceholder')"
            />
            <Btn @click="browseImage">{{ t('editor.browse') }}</Btn>
          </div>
          <span class="field-hint">{{ t('editor.iconHint') }}</span>
        </div>
      </template>
    </div>

    <template #footer>
      <Btn v-if="!isNew" variant="danger" @click="emit('delete', app?.name ?? form.name)">
        {{ t('editor.remove') }}
      </Btn>
      <span class="spacer" />
      <Btn @click="emit('update:visible', false)">{{ t('common.cancel') }}</Btn>
      <Btn variant="primary" :disabled="!canSave" @click="save">{{ t('common.save') }}</Btn>
    </template>
  </ModalDialog>
</template>

<style scoped>
.form {
  display: flex;
  flex-direction: column;
  gap: 14px;
}

.icon-preview {
  width: var(--h-control);
  height: var(--h-control);
  flex: none;
  display: grid;
  place-items: center;
  border-radius: 8px;
  border: 1px solid var(--line);
  background: var(--face-sunken);
  color: var(--ink-2);
  overflow: hidden;
}

.icon-preview img {
  width: 100%;
  height: 100%;
  object-fit: cover;
}
</style>
