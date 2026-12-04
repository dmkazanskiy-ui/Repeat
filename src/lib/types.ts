// Доменная модель Repeat.
//
// Главная сущность — «сессия»: одна тренировка в конкретный день.
// В одном дне их может быть сколько угодно (утром бег, вечером зал),
// поэтому календарь строится вокруг сессий, а не вокруг дня.

import type { IconKey } from "./icons";
import { RECOVERY_ICONS, RECOVERY_LABELS } from "./recovery/catalog";
import { findWodPreset } from "./wod/catalog";
import { L } from "./i18n";
import { ink } from "./themeMode";

export type MuscleGroup =
  | "chest"
  | "back"
  | "shoulders"
  | "legs"
  | "glutes"
  | "arms"
  | "core"
  | "other";

export type SessionKind = "strength" | "cardio" | "mobility" | "recovery" | "wod";

/** Группа восстановительных процедур — для выбора в списке. */
export type RecoveryCategory =
  | "rest"
  | "thermal"
  | "cold"
  | "bodywork"
  | "professional"
  | "other";

/** Конкретная восстановительная процедура. */
export type RecoveryType =
  | "full_rest"
  | "sauna"
  | "banya"
  | "steam"
  | "hot_bath"
  | "cold_plunge"
  | "ice_bath"
  | "cold_shower"
  | "contrast"
  | "massage"
  | "sports_massage"
  | "relax_massage"
  | "lymph_massage"
  | "thai_massage"
  | "spa_ritual"
  | "compression"
  | "physio"
  | "manual_therapy"
  | "other";

/**
 * Как процедура зашла по ощущениям. Это субъективная оценка самой процедуры,
 * а НЕ готовность: в расчёт готовности не идёт и авто-бонуса за «хорошо
 * восстановило» не даёт (Recovery-запись — контекст, а не гарантия).
 */
export type PerceivedEffect =
  | "much_worse"
  | "worse"
  | "no_change"
  | "better"
  | "much_better";

/** Варианты эффекта в порядке от худшего к лучшему, с подписями (геттеры → язык). */
export const PERCEIVED_EFFECTS: ReadonlyArray<{ value: PerceivedEffect; label: string }> = [
  { value: "much_worse", get label() { return L("Хуже", "Worse"); } },
  { value: "worse", get label() { return L("Скорее хуже", "Somewhat worse"); } },
  { value: "no_change", get label() { return L("Без изменений", "No change"); } },
  { value: "better", get label() { return L("Помогло", "Helped"); } },
  { value: "much_better", get label() { return L("Отлично восстановило", "Recovered well"); } },
];

export const PERCEIVED_EFFECT_LABELS: Record<PerceivedEffect, string> = {
  get much_worse() { return L("Хуже", "Worse"); },
  get worse() { return L("Скорее хуже", "Somewhat worse"); },
  get no_change() { return L("Без изменений", "No change"); },
  get better() { return L("Помогло", "Helped"); },
  get much_better() { return L("Отлично восстановило", "Recovered well"); },
};

/** Самочувствие после активности (1–5): выше = больше сил/бодрее (легаси, mood заменил). */
export const AFTER_STATES: ReadonlyArray<{ value: number; label: string }> = [
  { value: 1, get label() { return L("Выжат", "Drained"); } },
  { value: 2, get label() { return L("Устал", "Tired"); } },
  { value: 3, get label() { return L("Нормально", "Okay"); } },
  { value: 4, get label() { return L("Бодр", "Energized"); } },
  { value: 5, get label() { return L("Полон сил", "Full of energy"); } },
];

export const AFTER_STATE_LABELS: Record<number, string> = {
  get 1() { return L("Выжат", "Drained"); },
  get 2() { return L("Устал", "Tired"); },
  get 3() { return L("Нормально", "Okay"); },
  get 4() { return L("Бодр", "Energized"); },
  get 5() { return L("Полон сил", "Full of energy"); },
};

/**
 * Оси mood-карты под контекст: `y` — силы/бодрость (низ→верх), `x` — вторая ось
 * со смыслом под тип активности (лево→право). Валидация смыслом: у каждого
 * контекста свои подписи концов.
 */
export type MoodContext = "strength" | "cardio" | "mobility" | "recovery" | "daily";

export const MOOD_CONTEXTS: Record<
  MoodContext,
  { title: string; y: [string, string]; x: [string, string]; color: string }
> = {
  strength: {
    get title() { return L("Как ты после силовой?", "How do you feel after strength?"); },
    get y() { return [L("Выжат", "Drained"), L("Полон сил", "Energized")] as [string, string]; },
    get x() { return [L("Тяжело далось", "Tough"), L("Легко", "Easy")] as [string, string]; },
    color: ink("#a78bfa"),
  },
  cardio: {
    get title() { return L("Как ты после кардио?", "How do you feel after cardio?"); },
    get y() { return [L("Выжат", "Drained"), L("Бодр", "Fresh")] as [string, string]; },
    get x() { return [L("Загнался", "Gassed"), L("Дышалось легко", "Easy breathing")] as [string, string]; },
    color: ink("#f472b6"),
  },
  mobility: {
    get title() { return L("Как ты после мобилити?", "How do you feel after mobility?"); },
    get y() { return [L("Вялый", "Sluggish"), L("В тонусе", "Toned up")] as [string, string]; },
    get x() { return [L("Зажат", "Tight"), L("Расслаблен", "Loose")] as [string, string]; },
    color: ink("#4ade80"),
  },
  recovery: {
    get title() { return L("Как зашло восстановление?", "How was the recovery?"); },
    get y() { return [L("Не помогло", "Didn't help"), L("Восстановило", "Restored")] as [string, string]; },
    get x() { return [L("Напряжён", "Tense"), L("Расслаблен", "Relaxed")] as [string, string]; },
    color: ink("#38bdf8"),
  },
  daily: {
    get title() { return L("Самочувствие за день", "How you feel today"); },
    get y() { return [L("Нет сил", "No energy"), L("Полон энергии", "Full of energy")] as [string, string]; },
    get x() { return [L("Плохое настроение", "Bad mood"), L("Хорошее", "Good")] as [string, string]; },
    color: ink("#4ade80"),
  },
};

