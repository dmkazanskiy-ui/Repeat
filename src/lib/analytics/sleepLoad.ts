// «Сон после нагрузки» (бэклог п. 31): как нагрузка дня отражается на
// следующей ночи — HRV, длительности сна и пульсе покоя.
//
// Нагрузка дня — активный расход, ккал (lib/dayActivity: руками → часы →
// дневник). Это мера, общая для любых часов и любого вида: силовая, бег и
// прогулка попадают на одну шкалу. Дни делятся на трети по своему же
// распределению за окно: лёгкие / обычные / тяжёлые — без чужих норм.
//
// Ночь после дня D — запись самочувствия за D+1 (Garmin относит сон и ночной
// HRV к дню пробуждения). HRV и пульс покоя сравниваются со своей скользящей
// нормой (медиана 28 дней до этой ночи), чтобы общий тренд — рост формы или
// болезнь — не выдавал себя за влияние нагрузки.
//
// Это наблюдение, а не причина: в тяжёлые дни бывает и поздний отбой, и стресс.

import { addDays } from "../format";
import { L } from "../i18n";
import { dayActivity } from "../dayActivity";
import type { RecoveryEntry, Session } from "../types";
import { isTrainingSession } from "../types";

export type LoadTier = "low" | "mid" | "high";
export const LOAD_TIERS: LoadTier[] = ["low", "mid", "high"];
export const LOAD_TIER_LABELS: Record<LoadTier, string> = {
  get low() { return L("Лёгкие дни", "Light days"); },
  get mid() { return L("Обычные", "Typical"); },
  get high() { return L("Тяжёлые", "Hard days"); },
};

export interface NightStats {
  /** Ночей с данными. */
  nights: number;
  /** HRV к своей норме, %. */
  hrvPct: number | null;
  sleepMin: number | null;
  /** Пульс покоя к норме, уд/мин. */
  rhrDelta: number | null;
}

export interface SleepLoad {
  hasData: boolean;
  windowDays: number;
  /** Границы третей по активным ккал: ниже low — лёгкие, выше high — тяжёлые. */
  cut: { low: number; high: number } | null;
  tiers: Record<LoadTier, NightStats>;
  /** Тренировка вечером (с 18:00) против тренировок до 18:00 — если хватает данных. */
  evening: { late: NightStats; early: NightStats } | null;
}

const MIN_NIGHTS = 3;

function median(xs: number[]): number | null {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}
const mean = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null);
const num = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);

interface Night {
  hrvPct: number | null;
  sleepMin: number | null;
  rhrDelta: number | null;
}

function stats(list: Night[]): NightStats {
  const pick = (f: (n: Night) => number | null) => list.map(f).filter(num);
  return {
    nights: list.length,
    hrvPct: mean(pick((n) => n.hrvPct)),
    sleepMin: mean(pick((n) => n.sleepMin)),
    rhrDelta: mean(pick((n) => n.rhrDelta)),
  };
}

/** Сон после нагрузки за последние `windowDays` дней до `asOf`. */
export function sleepAfterLoad(recovery: RecoveryEntry[], sessions: Session[], asOf: string, windowDays = 90): SleepLoad {
  const byDate = new Map(recovery.map((e) => [e.date, e]));
  // Ночь после дня D относительно своей нормы.
  const nightAfter = (day: string): Night | null => {
    const date = addDays(day, 1);
    const e = byDate.get(date);
    if (!e || (!num(e.hrvMs) && !num(e.sleepMin))) return null;
    const past: RecoveryEntry[] = [];
    for (let i = 1; i <= 28; i++) {
      const p = byDate.get(addDays(date, -i));
      if (p) past.push(p);
    }
    const hrvBase = median(past.map((p) => p.hrvMs).filter(num));
    const rhrBase = median(past.map((p) => p.restingHr).filter(num));
    const enough = past.length >= 7;
    return {
      hrvPct: num(e.hrvMs) && hrvBase && enough ? (e.hrvMs / hrvBase - 1) * 100 : null,
      sleepMin: num(e.sleepMin) ? e.sleepMin : null,
      rhrDelta: num(e.restingHr) && rhrBase != null && enough ? e.restingHr - rhrBase : null,
    };
  };

  // Дни окна с известной нагрузкой и известной следующей ночью (последняя ночь — сегодня).
  const days: { day: string; kcal: number; night: Night }[] = [];
  for (let i = windowDays; i >= 1; i--) {
    const day = addDays(asOf, -i);
    const kcal = dayActivity(day, recovery, sessions).move.value;
    const night = nightAfter(day);
    if (kcal != null && night) days.push({ day, kcal, night });
  }

  const empty: NightStats = { nights: 0, hrvPct: null, sleepMin: null, rhrDelta: null };
  const sorted = days.map((d) => d.kcal).sort((a, b) => a - b);
  if (sorted.length < MIN_NIGHTS * 3) {
    return { hasData: false, windowDays, cut: null, tiers: { low: empty, mid: empty, high: empty }, evening: null };
  }
  const q = (p: number) => sorted[Math.min(sorted.length - 1, Math.floor(p * sorted.length))];
  const cut = { low: q(1 / 3), high: q(2 / 3) };
  const tierOf = (kcal: number): LoadTier => (kcal < cut.low ? "low" : kcal >= cut.high ? "high" : "mid");
  const groups: Record<LoadTier, Night[]> = { low: [], mid: [], high: [] };
  for (const d of days) groups[tierOf(d.kcal)].push(d.night);

  // Вечерние тренировки: время начала с 18:00.
  const late: Night[] = [];
  const early: Night[] = [];
  for (const d of days) {
    const training = sessions.filter((s) => s.date === d.day && isTrainingSession(s) && s.kind !== "mobility" && s.time);
    if (!training.length) continue;
    (training.some((s) => (s.time as string) >= "18:00") ? late : early).push(d.night);
  }

  return {
    hasData: groups.low.length >= MIN_NIGHTS && groups.high.length >= MIN_NIGHTS,
    windowDays,
    cut,
    tiers: { low: stats(groups.low), mid: stats(groups.mid), high: stats(groups.high) },
    evening: late.length >= MIN_NIGHTS && early.length >= MIN_NIGHTS ? { late: stats(late), early: stats(early) } : null,
  };
}

