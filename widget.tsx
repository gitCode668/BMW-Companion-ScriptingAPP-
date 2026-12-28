import { installedItem } from "./lab-remote"
import { labValues } from "./lab-values"
import { labSettings, labPresentation } from "./lab-settings"
import { LabBoard, LabReadings, LabMapBlend, labScene, sceneImages } from "./lab-board"
import {
  type Color,
  type DynamicImageSource,
  EnvironmentValuesReader,
  GeometryReader,
  HStack,
  Image,
  Rectangle,
  Script,
  Spacer,
  Text,
  VStack,
  Widget,
  ZStack,
} from "scripting"
import type { MaintenanceService, TireState, VehicleSnapshot, WidgetAppearance } from "./domain"
import { autoTheme } from "./holiday-window"
import { fixedGreeting, type HolidayId } from "./holiday-calendar"
import { savedSchedules } from "./holiday-sync"
import { holidayMode, HOLIDAY_NAMES, isHolidayId } from "./holiday-themes"
import { BrandLogo } from "./brand-logo"
import { batteryPercentOf, doorWindowStatus, formatSyncTime, fuelPercentOf, lockInfo, primaryEnergyPercent } from "./formatters"
import { dashboardStyle, SmallWidget, MediumWidget, StatusBoard } from "./widget-dashboard"
import { loadWidgetCar, loadWidgetLogo, widgetWallpaperPath } from "./widget-images"
import { resolveWallpaperKind, wallpaperGradient } from "./wallpaper"
import { beginReport } from "./widget-report"
import { widgetUpdateTime } from "./widget-time"
import { isLockScreenFamily, LockScreenWidget } from "./lock-screen"
import { refreshConnectedSnapshot, isLoginRequired } from "./refresh"
import { loadAdaptiveWidgetMap, WidgetMapView, type WidgetMap } from "./map-snapshot"
import {
  widgetImageQuality,
  loadRuntimeMode,
  loadSettings,
  loadWidgetSnapshot, latestWidgetSnapshot,
  parseWidgetParameter,
  resolvePrivacy,
  widgetAppearance,
} from "./storage"

const ACCENT = "#166DFF"
const CARD_BG = { light: "#F6F8FC", dark: "#111827" } as any
const SUB_BG = "tertiarySystemBackground"

// 与壁纸状态使用同一渲染周期，每次运行根据设备当地日期和预览参数重算。
let HOLIDAY: HolidayId | null = null
let SHOW_GREETING = false

// 默认外观跟随系统。
let APPEARANCE: WidgetAppearance = "system"

function adaptive<T>(light: T, dark: T): T | DynamicImageSource<T> {
  return APPEARANCE === "system" ? { light, dark } : APPEARANCE === "dark" ? dark : light
}

function deepLink(route: "overview" | "status" | "location"): string {
  return Script.createRunURLScheme(Script.name || "BMW MINI Linker", { route })
}

// 组件刷新失败标志：刷新失败时沿用旧数据，但界面需明确提示（刷新失败/旧数据）
let WIDGET_REFRESH_FAILED = false

// 让大号组件的地图与下载的主题底色自然衔接。
function BlendedMap({ map, photo, edge = "#111827" }: { map: WidgetMap; photo: boolean; edge?: Color }) {
  return (
    <GeometryReader>
      {({ size: { width, height } }) => {
        const fade = Math.min(0.24, 42 / Math.max(1, height))
        return (
          <ZStack frame={{ width, height }} clipped>
            {photo ? <Rectangle fill={edge} frame={{ width, height }} /> : null}
            <ZStack
              frame={{ width, height }}
              mask={
                <Rectangle frame={{ width, height }} fill={{
                  startPoint: "top", endPoint: "bottom",
                  stops: [
                    { color: "rgba(0,0,0,0)", location: 0 },
                    { color: "rgba(0,0,0,0.15)", location: fade * 0.25 },
                    { color: "rgba(0,0,0,0.52)", location: fade * 0.5 },
                    { color: "rgba(0,0,0,0.86)", location: fade * 0.75 },
                    { color: "#000000", location: fade },
                    { color: "#000000", location: 1 },
                  ],
                }} />
              }
            >
              <WidgetMapView map={map} />
            </ZStack>
          </ZStack>
        )
      }}
    </GeometryReader>
  )
}

// ---------- Pro 大号双栏组件（58:42 紧凑动态双高度 + CBS 保养 + 三档胎压 + 车辆大图，无地图/无跳秒） ----------

function threeTierTireColor(tire: TireState | undefined, normalColor: any, warnColor: any, dangerColor: any, unknownColor: any): any {
  if (!tire || tire.pressureBar == null) return unknownColor
  const v = tire.pressureBar
  const t = tire.targetBar
  const diff = t != null ? Number((v - t).toFixed(2)) : 0
  if (v < 2.0 || (t != null && (diff <= -0.4 || diff >= 0.5))) return dangerColor
  if (t != null && (diff <= -0.25 || diff >= 0.35)) return warnColor
  if (tire.status === "warning") return warnColor
  return normalColor
}

function formatCompactConsumption(raw?: string | number, fallbackUnit = "L/100km"): string {
  if (raw == null || raw === "") return "—"
  const text = String(raw).trim()
  if (!text) return "—"
  if (/[a-zA-Z]/.test(text)) return text.replace(/\s+/g, "")
  return `${text}${fallbackUnit}`
}