export function moodContextFor(kind: SessionKind): MoodContext {
  if (kind === "recovery") return "recovery";
  if (kind === "cardio") return "cardio";
  if (kind === "mobility") return "mobility";
  return "strength";
}

/** Короткое качественное чтение точки: «скорее {ось-y} · {ось-x}». */
export function moodReading(ctx: MoodContext, mood: { x: number; y: number }): string {
  const c = MOOD_CONTEXTS[ctx];
  const word = (v: number, ends: [string, string]) =>
    v >= 0.62 ? ends[1].toLowerCase() : v <= 0.38 ? ends[0].toLowerCase() : null;
  const yw = word(mood.y, c.y);
  const xw = word(mood.x, c.x);
  const parts = [yw, xw].filter(Boolean);
  return parts.length ? parts.join(" · ") : L("нейтрально", "neutral");
}

/**
 * Задание с фиксированным результатом: кроссфит-WOD, HYROX-гонка или станция.
 * Модель намеренно плоская — движения храним текстом схемы, а не разбираем в
 * упражнения: ценность здесь в СРАВНИМОМ результате одного и того же задания,
 * а не в тоннаже. Сравнение попыток идёт по `presetId` (у своих — по имени).
 */
export type WodScore = "for_time" | "amrap" | "emom";

export interface WodData {
  /** Ключ из каталога — по нему сравниваем попытки. Своё задание — null. */
  presetId: string | null;
  /** Схема: «21-15-9 трастеры 43 кг / подтягивания». */
  scheme: string | null;
  score: WodScore;
  /** Лимит времени, сек (для for_time) или окно AMRAP/EMOM. */
  capSec?: number | null;
  /** Результат «на время», сек. */
  timeSec?: number | null;
  /** Результат AMRAP/EMOM: полные раунды и добитые повторы. */
  rounds?: number | null;
  reps?: number | null;
  /** Выполнено как предписано (Rx) или с масштабированием. */
  rx?: boolean;
  /** Не уложился в лимит — результат считается по лимиту. */
  capped?: boolean;
}

/**
 * Данные записи восстановления. Держим намеренно минимальными: тип процедуры,
 * длительность, заметка и субъективный эффект. Готовность живёт в отдельном
 * суточном чек-ине (RecoveryEntry) — не плодим две модели состояния.
 */
export interface RecoveryData {
  type: RecoveryType;
  durationMin?: number | null;
  note?: string | null;
  /** Как зашло по ощущениям — качественная обратная связь к процедуре. */
  effect?: PerceivedEffect | null;
}

export type CardioKind =
  | "run"
  | "bike"
  | "swim"
  | "treadmill" // ходьба на дорожке (исторический ключ, поэтому старые данные читаются)
  | "treadmill_run" // бег на дорожке
  | "elliptical"
  | "stairs"
  | "hiit"; // интервальный HIIT (создаётся через таймер, не обычный редактор)

export type MobilityKind =
  | "yoga"
  | "lfk"
  | "stretching"
  | "meditation"
  | "breathing"
  | "foam_rolling";

/** Субъективная тяжесть тренировки — заносится вручную, питает аналитику нагрузки. */
export type SessionIntensity = "easy" | "medium" | "hard";

export interface Exercise {
  id: string;
  /** Каноничное (русское) имя — по нему матчит классификатор мышц и id `base:`. */
  name: string;
  /** Английское имя каталожного упражнения (у своих — нет). */
  nameEn?: string | null;
  muscleGroup: MuscleGroup;
  /** Своё упражнение пользователя — его можно удалить, базовое нельзя. */
  custom: boolean;
}

/** Имя упражнения для показа: EN у каталожных при en-языке, иначе — как есть. */
export function exerciseName(ex: { name: string; nameEn?: string | null } | undefined): string {
  if (!ex) return L("Упражнение", "Exercise");
  return L("ru", "en") === "en" && ex.nameEn ? ex.nameEn : ex.name;
}

/** Свой вид кардио или мобилити, заведённый пользователем. */
export interface CustomActivity {
  name: string;
  icon: IconKey;
}

/**
 * Ступень дроп-сета: сразу после основного подхода вес сбрасывается
 * и работа продолжается без отдыха. «85×5 → 70×6 → 55×8» — это один
 * подход с двумя ступенями сброса, а не три отдельных подхода.
 */
export interface DropStage {
  id: string;
  weight: number | null;
  reps: number | null;
}

/**
 * Подход. Плановых и фактических значений больше нет: сессия просто
 * сохраняется и в любой момент правится — «завершения» не существует.
 */
export interface WorkoutSet {
  id: string;
  weight: number | null;
  reps: number | null;
  done: boolean;
  /** Ступени сброса веса внутри этого же подхода (дроп-сет). */
  drops?: DropStage[];
  /**
   * Разминочный подход. В рабочий объём и тоннаж аналитики не идёт.
   * Отсутствие/false — рабочий подход. Пометку задаёт пользователь; пока
   * UI-переключателя нет, поле заложено для аналитики и будущей отметки.
   */
  warmup?: boolean;
}

export interface SessionExercise {
  id: string;
  exerciseId: string;
  sets: WorkoutSet[];
  notes: string | null;
  /**
   * Упражнения с одинаковым `groupId` — супер-сет или круговая: их делают
   * без отдыха по кругу. Рисуются связанными скобкой A1/A2. `null` —
   * обычное самостоятельное упражнение.
   */
  groupId?: string | null;
  /** Связь с плановым упражнением программы (план ⇄ факт). */
  plannedExerciseId?: string | null;
}

/** Плановое упражнение в шаблоне тренировки программы. */
export interface PlannedExercise {
  id: string;
  exerciseId: string;
  order: number;
  targetSets: number;
  /** Волна недель это упражнение не трогает (подсобка всегда 3×12). */
  waveExempt?: boolean;
  targetRepMin?: number | null;
  targetRepMax?: number | null;
  targetWeight?: number | null;
  targetRir?: number | null;
  restSeconds?: number | null;
  note?: string | null;
}

