import { describe, expect, it } from "vitest";
import { applyEnrich, clock, findBySource, lapPace, migrateSourceNotes, minMaxDownsample, pace } from "./activityDetail";
import { newSession } from "./store";
import { sessionDurationSec } from "./types";

function corosRun() {
  const s = newSession("2026-11-25", "cardio", { cardioKind: "run" });
  s.notes = "Бодро!\nИмпорт из COROS. ID: 482013868569166128";
  s.cardio = { durationSec: 3240, distanceM: 11880, avgHr: 161 };
  s.startedAt = "2026-11-25T17:03:00.000Z";
  s.endedAt = "2026-11-25T17:57:00.000Z";
  s.photos = [{ id: "p1", w: 1, h: 1 }];
  return s;
}

describe("связь с COROS и обогащение", () => {
  it("ID из служебной строки заметки — в source, остальной текст заметки цел", () => {
    const { sessions, changed } = migrateSourceNotes([corosRun(), newSession("2026-11-25", "strength")]);
    expect(changed).toBe(1);
    expect(sessions[0].source).toEqual({ provider: "coros", externalId: "482013868569166128", verified: false });
    expect(sessions[0].notes).toBe("Бодро!");
    // Похожий текст, но не служебная строка — не трогаем.
    const other = newSession("2026-11-25", "cardio");
    other.notes = "мой ID: 123456789 в клубе";
    expect(migrateSourceNotes([other]).changed).toBe(0);
  });

  it("обогащение: точное время с секундами, реальный конец, фото и заметки на месте, ID тот же", () => {
    const s = migrateSourceNotes([corosRun()]).sessions[0];
    expect(findBySource([s], "coros", "482013868569166128")?.id).toBe(s.id);
    const p = {
      source: "coros", externalActivityId: "482013868569166128", level: "streams" as const,
      summary: { startedAt: "2026-11-25T17:03:00.000Z", timerSec: 3258, elapsedSec: 5485, distanceM: 11877.31, avgHr: 161, maxHr: 181, calories: 810, trainingLoad: 199, aerobicTE: 3.3 },
    };
    let e = applyEnrich(s, p);
    e = applyEnrich(applyEnrich(e, p), p); // три раза — то же самое
    expect(e.id).toBe(s.id);
    expect(e.cardio?.durationSec).toBe(3258);
    expect(e.cardio?.distanceM).toBe(11877.31);
    expect(e.endedAt).toBe("2026-11-25T18:34:25.000Z"); // начало + 1:31:25
    expect(sessionDurationSec(e)).toBe(3258); // длительность = таймер, паузы учтены
    expect(e.stats).toMatchObject({ elapsedSec: 5485, maxHr: 181, trainingLoad: 199, aerobicTE: 3.3 });
    expect(e.photos).toEqual(s.photos);
    expect(e.notes).toBe("Бодро!");
    expect(e.source).toMatchObject({ verified: true, detail: "streams" });
    expect(e.rpe ?? null).toBeNull(); // на часах не оценил — тяжести нет
    expect(applyEnrich(e, { ...p, summary: { ...p.summary, rpe: 7 } }).rpe).toBe(7); // оценка с часов
  });

  it("форматы: секунды и сотые, темп при нулевой дистанции — прочерк", () => {
    expect(clock(3258)).toBe("54:18");
    expect(clock(5485)).toBe("1:31:25");
    expect(clock(1.98, true)).toBe("0:01,98");
    expect(pace(274)).toBe("4:34");
    expect(lapPace({ group: "recorded", index: 1, distanceM: 0, timerSec: 1.98 })).toBeNull();
    expect(pace(lapPace({ group: "recorded", index: 2, distanceM: 176.84, timerSec: 52.14 }))).toBe("4:55");
  });

  it("прореживание сохраняет пики и разрывы", () => {
    const x = Array.from({ length: 1000 }, (_, i) => i);
    const y: (number | null)[] = x.map((i) => (i === 500 ? 200 : i >= 700 && i < 720 ? null : 100));
    const d = minMaxDownsample(x, y, 50);
    expect(d.length).toBeLessThan(200);
    expect(d.some((p) => p.y === 200)).toBe(true);
    expect(d.some((p) => p.y === null)).toBe(true);
  });
});

