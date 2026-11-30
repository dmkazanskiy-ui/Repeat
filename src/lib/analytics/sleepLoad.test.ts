import { describe, expect, it } from "vitest";
import { addDays } from "../format";
import type { RecoveryEntry } from "../types";
import { sleepAfterLoad, sleepLoadSummary } from "./sleepLoad";

const asOf = "2026-06-30";
const e = (date: string, x: Partial<RecoveryEntry>): RecoveryEntry => ({ id: date, date, wellbeing: null, sleep: null, freshness: null, motivation: null, ...x });

/** 60 дней: нагрузка по кругу 100/300/600 ккал; после тяжёлого дня ночь хуже. */
function history(): RecoveryEntry[] {
  const out: RecoveryEntry[] = [];
  for (let i = 60; i >= 0; i--) {
    const date = addDays(asOf, -i);
    const kcal = [100, 300, 600][i % 3];
    const prevKcal = [100, 300, 600][(i + 1) % 3]; // нагрузка вчерашнего дня
    out.push(e(date, { activeKcal: kcal, hrvMs: prevKcal === 600 ? 48 : 60, sleepMin: prevKcal === 600 ? 380 : 440, restingHr: 50 }));
  }
  return out;
}

describe("сон после нагрузки", () => {
  it("тяжёлые дни → ниже HRV и короче сон следующей ночью", () => {
    const s = sleepAfterLoad(history(), [], asOf, 60);
    expect(s.hasData).toBe(true);
    expect(s.tiers.high.hrvPct!).toBeLessThan(s.tiers.low.hrvPct! - 10);
    expect(s.tiers.high.sleepMin).toBe(380);
    expect(sleepLoadSummary(s)).toMatch(/HRV ночью на \d+% ниже/);
  });

  it("мало дней — блока нет", () => {
    expect(sleepAfterLoad(history().slice(-5), [], asOf, 60).hasData).toBe(false);
  });
});
