import { describe, expect, it } from "vitest";
import { aerobicAdvice, vo2Trend } from "./aerobic";
import type { RecoveryEntry, Session } from "../types";
import type { IntensityDistribution } from "./intensity";

const rec = (date: string, vo2Run: number): RecoveryEntry => ({ id: date, date, wellbeing: null, sleep: null, freshness: null, motivation: null, vo2Run });
const dist = (low: number, mid: number, high: number): IntensityDistribution => ({
  hasData: true, scheme: null, sessions: 8, totalSec: 6 * 3600, zones: [], tiers: { low: 0, mid: 0, high: 0 },
  share: { low, mid, high }, buckets: [], series: { low: [], mid: [], high: [] }, verdict: "balanced",
});
const run = (date: string, min: number) =>
  ({ id: date, date, kind: "cardio", cardioKind: "run", exercises: [], cardio: { durationSec: min * 60, distanceM: null, avgHr: null } }) as unknown as Session;

describe("vo2Trend", () => {
  it("тренд по медианам окон, шум до 1 — «ровно»", () => {
    const pts = [rec("2026-10-01", 42.0), rec("2026-10-05", 42.2), rec("2026-10-12", 42.1), rec("2026-11-20", 43.4), rec("2026-11-25", 43.5), rec("2026-12-01", 43.7)];
    const v = vo2Trend(pts, "run", "2026-12-02");
    expect(v.current).toBe(43.7);
    expect(v.change6w).toBe(1.4);
    expect(v.direction).toBe("up");
    const flat = vo2Trend([rec("2026-10-15", 43.0), rec("2026-12-01", 43.5)], "run", "2026-12-02");
    expect(flat.direction).toBe("flat");
  });
});

describe("aerobicAdvice", () => {
  const sessions = [run("2026-11-10", 50), run("2026-11-17", 50), run("2026-11-24", 50)];
  it("мало Z4–Z5 — интервалы; много Z3 — меньше «средне»", () => {
    const a = aerobicAdvice({ vo2: null, intensity: dist(0.6, 0.35, 0.05), fitness: null, decoupling: null, sessions, asOf: "2026-12-01" });
    expect(a.map((x) => x.key)).toEqual(["grey", "intervals"]);
  });
  it("перегруз — первым и без интервалов", () => {
    const fit = { zone: "risk", formPct: -38 } as never;
    const a = aerobicAdvice({ vo2: null, intensity: dist(0.6, 0.35, 0.05), fitness: fit, decoupling: null, sessions, asOf: "2026-12-01" });
    expect(a.map((x) => x.key)).toEqual(["recover"]);
  });
  it("объём упал на треть — вернуть объём", () => {
    const old = [run("2026-10-10", 60), run("2026-10-15", 60), run("2026-10-20", 60), run("2026-10-25", 60)];
    const a = aerobicAdvice({ vo2: null, intensity: dist(0.85, 0.05, 0.1), fitness: null, decoupling: null, sessions: [...old, run("2026-11-20", 40)], asOf: "2026-12-01" });
    expect(a[0].key).toBe("volume");
  });
});
