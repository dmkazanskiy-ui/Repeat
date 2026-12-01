import { describe, expect, it } from "vitest";
import { buildPeriod } from "./period";
import { decoupling, decouplingTrend, intensityDistribution, schemeFromWatch, zoneScheme, zoneSeconds } from "./intensity";
import type { IntensityIndex, IntensityItem } from "./intensity";
import type { Session } from "../types";

const W = [106, 125, 146, 167, 191, 212];
const sess = (id: string, date: string, extra: Partial<Session> = {}): Session =>
  ({ id, date, kind: "cardio", cardioKind: "run", title: null, notes: null, exercises: [], source: { provider: "garmin", externalId: id }, ...extra }) as unknown as Session;

describe("зоны", () => {
  it("шесть границ Garmin → низы Z1…Z5", () => {
    expect(schemeFromWatch(W)?.floors).toEqual([106, 125, 146, 167, 191]);
    expect(schemeFromWatch([125, 146, 167, 191, 212])?.floors).toEqual([106, 125, 146, 167, 191]);
  });
  it("без часов — 50–90% от максимума истории", () => {
    const s = zoneScheme({ items: [{ source: "g", id: "1", hrHist: { "180": 20, "200": 5 } }], watchBounds: null });
    expect(s).toMatchObject({ origin: "estimated", maxHr: 180, floors: [90, 108, 126, 144, 162] });
  });
  it("свои зоны записи (велосипед) главнее общих", () => {
    const sc = schemeFromWatch(W)!;
    const bike = [97, 116, 136, 156, 177, 197];
    expect(zoneSeconds({ source: "g", id: "1", watchBounds: bike, hrHist: { "120": 60 } }, sc)).toEqual([0, 0, 60, 0, 0, 0]);
    expect(zoneSeconds({ source: "g", id: "1", hrHist: { "120": 60 } }, sc)).toEqual([0, 60, 0, 0, 0, 0]);
  });
  it("гистограмма раскладывается по зонам", () => {
    const sc = schemeFromWatch(W)!;
    expect(zoneSeconds({ source: "g", id: "1", hrHist: { "90": 10, "110": 20, "130": 30, "150": 40, "170": 50, "200": 60 } }, sc)).toEqual([10, 20, 30, 40, 50, 60]);
    expect(zoneSeconds({ source: "g", id: "1", zoneSec: [1, 2, 3, 4, 5] }, sc)).toEqual([0, 1, 2, 3, 4, 5]);
  });
});

describe("распределение", () => {
  const idx: IntensityIndex = {
    watchBounds: W,
    items: [
      { source: "garmin", id: "a", hrHist: { "120": 2400, "180": 300 } },
      { source: "garmin", id: "b", hrHist: { "150": 1800 } },
      { source: "garmin", id: "c", hrHist: { "120": 6000 } }, // силовая
    ],
  };
  const sessions = [sess("a", "2026-11-24"), sess("b", "2026-11-26"), sess("c", "2026-11-26", { kind: "strength", cardioKind: null })];
  const period = buildPeriod("custom", "2026-11-30", "2026-11-01", "2026-11-30");
  it("кардио: лёгкая/средняя/тяжёлая и серая зона", () => {
    const d = intensityDistribution(idx, sessions, period, "cardio");
    expect(d.sessions).toBe(2);
    expect(d.tiers).toEqual({ low: 2400, mid: 1800, high: 300 });
    expect(d.verdict).toBe("grey");
  });
  it("все с пульсом — силовая тоже", () => {
    const d = intensityDistribution(idx, sessions, period, "all");
    expect(d.sessions).toBe(3);
    expect(d.share.low).toBeCloseTo(8400 / 10500);
  });
});

describe("aerobic decoupling", () => {
  it("скорость к пульсу", () => {
    const d = decoupling({ method: "pace", durationSec: 3000, warmupSec: 600, gps: true, cv: 0.03, first: { hr: 140, speed: 3 }, second: { hr: 147, speed: 3 } })!;
    expect(d.pct).toBeCloseTo(4.76, 1);
    expect(d.steady).toBe(true);
  });
  it("больше 25% — сбой датчика, не считаем", () => {
    expect(decoupling({ method: "power", durationSec: 3000, warmupSec: 600, gps: false, first: { hr: 65, power: 200 }, second: { hr: 50, power: 200 } })).toBeNull();
  });
  it("дрейф пульса без скорости и интервалы", () => {
    expect(decoupling({ method: "hr", durationSec: 3000, warmupSec: 600, gps: false, first: { hr: 120 }, second: { hr: 126 } })!.pct).toBeCloseTo(5);
    expect(decoupling({ method: "pace", durationSec: 3000, warmupSec: 600, gps: true, cv: 0.4, first: { hr: 140, speed: 3 }, second: { hr: 150, speed: 3 } })!.steady).toBe(false);
  });
  it("тренд по дисциплине: медиана последних пяти ровных", () => {
    const items: IntensityItem[] = [];
    const sessions: Session[] = [];
    for (let i = 0; i < 7; i++) {
      const id = `r${i}`;
      items.push({ source: "garmin", id, decoupling: { method: "pace", durationSec: 3000, warmupSec: 600, gps: true, cv: 0.05, first: { hr: 100, speed: 3 }, second: { hr: 100 + (10 - i), speed: 3 } } });
      sessions.push(sess(id, `2026-11-${String(10 + i).padStart(2, "0")}`));
    }
    sessions.push(sess("walk", "2026-11-20", { cardioKind: "treadmill" }));
    const tr = decouplingTrend({ items, watchBounds: null }, sessions, "run");
    expect(tr.points).toHaveLength(7);
    expect(tr.method).toBe("pace");
    expect(tr.recent).toBeLessThan(tr.earlier!);
  });
});
