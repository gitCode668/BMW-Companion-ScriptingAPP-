import { Text, type Color, type DynamicShapeStyle } from "scripting"
import type { VehicleSnapshot } from "./domain"
import { formatSyncTime } from "./formatters"

const minute = 60_000
const relativeWindow = 30 * minute

type UpdateTime = {
  text: string
  changeAt?: number
}

// 手动刷新和组件自动拉取都在成功后写入 fetchedAt。读缓存、车端上报和重绘都不重置这个时间。
// Pro 版统一展示静态同步时刻（如 14:15更新），无跳秒、更省电。
export function widgetUpdateTime(snapshot: VehicleSnapshot, now = Date.now()): UpdateTime {
  const fetched = Date.parse(snapshot.fetchedAt)
  const age = now - fetched
  if (snapshot.source === "unavailable" || !Number.isFinite(age) || age < 0) {
    return { text: "更新时间未知" }
  }
  return { text: formatSyncTime(snapshot.fetchedAt, new Date(now)) }
}

export function WidgetTimeLabel({ time, size, color, lock = false }: {
  time: UpdateTime; size: number; color?: Color | DynamicShapeStyle; lock?: boolean
}) {
  return (
    <Text font={size} foregroundStyle={color} opacity={lock ? 0.85 : 1} layoutPriority={lock ? 1 : 0}
      lineLimit={1} minScaleFactor={0.66} monospacedDigit>{time.text}</Text>
  )
}
