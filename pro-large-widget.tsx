// Pro 大号双栏组件：桌面组件（widget.tsx）与 App 内实时预览（widget-preview-page.tsx）共用同一套实现
import {
  type Color,
  type DynamicImageSource,
  GeometryReader,
  HStack,
  Image,
  Rectangle,
  Spacer,
  SVG,
  Text,
  VStack,
  ZStack,
} from "scripting"
import type { FuelDisplayMode, MaintenanceService, TireState, VehicleSnapshot, WidgetAppearance } from "./domain"
import type { HolidayId } from "./holiday-calendar"
import { HOLIDAYS } from "./holiday-themes"
import { meterSVG } from "./holiday-meter"
import { BrandLogo } from "./brand-logo"
import { batteryPercentOf, displaySafety, doorWindowStatus, formatSyncTime, fuelPercentOf, lockInfo, primaryEnergyPercent } from "./formatters"
import { wallpaperGradient } from "./wallpaper"
import type { dashboardStyle } from "./widget-dashboard"
import type { labScene } from "./lab-board"

function adaptiveVal<T>(appearance: WidgetAppearance, light: T, dark: T): T | DynamicImageSource<T> {
  return appearance === "system" ? { light, dark } : appearance === "dark" ? dark : light
}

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

function formatCompactAddress(raw?: string): string {
  if (!raw) return "位置不可用"
  const text = raw.trim()
  if (text.length <= 14) return text
  // 超长地址自动精简前面的「XX省XX市」或直辖市前缀，单行完整保留区/街道/地标
  const stripped = text
    .replace(/^[\u4e00-\u9fa5]{2,6}(?:省|自治区)(?:\s*[·•]\s*)?[\u4e00-\u9fa5]{2,8}(?:市|自治州|地区|盟)(?:\s*[·•]\s*)?/, "")
    .replace(/^[\u4e00-\u9fa5]{2,6}(?:省|市)(?:\s*[·•]\s*)?/, "")
    .trim()
  return stripped.length >= 4 ? stripped : text
}

