<script setup lang="ts">
import { useI18n } from 'vue-i18n'
import { dismiss, toasts } from './toast'

const { t } = useI18n()
</script>

<template>
  <Teleport to="body">
    <div class="snackbar-host" aria-live="polite">
      <div v-for="item in toasts" :key="item.id" class="snackbar">
        <span class="snackbar-message">{{ item.message }}</span>
        <button
          v-if="item.dismissible"
          type="button"
          class="snackbar-action"
          @click="dismiss(item.id)"
        >
          {{ t('common.gotIt') }}
        </button>
      </div>
    </div>
  </Teleport>
</template>
