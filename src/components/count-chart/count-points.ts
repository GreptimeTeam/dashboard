import { convertTimestampToMilliseconds } from '@/utils/date-time'

// date_bin results arrive newest first. A single bucket can span the entire
// viewport. Never pin it to the moving left edge when the query is refreshed.
export default function countPoints(
  rows: unknown[][],
  columns: { data_type: string }[] | undefined,
  stepMs: number,
  range?: readonly [number, number] | null
): [number, number, number][] {
  const bucketType = columns?.[0]?.data_type ?? 'TimestampNanosecond'
  const eventType = columns?.[2]?.data_type ?? bucketType
  return rows
    .map(([start, count, firstEvent]): [number, number, number] => {
      const bucket = convertTimestampToMilliseconds(Number(start), bucketType)
      const left = range ? Math.max(bucket, range[0] * 1000) : bucket
      const right = range ? Math.min(bucket + stepMs, range[1] * 1000) : bucket + stepMs
      const useEventTime = firstEvent != null && (rows.length === 1 || left > bucket)
      const timestamp = useEventTime ? convertTimestampToMilliseconds(Number(firstEvent), eventType) : bucket
      // A clipped bucket's first event can be arbitrarily close to the next
      // boundary. Keep the tooltip time separate from the bar's visual center.
      const center = rows.length === 1 || !range ? timestamp : (left + right) / 2
      return [center, Number(count), timestamp]
    })
    .reverse()
}