function largeFuelText(snapshot: VehicleSnapshot, mode: FuelDisplayMode = "both"): string {
  const e = snapshot.energy
  const pctValue = e.type === "electric" ? batteryPercentOf(snapshot)
    : e.type === "fuel" ? fuelPercentOf(snapshot)
    : primaryEnergyPercent(snapshot)
  const pct = pctValue != null ? `${Math.round(pctValue)}%` : ""
  const liters = e.remainingLiters != null ? `${Math.round(e.remainingLiters)}L` : ""
  if (e.type === "electric") return pct || "—"
  if (mode === "percent") return pct || liters || "—"
  if (mode === "liters") return liters || pct || "—"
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

const CBS_ORDER: Record<string, number> = {
  OIL: 1,
  ENGINE_OIL: 1,
  ENGINEOIL: 1,
  BRAKE_FLUID: 2,
  BRAKEFLUID: 2,
  VEHICLE_CHECK: 3,
  VEHICLECHECK: 3,
  STATUTORY_EXHAUST_INSPECTION: 4,
  EXHAUST_INSPECTION: 4,
  VEHICLE_TUV: 5,
  STATUTORY_INSPECTION: 5,
}

function formatCbsService(item: MaintenanceService): {
  key: string; name: string; icon: string; detail: string; level: "ok" | "warn" | "danger"; order: number
} {
  const key = (item.type || "").trim().toUpperCase()
  const rawName = (item.name || "").trim()
  let meta = CBS_META[key]
  let order = CBS_ORDER[key] ?? 99
  if (!meta) {
    if (key.includes("OIL") || rawName.includes("机油")) {
      meta = { name: "发动机机油", icon: "drop.fill" }; order = 1
    } else if (key.includes("BRAKE_FLUID") || rawName.includes("制动液")) {
      meta = { name: "制动液", icon: "exclamationmark.brakesignal" }; order = 2
    } else if (key.includes("VEHICLE_CHECK") || rawName.includes("车辆检查")) {
      meta = { name: "车辆检查", icon: "wrench.and.screwdriver" }; order = 3
    } else if (key.includes("EXHAUST") || key.includes("EMISSION") || rawName.includes("排气") || rawName.includes("排放")) {
      meta = { name: "排放检测", icon: "wind" }; order = 4
    } else {
      meta = { name: rawName || key || "保养项目", icon: "wrench.adjustable" }
    }
  }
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
  return { key, name: meta.name, icon: meta.icon, detail, level, order }
}

function HolidayEnergyBar({ id, snapshot, accentColor, appearance, fuelMode, width = 156 }: {
  id: HolidayId; snapshot: VehicleSnapshot; accentColor: any; appearance: WidgetAppearance; fuelMode?: FuelDisplayMode; width?: number
}) {
  const pct = primaryEnergyPercent(snapshot)
  const energy = pct == null ? undefined : Math.round(pct)
  const night = meterSVG(id, energy)
  const code = night ? adaptiveVal(appearance, meterSVG(id, energy, true), night) : ""
  const range = snapshot.energy.rangeKm
  const isElec = snapshot.energy.type !== "fuel" && batteryPercentOf(snapshot) != null
  const icon = isElec ? "bolt.fill" : (snapshot.energy.type === "electric" ? "bolt.fill" : "fuelpump.fill")
  return (
    <VStack alignment="leading" spacing={0} frame={{ width, alignment: "leading" }}>
      <HStack spacing={3} frame={{ width }}>
        <HStack alignment="firstTextBaseline" spacing={2}>
          <Text font={14} fontWeight="bold" lineLimit={1} minScaleFactor={0.7}>{range ?? "—"}</Text>
          <Text font={10}>km</Text>
        </HStack>
        <Spacer minLength={0} />
        <Image systemName={icon} font={10} foregroundStyle={accentColor} />
        <Text font={12} fontWeight="semibold" minScaleFactor={0.58} lineLimit={1}>
          {largeFuelText(snapshot, fuelMode)}
        </Text>
      </HStack>
      {code ? (
        <SVG code={code} renderingMode="original" widgetAccentedRenderingMode="fullColor" resizable
          frame={{ width, height: 13 }} />
      ) : null}
    </VStack>
  )
}

export interface ProLargeWidgetProps {
  style: ReturnType<typeof dashboardStyle>
  snapshot: VehicleSnapshot
  car: UIImage | null
  logo: UIImage | null
  privacy: boolean
  appearance?: WidgetAppearance
  holiday?: HolidayId | null
  showGreeting?: boolean
  themePanel?: NonNullable<ReturnType<typeof labScene>> | null
  builtInHolidayImg?: UIImage | DynamicImageSource<UIImage> | null
  customPhoto?: UIImage | null
  customPhotoDim?: number
  nested?: boolean
}

export function ProLargeWidget({
  style,
  snapshot,
  car,
  logo,
  privacy,
  appearance = "system",
  holiday = null,
  showGreeting = false,
  themePanel = null,
  builtInHolidayImg = null,
  customPhoto = null,
  customPhotoDim = 0.35,
  nested = false,
}: ProLargeWidgetProps) {
  const settings = style.settings
  const hasShopTheme = !!themePanel
  const builtInHoliday = !hasShopTheme && holiday ? HOLIDAYS[holiday] : null
  const hasTheme = hasShopTheme || !!builtInHoliday
  const darkTheme = themePanel?.dark ?? false
  const labelColor: any = hasShopTheme
    ? (themePanel!.scene.ink as Color)
    : builtInHoliday ? adaptiveVal(appearance, "#112339", "#FFFFFF") : style.darkColor("label")
  const secColor: any = hasShopTheme
    ? (darkTheme ? "rgba(255,255,255,0.78)" : "rgba(17,35,57,0.68)")
    : builtInHoliday ? adaptiveVal(appearance, "#405368", "rgba(255,255,255,0.78)") : style.darkColor("secondaryLabel")
  const terColor: any = hasShopTheme
    ? (darkTheme ? "rgba(255,255,255,0.58)" : "rgba(17,35,57,0.5)")
    : builtInHoliday ? adaptiveVal(appearance, "#526277", "rgba(255,255,255,0.65)") : style.darkColor("tertiaryLabel")
  const accentColor: any = hasShopTheme
    ? (themePanel!.scene.accent as Color)
    : builtInHoliday ? adaptiveVal<Color>(appearance, builtInHoliday.dayAccent as Color, builtInHoliday.accent as Color) : style.widgetAccent()
  const pillBg: any = hasShopTheme
    ? (darkTheme ? "rgba(4,19,38,0.68)" : "rgba(255,255,255,0.85)")
    : builtInHoliday ? adaptiveVal<Color>(appearance, "rgba(255,255,255,0.85)", "rgba(4,19,38,0.68)") : undefined
  const okColor: any = hasShopTheme
    ? (darkTheme ? "#61EEA8" : "#006642")
    : builtInHoliday ? adaptiveVal<Color>(appearance, "#006642", "#61EEA8") : "#30D158"
  const warnColor: any = hasShopTheme
    ? (darkTheme ? "#FF9F0A" : "#99460C")
    : builtInHoliday ? adaptiveVal<Color>(appearance, "#99460C", "#FF9F0A") : "#FF9F0A"
  const dangerColor: any = hasShopTheme
    ? (darkTheme ? "#FF776C" : "#B22431")
    : builtInHoliday ? adaptiveVal<Color>(appearance, "#B22431", "#FF776C") : "#FF453A"
  const unknownColor: any = hasShopTheme
    ? (darkTheme ? "#C5CAD2" : "#526277")
    : builtInHoliday ? adaptiveVal<Color>(appearance, "#526277", "#C5CAD2") : "#8E8E93"
  const driveColor: any = hasShopTheme
    ? (darkTheme ? "#65C9FF" : "#035CA4")
    : builtInHoliday ? adaptiveVal<Color>(appearance, "#035CA4", "#65C9FF") : "#0A84FF"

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

  // 车辆全部状态正常（锁车/门窗/天窗/后备箱/引擎盖/胎压/告警均正常）时在车图背景展示 ALL GOOD 水印
  const safety = displaySafety(snapshot, settings.refreshIntervalMinutes ?? 30, style.failed)
  const showAllGood = safety.safe

  const isElec = snapshot.energy.type === "electric"
  const fallbackUnit = isElec ? "kWh/100km" : "L/100km"
  const consIcon = isElec ? "bolt.fill" : "flame.fill"
  const energyIconName = isElec ? "bolt.fill" : "fuelpump.fill"
  const recentCons = formatCompactConsumption(
    snapshot.energy.consumptionLastTrip ?? snapshot.energy.consumption ?? snapshot.energy.consumptionMonthly,
    fallbackUnit,
  )
  // 右侧顶部：底盘 / 车机系统信息（如 底盘:U12 车机:ID8）
  const chassisParts: string[] = []
  if (snapshot.identity.bodyCode) chassisParts.push(`底盘:${snapshot.identity.bodyCode}`)
  if (snapshot.identity.hmiVersion) chassisParts.push(`车机:${snapshot.identity.hmiVersion}`)
  const chassisLine = chassisParts.join(" ")
  const maxCbsItems = chassisLine ? 4 : 5

  // 固定优先展示：机油 → 制动液 → 车辆检查 → 排放检测；
  // 轮胎保养等其他项仅在状态异常（warn/danger）时自动顶上来提醒，正常时不占位置
  const allServices = (snapshot.maintenance ?? []).map(formatCbsService)
  const alertExtras = allServices.filter(s => s.order > 4 && s.level !== "ok")
  const coreServices = allServices.filter(s => s.order <= 4).sort((a, b) => a.order - b.order)
  const fallbackExtras = allServices.filter(s => s.order > 4 && s.level === "ok").sort((a, b) => a.order - b.order)
  const services = [...alertExtras, ...coreServices, ...fallbackExtras].slice(0, maxCbsItems)
  const syncLabel = formatSyncTime(snapshot.fetchedAt) || "更新时间未知"
  const greetingText = holiday && showGreeting ? HOLIDAYS[holiday]?.greeting : null
  const midHeight = holiday ? 142 : (hasShopTheme ? 134 : 124)
  const carMaxHeight = holiday ? 152 : (hasShopTheme ? 158 : 168)
  const onDark: boolean | "system" = hasShopTheme ? darkTheme : style.onDarkSurface()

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

  const hasBgImage = !!(themePanel?.path || builtInHolidayImg || customPhoto)
  // 复杂背景（节日壁纸 / 商店主题图 / 自定义相册壁纸）文字贴边细阴影，提升可读性，纯色背景保持零阴影
  const edgeShadow = hasBgImage
    ? {
        color: (hasShopTheme
          ? (darkTheme ? "rgba(0,0,0,0.72)" : "rgba(255,255,255,0.82)")
          : customPhoto
            ? "rgba(0,0,0,0.72)"
            : adaptiveVal(appearance, "rgba(255,255,255,0.82)", "rgba(0,0,0,0.72)")) as any,
        radius: 1.5,
        x: 0,
        y: 0.5,
      }
    : undefined
  const rootProps = nested ? {} : {
    widgetURL: style.widgetURL,
    widgetBackground: hasBgImage
      ? undefined
      : hasShopTheme
        ? (themePanel!.scene.paper as Color)
        : builtInHoliday
          ? adaptiveVal(
              appearance,
              wallpaperGradient(builtInHoliday.dayBase, builtInHoliday.dayGlow),
              wallpaperGradient(builtInHoliday.base, builtInHoliday.glow),
            )
          : style.widgetBackground,
  }

  const inner = (
    <VStack
      alignment="leading"
      spacing={5}
      padding={12}
      frame={{ maxWidth: Infinity, maxHeight: Infinity, alignment: "topLeading" }}
      {...(hasBgImage ? {} : rootProps)}
      foregroundStyle={labelColor}
    >
      {/* 顶部独占一行：车辆名称 + 节日问候 + 车牌 + 锁车 + 品牌标 */}
      <HStack spacing={6} frame={{ maxWidth: Infinity, alignment: "leading" }} shadow={edgeShadow}>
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
        <VStack alignment="leading" spacing={0} frame={{ maxWidth: Infinity, height: midHeight, alignment: "topLeading" }} shadow={edgeShadow}>
          {holiday ? (
            <>
              <HolidayEnergyBar id={holiday} snapshot={snapshot} accentColor={accentColor} appearance={appearance} fuelMode={settings.fuelDisplayMode} width={156} />
              <Spacer minLength={1} />
              <HStack spacing={6}>
                {metricCell("gauge.with.dots.needle.67percent", snapshot.mileageKm != null ? `${snapshot.mileageKm.toLocaleString()}` : "—", "km")}
                {metricCell(consIcon, recentCons)}
              </HStack>
            </>
          ) : (
            <>
              <HStack spacing={6}>
                {metricCell("gauge.with.dots.needle.67percent", snapshot.mileageKm != null ? `${snapshot.mileageKm.toLocaleString()}` : "—", "km")}
                {metricCell("map", snapshot.energy.rangeKm != null ? `${snapshot.energy.rangeKm}` : "—", "km")}
              </HStack>
              <Spacer minLength={1} />
              <HStack spacing={6}>
                {metricCell(energyIconName, largeFuelText(snapshot, settings.fuelDisplayMode))}
                {metricCell(consIcon, recentCons)}
              </HStack>
            </>
          )}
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
          <HStack spacing={3} frame={{ maxWidth: Infinity, alignment: "leading" }}>
            <Image systemName="location.fill" font={9} foregroundStyle={secColor} />
            <Text font={9} foregroundStyle={secColor} lineLimit={1} minScaleFactor={0.78}>
              {privacy ? "位置已隐藏" : formatCompactAddress(snapshot.location?.address)}
            </Text>
          </HStack>
        </VStack>

        {/* 右栏（152pt / ~48%）：底盘/车机 + CBS 保养（固定紧凑间距直排，无 Fragment/Spacer 避免被 SwiftUI 折叠） */}
        <VStack
          alignment="leading"
          spacing={hasTheme ? 2.5 : 3.5}
          padding={hasTheme ? 5 : 0}
          background={hasTheme ? pillBg : "clear"}
          clipShape={{ type: "rect", cornerRadius: 8 }}
          frame={{ width: 152, height: midHeight, alignment: "topLeading" }}
        >
          {chassisLine ? (
            <HStack spacing={3} frame={{ maxWidth: Infinity, alignment: "leading" }}>
              <Image systemName="info.circle" font={9.5} foregroundStyle={secColor} frame={{ width: 16 }} />
              <Text font={9.5} fontWeight="semibold" lineLimit={1} minScaleFactor={0.75}>{chassisLine}</Text>
              <Spacer minLength={0} />
            </HStack>
          ) : null}
          {services.length > 0 ? (
            services.map((svc, idx) => {
              const stIcon = svc.level === "ok" ? "checkmark.circle" : (svc.level === "warn" ? "exclamationmark.circle" : "xmark.circle")
              const stColor = svc.level === "ok" ? okColor : (svc.level === "warn" ? warnColor : dangerColor)
              return (
                <HStack key={`cbs-${svc.key}-${idx}`} spacing={3} frame={{ maxWidth: Infinity, alignment: "leading" }}>
                  <Image systemName={svc.icon} font={9.5} foregroundStyle={secColor} frame={{ width: 16 }} />
                  <VStack alignment="leading" spacing={0}>
                    <Text font={9.5} fontWeight="semibold" lineLimit={1} minScaleFactor={0.8}>{svc.name}</Text>
                    <Text font={7.5} foregroundStyle={secColor} lineLimit={1} minScaleFactor={0.65}>{svc.detail}</Text>
                  </VStack>
                  <Spacer minLength={0} />
                  <Image systemName={stIcon} font={11} foregroundStyle={stColor} />
                </HStack>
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

      {/* 底部整行：车辆大图 + 车况全正常时背景海报级 ALL GOOD（上移错位，清晰露出 GOO，仅 D 轻藏车窗后） */}
      <ZStack frame={{ maxWidth: Infinity, maxHeight: carMaxHeight }}>
        {showAllGood ? (
          <VStack
            alignment="leading"
            spacing={-10}
            offset={{ x: 0, y: -10 }}
            frame={{ maxWidth: Infinity, maxHeight: Infinity, alignment: "topLeading" }}
          >
            <Text font={46} fontWeight="heavy" foregroundStyle={labelColor} opacity={hasTheme ? 0.94 : 1} lineLimit={1}>ALL</Text>
            <Text font={46} fontWeight="heavy" foregroundStyle={labelColor} opacity={hasTheme ? 0.94 : 1} lineLimit={1}>GOOD</Text>
          </VStack>
        ) : null}
        <VStack alignment="center" spacing={0} padding={{ top: 14, leading: 14 }} frame={{ maxWidth: Infinity, maxHeight: carMaxHeight, alignment: "bottom" }}>
          {car ? (
            <Image image={car} renderingMode="original" widgetAccentedRenderingMode="fullColor"
              resizable scaleToFit frame={{ maxWidth: Infinity, maxHeight: carMaxHeight - 14 }} />
          ) : (
            <Image systemName="car.side.fill" font={46} foregroundStyle={accentColor} />
          )}
        </VStack>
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
  if (builtInHolidayImg) {
    return (
      <GeometryReader>
        {({ size: { width, height } }) => (
          <ZStack frame={{ width, height }} clipped {...rootProps}>
            <Image image={builtInHolidayImg} widgetAccentedRenderingMode="fullColor" resizable scaleToFill frame={{ width, height }} clipped />
            {inner}
          </ZStack>
        )}
      </GeometryReader>
    )
  }
  if (customPhoto) {
    return (
      <GeometryReader>
        {({ size: { width, height } }) => (
          <ZStack frame={{ width, height }} clipped {...rootProps}>
            <Image image={customPhoto} resizable scaleToFill frame={{ width, height }} clipped />
            <Rectangle fill={`rgba(0,0,0,${customPhotoDim})` as any} frame={{ width, height }} />
            {inner}
          </ZStack>
        )}
      </GeometryReader>
    )
  }
  return inner
}