/** Название своего упражнения/вида: без крайних и двойных пробелов. */
export function cleanName(raw: string): string {
  return raw.replace(/\s+/g, " ").trim();
}

/** Короче двух букв — почти наверняка опечатка («Т»). */
export const MIN_NAME_LENGTH = 2;

/** Диапазон повторов «от 12 до 10» — перепутанные границы меняем местами. */
function orderedRange<T extends Record<string, unknown>>(obj: T, minKey: keyof T, maxKey: keyof T): T {
  const lo = obj[minKey] as number | null | undefined;
  const hi = obj[maxKey] as number | null | undefined;
  if (lo == null || hi == null || lo <= hi) return obj;
  return { ...obj, [minKey]: hi, [maxKey]: lo };
}

/**
 * Программа с правильными диапазонами повторов: «от» не больше «до» у
 * упражнений и у недель волны. Возвращает тот же объект, если чинить нечего.
 */
export function normalizeProgramReps(program: TrainingProgram): TrainingProgram {
  let changed = false;
  const workouts = program.workouts.map((w) => {
    const exercises = w.exercises.map((pe) => {
      const next = orderedRange(pe as unknown as Record<string, unknown>, "targetRepMin", "targetRepMax") as unknown as PlannedExercise;
      if (next !== pe) changed = true;
      return next;
    });
    return exercises.some((e, i) => e !== w.exercises[i]) ? { ...w, exercises } : w;
  });
  const weeks = program.wave?.weeks.map((wk) => {
    const next = orderedRange(wk as unknown as Record<string, unknown>, "repMin", "repMax") as unknown as WeekType;
    if (next !== wk) changed = true;
    return next;
  });
  if (!changed) return program;
  return { ...program, workouts, wave: program.wave && weeks ? { ...program.wave, weeks } : program.wave };
}

/** Тренировка-день программы (A/B/C/D или своё название). */
/**
 * Тип недели в волне (мезоцикле): лёгкая / средняя / тяжёлая. Задаёт число
 * рабочих подходов и диапазон повторов; вес считается от последней недели ТОГО
 * ЖЕ типа, а `percent` — только ориентир на первый заход, пока такой недели
 * ещё не было. `light` исключает неделю из плато и базовой нагрузки.
 */
export interface WeekType {
  id: string;
  name: string;
  sets: number;
  repMin?: number | null;
  repMax?: number | null;
  /** Ориентир в % от известного рабочего веса — только при отсутствии истории. */
  percent?: number | null;
  light?: boolean;
}

/**
 * Волна недель программы. Идёт по календарю: `startWeek` — понедельник недели,
 * в которой волна стояла на `startIndex`. Пропущенные недели волну не ломают —
 * они просто остаются без данных.
 */
export interface ProgramWave {
  weeks: WeekType[];
  startWeek: string;
  startIndex: number;
}

export interface ProgramWorkout {
  id: string;
  name: string;
  order: number;
  exercises: PlannedExercise[];
}

/**
 * Программа-сплит: вращающийся цикл из 2–7 тренировок. Сплит не привязан к
 * дням недели — крутится по кругу (SPEC §2.4).
 */
export interface TrainingProgram {
  id: string;
  name: string;
  /** Короткое описание программы (для чего она, как устроена). */
  description?: string | null;
  workouts: ProgramWorkout[];
  /** Индекс следующей тренировки цикла. */
  currentWorkoutIndex: number;
  /** Сколько полных кругов пройдено. */
  cycleNumber: number;
  /** Волна недель (лёгкая → средняя → тяжёлая). Нет — значит все недели равны. */
  wave?: ProgramWave | null;
  /** Шаги двойной прогрессии. Нет — прежние: +5 кг ноги, +2,5 кг остальное. */
  progression?: ProgressionRule | null;
  /** Разгрузка раз в N недель (напоминание). */
  deloadEveryWeeks?: number | null;
  createdAt: string;
  archivedAt?: string | null;
}

/**
 * Двойная прогрессия: когда во всех рабочих подходах набран верх диапазона,
 * в следующий раз вес растёт на шаг. Гантели и изоляция — свой шаг, а лёгкие
 * (до `lightBelowKg`) — совсем маленький.
 */
export interface ProgressionRule {
  type: "double";
  stepKg: number;
  dumbbellStepKg?: number | null;
  lightStepKg?: number | null;
  lightBelowKg?: number | null;
}

/** План по датам: «что сегодня утром и днём». Приходит от ИИ или файлом. */
export interface Plan {
  id: string;
  name: string;
  timezone?: string | null;
  start: string;
  end: string;
  goal?: string | null;
  /** Программа силовых этого плана (создаётся при импорте). */
  programId?: string | null;
  /** Правила текстом — показываются на экране плана. */
  rules?: Record<string, string> | null;
  /** Откуда пришёл: «файл», «Claude», «ChatGPT»… */
  source?: string | null;
  createdAt: string;
  archivedAt?: string | null;
}

/**
 * Входящее от ИИ через API/MCP: план или тренировки, которые ждут
 * подтверждения в приложении. Сервер кладёт, приложение показывает и удаляет.
 */
export interface InboxItem {
  id: string;
  /** «plan», «workout» — документ для импорта; «archive_plan» — просьба убрать план в архив ({ planId });
      «checkin» — утренние данные с часов ({ days: [...] }), применяются сразу;
      «enrich» — подробности уже записанной тренировки (обновление по подтверждению). */
  type: "plan" | "workout" | "archive_plan" | "checkin" | "enrich";
  payload: unknown;
  /** Кто прислал: «Claude», «ChatGPT», имя ключа. */
  source?: string | null;
  note?: string | null;
  createdAt: string;
}

export type PlanSlot = "morning" | "day" | "evening";
export type PlannedStatus = "planned" | "done" | "skipped" | "replaced";

