<template lang="pug">
a-layout-footer.footer
  .footer-start
    span.footer-search-hint(:title="quickNavTip") {{ quickNavLabel }}
  a-space.footer-info(:size="20")
    a-tooltip(position="top" mini :content="hostTip")
      button.footer-setting.footer-host(
        type="button"
        :aria-label="hostTip"
        @click="appStore.openGlobalSettings('host')"
      )
        svg.service-icon
          use(href="#host")
        span.service-name {{ serviceName || host }}
    a-tooltip(
      v-model:popup-visible="showDatabaseTip"
      position="top"
      mini
      :disabled="databasePopupOpen"
    )
      template(#content)
        .database-tip-name {{ t('settings.defaultDatabaseName', { database }) }}
      a-select.footer-database(
        size="mini"
        allow-search
        :bordered="false"
        :aria-label="t('settings.switchDefaultDatabase')"
        :model-value="database"
        :options="databaseList"
        :trigger-props="{ position: 'tl', autoFitPopupWidth: false, popupStyle: { minWidth: '200px' } }"
        @popup-visible-change="onDatabasePopup"
        @change="appStore.setDefaultDatabase"
      )
        template(#prefix)
          svg.service-icon
            use(href="#database")
        template(#label="{ data }")
          span.database-name {{ data.label }}
    a-tooltip(position="top" mini :content="$t('settings.timezoneStatusTip', { tz: timezoneFullLabel })")
      button.footer-setting.footer-timezone(type="button" @click="appStore.openGlobalSettings()")
        svg.service-icon
          use(href="#time")
        span.timezone-name {{ timezoneLabel }}
    a-space.db-connection-status(:size="6")
      span.db-status-dot(:class="`is-${dbConnectionStatus}`")
      span.db-status-text(:class="`is-${dbConnectionStatus}`") {{ dbStatusLabel }}
    a-space.region(v-if="region?.vendor" :size="0")
      img.icon(:src="getIconUrl(region.vendor)")
      .text.uppercase {{ region.vendor }}
      img.icon(:src="getIconUrl(region.country)")
      .text {{ region.location }}
    StatusList(:items="statusRight")
</template>

<script lang="ts" setup>
  import { useI18n } from 'vue-i18n'
  import { getIconUrl } from '@/utils'
  import type { DbConnectionStatus } from '@/store/modules/app/types'
  import { useDashboardTimezone } from '@/hooks'

  const { t } = useI18n()
  const { timezoneLabel, timezoneFullLabel } = useDashboardTimezone()
  const isMac = navigator.platform.toUpperCase().includes('MAC')
  const shortcutKey = `${isMac ? '⌘' : 'Ctrl'}+K`
  const quickNavLabel = computed(() => t('dashboard.quickNav', { key: shortcutKey }))
  const quickNavTip = computed(() => t('dashboard.quickNavTip', { key: shortcutKey }))

  const appStore = useAppStore()
  const { host, database, databaseList, dbConnectionStatus, regionVendor, regionLocation, regionCountry, serviceName } =
    storeToRefs(appStore)
  const { statusRight } = storeToRefs(useStatusBarStore())

  const hostTip = computed(() => t('settings.hostStatusTip', { host: host.value }))
  const showDatabaseTip = ref(false)
  const databasePopupOpen = ref(false)
  const onDatabasePopup = (visible: boolean) => {
    databasePopupOpen.value = visible
    if (visible) showDatabaseTip.value = false
    if (visible && !databaseList.value.length) appStore.refreshDatabaseList(undefined, { background: true })
  }

  const region = computed(() => ({
    vendor: regionVendor.value,
    location: regionLocation.value,
    country: regionCountry.value,
  }))

  const dbStatusLabelMap: Record<DbConnectionStatus, string> = {
    unknown: 'dashboard.dbConnecting',
    connecting: 'dashboard.dbConnecting',
    connected: 'dashboard.dbConnected',
    disconnected: 'dashboard.dbDisconnected',
  }

  const dbStatusLabel = computed(() => t(dbStatusLabelMap[dbConnectionStatus.value]))

  onMounted(async () => {
    await appStore.ensureConnectionHost()
    await appStore.checkDbConnection()
  })
</script>

<style lang="less" scoped>
  .database-tip-name {
    overflow-wrap: anywhere;
    font-weight: 600;
  }

  .footer {
    flex-shrink: 0;
    width: 100%;
    padding: 0 15px;
    display: flex;
    align-items: center;
    justify-content: space-between;
    height: var(--footer-height);
    background-color: var(--gpt-bg-divider-band);
    border-top: 1px solid var(--gpt-border-default);
    text-align: center;
    font-size: 12px;
    .arco-link {
      display: flex;
    }
  }
  .footer-info {
    flex-wrap: wrap;
    justify-content: flex-end;
  }
  .service-name,
  .database-name,
  .timezone-name {
    color: var(--main-font-color);
    font-weight: var(--gpt-font-weight-regular);
  }

  .footer-database {
    width: auto;
    min-width: 105px;
    max-width: 220px;
    height: 22px;
    padding: 0 4px;
    background: transparent;

    &:hover .database-name,
    &:hover .service-icon {
      color: var(--gpt-link-color);
    }
  }

  .footer-setting {
    display: inline-flex;
    align-items: center;
    gap: 5px;
    height: 22px;
    padding: 0;
    border: 0;
    background: transparent;
    font: inherit;
    cursor: pointer;

    &:hover .service-name,
    &:hover .timezone-name,
    &:hover .service-icon {
      color: var(--gpt-link-color);
    }
  }
  .service-icon {
    flex-shrink: 0;
    width: 14px;
    height: 14px;
    color: var(--gpt-text-secondary);
    fill: currentColor;
  }
  .db-connection-status {
    align-items: center;
  }
  .db-status-dot {
    flex-shrink: 0;
    width: 8px;
    height: 8px;
    border-radius: 50%;

    &.is-connected {
      background: var(--gpt-accent-ts);
      box-shadow: 0 0 0 3px rgba(0, 187, 178, 0.28);
    }

    &.is-disconnected {
      background: var(--danger-color, #f53f3f);
      box-shadow: 0 0 0 3px rgba(245, 63, 63, 0.2);
    }

    &.is-connecting,
    &.is-unknown {
      background: var(--gpt-text-muted);
      box-shadow: 0 0 0 3px rgba(176, 168, 196, 0.25);
    }
  }
  .db-status-text {
    font-size: 12px;
    font-weight: 600;
    line-height: 1;

    &.is-connected {
      color: var(--gpt-accent-ts);
      font-weight: var(--gpt-font-weight-medium);
    }

    &.is-disconnected {
      color: var(--danger-color, #f53f3f);
    }

    &.is-connecting,
    &.is-unknown {
      color: var(--gpt-text-secondary);
    }
  }
  .footer-start {
    display: flex;
    flex-shrink: 0;
    gap: 10px;
    align-items: center;
  }

  .footer-search-hint {
    color: var(--gpt-text-secondary);
  }

  .region {
    .icon {
      height: 13px;
      width: auto;
      margin-right: 6px;
    }
    .text {
      margin-right: 10px;
      color: var(--small-font-color);
    }
  }
</style>
