import { describe, expect, it } from "vitest";
import { newSession } from "../store";
import type { CardioKind, RecoveryEntry, Session } from "../types";
import { buildPeriod } from "./period";
import { cardioDiscipline, cardioDisciplinesWithData, cardioProgress } from "./cardio";
import { sleepRecovery, sleepSummary } from "./sleep";

function cardio(date: string, kind: CardioKind | null, distanceM: number, durationSec: number, avgHr: number | null = null, customKind?: string): Session {
  const s = newSession(date, "cardio", { cardioKind: kind });
  s.cardio = { durationSec, distanceM, avgHr };
  if (customKind) s.customKind = customKind;
  return s;
}

const period = buildPeriod("custom", "2026-03-01", "2026-02-01", "2026-03-01");

describe("кардио по дисциплинам", () => {
  it("дорожка и улица сводятся в бег/ходьбу, прогулка с часов — ходьба", () => {
    expect(cardioDiscipline(cardio("2026-02-01", "treadmill_run", 1, 1))).toBe("run");
    expect(cardioDiscipline(cardio("2026-02-01", "treadmill", 1, 1))).toBe("walk");
    expect(cardioDiscipline(cardio("2026-02-01", null, 1, 1, null, "Прогулка"))).toBe("walk");
    expect(cardioDiscipline(cardio("2026-02-01", null, 1, 1, null, "Поход"))).toBe("walk");
    expect(cardioDiscipline(cardio("2026-02-01", "elliptical", 1, 1))).toBeNull();
    expect(cardioDiscipline(newSession("2026-02-01", "strength"))).toBeNull();
  });

  it("скорость — вся дистанция / всё время, сравнение с прошлым периодом", () => {
    const sessions = [
      cardio("2026-01-10", "run", 5000, 1800), // прошлый период
      cardio("2026-02-05", "run", 10000, 3600),
      cardio("2026-02-12", "run", 2000, 600),
    ];
    const p = cardioProgress(sessions, period, "run");
    expect(p.count).toBe(2);
    expect(p.prevCount).toBe(1);
    expect(p.distanceM).toBe(12000);
    expect(p.speed).toBeCloseTo(12000 / 4200);
    expect(p.series.count.filter((v) => v != null)).toHaveLength(2);
  });

  it("эффективность растёт, когда та же скорость даётся на меньшем пульсе", () => {
    const sessions = [
      cardio("2026-02-02", "run", 5000, 1800, 160),
      cardio("2026-02-09", "run", 5000, 1800, 155),
      cardio("2026-02-16", "run", 5000, 1800, 150),
      cardio("2026-02-23", "run", 5000, 1800, 145),
    ];
    const p = cardioProgress(sessions, period, "run");
    expect(p.efficiency.direction).toBe("up");
    expect(p.speedTrend.direction).toBe("flat");
    expect(p.efficiency.deltaPercent!).toBeGreaterThan(5);
  });

  it("рекорд скорости не ставится на коротком отрезке", () => {
    const sessions = [cardio("2026-02-05", "run", 400, 60), cardio("2026-02-06", "run", 5000, 1500)];
    const p = cardioProgress(sessions, period, "run");
    expect(p.records.speed!.value).toBeCloseTo(5000 / 1500);
    expect(p.records.distance!.value).toBe(5000);
  });

  it("список дисциплин — только с данными", () => {
    expect(cardioDisciplinesWithData([cardio("2026-02-05", "bike", 1, 1), cardio("2026-02-05", "treadmill", 1, 1)])).toEqual(["walk", "bike"]);
  });
});

function night(date: string, sleepMin: number | null, hrvMs: number | null = null, restingHr: number | null = null): RecoveryEntry {
  return { id: date, date, wellbeing: null, sleep: null, freshness: null, motivation: null, sleepMin, hrvMs, restingHr, device: "Garmin" };
}

describe("сон и восстановление", () => {
  const week = buildPeriod("custom", "2026-03-07", "2026-03-01", "2026-03-07");

  it("одна ночь — блока нет, две — есть", () => {
    expect(sleepRecovery([night("2026-03-02", 420)], week).hasData).toBe(false);
    expect(sleepRecovery([night("2026-03-02", 420), night("2026-03-03", 380)], week).hasData).toBe(true);
  });

  it("в начале недели хватает одной ночи, если история уже есть", () => {
    expect(sleepRecovery([night("2026-02-27", 420), night("2026-03-02", 380)], week).hasData).toBe(true);
    expect(sleepRecovery([night("2026-02-27", 420), night("2026-02-28", 380)], week).hasData).toBe(false);
  });

  it("записи без данных часов не считаются", () => {
    const subjective: RecoveryEntry = { id: "x", date: "2026-03-04", wellbeing: 4, sleep: 4, freshness: 4, motivation: 4 };
    expect(sleepRecovery([night("2026-03-02", 420), subjective], week).days).toBe(1);
  });

  it("недобор и короткие ночи к порогу 7 ч", () => {
    const s = sleepRecovery([night("2026-03-02", 360), night("2026-03-03", 480), night("2026-03-04", 400)], week);
    expect(s.sleep.shortNights).toBe(2);
    expect(s.sleep.debtMin).toBe(60 + 20);
    expect(s.sleep.avg).toBeCloseTo(413.33, 1);
  });

  it("HRV к своей норме за 28 дней до периода, в процентах", () => {
    const base = Array.from({ length: 7 }, (_, i) => night(`2026-02-${String(20 + i).padStart(2, "0")}`, 450, 60, 50));
    const s = sleepRecovery([...base, night("2026-03-02", 420, 51, 55), night("2026-03-03", 420, 51, 55)], week);
    expect(s.hrv.base).toBe(60);
    expect(s.hrv.delta).toBeCloseTo(-15);
    expect(s.rhr.delta).toBe(5);
    expect(sleepSummary(s)).toContain("15%");
  });

  it("норма не показывается, если до периода меньше 5 дней", () => {
    const s = sleepRecovery([night("2026-02-27", 450, 60), night("2026-03-02", 420, 50), night("2026-03-03", 420, 50)], week);
    expect(s.hrv.base).toBeNull();
    expect(s.hrv.delta).toBeNull();
  });
});

