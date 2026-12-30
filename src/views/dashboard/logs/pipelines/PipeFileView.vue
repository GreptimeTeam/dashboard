<template lang="pug">
a-layout.full-height-layout.pipefile-view
  a-layout-sider.pipeline-sidebar(style="width: 50%" :resize-directions="['right']")
    a-card.light-editor-card(:bordered="false")
      template(#title)
        .card-title-with-description
          .card-title(:title="currFile.name") {{ isCreating ? t('pipeline.createTitle') : t('pipeline.editTitle', { name: currFile.name }) }}
          .card-description {{ t('pipeline.description') }}
            |
            a(href="https://docs.greptime.com/reference/pipeline/pipeline-config" target="_blank") {{ t('common.readMore') }}
      template(#extra)
        a-space
          a-popconfirm(:content="t('common.deleteConfirm')" @ok="handleDelete")
            a-button(
              v-if="!isCreating"
              type="text"
              status="danger"
              size="small"
            )
              | {{ t('common.delete') }}
          a-button(type="primary" size="small" @click="handleSave")
            | {{ t('common.save') }}
    a-card.pipeline-actions-card(v-if="!isCreating")
      a-button(type="text" size="small" @click="handleIngest")
        | {{ t('pipeline.ingestWithPipeline') }}
      a-button(type="text" size="small" @click="showCreateTableModal")
        | {{ t('pipeline.createTableFromPipeline') }}

    a-form.pipeline-form(
      ref="formRef"
      layout="vertical"
      :model="currFile"
      :rules="rules"
    )
      a-form-item.pipeline-form-toolbar-field.pipeline-form-toolbar-field--name(
        v-if="isCreating"
        field="name"
        :label="t('pipeline.name')"
      )
        a-input(v-model="currFile.name" :placeholder="t('pipeline.name')")
      a-form-item.pipeline-form-toolbar-field(v-if="!isCreating" field="version" :label="t('pipeline.version')")
        a-space
          | {{ currFile.version }}

      a-form-item.pipeline-content-item(field="content" :label="t('pipeline.yamlContent')")
        template(#help)
          div
        .full-width-height-editor.pipeline-editor.gpt-light-editor.gpt-square-editor
          LangEditor(v-model="currFile.content" style="width: 100%; height: 100%")
  a-layout-content.content-wrapper
    a-card.light-editor-card(:title="t('pipeline.input')" :bordered="false")
      template(#extra)
        a-space
          a-select(
            v-model="selectedContentType"
            style="width: 150px"
            size="small"
            :placeholder="t('pipeline.contentType')"
            @change="handleInputChange"
          )
            a-option(value="text/plain") text
            a-option(value="application/json") json
            a-option(value="application/x-ndjson") ndjson

          a-button(size="small" type="primary" @click="handleDebug") {{ t('pipeline.test') }}

      template(#title)
        .card-title-with-description
          .card-title {{ t('pipeline.input') }}
          .card-description {{ t('pipeline.inputDescription') }}

      a-alert(v-if="ymlError" type="error")
        | {{ ymlError }}
      .full-width-height-editor.pipeline-side-editor.gpt-light-editor.gpt-square-editor
        CodeMirror(
          v-model="debugForm.content"
          style="width: 100%; height: 100%"
          :extensions="extensions"
          :spellcheck="true"
          :autofocus="true"
          :indent-with-tab="true"
          :tabSize="2"
        )

    a-card.light-editor-card.output(:title="t('pipeline.output')" :bordered="false")
      template(#extra)
        a-radio-group.output-view-toggle(v-model="outputViewMode" type="button" size="small")
          a-radio(value="table") {{ t('pipeline.viewTable') }}
          a-radio(value="json") JSON

      template(#title)
        .card-title-with-description
          .card-title {{ t('pipeline.output') }}
          .card-description {{ t('pipeline.outputDescription') }}

      // Semantic Type Legend
      .semantic-legend(
        v-if="outputViewMode === 'table' && parsedOutputData.records && parsedOutputData.records.rows.length > 0"
      )
        ResultCount(:count="tableData.length")
        .legend-items
          .legend-item
            .legend-color.field
            .legend-label Field
          .legend-item
            .legend-color.tag
            .legend-label Tag
          .legend-item
            .legend-color.timestamp
            .legend-label Timestamp

      // Table View
      .output-table(v-if="outputViewMode === 'table'")
        DataGrid(
          :data="tableData"
          :columns="tableColumns"
          :loading="false"
          :show-context-menu="false"
          :wrap-line="true"
          :virtual="false"
          :enable-cell-copy="true"
        )

      .output-empty(v-else-if="isOutputEmpty")
        ResultState(table)

      // JSON View
      .full-width-height-editor.pipeline-side-editor.gpt-light-editor.gpt-square-editor(v-else)
        CodeMirror(
          style="width: 100%; height: 100%"
          :model-value="debugResponse"
          :extensions="extensions"
          :spellcheck="true"
          :autofocus="true"
          :indent-with-tab="true"
          :tabSize="2"
          :disabled="true"
        )

  // Create Table Modal
  CreateTableModal(ref="createTableModalRef" :pipeline-name="currFile.name")
</template>

<script setup name="PipeFileView" lang="ts">
  import { Notification } from '@arco-design/web-vue'
  import { Codemirror as CodeMirror } from 'vue-codemirror'
  import { basicSetup } from 'codemirror'
  import { json } from '@codemirror/lang-json'
  import { useI18n } from 'vue-i18n'
  import { create, list, del, debugContent, getByName } from '@/api/pipeline'
  import type { PipeFile } from '@/api/pipeline'
  import type { ColumnType } from '@/types/query'
  import router from '@/router'
  import DataGrid from '@/components/data-grid/DataGrid.vue'
  import ResultState from '@/components/result-toolbar/ResultState.vue'
  import ResultCount from '@/components/result-toolbar/ResultCount.vue'
  import LangEditor from '@/components/lang-editor.vue'
  import CreateTableModal from './create-table-modal/index.vue'
  import { toObj } from '../query/until'

  const { t } = useI18n()

  const emit = defineEmits(['refresh', 'del'])
  const props = defineProps<{
    filename: undefined | string
  }>()

  const isCreating = computed(() => !props.filename)

  const currFile = reactive<PipeFile>({
    name: '',
    content: `processors:
  - dissect:
      fields:
        - message
      patterns:
        - '%{ip} - %{user} [%{datetime}] "%{method} %{path} %{protocol}" %{status} %{size}'
  - date:
      fields:
        - datetime
      formats:
        - "%d/%b/%Y:%H:%M:%S %z"
transform:
  - fields:
      - message
      - ip
      - user
      - method
      - path
      - protocol
    type: string
  - fields:
      - status
      - size
    type: int64
  - fields:
      - datetime
    type: timestamp
    index: timestamp`,
    version: '',
  })

  const formRef = ref()

  const handleSave = () => {
    formRef.value?.validate((error: any) => {
      if (error) {
        return error
      }
      return create(currFile)
        .then(() => {
          Notification.success(t('dashboard.saveSuccess'))
          emit('refresh')
        })
        .then(() => {
          getByName(currFile.name).then((fileResult) => {
            Object.assign(currFile, fileResult)
          })
        })
    })
  }

  const handleDelete = () => {
    del(currFile.name, currFile.version).then(() => {
      emit('del')
    })
  }

  const rules = {
    name: [
      {
        required: true,
      },
    ],
    content: [
      {
        required: true,
      },
    ],
  }

  const selectedContentType = ref('text/plain')

  // Default content examples for different content types
  const defaultContent =
    '210.207.142.115 - AnthraX [26/Dec/2024:16:47:19 +0800] "DELETE /do-not-access/needs-work HTTP/2.0" 200 4488'
  const defaultJsonContent =
    '210.207.142.115 - AnthraX [26/Dec/2024:16:47:19 +0800] \\"DELETE /do-not-access/needs-work HTTP/2.0\\" 200 4488'
  const defaultContentExamples = {
    'text/plain': defaultContent,
    'application/json': JSON.stringify([{ message: defaultContent }, { message: defaultContent }], null, 2),
    'application/x-ndjson': `{"message": "${defaultJsonContent}"}\n{"message": "${defaultJsonContent}"}`,
  }

  const debugForm = reactive({
    content: defaultContentExamples[selectedContentType.value],
  })

  const handleInputChange = (type: string) => {
    debugForm.content = defaultContentExamples[type]
  }

  // Watch for content changes to auto-detect content type
  watch(
    () => debugForm.content,
    (newContent) => {
      // Skip auto-detection if content matches one of our default examples
      if (Object.values(defaultContentExamples).includes(newContent)) {
        return
      }

      try {
        JSON.parse(newContent)
        selectedContentType.value = 'application/json'
      } catch (e) {
        // If content contains newlines and each line is valid JSON, it's NDJSON
        if (newContent.includes('\n')) {
          const lines = newContent.split('\n').filter((line) => line.trim())
          const isNDJSON = lines.every((line) => {
            try {
              JSON.parse(line)
              return true
            } catch {
              return false
            }
          })
          if (isNDJSON) {
            selectedContentType.value = 'application/x-ndjson'
          } else {
            selectedContentType.value = 'text/plain'
          }
        } else {
          selectedContentType.value = 'text/plain'
        }
      }
    }
  )

  const extensions = [basicSetup, json()]
  const debugResponse = ref('')

  const outputViewMode = ref('table')
  const parsedOutputData = ref({
    records: {
      rows: [],
      schema: {
        column_schemas: [],
      },
    },
    dimensionsAndXName: {
      dimensions: [],
      xAxis: '',
    },
    key: 0,
    type: 'table',
  })

  // DataTable specific variables
  const tableData = ref<Array<any>>([])
  const tableColumns = ref<Array<ColumnType>>([])
  const isOutputEmpty = computed(() => tableData.value.length === 0)

  const schemaMapping = {
    TIMESTAMP_SECOND: 'TimestampSecond',
    TIMESTAMP_MILLISECOND: 'TimestampMillisecond',
    TIMESTAMP_MICROSECOND: 'TimestampMicrosecond',
    TIMESTAMP_NANOSECOND: 'TimestampNanosecond',
  }
  function handleDebug() {
    debugContent(currFile.content, debugForm.content, selectedContentType.value).then((result) => {
      debugResponse.value = JSON.stringify(result[0], null, 2)
      const rows = result[0].rows.map((row) => {
        return row.map((item) => {
          return item.value
        })
      })
      const schema = result[0].schema || []

      // Parse response for DataGrid format (keep for compatibility)
      parsedOutputData.value = {
        records: {
          rows,
          schema: {
            column_schemas: schema.map((col) => ({
              name: col.name,
              data_type: col.data_type || 'String',
            })),
          },
        },
        dimensionsAndXName: {
          dimensions: schema.map((col) => col.name),
          xAxis: schema.length > 0 ? schema[0].name : '',
        },
        key: Date.now(),
        type: 'table',
      }

      // Update DataTable format
      const schemas = schema.map((col) => ({
        name: col.name,
        title: col.name,
        data_type: schemaMapping[col.data_type] || col.data_type || 'String',
        semantic_type: col.column_type,
      }))

      tableColumns.value = schemas
      tableData.value = rows.map((row, index) => {
        return toObj(row, schemas, index, null)
      })
    })
  }

  const ymlError = ref('')

  const createTableModalRef = ref()

  function getData() {
    const name = props.filename
    if (name) {
      getByName(name).then((result) => {
        Object.assign(currFile, result)
      })
    }
  }
  getData()

  const handleIngest = () => {
    router.push({
      name: 'log-ingestion-input',
      query: {
        pipeline: currFile.name,
      },
    })
  }

  // Show create table modal
  const showCreateTableModal = () => {
    if (createTableModalRef.value?.open) {
      createTableModalRef.value.open()
    }
  }
</script>

<style lang="less" scoped>
  .pipefile-view {
    height: 100%;
    background: var(--gpt-bg-app);
    font-size: var(--gpt-font-md);
  }

  .pipefile-view :deep(.arco-resizebox-trigger-vertical) {
    width: 1px;
    background: var(--gpt-border-strong);

    &::before,
    &::after {
      display: none;
    }
  }

  .pipeline-sidebar :deep(.arco-layout-sider-children) {
    height: 100%;
    display: flex;
    flex-direction: column;
    overflow: auto;

    > .arco-card {
      height: auto;
      flex: none;
    }
  }

  .content-wrapper {
    display: flex;
    flex-direction: column;
    min-width: 0;
    padding-bottom: 0;

    :deep(.arco-card-body) {
      padding: 0;
      overflow: hidden;
    }
  }

  // ===================
  // EDITOR COMPONENTS
  // ===================
  .pipeline-form,
  .pipeline-content-item,
  .pipeline-content-item :deep(.arco-form-item-wrapper-col),
  .pipeline-content-item :deep(.arco-form-item-content-wrapper) {
    display: flex;
    flex-direction: column;
    flex: 1;
    min-height: 0;
    align-items: stretch;
  }

  .pipeline-content-item {
    min-height: 160px;

    :deep(.arco-form-item-content) {
      flex: 1;
      min-height: 0;
    }
  }

  // ===================
  // CARD COMPONENTS
  // ===================
  .light-editor-card {
    display: flex;
    flex-direction: column;
    background: var(--gpt-bg-panel);
    border-radius: 0;

    :deep(.arco-card-body) {
      flex: 1;
      display: flex;
      flex-direction: column;
      height: 100%;
      overflow: hidden; // Prevent content from expanding card
    }
    :deep(.arco-card-header) {
      flex-shrink: 0;
    }
  }

  // ===================
  // OUTPUT SECTION
  // ===================
  .light-editor-card.output {
    border: 1px solid var(--gpt-border-default);
  }

  .output-header {
    display: flex;
    justify-content: space-between;
    align-items: center;
    margin-bottom: 8px;
  }

  .output-view-toggle {
    width: auto !important;
    display: inline-flex !important;
    flex-shrink: 0 !important;
    align-self: flex-start !important;
  }

  .output-table {
    overflow: auto;
    flex: 1;
  }

  .output-empty {
    display: flex;
    flex: 1;
    align-items: center;
    justify-content: center;
    min-height: 120px;
  }

  // ===================
  // ARCO DESIGN OVERRIDES
  // ===================
  :deep(.arco-card) {
    border-radius: 0;
    border-bottom: none;
  }

  :deep(.arco-card.light-editor-card) {
    flex: 1;
    min-height: 0;
    overflow: hidden;
  }

  .card-title-with-description {
    overflow: hidden;

    .card-title {
      margin-bottom: 2px;
      overflow: hidden;
      text-overflow: ellipsis;
      color: var(--gpt-text-primary);
      font-size: var(--gpt-font-md);
      font-weight: 700;
      line-height: 18px;
    }

    .card-description {
      color: var(--gpt-text-secondary);
      font-size: var(--gpt-font-sm);
      font-weight: normal;
      line-height: 16px;
      overflow: hidden;
      text-overflow: ellipsis;
    }
  }

  // ===================
  // SEMANTIC TYPE STYLES
  // ===================

  .semantic-legend {
    display: flex;
    align-items: center;
    gap: 16px;
    margin-bottom: 12px;
    margin-top: 12px;
    justify-content: flex-end;

    .legend-title {
      font-size: var(--gpt-font-base);
      font-weight: 600;
      color: var(--gpt-text-secondary);
    }

    .legend-items {
      display: flex;
      gap: 16px;
    }

    .legend-item {
      display: flex;
      align-items: center;
      gap: 6px;

      .legend-color {
        width: 12px;
        height: 12px;
        border-radius: 2px;
        border: 1px solid var(--color-border-3);

        &.field {
          background-color: var(--gpt-semantic-field);
        }

        &.tag {
          background-color: var(--gpt-semantic-tag);
        }

        &.timestamp {
          background-color: var(--gpt-semantic-timestamp);
        }
      }

      .legend-label {
        font-size: var(--gpt-font-base);
        color: var(--gpt-text-secondary);
      }
    }
  }

  .pipeline-form-toolbar-field {
    padding: var(--gpt-toolbar-padding);

    &--name {
      width: 200px;
    }
  }

  .light-editor-card :deep(.arco-card-header) {
    height: auto;
    min-height: 0;
    padding: var(--gpt-toolbar-padding);
    border-bottom: 1px solid var(--gpt-border-default);
    background: var(--gpt-bg-panel);
  }

  .light-editor-card :deep(.arco-card-size-medium .arco-card-header) {
    height: auto;
  }

  .light-editor-card :deep(.arco-card-header-title) {
    min-width: 0;
  }

  .light-editor-card :deep(.arco-card-header-extra) {
    flex-shrink: 0;
  }

  .full-width-height-editor :deep(.cm-editor) {
    border-right: 0;
    border-left: 0;
  }

  .pipeline-side-editor :deep(.cm-editor) {
    border-top: 0;
  }

  .section-divider {
    height: 1px;
    margin: 0;
    background: var(--gpt-border-default);
    border: none;
    position: relative;
  }

  // ===================
  // PIPELINE ACTIONS CARD
  // ===================
  .pipeline-actions-card {
    margin: 0;
    padding: 0;
    background: var(--gpt-bg-header);
    border-top: 0;
    border-right: 0;
    border-bottom: 1px solid var(--gpt-border-default);
    border-left: 0;
    border-radius: 0;

    :deep(.arco-card-body) {
      display: flex;
      gap: var(--gpt-gap-md);
      flex-wrap: wrap;
      padding: var(--gpt-toolbar-padding);
    }
  }

  .pipeline-actions-card :deep(.arco-btn) {
    border-color: var(--gpt-border-strong);
    color: var(--gpt-text-primary);
    background: var(--gpt-bg-panel);
  }

  .pipeline-actions-card :deep(.arco-btn:hover) {
    color: var(--gpt-brand-900);
    background: var(--gpt-nav-active-bg);
  }

  .pipeline-content-item :deep(.arco-form-item-label-col) {
    padding: var(--gpt-toolbar-padding);
    background: var(--gpt-bg-header);
    border-top: 1px solid var(--gpt-border-default);
    border-bottom: 1px solid var(--gpt-border-default);
  }

  .pipeline-content-item :deep(.arco-form-item-wrapper-col) {
    position: relative;
  }

  .pipeline-content-item :deep(.arco-form-item-message) {
    position: absolute;
    top: -26px;
    right: 8px;
    margin: 0;
    line-height: 16px;
    text-align: right;
  }

  :deep(.arco-form-item-layout-vertical > .arco-form-item-label-col) {
    margin-bottom: 0;
  }
</style>
