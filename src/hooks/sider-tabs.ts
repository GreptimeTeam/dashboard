import { useAppStore, useDataBaseStore } from '@/store'
import { ScriptTreeData, TableTreeChild, TableTreeParent } from '@/store/modules/database/types'
import buildColumnNodes from '@/store/modules/database/column-nodes'
import { loadTableSchema } from '@/services/table-schema'

const tablesSearchKey = ref('')
const scriptsSearchKey = ref('')
const tablesTreeRef = ref<{ [key: string]: any }>({})

export default function useSiderTabs() {
  const { originScriptsList, databaseActiveKeys } = storeToRefs(useDataBaseStore())
  const { addChildren, getTables } = useDataBaseStore()

  const searchList = (keyword: string) => {
    const loop = (data: ScriptTreeData[]) => {
      const result: ScriptTreeData[] = []
      data.forEach((item: ScriptTreeData) => {
        if (item.title.toLowerCase().indexOf(keyword.toLowerCase()) > -1) {
          result.push({ ...item })
        }
      })
      return result
    }
    return loop(originScriptsList.value)
  }

  const scriptsListData = computed(() => {
    if (!scriptsSearchKey.value) return originScriptsList.value
    return searchList(scriptsSearchKey.value)
  })

  /** Load one page (up to 100k tables) of the sidebar list. */
  const refreshTables = async (db?: string, offset = 0) => {
    const { database: currentDB } = storeToRefs(useAppStore())
    const database = db || currentDB.value
    await getTables(database, offset)
    if (tablesTreeRef.value && tablesTreeRef.value[database]) {
      tablesTreeRef.value[database].expandAll(false)
    }
  }

  /**
   * `DESC` is resolved by the catalog (measured ~3ms) while
   * `information_schema.columns` scans the schema (~0.7s at 100k tables).
   */
  const loadMoreColumns = (nodeData: TableTreeParent, database?: string) =>
    new Promise<TableTreeChild[]>((resolve, reject) => {
      const db = database || useAppStore().database
      loadTableSchema({ database: db, table: nodeData.title })
        .then((schema) => {
          const { nodes, timeIndexName } = buildColumnNodes(schema, nodeData.title, nodeData.key)
          addChildren(nodeData.key, nodes, timeIndexName, db, nodeData.title)
          resolve(nodes)
        })
        .catch(() => {
          reject()
        })
    })

  const loadMore = (nodeData: TableTreeParent) => loadMoreColumns(nodeData, databaseActiveKeys.value[0])

  return {
    tablesSearchKey,
    scriptsSearchKey,
    scriptsListData,
    tablesTreeRef,
    refreshTables,
    loadMore,
    loadMoreColumns,
  }
}
