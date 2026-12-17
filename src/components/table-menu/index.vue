<template lang="pug">
a-dropdown.tables(trigger="click" position="right" @popup-visible-change="onPopupVisibleChange")
  a-button.menu-button(type="text" @click="(event) => clickMenu(event, nodeData)")
    template(#icon)
      svg.icon-14.rotate-90
        use(href="#extra")
  template(#content)
    a-doption(
      v-if="!isColumn"
      click.stop
      :class="nodeData.childrenType === 'columns' && expandedKeys?.includes(nodeData.key) ? 'selected' : ''"
      @click="(event) => expandChildren(event, nodeData, 'columns')"
    )
      template(#icon)
        svg.icon-14.icon-color
          use(href="#columns")
      | {{ $t('dashboard.columns') }}
    a-tooltip(position="right" :content="$t('dashboard.hints.details')")
      a-doption(
        v-if="!isColumn"
        :class="nodeData.childrenType === 'details' && expandedKeys?.includes(nodeData.key) ? 'selected' : ''"
        @click="(event) => expandChildren(event, nodeData, 'details')"
      )
        template(#icon)
          svg.icon-14.icon-color
            use(href="#details")
        | {{ $t('dashboard.details') }}
    template(v-if="!isColumn")
      a-doption
        a-dropdown.quick-select.tree-quick-select(trigger="hover" position="right")
          a-space(:size="6")
            svg.icon-14.icon-color
              use(href="#query")
            | {{ $t('dashboard.quickSelect') }}
          template(#content)
            a-doption(v-for="recipe of tableRecipes" :key="recipe.id")
              ShortCut(
                :type="recipe.id"
                :node="nodeData"
                :parent="tableNode"
                :label="$t(recipe.labelKey)"
                :database="database"
              )
    template(v-else)
      a-doption(v-for="recipe of columnRecipes" :key="recipe.id" click.stop)
        ShortCut(
          :type="recipe.id"
          :node="nodeData"
          :parent="tableNode"
          :label="$t(recipe.labelKey)"
          :database="database"
        )
    a-tooltip(position="right" :content="$t('common.copyToClipboard')")
      a-doption(@click="copy(nodeData.title)")
        template(v-if="!isColumn" #icon)
          svg.icon-14.icon-color(v-if="copied === false")
            use(href="#copy-new")
          svg.icon-14(v-else)
            icon-check.success-color
        | {{ $t('common.copyName') }}
</template>

<script lang="ts" setup name="TableMenu">
  import type { TableTreeChild, TableTreeParent } from '@/store/modules/database/types'
  import type { TableIdentity, TableSchema } from '@/types/table-schema'
  import type { QueryRecipe } from '@/utils/table-query-recipes'
  import { getColumnQueryRecipes, getTableQueryRecipes } from '@/utils/table-query-recipes'
  import { getCachedTableSchema, loadTableSchema } from '@/services/table-schema'
  import { useClipboard } from '@vueuse/core'

  const props = defineProps<{
    nodeData: TableTreeParent
    expandedKeys?: number[]
    expandedTablesTree?: TableTreeParent[]
    database: string
    isColumn?: boolean
  }>()
  const emits = defineEmits(['expandChildren'])
  const source = ref('')
  const { copy, copied } = useClipboard({ source })

  const expandChildren = (event: MouseEvent, nodeData: TableTreeParent, childrenType: string) => {
    event.stopPropagation()
    emits('expandChildren', event, nodeData, childrenType)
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

  const onPopupVisibleChange = (visible: boolean) => {
    if (!visible) return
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

  const clickMenu = (event: MouseEvent, nodeData: TableTreeParent) => {
    if (props.expandedKeys.includes(nodeData.key)) {
      event.stopPropagation()
    }
  }
</script>

<style lang="less" scoped>
  :deep(.arco-btn-text[type='button']) {
    color: var(--main-font-color);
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
        color: var(--main-font-color);
      }

      .arco-dropdown-option {
        &:not(.arco-dropdown-option-disabled, .arco-dropdown-option-has-suffix):hover {
          background-color: var(--list-hover-color);
        }
        .arco-dropdown-option-content {
          .arco-btn-text[type='button'] {
            padding: 0 16px 0 0;
            color: var(--main-font-color);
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
      .arco-dropdown-option.selected {
        color: var(--brand-color);
        svg {
          color: var(--brand-font-color);
        }
      }
    }
  }
</style>