function hm(min: number): string {
  const m = Math.round(Math.abs(min));
  const h = Math.floor(m / 60);
  return h ? `${h} ${L("ч", "h")} ${m % 60} ${L("мин", "min")}` : `${m} ${L("мин", "min")}`;
}

/** Главный вывод одной-двумя фразами: что тяжёлые дни делают со следующей ночью. */
export function sleepLoadSummary(s: SleepLoad): string {
  const h = s.tiers.high;
  const l = s.tiers.low;
  const parts: string[] = [];
  if (h.hrvPct != null && l.hrvPct != null) {
    const d = Math.round(h.hrvPct - l.hrvPct);
    if (Math.abs(d) >= 3) {
      parts.push(
        d < 0
          ? L(`После тяжёлых дней HRV ночью на ${-d}% ниже, чем после лёгких`, `After hard days, night HRV is ${-d}% lower than after light ones`)
          : L(`После тяжёлых дней HRV ночью даже на ${d}% выше, чем после лёгких`, `After hard days, night HRV is ${d}% higher than after light ones`),
      );
    } else {
      parts.push(L("HRV после тяжёлых и лёгких дней почти одинаковый — нагрузку держишь", "HRV is about the same after hard and light days — you handle the load"));
    }
  }
  if (h.sleepMin != null && l.sleepMin != null) {
    const d = h.sleepMin - l.sleepMin;
    if (Math.abs(d) >= 10) {
      parts.push(d < 0 ? L(`сон короче на ${hm(d)}`, `sleep is ${hm(d)} shorter`) : L(`сон длиннее на ${hm(d)}`, `sleep is ${hm(d)} longer`));
    }
  }
  let out = parts.length ? `${parts.join(", ")}.` : L("Нагрузка дня и следующая ночь пока не связаны заметно.", "No clear link between day load and the next night yet.");
  // Бывает, что хуже всего не после тяжёлых, а после «обычных» дней — скажем об этом.
  const m = s.tiers.mid.hrvPct;
  if (m != null && h.hrvPct != null && l.hrvPct != null && m <= Math.min(h.hrvPct, l.hrvPct) - 5) {
    out += L(` Ниже всего HRV после обычных дней (${Math.round(m)}%) — дело может быть не в тренировках, а в режиме этих дней.`, ` HRV is lowest after typical days (${Math.round(m)}%) — it may be the routine of those days rather than training.`);
  }
  if (s.evening) {
    const e = s.evening;
    if (e.late.sleepMin != null && e.early.sleepMin != null && e.early.sleepMin - e.late.sleepMin >= 15) {
      out += L(` После вечерних тренировок спишь на ${hm(e.early.sleepMin - e.late.sleepMin)} меньше.`, ` After evening workouts you sleep ${hm(e.early.sleepMin - e.late.sleepMin)} less.`);
    } else if (e.late.hrvPct != null && e.early.hrvPct != null && e.early.hrvPct - e.late.hrvPct >= 5) {
      out += L(` Вечерние тренировки снижают ночной HRV на ${Math.round(e.early.hrvPct - e.late.hrvPct)}%.`, ` Evening workouts lower night HRV by ${Math.round(e.early.hrvPct - e.late.hrvPct)}%.`);
    }
  }
  return out;
}
