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
  import type { TableTreeChild, TableTreeParent, TreeChild } from '@/store/modules/database/types'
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
    openedAt: number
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

  const fallbackSchema = (): TableSchema => {
    const { timeIndexName } = props.parent
    const column = props.type === 'column.query' ? (props.node as TableTreeChild) : undefined
    return {
      database: props.database,
      table: props.parent.title,
      columns: column ? [{ name: column.title, dataType: column.dataType || '', nullable: true }] : [],
      timeIndex: timeIndexName && timeIndexName !== '%TIMESTAMP%' ? timeIndexName : undefined,
    }
  }

  const canUseFallback = () => props.type === 'table.browse' || props.type === 'column.query'

  const generateFrom = (currentSchema: TableSchema) =>
    generateTableQueryRecipe(
      props.type,
      currentSchema,
      props.type.startsWith('table.') ? undefined : props.node.title,
      props.openedAt
    )

  const refreshGenerated = () => {
    const fromSchema = schema.value ? generateFrom(schema.value) : null
    generated.value = fromSchema ?? (canUseFallback() ? generateFrom(fallbackSchema()) : null)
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

  watch(() => [props.openedAt, props.type, props.node.title, props.parent.title, props.database], syncFromCache)
  syncFromCache()

  // Tree nodes live in a shallowRef, so schema state is resolved through the
  // shared service. The two menu fallbacks above can still use the node's
  // last-known names/time index if that request fails.
  const hoverQuickSelect = () => {
    loadSchema().catch(() => undefined)
  }

  const clickShortCut = async () => {
    if (isLoading.value) return
    const wanted = identityKey()
    isLoading.value = true
    try {
      let loaded = false
      try {
        loaded = await loadSchema()
      } catch {
        loaded = false
      }
      if (disposed || identityKey() !== wanted) return
      if (!loaded) refreshGenerated()
      if (generated.value) inputGeneratedQuery(generated.value)
    } finally {
      isLoading.value = false
    }
  }
</script>

<style lang="less" scoped>
  .short-cut-btn.arco-btn-text[type='button'] {
    color: var(--gpt-text-primary);
    font-weight: 400;
    font-size: 13px;

    :deep(.arco-btn-icon svg),
    :deep(svg) {
      color: var(--gpt-icon-color);
    }
  }
</style>
