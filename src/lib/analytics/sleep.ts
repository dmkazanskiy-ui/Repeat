// «Сон и восстановление» в аналитике — объективные сигналы с часов.
//
// Источник — записи самочувствия (`RecoveryEntry`), куда утренняя сводка
// (morning.py) и ИИ-чек-ин вписывают сон, HRV, пульс покоя и Body Battery.
// Блок появляется, только когда таких дней накопилось хотя бы два: одна ночь —
// это ещё не динамика.
//
// Норма — своя: медиана за 28 дней ДО периода (как в bodySignals), минимум
// 5 дней, иначе норму не показываем. Порог сна 7 ч — нижняя граница взрослой
// нормы; это ориентир, а не диагноз.

import { addDays } from "../format";
import { L } from "../i18n";
import type { RecoveryEntry } from "../types";
import { bucketKey, bucketStarts } from "./period";
import type { AnalyticsPeriod } from "./types";

export type SleepMetric = "sleep" | "hrv" | "rhr" | "battery";

/** Нижняя граница сна, ниже которой ночь считаем короткой, мин. */
export const SLEEP_NEED_MIN = 7 * 60;
/** Сколько дней с данными нужно, чтобы показать блок. */
export const SLEEP_MIN_DAYS = 2;
const BASE_DAYS = 28;
const BASE_MIN_POINTS = 5;

const FIELD: Record<SleepMetric, keyof RecoveryEntry> = {
  sleep: "sleepMin",
  hrv: "hrvMs",
  rhr: "restingHr",
  battery: "bodyBattery",
};

export interface SleepStat {
  /** Среднее за период по дням с данными. */
  avg: number | null;
  /** Своя норма: медиана за 28 дней до периода. */
  base: number | null;
  /** avg − base (для HRV — в процентах). */
  delta: number | null;
  /** Дней с данными в периоде. */
  days: number;
  /** По корзинам периода (день или неделя), среднее; null — нет данных. */
  series: (number | null)[];
}

export interface SleepRecovery {
  hasData: boolean;
  /** Дней с любым сигналом часов в периоде. */
  days: number;
  device: string | null;
  buckets: string[];
  /** Последний день с данными. */
  latest: string | null;
  sleep: SleepStat & {
    score: number | null;
    /** Ночей короче SLEEP_NEED_MIN. */
    shortNights: number;
    /** Сумма недобора до SLEEP_NEED_MIN по ночам с данными, мин. */
    debtMin: number;
  };
  hrv: SleepStat;
  rhr: SleepStat;
  battery: SleepStat;
}

function num(v: unknown): number | null {
  return typeof v === "number" && Number.isFinite(v) ? v : null;
}

function mean(xs: number[]): number | null {
  return xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null;
}

function median(xs: number[]): number | null {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}

function hasWatch(e: RecoveryEntry): boolean {
  return (Object.values(FIELD) as (keyof RecoveryEntry)[]).some((f) => num(e[f]) != null);
}

/** Одна запись на дату: если их несколько, берём последнюю с данными часов. */
function byDate(recovery: RecoveryEntry[]): Map<string, RecoveryEntry> {
  const map = new Map<string, RecoveryEntry>();
  for (const e of recovery) if (hasWatch(e)) map.set(e.date, e);
  return map;
}

function stat(
  metric: SleepMetric,
  inPeriod: RecoveryEntry[],
  before: RecoveryEntry[],
  buckets: string[],
  period: AnalyticsPeriod,
): SleepStat {
  const f = FIELD[metric];
  const vals = inPeriod.map((e) => num(e[f])).filter((v): v is number => v != null);
  const baseVals = before.map((e) => num(e[f])).filter((v): v is number => v != null);
  const avg = mean(vals);
  const base = baseVals.length >= BASE_MIN_POINTS ? median(baseVals) : null;
  let delta: number | null = null;
  if (avg != null && base != null && base !== 0) {
    delta = metric === "hrv" ? ((avg - base) / base) * 100 : avg - base;
  }
  const groups = new Map<string, number[]>();
  for (const e of inPeriod) {
    const v = num(e[f]);
    if (v == null) continue;
    const k = bucketKey(e.date, period.aggregation);
    groups.set(k, [...(groups.get(k) ?? []), v]);
  }
  return { avg, base, delta, days: vals.length, series: buckets.map((b) => mean(groups.get(b) ?? [])) };
}

