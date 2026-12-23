<template lang="pug">
.database-slot
  a-select(
    v-model:popup-visible="open"
    v-model:input-value="search"
    show-header-on-empty
    :model-value="app.database"
    :options="app.databaseList"
    :trigger-props="{ autoFitPopupWidth: false, popupStyle: { width: '240px' }, preventFocus: false }"
    @change="app.setDefaultDatabase"
  )
    template(#trigger)
      a-tooltip(mini :disabled="open" :content="tip")
        a-button.editor-database(
          type="outline"
          aria-haspopup="listbox"
          :aria-label="label"
          :aria-expanded="open"
        )
          svg.icon-14(aria-hidden="true")
            use(href="#database")
          span.database-name {{ app.database }}
          icon-down
    template(#header)
      .database-search
        a-input(
          ref="input"
          v-model="search"
          size="small"
          :placeholder="t('dashboard.searchDatabase')"
          :aria-label="t('dashboard.searchDatabase')"
          @keydown.esc.stop="open = false"
        )
</template>

<script setup lang="ts">
  import { useI18n } from 'vue-i18n'

  const app = useAppStore()
  const { t } = useI18n()
  const open = ref(false)
  const input = ref<{ focus: () => void }>()
  const search = ref('')
  const tip = computed(() => t('settings.sqlDefaultTip', { database: app.database }))
  const label = computed(() => [t('settings.switchDefaultDatabase'), app.database].join(' '))

  watch(open, async (visible) => {
    search.value = ''
    if (visible) {
      await nextTick()
      input.value?.focus()
    }
  })
</script>

<style scoped lang="less">
  .database-slot {
    flex: 1;
    min-width: 46px;
    container-type: inline-size;
    display: flex;
    align-items: center;
  }

  .editor-database {
    display: inline-flex;
    align-items: center;
    gap: 5px;
    min-width: 0;
    max-width: min(180px, 100%);
    padding-inline: 10px;

    svg {
      flex-shrink: 0;
    }

    .icon-14 {
      fill: currentColor;
    }
  }

  .database-name {
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }

  @container (max-width: 84px) {
    .editor-database {
      padding-inline: 5px;
    }
    .database-name {
      display: none;
    }
  }

  .database-search {
    padding: 8px;
  }
</style>
