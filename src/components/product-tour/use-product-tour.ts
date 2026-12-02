import { computed, nextTick, ref, watch, watchEffect } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { useStorage, useWindowSize } from '@vueuse/core'
import { useAppStore } from '@/store'
import { removeKey } from '@/utils/storage'
import { useQueryFocusMode } from '@/composables/use-query-focus-mode'
import { isQueryGuideEnabled } from '@/utils/query-guide-enabled'
import useQueryCode from '@/hooks/query-code'
import useMcpConfig from '@/components/mcp-config/use-mcp-config'
import { getActiveQuerySession } from '@/views/dashboard/query/use-query-session'
import { buildSqlExplainCommand, runLiveExplain } from '@/views/dashboard/query/run-live-explain'
import {
  getTourBrowseQuery,
  getTourExploreCaseQuery,
  getTourStep,
  isTourStepId,
  matchTourStepFromRoute,
  TOUR_SQL_QUERY,
  TOUR_STEPS,
  type TourExploreCaseId,
  type TourStepId,
} from './tour-steps'
import { runTourBuilderExample, runTourPromqlExample, runTourSqlExample } from './run-tour-example'

export type TourState = 'not_started' | 'active' | 'dismissed'
export type TourPanelLayout = 'docked' | 'drawer' | 'sheet'
export type TourPanelState = 'expanded' | 'collapsed'
/** Tutorial panel visibility — null means closed (pill / navbar can reopen). */
export type TourView = 'guide' | null

interface TourPersistedState {
  /** Welcome modal has been shown (or user started / dismissed it). */
  welcomeSeen: boolean
  tourState: TourState
  activeStepId: TourStepId | null
  panelState: TourPanelState
  panelWidth: number
}

const STORAGE_KEY = 'greptime-dashboard.tour.v1'
const DOCK_MIN_WIDTH = 400
const DOCK_MAX_WIDTH = 640
const DOCK_DEFAULT_WIDTH = 520
const DOCK_MODE_MIN_VIEWPORT = 1440
const DRAWER_MODE_MIN_VIEWPORT = 720

function defaultPersistedState(): TourPersistedState {
  return {
    welcomeSeen: false,
    tourState: 'not_started',
    activeStepId: null,
    panelState: 'collapsed',
    panelWidth: DOCK_DEFAULT_WIDTH,
  }
}

// Self-hosted users never enable the guide. Drop a key left behind by an older build
// *before* useStorage reads it; writeDefaults:false then stops it being recreated.
if (!isQueryGuideEnabled()) {
  removeKey(STORAGE_KEY)
}

const state = useStorage<TourPersistedState>(STORAGE_KEY, defaultPersistedState(), undefined, {
  // The tour is off for self-hosted users (query_guide opt-in). Do not create the
  // key just because this module was imported; write it only when the tour runs.
  writeDefaults: false,
  serializer: {
    read: (raw: string) => {
      try {
        return { ...defaultPersistedState(), ...JSON.parse(raw) }
      } catch {
        return defaultPersistedState()
      }
    },
    write: (value: TourPersistedState) => JSON.stringify(value),
  },
})

// Normalize legacy/partial values once.
if (!isTourStepId(state.value.activeStepId)) state.value.activeStepId = null
// Action steps (MCP) are one-shot modals — never persist as the current guide step.
if (state.value.activeStepId === 'mcp') state.value.activeStepId = null
if (!['not_started', 'active', 'dismissed'].includes(state.value.tourState)) {
  state.value.tourState = 'dismissed' // legacy `completed` has no completion semantics anymore
}

const welcomeOpen = ref(false)
const view = ref<TourView>(null)

let initialized = false

