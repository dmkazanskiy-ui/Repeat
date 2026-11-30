import { describe, expect, it } from "vitest";
import { applyRemote, diffAgainst, fromRecords, merge3, toRecords } from "./sync";
import type { BackupData } from "./backup";
import { newSession } from "./store";

function data(ids: string[]): BackupData {
  return {
    sessions: ids.map((id) => ({ ...newSession("2026-11-10", "strength"), id, createdAt: "x" })),
    customExercises: [],
    cardioKinds: [],
    mobilityKinds: [],
    bodyEntries: [],
    programs: [],
    recovery: [],
    focusGoal: "strength",
    consent: { version: 1, at: "2026-11-17T10:00:00.000Z" },
    exerciseUnits: { leg_press: "lb" },
    plans: [{ id: "plan1", name: "План", start: "2026-11-30", end: "2026-12-27", createdAt: "x" }],
    plannedSessions: [{ id: "ps1", planId: "plan1", date: "2026-11-30", slot: "morning", kind: "cardio", title: "Бег", status: "done", linkedSessionId: ids[0] ?? null }],
    inbox: [],
    morning: { telegram: true, hideNumbers: false },
    dayGoals: { steps: 9000 },
  };
}
const shadowOf = (d: BackupData) =>
  Object.fromEntries([...toRecords(d)].map(([k, r]) => [k, r.json]));

describe("sync", () => {
  it("записи туда-обратно без потерь", () => {
    const d = data(["a", "b"]);
    expect(fromRecords(toRecords(d), d)).toEqual(d);
  });

  it("diff: новые, правленые и удалённые", () => {
    const before = data(["a", "b"]);
    const after = data(["a", "c"]);
    after.sessions[0].notes = "правка";
    const ch = diffAgainst(toRecords(after), shadowOf(before), 1);
    const byId = Object.fromEntries(ch.filter((c) => c.c === "sessions").map((c) => [c.id, c.data]));
    expect(Object.keys(byId).sort()).toEqual(["a", "b", "c"]);
    expect(byId.b).toBeNull();
  });

  it("нет изменений — пустой diff", () => {
    const d = data(["a"]);
    expect(diffAgainst(toRecords(d), shadowOf(d), 1)).toEqual([]);
  });

  it("удалённое на другом устройстве удаляется, новое добавляется", () => {
    const d = data(["a", "b"]);
    const recs = toRecords(d);
    const remoteNew = { ...d.sessions[0], id: "z" };
    const res = applyRemote(recs, recs, shadowOf(d), [
      { c: "sessions", id: "b", ts: 2, data: null },
      { c: "sessions", id: "z", ts: 2, data: remoteNew },
    ]);
    expect(res.changed).toBe(true);
    expect(fromRecords(res.recs, d).sessions.map((s) => s.id)).toEqual(["a", "z"]);
  });

  it("правку, сделанную во время запроса, ответ сервера не затирает", () => {
    const d = data(["a"]);
    const sent = toRecords(d);
    const edited = data(["a"]);
    edited.sessions[0].notes = "пока шёл запрос";
    const res = applyRemote(sent, toRecords(edited), shadowOf(d), [
      { c: "sessions", id: "a", ts: 3, data: { ...d.sessions[0], notes: "с сервера" } },
    ]);
    expect(fromRecords(res.recs, edited).sessions[0].notes).toBe("пока шёл запрос");
    // Правка уйдёт в следующий обмен — уже поверх новой версии сервера.
    const next = diffAgainst(res.recs, res.shadow, 4, res.bases);
    expect(next).toHaveLength(1);
    expect(next[0].base).toBe(3);
    expect(res.pending).toBe(true);
  });
});

/** Силовая с двумя подходами — для сценариев с отметками «выполнено». */
function workout(done: [boolean, boolean], extra: Record<string, unknown> = {}) {
  const s = { ...newSession("2026-11-23", "strength"), id: "w", createdAt: "x", ...extra };
  s.exercises = [
    {
      id: "e1",
      exerciseId: "base:Жим сидя",
      notes: null,
      sets: [
        { id: "s1", weight: 40, reps: 10, done: done[0] },
        { id: "s2", weight: 40, reps: 10, done: done[1] },
      ],
    },
  ];
  return s;
}
const withSession = (s: ReturnType<typeof workout>): BackupData => ({ ...data([]), sessions: [s] });

