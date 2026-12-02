// Пульсовые зоны, распределение интенсивности и аэробная устойчивость.
//
// Секундные ряды лежат на сервере (details.py), сюда приходит выжимка на
// тренировку: секунды на каждом значении пульса (гистограмма) и средние двух
// половин после разминки. Зоны накладываем здесь — поменял границы, файлы
// пересчитывать не надо.
//
//   • Зоны — пять, как на часах (Garmin «% от макс. пульса»): границы берём из
//     последней записи часов; если их нет — 50/60/70/80/90% от максимума,
//     который был в истории (оценка, помечаем).
//   • Распределение — три уровня: лёгкая (Z1–Z2 и ниже), средняя (Z3, «серая
//     зона»), тяжёлая (Z4–Z5). Ориентир для выносливости — около 80% лёгкой.
//   • Aerobic decoupling (Pa:HR, Фрил): эффективность = скорость (или мощность)
//     / пульс; насколько она упала во второй половине. До 5% — аэробная база
//     держит эту длительность. Без надёжной скорости (дорожка с наклоном) —
//     просто дрейф пульса. Интервалы (скорость скачет) в тренд не берём.

import { L } from "../i18n";
import type { Session } from "../types";
import { cardioDiscipline } from "./cardio";
import type { CardioDiscipline } from "./cardio";
import { bucketKey, bucketStarts } from "./period";
import type { AnalyticsPeriod } from "./types";

export interface DecouplingHalf {
  hr: number;
  speed?: number;
  power?: number;
}

export interface DecouplingRaw {
  method: "power" | "pace" | "hr";
  durationSec: number;
  warmupSec: number;
  gps: boolean;
  cv?: number | null;
  first: DecouplingHalf;
  second: DecouplingHalf;
}

export interface IntensityItem {
  source: string;
  id: string;
  startedAt?: string | null;
  hrHist?: Record<string, number>;
  zoneSec?: (number | null)[];
  zoneBounds?: (number | null)[] | null;
  watchBounds?: (number | null)[] | null;
  decoupling?: DecouplingRaw;
  /** Лучшее среднее за окно активного времени: { pow | speed | hr: { "60": значение, … } }, секунды — ключи. */
  best?: Partial<Record<"pow" | "speed" | "hr", Record<string, number>>>;
  sport?: string;
}

export interface IntensityIndex {
  items: IntensityItem[];
  watchBounds: (number | null)[] | null;
}

/** Нижние границы Z1…Z5, уд/мин. */
export interface ZoneScheme {
  floors: [number, number, number, number, number];
  origin: "watch" | "estimated";
  maxHr: number | null;
}

const PCT = [0.5, 0.6, 0.7, 0.8, 0.9];

/**
 * Границы из FIT (hr_zone_high_boundary). Garmin пишет шесть чисел — верх
 * зоны 0 (это и есть низ Z1) … верх Z5 (= макс. пульс). Пять — верх Z1…Z5.
 */
export function schemeFromWatch(bounds: (number | null)[] | null | undefined): ZoneScheme | null {
  const b = (bounds ?? []).filter((x): x is number => typeof x === "number" && x > 0);
  if (b.length >= 6) return { floors: [b[0], b[1], b[2], b[3], b[4]], origin: "watch", maxHr: b[5] };
  if (b.length === 5) {
    const max = b[4];
    return { floors: [Math.round(max * PCT[0]), b[0], b[1], b[2], b[3]], origin: "watch", maxHr: max };
  }
  return null;
}

/** Максимум из истории: самый высокий пульс, на котором провели хотя бы 10 с. */
export function observedMaxHr(items: IntensityItem[]): number | null {
  let max = 0;
  for (const it of items) {
    for (const [k, v] of Object.entries(it.hrHist ?? {})) {
      const hr = Number(k);
      if (v >= 10 && hr > max) max = hr;
    }
  }
  return max >= 120 ? max : null;
}

export function zoneScheme(idx: IntensityIndex): ZoneScheme | null {
  const w = schemeFromWatch(idx.watchBounds);
  if (w) return w;
  const max = observedMaxHr(idx.items);
  if (!max) return null;
  const f = PCT.map((p) => Math.round(max * p)) as ZoneScheme["floors"];
  return { floors: f, origin: "estimated", maxHr: max };
}

/**
 * Секунды по зонам: [ниже Z1, Z1, Z2, Z3, Z4, Z5]. Свои зоны записи (у Garmin
 * они по виду спорта — велосипед ниже бега) главнее общих, как на самих часах.
 */
export function zoneSeconds(it: IntensityItem, common: ZoneScheme): number[] {
  const scheme = schemeFromWatch(it.watchBounds) ?? common;
  const out = [0, 0, 0, 0, 0, 0];
  if (it.hrHist) {
    for (const [k, v] of Object.entries(it.hrHist)) {
      const hr = Number(k);
      let z = 0;
      for (let i = 4; i >= 0; i--) {
        if (hr >= scheme.floors[i]) {
          z = i + 1;
          break;
        }
      }
      out[z] += v;
    }
    return out;
  }
  // Рядов нет — готовые секунды часов: шесть (с зоной 0) или пять (Z1…Z5).
  const zs = (it.zoneSec ?? []).map((v) => v ?? 0);
  if (zs.length >= 6) zs.slice(0, 6).forEach((v, i) => (out[i] += v));
  else if (zs.length === 5) zs.forEach((v, i) => (out[i + 1] += v));
  return out;
}

