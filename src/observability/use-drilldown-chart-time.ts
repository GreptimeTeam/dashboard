import type { DrilldownContext } from './context'

export default function useDrilldownChartTime(ctx: DrilldownContext) {
  const onTimeRangeChange = ([startSec, endSec]: [number, number]) => {
    if (!(endSec > startSec)) {
      return
    }
    ctx.query.rangeTime.value = [String(startSec), String(endSec)]
    ctx.query.time.value = 0
    ctx.actions.triggerRefresh()
  }

  return {
    onTimeRangeChange,
  }
}