/**
 * Одна карточка плана: одна активность в слоте дня. «Бассейн + баня + купель»
 * — три карточки с общим `group`. Цели — ориентиры, факт пишется в тренировку.
 */
export interface PlannedSession {
  id: string;
  planId: string;
  date: string;
  slot: PlanSlot;
  time?: string | null;
  kind: SessionKind;
  title: string;
  /** Общий заголовок набора карточек слота («Бассейн + сауна + купель»). */
  group?: string | null;
  /** По желанию: не нужна, чтобы слот считался выполненным. */
  optional?: boolean;
  programWorkoutId?: string | null;
  cardioKind?: CardioKind | null;
  mobilityKind?: MobilityKind | null;
  recoveryType?: RecoveryType | null;
  customKind?: string | null;
  durationMin?: number | null;
  durationMaxMin?: number | null;
  distanceKm?: number | null;
  hrMin?: number | null;
  hrMax?: number | null;
  hrZone?: number | null;
  cadenceMin?: number | null;
  cadenceMax?: number | null;
  inclineDeg?: number | null;
  inclineMaxDeg?: number | null;
  note?: string | null;
  status: PlannedStatus;
  /** Тренировка, которая закрыла карточку. */
  linkedSessionId?: string | null;
  /** Точность выполнения, 0–100: время к цели, пульс в коридоре, доля подходов. */
  compliance?: number | null;
  updatedAt?: string | null;
}

/**
 * Интервал в кардио: блок работы, повторённый `repeat` раз, с отдыхом
 * между повторами. «10 × 400 м через 90 с» — это одна строка, а не десять.
 */
export interface CardioSegment {
  id: string;
  repeat: number;
  distanceM: number | null;
  durationSec: number | null;
  restSec: number | null;
}

export interface CardioData {
  durationSec: number | null;
  distanceM: number | null;
  avgHr: number | null;
  /** Наклон дорожки в градусах (только для беговой дорожки). */
  inclineDeg?: number | null;
  /** Уровень сопротивления тренажёра (эллипс, степпер). */
  resistance?: number | null;
  /** Средняя мощность, Вт (велотренажёр, ваттметр). */
  powerW?: number | null;
  /** Этажи/подъёмы на степпере — вместо дистанции. */
  floors?: number | null;
  segments?: CardioSegment[];
}

/** Откуда тренировка: часы/сервис и ID активности там (строкой — у COROS ID больше 2^53). */
export interface ActivitySource {
  provider: string;
  externalId: string;
  sportType?: number | string | null;
  /** Что есть на сервере: сводка, круги или секундные ряды с маршрутом. */
  detail?: "summary" | "laps" | "streams" | null;
  /** Связь подтверждена обогащением (а не только найдена в старой заметке). */
  verified?: boolean;
  updatedAt?: string | null;
}

/** Расширенная сводка тренировки с часов. Отсутствующее — нет поля (не 0). */
export interface ActivityStats {
  timezone?: string;
  /** Длительность по часам — у силовой своё время в дневнике главнее. */
  watchTimerSec?: number;
  elapsedSec?: number;
  movingSec?: number;
  maxHr?: number;
  avgCadence?: number;
  maxCadence?: number;
  avgStrideM?: number;
  avgPower?: number;
  maxPower?: number;
  ascentM?: number;
  descentM?: number;
  minAltM?: number;
  maxAltM?: number;
  avgAltM?: number;
  trainingLoad?: number;
  aerobicTE?: number;
  anaerobicTE?: number;
  trainingFocus?: string;
  avgPaceSec?: number;
  movingPaceSec?: number;
  effortPaceSec?: number;
  bestKmSec?: number;
  avgStanceTimeMs?: number;
  avgVerticalRatio?: number;
  avgVerticalOscillationCm?: number;
  efficiencyPct?: number;
  efficiencyLabel?: string;
  performanceLabel?: string;
}

/** Короткая заметка-дело к тренировке: «взять ремни», «снять технику». */
export interface TodoItem {
  id: string;
  text: string;
  done: boolean;
}

export interface WorkoutPhoto {
  id: string;
  w: number | null;
  h: number | null;
}