describe("время тренировки с часов", () => {
  const hm = (iso: string) => {
    const d = new Date(iso);
    return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
  };

  it("запланированная кардио: и начало, и конец — с часов (время в карточке тоже)", () => {
    const s = newSession("2026-11-30", "cardio", { cardioKind: "treadmill" });
    s.time = "06:00"; // из плана
    s.cardio = { durationSec: null, distanceM: null, avgHr: null };
    const start = new Date(2026, 10, 30, 7, 42).toISOString();
    const out = applyEnrich(s, { source: "garmin", externalActivityId: "1", level: "streams", summary: { startedAt: start, elapsedSec: 3600, timerSec: 3500 }, localTime: "07:42" });
    expect(out.time).toBe("07:42");
    expect(out.startedAt).toBe(start);
    expect(Date.parse(out.endedAt!) - Date.parse(start)).toBe(3600_000);
  });

  it("без FIT (нет startedAt) — начало из времени часов", () => {
    const s = newSession("2026-11-30", "cardio", { cardioKind: "run" });
    s.time = "06:00";
    s.cardio = { durationSec: null, distanceM: null, avgHr: null };
    const out = applyEnrich(s, { source: "garmin", externalActivityId: "2", level: "summary", summary: { elapsedSec: 1800 }, localTime: "18:10" });
    expect(out.time).toBe("18:10");
    expect(hm(out.startedAt!)).toBe("18:10");
    expect(hm(out.endedAt!)).toBe("18:40");
  });

  it("силовая берёт время часов — и из плана, и засечённая в дневнике", () => {
    const planned = newSession("2026-11-30", "strength");
    planned.time = "06:00";
    const start = new Date(2026, 10, 30, 9, 5).toISOString();
    const p = { source: "garmin", externalActivityId: "3", level: "summary" as const, summary: { startedAt: start, elapsedSec: 3000 }, localTime: "09:05" };
    expect(applyEnrich(planned, p).time).toBe("09:05");

    const timed = newSession("2026-11-30", "strength");
    timed.time = "10:00";
    timed.startedAt = new Date(2026, 10, 30, 10, 0).toISOString();
    timed.endedAt = new Date(2026, 10, 30, 11, 0).toISOString();
    const out = applyEnrich(timed, p);
    // Время — с часов и у засечённой в дневнике силовой; подходы не трогаем.
    expect(out.time).toBe("09:05");
    expect(out.startedAt).toBe(start);
    expect(out.exercises).toEqual(timed.exercises);
  });
});

describe("починка времени у уже сопоставленных", () => {
  it("сопоставленные с часами получают время начала; ручные — без изменений", async () => {
    const { fixWatchTimes } = await import("./activityDetail");
    const cardio = newSession("2026-11-29", "cardio", { cardioKind: "bike" });
    cardio.time = "06:00";
    cardio.startedAt = new Date(2026, 10, 29, 11, 25).toISOString();
    cardio.endedAt = new Date(2026, 10, 29, 11, 51).toISOString();
    cardio.source = { provider: "garmin", externalId: "9", verified: true };
    const manual = { ...cardio, id: "m", source: undefined };
    const strength = { ...newSession("2026-11-29", "strength"), time: "06:00", startedAt: cardio.startedAt, endedAt: cardio.endedAt, source: cardio.source };
    const res = fixWatchTimes([cardio, manual, strength]);
    expect(res.changed).toBe(2);
    expect(res.sessions[0].time).toBe("11:25");
    expect(res.sessions[1].time).toBe("06:00"); // без связи с часами — не трогаем
    expect(res.sessions[2].time).toBe("11:25");
  });
});
