import { describe, expect, it } from "vitest";
import { fitness, formZone, trainingLoad } from "./fitness";
import type { IntensityIndex } from "./intensity";
import type { Session } from "../types";
import { addDays } from "../format";

const W = [106, 125, 146, 167, 191, 212];
const EMPTY: IntensityIndex = { items: [], watchBounds: null };
function sess(id: string, date: string, min: number, extra: Partial<Session> = {}): Session {
  const start = `${date}T06:00:00.000Z`;
  return {
    id, date, kind: "cardio", cardioKind: "run", title: null, notes: null, exercises: [],
    startedAt: start, endedAt: new Date(Date.parse(start) + min * 60000).toISOString(), ...extra,
  } as unknown as Session;
}

describe("нагрузка тренировки", () => {
  it("по пульсу — TRIMP Эдвардса", () => {
    const idx: IntensityIndex = { watchBounds: W, items: [{ source: "garmin", id: "1", hrHist: { "130": 1800, "150": 1800, "90": 600 } }] };
    const s = sess("a", "2026-11-30", 70, { source: { provider: "garmin", externalId: "1" } });
    expect(trainingLoad(s, idx)).toEqual({ load: 30 * 2 + 30 * 3, source: "hr" });
  });
  it("без пульса — по усилию; баня не считается", () => {
    expect(trainingLoad(sess("a", "2026-11-30", 60, { intensity: "hard" }), EMPTY)).toEqual({ load: 240, source: "effort" }); // тяжело = RPE 8
    expect(trainingLoad(sess("d", "2026-11-30", 60, { rpe: 6 }), EMPTY)?.load).toBe(180);
    expect(trainingLoad(sess("b", "2026-11-30", 60), EMPTY)?.load).toBe(120);
    expect(trainingLoad(sess("c", "2026-11-30", 60, { kind: "recovery" }), EMPTY)).toBeNull();
  });
});

describe("форма и усталость", () => {
  it("ровная нагрузка: форма догоняет, баланс около нуля", () => {
    const list: Session[] = [];
    for (let i = 0; i < 120; i++) list.push(sess(`s${i}`, addDays("2026-08-01", i), 60));
    const f = fitness(list, EMPTY, addDays("2026-08-01", 119));
    expect(f.preliminary).toBe(false);
    expect(f.ctl).toBeGreaterThan(110);
    expect(f.formPct!).toBeGreaterThan(-10); // форма ещё чуть догоняет усталость
    expect(f.days).toHaveLength(90);
  });
  it("резкий рост нагрузки — минус в балансе", () => {
    const list: Session[] = [];
    for (let i = 0; i < 60; i++) list.push(sess(`s${i}`, addDays("2026-08-01", i), 30));
    for (let i = 60; i < 67; i++) list.push(sess(`s${i}`, addDays("2026-08-01", i), 150));
    const f = fitness(list, EMPTY, addDays("2026-08-01", 67));
    expect(f.formPct!).toBeLessThan(-30);
    expect(f.zone).toBe("risk");
  });
  it("зоны баланса", () => {
    expect([30, 10, 0, -20, -40].map(formZone)).toEqual(["transition", "fresh", "grey", "optimal", "risk"]);
  });
  it("нет тренировок — нет данных", () => {
    expect(fitness([], EMPTY).hasData).toBe(false);
  });
  it("совпадает с сервером (test_training_summary): баланс −31%", () => {
    const idx: IntensityIndex = { watchBounds: W, items: [{ source: "garmin", id: "7", hrHist: { "90": 600, "130": 1800, "150": 1800 } }] };
    const list: Session[] = [sess("a", "2026-12-01", 70, { source: { provider: "garmin", externalId: "7" } })];
    for (let i = 1; i <= 60; i++) list.push(sess(`s${i}`, addDays("2026-12-01", -i), 60, { kind: "strength", cardioKind: null }));
    const f = fitness(list, idx, "2026-12-01");
    expect(Math.round(f.formPct!)).toBe(-31);
  });
});
