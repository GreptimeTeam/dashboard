<template lang="pug">
a-spin(style="width: 100%; height: 100%")
  a-layout.detail-layout.new-layout.logs-pipelines-layout
    a-layout-sider(:resize-directions="['right']" :width="228")
      a-card.gpt-page-sidebar.gpt-sidebar-header-card(:bordered="false")
        template(#title)
          a-space.space-between(fill style="width: 100%")
            | {{ $t('menu.dashboard.logPipeline') }}
            a-button-group
              a-tooltip(mini position="bl" :content="$t('logsQuery.newFile')")
                a-button#new-file(
                  type="text"
                  size="small"
                  :aria-label="$t('logsQuery.newFile')"
                  @click="clickNewFile"
                )
                  template(#icon)
                    svg.icon-16
                      use(href="#file-add")

        a-scrollbar.gpt-vertical-scrollbar
          a-empty(v-if="!pipelines.length" :description="loadError || undefined")
            template(#image)
              svg.icon-32
                use(href="#empty")
          a-menu.gpt-sidebar-menu(v-model:selected-keys="selectedKeys" mode="vertical" :collapsed="false")
            a-menu-item(
              v-for="file in pipelines"
              :key="file.name"
              type="text"
              long
            )
              template(#icon)
                svg.icon-15
                  use(href="#details")
              span.gpt-sidebar-menu-text {{ file.name }}.yaml
    a-layout-content.layout-content
      PipeFileView(
        :key="selectedKeys[0]"
        :filename="selectedKeys[0]"
        @refresh="handleList"
        @del="handleDel"
      )
</template>

<script lang="ts" name="PipeIndex" setup>
  import { Message } from '@arco-design/web-vue'
  import { useI18n } from 'vue-i18n'
  import { list } from '@/api/pipeline'
  import type { PipeFile } from '@/api/pipeline'
  import getRequestErrorMessage from '@/utils/request-error'
  import PipeFileView from './PipeFileView.vue'

  const { t } = useI18n()
  const route = useRoute()
  const { filename } = route.query
  const selectedKeys = ref<Array<string>>(filename ? [filename as string] : [])
  const pipelines = ref<Array<PipeFile>>([])
  // A missing `greptime_private.pipelines` table is an empty list (silently); anything
  // else — most importantly a 403 from a SQL role that cannot read `greptime_private` —
  // must be visible instead of leaving a blank sidebar behind.
  const loadError = ref('')

  const router = useRouter()

  const clickNewFile = () => {
    selectedKeys.value = []
  }

  /* global BigInt */

  const handleList = () =>
    list()
      .then((result) => {
        loadError.value = ''
        pipelines.value = result
        if (!pipelines.value.length) {
          selectedKeys.value = []
        }
        if (!selectedKeys.value.length) {
          if (pipelines.value.length) {
            selectedKeys.value = [pipelines.value[0].name as string]
          }
        }
      })
      .catch((error) => {
        console.error('Failed to load pipelines:', error)
        loadError.value = getRequestErrorMessage(error, t('common.unknownError'))
        pipelines.value = []
        selectedKeys.value = []
        Message.error(t('pipeline.loadFailed', { msg: loadError.value }))
      })

  const handleDel = () => {
    selectedKeys.value = []
    handleList()
  }

  onMounted(() => {
    handleList().then(() => {
      if (route.query.create === '1') {
        clickNewFile()
        router.replace({ query: { ...route.query, create: undefined } })
      }
    })
  })

  watch(selectedKeys, (newVal) => {
    if (newVal && newVal[0]) {
      router.push({
        query: {
          filename: newVal[0],
        },
      })
    } else {
      router.push({
        query: {},
      })
    }
  })
</script>
