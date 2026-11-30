// «Цели дня» за период: как часто закрываются кольца (движение, шаги,
// активные минуты), средние за день к прошлому периоду и серия. Цифры дня —
// по тому же правилу, что и на главной (lib/dayActivity: руками → часы →
// дневник). Сегодня ещё идёт: в средние и «закрыто» не входит.

import { addDays } from "../format";
import { dayActivity, DAY_METRICS } from "../dayActivity";
import type { DayActivity, DayGoals, DayMetric } from "../dayActivity";
import type { RecoveryEntry, Session } from "../types";
import { bucketKey, bucketStarts, dayKeys } from "./period";
import type { AnalyticsPeriod } from "./types";

export interface GoalMetricStats {
  /** Среднее за законченный день с данными. */
  avg: number | null;
  prevAvg: number | null;
  /** Законченных дней с данными / из них с закрытой целью. */
  days: number;
  closed: number;
  /** Среднее по корзинам (день или неделя). */
  series: (number | null)[];
}

export interface DayGoalsStats {
  hasData: boolean;
  buckets: string[];
  metrics: Record<DayMetric, GoalMetricStats>;
  /** Дней, когда закрыты все цели, по которым были данные. */
  allClosed: number;
  /** Серия дней подряд (до вчера включительно) с закрытым «Движением». */
  streak: number;
  /** Средний полный расход за сутки (базовый + активный, только с часов). */
  totalKcalAvg: number | null;
  /** Средняя доля каждой цели за период, 0…1 — для колец периода. */
  fill: Record<DayMetric, number | null>;
}

const mean = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null);

export function dayGoalsStats(
  recovery: RecoveryEntry[],
  sessions: Session[],
  period: AnalyticsPeriod,
  goals: DayGoals,
  asOf: string,
): DayGoalsStats {
  const yesterday = addDays(asOf, -1);
  const span = (from: string, to: string) =>
    to < from ? [] : dayKeys(from, to < yesterday ? to : yesterday).map((d) => dayActivity(d, recovery, sessions));
  const cur = span(period.startDate, period.endDate);
  const prev = span(period.comparison.startDate, period.comparison.endDate);
  // Сегодня — только в график, не в средние.
  const todayIn = asOf >= period.startDate && asOf <= period.endDate ? [dayActivity(asOf, recovery, sessions)] : [];

  const buckets = bucketStarts(period);
  const metrics = {} as Record<DayMetric, GoalMetricStats>;
  const fill = {} as Record<DayMetric, number | null>;
  for (const m of DAY_METRICS) {
    const vals = (list: DayActivity[]) => list.map((d) => d[m].value).filter((v): v is number => v != null);
    const groups = new Map<string, number[]>();
    for (const d of [...cur, ...todayIn]) {
      const v = d[m].value;
      if (v == null) continue;
      const k = bucketKey(d.date, period.aggregation);
      groups.set(k, [...(groups.get(k) ?? []), v]);
    }
    const v = vals(cur);
    metrics[m] = {
      avg: mean(v),
      prevAvg: mean(vals(prev)),
      days: v.length,
      closed: v.filter((x) => x >= goals[m]).length,
      series: buckets.map((b) => mean(groups.get(b) ?? [])),
    };
    fill[m] = v.length ? mean(v.map((x) => Math.min(1, x / goals[m]))) : null;
  }

  let allClosed = 0;
  for (const d of cur) {
    const known = DAY_METRICS.filter((m) => d[m].value != null);
    if (known.length && known.every((m) => (d[m].value as number) >= goals[m])) allClosed++;
  }
  let streak = 0;
  for (let d = yesterday; ; d = addDays(d, -1)) {
    const v = dayActivity(d, recovery, sessions).move.value;
    if (v == null || v < goals.move) break;
    streak++;
    if (streak > 366) break;
  }

  return {
    hasData: DAY_METRICS.some((m) => metrics[m].days > 0) || todayIn.some((d) => DAY_METRICS.some((m) => d[m].value != null)),
    buckets,
    metrics,
    allClosed,
    streak,
    totalKcalAvg: mean(cur.map((d) => d.totalKcal).filter((v): v is number => v != null)),
    fill,
  };
}