export function useProductTour() {
  const route = useRoute()
  const router = useRouter()
  const appStore = useAppStore()
  const mcpConfig = useMcpConfig()
  const queryFocusMode = useQueryFocusMode()
  const { width: viewportWidth } = useWindowSize()

  const layoutMode = computed<TourPanelLayout>(() => {
    if (viewportWidth.value >= DOCK_MODE_MIN_VIEWPORT) return 'docked'
    if (viewportWidth.value >= DRAWER_MODE_MIN_VIEWPORT) return 'drawer'
    return 'sheet'
  })

  const tourActive = computed(() => state.value.tourState === 'active')
  const panelOpen = computed(() => view.value === 'guide' && !queryFocusMode.value)
  const dockVisible = computed(() => layoutMode.value === 'docked' && panelOpen.value)
  /** Always-on reopen entry when the guide panel (and welcome) are closed. */
  const pillVisible = computed(() => !panelOpen.value && !welcomeOpen.value && !queryFocusMode.value)

  const activeStep = computed(() => (state.value.activeStepId ? getTourStep(state.value.activeStepId) : null))
  function setActiveStep(stepId: TourStepId) {
    state.value.activeStepId = stepId
  }

  /** Keep the guide open after route changes — only collapsePanel / endTour hide it. */
  function syncPanelAfterNavigation() {
    view.value = 'guide'
    state.value.panelState = 'expanded'
  }

  /** Select a step and navigate to its page without filling or running the example. */
  async function selectStep(stepId: TourStepId) {
    const step = getTourStep(stepId)
    // Action chips open a modal only — no route change, no current-step highlight.
    if (step.action === 'open-mcp-config') {
      mcpConfig.show()
      return
    }
    setActiveStep(stepId)
    if (!step.location) return
    await router.replace({
      path: step.location.path,
      query: getTourBrowseQuery(step),
    })
    syncPanelAfterNavigation()
  }

  /**
   * Two-step Run: navigate to the step page, then call the shared query APIs
   * from the guide (SQL/PromQL) or apply the builder URL (logs/traces).
   * Pages do not register tour runners.
   */
  async function runExample() {
    const stepId = state.value.activeStepId
    if (!stepId) return
    const step = getTourStep(stepId)
    if (step.action || step.display === 'where' || !step.location) return

    setActiveStep(stepId)

    if (stepId === 'logs' || stepId === 'traces') {
      await runTourBuilderExample(step, route, router)
      syncPanelAfterNavigation()
      return
    }

    await router.replace({
      path: step.location.path,
      query: getTourBrowseQuery(step),
    })
    syncPanelAfterNavigation()
    await nextTick()
    await nextTick()

    if ((stepId === 'sql' || stepId === 'tql') && step.code) {
      await runTourSqlExample(step.code)
      return
    }

    if (stepId === 'promql' && step.code) {
      await runTourPromqlExample(step.code, {
        timeLength: step.location.query.timeLength,
        tab: step.location.query.tab,
      })
    }
  }

  function appendTourSqlToEditor(sql: string) {
    const { queryType, codes, inputFromNewLineToQueryCode, sqlView } = useQueryCode()
    const trimmed = sql.trim()
    if (!trimmed) return

    queryType.value = 'sql'
    try {
      if (sqlView.value) {
        inputFromNewLineToQueryCode(trimmed, 0)
        return
      }
    } catch {
      // Fall through to codes seed.
    }
    const existing = (codes.value.sql || '').trimEnd()
    codes.value.sql = existing ? `${existing}\n${trimmed}` : trimmed
  }

  async function waitForQuerySession() {
    const existing = getActiveQuerySession()
    if (existing) return existing
    // Query page mounts after router.replace; give Vue two ticks to provide the session.
    await nextTick()
    await nextTick()
    return getActiveQuerySession()
  }

  /**
   * SQL-only: fill the tour SQL into Table Query and call live Explain directly.
   * Manual trigger only (same sync-then-call shape as `runExample`).
   */
  async function runExplainExample() {
    const stepId = state.value.activeStepId
    if (stepId !== 'sql') return
    const step = getTourStep(stepId)
    if (!step.location) return

    setActiveStep(stepId)
    if (route.path !== step.location.path) {
      await router.replace({
        path: step.location.path,
        query: getTourBrowseQuery(step),
      })
      syncPanelAfterNavigation()
    } else {
      syncPanelAfterNavigation()
    }

    appendTourSqlToEditor(TOUR_SQL_QUERY)
    await nextTick()

    const session = await waitForQuerySession()
    if (!session) return

    await runLiveExplain(buildSqlExplainCommand(TOUR_SQL_QUERY), session)
  }

  /** Navbar MCP entry — open modal only (does not become the active guide step). */
  function openMcpFromNav() {
    mcpConfig.show()
  }

  /** Focus a step without forcing navigation (deep links, restore). */
  function focusStep(stepId: TourStepId) {
    setActiveStep(stepId)
    view.value = 'guide'
    state.value.panelState = 'expanded'
  }

  function openWelcome() {
    if (view.value === 'guide') return
    state.value.welcomeSeen = true
    welcomeOpen.value = true
  }

  /** Close welcome without starting the guide — pill / navbar can reopen. */
  function dismissWelcome() {
    state.value.welcomeSeen = true
    welcomeOpen.value = false
  }

  function beginTour() {
    const firstStepId = TOUR_STEPS[0].id
    welcomeOpen.value = false
    state.value.welcomeSeen = true
    state.value.tourState = 'active'
    state.value.activeStepId = firstStepId
    view.value = 'guide'
    state.value.panelState = 'expanded'
    selectStep(firstStepId).catch(() => undefined)
  }

  /** Switch Signals Explore case while keeping shared topbar time/filters. */
  async function applyExploreCase(caseId: TourExploreCaseId) {
    const stepId = state.value.activeStepId
    if (!stepId) return
    const step = getTourStep(stepId)
    if (!step.location) return
    const query = getTourExploreCaseQuery(step, caseId, route.query)
    if (!query) return

    await router.replace({
      path: step.location.path,
      query,
    })
    syncPanelAfterNavigation()
  }

  function expandPanel() {
    if (!state.value.activeStepId) {
      beginTour()
      return
    }
    state.value.tourState = 'active'
    view.value = 'guide'
    state.value.panelState = 'expanded'
  }

  function collapsePanel() {
    view.value = null
    state.value.panelState = 'collapsed'
  }

  function endTour() {
    state.value.tourState = 'dismissed'
    view.value = null
    state.value.panelState = 'collapsed'
  }

  /** Navbar / command palette / pill — always reopens the guide. */
  function openFromEntry() {
    if (tourActive.value && state.value.activeStepId) {
      expandPanel()
      return
    }
    beginTour()
  }

  function setPanelWidth(width: number) {
    state.value.panelWidth = Math.min(DOCK_MAX_WIDTH, Math.max(DOCK_MIN_WIDTH, Math.round(width)))
  }

  function routeFollow() {
    if (!tourActive.value) return
    // MCP has no route — selectStep does not navigate, so this watch only runs when
    // the user leaves via the menu / another step. That correctly clears the mcp step.
    const matched = matchTourStepFromRoute(route, state.value.activeStepId)
    if (matched && matched !== state.value.activeStepId) {
      setActiveStep(matched)
    }
  }

  async function consumeTourQuery() {
    const raw = route.query.tour
    if (raw === undefined) return
    const value = Array.isArray(raw) ? raw[0] : raw
    await router.replace({ query: { ...route.query, tour: undefined } })
    if (value === 'welcome') {
      openWelcome()
      return
    }
    if (isTourStepId(value)) {
      if (state.value.tourState !== 'active') state.value.tourState = 'active'
      state.value.welcomeSeen = true
      if (getTourStep(value).action) {
        selectStep(value).catch(() => undefined)
        return
      }
      focusStep(value)
    }
  }

  /** Wire route/global listeners once from the default layout. */
  function setup() {
    if (initialized) return
    if (!isQueryGuideEnabled()) return
    initialized = true

    // Restore an in-flight tour after refresh.
    if (state.value.tourState === 'active' && state.value.panelState === 'expanded') {
      view.value = 'guide'
    }

    watch(() => route.fullPath, routeFollow)
    routeFollow()

    watch(
      () => route.query.tour,
      () => {
        consumeTourQuery().catch(() => undefined)
      }
    )
    consumeTourQuery().catch(() => undefined)

    // First visit: show welcome once (single CTA to begin the guide).
    watchEffect(() => {
      if (welcomeOpen.value || view.value === 'guide') return
      if (state.value.welcomeSeen) return
      if (appStore.guideModalVisible) return
      openWelcome()
    })

    // Docked panel participates in the main layout width via a CSS variable.
    watchEffect(() => {
      const width = dockVisible.value ? state.value.panelWidth : 0
      document.documentElement.style.setProperty('--tour-panel-current-width', `${width}px`)
    })
  }

  return {
    enabled: isQueryGuideEnabled(),
    // persisted state
    welcomeSeen: computed(() => state.value.welcomeSeen),
    tourState: computed(() => state.value.tourState),
    activeStepId: computed(() => state.value.activeStepId),
    panelState: computed(() => state.value.panelState),
    panelWidth: computed(() => state.value.panelWidth),
    // runtime state
    welcomeOpen,
    view,
    layoutMode,
    panelOpen,
    dockVisible,
    pillVisible,
    tourActive,
    activeStep,
    // actions
    setup,
    openWelcome,
    dismissWelcome,
    beginTour,
    expandPanel,
    collapsePanel,
    selectStep,
    applyExploreCase,
    runExample,
    runExplainExample,
    openMcpFromNav,
    endTour,
    openFromEntry,
    setPanelWidth,
    bounds: { min: DOCK_MIN_WIDTH, max: DOCK_MAX_WIDTH },
  }
}
