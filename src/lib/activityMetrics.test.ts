import { describe, expect, it } from "vitest";
import { activityDisc, heroMetrics, metrics } from "./activityMetrics";
import type { DetailDoc } from "./activityDetail";
import type { Session } from "./types";

const doc = (summary: Record<string, number | string>, sportType = "running"): DetailDoc => ({
  source: "garmin",
  externalActivityId: "1",
  level: "streams",
  summary,
  laps: [],
  zones: [],
  sportType,
});
const sess = (p: Partial<Session>) => ({ id: "s", date: "2026-12-01", kind: "cardio", exercises: [], ...p }) as Session;

describe("activityMetrics", () => {
  it("вид — по тренировке, без неё — по типу у источника", () => {
    expect(activityDisc(sess({ cardioKind: "bike" }))).toBe("bike");
    expect(activityDisc(sess({ cardioKind: null }), doc({}, "lap_swimming"))).toBe("swim");
    expect(activityDisc(sess({ kind: "strength" }))).toBe("strength");
  });

  it("велосипед — скорость в км/ч, плавание — темп на 100 м и SWOLF", () => {
    const bike = metrics(doc({ distanceM: 30000, timerSec: 3600, normPower: 210, avgPower: 190 }), "bike");
    expect(bike.find((m) => m.key === "speed")?.value).toBe("30,0");
    expect(heroMetrics(bike, "bike").map((m) => m.key).slice(0, 3)).toEqual(["distance", "timer", "speed"]);
    const swim = metrics(doc({ distanceM: 1000, timerSec: 1200, swolf: 42.5 }), "swim");
    expect(swim.find((m) => m.key === "pace100")?.value).toBe("2:00");
    expect(swim.find((m) => m.key === "distance")?.unit).toBe("м");
    expect(swim.find((m) => m.key === "swolf")?.value).toBe("42,5");
  });

  it("пустых показателей нет", () => {
    const m = metrics(doc({ timerSec: 1800 }), "strength");
    expect(m.map((x) => x.key)).toEqual(["timer"]);
  });
});