export interface Session {
  id: string;
  date: string; // YYYY-MM-DD
  kind: SessionKind;
  /** Только для kind === "cardio". */
  cardioKind: CardioKind | null;
  /** Только для kind === "mobility". */
  mobilityKind?: MobilityKind | null;
  /** Свой вид вместо готового — например «Гребля» или «Цигун». */
  customKind?: string | null;
  /** Иконка своего вида. У готовых видов иконка зашита в код. */
  icon?: IconKey | null;
  /** Время начала тренировки, «HH:MM». Раскладывает день по времени:
      «Бег 6:00 · Вел 8:00 · Плавание 9:00». Можно поправить вручную. */
  time?: string | null;
  /** Связь с программой: из какой программы и какой её тренировки начата. */
  programId?: string | null;
  programWorkoutId?: string | null;
  programCycleNumber?: number | null;
  /** Карточка плана, из которой начата (или которую закрыла) тренировка. */
  plannedSessionId?: string | null;
  /** Источник (часы): COROS, Garmin… — связь по ID активности и уровень подробностей. */
  source?: ActivitySource | null;
  /** Расширенная сводка с часов: три времени, пульс, каденс, мощность, нагрузка… */
  stats?: ActivityStats | null;
  /** Снапшот плановых упражнений на момент старта — история не меняется
      при последующей правке шаблона программы. */
  plan?: PlannedExercise[] | null;
  /** Разгрузочная неделя — из подсчёта плато и baseline исключается. */
  deload?: boolean;
  /** Снапшот типа недели волны на момент старта — правка волны историю не меняет. */
  weekType?: { id: string; name: string } | null;
  /** Устаревшая тяжесть (легко/средне/тяжело) — читаем через `sessionRpe`. */
  intensity?: SessionIntensity | null;
  /** Тяжесть тренировки по шкале RPE 1–10 (session RPE). Главнее `intensity`. */
  rpe?: number | null;
  /** Калории с табло тренажёра или часов — введённые руками. */
  calories?: number | null;
  /** Расчёт по MET и весу. Показываем, только пока нет введённых руками. */
  caloriesEst?: number | null;
  /**
   * Устаревшее одномерное самочувствие (1–5). Оставлено для чтения старых
   * записей; новые пишут `mood`. Читать единообразно через `perceivedFeel`.
   */
  afterState?: number | null;
  /**
   * Самочувствие после активности точкой на 2D-карте (обе оси 0–1). Ось `y` —
   * силы/бодрость (выше = лучше, идёт в готовность), `x` — контекстная вторая
   * ось (см. `MOOD_CONTEXTS`). У восстановления ту же роль играет `recovery.effect`.
   */
  mood?: { x: number; y: number } | null;
  /** Самочувствие после, одна шкала 1–10 (1 — выжат, 10 — полон сил). Главнее `mood` и `afterState`. */
  feel?: number | null;
  /** Момент нажатия «Начать» (ISO). Пока идёт — тикает таймер. */
  startedAt?: string | null;
  /** Момент нажатия «Завершить» (ISO). Есть — тренировка закрыта и read-only. */
  endedAt?: string | null;
  /** Накопленное время на паузе, мс. Вычитается из длительности. */
  pausedMs?: number | null;
  /** Момент постановки на паузу (ISO). Есть — тренировка сейчас на паузе. */
  pausedAt?: string | null;
  /** Последнее изменение идущей тренировки (ISO): правка подхода, отметка и т. п.
      По нему забытую тренировку закрываем автоматически. */
  lastActivityAt?: string | null;
  /** Закрыта автоматически: «Завершить» не нажали, время финиша оценено. */
  autoEnded?: boolean;
  /** Исходный финиш до автоисправления зависшего таймера — на случай отката. */
  rawEndedAt?: string | null;
  /** Средний пульс за тренировку, введённый вручную при завершении. */
  avgHr?: number | null;
  /** Только для kind === "recovery": процедура, длительность, заметка. */
  recovery?: RecoveryData | null;
  /** Только для kind === "wod": задание и его результат. */
  wod?: WodData | null;
  /** Заметки-дела к тренировке (чек-лист). */
  todos?: TodoItem[];
  /** Фото после тренировки (хранятся на сервере, здесь — только id и пропорции). */
  photos?: WorkoutPhoto[];
  /** Не показывать в ленте, даже если профиль публичный. */
  feedHidden?: boolean;
  title: string | null;
  notes: string | null;
  createdAt: string; // ISO
  exercises: SessionExercise[];
  cardio: CardioData | null;
}

// Лейблы — геттеры, чтобы `X[key]` возвращал строку на текущем языке
// динамически (без правки мест использования по всему приложению).
export const SESSION_LABELS: Record<SessionKind, string> = {
  get strength() { return L("Силовая", "Strength"); },
  get cardio() { return L("Кардио", "Cardio"); },
  get mobility() { return L("Мобилити", "Mobility"); },
  get recovery() { return L("Восстановление", "Recovery"); },
  get wod() { return L("Задание", "Workout"); },
};

export const WOD_SCORE_LABELS: Record<WodScore, string> = {
  get for_time() { return L("На время", "For time"); },
  get amrap() { return L("AMRAP", "AMRAP"); },
  get emom() { return L("EMOM", "EMOM"); },
};

export const CARDIO_LABELS: Record<CardioKind, string> = {
  get run() { return L("Бег", "Running"); },
  get bike() { return L("Велосипед", "Cycling"); },
  get swim() { return L("Плавание", "Swimming"); },
  get treadmill() { return L("Ходьба на дорожке", "Treadmill walk"); },
  get treadmill_run() { return L("Бег на дорожке", "Treadmill run"); },
  get elliptical() { return L("Эллипс", "Elliptical"); },
  get stairs() { return L("Ступеньки", "Stairs"); },
  get hiit() { return L("HIIT", "HIIT"); },
};

export const CARDIO_ICONS: Record<CardioKind, IconKey> = {
  run: "run",
  bike: "bike",
  swim: "swim",
  treadmill: "walk",
  treadmill_run: "run",
  elliptical: "nordic",
  stairs: "stairs",
  hiit: "bolt",
};

/** Виды с наклоном дорожки (в градусах). */
export function hasIncline(kind: CardioKind | null | undefined): boolean {
  return kind === "treadmill" || kind === "treadmill_run";
}

export const MOBILITY_LABELS: Record<MobilityKind, string> = {
  get yoga() { return L("Йога", "Yoga"); },
  get lfk() { return L("ЛФК", "Rehab"); },
  get stretching() { return L("Стретчинг", "Stretching"); },
  get meditation() { return L("Медитация", "Meditation"); },
  get breathing() { return L("Дыхание", "Breathing"); },
  get foam_rolling() { return L("Массажный ролл", "Foam rolling"); },
};

export const MOBILITY_ICONS: Record<MobilityKind, IconKey> = {
  yoga: "yoga",
  lfk: "body",
  stretching: "stretch",
  meditation: "spa",
  breathing: "spa",
  foam_rolling: "healing",
};

export const INTENSITY_LABELS: Record<SessionIntensity, string> = {
  get easy() { return L("Легко", "Easy"); },
  get medium() { return L("Средне", "Medium"); },
  get hard() { return L("Тяжело", "Hard"); },
};

/** Старые отметки в шкале RPE: легко = 3, средне = 5, тяжело = 8. */
export const INTENSITY_TO_RPE: Record<SessionIntensity, number> = { easy: 3, medium: 5, hard: 8 };

/** Тяжесть тренировки 1–10: своя отметка RPE или перевод старой «легко/средне/тяжело». */
export function sessionRpe(s: Pick<Session, "rpe" | "intensity">): number | null {
  if (typeof s.rpe === "number" && s.rpe >= 1 && s.rpe <= 10) return Math.round(s.rpe);
  return s.intensity ? INTENSITY_TO_RPE[s.intensity] : null;
}

