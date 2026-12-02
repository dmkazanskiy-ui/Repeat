// Синхронизация между устройствами через свой сервер (deploy/sync/server.py).
//
// Данные остаются локальными (IndexedDB), сервер — общая копия. Единица
// синхронизации — запись: тренировка, замер, программа и т. д. (коллекция + id).
// «Тень» — то, что было на сервере после прошлого обмена; по разнице с ней
// видно, что изменилось на этом устройстве, включая удаления.
//
// Конфликты. Раньше побеждала целая запись с более поздним временем обмена
// (last write wins): устройство со старой копией тренировки, поправив в ней
// что угодно (или просто закрыв её автостопом), затирало отметки «выполнено»,
// сделанные на телефоне. Теперь правка уходит с `base` — версией сервера, на
// которой она сделана. Если на сервере уже другая версия, он возвращает
// конфликт, и устройство сливает запись по полям (трёхстороннее слияние: база —
// тень, своё, серверное; подходы и упражнения — по id) и отправляет снова.
//
// Вход — аккаунт Telegram: в Mini App подпись initData, в браузере сессия,
// полученная входом через бота (см. lib/auth). Без паролей.
// Фото прогресса не синхронизируются (тяжёлые; остаются на устройстве).

import { useSyncExternalStore } from "react";
import { del, get, keys, set } from "./db";
import type { BackupData } from "./backup";
import { isConsentValid } from "./consent";
import { authAvailable, authHeader, sessionLost } from "./auth";

type Collection =
  | "sessions"
  | "customExercises"
  | "cardioKinds"
  | "mobilityKinds"
  | "bodyEntries"
  | "programs"
  | "recovery"
  | "plans"
  | "plannedSessions"
  | "inbox"
  | "settings";

interface Rec {
  c: Collection;
  id: string;
  json: string;
}

interface Change {
  c: Collection;
  id: string;
  ts: number;
  data: unknown;
  /** ts версии сервера, на которой сделана правка (нет — новая запись). */
  base?: number;
}

const SHADOW_KEY = "sync_shadow";
/** ts серверной версии каждой записи из тени — `base` для следующей правки. */
const BASE_KEY = "sync_base";
const REV_KEY = "sync_rev";
const EPOCH_KEY = "sync_epoch";
const RESET_NOTICE = "repeat_account_reset";
const ENDPOINT = "/api/sync";

const k = (c: string, id: string) => `${c}\u0000${id}`;

// ───────────── Данные ↔ записи ─────────────

/** Разложить данные приложения на записи. */
export function toRecords(d: BackupData): Map<string, Rec> {
  const out = new Map<string, Rec>();
  const put = (c: Collection, id: string, value: unknown) =>
    out.set(k(c, id), { c, id, json: JSON.stringify(value) });
  for (const s of d.sessions) put("sessions", s.id, s);
  for (const e of d.customExercises) put("customExercises", e.id, e);
  for (const a of d.cardioKinds) put("cardioKinds", a.name, a);
  for (const a of d.mobilityKinds) put("mobilityKinds", a.name, a);
  for (const b of d.bodyEntries) put("bodyEntries", b.id, b);
  for (const p of d.programs) put("programs", p.id, p);
  for (const r of d.recovery) put("recovery", r.id, r);
  for (const p of d.plans ?? []) put("plans", p.id, p);
  for (const p of d.plannedSessions ?? []) put("plannedSessions", p.id, p);
  for (const i of d.inbox ?? []) put("inbox", i.id, i);
  if (d.focusGoal != null) put("settings", "focusGoal", d.focusGoal);
  if (d.consent != null) put("settings", "consent", d.consent);
  if (d.morning != null) {
    put("settings", "morning", d.morning);
    put("settings", "watchImport", { enabled: d.morning.watchImport !== false, notify: d.morning.watchNotify !== false });
  }
  if (d.dayGoals != null) put("settings", "dayGoals", d.dayGoals);
  for (const [id, u] of Object.entries(d.exerciseUnits ?? {})) put("settings", `unit:${id}`, u);
  return out;
}

