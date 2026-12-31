<template lang="pug">
// First row: Database and Table
a-form.sql-builder-form(
  layout="inline"
  label-align="right"
  size="small"
  :model="form"
)
  a-form-item(:label="t('sqlBuilder.database')")
    a-select(
      v-model="form.database"
      style="min-width: 120px; width: auto"
      :placeholder="t('sqlBuilder.selectDatabase')"
      :allow-search="true"
      :trigger-props="{ autoFitPopupMinWidth: true }"
      :options="filteredDatabaseList"
      @change="handleDatabaseChange"
    )
  a-form-item(:label="t('sqlBuilder.table')")
    a-select(
      v-model="form.table"
      style="min-width: 120px; width: auto"
      :placeholder="t('sqlBuilder.selectTable')"
      :allow-search="true"
      :trigger-props="{ autoFitPopupMinWidth: true }"
      :options="tables"
      :virtual-list-props="{ height: 260, fixedSize: true, estimatedSize: 36 }"
      :filter-option="!remoteTableSearch"
      :loading="tableSearching"
      @search="handleTableSearch"
      @change="handleTableChange"
    )

// Second row: Filters
a-form.second-row-form(
  layout="inline"
  label-align="right"
  size="small"
  :model="form"
)
  a-form-item(style="margin-right: 12px" :label="t('sqlBuilder.filters')")
    .condition-wrapper
      a-space(v-for="(condition, index) in form.conditions" :key="index")
        .gpt-input-group-row
          a-input-group
            a-select(
              v-if="index > 0"
              v-model="condition.relation"
              style="width: auto"
              :options="relationOptions"
            )
            a-select.field(
              v-model="condition.field"
              allow-search
              style="width: 140px"
              :placeholder="t('sqlBuilder.field')"
              :trigger-props="{ autoFitPopupMinWidth: true }"
              :loading="attributesLoading"
              :options="fieldsOptions"
              @popup-visible-change="onFieldPopupVisibleChange"
              @change="() => handleFieldChange(condition)"
            )
            a-select.operator(
              v-model="condition.operator"
              style="width: auto"
              :placeholder="t('sqlBuilder.operator')"
              :trigger-props="{ autoFitPopupMinWidth: true }"
              :options="getOperators(condition.field)"
            )
            template(v-if="condition.operator !== 'Not Exist' && condition.operator !== 'Exist'")
              a-select.value(
                v-if="getFieldType(condition.field) === 'Boolean'"
                v-model.boolean="condition.value"
                style="width: 60px"
                :placeholder="t('sqlBuilder.value')"
                :options="['true', 'false']"
              )
              a-auto-complete.value.filter-value-input(
                v-else
                v-model="condition.value"
                style="width: 100%"
                :data="valueSuggestions(condition)"
                :loading="Boolean(valueLoading[condition.field])"
                :placeholder="condition.operator === 'IN' || condition.operator === 'NOT IN' ? t('sqlBuilder.commaValuesHint') : t('sqlBuilder.value')"
                @focus="loadValueSuggestions(condition)"
                @search="onValueSearch(condition, $event)"
              )
          a-button.gpt-btn-outline-control(type="outline" size="small" @click="() => removeCondition(index)")
            template(#icon)
              icon-minus

      a-button.gpt-btn-outline-control(type="outline" size="small" @click="addCondition")
        template(#icon)
          icon-plus

// Third row: Order By, Limit, and Quick Filters
a-form.third-row-form(
  layout="inline"
  label-align="right"
  size="small"
  :auto-label-width="true"
  :model="form"
)
  // Order By
  a-form-item(:label="t('sqlBuilder.orderBy')")
    a-space(size="small")
      a-select(
        v-model="form.orderByField"
        style="width: auto"
        allow-search
        :placeholder="t('sqlBuilder.selectField')"
        :trigger-props="{ autoFitPopupMinWidth: true }"
        :options="columnOptions"
      )
      a-select(
        v-model="form.orderBy"
        style="width: 80px"
        :placeholder="t('sqlBuilder.order')"
        :options="orderOptions"
      )
  // Limit
  a-form-item(:label="t('sqlBuilder.limit')")
    a-input-number(
      v-model="form.limit"
      style="width: 80px"
      :placeholder="t('sqlBuilder.limit')"
      :step="100"
      :min="1"
      :max="1000"
    )

  // Quick Filters
  a-form-item(:label="t('quickFilters.title')")
    .quick-filters-content
      div(style="display: flex; flex-wrap: wrap; gap: 8px; align-items: center")
        a-tag(
          v-for="quickFilter in savedQuickFilters"
          :key="quickFilter.name"
          style="cursor: pointer"
          :closable="true"
          @click="onApplyQuickFilter(quickFilter)"
          @close="removeQuickFilter(quickFilter.name)"
        )
          span(:title="t('quickFilters.clickToApplyTitle')") {{ quickFilter.name }}
        a-button.quick-fields-save(size="small" type="outline" @click="showSaveQuickFilter = true")
          template(#icon)
            icon-plus
          | {{ t('quickFilters.saveCurrentSearch') }}

// Save Quick Filter Modal
a-modal(
  v-model:visible="showSaveQuickFilter"
  modal-class="gpt-form-modal"
  :title="t('quickFilters.saveModalTitle')"
  :width="500"
  :on-before-ok="saveCurrentAsQuickFilter"
  @cancel="showSaveQuickFilter = false"
)
  a-form(
    ref="saveQuickFilterFormRef"
    layout="vertical"
    :model="saveQuickFilterForm"
    :rules="saveQuickFilterRules"
  )
    a-form-item(field="name" :label="t('quickFilters.name')")
      a-input(v-model="saveQuickFilterForm.name" maxlength="50" :placeholder="t('quickFilters.namePlaceholder')")
    a-form-item(field="description" :label="t('quickFilters.description')")
      a-descriptions(
        size="small"
        bordered
        layout="vertical"
        style="width: 100%"
        :column="1"
      )
        a-descriptions-item(:label="t('quickFilters.table')")
          a-tag(color="blue") {{ form.table }}
        a-descriptions-item(v-if="form.conditions.length > 0" :label="t('quickFilters.conditions')")
          .conditions-list
            a-tag(
              v-for="(condition, index) in form.conditions"
              :key="index"
              color="green"
              style="margin-bottom: 4px; margin-right: 4px"
            )
              | {{ condition.field }} {{ condition.operator }} {{ condition.value }}
        a-descriptions-item(v-else :label="t('quickFilters.conditions')")
          a-tag(color="gray") {{ t('quickFilters.noConditions') }}
</template>

<script setup name="SQLBuilder" lang="ts">
  import { ref, watch, onMounted, computed, reactive, nextTick } from 'vue'
  import { useI18n } from 'vue-i18n'
  import { useDebounceFn } from '@vueuse/core'
  import { Message } from '@arco-design/web-vue'
  import { storeToRefs } from 'pinia'
  import editorAPI from '@/api/editor'
  import { useAppStore } from '@/store'
  import { listBySignal } from '@/observability/semantics'
  import { getSignalDatabase, setSignalDatabase } from '@/observability/signal-database'
  import { readQueryTable, writeQueryTable } from '@/observability/query-table-pref'
  import type { Condition, BuilderFormState as Form } from '@/types/query'
  import { TsTypeMapping } from '@/utils/date-time'
  import { hostMatches, readRaw, writeJSON } from '@/utils/storage'
  import { isJsonDataType } from '@/utils/json-display'
  import { splitAttributeChip } from '@/observability/traces/attribute-keys'
  import { fetchSampledAttributes } from '@/observability/traces/attribute-sampling'
  import { hasRootSpanCondition } from '@/observability/traces/root-span-condition'
  import { canSuggestValues as canSuggestFieldValues, fetchDistinctValues } from '@/observability/value-suggestions'
  import type { TraceBreakdownAttribute } from '@/observability/traces/field-map'

  const { t } = useI18n()

  interface TableField {
    name: string
    data_type: string
    semantic_type: string
  }

  interface QuickFilter {
    name: string
    table: string
    database?: string // Optional database field for quick filters
    conditions: Condition[]
    orderByField: string
    orderBy: string
    limit: number
    createdAt: number
  }

  /** Single storage slot per builder page; the stamp decides whether it belongs here. */
  interface QuickFilterStore {
    v: 1
    host: string
    database: string
    filters: QuickFilter[]
  }

  const emit = defineEmits(['update:sql', 'update:formState'])

  // Props for form state and configuration
  const props = defineProps<{
    formState: Form | null
    tableFilter?: string | string[] // Optional column(s) tables must have (e.g. 'trace_id' or ['trace_id', 'parent_span_id'])
    /** Optional async table list; when set, overrides signalDatabaseKind / tableFilter discovery. */
    tablesProvider?: () => Promise<string[]>
    storageKey?: string // Optional storage key for localStorage (e.g., 'logs-query-table', 'traces-query-table')
    /**
     * When set, form.database reads/writes the shared signal-db preference, and the table
     * dropdown uses Drilldown `listSignalTables` (unless `tablesProvider` is provided).
     */
    signalDatabaseKind?: 'logs' | 'traces'
    /**
     * Remember the chosen table per database under `storageKey`, and restore it when the
     * table is not already set (reload, database switch). Every write also records the
     * (database, table) as the page's latest query, which the Logs ⇄ Trace links read back
     * with `readLastQueryTable`.
     */
    rememberTable?: boolean
    defaultFormState?: Form
  }>()

  const TABLE_WINDOW = 500
  const tables = ref<string[]>([])
  const tableMap = ref<{ [key: string]: TableField[] }>({})
  /** Bounded initial options; remote search replaces `tables` while typing. */
  const initialTables = ref<string[]>([])
  const tableSearching = ref(false)
  let tableSearchSeq = 0
  /** Logs/Traces builders search table names on the server instead of loading all. */
  const remoteTableSearch = computed(() => !!props.signalDatabaseKind && !props.tablesProvider)

  // Get current database from app store
  const { database, tableCatalog, tableSchema, databaseList } = storeToRefs(useAppStore())
  const appStore = useAppStore()

  // Filter out system databases (greptime_private, information_schema)
  const filteredDatabaseList = computed(() => {
    return databaseList.value.filter((db) => db !== 'greptime_private' && db !== 'information_schema')
  })

  // Stable key for per-builder preferences (quick filters, remembered table). The table is
  // only remembered when `rememberTable` is set, and per database, so a database switch
  // never leaves the picker pointing at a name from the previous database.
  const storageKey = props.storageKey || 'sql-builder'

  // Initialize form state as reactive object
  const form = reactive<Form>(props.formState)

  /** Persist the table currently shown, once it is known to exist in this database. */
  function rememberSelectedTable() {
    if (!props.rememberTable || !form.database || !form.table) return
    if (!tables.value.includes(form.table)) return
    writeQueryTable(storageKey, form.database, form.table)
  }

  // Computed tableCatalog and tableSchema based on form.database
  const currentTableCatalog = computed(() => {
    if (!form.database) return 'greptime'
    return form.database.split('-').slice(0, -1).join('-') || 'greptime'
  })
  const currentTableSchema = computed(() => {
    if (!form.database) return ''
    return form.database.split('-').slice(-1).join('-')
  })
  // Watch form changes and emit updates for v-model
  // just to declare support for model, indeed this watch is not needed
  // watch(
  //   form,
  //   (newForm) => {
  //     emit('update:formState', newForm)
  //   },
  //   { deep: true }
  // )

  const fields = computed(() => {
    if (!form.table || !tableMap.value[form.table]) return []
    return tableMap.value[form.table].filter((field) => !isJsonDataType(field.data_type))
  })

  /**
   * JSON2 attribute dimensions, sampled on demand when the filter field picker opens.
   * v1 tables expose attributes as physical columns, so this stays empty there.
   */
  const sampledAttributes = ref<Record<string, TraceBreakdownAttribute>>({})
  const attributeValues = ref<Record<string, string[]>>({})
  const valueLoading = ref<Record<string, boolean>>({})
  /** `${database}\0${table}` last sampled (or in flight); empty means not loaded for current table. */
  const attributesSampleKey = ref('')
  const attributesLoading = ref(false)
  let attributesLoadPromise: Promise<void> | null = null

  /**
   * Traces: attribute suggestions follow the root-span condition. With it, sample root spans
   * (the rows the query can match); without it, sample every span so child-only keys show up.
   */
  function attributeScope(): 'root' | 'all' {
    return props.signalDatabaseKind === 'traces' && !hasRootSpanCondition(form.conditions) ? 'all' : 'root'
  }

  function currentAttributesKey() {
    return form.table ? `${form.database ?? ''}\0${form.table}\0${attributeScope()}` : ''
  }

  function clearSampledAttributes() {
    sampledAttributes.value = {}
    attributeValues.value = {}
    attributesSampleKey.value = ''
    attributesLoading.value = false
    attributesLoadPromise = null
  }

  async function loadSampledAttributes() {
    if (!form.table) {
      clearSampledAttributes()
      return
    }
    const tableFields = tableMap.value[form.table] || []
    const columns = tableFields.map((column) => column.name)
    if (!columns.length) {
      sampledAttributes.value = {}
      return
    }
    const loadKey = currentAttributesKey()
    const tsField =
      tableFields.find((column) => column.semantic_type === 'TIMESTAMP') ??
      tableFields.find((column) => column.data_type.toLowerCase().includes('timestamp'))
    const attributes = await fetchSampledAttributes({
      database: form.database,
      table: form.table,
      columns,
      // Logs have no parent span.
      parentColumn: props.signalDatabaseKind === 'traces' ? 'parent_span_id' : undefined,
      scope: attributeScope(),
      timeColumn: tsField?.name,
    })
    // Drop stale results if the user switched tables while the sample was in flight.
    if (currentAttributesKey() !== loadKey) return
    // Dotted attribute names share the field namespace with real columns; real columns win.
    const fieldsByName = new Set(columns)
    sampledAttributes.value = Object.fromEntries(
      attributes
        .filter((attribute) => !fieldsByName.has(attribute.column))
        .map((attribute) => [attribute.column, attribute])
    )
    attributesSampleKey.value = loadKey
  }

  /** JSON2 attribute metadata for a condition field, if the field is one. */
  function attributeOf(field: string): { column: string; path: string } | undefined {
    return sampledAttributes.value[field] ? splitAttributeChip(field) : undefined
  }

  const attributeOptions = computed(() =>
    Object.keys(sampledAttributes.value)
      .sort((left, right) => left.localeCompare(right))
      .map((key) => ({ label: key, value: key }))
  )

  /** Physical columns only: ORDER BY renders an identifier, so chips cannot be used. */
  const columnOptions = computed(() =>
    fields.value.map((column) => ({
      label: column.name,
      value: column.name,
    }))
  )

  const fieldsOptions = computed(() => [...columnOptions.value, ...attributeOptions.value])

  // Quick Filters logic (after form and fields are defined)
  //
  // One slot per builder page. The value carries the host + database it was saved on;
  // when the page is on another database the chips are hidden, and saving again replaces
  // the slot (last write wins) instead of leaking filters into an unrelated database.
  const quickFiltersStorageKey = `${storageKey}-quick-filters`
  const quickFilterStore = ref<QuickFilterStore | null>(null)

  const savedQuickFilters = computed<QuickFilter[]>(() => {
    const store = quickFilterStore.value
    if (!store) return []
    if (!hostMatches(store.host, appStore.host || '')) return []
    if (store.database !== form.database) return []
    return store.filters
  })

  const showSaveQuickFilter = ref(false)
  const saveQuickFilterFormRef = ref()
  const saveQuickFilterForm = reactive({ name: '' })

  const saveQuickFilterRules = {
    name: [
      { required: true, message: t('quickFilters.nameRequired') },
      { minLength: 2, message: t('quickFilters.nameMin') },
      { maxLength: 50, message: t('quickFilters.nameMax') },
      {
        validator: (value: string, cb: (msg?: string) => void) => {
          const trimmedName = value.trim().toLowerCase()
          const existingFilter = savedQuickFilters.value.find((filter) => filter.name.toLowerCase() === trimmedName)
          if (existingFilter) {
            cb(t('quickFilters.nameExists'))
          } else {
            cb()
          }
        },
      },
    ],
  }

  function asQuickFilters(value: unknown): QuickFilter[] {
    if (!Array.isArray(value)) return []
    return value.filter(
      (item): item is QuickFilter => !!item && typeof item === 'object' && typeof item.name === 'string'
    )
  }

  /** Load and upgrade the stored slot. The deep watcher persists the migrated shape. */
  function readQuickFilters() {
    if (!form.database) return
    const raw = readRaw(quickFiltersStorageKey)
    if (!raw) {
      quickFilterStore.value = null
      return
    }
    try {
      const parsed = JSON.parse(raw)
      // Legacy shape: a bare array shared by every database. Keep only entries that
      // explicitly belong to the current DB (or have no DB recorded).
      if (Array.isArray(parsed)) {
        const filters = asQuickFilters(parsed).filter((filter) => !filter.database || filter.database === form.database)
        quickFilterStore.value = {
          v: 1,
          host: appStore.host || '',
          database: form.database,
          filters,
        }
        return
      }
      if (parsed && typeof parsed === 'object' && Array.isArray(parsed.filters)) {
        quickFilterStore.value = {
          v: 1,
          host: typeof parsed.host === 'string' ? parsed.host : '',
          database: typeof parsed.database === 'string' ? parsed.database : '',
          filters: asQuickFilters(parsed.filters),
        }
        return
      }
    } catch {
      // Malformed value: start clean below.
    }
    quickFilterStore.value = null
  }

  /** The store must belong to the current host+DB before it can be mutated. */
  function ensureCurrentStore(): QuickFilterStore {
    const host = appStore.host || ''
    const current = quickFilterStore.value
    if (current && current.database === form.database && hostMatches(current.host, host)) {
      return current
    }
    const next: QuickFilterStore = { v: 1, host, database: form.database, filters: [] }
    quickFilterStore.value = next
    return next
  }

  watch(
    quickFilterStore,
    (store) => {
      if (store) {
        writeJSON(quickFiltersStorageKey, store)
      }
    },
    { deep: true }
  )

  const timeColumns = computed(() => {
    const tsColumns = fields.value.filter((column) => column.data_type.toLowerCase().indexOf('timestamp') > -1)
    const tsIndexColumns = tsColumns.filter((column) => column.semantic_type === 'TIMESTAMP')
    return tsIndexColumns.map((column) => ({
      label: column.name,
      value: column.name,
    }))
  })

  /** Computed timestamp column from available columns - included in form state */
  const tsColumn = computed(() => {
    if (!fields.value.length) return null

    // Find timestamp columns by data type
    const tsColumns = fields.value.filter((col) => col.data_type.toLowerCase().includes('timestamp'))

    // Prefer columns with TIMESTAMP semantic type
    const tsIndexColumns = tsColumns.filter((col) => col.semantic_type === 'TIMESTAMP')
    const selectedColumn = tsIndexColumns.length ? tsIndexColumns[0] : tsColumns[0]

    if (!selectedColumn) return null

    // Return the column with data_type - DataTable will calculate the multiple automatically
    return {
      name: selectedColumn.name,
      data_type: TsTypeMapping[selectedColumn.data_type] || selectedColumn.data_type,
    }
  })

  // Watch tsColumn changes and update form state. Before the table schema arrives `tsColumn` is
  // null; keep the URL-provided one (see `useQueryUrlSync`) so `generateSql` can still add the
  // time filter for a deep link / Guide Run that executes before the schema loads.
  watch(
    tsColumn,
    (newTsColumn) => {
      if (newTsColumn) {
        form.tsColumn = newTsColumn
      } else if (fields.value.length) {
        // Schema loaded and it has no timestamp column — clear a column carried in from a URL.
        form.tsColumn = null
      }
    },
    { immediate: true }
  )

  const orderOptions = [
    { label: 'ASC', value: 'ASC' },
    { label: 'DESC', value: 'DESC' },
  ]

  const relationOptions = [
    { label: 'AND', value: 'AND' },
    { label: 'OR', value: 'OR' },
  ]

  // Operator mapping based on field data type (similar to log query)
  const operatorMap = {
    String: ['=', '!=', 'MATCH', 'NOT MATCH', 'LIKE', 'NOT LIKE', 'Not Exist', 'Exist', 'IN', 'NOT IN'],
    Number: ['=', '!=', '>', '>=', '<', '<=', 'Not Exist', 'Exist', 'IN', 'NOT IN'],
    Time: ['>', '>=', '<', '<=', 'Not Exist', 'Exist', 'IN', 'NOT IN'],
    Boolean: ['=', '!=', 'Not Exist', 'Exist'],
    Default: [
      '=',
      '!=',
      '>',
      '<',
      '>=',
      '<=',
      'MATCH',
      'NOT MATCH',
      'LIKE',
      'NOT LIKE',
      'Not Exist',
      'Exist',
      'IN',
      'NOT IN',
    ],
  }

  function getFieldType(fieldName: string): string {
    const attribute = sampledAttributes.value[fieldName]
    if (attribute) {
      // Sampled JSON2 type: numbers offer comparison operators, booleans only equality.
      if (attribute.dataType === 'BIGINT' || attribute.dataType === 'DOUBLE') return 'Number'
      if (attribute.dataType === 'BOOLEAN') return 'Boolean'
      return 'String'
    }
    const field = fields.value.find((f) => f.name === fieldName)
    if (!field) return 'String'

    const dataType = field.data_type.toLowerCase()

    if (dataType.includes('timestamp') || dataType.includes('date')) {
      return 'Time'
    }
    if (
      dataType.includes('int') ||
      dataType.includes('float') ||
      dataType.includes('double') ||
      dataType.includes('decimal')
    ) {
      return 'Number'
    }
    if (dataType.includes('bool')) {
      return 'Boolean'
    }

    return 'String'
  }

  function getOperators(field: string) {
    const fieldType = getFieldType(field)
    const isAttribute = Boolean(sampledAttributes.value[field])
    // MATCH needs a text column; a JSON path expression cannot back the fulltext index.
    const operators = (operatorMap[fieldType] || operatorMap.Default).filter(
      (op) => !isAttribute || (op !== 'MATCH' && op !== 'NOT MATCH')
    )

    return operators.map((op) => ({
      label: op,
      value: op,
    }))
  }

  /**
   * Value suggestions follow the same policy as the Explore top filter
   * (`observability/value-suggestions`): label-like strings only, IN/NOT IN excluded.
   */
  function canSuggestValues(condition: Condition): boolean {
    const attribute = sampledAttributes.value[condition.field]
    const column = attribute ? undefined : fields.value.find((item) => item.name === condition.field)
    if (!attribute && !column) {
      return false
    }
    return canSuggestFieldValues(
      { name: condition.field, dataType: attribute?.dataType ?? column?.data_type },
      condition.operator
    )
  }

  function valueSuggestions(condition: Condition): string[] {
    return canSuggestValues(condition) ? attributeValues.value[condition.field] || [] : []
  }

  async function loadValueSuggestions(condition: Condition) {
    const { field } = condition
    if (!canSuggestValues(condition) || attributeValues.value[field] || valueLoading.value[field]) {
      return
    }
    const chip = attributeOf(field)
    valueLoading.value = { ...valueLoading.value, [field]: true }
    try {
      const values = await fetchDistinctValues({
        database: form.database,
        table: form.table,
        source: chip ? { kind: 'attribute', column: chip.column, path: chip.path } : { kind: 'column', column: field },
      })
      attributeValues.value = { ...attributeValues.value, [field]: values }
    } finally {
      valueLoading.value = { ...valueLoading.value, [field]: false }
    }
  }

  /** Local filtering only — suggestions are fetched once per field. */
  function onValueSearch(condition: Condition, _search: string) {
    loadValueSuggestions(condition)
  }

  async function fetchTableNames(limit: number, filter = '', db = form.database): Promise<string[]> {
    const res: any = await editorAPI.getTables(limit, 0, db, filter)
    return ((res?.output?.[0]?.records?.rows || []) as string[][]).map((row) => row[0]).filter(Boolean)
  }

  async function fetchTables() {
    try {
      if (props.tablesProvider) {
        tables.value = await props.tablesProvider()
      } else if (props.signalDatabaseKind) {
        // Bounded initial list: declared signal tables first, then the first page of
        // all tables. Typing searches the rest on the server, so a 1M-table database
        // never materialises its full name list in the browser.
        const targetDb = form.database || getSignalDatabase(props.signalDatabaseKind)
        const signal = props.signalDatabaseKind === 'logs' ? 'log' : 'trace'
        tableSearchSeq += 1
        tableSearching.value = false
        const [semanticRows, pageNames] = await Promise.all([
          listBySignal(signal, targetDb),
          fetchTableNames(TABLE_WINDOW, '', targetDb),
        ])
        const semanticNames = semanticRows.map((row) => row.tableName).filter(Boolean)
        initialTables.value = Array.from(new Set([...semanticNames, ...pageNames]))
        tables.value = initialTables.value
      } else {
        const columns = [props.tableFilter ?? []].flat().filter(Boolean)
        let sql = `SELECT DISTINCT table_name FROM information_schema.columns WHERE table_catalog = '${currentTableCatalog.value}' AND table_schema = '${currentTableSchema.value}'`
        if (columns.length) {
          sql += ` AND column_name IN (${columns
            .map((c) => `'${c}'`)
            .join(', ')}) GROUP BY table_name HAVING COUNT(DISTINCT column_name) = ${columns.length}`
        }
        sql += ` ORDER BY table_name`

        const result = await editorAPI.runSQL(sql, form.database)
        tables.value = result.output[0].records.rows.map((row) => String(row[0]))
      }

      // Keep a table already chosen for this database (e.g. restored from the URL);
      // otherwise the one remembered for this database, else the first in the list.
      if (!form.table || !tables.value.includes(form.table)) {
        const remembered = props.rememberTable ? readQueryTable(storageKey, form.database) : undefined
        form.table = remembered && tables.value.includes(remembered) ? remembered : tables.value[0] ?? ''
      }
      rememberSelectedTable()
    } catch (error) {
      console.error('Failed to fetch tables:', error)
    }
  }

  /** Names already loaded for this builder page, matched with substring semantics. */
  const localTableMatches = (keyword: string) => {
    const needle = keyword.toLowerCase()
    return initialTables.value.filter((name) => name.toLowerCase().includes(needle))
  }

  const handleTableSearch = useDebounceFn(async (keyword: string) => {
    if (!remoteTableSearch.value) return
    const trimmed = (keyword || '').trim()
    tableSearchSeq += 1
    const seq = tableSearchSeq
    if (!trimmed) {
      tableSearching.value = false
      tables.value = initialTables.value
      return
    }
    tableSearching.value = true
    // Server-side contains search (`LIKE '%kw%'`) plus the names already loaded for
    // this page, so a substring like "lo" still surfaces `_gt_logs` immediately.
    const localMatches = localTableMatches(trimmed)
    try {
      const names = await fetchTableNames(TABLE_WINDOW, trimmed, form.database)
      if (seq !== tableSearchSeq) return
      tables.value = [...new Set([...localMatches, ...names])]
    } catch (error) {
      console.error('Failed to search tables:', error)
    } finally {
      if (seq === tableSearchSeq) tableSearching.value = false
    }
  }, 300)

  async function fetchTableFields(tableName: string) {
    if (!tableName) return
    try {
      const result = await editorAPI.getTableSchema(tableName, form.database)
      tableMap.value[tableName] = result
    } catch (error) {
      console.error('Failed to fetch table fields:', error)
    }
  }

  /** Lazy sample: only when the filter field dropdown opens (not on table select / page load). */
  function ensureSampledAttributes() {
    const key = currentAttributesKey()
    if (!key || attributesSampleKey.value === key) return attributesLoadPromise ?? Promise.resolve()
    if (attributesLoadPromise) return attributesLoadPromise

    attributesLoading.value = true
    attributesLoadPromise = (async () => {
      try {
        // Schema must be present so we know which JSON containers to SELECT.
        if (form.table && !(tableMap.value[form.table] || []).length) {
          await fetchTableFields(form.table)
        }
        await loadSampledAttributes()
      } finally {
        if (currentAttributesKey() === key) {
          attributesLoading.value = false
          attributesLoadPromise = null
        }
      }
    })()
    return attributesLoadPromise
  }

  function onFieldPopupVisibleChange(visible: boolean) {
    if (visible) {
      ensureSampledAttributes()
    }
  }

  // Unified form reset function: default values + provided values
  function resetForm(valuesToSet: Partial<Form> = {}) {
    const defaultState = JSON.parse(JSON.stringify(props.defaultFormState || {}))
    // Keep the current DB unless the caller explicitly switches it (database change
    // or quick filter). Otherwise selecting a table would restore the page's default
    // DB and silently undo the user's database switch.
    Object.assign(form, defaultState, { database: form.database }, valuesToSet)
  }

  function handleDatabaseChange() {
    if (props.signalDatabaseKind && form.database) {
      setSignalDatabase(props.signalDatabaseKind, form.database)
    }
    // Reset form state when database changes, preserve current database
    resetForm({ database: form.database })
    tables.value = []
    tableMap.value = {}
    // Fetch tables for the new database (will be triggered by watch)
  }

  function handleTableChange() {
    // Reset form state for new table, preserve current table
    resetForm({ table: form.table })
  }

  // Watch for timeColumns changes - no longer add default time range condition
  watch(timeColumns, (newTimeColumns) => {
    if (form.table && newTimeColumns.length > 0) {
      const firstTimeColumn = newTimeColumns[0]
      if (!form.orderByField) {
        form.orderByField = firstTimeColumn.value
      }
    }
  })

  function addCondition() {
    form.conditions.push({
      field: '',
      operator: '=',
      value: '',
      relation: 'AND',
      isTimeColumn: false,
      fieldType: 'String',
    })
  }

  function handleFieldChange(condition: Condition) {
    condition.fieldType = getFieldType(condition.field)
    // Chip keys have no column: the hook renders them as JSON path expressions.
    condition.jsonAttribute = attributeOf(condition.field)
    loadValueSuggestions(condition)
  }

  function removeCondition(index: number) {
    form.conditions.splice(index, 1)
  }

  // Initialize database list and form.database on mount
  onMounted(async () => {
    // Fetch databases if not already loaded
    if (databaseList.value.length === 0) {
      await appStore.refreshDatabaseList()
    }
    // Keep a valid DB already carried by the form (URL deep link, tour step, restored
    // page state). The shared signal preference is a fallback, not an override: blindly
    // applying it here would replace the DB the parent just restored from the URL.
    if (props.signalDatabaseKind && (!form.database || !filteredDatabaseList.value.includes(form.database))) {
      form.database = getSignalDatabase(props.signalDatabaseKind)
    }
    // Initialize form.database if not set or not in filtered list
    if (!form.database || !filteredDatabaseList.value.includes(form.database)) {
      form.database = filteredDatabaseList.value[0] || database.value
    }
    if (props.signalDatabaseKind && form.database) {
      setSignalDatabase(props.signalDatabaseKind, form.database)
    }
    readQuickFilters()
  })

  // Watch form.database changes to fetch tables
  watch(
    () => form.database,
    (newDatabase, oldDatabase) => {
      if (newDatabase) {
        if (props.signalDatabaseKind) {
          setSignalDatabase(props.signalDatabaseKind, newDatabase)
        }
        // Only fetch tables if database actually changed (not during initial setup)
        if (oldDatabase && oldDatabase !== newDatabase) {
          // Reset form when database changes, preserve current database
          resetForm({ database: form.database })
          tables.value = []
          tableMap.value = {}
        }
        fetchTables()
      }
    },
    { immediate: true }
  )

  watch(
    () => form.table,
    () => {
      rememberSelectedTable()
      clearSampledAttributes()
      fetchTableFields(form.table)
      // Attribute keys are sampled later, when the filter field picker opens.
    },
    { immediate: true }
  )

  // Function to add a filter condition from external components
  function addFilterCondition(columnName: string, operator: string, value: string) {
    const column = fields.value.find((col) => col.name === columnName)
    if (!column && !sampledAttributes.value[columnName]) return

    const isTimeCol = Boolean(column?.data_type.toLowerCase().includes('timestamp'))

    const newCondition: Condition = {
      field: columnName,
      operator,
      value: String(value),
      isTimeColumn: isTimeCol,
      relation: 'AND',
      fieldType: getFieldType(columnName),
      jsonAttribute: attributeOf(columnName),
    }

    form.conditions.push(newCondition)
    // SQL will automatically regenerate due to computed property
  }

  async function saveCurrentAsQuickFilter() {
    await nextTick()
    return (saveQuickFilterFormRef.value as any).validate().then((errors: any) => {
      if (errors) return false
      const newQuickFilter: QuickFilter = {
        name: saveQuickFilterForm.name.trim(),
        table: form.table,
        database: form.database,
        conditions: [...form.conditions],
        orderByField: form.orderByField,
        orderBy: form.orderBy,
        limit: form.limit,
        createdAt: Date.now(),
      }
      const store = ensureCurrentStore()
      quickFilterStore.value = {
        ...store,
        filters: [...store.filters, newQuickFilter],
      }

      saveQuickFilterForm.name = ''
      showSaveQuickFilter.value = false
      return true
    })
  }

  // Function to apply a saved quick filter
  async function applyQuickFilter(quickFilter: QuickFilter) {
    // Determine values to set based on quick filter
    const valuesToSet: Partial<Form> = {}

    // Switch to the saved database if different and valid. If it disappeared (host
    // switch / dropped DB), refuse instead of applying its table to the current DB.
    if (quickFilter.database && quickFilter.database !== form.database) {
      if (!filteredDatabaseList.value.includes(quickFilter.database)) {
        Message.warning(t('quickFilters.databaseUnavailable', { database: quickFilter.database }))
        return
      }
      valuesToSet.database = quickFilter.database
    } else if (form.database) {
      valuesToSet.database = form.database
    }

    // Switch to the saved table if different
    if (quickFilter.table !== form.table) {
      valuesToSet.table = quickFilter.table
    } else if (form.table) {
      valuesToSet.table = form.table
    }

    // Reset form with database and table values
    resetForm(valuesToSet)

    // Apply the saved conditions and settings
    form.conditions = [...quickFilter.conditions]
    form.orderByField = quickFilter.orderByField
    form.orderBy = quickFilter.orderBy as 'DESC' | 'ASC'
    form.limit = quickFilter.limit
  }

  function onApplyQuickFilter(quickFilter: QuickFilter) {
    applyQuickFilter(quickFilter)
  }

  function removeQuickFilter(filterId: string) {
    const store = quickFilterStore.value
    if (!store) return
    const filters = store.filters.filter((filter) => filter.name !== filterId)
    if (filters.length === store.filters.length) return
    quickFilterStore.value = { ...store, filters }
  }

  // Expose methods for external use
  defineExpose({
    addFilterCondition,
  })
</script>

<style lang="less" scoped>
  :deep(.operator .arco-select-view-value) {
    justify-content: center !important;
  }
  :deep(.arco-form-item-label-col) {
    padding-right: 8px;
  }

  .sql-builder-form,
  .second-row-form,
  .third-row-form {
    :deep(.arco-form-item-label) {
      text-transform: uppercase;
    }
  }
  // First form-item in each row: fixed width 90px
  .sql-builder-form :deep(.arco-form-item:first-child .arco-form-item-label-col),
  .second-row-form :deep(.arco-form-item:first-child .arco-form-item-label-col),
  .third-row-form :deep(.arco-form-item:first-child .arco-form-item-label-col) {
    width: 90px;
    min-width: 90px;
  }

  :deep(.arco-form-layout-inline .arco-form-item) {
    margin-bottom: 0;
  }
  .condition-wrapper {
    display: flex;
    gap: 12px;
    align-items: center;
    flex-wrap: wrap;
  }

  .field {
    width: 150px;
  }

  .arco-select.operator {
    width: auto;
  }

  .value {
    width: 100px;
  }

  :deep(.arco-input-append) {
    padding: 0 4px;
  }

  :deep(.arco-select-view-input) {
    width: 100px;
  }

  :deep(.arco-btn-text[type='button']) {
    color: var(--gpt-text-secondary);
  }

  .more-toggle {
    color: var(--gpt-text-secondary);
    font-size: var(--gpt-font-lg);
    line-height: 2;
  }

  .more-count {
    color: var(--gpt-text-muted);
  }

  .more-popup {
    background: var(--gpt-bg-panel);
    border: 1px solid var(--gpt-border-default);
    border-radius: var(--gpt-radius-md);
    box-shadow: 0 4px 12px rgba(0, 0, 0, 0.15);
    min-width: 280px;
  }

  .more-popup-header {
    padding: 12px 16px;
    border-bottom: 1px solid var(--gpt-border-default);
  }

  .more-popup-header h4 {
    margin: 0;
    font-size: var(--gpt-font-lg);
    font-weight: 500;
    color: var(--gpt-text-primary);
  }

  .more-popup-content {
    padding: 16px;
  }

  .more-popup-content :deep(.arco-form-item-label) {
    min-width: 70px; // or whatever width fits your longest label
    width: 70px;
    display: inline-block;
    text-align: right;
  }
  .quick-filters-content {
    width: 100%;
  }

  .quick-fields-save {
    border-style: dashed;
    border-color: var(--gpt-border-strong);
  }

  /* value input 作为 group 末项：Arco 管圆角，此处仅宽度可拖 */
  .arco-input-group :deep(> .arco-input-outer.filter-value-input),
  .arco-input-group :deep(> .filter-value-input.arco-input-wrapper) {
    width: 140px;
    min-width: 60px;
    max-width: 600px;
    resize: horizontal;
    overflow: hidden;
  }
</style>
