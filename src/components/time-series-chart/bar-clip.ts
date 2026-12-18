import { graphic, registerPostUpdate } from 'echarts'

// ECharts expands the default bar clip by one band on continuous axes.
// BarView also clears its group clip on every render, including pan and resize.
registerPostUpdate((model, api) => {
  model.eachSeriesByType('bar', (series) => {
    const coord = series.coordinateSystem
    if (coord?.type !== 'cartesian2d') return
    const axis = coord.getAxis?.('x')?.model?.option
    if (!axis || !('clipBarsToGrid' in axis) || !axis.clipBarsToGrid) return
    const area = coord.getArea?.()
    if (!(area instanceof graphic.BoundingRect)) return
    const { x, y, width, height } = area
    api.getViewOfSeriesModel(series).group.setClipPath(new graphic.Rect({ shape: { x, y, width, height } }))
  })
})
