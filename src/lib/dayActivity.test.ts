import { describe, expect, it } from "vitest";
import { newSession } from "./store";
import type { RecoveryEntry } from "./types";
import { dayActivity, defaultGoals, resolveGoals, setManual } from "./dayActivity";

const entry = (date: string, extra: Partial<RecoveryEntry>): RecoveryEntry => ({ id: date, date, wellbeing: null, sleep: null, freshness: null, motivation: null, ...extra });

function workout(date: string, kcal: number, min: number) {
  const s = newSession(date, "cardio", { cardioKind: "run" });
  s.cardio = { durationSec: min * 60, distanceM: 5000, avgHr: null };
  s.calories = kcal;
  return s;
}

describe("активность дня: руками → часы → дневник", () => {
  it("с часами калории тренировок не прибавляются (нет двойного счёта)", () => {
    const d = dayActivity("2026-11-29", [entry("2026-11-29", { activeKcal: 507, restingKcal: 2488, steps: 7641, activeMin: 37 })], [workout("2026-11-29", 400, 30)]);
    expect(d.move).toEqual({ value: 507, source: "watch" });
    expect(d.totalKcal).toBe(2995);
    expect(d.active).toEqual({ value: 37, source: "watch" });
  });

  it("без часов — по тренировкам дневника, без итога за сутки", () => {
    const d = dayActivity("2026-11-29", [], [workout("2026-11-29", 400, 30)]);
    expect(d.move).toEqual({ value: 400, source: "diary" });
    expect(d.active).toEqual({ value: 30, source: "diary" });
    expect(d.steps.value).toBeNull();
    expect(d.totalKcal).toBeNull();
  });

  it("поправка руками главнее часов и переживает синхронизацию", () => {
    let rec = [entry("2026-11-29", { activeKcal: 507, steps: 7641 })];
    rec = setManual(rec, "2026-11-29", "steps", 9000, () => "x");
    expect(dayActivity("2026-11-29", rec, []).steps).toEqual({ value: 9000, source: "manual" });
    rec = setManual(rec, "2026-11-29", "steps", null, () => "x");
    expect(dayActivity("2026-11-29", rec, []).steps).toEqual({ value: 7641, source: "watch" });
  });
});

describe("цели дня", () => {
  it("от истории: медиана активных ккал за 28 дней + 10%, шаги — цель часов", () => {
    const rec = Array.from({ length: 10 }, (_, i) => entry(`2026-11-${String(10 + i).padStart(2, "0")}`, { activeKcal: 500, stepGoal: 8000 }));
    expect(defaultGoals(rec, "2026-11-30")).toEqual({ move: 550, steps: 8000, active: 30 });
  });

  it("мало истории — разумные умолчания; свои цели поверх", () => {
    expect(defaultGoals([], "2026-11-30")).toEqual({ move: 500, steps: 10000, active: 30 });
    expect(resolveGoals({ steps: 12000 }, [], "2026-11-30")).toEqual({ move: 500, steps: 12000, active: 30 });
  });
});

describe("цели дня за период", () => {
  it("закрытые дни, серия, сегодня не в средних", async () => {
    const { dayGoalsStats } = await import("./analytics/dayGoals");
    const { buildPeriod } = await import("./analytics/period");
    const period = buildPeriod("custom", "2026-03-07", "2026-03-01", "2026-03-07");
    const goals = { move: 500, steps: 10000, active: 30 };
    const rec = [
      entry("2026-03-02", { activeKcal: 600, steps: 11000, activeMin: 40, restingKcal: 2400 }),
      entry("2026-03-03", { activeKcal: 520, steps: 8000, activeMin: 35, restingKcal: 2400 }),
      entry("2026-03-04", { activeKcal: 100, steps: 1000 }), // сегодня
    ];
    const s = dayGoalsStats(rec, [], period, goals, "2026-03-04");
    expect(s.metrics.move.avg).toBe(560);
    expect(s.metrics.move.closed).toBe(2);
    expect(s.metrics.steps.closed).toBe(1);
    expect(s.allClosed).toBe(1);
    expect(s.streak).toBe(2);
    expect(s.totalKcalAvg).toBe(2960);
    // Сегодня — в графике есть, в средних нет.
    expect(s.metrics.move.series.filter((v) => v != null)).toHaveLength(3);
  });
});
