// Прогресс в кардио по дисциплинам: бег / ходьба / велосипед / плавание.
//
// Раньше «Прогресс» был только про силовые. Здесь — свой разрез на каждую
// дисциплину, потому что сравнивать бег с ходьбой бессмысленно:
//   • объём: сколько тренировок, километров и минут — к прошлому периоду;
//   • скорость: общий темп/скорость = вся дистанция / всё время (а не среднее
//     средних — короткая пробежка не перевешивает длинную);
//   • аэробная эффективность (efficiency factor): метров за один удар сердца =
//     скорость (м/мин) / средний пульс. Растёт — та же скорость даётся легче.
//     Считаем только по тренировкам с пульсом, дистанцией и ≥10 мин;
//   • рекорды за всю историю: самая длинная, самая долгая, самая быстрая.
// Виды: бег = улица + дорожка, ходьба = дорожка + «Прогулка»/«Поход» (уличная
// ходьба приходит с часов своим видом), вело — велосипед. Эллипс, степпер и
// HIIT без дистанции в дисциплины не входят.

import { L } from "../i18n";
import { segmentTotals, sessionAvgHr, sessionDurationSec } from "../types";
import type { CardioKind, Session } from "../types";
import { slopeOf } from "./capacities";
import { bucketKey, bucketStarts } from "./period";
import type { AnalyticsPeriod, Confidence } from "./types";

export type CardioDiscipline = "run" | "walk" | "bike" | "swim";
export const CARDIO_DISCIPLINES: CardioDiscipline[] = ["run", "walk", "bike", "swim"];

export const DISCIPLINE_LABELS: Record<CardioDiscipline, string> = {
  get run() { return L("Бег", "Running"); },
  get walk() { return L("Ходьба", "Walking"); },
  get bike() { return L("Вело", "Cycling"); },
  get swim() { return L("Плавание", "Swimming"); },
};

/** Вид для форматирования темпа/дистанции (плавание — на 100 м и в метрах). */
export const DISCIPLINE_KIND: Record<CardioDiscipline, CardioKind> = {
  run: "run",
  walk: "treadmill",
  bike: "bike",
  swim: "swim",
};

/** Минимальная дистанция для рекорда скорости — чтобы 200 м не были «лучшим темпом». */
const MIN_RECORD_M: Record<CardioDiscipline, number> = { run: 1000, walk: 1000, bike: 5000, swim: 200 };
const MIN_EF_SEC = 10 * 60;

/** Дисциплина кардио-тренировки; null — не кардио или вид без дистанции. */
export function cardioDiscipline(s: Session): CardioDiscipline | null {
  if (s.kind !== "cardio") return null;
  switch (s.cardioKind) {
    case "run":
    case "treadmill_run":
      return "run";
    case "treadmill":
      return "walk";
    case "bike":
      return "bike";
    case "swim":
      return "swim";
    case "elliptical":
    case "stairs":
    case "hiit":
      return null;
  }
  const name = (s.customKind ?? "").toLowerCase();
  if (!name) return null;
  if (/бег|run|jog/.test(name)) return "run";
  if (/ходьб|прогул|поход|walk|hik/.test(name)) return "walk";
  if (/вело|bike|cycl|ride/.test(name)) return "bike";
  if (/плав|swim/.test(name)) return "swim";
  return null;
}

/** Ходьба на дорожке (а не на улице). */
export function isIndoor(s: Session): boolean {
  return s.cardioKind === "treadmill" || s.cardioKind === "treadmill_run";
}

export interface CardioNumbers {
  distanceM: number | null;
  durationSec: number | null;
  avgHr: number | null;
}

/** Дистанция, время и пульс тренировки: из формы, из интервалов или из таймера. */
export function cardioNumbers(s: Session): CardioNumbers {
  const seg = segmentTotals(s.cardio?.segments);
  const distanceM = s.cardio?.distanceM || seg.distanceM || null;
  const durationSec = s.cardio?.durationSec || sessionDurationSec(s) || seg.durationSec || null;
  return { distanceM, durationSec, avgHr: sessionAvgHr(s) };
}

export type CardioMetric = "count" | "distance" | "duration" | "speed";

export interface CardioTrend {
  /** Ряд по тренировкам в хронологическом порядке. */
  series: number[];
  direction: "up" | "flat" | "down" | "none";
  /** Изменение по линии тренда от первой к последней тренировке, %. Плюс = лучше. */
  deltaPercent: number | null;
  latest: number | null;
  confidence: Confidence;
}

export interface CardioRecord {
  value: number;
  date: string;
  /** Поставлен в выбранном периоде. */
  inPeriod: boolean;
}

export interface CardioProgress {
  discipline: CardioDiscipline;
  hasData: boolean;
  count: number;
  prevCount: number;
  distanceM: number;
  prevDistanceM: number;
  durationSec: number;
  prevDurationSec: number;
  /** м/с: вся дистанция / всё время по тренировкам, где есть и то и другое. */
  speed: number | null;
  prevSpeed: number | null;
  /** Средний пульс, взвешенный по времени. */
  avgHr: number | null;
  /** Сколько тренировок на дорожке (для бега и ходьбы). */
  indoor: number;
  buckets: string[];
  series: Record<CardioMetric, (number | null)[]>;
  speedTrend: CardioTrend;
  efficiency: CardioTrend;
  records: {
    distance: CardioRecord | null;
    duration: CardioRecord | null;
    speed: CardioRecord | null;
  };
}

