<template lang="pug">
a-layout.navbar(:class="{ 'navbar--collapsed': navbarCollapsed }")
  a-layout-header.logo-space
    .logo-main
      .logo-brand(v-if="!navbarCollapsed")
        svg.logo
          use(href="#logo")
        .logo-text
          span.logo-text-title GreptimeDB
          span.logo-text-suffix {{ editionLabel }}
      svg.logo(v-else)
        use(href="#logo")
    a-tooltip(position="right" :disabled="!greptimeCommit && !greptimeVersion")
      span.version-badge(v-if="!navbarCollapsed && greptimeVersion") {{ greptimeVersion }}
      template(#content)
        .version-tooltip
          div {{ $t('navbar.version') }}{{ greptimeVersion }}
          div {{ $t('navbar.commit') }}{{ greptimeCommit }}
  a-layout-content.menu-content
    a-menu.navbar-menu(
      mode="vertical"
      theme="light"
      :collapsed="navbarCollapsed"
      :selected-keys="[menuSelectedKey]"
      @collapse="onMenuCollapse"
    )
      a-menu-item(
        v-for="item in menu"
        :key="item.name"
        @click.meta="menuClickWithMeta(item.name)"
        @click.ctrl="menuClickWithMeta(item.name)"
        @click.exact="menuClick(item.name)"
      )
        span {{ $t(item.meta.locale) }}
        template(#icon)
          component.icon-18(v-if="isComponentIcon(item.meta.icon)" :is="item.meta.icon" :id="`menu-${item.name}`")
          svg.icon-18(v-else :id="`menu-${item.name}`")
            use(:href="`#${item.meta.icon}`")
    .support-divider(v-if="showSupportSection")
    .support-section(v-if="showSupportSection")
      a-dropdown.support-dropdown(trigger="hover" position="right" :popup-max-height="false")
        .support-trigger
          svg.icon-18
            use(href="#community")
          span.support-label {{ $t('menu.support') }}
        template(#content)
          a-doption(v-for="{ label, link } in supportLinks")
            a-link.navbar-dropdown-link(target="_blank" :href="link")
              | {{ label }}
          a-doption.news(@click="showNews")
            | {{ $t('menu.news') }}
      a-tooltip(
        v-if="queryGuideEnabled"
        position="right"
        :content="$t('menu.feedback')"
        :disabled="!navbarCollapsed"
      )
        button.support-trigger(type="button" @click.stop="showContact")
          svg.icon-18
            use(href="#icon-user")
          span.support-label {{ $t('menu.feedback') }}
      a-tooltip(
        v-if="queryGuideEnabled"
        position="right"
        :content="$t('menu.mcp')"
        :disabled="!navbarCollapsed"
      )
        button.support-trigger.support-trigger--featured(type="button" @click.stop="showMcpConfig")
          svg.icon-18
            use(href="#code")
          span.support-label {{ $t('menu.mcp') }}
      StarMarketingCard.star-marketing-card(v-if="!starCardClosed && !navbarCollapsed" @close="starCardClosed = true")
  a-layout-footer
    ul.footer(:class="{ 'footer--expanded': !navbarCollapsed }")
      li.footer-top-divider(v-if="navbarCollapsed" aria-hidden="true")
      .footer-row
        .footer-start
          a-tooltip(:content="$t('settings.title')")
            a-button(type="text" :class="{ hover: globalSettings }" @click="setVisible")
              template(#icon)
                svg.icon-16
                  use(href="#settings")
          a-dropdown.locale-dropdown(trigger="click" position="right" @select="onLocaleSelect")
            a-tooltip(:content="localeTooltip")
              a-button.locale-btn(type="text" :class="{ 'locale-btn--expanded': !navbarCollapsed }")
                template(#icon)
                  svg.icon-16
                    use(href="#Language")
            template(#content)
              a-doption(
                v-for="opt in LOCALE_OPTIONS"
                :key="opt.value"
                :value="opt.value"
                :class="{ selected: currentLocale === opt.value }"
              )
                span {{ opt.label }}
                span.locale-current(v-if="currentLocale === opt.value") ✓
        .footer-end
          a-tooltip(:content="navbarCollapsed ? $t('dashboard.showSidebar') : $t('dashboard.hideSidebar')")
            a-button.footer-collapse-btn(type="text" @click="toggleMenuCollapse")
              template(#icon)
                svg.icon-16(:class="{ 'rotate-180': navbarCollapsed }")
                  use(href="#shrink")
NewsModal(ref="newsModal" :news-list="newsListMutable" :loading="isLoadingNews")
ContactFormModal
McpConfigModal
CommandPalette(ref="commandPaletteRef")
</template>

<script lang="ts" setup name="NavBar">
  import { useEventListener, useStorage } from '@vueuse/core'
  import { useI18n } from 'vue-i18n'
  import { useNavbarLayoutCollapsed } from '@/composables/use-query-focus-mode'
  import { listenerRouteChange } from '@/utils/route-listener'
  import { useNews } from '@/hooks/news'
  import useLocale from '@/hooks/locale'
  import { LOCALE_OPTIONS } from '@/locale'
  import useGreptimeVersion from '@/composables/use-greptime-version'
  import type { Component } from 'vue'
  import { isQueryGuideEnabled } from '@/utils/query-guide-enabled'
  import useMenuTree from '../menu/use-menu-tree'
  import NewsModal from './news-modal.vue'
  import StarMarketingCard from './star-marketing-card.vue'
  import ContactFormModal from '../contact-form/ContactFormModal.vue'
  import useContactForm from '../contact-form/use-contact-form'
  import McpConfigModal from '../mcp-config/McpConfigModal.vue'
  import useMcpConfig from '../mcp-config/use-mcp-config'
  import { useProductTour } from '../product-tour/use-product-tour'
  import CommandPalette from '../command-palette/index.vue'

  const isComponentIcon = (icon: unknown): icon is Component => typeof icon !== 'string' && !!icon

  const { t } = useI18n()

  const router = useRouter()
  const appStore = useAppStore()
  const { menuSelectedKey, globalSettings, menuCollapse } = storeToRefs(appStore)
  const navbarCollapsed = useNavbarLayoutCollapsed()
  const { activeTab: ingestTab } = storeToRefs(useIngestStore())
  const { menuTree } = useMenuTree()
  const { newsList, isLoadingNews } = useNews()
  const { currentLocale, onChangeLocale } = useLocale()
  const { version: greptimeVersion, commit: greptimeCommit } = useGreptimeVersion()

  const localeTooltip = computed(() => {
    const label = LOCALE_OPTIONS.find((o) => o.value === currentLocale.value)?.label
    return label ? `${t('navbar.language')} / ${label}` : t('navbar.language')
  })

  const onLocaleSelect = (value: string) => {
    if (value === currentLocale.value) return
    currentLocale.value = value
    onChangeLocale()
  }
  const newsListMutable = computed(() => (newsList.value ? [...newsList.value] : []))
  const newsModal = ref()
  const contactForm = useContactForm()
  const mcpConfig = useMcpConfig()
  const tour = useProductTour()
  const starCardClosed = useStorage('starMarketingCardClosed', false)
  const isEnterprise = import.meta.env.VITE_APP_NAME === 'enterprise'
  const editionLabel = computed(() => (isEnterprise ? t('navbar.editionEnterprise') : t('navbar.editionOpenSource')))
  const showSupportSection = !isEnterprise
  const queryGuideEnabled = isQueryGuideEnabled()

  const menu = menuTree.value[0].children

  const supportLinks = computed(() => [
    {
      link: 'https://greptime.com/',
      label: t('navbar.supportHome'),
    },
    {
      link: 'https://docs.greptime.com/',
      label: t('navbar.docs'),
    },
    {
      link: 'https://github.com/GreptimeTeam/dashboard',
      label: 'GitHub | Dashboard',
    },
    {
      link: 'https://github.com/GreptimeTeam/greptimedb',
      label: 'GitHub | GreptimeDB',
    },
  ])

  const setVisible = () => {
    appStore.openGlobalSettings()
  }

  const showNews = () => {
    newsModal.value.show()
  }

  const showContact = () => {
    contactForm.show()
  }

  const showMcpConfig = () => {
    tour.openMcpFromNav()
  }

  const toggleMenuCollapse = () => {
    appStore.applyUiConfig({ menuCollapse: !menuCollapse.value })
  }

  const onMenuCollapse = (collapsed: boolean) => {
    appStore.applyUiConfig({ menuCollapse: collapsed })
  }

  const menuClick = (key: string) => {
    if (key !== menuSelectedKey.value) {
      appStore.applyUiConfig({ hideSidebar: false })
    }
    switch (key) {
      case 'ingest':
        router.push({ name: ingestTab.value || 'ingest' })
        break
      default:
        router.push({ name: key })
        break
    }
  }

  const menuClickWithMeta = (key: string) => {
    const url = router.resolve({ name: key })
    window.open(url.fullPath, '_blank')
  }

  const commandPaletteRef = ref<InstanceType<typeof CommandPalette>>()

  const onGlobalKeydown = (e: KeyboardEvent) => {
    if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
      e.preventDefault()
      commandPaletteRef.value?.open()
    }
  }

  useEventListener(window, 'keydown', onGlobalKeydown)

  const route = useRoute()

  // Deep-link: ?settings=1 opens settings drawer
  watch(
    () => route.query.settings,
    (val) => {
      if (val === '1') {
        appStore.openGlobalSettings()
        router.replace({ query: { ...route.query, settings: undefined } })
      }
    },
    { immediate: true }
  )

  // Deep-link: ?locale=xx switches locale
  watch(
    () => route.query.locale,
    (val) => {
      if (val && typeof val === 'string' && val !== currentLocale.value) {
        currentLocale.value = val
        onChangeLocale()
        router.replace({ query: { ...route.query, locale: undefined } })
      }
    },
    { immediate: true }
  )

  listenerRouteChange((newRoute) => {
    // Runtime-only: the route already decides the highlight, so persisting this value
    // only caused a first-paint flash and a write on every navigation.
    menuSelectedKey.value = newRoute.meta.activeMenu || (newRoute.matched[1].name as string)
    if (newRoute.matched[1].name === 'ingest') {
      ingestTab.value = newRoute.matched[3].name as string
    }
  }, true)
</script>

<style scoped lang="less">
  .navbar {
    display: flex;
    flex-direction: column;
    box-sizing: border-box;
    height: 100%;
    overflow-y: auto;
    background: var(--gpt-bg-header);
    scrollbar-width: none;

    &::-webkit-scrollbar {
      display: none;
    }

    :deep(.arco-layout-header),
    :deep(.arco-layout-footer) {
      flex-shrink: 0;
    }

    :deep(.arco-layout-content) {
      flex: 1;
      min-height: 0;
    }
  }

  .logo-space {
    display: flex;
    gap: 8px;
    align-items: center;
    justify-content: space-between;
    box-sizing: border-box;
    width: 100%;
    min-width: 0;
    height: auto;
    padding: var(--gpt-radius-lg) 8px;
    overflow: hidden;
  }

  .navbar--collapsed .logo-space {
    justify-content: center;
    padding: var(--gpt-radius-lg) 0;
  }

  .logo-main {
    flex: 0 0 auto;
  }

  .logo-brand {
    display: flex;
    gap: 4px;
    align-items: center;
    flex-shrink: 0;
  }

  .version-tooltip {
    line-height: 1.4;
  }

  .logo {
    flex-shrink: 0;
    width: calc(var(--gpt-size-navbar) / 2);
    height: calc(var(--gpt-size-navbar) / 2);
    color: var(--gpt-brand-900);
    fill: currentColor;
  }

  .logo-text {
    display: flex;
    flex-direction: column;
    gap: 2px;
    justify-content: center;
    flex-shrink: 0;
  }

  .logo-text-title {
    flex-shrink: 0;
    color: var(--gpt-brand-900);
    font-weight: 600;
    font-size: 14px;
    line-height: 1;
    white-space: nowrap;
  }

  .logo-text-suffix {
    flex-shrink: 0;
    color: var(--gpt-brand-900);
    font-size: 11px;
    font-weight: 600;
    line-height: 1;
    white-space: nowrap;
  }

  .version-badge {
    flex: 0 1 auto;
    box-sizing: border-box;
    min-width: 0;
    padding: 2px 4px;
    overflow: hidden;
    color: var(--gpt-text-secondary);
    font-size: 10px;
    font-weight: 600;
    line-height: 1.2;
    text-overflow: ellipsis;
    white-space: nowrap;
    border: 1px solid var(--gpt-border-default);
    border-radius: var(--gpt-radius-sm);
    background: var(--gpt-bg-panel);
  }

  .menu-content {
    overflow-x: hidden;
    overflow-y: auto;
  }

  .navbar-menu {
    background: transparent;
  }

  :deep(.navbar-menu.arco-menu-light) {
    background: transparent;
  }

  :deep(.navbar-menu .arco-menu-inner) {
    padding: 8px;
  }

  :deep(.navbar-menu:not(.arco-menu-collapsed) .arco-menu-item) {
    height: auto;
    margin: 0 0 4px !important;
    padding: 8px 12px !important;
    color: var(--gpt-text-secondary);
    font-size: 12px;
    line-height: 20px;
    border-radius: var(--gpt-radius-sm);
  }

  :deep(.navbar-menu:not(.arco-menu-collapsed) .arco-menu-item.arco-menu-has-icon) {
    display: flex;
    align-items: center;
  }

  /* Override global .icon-* { color: --gpt-icon-color } so icons follow menu item state. */
  :deep(.navbar-menu .arco-menu-item .arco-menu-icon svg.icon-18) {
    color: currentColor;
    fill: currentColor;
  }

  :deep(.navbar-menu .arco-menu-item:hover) {
    color: var(--gpt-brand-900);
    background: var(--gpt-nav-hover-bg);
  }

  :deep(.navbar-menu .arco-menu-item.arco-menu-selected) {
    color: var(--gpt-main-purple);
    font-weight: 600;
    background: var(--gpt-nav-active-bg);
  }

  :deep(.navbar-menu .arco-menu-item.arco-menu-selected::before) {
    content: '';
    position: absolute;
    top: calc((100% - 20px) / 2);
    left: 0;
    width: 3px;
    height: 20px;
    border-radius: 0 var(--gpt-radius-sm) var(--gpt-radius-sm) 0;
    background: var(--gpt-nav-active-indicator);
  }

  :deep(.arco-menu-icon) {
    display: flex;
    align-items: center;
    justify-content: center;
  }

  :deep(.navbar-menu.arco-menu-collapsed .arco-menu-inner) {
    padding: 4px;
  }

  :deep(.arco-menu-collapsed .arco-menu-item) {
    margin: 0 0 4px;
  }

  :deep(.arco-menu-collapsed .arco-menu-item.arco-menu-has-icon) {
    justify-content: center;
    padding: 8px;
  }

  :deep(.arco-menu-collapsed .arco-menu-icon) {
    margin-right: 0;
  }

  :deep(.arco-menu-collapsed .arco-menu-item-inner) {
    display: none;
  }

  .support-section {
    display: flex;
    flex-direction: column;
    gap: 8px;
    padding: 8px;

    .support-dropdown,
    :deep(> .arco-trigger) {
      width: 100%;
    }

    .support-trigger {
      display: flex;
      align-items: center;
      gap: 8px;
      width: 100%;
      margin: 0 0 4px;
      padding: 8px 12px;
      color: @menu-light-color-item_default;
      font: inherit;
      font-size: 12px;
      line-height: 20px;
      text-align: left;
      background: transparent;
      border: none;
      border-radius: var(--gpt-radius-sm);
      cursor: pointer;

      &:hover {
        color: @menu-light-color-item_hover;
        background: @menu-light-color-bg-item_hover;
      }

      /* Query guide: same icon as peers; emphasize with label weight only. */
      &.support-trigger--featured {
        color: var(--gpt-text-primary);
        font-weight: var(--gpt-font-weight-control);
      }
    }

    .support-label {
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
    }
  }

  .navbar--collapsed .support-section {
    padding: 4px;

    .support-trigger {
      justify-content: center;
      margin: 0;
      padding: 8px;
    }

    .support-label {
      display: none;
    }
  }

  .support-divider {
    height: 0;
    margin: 8px 12px;
    border-top: 1px solid var(--gpt-border-default);
  }

  .navbar--collapsed .support-divider {
    margin: 8px;
  }

  .footer {
    display: flex;
    flex-direction: column;
    gap: var(--gpt-radius-sm);
    align-items: center;
    padding: 4px 0;
    margin: 0;
    list-style: none;

    &.footer--expanded {
      padding: 4px 8px;
    }

    .footer-row {
      display: flex;
      flex-direction: column;
      gap: var(--gpt-radius-sm);
      align-items: center;
      width: 100%;
    }

    &.footer--expanded .footer-row {
      flex-direction: row;
      align-items: center;
      justify-content: space-between;
      gap: 0;
    }

    .footer-start,
    .footer-end {
      display: flex;
      flex-direction: column;
      align-items: center;
      gap: 4px;
    }

    &.footer--expanded .footer-start {
      flex-direction: row;
      flex-wrap: wrap;
      justify-content: flex-start;
    }

    .locale-btn {
      min-width: 28px;
      padding: 0 6px;
    }

    .arco-btn-text[type='button'] {
      color: var(--gpt-text-secondary);
    }

    .arco-btn-text[type='button']:hover,
    .arco-btn-text.hover,
    .arco-btn-text.arco-dropdown-open {
      color: var(--gpt-brand-900);
      background: var(--gpt-nav-active-bg);
    }

    .footer-start svg.icon-16,
    .footer-end svg.icon-16 {
      color: currentColor;
      fill: currentColor;
    }

    /* #Language is solid fill; match settings/Icon13 stroke-opacity (.45). */
    .footer-start svg.icon-16:has(use[href='#Language']) * {
      fill-opacity: 0.45;
    }
  }

  .footer-top-divider {
    width: calc(var(--gpt-size-navbar) - var(--gpt-radius-lg) * 2);
    height: 0;
    margin: var(--gpt-radius-sm) 0;
    padding: 0;
    border-top: 1px solid var(--gpt-border-default);
  }

  .rotate-180 {
    transform: rotate(180deg);
  }

  .locale-current {
    margin-left: 4px;
    color: var(--gpt-text-muted);
    font-size: 11px;
  }
</style>

<style lang="less">
  a.arco-link.navbar-dropdown-link:not(.arco-btn):not(.arco-menu-item):not(.arco-menu-inline-header) {
    color: var(--small-font-color);

    &:hover {
      color: var(--small-font-color);
      text-decoration: none;
      background-color: var(--th-bg-color);
    }
  }
</style>