/** Грубая корзина для мест, где нужно три уровня: 1–4 легко, 5–6 средне, 7–10 тяжело. */
export function sessionEffort(s: Pick<Session, "rpe" | "intensity">): SessionIntensity | null {
  const r = sessionRpe(s);
  if (r == null) return null;
  return r <= 4 ? "easy" : r <= 6 ? "medium" : "hard";
}

/** Словесная подпись RPE (шкала Борга CR10, как её понимают в зале). */
/** Самочувствие 1–10: своя отметка, иначе старая (карта → ось сил, 1–5 → растянуто). */
export function sessionFeel(session: Session): number | null {
  if (session.feel != null) return session.feel;
  if (session.kind === "recovery") return null; // у восстановления — «Как зашло» в своём редакторе
  const p = perceivedFeel(session);
  return p == null ? null : Math.max(1, Math.min(10, Math.round(p * 9 + 1)));
}

/** Слово к самочувствию: от «выжат» до «полон сил» — по-человечески, без анкетного «удовлетворительно». */
export function feelLabel(v: number): string {
  const ru = ["Выжат досуха", "Еле живой", "Тяжко", "Устал", "Нормально", "Неплохо", "Хорошо", "Бодро", "Отлично", "Полон сил"];
  const en = ["Wrung out", "Barely alive", "Rough", "Tired", "Okay", "Not bad", "Good", "Fresh", "Great", "Full of energy"];
  const i = Math.max(1, Math.min(10, Math.round(v))) - 1;
  return L(ru[i], en[i]);
}

/**
 * Спрашивать ли «Насколько тяжело». Восстановление — нет (сауна не «тяжесть»).
 * Тренировка с часов — нет: тяжесть берём с часов (оценка после активности
 * на Garmin), второй раз не спрашиваем.
 */
export function askRpe(s: Session): boolean {
  return s.kind !== "recovery" && !s.source;
}

export function rpeLabel(r: number): string {
  if (r <= 1) return L("Совсем легко", "Very, very easy");
  if (r <= 2) return L("Очень легко", "Very easy");
  if (r <= 4) return L("Легко", "Easy");
  if (r <= 6) return L("Умеренно", "Moderate");
  if (r <= 8) return L("Тяжело", "Hard");
  if (r === 9) return L("Очень тяжело", "Very hard");
  return L("Максимум", "Max effort");
}

/** Подписи тяжести в порядке от лёгкой к тяжёлой (label читается с текущего языка). */
export const INTENSITY_OPTIONS = [
  { value: "easy", get label() { return INTENSITY_LABELS.easy; } },
  { value: "medium", get label() { return INTENSITY_LABELS.medium; } },
  { value: "hard", get label() { return INTENSITY_LABELS.hard; } },
] as ReadonlyArray<{ value: SessionIntensity; label: string }>;

/** У плавания дистанция удобнее в метрах, у остального — в километрах. */
export function distanceUnit(kind: CardioKind | null): string {
  return kind === "swim" ? L("м", "m") : L("км", "km");
}

/** Название вида: своё важнее готового. */
export function activityLabel(session: Session): string | null {
  if (session.kind === "recovery" && session.recovery) {
    return RECOVERY_LABELS[session.recovery.type];
  }
  if (session.kind === "wod") {
    return findWodPreset(session.wod?.presetId)?.name ?? null;
  }
  if (session.customKind) return session.customKind;
  if (session.kind === "cardio" && session.cardioKind) {
    return CARDIO_LABELS[session.cardioKind];
  }
  if (session.kind === "mobility" && session.mobilityKind) {
    return MOBILITY_LABELS[session.mobilityKind];
  }
  return null;
}

/** Иконка карточки: у своих видов из данных, у готовых — из таблицы. */
export function activityIcon(session: Session): IconKey {
  if (session.kind === "recovery") {
    return session.recovery ? RECOVERY_ICONS[session.recovery.type] : "spa";
  }
  if (session.kind === "wod") {
    return findWodPreset(session.wod?.presetId)?.icon ?? "timer";
  }
  if (session.customKind) return session.icon ?? "bolt";
  if (session.kind === "cardio" && session.cardioKind) {
    return CARDIO_ICONS[session.cardioKind];
  }
  if (session.kind === "mobility") {
    return session.mobilityKind ? MOBILITY_ICONS[session.mobilityKind] : "yoga";
  }
  return "gym";
}

/** Длительность записи восстановления в секундах (для единого форматирования). */
export function recoveryDurationSec(session: Session): number | null {
  const min = session.recovery?.durationMin;
  return min && min > 0 ? min * 60 : null;
}

/**
 * Тренировочная ли это сессия. Восстановление — не тренировка: в объём,
 * счётчики тренировок, силовую и мышечную аналитику оно не входит.
 */
export function isTrainingSession(session: Session): boolean {
  return session.kind !== "recovery";
}

/**
 * Единое субъективное самочувствие после активности, 0–1 (выше = лучше).
 * Для силовой/кардио/мобилити — из `afterState` (1–5), для восстановления — из
 * `recovery.effect`. Так готовность и аналитика читают один сигнал со всех видов.
 */
export function perceivedFeel(session: Session): number | null {
  if (session.feel != null) return (session.feel - 1) / 9;
  if (session.mood) return session.mood.y; // ось силы/бодрости, 0–1
  if (session.kind === "recovery") {
    const eff = session.recovery?.effect; // старые записи восстановления
    if (!eff) return null;
    const idx = PERCEIVED_EFFECTS.findIndex((e) => e.value === eff);
    return idx < 0 ? null : idx / (PERCEIVED_EFFECTS.length - 1);
  }
  const v = session.afterState; // старые тренировки
  return v == null ? null : (v - 1) / 4;
}

/**
 * Тоннаж подхода: вес × повторы плюс то же по каждой ступени дропа.
 * Пустые значения считаем нулём, чтобы недозаполненный подход не ломал сумму.
 */
export function setVolume(set: WorkoutSet): number {
  let volume = (set.weight ?? 0) * (set.reps ?? 0);
  for (const drop of set.drops ?? []) {
    volume += (drop.weight ?? 0) * (drop.reps ?? 0);
  }
  return volume;
}