function totals(list: Session[]) {
  let distanceM = 0;
  let durationSec = 0;
  let pairedM = 0;
  let pairedSec = 0;
  let hrSec = 0;
  let hrSum = 0;
  for (const s of list) {
    const n = cardioNumbers(s);
    distanceM += n.distanceM ?? 0;
    durationSec += n.durationSec ?? 0;
    if (n.distanceM && n.durationSec) {
      pairedM += n.distanceM;
      pairedSec += n.durationSec;
    }
    if (n.avgHr && n.durationSec) {
      hrSum += n.avgHr * n.durationSec;
      hrSec += n.durationSec;
    }
  }
  return {
    count: list.length,
    distanceM,
    durationSec,
    speed: pairedSec > 0 ? pairedM / pairedSec : null,
    avgHr: hrSec > 0 ? hrSum / hrSec : null,
  };
}

/** Тренд ряда по линии наименьших квадратов; мёртвая зона 2% — шум. */
export function cardioTrend(series: number[], spanDays: number): CardioTrend {
  const base: CardioTrend = {
    series,
    direction: "none",
    deltaPercent: null,
    latest: series.length ? series[series.length - 1] : null,
    confidence: "preliminary",
  };
  if (series.length < 3) return base;
  const pts = series.map((y, x) => ({ x, y }));
  const slope = slopeOf(pts);
  const mean = series.reduce((a, b) => a + b, 0) / series.length;
  if (!mean) return base;
  const projected = slope * (series.length - 1);
  const start = mean - projected / 2;
  const deltaPercent = start ? (projected / Math.abs(start)) * 100 : null;
  const deadband = Math.abs(mean) * 0.02;
  const direction = projected > deadband ? "up" : projected < -deadband ? "down" : "flat";
  const confidence: Confidence = series.length >= 5 && spanDays >= 21 ? "medium" : "preliminary";
  return { ...base, direction, deltaPercent, confidence };
}

function record(
  list: Session[],
  pick: (s: Session, n: CardioNumbers) => number | null,
  period: AnalyticsPeriod,
): CardioRecord | null {
  let best: CardioRecord | null = null;
  for (const s of list) {
    const v = pick(s, cardioNumbers(s));
    if (v == null || !(v > 0)) continue;
    if (!best || v > best.value) {
      best = { value: v, date: s.date, inPeriod: s.date >= period.startDate && s.date <= period.endDate };
    }
  }
  return best;
}

function daysBetween(a: string, b: string): number {
  return Math.round((Date.parse(b) - Date.parse(a)) / 86_400_000);
}

/** Прогресс одной дисциплины за период. `sessions` — вся история тренировок. */
export function cardioProgress(
  sessions: Session[],
  period: AnalyticsPeriod,
  discipline: CardioDiscipline,
): CardioProgress {
  const all = sessions
    .filter((s) => cardioDiscipline(s) === discipline)
    .sort((a, b) => a.date.localeCompare(b.date) || (a.time ?? "").localeCompare(b.time ?? ""));
  const cur = all.filter((s) => s.date >= period.startDate && s.date <= period.endDate);
  const prev = all.filter((s) => s.date >= period.comparison.startDate && s.date <= period.comparison.endDate);
  const c = totals(cur);
  const p = totals(prev);

  const buckets = bucketStarts(period);
  const groups = new Map<string, Session[]>();
  for (const s of cur) {
    const k = bucketKey(s.date, period.aggregation);
    groups.set(k, [...(groups.get(k) ?? []), s]);
  }
  const series: Record<CardioMetric, (number | null)[]> = { count: [], distance: [], duration: [], speed: [] };
  for (const b of buckets) {
    const g = groups.get(b);
    const t = g ? totals(g) : null;
    series.count.push(t ? t.count : null);
    series.distance.push(t && t.distanceM ? t.distanceM : null);
    series.duration.push(t && t.durationSec ? t.durationSec : null);
    series.speed.push(t?.speed ?? null);
  }

  // Ряды по отдельным тренировкам периода — для тренда формы.
  const speedRows: number[] = [];
  const efRows: number[] = [];
  for (const s of cur) {
    const n = cardioNumbers(s);
    if (!n.distanceM || !n.durationSec) continue;
    const v = n.distanceM / n.durationSec;
    speedRows.push(v);
    if (n.avgHr && n.durationSec >= MIN_EF_SEC) efRows.push((v * 60) / n.avgHr);
  }
  const span = cur.length >= 2 ? daysBetween(cur[0].date, cur[cur.length - 1].date) : 0;

  return {
    discipline,
    hasData: cur.length > 0,
    count: c.count,
    prevCount: p.count,
    distanceM: c.distanceM,
    prevDistanceM: p.distanceM,
    durationSec: c.durationSec,
    prevDurationSec: p.durationSec,
    speed: c.speed,
    prevSpeed: p.speed,
    avgHr: c.avgHr,
    indoor: cur.filter(isIndoor).length,
    buckets,
    series,
    speedTrend: cardioTrend(speedRows, span),
    efficiency: cardioTrend(efRows, span),
    records: {
      distance: record(all, (_, n) => n.distanceM, period),
      duration: record(all, (_, n) => n.durationSec, period),
      speed: record(
        all,
        (_, n) => (n.distanceM && n.durationSec && n.distanceM >= MIN_RECORD_M[discipline] ? n.distanceM / n.durationSec : null),
        period,
      ),
    },
  };
}

/** Дисциплины, по которым есть хоть одна тренировка за всю историю (в порядке показа). */
export function cardioDisciplinesWithData(sessions: Session[]): CardioDiscipline[] {
  const seen = new Set(sessions.map(cardioDiscipline));
  return CARDIO_DISCIPLINES.filter((d) => seen.has(d));
}