function largeFuelText(snapshot: VehicleSnapshot): string {
  const e = snapshot.energy
  const pctValue = e.type === "electric" ? batteryPercentOf(snapshot)
    : e.type === "fuel" ? fuelPercentOf(snapshot)
    : primaryEnergyPercent(snapshot)
  const pct = pctValue != null ? `${Math.round(pctValue)}%` : ""
  const liters = e.remainingLiters != null ? `${Math.round(e.remainingLiters)}L` : ""
  if (liters && pct) return `${liters}/${pct}`
  return pct || liters || "—"
}

const CBS_META: Record<string, { name: string; icon: string }> = {
  OIL: { name: "发动机机油", icon: "drop.fill" },
  ENGINE_OIL: { name: "发动机机油", icon: "drop.fill" },
  ENGINEOIL: { name: "发动机机油", icon: "drop.fill" },
  BRAKE_FLUID: { name: "制动液", icon: "exclamationmark.brakesignal" },
  BRAKEFLUID: { name: "制动液", icon: "exclamationmark.brakesignal" },
  VEHICLE_CHECK: { name: "车辆检查", icon: "wrench.and.screwdriver" },
  VEHICLECHECK: { name: "车辆检查", icon: "wrench.and.screwdriver" },
  VEHICLE_TUV: { name: "车辆年检", icon: "doc.text.magnifyingglass" },
  STATUTORY_INSPECTION: { name: "车辆年检", icon: "doc.text.magnifyingglass" },
  STATUTORY_EXHAUST_INSPECTION: { name: "排放检测", icon: "wind" },
  EXHAUST_INSPECTION: { name: "排放检测", icon: "wind" },
  TIRE_WEAR_FRONT: { name: "前胎保养", icon: "circle.circle" },
  TIRE_WEAR_REAR: { name: "后胎保养", icon: "circle.circle" },
  BRAKE_PADS_FRONT: { name: "前刹车片", icon: "record.circle" },
  BRAKE_PADS_REAR: { name: "后刹车片", icon: "record.circle" },
  SPARK_PLUGS: { name: "火花塞", icon: "bolt.circle" },
  WASHING_FLUID: { name: "玻璃水", icon: "drop" },
}

function formatCbsService(item: MaintenanceService): {
  name: string; icon: string; detail: string; level: "ok" | "warn" | "danger"
} {
  const key = (item.type || "").trim().toUpperCase()
  const meta = CBS_META[key] ?? { name: item.name || key || "保养项目", icon: "wrench.adjustable" }
  const st = (item.status || "OK").trim().toUpperCase()
  let dateStr = ""
  if (item.dateTime) {
    const m = item.dateTime.match(/(\d{4})[-/.](\d{1,2})/)
    if (m) dateStr = `${m[1]}年${String(m[2]).padStart(2, "0")}月`
  }
  const kmStr = item.mileageKm != null && item.mileageKm > 0 ? `${Math.round(item.mileageKm)}km` : ""
  let detail = ""
  if (dateStr && kmStr) detail = `${dateStr}/${kmStr}`
  else if (dateStr) detail = `${dateStr}到期`
  else if (kmStr) detail = `剩余${kmStr}`
  else if (item.description) detail = item.description.slice(0, 14)
  else detail = st === "OK" || st === "NORMAL" ? "良好" : (st === "RECOMMENDED" || st === "PENDING" ? "建议保养" : "已过期")
  const level: "ok" | "warn" | "danger" =
    st === "OK" || st === "NORMAL" ? "ok"
      : (st === "RECOMMENDED" || st === "PENDING" ? "warn" : "danger")
  return { name: meta.name, icon: meta.icon, detail, level }
}