describe("sync: конфликты", () => {
  it("diff отправляет base — версию сервера, на которой сделана правка", () => {
    const before = withSession(workout([false, false]));
    const after = withSession(workout([true, false]));
    const [ch] = diffAgainst(toRecords(after), shadowOf(before), 9, { "sessions\u0000w": 5 });
    expect(ch.base).toBe(5);
    // Новая запись — без base.
    const [fresh] = diffAgainst(toRecords(after), {}, 9, {});
    expect(fresh.base).toBeUndefined();
  });

  it("старая копия на другом устройстве не затирает отметки «выполнено» с телефона", () => {
    // База у ноутбука: подходы не отмечены. На телефоне (сервер) оба отмечены.
    // Ноутбук сам закрыл тренировку (автостоп) — поменялся endedAt.
    const base = withSession(workout([false, false]));
    const laptop = withSession(workout([false, false], { endedAt: "2026-11-23T10:00:00.000Z" }));
    const phone = workout([true, true]);
    const sent = toRecords(laptop);
    const changes = diffAgainst(sent, shadowOf(base), 10, { "sessions\u0000w": 5 });
    const res = applyRemote(sent, sent, shadowOf(base), [{ c: "sessions", id: "w", ts: 7, data: phone }], {
      bases: { "sessions\u0000w": 5 },
      conflicts: [{ c: "sessions", id: "w" }],
      changes,
    });
    const merged = fromRecords(res.recs, laptop).sessions[0];
    expect(merged.exercises[0].sets.map((x) => x.done)).toEqual([true, true]);
    expect(merged.endedAt).toBe("2026-11-23T10:00:00.000Z");
    expect(res.pending).toBe(true);
    expect(diffAgainst(res.recs, res.shadow, 11, res.bases)[0].base).toBe(7);
  });

  it("принятая правка: тень и base — версия сервера, повтор не нужен", () => {
    const base = withSession(workout([false, false]));
    const mine = withSession(workout([true, false]));
    const sent = toRecords(mine);
    const changes = diffAgainst(sent, shadowOf(base), 10, { "sessions\u0000w": 5 });
    const res = applyRemote(sent, sent, shadowOf(base), [{ c: "sessions", id: "w", ts: 10, data: mine.sessions[0] }], {
      bases: { "sessions\u0000w": 5 },
      changes,
    });
    expect(res.changed).toBe(false);
    expect(res.pending).toBe(false);
    expect(res.bases["sessions\u0000w"]).toBe(10);
  });
});

describe("merge3", () => {
  it("поле, поменянное с одной стороны, берётся оттуда", () => {
    expect(merge3({ a: 1, b: 1 }, { a: 2, b: 1 }, { a: 1, b: 3 })).toEqual({ a: 2, b: 3 });
  });

  it("одно поле поменяли обе стороны — побеждает своё", () => {
    expect(merge3({ a: 1 }, { a: 2 }, { a: 3 })).toEqual({ a: 2 });
  });

  it("списки по id: добавления с обеих сторон, удаление с одной", () => {
    const base = [{ id: "a", v: 1 }, { id: "b", v: 1 }];
    const local = [{ id: "a", v: 2 }, { id: "c", v: 1 }]; // b удалили, a поправили, c добавили
    const remote = [{ id: "a", v: 1 }, { id: "b", v: 1 }, { id: "d", v: 1 }]; // d добавили
    expect(merge3(base, local, remote)).toEqual([{ id: "a", v: 2 }, { id: "d", v: 1 }, { id: "c", v: 1 }]);
  });

  it("удалённое у себя, но поправленное на сервере, — возвращается", () => {
    const base = [{ id: "a", v: 1 }];
    expect(merge3(base, [], [{ id: "a", v: 2 }])).toEqual([{ id: "a", v: 2 }]);
  });

  it("новое с сервера встаёт на своё место по порядку", () => {
    const base = [{ id: "a" }, { id: "c" }];
    expect(merge3(base, base, [{ id: "a" }, { id: "b" }, { id: "c" }])).toEqual([{ id: "a" }, { id: "b" }, { id: "c" }]);
  });
});
