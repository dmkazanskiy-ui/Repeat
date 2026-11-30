// Активность дня и дневные цели — «кольца» Repeat.
//
// Кольца Apple тут метафора, а не копия: у людей разные часы (Garmin, COROS,
// Apple) или их нет вовсе, поэтому шкала своя и не зависит от устройства.
// Три цели:
//   • Движение — активный расход, ккал (сверх базового обмена);
//   • Шаги;
//   • Активность — минуты движения (умеренного и интенсивного).
//
// Источник правды по каждой цифре дня (по убыванию):
//   1. поправка руками (`RecoveryEntry.manual`) — человек знает лучше;
//   2. часы, если подключены (`activeKcal`, `steps`, `activeMin`);
//   3. дневник Repeat — расчёт по тренировкам (калории по MET, минуты).
// Калории тренировок дневника к данным часов НЕ прибавляются: часы уже
// посчитали эти тренировки, сложение дало бы двойной счёт.

import { sessionCalories } from "./calories";
import { isTrainingSession, sessionDurationSec } from "./types";
import type { RecoveryEntry, Session } from "./types";

export type DayMetric = "move" | "steps" | "active";
export const DAY_METRICS: DayMetric[] = ["move", "steps", "active"];
export type ValueSource = "manual" | "watch" | "diary";

export interface DayGoals {
  /** Активные ккал в день. */
  move: number;
  steps: number;
  /** Минуты активности в день. */
  active: number;
}

export interface DayValue {
  value: number | null;
  source: ValueSource | null;
}

export interface DayActivity {
  date: string;
  move: DayValue;
  steps: DayValue;
  active: DayValue;
  /** Базовый расход (оценка часов) — только подписью, без цели. */
  restingKcal: number | null;
  /** Полный расход за сутки: базовый + активный (если есть оба). */
  totalKcal: number | null;
  /** Когда часы отдали цифры дня. */
  syncedAt: string | null;
}

const num = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v) && v >= 0;

function pick(manual: unknown, watch: unknown, diary: number | null): DayValue {
  if (num(manual)) return { value: manual, source: "manual" };
  if (num(watch)) return { value: watch, source: "watch" };
  if (diary != null && diary > 0) return { value: diary, source: "diary" };
  return { value: null, source: null };
}

/** Активность одного дня по правилу «руками → часы → дневник». */
export function dayActivity(date: string, recovery: RecoveryEntry[], sessions: Session[]): DayActivity {
  const entry = recovery.find((e) => e.date === date && (e.steps != null || e.activeKcal != null || e.activeMin != null || e.manual));
  const day = sessions.filter((s) => s.date === date && isTrainingSession(s));
  const diaryKcal = day.reduce((a, s) => a + (sessionCalories(s) ?? 0), 0);
  const diaryMin = day.reduce((a, s) => a + (sessionDurationSec(s) ?? 0), 0) / 60;
  const move = pick(entry?.manual?.activeKcal, entry?.activeKcal, diaryKcal ? Math.round(diaryKcal) : null);
  const resting = num(entry?.restingKcal) ? entry!.restingKcal! : null;
  return {
    date,
    move,
    steps: pick(entry?.manual?.steps, entry?.steps, null),
    active: pick(entry?.manual?.activeMin, entry?.activeMin, diaryMin ? Math.round(diaryMin) : null),
    restingKcal: resting,
    totalKcal: resting != null && move.value != null && move.source !== "diary" ? resting + move.value : null,
    syncedAt: entry?.watchSyncedAt ?? null,
  };
}

function median(xs: number[]): number | null {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}

const roundTo = (v: number, step: number) => Math.max(step, Math.round(v / step) * step);

/**
 * Цели по умолчанию — от своей истории, а не из таблиц: медиана активных ккал
 * за 28 дней + 10% (растущая, но достижимая цель), шаги — цель часов или
 * 10 000, активность — 30 мин (дневная доля 150–210 мин в неделю).
 */
export function defaultGoals(recovery: RecoveryEntry[], asOf: string): DayGoals {
  const from = new Date(Date.parse(asOf) - 28 * 86_400_000).toISOString().slice(0, 10);
  const past = recovery.filter((e) => e.date >= from && e.date < asOf);
  const kcal = median(past.map((e) => e.activeKcal).filter(num));
  const stepGoal = [...recovery].sort((a, b) => a.date.localeCompare(b.date)).reverse().find((e) => num(e.stepGoal))?.stepGoal;
  return {
    move: kcal != null && past.length >= 7 ? roundTo(kcal * 1.1, 50) : 500,
    steps: stepGoal ?? 10000,
    active: 30,
  };
}

/** Свои цели поверх умолчаний (поле, которое не задано, — из истории). */
export function resolveGoals(saved: Partial<DayGoals> | null | undefined, recovery: RecoveryEntry[], asOf: string): DayGoals {
  const def = defaultGoals(recovery, asOf);
  return {
    move: num(saved?.move) && saved!.move! > 0 ? saved!.move! : def.move,
    steps: num(saved?.steps) && saved!.steps! > 0 ? saved!.steps! : def.steps,
    active: num(saved?.active) && saved!.active! > 0 ? saved!.active! : def.active,
  };
}

/** Доля цели 0…∞ (больше 1 — перевыполнено); null — нет данных. */
export function progress(v: DayValue, goal: number): number | null {
  return v.value == null || goal <= 0 ? null : v.value / goal;
}

/** Поправить цифру дня руками; null — вернуть часам/дневнику. */
export function setManual(
  recovery: RecoveryEntry[],
  date: string,
  metric: DayMetric,
  value: number | null,
  newId: () => string,
): RecoveryEntry[] {
  const key = metric === "move" ? "activeKcal" : metric === "steps" ? "steps" : "activeMin";
  const i = recovery.findIndex((e) => e.date === date);
  const base: RecoveryEntry =
    i >= 0 ? recovery[i] : { id: newId(), date, wellbeing: null, sleep: null, freshness: null, motivation: null };
  const manual = { ...(base.manual ?? {}), [key]: value };
  if (value == null) delete manual[key];
  const next: RecoveryEntry = { ...base, manual: Object.keys(manual).length ? manual : null };
  return i >= 0 ? recovery.map((e, j) => (j === i ? next : e)) : [...recovery, next];
}
