// Показатели тренировки с часов: что показать крупно на «Общем» для каждого
// вида и как разложить всё остальное по подкатегориям «Статистики».
// Чего нет в источнике — того нет в списке (ни нулей, ни прочерков).
import { L } from "./i18n";
import { cardioDiscipline } from "./analytics/cardio";
import { clock, pace, type DetailDoc } from "./activityDetail";
import type { Session } from "./types";

export type Disc = "run" | "walk" | "bike" | "swim" | "strength" | "other";

export function activityDisc(session: Session, doc?: DetailDoc | null): Disc {
  if (session.kind === "strength") return "strength";
  const d = cardioDiscipline(session);
  if (d) return d;
  const sport = String(doc?.sportType ?? "").toLowerCase();
  if (/swim/.test(sport)) return "swim";
  if (/cycl|bik|ride/.test(sport)) return "bike";
  if (/run/.test(sport)) return "run";
  if (/walk|hik/.test(sport)) return "walk";
  if (/strength/.test(sport)) return "strength";
  return "other";
}

export type MetricGroup = "time" | "pace" | "hr" | "power" | "tech" | "swim" | "strength" | "elev" | "load" | "body";

export const METRIC_GROUPS: MetricGroup[] = ["time", "pace", "hr", "power", "tech", "swim", "strength", "elev", "load", "body"];

export const GROUP_LABELS: Record<MetricGroup, string> = {
  get time() { return L("Время и дистанция", "Time & distance"); },
  get pace() { return L("Темп и скорость", "Pace & speed"); },
  get hr() { return L("Пульс", "Heart rate"); },
  get power() { return L("Мощность", "Power"); },
  get tech() { return L("Техника", "Technique"); },
  get swim() { return L("Бассейн", "Pool"); },
  get strength() { return L("Подходы", "Sets"); },
  get elev() { return L("Рельеф", "Elevation"); },
  get load() { return L("Нагрузка", "Load"); },
  get body() { return L("Тело", "Body"); },
};

export interface Metric {
  key: string;
  group: MetricGroup;
  /** Короткая подпись: в сетке «Общего» 3 колонки по ~100 px. */
  label: string;
  /** Полная подпись — в строке списка «Статистики». */
  long?: string;
  /** Одно число: составные «155 / 173» ломали колонки — второе уходит в sub. */
  value: string;
  unit?: string;
  /** Вторичная строка: «макс 173», «спуск 20». */
  sub?: string;
}

const dec = (v: number, n = 1) => v.toFixed(n).replace(".", L(",", "."));
const signed = (v: number) => `${v > 0 ? "+" : v < 0 ? "−" : ""}${Math.abs(Math.round(v))}`;

/** Секунды на 100 м → «1:52». */
export function pace100(secPer100: number | null | undefined): string {
  if (secPer100 == null || !Number.isFinite(secPer100) || secPer100 <= 0 || secPer100 > 1200) return "—";
  return clock(Math.round(secPer100));
}

/** Средняя скорость, м/с — из сводки или дистанция / активное время. */
export function avgSpeed(doc: DetailDoc): number | null {
  const s = doc.summary;
  const n = (k: string) => (typeof s[k] === "number" ? (s[k] as number) : null);
  const v = n("avgSpeed");
  if (v != null && v > 0) return v;
  const d = n("distanceM");
  const t = n("timerSec");
  return d && t && d > 20 ? d / t : null;
}