/**
 * Тоннаж упражнения — сумма по рабочим подходам (разминка не в счёт).
 * `doneOnly` — считать только отмеченные выполненными (честный тоннаж).
 */
export function exerciseVolume(exercise: SessionExercise, doneOnly = false): number {
  return exercise.sets.reduce((total, set) => {
    if (set.warmup) return total;
    if (doneOnly && !set.done) return total;
    return total + setVolume(set);
  }, 0);
}

/**
 * Считать ли тоннаж только по выполненным подходам. Идущая тренировка — да
 * (растёт по мере отметок). Завершённая — да, если хоть один подход отмечен;
 * если ни одного (старые данные без галочек) — считаем все, чтобы не обнулить.
 */
export function countsDoneOnly(session: Session): boolean {
  if (!session.endedAt) return true;
  return session.exercises.some((ex) => ex.sets.some((s) => s.done));
}

const countedCache = new WeakMap<Session, Session>();

/**
 * Тренировка «как засчитана»: если считаем только выполненное
 * (`countsDoneOnly`), неотмеченные подходы убраны. Плановые подходы из
 * программы, которые не сделали, не должны раздувать e1RM, плато и нагрузку
 * по мышцам. Разминки остаются — их отсекает `isWorkingSet`. Результат
 * кешируется по ссылке: сессии иммутабельны.
 */
export function countedSession(session: Session): Session {
  const hit = countedCache.get(session);
  if (hit) return hit;
  let out = session;
  if (session.kind === "strength" && countsDoneOnly(session)) {
    out = {
      ...session,
      exercises: session.exercises.map((ex) =>
        ex.sets.every((s) => s.done) ? ex : { ...ex, sets: ex.sets.filter((s) => s.done) },
      ),
    };
  }
  countedCache.set(session, out);
  return out;
}

/** Тоннаж всей силовой — честный, по выполненным подходам. */
export function sessionVolume(session: Session): number {
  const doneOnly = countsDoneOnly(session);
  return session.exercises.reduce((total, ex) => total + exerciseVolume(ex, doneOnly), 0);
}

/** Сколько всего подходов в силовой (дропы не считаем отдельными подходами). */
export function sessionSetCount(session: Session): number {
  return session.exercises.reduce((total, ex) => total + ex.sets.length, 0);
}

/** Сколько подходов отмечено выполненными. */
export function sessionDoneSetCount(session: Session): number {
  return session.exercises.reduce(
    (total, ex) => total + ex.sets.filter((s) => s.done).length,
    0,
  );
}

/**
 * Средний пульс тренировки. Раньше жил в двух полях (у сессии и у кардио) и
 * мог разъехаться: 100 в одном, 74 в другом. Теперь пишутся оба сразу, а
 * читаем отсюда: у кардио приоритет поля из формы, оно введено явно.
 */
export function sessionAvgHr(session: Session): number | null {
  return session.cardio?.avgHr ?? session.avgHr ?? null;
}

/** Тренировка закрыта: нажали «Завершить». Такую показываем read-only. */
export function isDone(session: Session): boolean {
  return Boolean(session.endedAt);
}

/**
 * Пустая недоделанная тренировка — открыли «потыкать» и вышли, ничего не внеся.
 * Такую при выходе выбрасываем, чтобы не висела в дне. Кардио/мобилити/
 * восстановление создаются с выбранным видом (уже намерение) — не трогаем.
 */
export function isDiscardableSession(session: Session): boolean {
  if (session.kind !== "strength") return false;
  if (session.startedAt || session.endedAt) return false;
  if (session.title && session.title.trim()) return false;
  return session.exercises.length === 0;
}

/**
 * Длительность тренировки в секундах: по таймеру (старт→финиш), а если
 * его не запускали — из времени кардио. Иначе неизвестна.
 */
export function sessionDurationSec(session: Session): number | null {
  if (session.startedAt && session.endedAt) {
    const ms =
      Date.parse(session.endedAt) - Date.parse(session.startedAt) - (session.pausedMs ?? 0);
    if (ms > 0) return Math.round(ms / 1000);
  }
  if (session.kind === "cardio") return session.cardio?.durationSec ?? null;
  return null;
}

/**
 * Текущая длительность идущей тренировки в секундах (с учётом пауз). Если сейчас
 * на паузе — время застыло на моменте паузы. `nowMs` — текущее время из тика.
 */
export function liveElapsedSec(session: Session, nowMs: number): number {
  if (!session.startedAt) return 0;
  const end = session.pausedAt ? Date.parse(session.pausedAt) : nowMs;
  const ms = end - Date.parse(session.startedAt) - (session.pausedMs ?? 0);
  return Math.max(0, Math.round(ms / 1000));
}

/**
 * Расчётный разовый максимум по Эпли: вес × (1 + повторы/30). Формула
 * завирает на высоких повторах, поэтому подходы больше 12 в тренд не берём
 * (SPEC §5.1). Недозаполненный подход даёт null.
 */
export function epley(weight: number | null, reps: number | null): number | null {
  if (!weight || !reps || reps > 12) return null;
  return weight * (1 + reps / 30);
}

/** Лучший e1RM упражнения в тренировке — по верхним подходам. */
export function bestE1rm(exercise: SessionExercise): number | null {
  let best: number | null = null;
  for (const set of exercise.sets) {
    const value = epley(set.weight, set.reps);
    if (value != null && (best == null || value > best)) best = value;
  }
  return best;
}

/**
 * Упражнения, сгруппированные для рендера: подряд идущие с одним groupId
 * собираются в один блок (супер-сет). Одиночные — блок из одного элемента.
 */
export function groupExercises(
  exercises: SessionExercise[],
): SessionExercise[][] {
  const groups: SessionExercise[][] = [];
  for (const ex of exercises) {
    const last = groups[groups.length - 1];
    if (ex.groupId && last && last[0].groupId === ex.groupId) {
      last.push(ex);
    } else {
      groups.push([ex]);
    }
  }
  return groups;
}