/** Собрать данные приложения из записей (порядок — как был локально, новые в конце). */
export function fromRecords(recs: Map<string, Rec>, order: BackupData): BackupData {
  const pick = <T>(c: Collection, prev: T[], idOf: (x: T) => string): T[] => {
    const seen = new Set<string>();
    const list: T[] = [];
    for (const x of prev) {
      const r = recs.get(k(c, idOf(x)));
      if (r) {
        list.push(JSON.parse(r.json) as T);
        seen.add(r.id);
      }
    }
    for (const r of recs.values()) {
      if (r.c === c && !seen.has(r.id)) list.push(JSON.parse(r.json) as T);
    }
    return list;
  };
  const goal = recs.get(k("settings", "focusGoal"));
  const consent = recs.get(k("settings", "consent"));
  const morning = recs.get(k("settings", "morning"));
  const dayGoals = recs.get(k("settings", "dayGoals"));
  return {
    sessions: pick("sessions", order.sessions, (s) => s.id),
    customExercises: pick("customExercises", order.customExercises, (e) => e.id),
    cardioKinds: pick("cardioKinds", order.cardioKinds, (a) => a.name),
    mobilityKinds: pick("mobilityKinds", order.mobilityKinds, (a) => a.name),
    bodyEntries: pick("bodyEntries", order.bodyEntries, (b) => b.id),
    programs: pick("programs", order.programs, (p) => p.id),
    recovery: pick("recovery", order.recovery, (r) => r.id),
    plans: pick("plans", order.plans ?? [], (p) => p.id),
    plannedSessions: pick("plannedSessions", order.plannedSessions ?? [], (p) => p.id),
    inbox: pick("inbox", order.inbox ?? [], (i) => i.id),
    focusGoal: goal ? (JSON.parse(goal.json) as BackupData["focusGoal"]) : null,
    consent: consent ? (JSON.parse(consent.json) as BackupData["consent"]) : null,
    morning: morning ? (JSON.parse(morning.json) as BackupData["morning"]) : null,
    dayGoals: dayGoals ? (JSON.parse(dayGoals.json) as BackupData["dayGoals"]) : null,
    exerciseUnits: Object.fromEntries(
      [...recs.values()]
        .filter((r) => r.c === "settings" && r.id.startsWith("unit:"))
        .map((r) => [r.id.slice(5), JSON.parse(r.json)]),
    ),
  };
}

/** Что изменилось относительно тени: новые/правленые и удалённые записи. */
export function diffAgainst(
  cur: Map<string, Rec>,
  shadow: Record<string, string>,
  ts: number,
  bases: Record<string, number> = {},
): Change[] {
  const changes: Change[] = [];
  for (const [key, r] of cur) {
    if (shadow[key] !== r.json) {
      const ch: Change = { c: r.c, id: r.id, ts, data: JSON.parse(r.json) };
      if (shadow[key] != null && bases[key] != null) ch.base = bases[key];
      changes.push(ch);
    }
  }
  for (const key of Object.keys(shadow)) {
    if (!cur.has(key)) {
      const [c, id] = key.split("\u0000");
      changes.push({ c: c as Collection, id, ts, data: null });
    }
  }
  return changes;
}

// ───────────── Трёхстороннее слияние ─────────────

type Json = null | boolean | number | string | Json[] | { [k: string]: Json };

const isObj = (v: unknown): v is Record<string, Json> =>
  v != null && typeof v === "object" && !Array.isArray(v);
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
const idOf = (v: unknown): string | null => (isObj(v) && typeof v.id === "string" ? v.id : null);
const byIds = (v: unknown): v is Json[] => Array.isArray(v) && v.every((x) => idOf(x) != null);

/**
 * Слить своё и серверное относительно общей базы. Поле, которое поменяли
 * только на одной стороне, берётся оттуда; объекты сливаются по ключам,
 * списки объектов с id (упражнения, подходы) — по id, с учётом добавлений и
 * удалений на каждой стороне. Если одно и то же поле поменяли по-разному
 * обе стороны — побеждает своё (правка на этом устройстве свежее в руках).
 * `undefined` — поля/записи нет.
 */
export function merge3(base: unknown, local: unknown, remote: unknown): unknown {
  if (same(local, remote)) return local;
  if (same(base, local)) return remote;
  if (same(base, remote)) return local;
  if (isObj(local) && isObj(remote)) {
    const b = isObj(base) ? base : {};
    const out: Record<string, unknown> = {};
    for (const key of new Set([...Object.keys(local), ...Object.keys(remote)])) {
      const v = merge3(b[key], local[key], remote[key]);
      if (v !== undefined) out[key] = v;
    }
    return out;
  }
  if (byIds(local) && byIds(remote)) {
    const b = byIds(base) ? base : [];
    const bMap = new Map(b.map((x) => [idOf(x)!, x]));
    const lMap = new Map(local.map((x) => [idOf(x)!, x]));
    const rMap = new Map(remote.map((x) => [idOf(x)!, x]));
    const out: unknown[] = [];
    const pushMerged = (id: string) => {
      const inBase = bMap.has(id);
      const l = lMap.get(id);
      const r = rMap.get(id);
      // Удалили на одной стороне и не трогали на другой — удаляем.
      if (l === undefined && inBase && same(bMap.get(id), r)) return;
      if (r === undefined && inBase && same(bMap.get(id), l)) return;
      const v = l === undefined ? r : r === undefined ? l : merge3(bMap.get(id), l, r);
      if (v !== undefined) out.push(v);
    };
    // Порядок — свой; новое с сервера вставляем после соседа, за которым оно шло там.
    const order = local.map((x) => idOf(x)!);
    remote.forEach((x, i) => {
      const id = idOf(x)!;
      if (lMap.has(id) || bMap.has(id)) return;
      // Ближайший предыдущий элемент сервера, который есть у нас.
      let at = -1;
      for (let j = i - 1; j >= 0 && at < 0; j--) at = order.indexOf(idOf(remote[j])!);
      order.splice(at + 1, 0, id);
    });
    for (const id of order) pushMerged(id);
    // Удалённое у себя, но поправленное на сервере, — возвращаем (правка важнее).
    for (const x of remote) {
      const id = idOf(x)!;
      if (!order.includes(id)) pushMerged(id);
    }
    return out;
  }
  return local;
}