/** Все показатели в порядке групп; какие есть. */
export function metrics(doc: DetailDoc, disc: Disc): Metric[] {
  const s = doc.summary;
  const n = (k: string) => (typeof s[k] === "number" && Number.isFinite(s[k] as number) ? (s[k] as number) : null);
  const out: Metric[] = [];
  const add = (key: string, group: MetricGroup, label: string, value: string | null, unit?: string, extra?: { sub?: string | null; long?: string }) => {
    if (value != null) out.push({ key, group, label, value, unit, ...(extra?.sub ? { sub: extra.sub } : {}), ...(extra?.long ? { long: extra.long } : {}) });
  };
  /** Значимое число: ноль у силовой («Повторов 0», «Шаги 0») — это «нет данных», а не результат. */
  const pos = (k: string) => (n(k) != null && n(k)! > 0 ? n(k)! : null);
  const r = (v: number | null) => (v == null ? null : String(Math.round(v)));
  const maxOf = (k: string) => (pos(k) != null ? L(`макс ${Math.round(pos(k)!)}`, `max ${Math.round(pos(k)!)}`) : null);
  const run = disc === "run" || disc === "walk";
  // Время и дистанция
  const dist = n("distanceM");
  if (dist != null && dist > 0) {
    if (disc === "swim") add("distance", "time", L("Дистанция", "Distance"), String(Math.round(dist)), L("м", "m"));
    else add("distance", "time", L("Дистанция", "Distance"), dec(dist / 1000, 2), L("км", "km"));
  }
  add("timer", "time", L("Время", "Time"), n("timerSec") != null ? clock(n("timerSec")) : null, undefined, { long: L("Активное время", "Active time") });
  const el = n("elapsedSec");
  const tm = n("timerSec");
  // Полное время — только когда отличается от активного (были паузы).
  add("elapsed", "time", L("С паузами", "Elapsed"), el != null && (tm == null || Math.abs(el - tm) >= 30) ? clock(el) : null, undefined, { long: L("Полное время с паузами", "Elapsed time") });
  // Темп и скорость
  const spd = avgSpeed(doc);
  if (spd != null) {
    if (run) add("pace", "pace", L("Темп", "Pace"), pace(n("avgPaceSec") ?? 1000 / spd), L("/км", "/km"));
    else if (disc === "swim") add("pace100", "pace", L("Темп", "Pace"), pace100(100 / spd), L("/100 м", "/100 m"));
    else add("speed", "pace", L("Скорость", "Speed"), dec(spd * 3.6), L("км/ч", "km/h"));
    if (pos("maxSpeed") != null && disc === "bike") add("maxSpeed", "pace", L("Макс. скорость", "Max speed"), dec(n("maxSpeed")! * 3.6), L("км/ч", "km/h"), { long: L("Максимальная скорость", "Max speed") });
  }
  if (run) {
    add("movingPace", "pace", L("В движении", "Moving"), n("movingPaceSec") != null ? pace(n("movingPaceSec")) : null, L("/км", "/km"), { long: L("Темп в движении", "Moving pace") });
    add("gap", "pace", L("По рельефу", "Grade-adj."), n("gapSec") != null ? pace(n("gapSec")) : null, L("/км", "/km"), { long: L("Темп с поправкой на рельеф", "Grade-adjusted pace") });
    add("effortPace", "pace", L("Темп усилия", "Effort pace"), n("effortPaceSec") != null ? pace(n("effortPaceSec")) : null, L("/км", "/km"));
  }
  // Пульс
  add("hr", "hr", L("Пульс", "Heart rate"), r(pos("avgHr")), L("уд/мин", "bpm"), { sub: maxOf("maxHr"), long: L("Средний пульс", "Average heart rate") });
  // Мощность
  add("power", "power", L("Мощность", "Power"), r(pos("avgPower")), L("Вт", "W"), { sub: maxOf("maxPower"), long: L("Средняя мощность", "Average power") });
  add("np", "power", L("Нормализ.", "Normalized"), r(pos("normPower")), L("Вт", "W"), { long: L("Нормализованная мощность", "Normalized power") });
  // Техника
  const cadUnit = disc === "bike" ? L("об/мин", "rpm") : disc === "swim" ? L("гр/мин", "spm") : L("шаг/мин", "spm");
  add("cadence", "tech", L("Каденс", "Cadence"), r(pos("avgCadence")), cadUnit, { sub: maxOf("maxCadence"), long: L("Средний каденс", "Average cadence") });
  add("stride", "tech", L("Шаг", "Stride"), pos("avgStrideM") != null ? dec(n("avgStrideM")!, 2) : null, L("м", "m"), { long: L("Длина шага", "Stride length") });
  add("gct", "tech", L("Контакт", "Contact"), r(pos("avgStanceTimeMs")), L("мс", "ms"), { long: L("Контакт с землёй", "Ground contact time") });
  add("vo", "tech", L("Колебания", "Oscillation"), pos("avgVerticalOscillationCm") != null ? dec(n("avgVerticalOscillationCm")!) : null, L("см", "cm"), { long: L("Вертикальные колебания", "Vertical oscillation") });
  add("vr", "tech", L("Верт. отнош.", "Vert. ratio"), pos("avgVerticalRatio") != null ? dec(n("avgVerticalRatio")!) : null, "%", { long: L("Вертикальное соотношение", "Vertical ratio") });
  add("efficiency", "tech", L("Эффективность", "Efficiency"), r(pos("efficiencyPct")), "%");
  // Бассейн
  add("swolf", "swim", "SWOLF", pos("swolf") != null ? dec(n("swolf")!) : null);
  add("lengths", "swim", L("Бассейнов", "Lengths"), r(pos("activeLengths")), undefined, { sub: pos("poolLengthM") != null ? L(`по ${Math.round(n("poolLengthM")!)} м`, `${Math.round(n("poolLengthM")!)} m`) : null });
  add("strokesLen", "swim", L("Гребков", "Strokes"), pos("avgStrokesPerLength") != null ? dec(n("avgStrokesPerLength")!) : null, undefined, { sub: L("за бассейн", "per length"), long: L("Гребков за бассейн", "Strokes per length") });
  add("strokes", "swim", L("Всего гребков", "Total strokes"), r(pos("strokes")));
  // Подходы
  add("sets", "strength", L("Подходы", "Sets"), r(pos("totalSets")));
  add("reps", "strength", L("Повторы", "Reps"), r(pos("totalReps")));
  // Рельеф
  add("gain", "elev", L("Набор", "Gain"), r(pos("ascentM")), L("м", "m"), { sub: pos("descentM") != null ? L(`спуск ${Math.round(n("descentM")!)}`, `loss ${Math.round(n("descentM")!)}`) : null, long: L("Набор высоты", "Elevation gain") });
  if (n("minAltM") != null && n("maxAltM") != null)
    add("alt", "elev", L("Высота", "Elevation"), `${Math.round(n("minAltM")!)}–${Math.round(n("maxAltM")!)}`, L("м", "m"), { long: L("Высота над морем", "Elevation range") });
  // Нагрузка
  add("load", "load", L("Нагрузка", "Load"), pos("trainingLoad") != null && n("trainingLoad")! >= 1 ? r(n("trainingLoad")) : null);
  // Эффект 0,0 / 0,0 (силовая, йога) — часы его не считали; показываем, только если хоть один больше нуля.
  const te = (pos("aerobicTE") ?? 0) >= 0.1 || (pos("anaerobicTE") ?? 0) >= 0.1;
  add("aerTE", "load", L("Аэробный", "Aerobic"), te && n("aerobicTE") != null ? dec(n("aerobicTE")!) : null, undefined, { sub: te && n("aerobicTE") != null ? teWord(n("aerobicTE")!) : null, long: L("Аэробный эффект", "Aerobic effect") });
  add("anaerTE", "load", L("Анаэробный", "Anaerobic"), te && n("anaerobicTE") != null ? dec(n("anaerobicTE")!) : null, undefined, { sub: te && n("anaerobicTE") != null ? teWord(n("anaerobicTE")!) : null, long: L("Анаэробный эффект", "Anaerobic effect") });
  add("vo2", "load", "VO2max", n("vo2max") != null ? String(Math.round(n("vo2max")!)) : null);
  // Тело
  add("calories", "body", L("Калории", "Calories"), r(pos("calories")), L("ккал", "kcal"));
  add("bb", "body", "Body Battery", n("bodyBatteryDelta") != null ? signed(n("bodyBatteryDelta")!) : null);
  add("sweat", "body", L("Пот", "Sweat"), r(pos("sweatMl")), L("мл", "ml"), { long: L("Потеря жидкости", "Sweat loss") });
  const im = (n("moderateMin") ?? 0) + 2 * (n("vigorousMin") ?? 0);
  add("im", "body", L("Интенсивн.", "Intensity"), im > 0 ? String(Math.round(im)) : null, L("мин", "min"), { long: L("Минуты интенсивности", "Intensity minutes") });
  add("resp", "body", L("Дыхание", "Respiration"), r(pos("avgRespiration")), L("вд/мин", "brpm"));
  add("stress", "body", L("Стресс", "Stress"), r(pos("avgStress")));
  add("steps", "body", L("Шаги", "Steps"), pos("steps") != null ? Math.round(n("steps")!).toLocaleString("ru-RU") : null);
  if (n("minTempC") != null || n("maxTempC") != null)
    add("temp", "body", L("Температура", "Temperature"), `${n("minTempC") != null ? Math.round(n("minTempC")!) : "—"}…${n("maxTempC") != null ? Math.round(n("maxTempC")!) : "—"}`, "°C");
  return out;
}

