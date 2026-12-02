import { describe, expect, it } from "vitest";
import { feelLabel, perceivedFeel, sessionFeel } from "./types";
import type { Session } from "./types";

const s = (p: Partial<Session>) => ({ id: "s", date: "2026-12-02", kind: "strength", exercises: [], ...p }) as Session;

describe("самочувствие 1–10", () => {
  it("своя отметка главнее старой карты", () => {
    expect(sessionFeel(s({ feel: 8, mood: { x: 0.1, y: 0.1 } }))).toBe(8);
    expect(perceivedFeel(s({ feel: 10 }))).toBe(1);
    expect(perceivedFeel(s({ feel: 1 }))).toBe(0);
  });
  it("старые записи переводятся: ось сил карты и шкала 1–5", () => {
    expect(sessionFeel(s({ mood: { x: 0.5, y: 1 } }))).toBe(10);
    expect(sessionFeel(s({ afterState: 3 }))).toBe(6);
    expect(sessionFeel(s({}))).toBeNull();
  });
  it("слова по-человечески на концах шкалы", () => {
    expect(feelLabel(1)).toBe("Выжат досуха");
    expect(feelLabel(10)).toBe("Полон сил");
  });
});