function LargeWidget({ style, snapshot, car, logo, privacy, themePanel, nested = false }: {
  style: ReturnType<typeof dashboardStyle>
  snapshot: VehicleSnapshot
  car: UIImage | null
  logo: UIImage | null
  privacy: boolean
  themePanel?: NonNullable<ReturnType<typeof labScene>> | null
  nested?: boolean
}) {
  const settings = style.settings
  const hasTheme = !!themePanel
  const darkTheme = themePanel?.dark ?? false
  const labelColor: any = hasTheme ? (themePanel!.scene.ink as Color) : style.darkColor("label")
  const secColor: any = hasTheme ? (darkTheme ? "rgba(255,255,255,0.78)" : "rgba(17,35,57,0.68)") : style.darkColor("secondaryLabel")
  const terColor: any = hasTheme ? (darkTheme ? "rgba(255,255,255,0.58)" : "rgba(17,35,57,0.5)") : style.darkColor("tertiaryLabel")
  const accentColor: any = hasTheme ? (themePanel!.scene.accent as Color) : style.widgetAccent()
  const pillBg: any = hasTheme ? (darkTheme ? "rgba(4,19,38,0.68)" : "rgba(255,255,255,0.85)") : undefined
  const okColor: any = hasTheme ? (darkTheme ? "#61EEA8" : "#006642") : "#30D158"
  const warnColor: any = hasTheme ? (darkTheme ? "#FF9F0A" : "#99460C") : "#FF9F0A"
  const dangerColor: any = hasTheme ? (darkTheme ? "#FF776C" : "#B22431") : "#FF453A"
  const unknownColor: any = hasTheme ? (darkTheme ? "#C5CAD2" : "#526277") : "#8E8E93"
  const driveColor: any = hasTheme ? (darkTheme ? "#65C9FF" : "#035CA4") : "#0A84FF"

  const info = lockInfo(snapshot)
  const lockColor = info.driving ? driveColor : info.unknown ? unknownColor : info.locked ? okColor : dangerColor
  const lockIcon = info.driving ? "car.fill" : info.locked ? "lock.shield.fill" : "xmark.shield.fill"

  const dw = doorWindowStatus(snapshot)
  const dwSafe = dw.safe && !style.failed
  const dwRaw = style.failed ? "刷新失败" : dw.text
  const dwText = dwRaw.length > 12
    ? (dwRaw.includes("车门") && dwRaw.includes("车窗") && !dwRaw.includes("天窗") && !dwRaw.includes("后备箱") && !dwRaw.includes("引擎盖")
      ? "车门和车窗未关闭"
      : "多处未关闭")
    : dwRaw
  const dwColor = dwSafe ? okColor : warnColor

  const isElec = snapshot.energy.type === "electric"
  const fallbackUnit = isElec ? "kWh/100km" : "L/100km"
  const consIcon = isElec ? "bolt.fill" : "flame.fill"
  const energyIconName = isElec ? "bolt.fill" : "fuelpump.fill"
  const recentCons = formatCompactConsumption(
    snapshot.energy.consumptionLastTrip ?? snapshot.energy.consumption ?? snapshot.energy.consumptionMonthly,
    fallbackUnit,
  )
  const services = (snapshot.maintenance ?? []).map(formatCbsService).sort((a, b) => {
    const rank = { danger: 0, warn: 1, ok: 2 }
    return rank[a.level] - rank[b.level]
  }).slice(0, 5)
  const syncLabel = formatSyncTime(snapshot.fetchedAt) || "更新时间未知"
  const greetingText = HOLIDAY && SHOW_GREETING ? HOLIDAY_NAMES[HOLIDAY]?.name : null
  const midHeight = hasTheme ? 134 : 124
  const onDark: boolean | "system" = hasTheme ? darkTheme : style.onDarkSurface()

  const metricCell = (icon: string, value: string, sub?: string) => (
    <HStack spacing={3} frame={{ maxWidth: Infinity, alignment: "leading" }}>
      <Image systemName={icon} font={10} foregroundStyle={accentColor} frame={{ width: 13 }} />
      <HStack alignment="firstTextBaseline" spacing={1}>
        <Text font={11} fontWeight="semibold" lineLimit={1} minScaleFactor={0.68}>{value}</Text>
        {sub ? <Text font={8} foregroundStyle={secColor} lineLimit={1} minScaleFactor={0.7}>{sub}</Text> : null}
      </HStack>
      <Spacer minLength={0} />
    </HStack>
  )

  const tireRow = (left?: TireState, right?: TireState) => {
    const target = left?.targetBar ?? right?.targetBar
    return (
      <HStack spacing={4} frame={{ maxWidth: Infinity, alignment: "leading" }}>
        <HStack spacing={2} frame={{ maxWidth: Infinity, alignment: "leading" }}>
          <Image systemName="l.circle" font={10} foregroundStyle={secColor} />
          <Text font={10} fontWeight="semibold" foregroundStyle={threeTierTireColor(left, labelColor, warnColor, dangerColor, unknownColor)} lineLimit={1} minScaleFactor={0.7}>
            {left?.pressureBar != null ? `${left.pressureBar.toFixed(1)}Bar` : "—"}
          </Text>
        </HStack>
        <HStack spacing={2} frame={{ maxWidth: Infinity, alignment: "leading" }}>
          <Image systemName="r.circle" font={10} foregroundStyle={secColor} />
          <Text font={10} fontWeight="semibold" foregroundStyle={threeTierTireColor(right, labelColor, warnColor, dangerColor, unknownColor)} lineLimit={1} minScaleFactor={0.7}>
            {right?.pressureBar != null ? `${right.pressureBar.toFixed(1)}Bar` : "—"}
          </Text>
        </HStack>
        <HStack spacing={2} frame={{ maxWidth: Infinity, alignment: "leading" }}>
          <Image systemName="checkmark.seal" font={9} foregroundStyle={terColor} />
          <Text font={9.5} foregroundStyle={secColor} lineLimit={1} minScaleFactor={0.7}>
            {target != null ? `${target.toFixed(1)}Bar` : "—"}
          </Text>
        </HStack>
      </HStack>
    )
  }

  const rootProps = nested ? {} : {
    widgetURL: style.widgetURL,
    widgetBackground: hasTheme ? (themePanel!.scene.paper as Color) : style.widgetBackground,
  }

  const inner = (
    <VStack
      alignment="leading"
      spacing={5}
      padding={12}
      frame={{ maxWidth: Infinity, maxHeight: Infinity, alignment: "topLeading" }}
      {...rootProps}
      foregroundStyle={labelColor}
    >
      {/* 顶部独占一行：车辆名称 + 节日标记 + 车牌 + 锁车 + 品牌标 */}
      <HStack spacing={6} frame={{ maxWidth: Infinity, alignment: "leading" }}>
        <Text font={19} fontWeight="bold" lineLimit={1} minScaleFactor={0.6}>
          {snapshot.identity.displayName}
        </Text>
        {greetingText ? (
          <HStack spacing={2} foregroundStyle={accentColor}>
            <Image systemName="sparkles" font={9} />
            <Text font={9} fontWeight="medium" lineLimit={1}>{greetingText}</Text>
          </HStack>
        ) : null}
        <Spacer minLength={0} />
        {settings.showPlate !== false && (snapshot.identity.plate || snapshot.identity.plateMasked) ? (
          <Text font={8.5} foregroundStyle={secColor} lineLimit={1} minScaleFactor={0.6}
            padding={hasTheme ? { horizontal: 4, vertical: 2 } : 0}
            background={hasTheme ? pillBg : "clear"}
            clipShape={{ type: "rect", cornerRadius: 4 }}>
            {snapshot.identity.plate ?? snapshot.identity.plateMasked ?? ""}
          </Text>
        ) : null}
        <HStack spacing={3} padding={{ horizontal: 7, vertical: hasTheme ? 1.5 : 3 }} background={hasTheme ? pillBg : `${lockColor}1A` as any} clipShape={{ type: "capsule", style: "continuous" }}>
          <Image systemName={lockIcon} font={9} foregroundStyle={lockColor} />
          <Text font={9} fontWeight="semibold" lineLimit={1} minScaleFactor={0.7} foregroundStyle={lockColor}>{info.text}</Text>
        </HStack>
        <BrandLogo brand={snapshot.identity.brand} size={20} onDark={onDark} vin={snapshot.vin} custom={logo} />
      </HStack>

      {/* 中间左右两栏：58:42 动态等高对齐 */}
      <HStack alignment="top" spacing={8} frame={{ maxWidth: Infinity, height: midHeight, alignment: "topLeading" }}>
        <VStack alignment="leading" spacing={0} frame={{ maxWidth: Infinity, height: midHeight, alignment: "topLeading" }}>
          <HStack spacing={6}>
            {metricCell("car.2.fill", snapshot.mileageKm != null ? `${snapshot.mileageKm.toLocaleString()}` : "—", "km")}
            {metricCell("map.fill", snapshot.energy.rangeKm != null ? `${snapshot.energy.rangeKm}` : "—", "km")}
          </HStack>
          <Spacer minLength={1} />
          <HStack spacing={6}>
            {metricCell(energyIconName, largeFuelText(snapshot))}
            {metricCell(consIcon, recentCons)}
          </HStack>
          <Spacer minLength={1} />
          {snapshot.tires ? (
            <VStack alignment="leading" spacing={2}>
              {tireRow(snapshot.tires.frontLeft, snapshot.tires.frontRight)}
              {tireRow(snapshot.tires.rearLeft, snapshot.tires.rearRight)}
            </VStack>
          ) : null}
          <Spacer minLength={1} />
          <HStack spacing={5} frame={{ maxWidth: Infinity, alignment: "leading" }}>
            <HStack spacing={3}>
              <Image systemName="clock.fill" font={9} foregroundStyle={secColor} />
              <Text font={9} foregroundStyle={secColor} lineLimit={1} minScaleFactor={0.7}>
                {style.failed ? `${syncLabel} · 失败` : syncLabel}
              </Text>
            </HStack>
            <HStack spacing={3} padding={{ horizontal: 7, vertical: hasTheme ? 1.5 : 3 }} background={hasTheme ? pillBg : `${dwColor}1A` as any} clipShape={{ type: "capsule", style: "continuous" }}>
              <Image systemName={dwSafe ? "checkmark.shield.fill" : "exclamationmark.triangle.fill"} font={9} foregroundStyle={dwColor} />
              <Text font={9} fontWeight="semibold" foregroundStyle={dwColor} lineLimit={1} minScaleFactor={0.72}>{dwText}</Text>
            </HStack>
          </HStack>
          <Spacer minLength={1} />
          <HStack alignment="top" spacing={3}>
            <Image systemName="location.fill" font={9} foregroundStyle={secColor} />
            <Text font={9} foregroundStyle={secColor} lineLimit={2}>
              {privacy ? "位置已隐藏" : (snapshot.location?.address ?? "位置不可用")}
            </Text>
          </HStack>
        </VStack>

        {/* 右栏（136pt / ~42%）：CBS 保养状态提示 */}
        <VStack
          alignment="leading"
          spacing={0}
          padding={hasTheme ? 5 : 0}
          background={hasTheme ? pillBg : "clear"}
          clipShape={{ type: "rect", cornerRadius: 8 }}
          frame={{ width: 136, height: midHeight, alignment: "topLeading" }}
        >
          {services.length > 0 ? (
            services.map((svc, idx) => {
              const stIcon = svc.level === "ok" ? "checkmark.circle" : (svc.level === "warn" ? "exclamationmark.circle" : "xmark.circle")
              const stColor = svc.level === "ok" ? okColor : (svc.level === "warn" ? warnColor : dangerColor)
              return (
                <VStack key={`${svc.name}-${idx}`} spacing={0} frame={{ maxWidth: Infinity, alignment: "leading" }}>
                  <HStack spacing={3} frame={{ maxWidth: Infinity, alignment: "leading" }}>
                    <Image systemName={svc.icon} font={9.5} foregroundStyle={secColor} frame={{ width: 11 }} />
                    <VStack alignment="leading" spacing={0}>
                      <Text font={9.5} fontWeight="semibold" lineLimit={1} minScaleFactor={0.8}>{svc.name}</Text>
                      <Text font={7.5} foregroundStyle={secColor} lineLimit={1} minScaleFactor={0.65}>{svc.detail}</Text>
                    </VStack>
                    <Spacer minLength={0} />
                    <Image systemName={stIcon} font={11} foregroundStyle={stColor} />
                  </HStack>
                  {idx < services.length - 1 ? <Spacer minLength={1} /> : null}
                </VStack>
              )
            })
          ) : (
            <HStack spacing={4}>
              <Image systemName="checkmark.shield.fill" font={11} foregroundStyle={okColor} />
              <Text font={9.5} foregroundStyle={secColor}>车辆保养状态良好</Text>
            </HStack>
          )}
        </VStack>
      </HStack>

      <Spacer minLength={0} />

      {/* 底部整行：车辆大图（无地图） */}
      <ZStack frame={{ maxWidth: Infinity, maxHeight: hasTheme ? 158 : 168 }}>
        {car ? (
          <Image image={car} renderingMode="original" widgetAccentedRenderingMode="fullColor"
            resizable scaleToFit frame={{ maxWidth: Infinity, maxHeight: hasTheme ? 158 : 168 }} />
        ) : (
          <Image systemName="car.side.fill" font={46} foregroundStyle={accentColor} />
        )}
      </ZStack>
    </VStack>
  )

  if (themePanel?.path) {
    return (
      <GeometryReader>
        {({ size: { width, height } }) => (
          <ZStack frame={{ width, height }} clipped {...rootProps}>
            <Image filePath={themePanel.path} renderingMode="original" widgetAccentedRenderingMode="fullColor" resizable scaleToFill frame={{ width, height }} clipped />
            {inner}
          </ZStack>
        )}
      </GeometryReader>
    )
  }
  return inner
}