/** Главное для вида — крупно на «Общем» (до 6). */
const HERO: Record<Disc, string[]> = {
  run: ["distance", "timer", "pace", "hr", "cadence", "calories"],
  walk: ["distance", "timer", "pace", "hr", "steps", "calories"],
  bike: ["distance", "timer", "speed", "hr", "power", "calories"],
  swim: ["distance", "timer", "pace100", "swolf", "hr", "calories"],
  strength: ["timer", "sets", "reps", "hr", "calories", "load"],
  other: ["timer", "distance", "hr", "calories", "load", "aerTE"],
};

export function heroMetrics(all: Metric[], disc: Disc): Metric[] {
  const by = new Map(all.map((m) => [m.key, m]));
  const out = HERO[disc].map((k) => by.get(k)).filter((m): m is Metric => m != null);
  for (const m of all) {
    if (out.length >= 6) break;
    if (!out.includes(m) && m.group !== "elev" && m.key !== "elapsed") out.push(m);
  }
  return out.slice(0, 6);
}

// ───────────── Эффект тренировки (Garmin / Firstbeat) ─────────────

export const FOCUS_LABELS: Record<string, string> = {
  get RECOVERY() { return L("Восстановление", "Recovery"); },
  get AEROBIC_BASE() { return L("Аэробная база", "Base"); },
  get TEMPO() { return L("Темп", "Tempo"); },
  get LACTATE_THRESHOLD() { return L("Порог", "Threshold"); },
  get VO2MAX() { return L("МПК (VO2max)", "VO2 max"); },
  get ANAEROBIC_CAPACITY() { return L("Анаэробная ёмкость", "Anaerobic"); },
  get SPRINT() { return L("Спринт", "Sprint"); },
};

