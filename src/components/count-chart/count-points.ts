import { convertTimestampToMilliseconds } from '@/utils/date-time'

// date_bin results arrive newest first. A single bucket can span the entire
// viewport. Never pin it to the moving left edge when the query is refreshed.
export default function countPoints(
  rows: number[][],
  columns: { data_type: string }[] | undefined,
  startSec?: number
): [number, number][] {
  const bucketType = columns?.[0]?.data_type ?? 'TimestampNanosecond'
  const eventType = columns?.[2]?.data_type ?? bucketType
  return rows
    .map(([start, count, firstEvent]): [number, number] => {
      const bucket = convertTimestampToMilliseconds(start, bucketType)
      const partial = startSec != null && bucket < startSec * 1000
      const useEventTime = firstEvent != null && (rows.length === 1 || partial)
      return [useEventTime ? convertTimestampToMilliseconds(firstEvent, eventType) : bucket, count]
    })
    .reverse()
}