/**
 * Применить ответ сервера к актуальным локальным данным. Тень и базы всегда
 * принимают серверную версию; локальная запись — результат слияния: база —
 * то, что мы отправили (если сервер это принял), иначе прежняя тень. Так
 * правка, сделанная во время запроса, и правка с другого устройства не
 * затирают друг друга. `pending` — после слияния есть что отправить снова.
 */
export function applyRemote(
  sent: Map<string, Rec>,
  latest: Map<string, Rec>,
  shadow: Record<string, string>,
  remote: Change[],
  options: { bases?: Record<string, number>; conflicts?: Array<{ c: string; id: string }>; changes?: Change[] } = {},
): { recs: Map<string, Rec>; shadow: Record<string, string>; bases: Record<string, number>; changed: boolean; pending: boolean } {
  const recs = new Map(latest);
  const nextShadow = { ...shadow };
  const bases = { ...(options.bases ?? {}) };
  const conflicted = new Set((options.conflicts ?? []).map((x) => k(x.c, x.id)));
  const sentKeys = new Set((options.changes ?? []).map((x) => k(x.c, x.id)));
  let changed = false;
  let pending = false;
  for (const ch of remote) {
    const key = k(ch.c, ch.id);
    const accepted = sentKeys.has(key) && !conflicted.has(key);
    const baseJson = accepted ? (sent.get(key)?.json ?? null) : (shadow[key] ?? null);
    const localJson = latest.get(key)?.json ?? null;
    const remoteJson = ch.data == null ? null : JSON.stringify(ch.data);

    if (remoteJson == null) {
      delete nextShadow[key];
      delete bases[key];
    } else {
      nextShadow[key] = remoteJson;
      bases[key] = ch.ts;
    }

    let nextJson: string | null;
    if (localJson === baseJson) nextJson = remoteJson;
    else if (remoteJson === baseJson || localJson === remoteJson) nextJson = localJson;
    else if (localJson == null) nextJson = remoteJson; // удалено у себя, а там правили — возвращаем
    else if (remoteJson == null) nextJson = localJson; // удалено там, а здесь правили — оставляем
    else {
      const merged = merge3(
        baseJson == null ? undefined : JSON.parse(baseJson),
        JSON.parse(localJson),
        JSON.parse(remoteJson),
      );
      nextJson = JSON.stringify(merged);
    }

    if (nextJson == null) {
      if (recs.delete(key)) changed = true;
    } else if (localJson !== nextJson) {
      recs.set(key, { c: ch.c, id: ch.id, json: nextJson });
      changed = true;
    }
    if (nextJson !== (nextShadow[key] ?? null)) pending = true;
  }
  return { recs, shadow: nextShadow, bases, changed, pending };
}

// ───────────── Статус для интерфейса ─────────────

export type SyncState =
  | { kind: "off" }
  | { kind: "syncing"; last: number | null }
  | { kind: "ok"; last: number }
  | { kind: "error"; last: number | null; message: string };

let state: SyncState = { kind: "off" };
const listeners = new Set<() => void>();
function setState(next: SyncState) {
  state = next;
  listeners.forEach((l) => l());
}

export function useSyncState(): SyncState {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => state,
  );
}

export function syncAvailable(): boolean {
  return authAvailable();
}

// ───────────── Обмен ─────────────

export type SyncResult = { kind: "data"; data: BackupData } | { kind: "reset" } | null;

let running: Promise<SyncResult> | null = null;
let again = false;
/** Выключено на время удаления аккаунта — чтобы обмен не залил данные обратно. */
let disabled = false;

/**
 * Один обмен с сервером. `getLocal` — актуальные данные приложения (читается
 * и до, и после запроса). Возвращает новые данные, если с сервера пришли
 * изменения, иначе null. Параллельные вызовы склеиваются.
 */