// 组件自动刷新：保存的快照超过设定间隔 → 向 BMW 拉取最新车况；
// 任何失败（离线/会话失效/接口错误）都回退到已有快照，但会在界面上标记“刷新失败”。
async function refreshWidgetSnapshotIfStale(snapshot: VehicleSnapshot, fault?: (error: unknown) => void): Promise<VehicleSnapshot> {
  if (snapshot.source === "network") {
    const fetched = Date.parse(snapshot.fetchedAt)
    const age = Date.now() - fetched
    // 刷新间隔可在「设置 → 刷新间隔」自定义（默认 30 分钟）
    const intervalMinutes = loadSettings().refreshIntervalMinutes ?? 30
    if (Number.isFinite(age) && age >= 0 && age < intervalMinutes * 60_000) return snapshot
  }
  try {
    return await refreshConnectedSnapshot()
  } catch (error) {
    fault?.(error)
    WIDGET_REFRESH_FAILED = true
    return snapshot
  }
}

// 组件扩展的运行时间有限。所有等待共享一个截止时间，慢请求不能阻止本次提交。
// 每个任务单独降级，出错时仍能使用其他已经就绪的内容。
const RENDER_BUDGET_MS = 5200
async function withinBudget<T>(job: () => Promise<T>, ms: number, fallback: T, onTimeout?: () => void, onError?: (error: unknown) => void): Promise<T> {
  if (ms <= 0) {
    onTimeout?.()
    return fallback
  }
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    return await Promise.race([
      job(),
      new Promise<T>(resolve => {
        timer = setTimeout(() => {
          onTimeout?.()
          resolve(fallback)
        }, ms)
      }),
    ])
  } catch (error) {
    onError?.(error)
    return fallback
  } finally {
    if (timer !== undefined) clearTimeout(timer)
  }
}