/** Один замер тела: вес и обхваты в сантиметрах. Любое поле может пустовать. */
export interface BodyEntry {
  id: string;
  date: string; // YYYY-MM-DD
  weightKg: number | null;
  chest: number | null;
  waist: number | null;
  hips: number | null;
  biceps: number | null;
  thigh: number | null;
  neck: number | null;
  notes: string | null;
}

/** Поля замеров в порядке показа: ключ, подпись, единица. */
export const BODY_METRICS = [
  { key: "weightKg", label: "Вес", unit: "кг" },
  { key: "chest", label: "Грудь", unit: "см" },
  { key: "waist", label: "Талия", unit: "см" },
  { key: "hips", label: "Бёдра", unit: "см" },
  { key: "biceps", label: "Бицепс", unit: "см" },
  { key: "thigh", label: "Бедро", unit: "см" },
  { key: "neck", label: "Шея", unit: "см" },
] as const satisfies ReadonlyArray<{
  key: keyof BodyEntry;
  label: string;
  unit: string;
}>;

/** Фото прогресса. Картинка лежит как dataURL прямо в IndexedDB. */
/** Ракурс кадра. Сравнивать фас с профилем бессмысленно — поэтому он есть. */
export type PhotoPose = "front" | "side" | "back";

export const PHOTO_POSES: PhotoPose[] = ["front", "side", "back"];

export const PHOTO_POSE_LABELS: Record<PhotoPose, string> = {
  get front() { return L("Спереди", "Front"); },
  get side() { return L("Сбоку", "Side"); },
  get back() { return L("Сзади", "Back"); },
};

/**
 * Фото прогресса. В списке живут только метаданные и маленькое превью —
 * полный кадр лежит отдельным ключом и грузится, когда фото открывают.
 * Иначе добавление одного снимка переписывает всю библиотеку целиком.
 */
export interface ProgressPhoto {
  id: string;
  date: string; // YYYY-MM-DD
  pose?: PhotoPose | null;
  /** Превью для сетки (~320 px). */
  thumb?: string;
  /** Легаси: полный кадр лежал прямо в записи. Мигрируется в отдельный ключ. */
  dataUrl?: string;
}

/**
 * Субъективный чек-ин самочувствия. Все шкалы 1–5 в единой ориентации
 * «выше = лучше» (свежесть мышц вместо забитости) — чтобы среднее честно
 * означало готовность. Любое поле может пустовать.
 */
export interface RecoveryEntry {
  id: string;
  date: string; // YYYY-MM-DD
  wellbeing: number | null; // самочувствие
  sleep: number | null; // сон
  freshness: number | null; // свежесть мышц (1 забиты … 5 свежие)
  motivation: number | null; // желание тренироваться
  /** Точка на mood-карте (энергия × настроение, 0–1). Новый способ ввода. */
  mood?: { x: number; y: number } | null;
  /** Объективные данные с часов (Garmin и т. п., приходят через ИИ). */
  hrvMs?: number | null; // ночной HRV, мс
  restingHr?: number | null; // пульс покоя, уд/мин
  sleepMin?: number | null; // сон, минут
  sleepScore?: number | null; // оценка сна 0–100
  bodyBattery?: number | null; // Body Battery утром 0–100
  steps?: number | null; // шаги за день (обновляются при синхронизации часов)
  stepGoal?: number | null; // цель по шагам на день
  activeKcal?: number | null; // активный расход за день, ккал (часы)
  restingKcal?: number | null; // базовый расход (оценка BMR часами), ккал
  activeMin?: number | null; // минуты активности (умеренной + интенсивной)
  vo2Run?: number | null; // VO2max по бегу (оценка часов), мл/кг/мин
  vo2Bike?: number | null; // VO2max по велосипеду
  fitnessAge?: number | null; // «возраст по форме» Garmin
  fitnessAgeTarget?: number | null; // достижимый возраст по форме
  /** Когда часы отдали дневные цифры (локальное время, ISO без зоны). */
  watchSyncedAt?: string | null;
  /** Поправки руками — главнее часов: синхронизация их не перезаписывает. */
  manual?: { steps?: number | null; activeKcal?: number | null; activeMin?: number | null } | null;
  device?: string | null; // откуда: «Garmin»
}

/** Поля чек-ина в порядке показа. */
export const RECOVERY_METRICS = [
  { key: "wellbeing", label: "Самочувствие" },
  { key: "sleep", label: "Сон" },
  { key: "freshness", label: "Свежесть мышц" },
  { key: "motivation", label: "Желание тренироваться" },
] as const satisfies ReadonlyArray<{ key: keyof RecoveryEntry; label: string }>;

/**
 * Готовность из чек-ина по шкале 1–5. Новый ввод — точка на mood-карте (ось
 * `y` энергия → 1–5); старые записи — среднее 4 шкал. null, если ничего нет.
 */
export function recoveryAverage(entry: RecoveryEntry): number | null {
  if (entry.mood) return entry.mood.y * 4 + 1; // 0–1 → 1–5
  const values = [entry.wellbeing, entry.sleep, entry.freshness, entry.motivation].filter(
    (v): v is number => v != null,
  );
  if (values.length === 0) return null;
  return values.reduce((a, b) => a + b, 0) / values.length;
}

/** Суммарные дистанция и время интервалов с учётом повторов. */
export function segmentTotals(segments: CardioSegment[] | undefined): {
  distanceM: number;
  durationSec: number;
} {
  if (!segments?.length) return { distanceM: 0, durationSec: 0 };
  return segments.reduce(
    (acc, segment) => {
      const repeat = Math.max(1, segment.repeat || 1);
      return {
        distanceM: acc.distanceM + (segment.distanceM ?? 0) * repeat,
        // Отдых между повторами считается (repeat - 1) раз, а не repeat:
        // после последнего повтора отдыхать уже незачем.
        durationSec:
          acc.durationSec +
          (segment.durationSec ?? 0) * repeat +
          (segment.restSec ?? 0) * Math.max(0, repeat - 1),
      };
    },
    { distanceM: 0, durationSec: 0 },
  );
}
