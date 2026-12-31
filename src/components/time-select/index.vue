<template lang="pug">
a-trigger#time-select(
  v-model:popup-visible="visible"
  trigger="click"
  :position="flexDirection === 'row' ? 'br' : 'bl'"
  :update-at-scroll="updateAtScroll"
  :popup-offset="popupOffset"
  :click-outside-to-close="true"
)
  a-button(
    ref="triggerButton"
    :type="buttonType"
    :class="buttonClass"
    :size="buttonSize"
  )
    template(#icon)
      svg.icon-16
        use(href="#time")
    div(style="display: flex; align-items: center; gap: 4px" :title="timezoneFullLabel")
      div(v-if="isRelative") {{ relativeTimeMap[timeLength] || props.emptyStr }}

      div(v-else)
        | {{ absoluteTimeLabel }}
      .timezone(v-if="showTimezoneLabel") {{ timezoneLabel }}
  template(#content)
    .time-select-viewport(:style="viewportStyle")
      a-space(
        ref="panel"
        fill
        align="start"
        :size="0"
        :class="flexDirection"
      )
        template(#split)
          div(style="width: 4px")
        a-range-picker.box-shadow(
          v-show="rangePickerVisible"
          hide-trigger
          format="YYYY-MM-DD HH:mm:ss"
          position="bl"
          :model-value="rangePickerModelValue"
          :show-time="true"
          :trigger-props="{ 'update-at-scroll': updateAtScroll }"
          :placeholder="[$t('dashboard.startTime'), $t('dashboard.endTime')]"
          @ok="selectTimeRange($event)"
        )
        a-space.trigger.relative-time-dropdown(fill direction="vertical" :size="2")
          a-doption(
            v-for="time of relativeTimeOptions"
            :value="time.value"
            :class="isSingleTimeSelected(time.value) ? 'selected' : ''"
            @click="selectTimeLength(time.value)"
          ) {{ time.label }}
          a-doption(:class="{ selected: timeRange.length === 2 }" @click="rangePickerVisible = !rangePickerVisible") {{ t('time-select.custom') }}
</template>

<script lang="ts" setup name="TimeSelect">
  import type { OptionsType } from '@/types/global'
  import type { PropType } from 'vue'
  import dayjs from 'dayjs'
  import utc from 'dayjs/plugin/utc'
  import timezone from 'dayjs/plugin/timezone'
  import { useElementBounding, useElementSize, useWindowSize } from '@vueuse/core'
  import { useI18n } from 'vue-i18n'
  import { useAppStore } from '@/store'
  import { useDashboardTimezone } from '@/hooks'
  // Timezone label formatter: 'UTC' stays 'UTC', '+08:00' -> 'UTC+8', '-05:00' -> 'UTC-5'

  dayjs.extend(utc)
  dayjs.extend(timezone)

  const { t } = useI18n()

  const props = defineProps({
    timeLength: {
      type: Number,
      default: 10,
    },
    timeRange: {
      type: Array as PropType<string[]>,
      default: () => [],
    },
    flexDirection: {
      type: String,
      default: 'row',
    },
    buttonClass: {
      type: String,
      default: '',
    },
    buttonType: {
      type: String as PropType<'text' | 'dashed' | 'outline' | 'primary' | 'secondary'>,
      default: 'outline' as const,
    },
    buttonSize: {
      type: String as PropType<'medium' | 'small' | 'mini' | 'large'>,
      default: 'small' as const,
    },
    relativeTimeOptions: {
      type: Array<OptionsType>,
      default: [],
    },
    relativeTimeMap: {
      type: Object as PropType<{ [key: number]: string }>,
      default: () => ({}),
    },
    emptyStr: {
      type: String,
      default: '',
    },
    /**
     * Reposition popup on scroll. Keep false near nested scroll surfaces
     * (e.g. logs virtual table) — scroll can otherwise disturb the picker.
     */
    updateAtScroll: {
      type: Boolean,
      default: false,
    },
  })
  const emit = defineEmits(['update:timeLength', 'update:timeRange', 'change'])

  const rangePickerVisible = ref(false)
  const visible = ref(false)
  const popupOffset = 18
  const triggerButton = ref()
  const panel = ref()
  const { top, bottom, update } = useElementBounding(triggerButton)
  const { width, height } = useWindowSize()
  const { width: panelWidth, height: panelHeight } = useElementSize(panel)
  watch(visible, (open) => {
    if (open) update()
  })

  const viewportStyle = computed(() => {
    // Leave room for the trigger offset on either side and let Arco flip the popup.
    const available = Math.max(top.value, height.value - bottom.value) - popupOffset - 4
    if (panelWidth.value <= width.value && panelHeight.value <= available) return {}
    return { maxWidth: '100vw', maxHeight: `${available}px`, overflow: 'auto' }
  })

  const { offsetDiffAt, timezoneLabel, timezoneFullLabel, showTimezoneLabel, toBrowserTimezoneTimestamp } =
    useDashboardTimezone()

  const toTimezoneTime = (value: string | number) => {
    const base = dayjs.unix(Number(value))
    const diff = offsetDiffAt(base.valueOf())
    return diff === 0 ? base : base.add(diff, 'minute')
  }

  const isRelative = computed(() => props.timeLength > 0 && props.timeRange.length !== 2)

  const rangePickerModelValue = computed(() => {
    // Case 1: absolute range provided → convert unix seconds to dashboard-timezone Date
    if (props.timeRange.length === 2) {
      const [startDayjs, endDayjs] = props.timeRange.map(toTimezoneTime)
      return [startDayjs.toDate(), endDayjs.toDate()]
    }

    // Case 2: no absolute range → derive from relative timeLength (minutes)
    if (props.timeLength > 0) {
      const nowUnix = Math.floor(Date.now() / 1000)
      const startUnix = nowUnix - props.timeLength * 60
      const [startDayjs, endDayjs] = [startUnix, nowUnix].map(toTimezoneTime)
      return [startDayjs.toDate(), endDayjs.toDate()]
    }

    // Any-time / no time specified
    return undefined
  })

  const absoluteTimeLabel = computed(() => {
    if (props.timeRange.length !== 2) return props.emptyStr
    const [startDayjs, endDayjs] = props.timeRange.map(toTimezoneTime)
    const format =
      startDayjs.millisecond() || endDayjs.millisecond() ? 'YYYY-MM-DD HH:mm:ss.SSS' : 'YYYY-MM-DD HH:mm:ss'
    const formattedStart = startDayjs.format(format)
    const formattedEnd = endDayjs.format(format)

    return `${formattedStart} - ${formattedEnd}`
  })

  const selectTimeRange = ([startDate, endDate]: [Date, Date]) => {
    const start = toBrowserTimezoneTimestamp(startDate)
    const end = toBrowserTimezoneTimestamp(endDate)
    emit('update:timeRange', [start.toString(), end.toString()])
    emit('update:timeLength', 0)
    emit('change')
    visible.value = false
  }

  const selectTimeLength = (value: any) => {
    emit('update:timeLength', value)
    if (props.timeRange.length > 0) {
      emit('update:timeRange', [])
    }

    visible.value = false
    rangePickerVisible.value = false
  }

  function isSingleTimeSelected(value: any) {
    if (props.timeRange.length > 0) {
      return false
    }
    return props.timeLength === value
  }
</script>

<style lang="less" scoped>
  .time-select-viewport > .arco-space {
    width: max-content;
  }

  .row {
    flex-direction: row;
  }

  .row-reverse {
    flex-direction: row-reverse;
  }

  .no-border {
    border: none;
  }

  .box-shadow {
    box-shadow: 0 1px 10px 0 var(--box-shadow-color);
  }

  .trigger {
    border: 1px solid var(--gpt-border-default);
    background-color: var(--gpt-bg-panel);
    box-shadow: 0 1px 10px 0 var(--box-shadow-color);
    padding: 4px 0;
    border-radius: var(--gpt-radius-sm);
    align-items: flex-start;
  }

  .relative-time-dropdown {
    .arco-dropdown-option {
      width: 135px;
      &.selected,
      &.selected:hover {
        background-color: var(--gpt-nav-active-bg);
        font-weight: 600;
      }
    }
    :deep(.arco-space-item:last-of-type) {
      border-top: 1px solid var(--gpt-border-subtle);
      margin-top: 2px;
      padding-top: 4px;
    }
  }

  .timezone {
    color: var(--gpt-main-purple);
    font-size: 12px;
    font-weight: 600;
    line-height: 2;
  }
</style>
