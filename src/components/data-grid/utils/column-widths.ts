import type { ColumnWidthRule } from '../types'

/** Per-column soft cap used by the char-width estimator. */
export const COLUMN_MAX_WIDTH = 600

/**
 * Drag floor passed to VXE `resizable-config.minWidth`. Absorbers keep content
 * estimates as column `minWidth` so `fit` can distribute leftover and stay at
 * 100% container width; this lower floor overrides the drag clamp so columns
 * can still shrink below the estimate.
 */
export const COLUMN_RESIZE_MIN_WIDTH = 60

export type LeftoverStrategy = 'last-column' | 'proportional'

/**
 * Every column sizes to its content. Absorbers use `minWidth` so leftover
 * viewport space is distributed to them (VXE `fit` / pxMinList):
 * - `flexFields` (column.flex) → those fields only (e.g. slow-query `query`)
 * - else `proportional` → every field
 * - else `last-column` → last field only
 *
 * Frozen px widths replace `'auto'` so VXE stops re-measuring on every recalculate.
 * Do not pin absorbers as fixed `width` — that drops them out of leftover fill
 * and leaves the table narrower than the container after drag-to-narrow.
 *
 * Exception: `userLockedFields` (manual resize) always get fixed `width` so a
 * drag is not undone by fit redistribution or estimate `maxWidth` caps.
 */
export function computeColumnWidthRules(
  fields: string[],
  frozen: Record<string, number> | null = null,
  leftoverStrategy: LeftoverStrategy = 'last-column',
  flexFields: readonly string[] | null = null,
  userLockedFields: ReadonlySet<string> | readonly string[] | null = null
): Record<string, ColumnWidthRule> {
  const flexSet = flexFields && flexFields.length > 0 ? new Set(flexFields) : null
  let locked: ReadonlySet<string> | null = null
  if (userLockedFields != null) {
    locked = userLockedFields instanceof Set ? userLockedFields : new Set(userLockedFields)
  }
  const absorber = fields[fields.length - 1]
  const rules: Record<string, ColumnWidthRule> = {}
  fields.forEach((field) => {
    const width = frozen?.[field] ?? 'auto'
    // Manual resize is authoritative — pin px, never re-enter the absorber pool.
    if (locked?.has(field) && typeof width === 'number') {
      rules[field] = { width }
      return
    }
    const isAbsorber = flexSet ? flexSet.has(field) : leftoverStrategy === 'proportional' || field === absorber
    rules[field] = isAbsorber ? { minWidth: width } : { width }
  })
  return rules
}

/**
 * Merge a page-declared `column.width` with the content estimate.
 *
 * Explicit widths used to win outright, which clipped timestamp columns that
 * still declared legacy Arco widths (e.g. 190px for `YYYY-MM-DD HH:mm:ss.SSS`).
 * Take the larger value and keep the estimated rule shape (`width` vs
 * `minWidth`) so leftoverStrategy still applies.
 */
export function resolveColumnWidthRule(
  estimated: ColumnWidthRule | undefined,
  explicitWidth: number | null | undefined
): ColumnWidthRule {
  if (explicitWidth == null || !(explicitWidth > 0)) {
    return estimated || {}
  }
  let estimatedPx = 0
  if (typeof estimated?.width === 'number') {
    estimatedPx = estimated.width
  } else if (typeof estimated?.minWidth === 'number') {
    estimatedPx = estimated.minWidth
  }
  const px = Math.max(explicitWidth, estimatedPx)
  if (estimated?.minWidth !== undefined) {
    return { minWidth: px }
  }
  if (estimated?.width !== undefined) {
    return { width: px }
  }
  return { width: px }
}

/**
 * Scale content estimates so their sum fits the host. Used by page tables
 * (e.g. Flow) that should stay at 100% container width without horizontal scroll.
 * Preserves relative proportions; clamps each field to `minWidth`.
 *
 * `lockedFields` keep their declared px (e.g. Flow Actions `width: 168`) and are
 * subtracted from the budget before the remaining columns scale — otherwise
 * `buildVxeColumns` re-applies the explicit width after a uniform scale and the
 * table overflows again.
 */
export function scaleWidthsToContainer(
  fields: string[],
  widths: Record<string, number>,
  containerWidth: number,
  minWidth = COLUMN_RESIZE_MIN_WIDTH,
  lockedFields: readonly string[] | null = null
): Record<string, number> {
  if (!(containerWidth > 0) || fields.length === 0) {
    return widths
  }
  const locked = lockedFields && lockedFields.length > 0 ? new Set(lockedFields) : null
  if (locked) {
    const lockedSum = fields.reduce((total, field) => total + (locked.has(field) ? widths[field] || 0 : 0), 0)
    const flexible = fields.filter((field) => !locked.has(field))
    const budget = Math.max(0, containerWidth - lockedSum)
    const scaledFlex = scaleWidthsToContainer(flexible, widths, budget, minWidth)
    const next: Record<string, number> = { ...widths }
    flexible.forEach((field) => {
      next[field] = scaledFlex[field]
    })
    return next
  }
  const sum = fields.reduce((total, field) => total + (widths[field] || 0), 0)
  if (!(sum > containerWidth)) {
    return widths
  }
  const scale = containerWidth / sum
  const scaled: Record<string, number> = {}
  fields.forEach((field) => {
    scaled[field] = Math.max(minWidth, Math.floor((widths[field] || 0) * scale))
  })
  const scaledSum = fields.reduce((total, field) => total + scaled[field], 0)
  const drift = containerWidth - scaledSum
  if (drift !== 0) {
    const last = fields[fields.length - 1]
    scaled[last] = Math.max(minWidth, scaled[last] + drift)
  }
  return scaled
}

export function areWidthRulesEqual(a: Record<string, ColumnWidthRule>, b: Record<string, ColumnWidthRule>): boolean {
  const keysA = Object.keys(a)
  const keysB = Object.keys(b)
  if (keysA.length !== keysB.length) {
    return false
  }
  return keysA.every((key) => a[key]?.width === b[key]?.width && a[key]?.minWidth === b[key]?.minWidth)
}