/** Подпись к эффекту 0–5 (шкала Firstbeat). */
export function teWord(v: number): string {
  if (v < 1) return L("нет эффекта", "no effect");
  if (v < 2) return L("небольшой", "minor");
  if (v < 3) return L("поддерживает", "maintaining");
  if (v < 4) return L("улучшает", "improving");
  if (v < 5) return L("сильно улучшает", "highly improving");
  return L("перегрузка", "overreaching");
}

// ───────────── Лучшие отрезки ─────────────

export const BEST_LABEL: Record<string, string> = {
  get "5"() { return L("5 с", "5 s"); },
  get "60"() { return L("1 мин", "1 min"); },
  get "300"() { return L("5 мин", "5 min"); },
  get "600"() { return L("10 мин", "10 min"); },
  get "1200"() { return L("20 мин", "20 min"); },
  get "3600"() { return L("60 мин", "60 min"); },
};

// ───────────── Силовая: категории упражнений Garmin ─────────────

const CATEGORY_RU: Record<string, string> = {
  BENCH_PRESS: "Жим лёжа", CALF_RAISE: "Икры", CARDIO: "Кардио", CARRY: "Переноска", CHOP: "Рубка", CORE: "Кор",
  CRUNCH: "Скручивания", CURL: "Сгибания на бицепс", DEADLIFT: "Становая тяга", FLYE: "Разводки", HIP_RAISE: "Ягодичный мост",
  HIP_STABILITY: "Стабильность таза", HIP_SWING: "Махи", HYPEREXTENSION: "Гиперэкстензия", LATERAL_RAISE: "Махи в стороны",
  LEG_CURL: "Сгибания ног", LEG_RAISE: "Подъёмы ног", LUNGE: "Выпады", OLYMPIC_LIFT: "Тяжёлая атлетика", PLANK: "Планка",
  PLYO: "Плиометрика", PULL_UP: "Подтягивания", PUSH_UP: "Отжимания", ROW: "Тяга", SHOULDER_PRESS: "Жим над головой",
  SHOULDER_STABILITY: "Стабильность плеч", SHRUG: "Шраги", SIT_UP: "Подъёмы корпуса", SQUAT: "Приседания", TOTAL_BODY: "Всё тело",
  TRICEPS_EXTENSION: "Разгибания на трицепс", WARM_UP: "Разминка", RUN: "Бег", LAT_PULLDOWN: "Тяга верхнего блока", UNKNOWN: "Без названия",
};

export function categoryLabel(cat: string | null | undefined, sub?: string | null): string {
  const key = sub && CATEGORY_RU[sub] ? sub : cat ?? "UNKNOWN";
  if (L("ru", "en") === "ru" && CATEGORY_RU[key]) return CATEGORY_RU[key];
  return key.toLowerCase().replace(/_/g, " ").replace(/^./, (c) => c.toUpperCase());
}

export const STROKE_LABELS: Record<string, string> = {
  get freestyle() { return L("Кроль", "Free"); },
  get backstroke() { return L("На спине", "Back"); },
  get breaststroke() { return L("Брасс", "Breast"); },
  get butterfly() { return L("Баттерфляй", "Fly"); },
  get drill() { return L("Упражнение", "Drill"); },
  get mixed() { return L("Смешанно", "Mixed"); },
  get im() { return L("Комплекс", "IM"); },
};