/** Сон и восстановление за период по данным часов. */
export function sleepRecovery(recovery: RecoveryEntry[], period: AnalyticsPeriod): SleepRecovery {
  const map = byDate(recovery);
  const all = [...map.values()];
  const inPeriod = all
    .filter((e) => e.date >= period.startDate && e.date <= period.endDate)
    .sort((a, b) => a.date.localeCompare(b.date));
  const baseFrom = addDays(period.startDate, -BASE_DAYS);
  const before = all.filter((e) => e.date >= baseFrom && e.date < period.startDate);
  const buckets = bucketStarts(period);

  const sleep = stat("sleep", inPeriod, before, buckets, period);
  const nights = inPeriod.map((e) => num(e.sleepMin)).filter((v): v is number => v != null);
  const scores = inPeriod.map((e) => num(e.sleepScore)).filter((v): v is number => v != null);

  return {
    // Копилка — за всю историю (≥2 дней), а в периоде хватает одного дня:
    // в понедельник неделя только началась, но блок не должен пропадать.
    hasData: all.length >= SLEEP_MIN_DAYS && inPeriod.length > 0,
    days: inPeriod.length,
    device: inPeriod.find((e) => e.device)?.device ?? null,
    buckets,
    latest: inPeriod.length ? inPeriod[inPeriod.length - 1].date : null,
    sleep: {
      ...sleep,
      score: mean(scores),
      shortNights: nights.filter((m) => m < SLEEP_NEED_MIN).length,
      debtMin: nights.reduce((a, m) => a + Math.max(0, SLEEP_NEED_MIN - m), 0),
    },
    hrv: stat("hrv", inPeriod, before, buckets, period),
    rhr: stat("rhr", inPeriod, before, buckets, period),
    battery: stat("battery", inPeriod, before, buckets, period),
  };
}

function hm(min: number): string {
  const m = Math.round(min);
  const h = Math.floor(m / 60);
  const r = m % 60;
  if (!h) return `${r} ${L("мин", "min")}`;
  return r ? `${h} ${L("ч", "h")} ${r} ${L("мин", "min")}` : `${h} ${L("ч", "h")}`;
}

/** Короткое резюме: длительность сна, короткие ночи, HRV и пульс покоя к норме. */
export function sleepSummary(s: SleepRecovery): string {
  const parts: string[] = [];
  if (s.sleep.avg != null) {
    const one = s.sleep.days === 1;
    let p = one
      ? L(`Сон прошлой ночью — ${hm(s.sleep.avg)}`, `Last night: ${hm(s.sleep.avg)} of sleep`)
      : L(`Спишь в среднем ${hm(s.sleep.avg)}`, `You sleep ${hm(s.sleep.avg)} on average`);
    if (one && s.sleep.shortNights > 0) p += L(", меньше 7 ч", ", under 7 h");
    else if (s.sleep.shortNights > 0) {
      p += L(
        ` — ${s.sleep.shortNights} из ${s.sleep.days} ночей короче 7 ч`,
        ` — ${s.sleep.shortNights} of ${s.sleep.days} nights under 7 h`,
      );
    }
    parts.push(p + ".");
  }
  if (s.hrv.delta != null) {
    const d = Math.round(s.hrv.delta);
    if (Math.abs(d) >= 5) {
      parts.push(
        d < 0
          ? L(`HRV на ${-d}% ниже твоей нормы.`, `HRV ${-d}% below your baseline.`)
          : L(`HRV на ${d}% выше твоей нормы.`, `HRV ${d}% above your baseline.`),
      );
    } else {
      parts.push(L("HRV в пределах твоей нормы.", "HRV within your baseline."));
    }
  }
  if (s.rhr.delta != null && s.rhr.delta >= 3) {
    parts.push(
      L(`Пульс покоя выше нормы на ${Math.round(s.rhr.delta)}.`, `Resting HR ${Math.round(s.rhr.delta)} above baseline.`),
    );
  }
  if (!parts.length) return L("Данные с часов копятся — норма появится через неделю.", "Watch data is building up — baseline in about a week.");
  return parts.join(" ");
}
