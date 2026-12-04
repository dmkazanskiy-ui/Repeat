import { describe, expect, it } from "vitest";
import { parseClock, toClock } from "../components/DurationField";

describe("время мм:сс", () => {
  it("показывает минуты и секунды, а не дробные минуты", () => {
    expect(toClock(2186)).toBe("36:26"); // было «36,43»
    expect(toClock(3912)).toBe("1:05:12");
    expect(toClock(59)).toBe("0:59");
    expect(toClock(null)).toBe("");
  });
  it("понимает «36:26», «1:05:12», просто минуты и «36,5»", () => {
    expect(parseClock("36:26")).toBe(2186);
    expect(parseClock("1:05:12")).toBe(3912);
    expect(parseClock("36")).toBe(2160);
    expect(parseClock("36,5")).toBe(2190);
    expect(parseClock("36:")).toBe(2160);
    expect(parseClock("")).toBeNull();
  });
});
