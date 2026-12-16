<template lang="pug">
a-tooltip(position="right" :content="codeInfo.code")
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
  import useSiderTabs from '@/hooks/sider-tabs'
  import type { TableTreeParent, TreeChild } from '@/store/modules/database/types'
  import { buildTableShortcutSql } from '@/utils/table-sql-shortcuts'

  const props = defineProps<{
    label: string
    type: string
    node: TreeChild
    parent: TableTreeParent
    database: string
    icon?: boolean
  }>()

  const { inputFromNewLineToQueryCode } = useQueryCode()
  const { loadMoreColumns } = useSiderTabs()

  const isLoading = ref(false)

  const getCodeInfo = () =>
    buildTableShortcutSql({
      type: props.type,
      table: props.parent.title,
      database: props.database,
      timeIndexName: props.parent.timeIndexName,
      columnName: props.node.title,
    })

  const codeInfo = ref(getCodeInfo())
  const refreshCodeInfo = () => {
    codeInfo.value = getCodeInfo()
  }

  watch(() => [props.type, props.node.title, props.parent.title, props.database], refreshCodeInfo)

  // Tree nodes live in a shallowRef: loading metadata does not notify SQL that
  // already read timeIndexName. Share one request per component and refresh
  // the preview / generated SQL once it settles.
  let metadataRequest: Promise<void> | null = null
  const ensureTableMetadata = () => {
    if (props.parent.timeIndexName || props.parent.columns?.length) return Promise.resolve()
    if (!metadataRequest) {
      metadataRequest = loadMoreColumns(props.parent, true, props.database)
        .then(
          () => undefined,
          () => undefined
        )
        .then(() => {
          metadataRequest = null
        })
    }
    return metadataRequest
  }

  const hoverQuickSelect = async () => {
    const needsMetadata = !props.parent.timeIndexName && !props.parent.columns?.length
    if (needsMetadata) isLoading.value = true
    try {
      await ensureTableMetadata()
    } finally {
      if (needsMetadata) isLoading.value = false
    }
    refreshCodeInfo()
  }

  const clickShortCut = async () => {
    if (!props.parent) return
    const needsMetadata = !props.parent.timeIndexName && !props.parent.columns?.length
    if (needsMetadata) isLoading.value = true
    try {
      await ensureTableMetadata()
    } finally {
      if (needsMetadata) isLoading.value = false
    }
    refreshCodeInfo()
    if (!codeInfo.value.code) return
    inputFromNewLineToQueryCode(codeInfo.value.code, codeInfo.value.cursorBack)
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
