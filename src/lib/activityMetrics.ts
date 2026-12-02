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
  label: string;
  value: string;
  unit?: string;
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
  const add = (key: string, group: MetricGroup, label: string, value: string | null, unit?: string) => {
    if (value != null) out.push({ key, group, label, value, unit });
  };
  const run = disc === "run" || disc === "walk";
  // Время и дистанция
  const dist = n("distanceM");
  if (dist != null && dist > 0) {
    if (disc === "swim") add("distance", "time", L("Дистанция", "Distance"), String(Math.round(dist)), L("м", "m"));
    else add("distance", "time", L("Дистанция", "Distance"), dec(dist / 1000, 2), L("км", "km"));
  }
  add("timer", "time", L("Активное время", "Active time"), n("timerSec") != null ? clock(n("timerSec")) : null);
  add("elapsed", "time", L("Полное время", "Elapsed"), n("elapsedSec") != null ? clock(n("elapsedSec")) : null);
  // Темп и скорость
  const spd = avgSpeed(doc);
  if (spd != null) {
    if (run) add("pace", "pace", L("Темп", "Pace"), pace(n("avgPaceSec") ?? 1000 / spd), L("/км", "/km"));
    else if (disc === "swim") add("pace100", "pace", L("Темп", "Pace"), pace100(100 / spd), L("/100 м", "/100 m"));
    else add("speed", "pace", L("Скорость", "Speed"), dec(spd * 3.6), L("км/ч", "km/h"));
    if (n("maxSpeed") != null && disc === "bike") add("maxSpeed", "pace", L("Макс. скорость", "Max speed"), dec(n("maxSpeed")! * 3.6), L("км/ч", "km/h"));
  }
  if (run) {
    add("movingPace", "pace", L("Темп движения", "Moving pace"), n("movingPaceSec") != null ? pace(n("movingPaceSec")) : null, L("/км", "/km"));
    add("gap", "pace", L("Темп по рельефу", "Grade-adj. pace"), n("gapSec") != null ? pace(n("gapSec")) : null, L("/км", "/km"));
    add("effortPace", "pace", L("Темп усилия", "Effort pace"), n("effortPaceSec") != null ? pace(n("effortPaceSec")) : null, L("/км", "/km"));
  }
  // Пульс
  if (n("avgHr") != null) add("hr", "hr", L("Пульс ср / макс", "HR avg / max"), `${Math.round(n("avgHr")!)} / ${n("maxHr") != null ? Math.round(n("maxHr")!) : "—"}`, L("уд/мин", "bpm"));
  // Мощность
  if (n("avgPower") != null) add("power", "power", L("Мощность ср / макс", "Power avg / max"), `${Math.round(n("avgPower")!)} / ${n("maxPower") != null ? Math.round(n("maxPower")!) : "—"}`, L("Вт", "W"));
  add("np", "power", L("Нормализованная", "Normalized"), n("normPower") != null ? String(Math.round(n("normPower")!)) : null, L("Вт", "W"));
  // Техника
  const cadUnit = disc === "bike" ? L("об/мин", "rpm") : disc === "swim" ? L("гр/мин", "spm") : L("шаг/мин", "spm");
  if (n("avgCadence") != null) add("cadence", "tech", L("Каденс ср / макс", "Cadence avg / max"), `${Math.round(n("avgCadence")!)} / ${n("maxCadence") != null ? Math.round(n("maxCadence")!) : "—"}`, cadUnit);
  add("stride", "tech", L("Длина шага", "Stride"), n("avgStrideM") != null ? dec(n("avgStrideM")!, 2) : null, L("м", "m"));
  add("gct", "tech", L("Контакт с землёй", "Ground contact"), n("avgStanceTimeMs") != null ? String(Math.round(n("avgStanceTimeMs")!)) : null, L("мс", "ms"));
  add("vo", "tech", L("Верт. колебания", "Vert. oscillation"), n("avgVerticalOscillationCm") != null ? dec(n("avgVerticalOscillationCm")!) : null, L("см", "cm"));
  add("vr", "tech", L("Верт. соотношение", "Vert. ratio"), n("avgVerticalRatio") != null ? dec(n("avgVerticalRatio")!) : null, "%");
  add("efficiency", "tech", L("Эффективность", "Efficiency"), n("efficiencyPct") != null ? String(Math.round(n("efficiencyPct")!)) : null, "%");
  // Бассейн
  add("swolf", "swim", "SWOLF", n("swolf") != null ? dec(n("swolf")!) : null);
  add("lengths", "swim", L("Бассейнов", "Lengths"), n("activeLengths") != null ? String(Math.round(n("activeLengths")!)) : null);
  add("pool", "swim", L("Бассейн", "Pool"), n("poolLengthM") != null ? String(Math.round(n("poolLengthM")!)) : null, L("м", "m"));
  add("strokesLen", "swim", L("Гребков за бассейн", "Strokes / length"), n("avgStrokesPerLength") != null ? dec(n("avgStrokesPerLength")!) : null);
  add("strokes", "swim", L("Гребков всего", "Total strokes"), n("strokes") != null ? String(Math.round(n("strokes")!)) : null);
  // Подходы
  add("sets", "strength", L("Подходов", "Sets"), n("totalSets") != null ? String(Math.round(n("totalSets")!)) : null);
  add("reps", "strength", L("Повторов", "Reps"), n("totalReps") != null ? String(Math.round(n("totalReps")!)) : null);
  // Рельеф
  if (n("ascentM") != null || n("descentM") != null)
    add("gain", "elev", L("Набор / спуск", "Gain / loss"), `${n("ascentM") != null ? Math.round(n("ascentM")!) : "—"} / ${n("descentM") != null ? Math.round(n("descentM")!) : "—"}`, L("м", "m"));
  if (n("minAltM") != null || n("maxAltM") != null)
    add("alt", "elev", L("Высота мин / макс", "Elevation min / max"), `${n("minAltM") != null ? Math.round(n("minAltM")!) : "—"} / ${n("maxAltM") != null ? Math.round(n("maxAltM")!) : "—"}`, L("м", "m"));
  // Нагрузка
  add("load", "load", L("Нагрузка", "Load"), n("trainingLoad") != null ? String(Math.round(n("trainingLoad")!)) : null);
  add("aerTE", "load", L("Аэробный эффект", "Aerobic TE"), n("aerobicTE") != null ? dec(n("aerobicTE")!) : null);
  add("anaerTE", "load", L("Анаэробный эффект", "Anaerobic TE"), n("anaerobicTE") != null ? dec(n("anaerobicTE")!) : null);
  add("vo2", "load", "VO2max", n("vo2max") != null ? String(Math.round(n("vo2max")!)) : null);
  // Тело
  add("calories", "body", L("Калории", "Calories"), n("calories") != null ? String(Math.round(n("calories")!)) : null, L("ккал", "kcal"));
  add("bb", "body", "Body Battery", n("bodyBatteryDelta") != null ? signed(n("bodyBatteryDelta")!) : null);
  add("sweat", "body", L("Потеря жидкости", "Sweat loss"), n("sweatMl") != null ? String(Math.round(n("sweatMl")!)) : null, L("мл", "ml"));
  const im = (n("moderateMin") ?? 0) + 2 * (n("vigorousMin") ?? 0);
  add("im", "body", L("Минуты интенсивности", "Intensity min"), n("moderateMin") != null || n("vigorousMin") != null ? String(Math.round(im)) : null);
  add("resp", "body", L("Дыхание", "Respiration"), n("avgRespiration") != null ? String(Math.round(n("avgRespiration")!)) : null, L("вд/мин", "brpm"));
  add("stress", "body", L("Стресс", "Stress"), n("avgStress") != null ? String(Math.round(n("avgStress")!)) : null);
  add("steps", "body", L("Шаги", "Steps"), n("steps") != null ? Math.round(n("steps")!).toLocaleString("ru-RU") : null);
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
