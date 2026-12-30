<template lang="pug">
a-dropdown.tables(trigger="click" position="right" @popup-visible-change="onPopupVisibleChange")
  a-button.menu-button(type="text" @click.stop="rememberAnchor")
    template(#icon)
      svg.icon-14.rotate-90
        use(href="#extra")
  template(#content)
    template(v-if="!isColumn")
      a-doption(@click="showDetails")
        template(#icon)
          svg.icon-14.icon-color
            use(href="#details")
        | {{ $t('dashboard.details') }}
      a-divider(:margin="4")
    template(v-for="recipe of (isColumn ? columnRecipes : tableRecipes)" :key="recipe.id")
      a-divider(v-if="recipe.dividerBefore" :margin="4")
      a-doption
        ShortCut(
          :type="recipe.id"
          :node="nodeData"
          :parent="tableNode"
          :label="$t(recipe.labelKey)"
          :database="database"
          :opened-at="openedAt"
        )
</template>

<script lang="ts" setup name="TableMenu">
  import type { TableTreeChild, TableTreeParent } from '@/store/modules/database/types'
  import type { TableIdentity, TableSchema } from '@/types/table-schema'
  import type { QueryRecipe } from '@/utils/table-query-recipes'
  import { getColumnQueryRecipes, getTableQueryRecipes } from '@/utils/table-query-recipes'
  import { getCachedTableSchema, loadTableSchema } from '@/services/table-schema'

  const props = defineProps<{
    nodeData: TableTreeParent
    expandedTablesTree?: TableTreeParent[]
    database: string
    isColumn?: boolean
  }>()
  const emit = defineEmits<{ (event: 'details', anchor: HTMLElement): void }>()
  let anchor: HTMLElement | null = null
  const rememberAnchor = (event: MouseEvent) => {
    anchor = (event.currentTarget as HTMLElement).closest('.tree-data')
  }
  const showDetails = () => {
    if (anchor?.isConnected && anchor.dataset.table === props.nodeData.title) emit('details', anchor)
  }

  const tableNode = computed<TableTreeParent>(() => {
    if (!props.isColumn) return props.nodeData
    const { parentKey } = props.nodeData as unknown as TableTreeChild
    return props.expandedTablesTree?.find((node) => node.key === parentKey) ?? props.nodeData
  })

  const tableIdentity = computed<TableIdentity>(() => ({
    database: props.database,
    table: tableNode.value.title,
  }))
  const identityKey = computed(() => JSON.stringify([props.database, tableNode.value.title]))

  const schema = shallowRef<TableSchema>()
  const syncCachedSchema = () => {
    schema.value = getCachedTableSchema(tableIdentity.value)
  }

  const ensureSchema = async () => {
    const wanted = identityKey.value
    const next = await loadTableSchema(tableIdentity.value)
    if (wanted === identityKey.value) schema.value = next
  }

  // Freeze absolute range defaults for both preview and insertion.
  const openedAt = ref(0)
  const onPopupVisibleChange = (visible: boolean) => {
    if (!visible) return
    openedAt.value = Date.now()
    syncCachedSchema()
    ensureSchema().catch(() => undefined)
  }

  const fallbackTableRecipe: QueryRecipe = { id: 'table.browse', labelKey: 'tableMenu.queryTable' }
  const fallbackColumnRecipe: QueryRecipe = { id: 'column.query', labelKey: 'tableMenu.queryColumn' }

  const tableRecipes = computed<QueryRecipe[]>(() =>
    schema.value ? getTableQueryRecipes(schema.value) : [fallbackTableRecipe]
  )
  const columnRecipes = computed<QueryRecipe[]>(() => {
    if (!schema.value) return [fallbackColumnRecipe]
    const recipes = getColumnQueryRecipes(schema.value, props.nodeData.title)
    return recipes.length ? recipes : [fallbackColumnRecipe]
  })
</script>

<style lang="less" scoped>
  :deep(.arco-btn-text[type='button']) {
    color: var(--gpt-text-primary);
    border-radius: 0;
    width: 100%;
    justify-content: flex-start;
  }

  .menu-button {
    display: none;
  }

  .arco-btn.arco-dropdown-open {
    display: flex;
    background: var(--list-hover-color);
  }
</style>

<style lang="less">
  .tables {
    .arco-dropdown {
      .arco-dropdown-option {
        color: var(--gpt-text-primary);
      }

      .arco-dropdown-option {
        &:not(.arco-dropdown-option-disabled, .arco-dropdown-option-has-suffix):hover {
          background-color: var(--list-hover-color);
        }
        .arco-dropdown-option-content {
          .arco-btn-text[type='button'] {
            padding: 0 16px 0 0;
            color: var(--gpt-text-primary);
            &:hover {
              background: transparent;
            }
          }
        }
        &.arco-dropdown-option-has-suffix {
          padding: 0;
          &:hover {
            background: transparent;
          }
        }
      }
    }
  }
</style>