// 富图失败时只提交文本和本次车况。无车牌、位置、地图与外部图片。
function simpleStatus(snapshot: VehicleSnapshot, settings: ReturnType<typeof loadSettings>, failed: boolean) {
  const v = labValues(snapshot, settings, failed)
  const range = v.range == null ? "" : v.range + " km"
  const level = v.pct == null ? "" : (v.ev ? "电量 " : "油量 ") + v.pct + "%"
  return <VStack spacing={6} padding={10} frame={{maxWidth:Infinity,maxHeight:Infinity}}
    widgetURL={deepLink("overview")} widgetBackground={CARD_BG}>
    <Text font="headline">{[range, level].filter(Boolean).join("  ") || "车辆状态"}</Text>
    <Text font="caption" foregroundStyle={v.warning ? "orange" : "label"}>{v.good ? v.status : v.badge}</Text>
    <Text font="caption2" foregroundStyle="secondaryLabel">{v.stamp}</Text>
  </VStack>
}

async function main() {
  let fallback: (() => Parameters<typeof Widget.present>[0]) | undefined
  let report: ReturnType<typeof beginReport>
  try {
    WIDGET_REFRESH_FAILED = false
    const deadline = Date.now() + RENDER_BUDGET_MS
    let timedOut = false
    const retrySoon = () => { timedOut = true }
    const family = Widget.family
    const parameter = parseWidgetParameter(Widget.parameter)
    report = beginReport(family, !!parameter.holidayPreview || !!parameter.appearancePreview)
    let snapshot = loadWidgetSnapshot()
    const initial = snapshot
    const priorSettings = loadSettings()
    const size = Widget.displaySize
    report?.mark("data", {
      interval: priorSettings.refreshIntervalMinutes ?? 30,
      ...(size?.width > 0 && size.height > 0 ? {width: Math.round(size.width), height: Math.round(size.height)} : {}),
    })

    // 锁屏仅读本地日历，使用原生单色图标，不读取桌面背景、车图或地图。
    const lockScreen = isLockScreenFamily(family)
    const systemDrawnBackground = Widget.isTransparentBackground === true ||
      (Widget as any).isTransparentMode === true || (Widget as any).isBlurMode === true
    const themedSize = family === "systemSmall" || family === "systemMedium" || family === "systemLarge" || family === "systemExtraLarge"
    const allowTheme = lockScreen || (themedSize && !systemDrawnBackground)
    if (loadRuntimeMode() === "connected") {
      const previous = snapshot
      snapshot = await withinBudget(
        () => refreshWidgetSnapshotIfStale(previous, error => { if (!timedOut) report?.fault(error) }),
        Math.min(lockScreen ? 2600 : 4100, deadline - Date.now()), previous,
        () => { WIDGET_REFRESH_FAILED = true; report?.fault("timeout"); retrySoon() }, report?.fault,
      )
    }
    // 车况请求期间可能已切换固定主题、深浅色或隐私选项。使用等待后的设置。
    const settings = loadSettings()
    const quality = widgetImageQuality(settings)
    const previousMode = allowTheme ? holidayMode(priorSettings, parameter.holidayPreview) : null
    APPEARANCE = parameter.appearancePreview === "light" || parameter.appearancePreview === "dark"
      ? parameter.appearancePreview : widgetAppearance(settings)
    const privacy = resolvePrivacy(parameter, settings)
    const mode = allowTheme ? holidayMode(settings, parameter.holidayPreview) : null
    const automatic = mode === "auto"
    const selection = parameter.holidayPreview ? "preview" : automatic ? "auto" : mode ? "fixed" : "off"
    report?.mark("theme", { selection, appearance: APPEARANCE, interval: settings.refreshIntervalMinutes ?? 30,
      modeChanged: mode !== previousMode || widgetAppearance(priorSettings) !== widgetAppearance(settings) ||
        widgetImageQuality(priorSettings) !== quality,
      ...(!lockScreen ? { quality } : {}),
    })
    // 联网更新假期表留给 App。自动只做一次本地选择，之后与手动共用同一条绘制路径。
    // 假期表有问题时仍提交日常车况，不让辅助功能挡住整个组件。
    const now = new Date()
    let boundary: Date | undefined
    let calendarFailed = false
    let preparedToday = false
    HOLIDAY = isHolidayId(mode) ? mode : null
    SHOW_GREETING = !!HOLIDAY && isHolidayId(parameter.holidayPreview)
    try {
      if (automatic) {
        const window = autoTheme(now)
        preparedToday = !!window?.cached
        HOLIDAY = window?.id ?? null
        SHOW_GREETING = !!HOLIDAY
        boundary = window?.change
      } else if (HOLIDAY && !SHOW_GREETING) {
        const greeting = fixedGreeting(HOLIDAY, now, savedSchedules(now.getFullYear()))
        SHOW_GREETING = greeting?.visible ?? false
        boundary = greeting?.change ?? undefined
      }
    } catch (error) { calendarFailed = true; report?.fault(error) }
    const intervalMinutes = settings.refreshIntervalMinutes ?? 30
    let adopted = false
    function reconcile() {
      const latest = latestWidgetSnapshot(snapshot)
      if (latest !== snapshot) {
        snapshot = latest
        adopted = true
        WIDGET_REFRESH_FAILED = false
      }
    }
    function syncReport() {
      const synced = Date.parse(snapshot.fetchedAt)
      return {
        data: snapshot.source === "unavailable" ? "missing" : snapshot.source !== "network" ? "demo"
          : adopted ? "adopted" : WIDGET_REFRESH_FAILED ? (timedOut ? "timeout" : "failed") : initial === snapshot ? "cache" : "updated",
        ...(snapshot.source === "network" && Number.isFinite(synced) ? { synced } : {}),
      } as const
    }
    reconcile()
    report?.mark(lockScreen ? "layout" : "art", { theme: HOLIDAY, calendarFailed, preparedToday, ...syncReport() })
    // 换装或祝福语变化时，向 WidgetKit 请求在当地午夜重排。车况仍遵守原刷新间隔。
    const present = (view: Parameters<typeof Widget.present>[0]) => {
      const clock = Date.now()
      const period = intervalMinutes * 60_000
      let next = Math.min(clock + period, boundary?.getTime() ?? Infinity)
      if (!WIDGET_REFRESH_FAILED && snapshot.source === "network") {
        const due = Date.parse(snapshot.fetchedAt) + period
        if (due > clock) next = Math.min(next, due)
        if (!lockScreen || family === "accessoryRectangular") {
          const change = widgetUpdateTime(snapshot, clock).changeAt
          if (change != null) next = Math.min(next, change)
        }
      }
      if (timedOut) next = Math.min(next, clock + 5 * 60_000)
      report?.mark("submit", { next, ...syncReport() })
      Widget.present(view, { reloadPolicy: { policy: "after", date: new Date(next) } })
      report?.mark("done")
    }
    if (lockScreen) {
      report?.mark("layout", { background: "lock" })
      present(<LockScreenWidget family={family} url={deepLink("overview")} snapshot={snapshot}
        privacy={privacy} holiday={SHOW_GREETING ? HOLIDAY : null}
        interval={intervalMinutes} failed={WIDGET_REFRESH_FAILED} loginRequired={isLoginRequired()} />)
      return
    }
    fallback = () => simpleStatus(snapshot, settings, WIDGET_REFRESH_FAILED || isLoginRequired())
    if (report?.interrupted && snapshot.source !== "unavailable") {
      report.mark("layout", { background: "minimal" })
      retrySoon()
      present(fallback())
      return
    }
    const wallpaperKind = systemDrawnBackground
      ? "none"
      : resolveWallpaperKind(settings)
    const small = family === "systemSmall"
    // 主题商店只对有底色的桌面组件生效。保留系统渲染的背景、锁屏及普通外观入口。
    const large = family === "systemLarge" || family === "systemExtraLarge"
    const isSystemLarge = family === "systemLarge"
    // Pro 大号组件已移除地图模块，不再拉取地图瓦片
    const needsMap = family === "systemExtraLarge" && !privacy && !!snapshot.location
    const candidates = () => {
      if (!allowTheme) return []
      const lab = labSettings()
      const day = parameter.holidayPreview === "normal" ? "" : lab.daily
      return [HOLIDAY, day].filter((id): id is string => !!id).map(id => {
        const prefs = labPresentation(id, lab)
        const color = APPEARANCE === "system" ? prefs.mode : APPEARANCE
        const mode: "light" | "dark" | "auto" = color === "light" || color === "dark" ? color : "auto"
        return {id, mode, layout:prefs.layout}
      })
    }
    let mapTimeout = false
    let mapImage: WidgetMap | null = null
    if (needsMap) {
      // 地图只需要配色。等地图结束后再取最终布局，避免同时持有两套主题图层。
      report?.mark("map")
      let mapMode = APPEARANCE
      for (const choice of candidates()) {
        const info = installedItem(choice.id)
        if (info) {
          mapMode = choice.mode === "auto" ? "system" : choice.mode
          break
        }
      }
      const oldLocation = snapshot.location
      mapImage = await withinBudget(() => loadAdaptiveWidgetMap(snapshot, mapMode), deadline - Date.now(), null,
        () => { mapTimeout = true; report?.fault("timeout"); retrySoon() }, report?.fault)
      reconcile()
      if (oldLocation?.latitude !== snapshot.location?.latitude || oldLocation?.longitude !== snapshot.location?.longitude) {
        mapImage = null
      }
    }
    let panel: ReturnType<typeof labScene> = null
    let alternate: ReturnType<typeof labScene> = null
    let holidayPanel = false
    for (const choice of candidates()) {
      // Pro 大号组件接近 1:1 正方形，优先取 small 1:1 主题背景图以完整铺满整卡
      const options = {...choice, small: small || isSystemLarge, large: large && !isSystemLarge, quality, adaptive: choice.mode === "auto"}
      panel = labScene({...options, probe:report?.probe})
      if (choice.mode === "auto" && (typeof EnvironmentValuesReader !== "undefined" || !panel)) {
        // 只准备两份布局和已校验的文件路径。实际视图按系统外观选一个，车图与标志共用。
        const dark = panel?.dark ?? (Device.colorScheme === "dark")
        alternate = labScene({...options, mode: dark ? "light" : "dark"})
        if (!panel) { panel = alternate; alternate = null }
      }
      if (panel) { holidayPanel = choice.id === HOLIDAY; break }
    }
    const wallpaper = !panel && wallpaperKind === "photo"
      ? widgetWallpaperPath(small ? "small" : "wide", report?.probe, quality) : null
    const dim = Math.min(0.85, Math.max(0, settings.wallpaperDim ?? 0.35))
    const gradient = wallpaperKind === "color"
      ? wallpaperGradient(settings.wallpaperColorTop, settings.wallpaperColorBottom) : null
    report?.mark("images", {
      ...(large ? { map: privacy ? "hidden" : !snapshot.location ? "none" : mapTimeout ? "timeout" : mapImage?.kind ?? "missing" } : {}),
      ...(panel && !alternate ? { resolved: panel.dark ? "dark" : "light" } : {}),
      background: systemDrawnBackground ? "system" : panel ? (holidayPanel ? "holiday" : "daily")
        : wallpaperKind === "photo" && !wallpaper ? "fallback" : wallpaperKind,
    })
    const available = snapshot.source !== "unavailable"
    const need = panel ? sceneImages(panel) : { car:true, logo:true }
    if (alternate) {
      const other = sceneImages(alternate)
      need.car ||= other.car
      need.logo ||= other.logo
    }
    const car = available && need.car ? loadWidgetCar(snapshot.vin, report?.probe, quality) : null
    const logo = available && need.logo ? loadWidgetLogo(snapshot.vin, report?.probe, quality) : null
    report?.mark("layout", { ...(need.car ? { car:!!car } : {}), ...(need.logo ? { logo:!!logo } : {}) })

    // 中/大号共用同一块信息区高度：按组件宽度推算中号的可用高度（约 0.4675 × 宽 - 上下内边距）
    const displaySize = Widget.displaySize
    const displayWidth = displaySize && displaySize.width > 0 ? displaySize.width : 338
    const blockHeight = family === "systemMedium" && displaySize?.height > 0
      ? displaySize.height : Math.round(displayWidth * 0.4675)
    const infoHeight = Math.max(104, blockHeight - 20)

    if(panel) {
      const url = deepLink("overview")
      const proStyle = dashboardStyle({
        settings,
        appearance: APPEARANCE,
        kind: "none",
        failed: WIDGET_REFRESH_FAILED,
        widgetURL: url,
        widgetBackground: adaptive(CARD_BG.light, CARD_BG.dark),
      })
      if (isSystemLarge) {
        if (alternate) {
          const light = panel.dark ? alternate : panel
          const dark = panel.dark ? panel : alternate
          present(<ZStack frame={{maxWidth:Infinity,maxHeight:Infinity,alignment:"topLeading"}}
            widgetURL={url} widgetBackground={{light:light.scene.paper as Color,dark:dark.scene.paper as Color}}>
            <EnvironmentValuesReader keys={["colorScheme"]}>
              {({colorScheme}) => <LargeWidget style={proStyle} snapshot={snapshot} car={car} logo={logo} privacy={privacy} themePanel={(colorScheme ?? Device.colorScheme) === "dark" ? dark : light} nested />}
            </EnvironmentValuesReader>
          </ZStack>)
        } else {
          present(<LargeWidget style={proStyle} snapshot={snapshot} car={car} logo={logo} privacy={privacy} themePanel={panel} />)
        }
        return
      }
      const sample = {snapshot,car,logo,settings,privacy,failed:WIDGET_REFRESH_FAILED || (loadRuntimeMode()==="connected" && isLoginRequired())}
      const width = displaySize?.width > 0 ? displayWidth : small ? 158 : 338
      const wide = family === "systemExtraLarge"
      const height = large && !wide ? blockHeight : displaySize?.height > 0 ? displaySize.height : small ? width : blockHeight
      const primary = panel
      const renderPanel = (panel: NonNullable<ReturnType<typeof labScene>>, nested = false) => {
        const root = nested ? {} : { widgetURL:url, widgetBackground:panel.scene.paper as Color }
        const map = mapImage?.kind === "adaptive" ? (panel.dark ? mapImage.dark : mapImage.light) : mapImage
        if (wide) {
          // 横向超大号按两栏分配空间。没有地图时让主题占满画布，不留空白栏。
          const split = !privacy && !!map
          const panelWidth = split ? Math.min(width*0.62,height*338/158) : width
          const panelHeight = split ? panelWidth*158/338 : height
          return <HStack spacing={0} frame={{width,height}} {...root}>
            <VStack spacing={0} frame={{width:panelWidth,height}} background={panel.scene.paper as Color}>
              <LabBoard resolved={panel} source={sample} width={panelWidth} height={panelHeight}/>
              {split && height-panelHeight>=44 ? <LabReadings resolved={panel} source={sample}/> : null}
            </VStack>
            {split && map ? <ZStack frame={{width:width-panelWidth,height}} clipped>
              <BlendedMap map={map} photo={false} edge={panel.scene.paper as Color}/>
            </ZStack> : null}
          </HStack>
        }
        return (
          <VStack spacing={0} frame={{maxWidth:Infinity,maxHeight:Infinity,alignment:"topLeading"}}
            {...root}>
            <LabBoard resolved={panel} source={sample} width={width} height={height}/>
            {large ? (
              <VStack spacing={0} frame={{maxWidth:Infinity,maxHeight:Infinity}} background={panel.scene.paper as Color}>
                <LabReadings resolved={panel} source={sample}/>
                {!privacy && map ? <LabMapBlend resolved={panel} mapView={<WidgetMapView map={map}/>}/> : (
                  <VStack spacing={6} frame={{maxWidth:Infinity,maxHeight:Infinity}} foregroundStyle={panel.scene.ink as Color}>
                    <Image systemName={privacy?"eye.slash.fill":"map.fill"} font={25}/>
                    <Text font={12}>{privacy?"地图已隐藏":snapshot.location?"地图暂不可用":"位置不可用"}</Text>
                  </VStack>
                )}
              </VStack>
            ):null}
          </VStack>
        )
      }
      if (alternate) {
        const light = primary.dark ? alternate : primary
        const dark = primary.dark ? primary : alternate
        // 系统可在不重新执行脚本的情况下重用时间线。不要在环境回调中读盘或拉取数据。
        present(<ZStack frame={{maxWidth:Infinity,maxHeight:Infinity,alignment:"topLeading"}}
          widgetURL={url} widgetBackground={{light:light.scene.paper as Color,dark:dark.scene.paper as Color}}>
          <EnvironmentValuesReader keys={["colorScheme"]}>
            {({colorScheme}) => renderPanel((colorScheme ?? Device.colorScheme) === "dark" ? dark : light, true)}
          </EnvironmentValuesReader>
        </ZStack>)
      } else present(renderPanel(primary))
      return
    }

    const url = deepLink("overview")
    const style = dashboardStyle({
      settings,
      appearance: APPEARANCE,
      kind: wallpaper ? "photo" : gradient ? "color" : "none",
      failed: WIDGET_REFRESH_FAILED,
      widgetURL: url,
      widgetBackground: wallpaper ? undefined : gradient ?? adaptive(CARD_BG.light, CARD_BG.dark),
    })
    let content
    switch (family) {
      case "systemSmall":
        content = <SmallWidget style={style} snapshot={snapshot} car={car} logo={logo} />
        break
      case "systemMedium":
        content = <MediumWidget style={style} snapshot={snapshot} car={car} logo={logo} privacy={privacy} infoHeight={infoHeight} />
        break
      case "systemLarge":
      case "systemExtraLarge":
        content = (
          <LargeWidget
            style={style}
            snapshot={snapshot}
            car={car} logo={logo}
            privacy={privacy}
          />
        )
        break
      default:
        content = <SmallWidget style={style} snapshot={snapshot} car={car} logo={logo} />
    }

    // 自定义相册壁纸：小/中/大号均铺满整个组件
    if (wallpaper) {
      const baseContent = content
      content = (
        <GeometryReader>
          {(proxy) => {
            const width = proxy.size.width
            const height = proxy.size.height
            return (
              <ZStack frame={{ width, height }} clipped>
                <Image filePath={wallpaper} resizable scaleToFill frame={{ width, height }} clipped />
                <Rectangle fill={`rgba(0,0,0,${dim})` as any} frame={{ width, height }} />
                {baseContent}
              </ZStack>
            )
          }}
        </GeometryReader>
      )
    }

    present(content)
  } catch (error) {
    report?.fault(error)
    if (fallback) {
      try {
        Widget.present(fallback(), { reloadPolicy: { policy:"after", date:new Date(Date.now()+5*60_000) } })
        report?.mark("done", {background:"minimal"})
        return
      } catch {}
    }
    // 连车况也无法读取时保留刷新入口。
    report?.fail(false)
    console.warn("widget render failed")
    try {
      const family = Widget.family
      Widget.present(
        isLockScreenFamily(family)
          ? <LockScreenWidget family={family} url={deepLink("overview")} />
          : <VStack
          alignment="center"
          spacing={6}
          padding={12}
          frame={{ maxWidth: Infinity, maxHeight: Infinity, alignment: "center" }}
          widgetBackground={CARD_BG}
          foregroundStyle="secondaryLabel"
        >
          <Image systemName="car.side.fill" font={30} foregroundStyle={ACCENT} />
          <Text font={11}>打开小助手刷新车况</Text>
        </VStack>,
        { reloadPolicy: { policy: "after", date: new Date(Date.now() + 5 * 60 * 1000) } },
      )
      report?.fail(true)
    } catch {}
  } finally {
    Script.exit()
  }
}

void main()