export type IntensityTier = "low" | "mid" | "high";
export const INTENSITY_TIERS: IntensityTier[] = ["low", "mid", "high"];
export const INTENSITY_TIER_LABELS: Record<IntensityTier, string> = {
  get low() { return L("Лёгкая", "Easy"); },
  get mid() { return L("Средняя", "Moderate"); },
  get high() { return L("Тяжёлая", "Hard"); },
};

function tiers(z: number[]): Record<IntensityTier, number> {
  return { low: z[0] + z[1] + z[2], mid: z[3], high: z[4] + z[5] };
}

/** Тренировка → выжимка по источнику. */
export function indexBySource(idx: IntensityIndex): Map<string, IntensityItem> {
  return new Map(idx.items.map((it) => [`${it.source}:${it.id}`, it]));
}

function itemOf(s: Session, by: Map<string, IntensityItem>): IntensityItem | undefined {
  return s.source ? by.get(`${s.source.provider}:${s.source.externalId}`) : undefined;
}

export type IntensityScope = "cardio" | "all";

export interface IntensityDistribution {
  hasData: boolean;
  scheme: ZoneScheme | null;
  sessions: number;
  totalSec: number;
  /** Секунды по зонам [ниже Z1, Z1…Z5] за период. */
  zones: number[];
  tiers: Record<IntensityTier, number>;
  /** Доли 0–1. */
  share: Record<IntensityTier, number>;
  buckets: string[];
  /** Минуты по корзинам периода. */
  series: Record<IntensityTier, number[]>;
  verdict: "polarized" | "grey" | "easy" | "hard" | "balanced" | "none";
}

export function intensityDistribution(
  idx: IntensityIndex,
  sessions: Session[],
  period: AnalyticsPeriod,
  scope: IntensityScope = "cardio",
): IntensityDistribution {
  const scheme = zoneScheme(idx);
  const buckets = bucketStarts(period);
  const pos = new Map(buckets.map((b, i) => [b, i]));
  const series: Record<IntensityTier, number[]> = { low: buckets.map(() => 0), mid: buckets.map(() => 0), high: buckets.map(() => 0) };
  const zones = [0, 0, 0, 0, 0, 0];
  let count = 0;
  const by = indexBySource(idx);
  if (scheme) {
    for (const s of sessions) {
      if (s.date < period.startDate || s.date > period.endDate) continue;
      if (scope === "cardio" && s.kind !== "cardio") continue;
      const it = itemOf(s, by);
      if (!it) continue;
      const z = zoneSeconds(it, scheme);
      const sum = z.reduce((a, b) => a + b, 0);
      if (sum < 60) continue;
      count++;
      z.forEach((v, i) => (zones[i] += v));
      const t = tiers(z);
      const b = pos.get(bucketKey(s.date, period.aggregation));
      if (b != null) for (const k of INTENSITY_TIERS) series[k][b] += t[k] / 60;
    }
  }
  const total = zones.reduce((a, b) => a + b, 0);
  const tt = tiers(zones);
  const share = {
    low: total ? tt.low / total : 0,
    mid: total ? tt.mid / total : 0,
    high: total ? tt.high / total : 0,
  };
  let verdict: IntensityDistribution["verdict"] = "none";
  if (total >= 20 * 60) {
    if (share.mid >= 0.25) verdict = "grey";
    else if (share.high >= 0.3) verdict = "hard";
    else if (share.low >= 0.75 && share.high >= 0.05) verdict = "polarized";
    else if (share.low >= 0.9) verdict = "easy";
    else verdict = "balanced";
  }
  return { hasData: count > 0 && total > 0, scheme, sessions: count, totalSec: total, zones, tiers: tt, share, buckets, series, verdict };
}

export function intensitySummary(d: IntensityDistribution): string {
  const low = Math.round(d.share.low * 100);
  switch (d.verdict) {
    case "polarized":
      return L(`${low}% времени — в лёгкой зоне, есть и тяжёлая работа. Близко к схеме 80/20.`, `${low}% of time is easy, with some hard work too. Close to 80/20.`);
    case "easy":
      return L(`Почти всё легко (${low}%). Для базы хорошо; для скорости хватит одной интенсивной тренировки в неделю.`, `Almost all easy (${low}%). Good for base; one hard session a week is enough for speed.`);
    case "grey":
      return L(`Много «серой зоны» Z3 (${Math.round(d.share.mid * 100)}%): уже не отдых, ещё не стимул. Лёгкие делай легче, тяжёлые — тяжелее.`, `Lots of Z3 "grey zone" (${Math.round(d.share.mid * 100)}%): too hard to recover, too easy to adapt. Make easy easier, hard harder.`);
    case "hard":
      return L(`Тяжёлой работы много (${Math.round(d.share.high * 100)}%). Следи за сном и HRV.`, `A lot of hard work (${Math.round(d.share.high * 100)}%). Watch your sleep and HRV.`);
    case "balanced":
      return L(`Лёгкой — ${low}%. Для выносливости ориентир — около 80%.`, `${low}% easy. For endurance, aim for about 80%.`);
    default:
      return L("Нужно хотя бы 20 минут тренировок с пульсом с часов.", "Needs at least 20 minutes of sessions with watch heart rate.");
  }
}

