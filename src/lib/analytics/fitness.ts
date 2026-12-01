// Форма и усталость по всем видам: CTL / ATL / TSB (модель Банистера,
// Performance Management Chart).
//
//   • Нагрузка дня — сумма нагрузок тренировок. Нагрузка тренировки:
//       – есть пульс с часов (секундные ряды) → TRIMP Эдвардса: минуты в
//         зоне × номер зоны (Z1 = 1 … Z5 = 5), ниже Z1 — ноль;
//       – нет пульса → sRPE / 2: минуты × RPE (1–10) × 0,5. Так RPE 5 (средне)
//         = 2,5 в минуту — примерно то, что дал бы пульс (час в Z2 = 120, в
//         Z3 = 180). Без отметки — RPE 4, йога без отметки — RPE 3.
//     Баня и купель (восстановление) в нагрузку не идут; йога без отметки — как «легко».
//   • Форма (CTL, «фитнес») — экспоненциальное среднее за 42 дня.
//   • Усталость (ATL) — то же за 7 дней.
//   • Баланс (TSB) = вчерашняя форма − вчерашняя усталость. Показываем в % от
//     формы, чтобы не зависеть от шкалы: > +5% свежий, −10…+5% серая зона,
//     −30…−10% продуктивная нагрузка, < −30% — риск перегруза (как в intervals.icu).

import { addDays, today } from "../format";
import { isTrainingSession, sessionDurationSec, sessionRpe } from "../types";
import type { Session } from "../types";
import { indexBySource, zoneScheme, zoneSeconds } from "./intensity";
import type { IntensityIndex } from "./intensity";
import { diffDays } from "./period";

export const CTL_DAYS = 42;
export const ATL_DAYS = 7;

/** Нагрузка без пульса на минуту = RPE × 0,5. */
const RPE_TO_TRIMP = 0.5;
const DEFAULT_RPE = 4;
const DEFAULT_RPE_MOBILITY = 3;

export type LoadSource = "hr" | "effort";

export interface SessionLoadPoint {
  load: number;
  source: LoadSource;
}

/** Нагрузка тренировки в единицах TRIMP (null — не считается). */
export function trainingLoad(s: Session, idx: IntensityIndex, by = indexBySource(idx), scheme = zoneScheme(idx)): SessionLoadPoint | null {
  if (!isTrainingSession(s)) return null;
  const it = s.source ? by.get(`${s.source.provider}:${s.source.externalId}`) : undefined;
  if (it && scheme) {
    const z = zoneSeconds(it, scheme);
    const total = z.reduce((a, b) => a + b, 0);
    if (total >= 5 * 60) {
      const trimp = z.reduce((a, sec, i) => a + (sec / 60) * i, 0);
      return { load: trimp, source: "hr" };
    }
  }
  const sec = sessionDurationSec(s);
  if (sec == null || sec <= 0) return null;
  // Йога и дыхание без отметки — лёгкие; остальное без отметки — между лёгким и средним.
  const rpe = sessionRpe(s) ?? (s.kind === "mobility" ? DEFAULT_RPE_MOBILITY : DEFAULT_RPE);
  const perMin = rpe * RPE_TO_TRIMP;
  return { load: (sec / 60) * perMin, source: "effort" };
}

export interface FitnessDay {
  date: string;
  load: number;
  ctl: number;
  atl: number;
  /** Баланс на утро дня: вчерашние CTL − ATL. */
  tsb: number;
}

export type FormZone = "transition" | "fresh" | "grey" | "optimal" | "risk";

export interface Fitness {
  hasData: boolean;
  /** Последние `windowDays` дней для графика. */
  days: FitnessDay[];
  windowDays: number;
  ctl: number;
  atl: number;
  tsb: number;
  /** Баланс в % от формы. */
  formPct: number | null;
  zone: FormZone | null;
  /** Изменение формы за 4 недели, %. */
  ctlChangePct: number | null;
  /** Истории меньше 6 недель — форма ещё набирается, цифры занижены. */
  preliminary: boolean;
  /** Доля нагрузки за 6 недель, посчитанная по пульсу. */
  hrShare: number;
}

export function formZone(pct: number): FormZone {
  if (pct > 25) return "transition";
  if (pct > 5) return "fresh";
  if (pct >= -10) return "grey";
  if (pct >= -30) return "optimal";
  return "risk";
}

const kOf = (days: number) => 1 - Math.exp(-1 / days);

export function fitness(sessions: Session[], idx: IntensityIndex, asOf = today(), windowDays = 90): Fitness {
  const by = indexBySource(idx);
  const scheme = zoneScheme(idx);
  const daily = new Map<string, number>();
  let first: string | null = null;
  let hrLoad = 0;
  let allLoad = 0;
  const recentFrom = addDays(asOf, -(CTL_DAYS - 1));
  for (const s of sessions) {
    if (s.date > asOf) continue;
    const p = trainingLoad(s, idx, by, scheme);
    if (!p) continue;
    daily.set(s.date, (daily.get(s.date) ?? 0) + p.load);
    if (!first || s.date < first) first = s.date;
    if (s.date >= recentFrom) {
      allLoad += p.load;
      if (p.source === "hr") hrLoad += p.load;
    }
  }
  const empty: Fitness = { hasData: false, days: [], windowDays, ctl: 0, atl: 0, tsb: 0, formPct: null, zone: null, ctlChangePct: null, preliminary: true, hrShare: 0 };
  if (!first) return empty;
  const kc = kOf(CTL_DAYS);
  const ka = kOf(ATL_DAYS);
  let ctl = 0;
  let atl = 0;
  const all: FitnessDay[] = [];
  for (let d = first; d <= asOf; d = addDays(d, 1)) {
    const load = daily.get(d) ?? 0;
    const tsb = ctl - atl;
    ctl += (load - ctl) * kc;
    atl += (load - atl) * ka;
    all.push({ date: d, load, ctl, atl, tsb });
  }
  const last = all[all.length - 1];
  const ago = all.length > 28 ? all[all.length - 29] : null;
  const formPct = last.ctl >= 1 ? (last.tsb / last.ctl) * 100 : null;
  return {
    hasData: true,
    days: all.slice(-windowDays),
    windowDays,
    ctl: last.ctl,
    atl: last.atl,
    tsb: last.tsb,
    formPct,
    zone: formPct == null ? null : formZone(formPct),
    ctlChangePct: ago && ago.ctl >= 1 ? ((last.ctl - ago.ctl) / ago.ctl) * 100 : null,
    preliminary: diffDays(first, asOf) + 1 < CTL_DAYS,
    hrShare: allLoad ? hrLoad / allLoad : 0,
  };
}
