<template lang="pug">
a-layout-header
  TopBarIngest(:hasButtons="false")
    template(#selector)
      slot(name="selector" :config="config")
    template(#extra)
      slot(
        name="extra"
        :toggleDoc="toggleDoc"
        :docVisible="docVisible"
        :config="config"
      )
a-layout-content.main-content.gpt-ingest-upload
  a-upload(
    action="/"
    :auto-upload="false"
    :multiple="false"
    :file-list="file ? [{ name: file.name, size: file.size }] : []"
    :show-file-list="false"
    @before-upload="beforeUpload"
  )
    template(#upload-button)
      .upload-box(:class="{ error: sizeError }")
        a-space(
          v-if="!sizeError"
          direction="vertical"
          align="center"
          :size="30"
        )
          .tip {{ config.dragText || $t('ingest.dropFile') }} ({{ $t('ingest.sizeLimit', { size: config.maxSize || 10 }) }})
          a-button(type="primary" size="large") {{ config.buttonText || $t('menu.dashboard.upload') }}
        a-space(
          v-else
          direction="vertical"
          align="center"
          :size="30"
        )
          a-space(direction="vertical" align="center" :size="10")
            .reupload
              svg.icon-30
                use(href="#mistake30")
            .tip {{ $t('ingest.tooLarge', { name: file.name, size: fileSize }) }}
            .file-info {{ $t('ingest.sizeLimit', { size: config.maxSize || 10 }) }}
          a-button(type="primary" size="large") {{ config.buttonText || $t('menu.dashboard.upload') }}

  a-modal(
    v-model:visible="visible"
    modal-class="file-modal"
    :title="config.modalTitle || $t('ingest.preview')"
    :footer="false"
    @close="resetFile"
  )
    template(#title)
      TopBarIngest(
        :disabled="!dataFromFile || isProcessLoading"
        :loading="isProcessLoading"
        :submitLabel="config.submitLabel || $t('ingest.process')"
        @submit="submit"
      )
        template(#selector)
          slot(name="modal-selector" :config="config")

    .error(v-if="errorMessage")
      a-alert(type="error" show-icon)
        a-typography-text(title="" :ellipsis="{ rows: 1, showTooltip: true }") {{ errorMessage }}

    a-spin.file-preview-spin(
      style="width: 100%"
      :tip="config.readingTip || $t('ingest.reading')"
      :loading="isReadingFile"
    )
      a-card.file-scrollbar.gpt-light-editor-card(:bordered="false")
        .full-width-height-editor.card-editor.gpt-light-editor.gpt-square-editor
          CodeMirror(
            v-model="codeInEditor"
            :style="{ width: '100%', height: '100%' }"
            :extensions="extensions"
            :spellcheck="true"
            :indent-with-tab="true"
            :tabSize="2"
            :disabled="true"
          )
      span.load(v-if="collapsed && remainingLines")
        a.text {{ $t('ingest.moreLines', { count: remainingLines }) }}
        a.button(type="text" size="mini" @click="loadMore") {{ config.expandText || $t('ingest.expand') }}

  a-drawer.ingest(
    v-if="config.hasDoc"
    v-model:visible="docVisible"
    placement="right"
    title=""
    :width="510"
    :footer="false"
  )
    slot(name="doc-content" :config="config")
</template>

<script lang="ts" setup>
  import { Codemirror as CodeMirror } from 'vue-codemirror'
  import { basicSetup } from 'codemirror'
  import { json } from '@codemirror/lang-json'
  import { isObject } from '@/utils/is'

  const props = defineProps({
    config: {
      type: Object,
      required: true,
    },
  })

  const { activeTab } = storeToRefs(useIngestStore())

  const file = ref(null)
  const visible = ref(false)
  const isProcessLoading = ref(false)
  const isReadingFile = ref(false)
  const sizeError = ref(false)
  const collapsed = ref(true)
  const dataFromFile = ref('')
  const codeInEditor = ref('')
  const errorMessage = ref('')

  const docVisible = ref(false)

  const toggleDoc = () => {
    docVisible.value = !docVisible.value
  }

  onActivated(() => {
    activeTab.value = props.config.tabKey
  })

  const remainingLines = computed(() => {
    return dataFromFile.value.split('\n').length > 10 ? dataFromFile.value.split('\n').length - 10 : 0
  })

  const loadMore = () => {
    collapsed.value = false
    codeInEditor.value = dataFromFile.value
  }

  const fileSize = computed(() => {
    if (file.value) {
      if (file.value.size < 1024) {
        return `${file.value.size} bytes`
      }
      if (file.value.size < 1024 * 1024) {
        return `${(file.value.size / 1024).toFixed(2)} KB`
      }
      return `${(file.value.size / 1024 / 1024).toFixed(2)} MB`
    }
    return 0
  })

  const resetFile = () => {
    file.value = null
    errorMessage.value = ''
    dataFromFile.value = ''
    codeInEditor.value = ''
    collapsed.value = true
    sizeError.value = false
  }

  const beforeUpload = (newFile) => {
    file.value = newFile
    sizeError.value = false

    const maxBytes = (props.config.maxSize || 10) * 1024 * 1024
    if (newFile.size > maxBytes) {
      sizeError.value = true
      return false
    }

    visible.value = true
    const reader = new FileReader()
    reader.readAsText(newFile)
    reader.onload = (e: any) => {
      collapsed.value = true
      dataFromFile.value = e.target.result
      codeInEditor.value = dataFromFile.value.split('\n').slice(0, 10).join('\n')
    }
    reader.onloadstart = () => {
      isReadingFile.value = true
    }
    reader.onloadend = () => {
      isReadingFile.value = false
    }
    return false
  }

  const submit = async () => {
    if (!dataFromFile.value || isProcessLoading.value) return

    isProcessLoading.value = true
    const result = await props.config.submitHandler(dataFromFile.value, props.config.params)

    const fileInfo = file.value ? `${file.value.name}(${fileSize.value})` : ''

    if (isObject(result) && Reflect.has(result, 'error')) {
      errorMessage.value = result.error
    } else {
      const codeTooltip =
        remainingLines.value > 0
          ? `${dataFromFile.value.split('\n').slice(0, 10).join('\n')}\n...${remainingLines.value} lines more`
          : dataFromFile.value

      resetFile()
      visible.value = false
    }
    isProcessLoading.value = false
  }

  const extensions = computed(() => {
    const contentType = props.config?.params?.contentType

    if (contentType === 'application/json' || contentType === 'application/x-ndjson') {
      return [basicSetup, json()]
    }

    return [basicSetup]
  })
</script>

<style lang="less" scoped>
  .gpt-ingest-upload {
    .arco-upload {
      width: 100%;
    }
  }

  .upload-box {
    width: 100%;
    height: 262px;
    border: 2px dashed var(--border-color);
    display: flex;
    justify-content: center;
    align-items: center;
    &.error {
      border-color: var(--danger-color);
      background: var(--danger-bg-color);
    }
    .arco-btn {
      font-weight: 700;
      font-size: var(--gpt-font-lg);
      font-family: var(--font-family-base);
      padding: var(--gpt-gap-lg) var(--gpt-gap-xl);
      height: var(--gpt-control-height-md);
    }
  }

  .tip {
    font-family: var(--font-family-base);
    font-weight: 700;
    font-size: var(--gpt-font-xl);
    color: var(--gpt-text-primary);
    line-height: 28px;
  }

  .reupload {
    display: flex;
    justify-content: center;
    padding-bottom: var(--gpt-gap-lg);
  }

  .file-info {
    font-size: var(--gpt-font-md);
    line-height: 20px;
  }

  .main-content {
    display: flex;
    align-items: center;
    justify-content: center;
  }

  .error {
    :deep(.arco-alert) {
      padding: var(--gpt-gap-sm) var(--gpt-page-padding-x);
      border-radius: var(--gpt-radius-sm);
      background: var(--danger-bg-color);
      .arco-typography {
        color: var(--gpt-text-primary);
        margin: 0;
        font-size: var(--gpt-font-md);
      }
    }
  }

  :deep(.arco-card.file-scrollbar) {
    max-height: calc(100vh - 200px);
    overflow: hidden;
    min-height: 100px;
    border-radius: 0;
  }

  :deep(.file-preview-spin .arco-spin-children) {
    min-height: 100px;
  }

  :deep(.arco-spin-tip) {
    color: var(--brand-color);
  }
</style>

<style lang="less">
  .arco-modal.file-modal {
    width: 800px;
    max-width: calc(100vw - 32px);
    .gpt-content-toolbar {
      height: auto;
    }
    .arco-modal-header {
      height: auto;
      padding: var(--gpt-gap-lg) var(--gpt-page-padding-x) 0;
      .arco-modal-close-btn {
        font-size: var(--gpt-font-xl);
      }
    }
    .arco-modal-body {
      padding: 0 var(--gpt-page-padding-x) var(--gpt-page-padding-x);
      .arco-spin {
        margin-top: var(--gpt-gap-lg);
        border: 1px solid var(--gpt-border-strong);
        border-radius: var(--gpt-radius-sm);
        overflow: hidden;
      }
      .load {
        padding-left: var(--gpt-gap-sm);
        font-size: var(--gpt-font-md);
      }
      .text {
        color: var(--main-font-color);
        padding-right: 4px;
      }
      .button {
        cursor: pointer;
        color: var(--brand-color);
        text-decoration-line: underline;
      }
    }
  }
</style>
