<template lang="pug">
a-tooltip(position="right" :content="generated?.sql || ''")
  a-button.short-cut-btn(
    type="text"
    size="small"
    :class="{ 'arco-btn-only-icon': label === '' }"
    :loading="isLoading"
    @click="clickShortCut"
    @mouseenter="hoverQuickSelect"
  ) {{ label }}
    template(v-if="icon" #icon)
      svg.icon-14.icon-color
        use(href="#query")
</template>

<script lang="ts" setup name="ShortCut">
  import { onScopeDispose } from 'vue'
  import type { TableTreeParent, TreeChild } from '@/store/modules/database/types'
  import type { TableIdentity, TableSchema } from '@/types/table-schema'
  import { getCachedTableSchema, loadTableSchema } from '@/services/table-schema'
  import type { GeneratedQuery } from '@/utils/table-query-recipes'
  import { generateTableQueryRecipe } from '@/utils/table-query-recipes'

  const props = defineProps<{
    label: string
    type: string
    node: TreeChild
    parent: TableTreeParent
    database: string
    icon?: boolean
  }>()

  const { inputGeneratedQuery } = useQueryCode()
  const isLoading = ref(false)
  const schema = ref<TableSchema>()
  const generated = ref<GeneratedQuery | null>(null)
  let disposed = false
  onScopeDispose(() => {
    disposed = true
  })

  const identity = (): TableIdentity => ({ database: props.database, table: props.parent.title })
  const identityKey = () => JSON.stringify([props.database, props.parent.title])

  const refreshGenerated = () => {
    generated.value = schema.value
      ? generateTableQueryRecipe(
          props.type,
          schema.value,
          props.type.startsWith('table.') ? undefined : props.node.title
        )
      : null
  }

  const syncFromCache = () => {
    schema.value = getCachedTableSchema(identity())
    refreshGenerated()
  }

  const loadSchema = async () => {
    const wanted = identityKey()
    const next = await loadTableSchema(identity())
    if (disposed || identityKey() !== wanted) return false
    schema.value = next
    refreshGenerated()
    return true
  }

  watch(() => [props.type, props.node.title, props.parent.title, props.database], syncFromCache)
  syncFromCache()

  // Tree nodes live in a shallowRef, so schema state is resolved through the
  // shared service instead of reading the node's lazily-mutated fields.
  const hoverQuickSelect = () => {
    loadSchema().catch(() => undefined)
  }

  const clickShortCut = async () => {
    if (isLoading.value) return
    isLoading.value = true
    try {
      if (!(await loadSchema()) || !generated.value) return
      inputGeneratedQuery(generated.value)
    } catch {
      // The schema service surfaces request failures; never insert a query
      // generated from stale or partial metadata.
    } finally {
      isLoading.value = false
    }
  }
</script>

<style lang="less" scoped>
  .short-cut-btn.arco-btn-text[type='button'] {
    color: var(--main-font-color);
    font-weight: 400;
    font-size: 13px;

    :deep(.arco-btn-icon svg),
    :deep(svg) {
      color: var(--gpt-icon-color);
    }
  }
</style>