export function runSync(getLocal: () => BackupData): Promise<SyncResult> {
  if (!syncAvailable() || disabled) return Promise.resolve(null);
  if (running) {
    again = true;
    return running;
  }
  // Без согласия на обработку данных на сервер ничего не уходит.
  if (!isConsentValid(getLocal().consent)) return Promise.resolve(null);
  running = (async () => {
    let result: SyncResult = null;
    try {
      do {
        again = false;
        const r = await exchange(getLocal);
        if (r) result = r;
        if (r?.kind === "reset") break;
        // Пришли данные — дальше обменивается уже приложение, применив их:
        // getLocal() до применения вернул бы старую копию, и она ушла бы на
        // сервер поверх только что слитой. Повтор запустит правка состояния.
        if (r?.kind === "data") break;
      } while (again && !disabled);
    } finally {
      running = null;
    }
    return result;
  })();
  return running;
}

async function exchange(getLocal: () => BackupData): Promise<SyncResult> {
  const last = state.kind === "ok" ? state.last : state.kind === "off" ? null : state.last;
  setState({ kind: "syncing", last });
  try {
    const shadow = (await get<Record<string, string>>(SHADOW_KEY)) ?? {};
    const storedBases = await get<Record<string, number>>(BASE_KEY);
    const prevBases = storedBases ?? {};
    // Баз ещё нет (первый обмен после обновления) — забираем всё с нуля, чтобы
    // узнать версии всех записей; иначе старые записи шли бы без base.
    const since = storedBases ? ((await get<number>(REV_KEY)) ?? 0) : 0;
    const epoch = (await get<string>(EPOCH_KEY)) ?? null;
    const sent = toRecords(getLocal());
    const changes = diffAgainst(sent, shadow, Date.now(), prevBases);

    const payload = JSON.stringify({ since, epoch, changes });
    const res = await fetch(ENDPOINT, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: authHeader() ?? "" },
      body: payload,
      // Запрос доживает до сервера, даже если приложение свернули/закрыли
      // (у keepalive предел тела 64 КБ — большие пачки идут обычным запросом).
      keepalive: payload.length < 60_000,
    });
    if (!res.ok) {
      const code = res.status;
      if (code === 401 || code === 403) sessionLost();
      throw new Error(code === 401 ? "auth" : code === 403 ? "blocked" : code === 413 ? "quota" : code === 429 ? "rate" : `http ${code}`);
    }
    const body = (await res.json()) as
      | { reset: true; epoch: string | null }
      | { reset?: undefined; epoch: string; rev: number; changes: Change[]; conflicts?: Array<{ c: string; id: string }> };
    if (body.reset) {
      // Аккаунт удалили на другом устройстве — стираем и здесь.
      await wipeLocal();
      return { kind: "reset" };
    }
    if (disabled) return null;

    const local = getLocal();
    const applied = applyRemote(sent, toRecords(local), shadow, body.changes, {
      bases: prevBases,
      conflicts: body.conflicts,
      changes,
    });
    // Слили конфликт или правка пришла во время запроса — отправить ещё раз.
    if (applied.pending) again = true;
    await set(SHADOW_KEY, applied.shadow);
    await set(BASE_KEY, applied.bases);
    await set(REV_KEY, body.rev);
    await set(EPOCH_KEY, body.epoch);
    setState({ kind: "ok", last: Date.now() });
    return applied.changed ? { kind: "data", data: fromRecords(applied.recs, local) } : null;
  } catch (e) {
    setState({ kind: "error", last, message: e instanceof Error ? e.message : String(e) });
    return null;
  }
}

// ───────────── Удаление аккаунта ─────────────

/** Стереть все данные приложения на этом устройстве (IndexedDB целиком). */
async function wipeLocal(): Promise<void> {
  for (const key of await keys()) await del(key);
  try {
    localStorage.setItem(RESET_NOTICE, "1");
  } catch {
    /* приватный режим — не страшно */
  }
}

/** Показать ли после перезагрузки «аккаунт удалён» (читается один раз). */
export function takeResetNotice(): boolean {
  try {
    const v = localStorage.getItem(RESET_NOTICE);
    localStorage.removeItem(RESET_NOTICE);
    return v === "1";
  } catch {
    return false;
  }
}

/**
 * Удалить аккаунт: данные и копии на сервере, затем всё на этом устройстве.
 * Другие устройства сотрут у себя данные при следующем обмене (новый epoch).
 * Без входа сервера нет — стираем только локальное.
 */
export async function deleteAccount(): Promise<void> {
  disabled = true;
  try {
    await running?.catch(() => null);
    if (syncAvailable()) {
      const res = await fetch("/api/account/delete", {
        method: "POST",
        headers: { Authorization: authHeader() ?? "" },
      });
      if (!res.ok) throw new Error(`http ${res.status}`);
    }
    await wipeLocal();
  } catch (e) {
    disabled = false;
    throw e;
  }
}