// ───────────── Aerobic decoupling ─────────────

export interface Decoupling {
  /** Процент: плюс — вторая половина хуже (эффективность упала / пульс вырос). */
  pct: number;
  method: DecouplingRaw["method"];
  durationSec: number;
  /** Нагрузка ровная (не интервалы) — можно сравнивать. */
  steady: boolean;
  first: DecouplingHalf;
  second: DecouplingHalf;
}

const STEADY_CV = 0.15;

export function decoupling(raw: DecouplingRaw | null | undefined): Decoupling | null {
  if (!raw?.first?.hr || !raw.second?.hr) return null;
  const { first: a, second: b } = raw;
  let pct: number | null = null;
  if (raw.method === "power" && a.power && b.power) {
    const e1 = a.power / a.hr;
    pct = ((e1 - b.power / b.hr) / e1) * 100;
  } else if (raw.method === "pace" && a.speed && b.speed) {
    const e1 = a.speed / a.hr;
    pct = ((e1 - b.speed / b.hr) / e1) * 100;
  } else if (raw.method === "hr") {
    pct = (b.hr / a.hr - 1) * 100;
  }
  // Больше 25% в любую сторону — сбой датчика (пульс с запястья на дорожке), а не физиология.
  if (pct == null || !Number.isFinite(pct) || Math.abs(pct) > 25) return null;
  const steady = raw.method === "hr" ? true : raw.cv == null || raw.cv <= STEADY_CV;
  return { pct, method: raw.method, durationSec: raw.durationSec, steady, first: a, second: b };
}

export type DecouplingGrade = "good" | "ok" | "high";
export function decouplingGrade(pct: number): DecouplingGrade {
  return pct < 5 ? "good" : pct < 10 ? "ok" : "high";
}

export function decouplingText(d: Decoupling): string {
  const g = decouplingGrade(d.pct);
  const what = d.method === "hr" ? L("Пульс к концу вырос", "Heart rate drifted up") : L("Эффективность к концу упала", "Efficiency dropped");
  const v = `${Math.abs(d.pct).toFixed(1).replace(".", L(",", "."))}%`;
  if (d.pct <= 0) return L(`Вторая половина не хуже первой (${v}) — длительность даётся спокойно.`, `Second half as good as the first (${v}) — this duration is comfortable.`);
  if (g === "good") return L(`${what} на ${v} — меньше 5%, аэробная база держит.`, `${what} by ${v} — under 5%, aerobic base holds.`);
  if (g === "ok") return L(`${what} на ${v}. 5–10% — база есть, но эта длительность на пределе.`, `${what} by ${v}. 5–10% — decent base, but near your limit for this duration.`);
  return L(`${what} на ${v} — больше 10%: темп высоковат для этой длительности, или жара, усталость, мало воды.`, `${what} by ${v} — over 10%: pace too high for the duration, or heat, fatigue, dehydration.`);
}

export interface DecouplingPoint {
  sessionId: string;
  date: string;
  title: string | null;
  d: Decoupling;
}

export interface DecouplingTrend {
  points: DecouplingPoint[];
  /** Медиана последних (до 5) ровных тренировок. */
  recent: number | null;
  /** Медиана предыдущих (до 5) — для сравнения. */
  earlier: number | null;
  method: DecouplingRaw["method"] | null;
}

function median(v: number[]): number | null {
  if (!v.length) return null;
  const s = [...v].sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}

/** Дрейф по тренировкам дисциплины от 30 минут, по всей истории. */
export function decouplingTrend(idx: IntensityIndex, sessions: Session[], discipline: CardioDiscipline): DecouplingTrend {
  const by = indexBySource(idx);
  const points: DecouplingPoint[] = [];
  for (const s of sessions) {
    if (cardioDiscipline(s) !== discipline) continue;
    const d = decoupling(itemOf(s, by)?.decoupling);
    if (!d) continue;
    points.push({ sessionId: s.id, date: s.date, title: s.title ?? null, d });
  }
  points.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
  // Сравниваем одним способом — самым частым среди ровных.
  const steady = points.filter((p) => p.d.steady);
  const counts = new Map<string, number>();
  for (const p of steady) counts.set(p.d.method, (counts.get(p.d.method) ?? 0) + 1);
  const method = ([...counts.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? null) as DecouplingTrend["method"];
  const same = steady.filter((p) => p.d.method === method).map((p) => p.d.pct);
  const recent = median(same.slice(-5));
  const earlier = same.length >= 6 ? median(same.slice(-10, -5)) : null;
  return { points, recent, earlier, method };
}
