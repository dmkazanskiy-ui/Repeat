import { tr, CollapsibleSection, Section } from "../ui";
import Segmented from "../ui/Segmented";
import { IconBadge, Tile, radius, text } from "../ui";
import { Card } from "../ui";
import { CARD_IN } from "../theme";
import { fmtWeightRound, unitLabel } from "../lib/units";
import { useMemo, useRef, useState } from "react";
import {
  Box,
  Button,
  Chip,
  Collapse,
  Divider,
  IconButton,
  Stack,
  TextField,
  Typography,
} from "@mui/material";
import { alpha } from "@mui/material/styles";
import { TrendingUpRounded as TrendingUpRoundedIcon, TrendingDownRounded as TrendingDownRoundedIcon, TrendingFlatRounded as TrendingFlatRoundedIcon } from "../ui/icons";
import { ChevronLeft as ChevronLeftIcon } from "../ui/icons";
import { ChevronRight as ChevronRightIcon } from "../ui/icons";
import { Close as CloseIcon } from "../ui/icons";
import { ExpandMore as ExpandMoreIcon } from "../ui/icons";
import { PriorityHighRounded } from "../ui/icons";
import { SwapHorizRounded as SwapHorizRoundedIcon } from "../ui/icons";
import NumberTicker from "../components/NumberTicker";
import PeriodMeter, { type MeterRow } from "../components/analytics/PeriodMeter";
import OverviewCard from "../components/analytics/OverviewCard";
import StrengthProgress from "../components/analytics/StrengthProgress";
import { RulerMeter, ScoreRing, WeekDots } from "../components/analytics/Meters";
import FitnessCenterOutlinedIcon from "@mui/icons-material/FitnessCenterOutlined";
import { ScheduleOutlined as ScheduleOutlinedIcon } from "../ui/icons";
import MonitorWeightOutlinedIcon from "@mui/icons-material/MonitorWeightOutlined";
import { PlaceOutlined as PlaceOutlinedIcon } from "../ui/icons";
import { ListAltOutlined as ListAltOutlinedIcon } from "../ui/icons";
import { RepeatRounded as RepeatRoundedIcon } from "../ui/icons";
import RadarChart from "../components/analytics/RadarChart";
import BodyMap from "../components/analytics/BodyMap";
import MuscleFocusCard from "../components/analytics/MuscleFocusCard";
import CapacitiesCard from "../components/analytics/CapacitiesCard";
import GoalLensCard from "../components/analytics/GoalLensCard";
import PlateauCard, { PLATEAU_COLOR } from "../components/analytics/PlateauCard";
import BodyPanel from "../components/BodyPanel";
import { TYPE_COLOR, typeColor } from "../lib/activityColors";
import { recoveryDurationSec, sessionDurationSec, sessionSetCount, sessionVolume } from "../lib/types";
import type { FocusGoal } from "../lib/workoutBuilder";
import RestBalanceCard from "../components/analytics/RestBalanceCard";
import StrengthHero from "../components/analytics/StrengthHero";
import type { HeroData } from "../components/analytics/SummaryHero";
import {
  activePlateaus,
  muscleFocus,
  FOCUS_WINDOW_DAYS,
  plateauDetail,
  formatWodResult,
  wodHistory,
  bucketKey,
  bucketStarts,
  buildPeriod,
  capacityProgress,
  compareMetric,
  goalVerdict,
  dayKeys,
  restBalance,
  consistency,
  isOngoing,
  distribution,
  heatmap,
  loadBaseline,
  movementBalance,
  muscleLoads,
  newRecordsInPeriod,
  programProgress,
  readiness,
  series,
  summarize,
  trainedExercises,
  averagePerActiveDay,
  sleepRecovery,
  sleepAfterLoad,
  dayGoalsStats,
  cardioDisciplinesWithData,
  cardioProgress,
  DISCIPLINE_LABELS,
} from "../lib/analytics";
import type { CardioDiscipline } from "../lib/analytics";
import SleepCard from "../components/analytics/SleepCard";
import SleepLoadCard from "../components/analytics/SleepLoadCard";
import DayGoalsCard from "../components/analytics/DayGoalsCard";
import { resolveGoals } from "../lib/dayActivity";
import type { DayGoals } from "../lib/dayActivity";
import CardioProgressView from "../components/analytics/CardioProgressView";
import IntensityCard from "../components/analytics/IntensityCard";
import FitnessCard from "../components/analytics/FitnessCard";
import AerobicCard from "../components/analytics/AerobicCard";
import { aerobicAdvice, fitnessAge, vo2Sports, vo2Trend, type Vo2Sport } from "../lib/analytics/aerobic";
import { useIntensity } from "../lib/intensityData";
import { decouplingTrend, fitness, intensityDistribution } from "../lib/analytics";
import type { IntensityScope } from "../lib/analytics";
import type {
  BalanceRow,
  HeatCell,
  Muscle,
  PlateauDetail,
  WodSummary,
  MuscleLoad,
  WorkoutComparison,
} from "../lib/analytics";
import type { MetricKey, PersonalRecord } from "../lib/analytics";
import type { PeriodMode } from "../lib/analytics";
import { L, useLang, useT } from "../lib/i18n";
import {
  weekdaysShort,
    addDays,
  formatDate,
  formatDuration,
  formatVolume,
  formatWeight,
  monthTitle,
  parseDateKey,
  today,
  weekGrid,
} from "../lib/format";
import { bestE1rm, countedSession, exerciseName, isTrainingSession } from "../lib/types";
import type {
  BodyEntry,
  Exercise,
  RecoveryEntry,
  Session,
  TrainingProgram,
} from "../lib/types";
import { ink, signal, accentRgba } from "../lib/themeMode";

interface Props {
  sessions: Session[];
  exercises: Exercise[];
  programs: TrainingProgram[];
  recovery: RecoveryEntry[];
  focusGoal: FocusGoal | null;
  /** Вкладка «Тело»: замеры и вход в галерею фото. */
  bodyEntries: BodyEntry[];
  onChangeBody: (entries: BodyEntry[]) => void;
  /** Открыть сразу «Тело» с формой нового замера (из напоминания про вес). */
  startWithWeight?: boolean;
  /** Свои дневные цели; null — от истории. */
  dayGoals?: Partial<DayGoals> | null;
}

// Разделы аналитики — по четырём вопросам пользователя.
type View = "volume" | "strength" | "muscles" | "recovery" | "body";
type ProgressOf = "strength" | CardioDiscipline;

export default function AnalyticsScreen({
  sessions: allSessions,
  exercises,
  programs,
  recovery,
  focusGoal,
  bodyEntries,
  onChangeBody,
  startWithWeight = false,
  dayGoals = null,
}: Props) {
  const t = useT();
  const lang = useLang();
  // Записи восстановления — не тренировки: в тренировочную аналитику (объём,
  // счётчики, сила, мышцы, heatmap) они не идут. Отдельная аналитика баланса
  // восстановления получит полный список отдельно (следующий этап).
  const sessions = useMemo(
    () => allSessions.filter(isTrainingSession),
    [allSessions],
  );
  const [mode, setMode] = useState<PeriodMode>("week");
  const [anchor, setAnchor] = useState(today());
  const [from, setFrom] = useState(addDays(today(), -29));
  const [to, setTo] = useState(today());
  const [metric, setMetric] = useState<MetricKey>("workouts");
  const [view, setView] = useState<View>(startWithWeight ? "body" : "volume");
  const [lensGoal, setLensGoal] = useState<FocusGoal>(focusGoal ?? "strength");
  const [strengthOpen, setStrengthOpen] = useState(false);
  const [recordsOpen, setRecordsOpen] = useState(false);
  // Подсветка мышцы на карте по тапу в сводке.
  const [focusMuscle, setFocusMuscle] = useState<Muscle | null>(null);
  // Плато: алерт вверху ведёт в раздел «Прогресс» и раскрывает первое плато.
  const [openPlateau, setOpenPlateau] = useState<string | null>(null);
  const plateauRef = useRef<HTMLDivElement>(null);

  // Алерт плато можно убрать; вернётся, только если набор плато изменится.
  const [dismissedSig, setDismissedSig] = useState(() => {
    try {
      return localStorage.getItem("repeat_plateau_alert_dismissed") ?? "";
    } catch {
      return "";
    }
  });
  function dismissPlateauAlert(sig: string) {
    setDismissedSig(sig);
    try {
      localStorage.setItem("repeat_plateau_alert_dismissed", sig);
    } catch {
      /* приватный режим */
    }
  }

  function openPlateaus() {
    setView("strength");
    setOpenPlateau(plateaus[0]?.id ?? null);
    // Ререндер раздела успевает пройти до скролла.
    window.setTimeout(
      () => plateauRef.current?.scrollIntoView({ behavior: "smooth", block: "start" }),
      60,
    );
  }

  const period = useMemo(
    () => buildPeriod(mode, anchor, from, to),
    [mode, anchor, from, to],
  );

  const trained = useMemo(
    () => trainedExercises(sessions, exercises),
    [sessions, exercises, lang],
  );
  const capacities = useMemo(
    () => capacityProgress(sessions, period),
    [sessions, period, lang],
  );
  // Баланс отдыха считаем по ПОЛНОМУ списку (нужны и recovery-записи, и нагрузка),
  // а не по отфильтрованному от восстановления.
  const rest = useMemo(() => restBalance(allSessions, recovery), [allSessions, recovery, lang]);
  const records = useMemo(
    () => newRecordsInPeriod(sessions, exercises, period.startDate, period.endDate),
    [sessions, exercises, period, lang],
  );
  const cons = useMemo(() => consistency(sessions, period), [sessions, period]);
  // Нагрузка и heatmap — по текущей неделе / всей истории, не по периоду.
  const load = useMemo(() => loadBaseline(sessions), [sessions, lang]);
  // Даты восстановления (из полного списка) — красим ими пустые дни в heatmap.
  const recoveryDates = useMemo(
    () => new Set(allSessions.filter((s) => s.kind === "recovery").map((s) => s.date)),
    [allSessions],
  );
  // Для бар-графика «Итоги»: бакеты периода, где было восстановление, но НЕ было
  // тренировки — красим голубым (как пустые дни восстановления в heatmap).
  const heroRecoveryDays = useMemo(() => {
    const inPeriod = (d: string) => d >= period.startDate && d <= period.endDate;
    const trainingBuckets = new Set(
      sessions
        .filter((s) => inPeriod(s.date))
        .map((s) => bucketKey(s.date, period.aggregation)),
    );
    const recoveryBuckets = new Set(
      allSessions
        .filter((s) => s.kind === "recovery" && inPeriod(s.date))
        .map((s) => bucketKey(s.date, period.aggregation)),
    );
    return bucketStarts(period).map(
      (b) => recoveryBuckets.has(b) && !trainingBuckets.has(b),
    );
  }, [sessions, allSessions, period]);
  const heat = useMemo(() => heatmap(sessions, 12, today(), recoveryDates), [sessions, recoveryDates]);
  const ready = useMemo(() => readiness(sessions, recovery), [sessions, recovery, lang]);
  // Сон и восстановление по данным часов за период.
  const sleep = useMemo(() => sleepRecovery(recovery, period), [recovery, period]);
  // Не от периода: связи нужна история — последние 90 дней.
  const sleepLoad = useMemo(() => sleepAfterLoad(recovery, allSessions, today()), [recovery, allSessions]);
  const goals = useMemo(() => resolveGoals(dayGoals, recovery, today()), [dayGoals, recovery]);
  const goalStats = useMemo(
    () => dayGoalsStats(recovery, allSessions, period, goals, today()),
    [recovery, allSessions, period, goals],
  );
  // Пульс с часов: зоны, распределение интенсивности, дрейф второй половины.
  const intensityIdx = useIntensity();
  const [intensityScope, setIntensityScope] = useState<IntensityScope>("cardio");
  const intensity = useMemo(
    () => intensityDistribution(intensityIdx, allSessions, period, intensityScope),
    [intensityIdx, allSessions, period, intensityScope, lang],
  );
  // Форма и усталость (CTL/ATL) — не от периода: нужна история, показываем 90 дней.
  const fit = useMemo(() => fitness(allSessions, intensityIdx, today()), [allSessions, intensityIdx, lang]);
  // Аэробная форма: VO2max с часов за год и советы — тоже не от периода (28 дней интенсивности).
  const vo2List = useMemo(() => vo2Sports(recovery), [recovery]);
  const [vo2Pick, setVo2Pick] = useState<Vo2Sport>("run");
  const vo2Sport: Vo2Sport | null = vo2List.includes(vo2Pick) ? vo2Pick : (vo2List[0] ?? null);
  const vo2 = useMemo(() => (vo2Sport ? vo2Trend(recovery, vo2Sport) : null), [recovery, vo2Sport]);
  const fAge = useMemo(() => fitnessAge(recovery), [recovery]);
  const advice = useMemo(() => {
    if (!vo2) return [];
    const end = today();
    const p28 = buildPeriod("custom", end, addDays(end, -27), end);
    return aerobicAdvice({
      vo2,
      intensity: intensityDistribution(intensityIdx, allSessions, p28, "cardio"),
      fitness: fit,
      decoupling: decouplingTrend(intensityIdx, allSessions, vo2.sport === "bike" ? "bike" : "run"),
      sessions: allSessions,
    });
  }, [vo2, intensityIdx, allSessions, fit, lang]);
  // Прогресс по кардио: дисциплины с данными за всю историю.
  const disciplines = useMemo(() => cardioDisciplinesWithData(sessions), [sessions]);
  const [progressPick, setProgressOf] = useState<ProgressOf>("strength");
  const progressOf: ProgressOf =
    progressPick !== "strength" && disciplines.includes(progressPick)
      ? progressPick
      : trained.length === 0 && disciplines.length > 0
        ? disciplines[0]
        : "strength";
  const cardioP = useMemo(
    () => (progressOf === "strength" ? null : cardioProgress(sessions, period, progressOf)),
    [sessions, period, progressOf, lang],
  );
  const decTrend = useMemo(
    () => (progressOf === "strength" ? null : decouplingTrend(intensityIdx, allSessions, progressOf)),
    [intensityIdx, allSessions, progressOf],
  );
  // Активность текущей недели точками — для блока регулярности.
  const weekActive = useMemo(() => {
    const set = new Set(sessions.map((s) => s.date));
    return weekGrid(today()).map((d) => set.has(d));
  }, [sessions]);
  const todayIdx = (parseDateKey(today()).getDay() + 6) % 7;
  const plateaus = useMemo(
    () => activePlateaus(sessions, exercises),
    [sessions, exercises, lang],
  );
  // Задания (HYROX/WOD) — по всей истории, а не по периоду: их делают редко.
  const wods = useMemo(() => wodHistory(allSessions), [allSessions, lang]);
  // Разбор каждого плато: динамика по неделям + рекомендации.
  const plateauDetails = useMemo(
    () =>
      plateaus
        .map((p) => plateauDetail(sessions, exercises, p.id))
        .filter((d): d is PlateauDetail => d != null),
    [plateaus, sessions, exercises, lang],
  );
  // Сводка прогресса силы: сколько упражнений растёт/стабильно/снижается +
  // лидеры роста по изменению e1RM. Чтобы не листать десятки карточек.
  const strengthSummary = useMemo(() => {
    let up = 0;
    let flat = 0;
    let down = 0;
    const movers: Array<{ name: string; delta: number }> = [];
    for (const ex of trained) {
      if (ex.trend === "up") up += 1;
      else if (ex.trend === "down") down += 1;
      else if (ex.trend === "flat") flat += 1;
      const e = ex.points.filter((p) => p.e1rm != null);
      if (e.length >= 2) {
        movers.push({ name: ex.name, delta: e[e.length - 1].e1rm! - e[0].e1rm! });
      }
    }
    const gainers = movers
      .filter((m) => m.delta > 0.5)
      .sort((a, b) => b.delta - a.delta)
      .slice(0, 3);
    return { up, flat, down, plateau: plateaus.length, gainers };
  }, [trained, plateaus, lang]);
  const dist = useMemo(
    () => distribution(sessions, period.startDate, period.endDate),
    [sessions, period, lang],
  );
  const muscles = useMemo(
    () => muscleLoads(sessions, exercises, period),
    [sessions, exercises, period, lang],
  );
  const balance = useMemo(
    () => movementBalance(sessions, exercises, period.startDate, period.endDate),
    [sessions, exercises, period, lang],
  );
  // Баланс инерционен: на недельном окне один пропущенный день ног читается как
  // «дыра». Поэтому сводка всегда считается за четыре недели, независимо от
  // выбранного периода — об этом прямо написано в карточке.
  const focus = useMemo(() => {
    const end = today();
    const start = addDays(end, -(FOCUS_WINDOW_DAYS - 1));
    const window = buildPeriod("custom", end, start, end);
    return muscleFocus({
      loads: muscleLoads(sessions, exercises, window),
      balance: movementBalance(sessions, exercises, start, end),
      strengthSessions: sessions.filter(
        (s) => s.kind === "strength" && s.date >= start && s.date <= end,
      ).length,
      goal: focusGoal,
    });
  }, [sessions, exercises, focusGoal, lang]);
  // Прогресс по программе — по всей истории активной программы, вне периода.
  const programCompare = useMemo(() => {
    const active = programs.find((p) => !p.archivedAt);
    return active ? programProgress(active, sessions, exercises) : [];
  }, [programs, sessions, exercises, lang]);
  const summary = useMemo(
    () => summarize(sessions, period.startDate, period.endDate),
    [sessions, period],
  );

  // Линза цели: вердикт «как идёшь к цели» под выбранную цель.
  const lensVerdict = useMemo(
    () =>
      goalVerdict({
        goal: lensGoal,
        perWeek: cons.perWeek,
        streak: cons.currentStreak,
        readiness01: ready.score,
        restWarningHigh: rest.warning?.severity === "high",
        strengthUp: strengthSummary.up,
        plateau: strengthSummary.plateau,
        recordsCount: records.length,
        volumePercent: compareMetric(sessions, period, "volume").percent,
        endurance: capacities.find((c) => c.key === "endurance"),
        speed: capacities.find((c) => c.key === "speed"),
        cardioKm: summary.distance / 1000,
      }),
    [lensGoal, cons, ready, rest, strengthSummary, records, sessions, period, capacities, summary, lang],
  );

  // Лучший e1RM внутри периода + упражнение — для инсайта «Лучший результат».
  const bestInPeriod = useMemo(() => {
    let best = 0;
    let name = "";
    for (const s of sessions) {
      if (s.kind !== "strength") continue;
      if (s.date < period.startDate || s.date > period.endDate) continue;
      for (const ex of countedSession(s).exercises) {
        const v = bestE1rm(ex);
        if (v != null && v > best) {
          best = v;
          name = exerciseName(exercises.find((e) => e.id === ex.exerciseId));
        }
      }
    }
    return best > 0 ? { value: best, name } : null;
  }, [sessions, exercises, period, lang]);

  // Дневные ряды для мини-спарклайнов инсайтов (по дням периода).
  const heroSparks = useMemo(() => {
    const days = dayKeys(period.startDate, period.endDate);
    const inP = (d: string) => d >= period.startDate && d <= period.endDate;
    const dist = new Map<string, number>();
    const sets = new Map<string, number>();
    const e1rmDay = new Map<string, number>();
    const mobByDay = new Map<string, number>();
    for (const s of sessions) {
      if (s.date < period.startDate || s.date > period.endDate) continue;
      if (s.kind === "cardio") {
        dist.set(s.date, (dist.get(s.date) ?? 0) + (s.cardio?.distanceM ?? 0));
      }
      if (s.kind === "mobility") {
        mobByDay.set(s.date, (mobByDay.get(s.date) ?? 0) + 1);
      }
      if (s.kind === "strength") {
        let ss = 0;
        let best = 0;
        for (const ex of countedSession(s).exercises) {
          ss += ex.sets.length;
          const v = bestE1rm(ex);
          if (v != null && v > best) best = v;
        }
        sets.set(s.date, (sets.get(s.date) ?? 0) + ss);
        if (best > 0) e1rmDay.set(s.date, Math.max(e1rmDay.get(s.date) ?? 0, best));
      }
    }
    // Лучший результат — накопительный максимум e1RM (растущая линия).
    let run = 0;
    const best = days.map((d) => {
      const v = e1rmDay.get(d);
      if (v && v > run) run = v;
      return run;
    });
    // Рекорды — накопительное число за период.
    const recByDay = new Map<string, number>();
    for (const r of records) recByDay.set(r.achievedAt, (recByDay.get(r.achievedAt) ?? 0) + 1);
    let c = 0;
    const recordsCum = days.map((d) => {
      c += recByDay.get(d) ?? 0;
      return c;
    });
    // Восстановление — из полного списка (не тренировка), накопительно.
    const recovByDay = new Map<string, number>();
    for (const s of allSessions) {
      if (s.kind === "recovery" && inP(s.date)) {
        recovByDay.set(s.date, (recovByDay.get(s.date) ?? 0) + 1);
      }
    }
    let cm = 0;
    const mobilityCum = days.map((d) => {
      cm += mobByDay.get(d) ?? 0;
      return cm;
    });
    let cr = 0;
    const recoveryCum = days.map((d) => {
      cr += recovByDay.get(d) ?? 0;
      return cr;
    });
    return {
      cardio: days.map((d) => dist.get(d) ?? 0),
      sets: days.map((d) => sets.get(d) ?? 0),
      best,
      records: recordsCum,
      mobility: mobilityCum,
      recovery: recoveryCum,
    };
  }, [sessions, allSessions, period, records]);

  // Строки «Итогов» по видам: доля в полосе — число тренировок, раскрытие — подробности.
  const meterRows: MeterRow[] = useMemo(() => {
    const inP = (d: string) => d >= period.startDate && d <= period.endDate;
    const of = (kind: string, list = sessions) => list.filter((x) => x.kind === kind && inP(x.date));
    const dur = (list: typeof sessions, rec = false) =>
      list.reduce((a, x) => a + ((rec ? recoveryDurationSec(x) : sessionDurationSec(x)) ?? 0), 0);
    const count = (n: number) => String(n);
    const strength = of("strength");
    const cardio = of("cardio");
    const mobility = of("mobility");
    const recovery = of("recovery", allSessions);
    const vol = strength.reduce((a, x) => a + sessionVolume(x), 0);
    const sets = strength.reduce((a, x) => a + sessionSetCount(x), 0);
    const dist = cardio.reduce((a, x) => a + (x.cardio?.distanceM ?? 0), 0);
    const km = (m: number) => `${(m / 1000).toFixed(1).replace(".", L(",", "."))} ${L("км", "km")}`;
    const time = (sec: number) => (sec >= 60 ? formatDuration(sec) : "—");
    return [
      {
        id: "strength",
        label: L("Силовые", "Strength"),
        color: typeColor("strength"),
        share: strength.length,
        value: strength.length ? `${strength.length} · ${formatVolume(vol)}` : "—",
        details: [
          { label: L("Тоннаж", "Tonnage"), value: vol ? formatVolume(vol) : "—" },
          { label: L("Подходы", "Sets"), value: sets ? count(sets) : "—" },
          { label: L("Лучший e1RM", "Best e1RM"), value: bestInPeriod ? fmtWeightRound(bestInPeriod.value) : "—" },
          { label: L("Рекорды", "Records"), value: count(records.length) },
          { label: L("Растут в силе", "Gaining"), value: strengthSummary.up ? `${strengthSummary.up} ${L("упр.", "ex.")}` : "—" },
          { label: L("Время", "Time"), value: time(dur(strength)) },
        ],
      },
      {
        id: "cardio",
        label: L("Кардио", "Cardio"),
        color: typeColor("cardio"),
        share: cardio.length,
        value: cardio.length ? `${cardio.length} · ${dist ? km(dist) : time(dur(cardio))}` : "—",
        details: [
          { label: L("Тренировок", "Workouts"), value: count(cardio.length) },
          { label: L("Дистанция", "Distance"), value: dist ? km(dist) : "—" },
          { label: L("Время", "Time"), value: time(dur(cardio)) },
        ],
      },
      {
        id: "mobility",
        label: L("Мобилити", "Mobility"),
        color: typeColor("mobility"),
        share: mobility.length,
        value: mobility.length ? `${mobility.length} · ${time(dur(mobility))}` : "—",
        details: [
          { label: L("Сессий", "Sessions"), value: count(mobility.length) },
          { label: L("Время", "Time"), value: time(dur(mobility)) },
        ],
      },
      {
        id: "recovery",
        label: L("Восстановление", "Recovery"),
        color: typeColor("recovery"),
        share: recovery.length,
        value: recovery.length ? `${recovery.length} · ${time(dur(recovery, true))}` : "—",
        details: [
          { label: L("Процедур", "Sessions"), value: count(recovery.length) },
          { label: L("Время", "Time"), value: time(dur(recovery, true)) },
        ],
      },
    ];
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sessions, allSessions, period, records, bestInPeriod, strengthSummary, lang]);

  const activeMeterRows = useMemo(() => meterRows.filter((r) => r.share > 0), [meterRows]);

  // Данные карточки-фокуса «Итоги».
  const hero: HeroData = useMemo(() => {
    const volCompare = compareMetric(sessions, period, "volume");
    const volSeries = series(sessions, period, "volume");
    const dailyVolume = volSeries.map((p) => p.value);
    const barTips = volSeries.map((p) => ({ value: p.value ? formatVolume(p.value) : "—", label: formatDate(p.date) }));
    const wk = summary.workouts;
    const days = summary.activeDays;
    const modeWord = mode === "month" ? L("месяца", "month") : mode === "custom" ? L("периода", "period") : L("недели", "week");
    const compareWord =
      mode === "month" ? L("прошлому месяцу", "last month") : mode === "custom" ? L("прошлому периоду", "last period") : L("прошлой неделе", "last week");
    const pct = volCompare.percent;
    const up = strengthSummary.up;
    const inP = (d: string) => d >= period.startDate && d <= period.endDate;
    const mobilityCount = sessions.filter((s) => s.kind === "mobility" && inP(s.date)).length;
    const recoveryCount = allSessions.filter((s) => s.kind === "recovery" && inP(s.date)).length;
    return {
      title: L(`Итоги ${modeWord}`, `This ${modeWord}`),
      changeLabel: `${L("к", "vs")} ${compareWord}`,
      changePercent: pct,
      workoutsText: `${wk} ${lang === "ru" ? ruPlural(wk, "тренировка", "тренировки", "тренировок") : wk === 1 ? "workout" : "workouts"}`,
      daysText: `${L("в", "across")} ${days} ${lang === "ru" ? ruPlural(days, "тренировочном дне", "тренировочных днях", "тренировочных днях") : days === 1 ? "training day" : "training days"}`,
      volumeText: formatVolume(summary.volume),
      volumeTick: summary.volume > 0 ? { value: summary.volume, format: (v: number) => formatVolume(v) } : undefined,
      dailyVolume,
      barTips,
      recoveryDays: heroRecoveryDays,
      cardio: {
        value:
          summary.distance > 0
            ? `${(summary.distance / 1000).toFixed(1).replace(".", L(",", "."))} ${L("км", "km")}`
            : "—",
        sub: summary.distance > 0 ? L("дистанция", "distance") : L("нет кардио", "no cardio"),
        spark: heroSparks.cardio,
        color: ink("#f87171"),
      },
      best: {
        prefix: bestInPeriod ? "e1RM" : undefined,
        value: bestInPeriod ? fmtWeightRound(bestInPeriod.value) : "—",
        sub: bestInPeriod
          ? bestInPeriod.name
            ? `«${bestInPeriod.name}»`
            : L("лучший подход периода", "best set of the period")
          : L("нет силовых данных", "no strength data"),
        spark: heroSparks.best,
        color: ink("#a78bfa"),
      },
      records: {
        value: `${records.length}`,
        suffix: lang === "ru" ? ruPlural(records.length, "новый", "новых", "новых") : "new",
        sub: lang === "ru" ? ruPlural(records.length, "личный рекорд", "личных рекорда", "личных рекордов") : records.length === 1 ? "personal record" : "personal records",
        spark: heroSparks.records,
        color: ink("#f59e0b"),
      },
      progress: {
        value: up > 0 ? `${up} ${L("упр.", "ex.")}` : "—",
        sub: up > 0 ? L("растут в силе", "gaining strength") : L("пока без роста", "no gains yet"),
        spark: heroSparks.sets,
        color: ink("#4ade80"),
      },
      mobility: {
        value: mobilityCount > 0 ? `${mobilityCount}` : "—",
        suffix: mobilityCount > 0 ? (lang === "ru" ? ruPlural(mobilityCount, "сессия", "сессии", "сессий") : mobilityCount === 1 ? "session" : "sessions") : undefined,
        sub: mobilityCount > 0 ? L("мобилити", "mobility") : L("нет мобилити", "no mobility"),
        spark: heroSparks.mobility,
        color: ink("#4ade80"),
      },
      recovery: {
        value: recoveryCount > 0 ? `${recoveryCount}` : "—",
        suffix: recoveryCount > 0 ? (lang === "ru" ? ruPlural(recoveryCount, "процедура", "процедуры", "процедур") : recoveryCount === 1 ? "session" : "sessions") : undefined,
        sub: recoveryCount > 0 ? L("восстановление", "recovery") : L("нет восстановления", "no recovery"),
        spark: heroSparks.recovery,
        color: ink("#38bdf8"),
      },
    };
  }, [sessions, allSessions, period, summary, mode, strengthSummary, bestInPeriod, records, heroSparks, heroRecoveryDays, lang]);

  function shift(dir: number) {
    setAnchor(
      mode === "month" ? addMonthAnchor(anchor, dir) : addDays(anchor, dir * 7),
    );
  }

  function labelOf(key: string): string {
    if (period.aggregation === "day") {
      const d = parseDateKey(key).getDay();
      return weekdaysShort()[(d + 6) % 7];
    }
    return formatDate(key);
  }

  const rangeLabel =
    mode === "month"
      ? monthTitle(parseDateKey(anchor))
      : `${formatDate(period.startDate)} — ${formatDate(period.endDate)}`;

  const avgPerDay = averagePerActiveDay(
    sessions,
    period.startDate,
    period.endDate,
    metric,
  );

  // С часами аналитика есть и без единой тренировки: сон, цели дня, восстановление.
  const hasWatch = recovery.some((e) => e.sleepMin != null || e.hrvMs != null || e.steps != null || e.activeKcal != null);
  if (sessions.length === 0 && !hasWatch) {
    return (
      <Box sx={{ pb: 10 }}>
        <Typography variant="h1" sx={{ mb: 2 }}>
          {t("Аналитика", "Analytics")}
        </Typography>
        <Typography variant="body2" color="text.secondary" sx={{ py: 4 }}>
          {t("Добавьте первую тренировку, чтобы увидеть аналитику.", "Add your first workout to see analytics.")}
        </Typography>
      </Box>
    );
  }

  return (
    <Box sx={{ pb: 10 }}>
      <Typography variant="h1" sx={{ mb: 2 }}>
        {t("Аналитика", "Analytics")}
      </Typography>

      <Box sx={{ mb: 2 }}>
        <Segmented
          ariaLabel={t("Период", "Period")}
          value={mode}
          onChange={setMode}
          options={[
            { value: "week", label: t("Неделя", "Week") },
            { value: "month", label: t("Месяц", "Month") },
            { value: "custom", label: t("Период", "Range") },
          ]}
        />
      </Box>

      {mode === "custom" ? (
        <Stack direction="row" spacing={1} sx={{ mb: 1, alignItems: "center" }}>
          <TextField
            type="date"
          slotProps={{ inputLabel: { shrink: true } }}
            label={t("С", "From")}
            value={from}
            onChange={(e) => setFrom(e.target.value)}
            sx={{ flex: 1 }}
          />
          <TextField
            type="date"
          slotProps={{ inputLabel: { shrink: true } }}
            label={t("По", "To")}
            value={to}
            onChange={(e) => setTo(e.target.value)}
            sx={{ flex: 1 }}
          />
        </Stack>
      ) : (
        <Stack
          direction="row"
          sx={{ alignItems: "center", justifyContent: "space-between" }}
        >
          <IconButton onClick={() => shift(-1)} aria-label={t("Раньше", "Earlier")}>
            <ChevronLeftIcon />
          </IconButton>
          <Typography variant="subtitle1" sx={{ fontWeight: 600 }}>
            {rangeLabel}
          </Typography>
          <IconButton onClick={() => shift(1)} aria-label={t("Позже", "Later")}>
            <ChevronRightIcon />
          </IconButton>
        </Stack>
      )}
      <Typography
        variant="caption"
        color="text.secondary"
        sx={{ display: "block", textAlign: "center", mb: 2 }}
      >
        {t("сравнение с", "vs")} {formatDate(period.comparison.startDate)} —{" "}
        {formatDate(period.comparison.endDate)}
        {isOngoing(period) ? t(" · период ещё идёт", " · period in progress") : ""}
      </Typography>

      {/* Итоги периода — карточка-фокус с крупными числами и инсайтами 2×2 */}
      {/* Итоги периода: коротко — итог и полоса по видам, по тапу — подробности */}
      {/* Виды, которых в периоде не было, не показываем. Набор строк сменился —
          перемонтируем: пружины полосы заведены по числу строк. */}
      <PeriodMeter
        key={activeMeterRows.map((r) => r.id).join()}
        title={hero.title}
        changePercent={hero.changePercent}
        changeLabel={hero.changeLabel}
        total={summary.workouts}
        totalWord={(n) => (lang === "ru" ? ruPlural(n, "тренировка", "тренировки", "тренировок") : n === 1 ? "workout" : "workouts")}
        sub={hero.daysText}
        rows={activeMeterRows}
      />

      {/* Плато — маленький алерт под первым дашбордом, разбор живёт в «Прогрессе» */}
      {plateaus.length > 0 && plateaus.map((p) => p.id).sort().join("|") !== dismissedSig && (
        <Card
          role="button"
          tabIndex={0}
          onClick={openPlateaus}
          sx={{
            mb: 2,
            cursor: "pointer",
            display: "flex",
            alignItems: "center",
            gap: 1.25,
            borderColor: "divider" }}
        >
          <Box
            sx={{
              width: 28,
              height: 28,
              borderRadius: "50%",
              flexShrink: 0,
              display: "grid",
              placeItems: "center",
              color: PLATEAU_COLOR,
              bgcolor: alpha(PLATEAU_COLOR, 0.18),
            }}
          >
            <PriorityHighRounded sx={{ fontSize: 18 }} />
          </Box>
          <Box sx={{ flex: 1, minWidth: 0 }}>
            <Typography variant="body2" sx={{ fontWeight: 700 }}>
              {plateaus.length === 1
                ? `${t("Плато", "Plateau")}: ${plateaus[0].name}`
                : `${t("Плато", "Plateaus")}: ${plateaus.length} ${t(
                    ruPlural(plateaus.length, "упражнение", "упражнения", "упражнений"),
                    plateaus.length === 1 ? "exercise" : "exercises",
                  )}`}
            </Typography>
            <Typography variant="caption" color="text.secondary">
              {t("Разобрать в «Прогрессе»", "See the breakdown in Progress")}
            </Typography>
          </Box>
          <IconButton
            size="small"
            aria-label={t("Скрыть", "Dismiss")}
            onClick={(e) => {
              e.stopPropagation();
              dismissPlateauAlert(plateaus.map((p) => p.id).sort().join("|"));
            }}
            sx={{ color: "text.secondary", mr: -0.5 }}
          >
            <CloseIcon fontSize="small" />
          </IconButton>
        </Card>
      )}

      {/* Разделы — отвечают на 4 вопроса, чтобы не вываливать всё простынёй */}
      <Box sx={{ mb: 2 }}>
        <Segmented
          fit="content"
          ariaLabel={t("Раздел", "Section")}
          value={view}
          onChange={setView}
          options={[
            { value: "volume", label: t("Объём", "Volume") },
            { value: "strength", label: t("Прогресс", "Progress") },
            { value: "muscles", label: t("Мышцы", "Muscles") },
            { value: "recovery", label: t("Восстановление", "Recovery") },
            { value: "body", label: t("Тело", "Body") },
          ]}
        />
      </Box>

      {view === "volume" && (
        <>
      <Section
        first
        title={t("Обзор", "Overview")}
        action={
          <Typography variant="caption" color="text.secondary" noWrap>
            {rangeLabel}
          </Typography>
        }
      >
      <OverviewCard
        sessions={sessions}
        period={period}
        metric={metric}
        onMetric={setMetric}
        labelOf={labelOf}
        avgPerDay={avgPerDay}
      />
      </Section>

      {/* Цели дня — движение, шаги, активные минуты (руками → часы → дневник) */}
      {goalStats.hasData && (
        <Section title={t("Цели дня", "Daily goals")}>
          <DayGoalsCard data={goalStats} goals={goals} labelOf={labelOf} />
        </Section>
      )}

      {/* Распределение активности */}
      {dist.length > 0 && (
        <Box sx={{ mt: 3 }}>
          <Typography variant="h2" sx={{ mb: 1.5 }}>
            {t("Распределение", "Distribution")}
          </Typography>
          {dist.length >= 3 ? (
            <RadarChart
              data={dist.map((slice) => ({ label: slice.label, value: slice.count }))}
              formatValue={(v) => String(Math.round(v))}
            />
          ) : (
            <Stack spacing={1}>
              {dist.map((slice) => (
                <DistributionBar key={slice.key} slice={slice} />
              ))}
            </Stack>
          )}
        </Box>
      )}

      {/* Регулярность */}
      <Typography variant="h2" sx={{ mt: 3, mb: 1.5 }}>
        {t("Регулярность", "Consistency")}
      </Typography>
      <Card sx={{ mb: 1.5 }}>
        <Stack direction="row" spacing={1} sx={{ alignItems: "baseline", mb: 1.5 }}>
          <Typography sx={{ ...text.label, flex: 1 }}>
            {t("Эта неделя", "This week")}
          </Typography>
          <Typography variant="caption" color="text.secondary">
            {t("серия", "streak")} {cons.currentStreak}
          </Typography>
        </Stack>
        <WeekDots active={weekActive} labels={weekdaysShort()} todayIndex={todayIdx} />
      <Box sx={{ display: "grid", gridTemplateColumns: "repeat(2, minmax(0, 1fr))", gap: 1, mt: 2 }}>
        <StatTile value={cons.activeDays} label={t("Активных дней", "Active days")} />
        <StatTile value={cons.perWeek} format={(v) => v.toFixed(1).replace(".", L(",", "."))} label={t("Тренировок в неделю", "Workouts / week")} />
        <StatTile value={cons.longestStreak} label={t("Лучшая серия", "Best streak")} />
        <StatTile value={cons.activeWeekRatio * 100} format={(v) => `${Math.round(v)}%`} label={t("Активных недель", "Active weeks")} />
      </Box>
      </Card>

      {/* Календарная heatmap активности */}
      <Typography variant="h2" sx={{ mt: 3, mb: 1.5 }}>
        {t("Активность", "Activity")}
      </Typography>
      <Heatmap grid={heat} />
        </>
      )}

      {/* Прогресс: сила или кардио-дисциплина — когда есть кардио с дистанцией */}
      {view === "strength" && disciplines.length > 0 && (
        <Box sx={{ mb: 1.5 }}>
          <Segmented
            size="small"
            fit="content"
            ariaLabel={t("Что смотреть", "What to show")}
            value={progressOf}
            onChange={setProgressOf}
            options={[
              ...(trained.length > 0 ? [{ value: "strength" as ProgressOf, label: t("Сила", "Strength") }] : []),
              ...disciplines.map((d) => ({ value: d as ProgressOf, label: DISCIPLINE_LABELS[d] })),
            ]}
          />
        </Box>
      )}

      {view === "strength" && cardioP && <CardioProgressView p={cardioP} labelOf={labelOf} decoupling={decTrend} />}

      {view === "strength" && !cardioP && (
        <>
      {/* Главный график раздела: прогноз максимума + полоса плато */}
      <StrengthHero exercises={trained} sessions={sessions} initialId={plateaus[0]?.id ?? null} />

      {/* Плато — разбор: динамика по неделям и что делать */}
      <Box ref={plateauRef}>
        <PlateauCard
          details={plateauDetails}
          openId={openPlateau}
          onToggle={(id) => setOpenPlateau((prev) => (prev === id ? null : id))}
        />
      </Box>

      {/* Линза цели «как идёшь к цели» — с селектором цели */}
      {sessions.length > 0 && (
        <GoalLensCard goal={lensGoal} verdict={lensVerdict} onChangeGoal={setLensGoal} />
      )}

      {/* Что развивается — только когда есть реальный тренд хотя бы по одному
          качеству; без данных блок был пустой и бесполезный. */}
      {capacities.some((c) => c.hasData && c.direction !== "none") && (
        <>
          <Typography variant="h2" sx={{ mb: 1.5 }}>
            {t("Что развивается", "What's improving")}
          </Typography>
          <CapacitiesCard items={capacities} />
        </>
      )}

      {/* Прогресс силы — дашборд без проваливания в каждое упражнение */}
      <Typography variant="h2" sx={{ mt: 3, mb: 1.5 }}>
        {t("Прогресс силы", "Strength progress")}
      </Typography>
      {trained.length === 0 ? (
        <Typography variant="body2" color="text.secondary">
          {t("Занеси несколько силовых с весом и повторами — появится прогресс.", "Log a few strength workouts with weight and reps — progress will show here.")}
        </Typography>
      ) : (
        <>
          <Card>
            {/* Те же плитки, что в «Как идёшь к цели»: подпись сверху, число, стрелка тренда. */}
            <Box sx={{ display: "grid", gridTemplateColumns: "repeat(2, minmax(0, 1fr))", gap: 1 }}>
              <StatusCount value={strengthSummary.up} label={t("Растут", "Rising")} tone="up" />
              <StatusCount value={strengthSummary.flat} label={t("Стабильны", "Steady")} tone="flat" />
              <StatusCount value={strengthSummary.down} label={t("Снижаются", "Falling")} tone="down" />
              <StatusCount value={strengthSummary.plateau} label={t("Плато", "Plateau")} tone="warn" />
            </Box>
            {strengthSummary.gainers.length > 0 && (
              <>
                <Typography
                  variant="caption"
                  color="text.secondary"
                  sx={{ display: "block", mt: 2, mb: 1 }}
                >
                  {t("Лидеры роста e1RM", "e1RM gainers")}
                </Typography>
                <Box sx={{ display: "flex", gap: 0.75, flexWrap: "wrap" }}>
                  {strengthSummary.gainers.map((g) => (
                    <Chip
                      key={g.name}
                      size="small"
                      color="primary"
                      variant="outlined"
                      label={`${exerciseName(g)} +${fmtWeightRound(g.delta)}`}
                    />
                  ))}
                </Box>
              </>
            )}
          </Card>
          <Button
            fullWidth
            onClick={() => setStrengthOpen((v) => !v)}
            endIcon={
              <ExpandMoreIcon
                sx={{ transition: tr("transform"), transform: strengthOpen ? "rotate(180deg)" : "none" }}
              />
            }
            sx={{ mt: 1, justifyContent: "space-between", px: 2 }}
          >
            {t("Детализация по упражнениям", "Per-exercise detail")} · {trained.length}
          </Button>
          <Collapse in={strengthOpen} unmountOnExit>
            <Box sx={{ mt: 1 }}>
              <StrengthProgress exercises={trained} sessions={sessions} />
            </Box>
          </Collapse>
        </>
      )}

      {/* Рекорды — свежие сверху, остальные под дропдауном */}
      <Stack direction="row" spacing={1} sx={{ alignItems: "center", mt: 3, mb: 1.5 }}>
        <Typography variant="h2">{t("Рекорды", "Records")}</Typography>
        {records.length > 0 && (
          <Chip
            size="small"
            label={`+${records.length} ${t("за период", "this period")}`}
            sx={{ height: 22, fontSize: 11, bgcolor: accentRgba(0.12), color: "primary.main" }}
          />
        )}
      </Stack>
      {records.length === 0 ? (
        <Typography variant="body2" color="text.secondary">
          {t("За выбранный период новых рекордов нет.", "No new records for the selected period.")}
        </Typography>
      ) : (
        <>
          <Stack spacing={1.25}>
            {records.slice(0, 2).map((r, i) => (
              <RecordRow key={`${r.type}-${r.exerciseId ?? "g"}-${i}`} record={r} />
            ))}
          </Stack>
          {records.length > 2 && (
            <>
              <Button
                fullWidth
                onClick={() => setRecordsOpen((v) => !v)}
                endIcon={
                  <ExpandMoreIcon
                    sx={{ transition: tr("transform"), transform: recordsOpen ? "rotate(180deg)" : "none" }}
                  />
                }
                sx={{ mt: 1.25, justifyContent: "space-between", px: 2 }}
              >
                {t("Ещё", "More")} {records.length - 2}
              </Button>
              <Collapse in={recordsOpen} unmountOnExit>
                <Stack spacing={1.25} sx={{ mt: 1.25 }}>
                  {records.slice(2).map((r, i) => (
                    <RecordRow key={`more-${r.type}-${r.exerciseId ?? "g"}-${i}`} record={r} />
                  ))}
                </Stack>
              </Collapse>
            </>
          )}
        </>
      )}

      {/* Прогресс по программе A→A */}
      {programCompare.length > 0 && (
        <CollapsibleSection id="program-progress" title={t("Прогресс по программе", "Program progress")} count={programCompare.length}>
          <Stack spacing={1.5}>
            {programCompare.map((c) => (
              <ProgramCompareCard key={c.workoutId} c={c} />
            ))}
          </Stack>
        </CollapsibleSection>
      )}

      {/* Задания: HYROX и кроссфит-бенчмарки — одно и то же задание во времени */}
      {wods.length > 0 && (
        <Box sx={{ mt: 3 }}>
          <Typography variant="h2" sx={{ mb: 1.5 }}>
            {t("Задания и WOD", "Workouts & WODs")}
          </Typography>
          <Stack spacing={1.25}>
            {wods.map((w) => (
              <WodRow key={w.key} summary={w} />
            ))}
          </Stack>
        </Box>
      )}
        </>
      )}

      {view === "body" && (
        <BodyPanel
          bodyEntries={bodyEntries}
          onChangeBody={onChangeBody}
          autoAdd={startWithWeight}
        />
      )}

      {view === "muscles" && (
        <>
      {muscles.length > 0 ? (
        <Box>
          <Typography variant="h2" sx={{ mb: 0.5 }}>
            {t("Мышечные группы", "Muscle groups")}
          </Typography>
          <Typography variant="caption" color="text.secondary" sx={{ display: "block", mb: 1.5 }}>
            {t("Эквивалентные подходы с учётом вторичной нагрузки. Классификация упражнений предварительная.", "Equivalent sets counting secondary load. Exercise classification is preliminary.")}
          </Typography>
          <Card sx={{ mb: 1.5 }}>
            <BodyMap loads={muscles} highlight={focusMuscle} />
          </Card>
          {/* Сводка сразу под картой: сначала картина, потом вывод из неё. */}
          <MuscleFocusCard focus={focus} onPick={setFocusMuscle} />
          <Stack spacing={1.25}>
            {muscles.map((load) => (
              <MuscleBar key={load.muscle} load={load} max={muscles[0].adjustedSets} />
            ))}
          </Stack>
        </Box>
      ) : (
        <Typography variant="body2" color="text.secondary">
          {t("Занеси силовые с весом и повторами — появится нагрузка по мышцам.", "Log strength workouts with weight and reps — muscle load will show here.")}
        </Typography>
      )}

      {balance.length > 0 && (
        <Box sx={{ mt: 3 }}>
          <Typography variant="h2" sx={{ mb: 1.5 }}>
            {t("Баланс движений", "Movement balance")}
          </Typography>
          <Stack spacing={1.5}>
            {balance.map((row) => (
              <BalanceBar key={row.key} row={row} />
            ))}
          </Stack>
        </Box>
      )}
        </>
      )}

      {view === "recovery" && (
        <>
      {/* Сон и восстановление с часов — с двух дней данных */}
      {sleep.hasData && (
        <Section first title={t("Сон и восстановление", "Sleep & recovery")}>
          <SleepCard data={sleep} labelOf={labelOf} />
        </Section>
      )}
      {/* Ночь после лёгких / обычных / тяжёлых дней */}
      {sleepLoad.hasData && (
        <Section title={t("Сон после нагрузки", "Sleep after load")}>
          <SleepLoadCard data={sleepLoad} />
        </Section>
      )}
      {/* Интенсивность по пульсу с часов: лёгкая / средняя / тяжёлая и зоны */}
      {intensityIdx.items.length > 0 && (
        <Section first={!sleep.hasData && !sleepLoad.hasData} title={t("Интенсивность", "Intensity")}>
          <IntensityCard d={intensity} scope={intensityScope} onScope={setIntensityScope} labelOf={labelOf} />
        </Section>
      )}
      {/* Форма / усталость / баланс по всем видам */}
      {fit.hasData && (
        <Section first={!sleep.hasData && !sleepLoad.hasData && intensityIdx.items.length === 0} title={t("Форма и усталость", "Fitness & fatigue")}>
          <FitnessCard f={fit} />
        </Section>
      )}
      {/* VO2max и советы, как его развивать */}
      {vo2 && (
        <Section first={!sleep.hasData && !sleepLoad.hasData && intensityIdx.items.length === 0 && !fit.hasData} title={t("Аэробная форма", "Aerobic fitness")}>
          <AerobicCard v={vo2} sports={vo2List} onSport={setVo2Pick} age={fAge} advice={advice} />
        </Section>
      )}
      <Box sx={{ mt: sleep.hasData || sleepLoad.hasData || intensityIdx.items.length > 0 || fit.hasData || vo2 ? 3 : 0 }} />
      {/* Баланс отдыха — тяжёлые дни подряд, отдых, предупреждение */}
      <Typography variant="h2" sx={{ mb: 1.5 }}>
        {t("Баланс отдыха", "Rest balance")}
      </Typography>
      <RestBalanceCard balance={rest} />

      {/* Персональная нагрузка недели */}
      <Typography variant="h2" sx={{ mt: 3, mb: 1.5 }}>
        {t("Нагрузка недели", "Weekly load")}
      </Typography>
      <Card>
        <Stack direction="row" spacing={1} sx={{ alignItems: "baseline", mb: 1.5 }}>
          <Typography variant="h2" sx={{ fontWeight: 700, flex: 1 }}>
            {load.currentSets} <Typography component="span" variant="body2" color="text.secondary">{t("рабочих подходов", "working sets")}</Typography>
          </Typography>
          <Typography
            variant="body2"
            sx={{
              fontWeight: 600,
              color:
                load.level === "above" || load.level === "wellAbove"
                  ? "warning.main"
                  : "text.secondary",
            }}
          >
            {load.levelLabel}
          </Typography>
        </Stack>
        <RulerMeter
          position={load.ratio == null ? null : Math.min(1, load.ratio / 2)}
          warn={load.level === "above" || load.level === "wellAbove"}
        />
        <Stack direction="row" sx={{ justifyContent: "space-between", mt: 0.5, mb: 1 }}>
          <Typography variant="caption" color="text.secondary">{t("ниже", "low")}</Typography>
          <Typography variant="caption" color="text.secondary">{t("обычно", "usual")}</Typography>
          <Typography variant="caption" color="text.secondary">{t("выше", "high")}</Typography>
        </Stack>
        <Typography variant="caption" color="text.secondary" sx={{ display: "block" }}>
          {load.ratio != null
            ? `${t("Твой обычный объём", "Your usual volume")} ≈ ${Math.round(load.baselineSets)} ${t("подх./нед", "sets/wk")} (${t("по", "over")} ${load.weeksUsed} ${t("нед.", "wk")})`
            : t("Персональная норма ещё копится — нужно несколько недель.", "Your baseline is still building — needs a few weeks.")}
        </Typography>
        {rest.acwr.ratio != null && (
          <Stack direction="row" spacing={1} sx={{ alignItems: "center", mt: 1 }}>
            <Box
              sx={{
                px: 1,
                py: 0.25,
                borderRadius: 1,
                fontSize: 12,
                fontWeight: 700,
                color: rest.acwr.level === "high" ? "warning.main" : "text.secondary",
                bgcolor:
                  rest.acwr.level === "high"
                    ? "rgba(237, 162, 59, 0.12)"
                    : "action.hover",
              }}
            >
              {t("Острая:хроническая", "Acute:chronic")} ×{rest.acwr.ratio.toFixed(1).replace(".", L(",", "."))}
            </Box>
            <Typography variant="caption" color="text.secondary">
              {rest.acwr.level === "high"
                ? t("резкий скачок нагрузки", "sharp load spike")
                : rest.acwr.level === "low"
                  ? t("нагрузка ниже привычной", "load below usual")
                  : t("в оптимальном коридоре", "in the optimal range")}
            </Typography>
          </Stack>
        )}
        <Typography variant="caption" color="text.secondary" sx={{ display: "block", mt: 0.5 }}>
          {t("Оценка по подходам. Данных о пульсе и RPE нет — предварительная.", "Estimated from sets. No heart-rate or RPE data — preliminary.")}
        </Typography>
      </Card>

      {/* Готовность к нагрузке */}
      <Typography variant="h2" sx={{ mt: 3, mb: 1.5 }}>
        {t("Готовность", "Readiness")}
      </Typography>
      <Card>
        <Stack direction="row" spacing={2} sx={{ alignItems: "center" }}>
          {ready.hasSignal ? (
            <ScoreRing
              fraction={ready.score5! / 5}
              center={ready.score5!.toFixed(1).replace(".", L(",", "."))}
              sub={t("из 5", "of 5")}
            />
          ) : (
            <ScoreRing fraction={0} center="—" sub={t("нет отметки", "no entry")} />
          )}
          <Box sx={{ flex: 1, minWidth: 0 }}>
            <Typography variant="subtitle2" sx={{ mb: 0.5 }}>
              {ready.hasSubjective
                ? t("По твоей отметке", "From your check-in")
                : ready.feelFromSessions != null
                  ? t("По самочувствию после тренировок", "From how you felt after workouts")
                  : t("Предварительная оценка", "Preliminary estimate")}
              {ready.hasSubjective && ready.subjectiveDate
                ? ` · ${formatDate(ready.subjectiveDate)}`
                : ""}
            </Typography>
            <Typography variant="caption" color="text.secondary" sx={{ display: "block" }}>
              {ready.daysSinceStrength != null
                ? `${t("Последняя силовая", "Last strength")} ${ready.daysSinceStrength === 0 ? t("сегодня", "today") : `${ready.daysSinceStrength} ${t("дн. назад", "days ago")}`}. `
                : ""}
              {t("Нагрузка недели", "Weekly load")} {ready.loadLevelLabel}.
            </Typography>
            {!ready.hasSignal && (
              <Typography variant="caption" color="text.secondary" sx={{ display: "block", mt: 0.5 }}>
                {t("Отметь «Как ты после?» в завершённой тренировке или самочувствие в Профиле — оценка станет точнее.", "Mark “How do you feel?” on a finished workout or your check-in in Profile — the estimate will get more accurate.")}
              </Typography>
            )}
          </Box>
        </Stack>
      </Card>
        </>
      )}

      {sessions.length < 4 && (
        <Typography
          variant="caption"
          color="text.secondary"
          sx={{ display: "block", mt: 3 }}
        >
          {t("Аналитика ещё формируется — для устойчивых трендов и сравнений нужно несколько тренировок.", "Analytics is still building — a few workouts are needed for stable trends and comparisons.")}
        </Typography>
      )}
    </Box>
  );
}

/** Русское склонение по числу: 1 тренировка / 2 тренировки / 5 тренировок. */
function ruPlural(n: number, one: string, few: string, many: string): string {
  const m10 = n % 10;
  const m100 = n % 100;
  if (m10 === 1 && m100 !== 11) return one;
  if (m10 >= 2 && m10 <= 4 && (m100 < 10 || m100 >= 20)) return few;
  return many;
}

function addMonthAnchor(anchor: string, delta: number): string {
  const d = parseDateKey(anchor);
  const next = new Date(d.getFullYear(), d.getMonth() + delta, 1);
  return `${next.getFullYear()}-${String(next.getMonth() + 1).padStart(2, "0")}-01`;
}

/** Моно-иконка метрики (белая/приглушённая) — цвет только у графика и %. */
function DistributionBar({
  slice,
}: {
  slice: { label: string; count: number; duration: number; share: number };
}) {
  const t = useT();
  return (
    <Box>
      <Stack direction="row" sx={{ mb: 0.25 }}>
        <Typography variant="body2" sx={{ flex: 1 }}>
          {slice.label}
        </Typography>
        <Typography variant="caption" color="text.secondary">
          {slice.count} {t("трен.", "wk")}
          {slice.duration ? ` · ${formatDuration(slice.duration)}` : ""}
        </Typography>
      </Stack>
      <Box sx={{ height: 8, borderRadius: 4, bgcolor: "action.hover" }}>
        <Box
          sx={{
            height: 8,
            borderRadius: 4,
            width: `${Math.max(4, slice.share * 100)}%`,
            bgcolor: "primary.main",
          }}
        />
      </Box>
    </Box>
  );
}

function Heatmap({ grid }: { grid: HeatCell[][] }) {
  const t = useT();
  // Прозрачность зелёного по уровню; день без тренировки — нейтральная клетка.
  // Колонки тянутся на всю ширину фрейма, клетки квадратные.
  const opacity = [0, 0.3, 0.55, 0.78, 1];
  return (
    <Box sx={{ display: "flex", gap: "4px", width: "100%" }}>
      {grid.map((col, i) => (
        <Box
          key={i}
          sx={{ flex: 1, display: "flex", flexDirection: "column", gap: "4px" }}
        >
          {col.map((cell) => {
            // Тренировка — зелёная по уровню; день восстановления без тренировки
            // — прозрачно-голубой (цвет восстановления); пусто — нейтрально.
            const trained = cell.level > 0;
            return (
              <Box
                key={cell.date}
                title={`${cell.date}${
                  cell.hasSession ? ` · ${cell.sets} ${t("подх.", "sets")}` : cell.recovery ? ` · ${t("восстановление", "recovery")}` : ""
                }`}
                sx={{
                  width: "100%",
                  aspectRatio: "1",
                  borderRadius: "3px",
                  bgcolor: trained ? "primary.main" : cell.recovery ? ink("#38bdf8") : "action.hover",
                  opacity: trained ? opacity[cell.level] : cell.recovery ? 0.32 : 1,
                }}
              />
            );
          })}
        </Box>
      ))}
    </Box>
  );
}

function MuscleBar({ load, max }: { load: MuscleLoad; max: number }) {
  const t = useT();
  return (
    <Box>
      <Stack direction="row" spacing={1} sx={{ mb: 0.25, alignItems: "baseline" }}>
        <Typography variant="body2" sx={{ flex: 1 }}>
          {load.label}
        </Typography>
        <Typography variant="caption" color="text.secondary">
          {load.directSets} {t("прям.", "direct")} · {Math.round(load.adjustedSets)} {t("экв.", "equiv.")}
          {load.daysSince != null ? ` · ${load.daysSince} ${t("дн. назад", "days ago")}` : ""}
        </Typography>
      </Stack>
      <Box sx={{ height: 8, borderRadius: 4, bgcolor: "action.hover" }}>
        <Box
          sx={{
            height: 8,
            borderRadius: 4,
            width: `${Math.max(4, (load.adjustedSets / (max || 1)) * 100)}%`,
            bgcolor: "primary.main",
          }}
        />
      </Box>
      <Typography variant="caption" color="text.secondary">
        {load.levelLabel}
      </Typography>
    </Box>
  );
}

function BalanceBar({ row }: { row: BalanceRow }) {
  const total = row.left + row.right || 1;
  const ratioText =
    row.left && row.right
      ? `${(row.left / row.right).toFixed(1).replace(".", ",")} : 1`
      : "—";
  return (
    <Box>
      <Stack direction="row" spacing={1} sx={{ mb: 0.25 }}>
        <Typography variant="body2" sx={{ flex: 1 }}>
          {row.leftLabel} {row.left} · {row.rightLabel} {row.right}
        </Typography>
        <Typography variant="caption" color="text.secondary">
          {ratioText}
        </Typography>
      </Stack>
      <Box
        sx={{
          display: "flex",
          height: 8,
          borderRadius: 4,
          overflow: "hidden",
          bgcolor: "action.hover",
        }}
      >
        <Box sx={{ width: `${(row.left / total) * 100}%`, bgcolor: "primary.main" }} />
        <Box sx={{ width: `${(row.right / total) * 100}%`, bgcolor: "text.disabled" }} />
      </Box>
    </Box>
  );
}

const PROGRAM_COLOR = ink("#f59e0b");

/** Строка задания: последний результат, лучший и число попыток. */
function WodRow({ summary }: { summary: WodSummary }) {
  const t = useT();
  const color = TYPE_COLOR.wod;
  return (
    <Card
      sx={{
        borderColor: "divider" }}
    >
      <Stack direction="row" spacing={1.25} sx={{ alignItems: "center" }}>
        <Box sx={{ flex: 1, minWidth: 0 }}>
          <Typography variant="subtitle2" sx={{ fontWeight: 700 }} noWrap>
            {summary.name}
          </Typography>
          <Typography variant="caption" color="text.secondary">
            {summary.attempts.length}{" "}
            {t(
              ruPlural(summary.attempts.length, "попытка", "попытки", "попыток"),
              summary.attempts.length === 1 ? "attempt" : "attempts",
            )}
            {summary.last ? ` · ${t("последняя", "last")} ${formatDate(summary.last.date)}` : ""}
          </Typography>
        </Box>
        <Box sx={{ textAlign: "right" }}>
          <Typography sx={{ fontSize: 20, fontWeight: 800, lineHeight: 1.1 }}>
            {formatWodResult(summary.last)}
          </Typography>
          <Typography variant="caption" sx={{ color: summary.bestIsLast ? color : "text.secondary" }}>
            {summary.bestIsLast
              ? t("это лучший результат", "that's your best")
              : `${t("лучший", "best")} ${formatWodResult(summary.best)}`}
          </Typography>
        </Box>
      </Stack>
    </Card>
  );
}

function ProgramCompareCard({ c }: { c: WorkoutComparison }) {
  const t = useT();
  return (
    <Box
      sx={{
        p: 2,
        borderRadius: radius.card, animation: CARD_IN,
        border: "1px solid",
        borderColor: "divider",
      }}
    >
      <Stack direction="row" spacing={1.5} sx={{ alignItems: "center", mb: 1.5 }}>
        <IconBadge color={PROGRAM_COLOR}>
          <RepeatRoundedIcon fontSize="small" />
        </IconBadge>
        <Box sx={{ flex: 1, minWidth: 0 }}>
          <Typography variant="subtitle2" sx={{ fontWeight: 700 }} noWrap>
            {c.workoutName}
          </Typography>
          <Typography variant="caption" color="text.secondary">
            {formatDate(c.prevDate)} → {formatDate(c.currDate)}
          </Typography>
        </Box>
        {c.deload && (
          <Chip label={t("разгрузка", "deload")} size="small" variant="outlined" sx={{ height: 22, fontSize: 11, flexShrink: 0 }} />
        )}
      </Stack>

      <Stack direction="row" spacing={0.75} sx={{ flexWrap: "wrap", rowGap: 0.75, mb: 1.5 }}>
        <Chip size="small" variant="outlined" icon={<ScheduleOutlinedIcon />} label={`${c.intervalDays} ${t("дн", "d")}`} />
        <Chip size="small" variant="outlined" icon={<ListAltOutlinedIcon />} label={`${t("план", "plan")} ${c.actualSets}/${c.plannedSets}`} />
        {c.swaps.map((swap) => (
          <Chip
            key={`${swap.from}-${swap.to}`}
            size="small"
            variant="outlined"
            icon={<SwapHorizRoundedIcon />}
            label={`${t("замена", "swap")}: ${swap.from} → ${swap.to}`}
          />
        ))}
        {c.missed.length > 0 && (
          <Chip size="small" variant="outlined" color="warning" label={`${t("пропущено", "missed")}: ${c.missed.join(", ")}`} />
        )}
      </Stack>

      <Divider sx={{ borderColor: alpha(PROGRAM_COLOR, 0.15) }} />

      <Stack spacing={1.25} sx={{ mt: 1.5 }}>
        {c.deltas.map((d) => (
          <DeltaRow key={d.exerciseId} d={d} deload={c.deload} />
        ))}
      </Stack>
    </Box>
  );
}

function DeltaRow({
  d,
  deload,
}: {
  d: WorkoutComparison["deltas"][number];
  deload: boolean;
}) {
  const t = useT();
  const kg = unitLabel();
  const weightText =
    d.prevWeight != null && d.currWeight != null
      ? `${formatWeight(d.prevWeight)} → ${formatWeight(d.currWeight)} ${kg}`
      : d.currWeight != null
        ? `${formatWeight(d.currWeight)} ${kg}`
        : "—";
  const e1Change =
    d.prevE1rm != null && d.currE1rm != null
      ? Math.round(d.currE1rm - d.prevE1rm)
      : null;
  // Зелёным только рост; снижение (в т.ч. на разгрузке) — нейтрально.
  const up = d.status === "up";
  return (
    <Stack direction="row" spacing={1.5} sx={{ alignItems: "center" }}>
      <Typography variant="body2" sx={{ flex: 1, minWidth: 0 }} noWrap>
        {d.name}
      </Typography>
      <Box sx={{ textAlign: "right", flexShrink: 0 }}>
        <Typography variant="caption" color="text.secondary" sx={{ display: "block", lineHeight: 1.3 }}>
          {weightText}
        </Typography>
        {d.status === "new" ? (
          <Typography variant="caption" color="text.secondary">
            {t("новое упражнение", "new exercise")}
          </Typography>
        ) : (
          e1Change != null &&
          e1Change !== 0 && (
            <Typography
              variant="caption"
              sx={{ color: up ? "primary.main" : "text.secondary", fontWeight: 700, lineHeight: 1.3 }}
            >
              {e1Change > 0 ? "+" : ""}
              {e1Change} e1RM{deload && d.status === "down" ? ` · ${t("разгрузка", "deload")}` : ""}
            </Typography>
          )
        )}
      </Box>
    </Stack>
  );
}

function formatRecordValue(record: PersonalRecord, value: number): string {
  switch (record.type) {
    case "distance":
      return `${(value / 1000).toFixed(1).replace(".", L(",", "."))} ${L("км", "km")}`;
    case "duration":
      return formatDuration(value);
    case "sessionVolume":
    case "exerciseVolume":
      return formatVolume(value);
    default:
      return fmtWeightRound(value);
  }
}

const RECORD_TITLE: Record<PersonalRecord["type"], string> = {
  e1rm: "e1RM",
  get weight() { return L("Рабочий вес", "Working weight"); },
  get exerciseVolume() { return L("Тоннаж упражнения", "Exercise tonnage"); },
  get sessionVolume() { return L("Тоннаж тренировки", "Session tonnage"); },
  get distance() { return L("Дистанция", "Distance"); },
  get duration() { return L("Длительность", "Duration"); },
};

/** Цвет и иконка рекорда по его типу — для плашки в карточке. */
function recordVisual(type: PersonalRecord["type"]): {
  color: string;
  Icon: typeof PlaceOutlinedIcon;
} {
  switch (type) {
    case "distance":
      return { color: ink("#f472b6"), Icon: PlaceOutlinedIcon };
    case "duration":
      return { color: ink("#38bdf8"), Icon: ScheduleOutlinedIcon };
    case "exerciseVolume":
    case "sessionVolume":
      return { color: ink("#a78bfa"), Icon: MonitorWeightOutlinedIcon };
    default:
      return { color: ink("#a78bfa"), Icon: FitnessCenterOutlinedIcon };
  }
}

function RecordRow({ record }: { record: PersonalRecord }) {
  const t = useT();
  const { color, Icon } = recordVisual(record.type);
  const improvement =
    record.previousValue == null ? null : record.newValue - record.previousValue;
  return (
    <Box
      sx={{
        display: "flex",
        gap: 1.5,
        p: 2,
        borderRadius: radius.card, animation: CARD_IN,
        border: "1px solid",
        borderColor: "divider",
      }}
    >
      <IconBadge color={color}>
        <Icon fontSize="small" />
      </IconBadge>
      <Box sx={{ flex: 1, minWidth: 0 }}>
        <Stack direction="row" spacing={1} sx={{ alignItems: "center", justifyContent: "space-between" }}>
          <Typography variant="subtitle2" sx={{ fontWeight: 700, minWidth: 0 }} noWrap>
            {record.label}
          </Typography>
          <Typography variant="caption" color="text.secondary" sx={{ flexShrink: 0 }}>
            {formatDate(record.achievedAt)}
          </Typography>
        </Stack>
        <Typography variant="caption" color="text.secondary" sx={{ display: "block" }}>
          {RECORD_TITLE[record.type]}
        </Typography>
        <Stack direction="row" spacing={1} sx={{ alignItems: "baseline", flexWrap: "wrap", rowGap: 0.5, mt: 0.5 }}>
          <Typography sx={{ fontSize: 21, fontWeight: 800, lineHeight: 1.1 }}>
            {formatRecordValue(record, record.newValue)}
          </Typography>
          {improvement != null && improvement > 0 && (
            <Box
              sx={{
                display: "inline-flex",
                alignItems: "center",
                gap: 0.25,
                px: 0.75,
                py: 0.125,
                borderRadius: 999,
                bgcolor: accentRgba(0.12),
                color: "primary.main",
              }}
            >
              <TrendingUpRoundedIcon sx={{ fontSize: 14 }} />
              <Typography variant="caption" sx={{ fontWeight: 700 }}>
                +{formatRecordValue(record, improvement)}
              </Typography>
            </Box>
          )}
        </Stack>
        {record.previousValue != null && (
          <Typography variant="caption" color="text.secondary" sx={{ display: "block", mt: 0.25 }}>
            {t("было", "was")} {formatRecordValue(record, record.previousValue)}
          </Typography>
        )}
      </Box>
    </Box>
  );
}

function StatusCount({
  value,
  label,
  tone,
}: {
  value: number;
  label: string;
  tone: "up" | "flat" | "down" | "warn";
}) {
  // Цифры — одним цветом; направление показывает стрелка (цвет — только у элементов).
  const Icon = tone === "up" ? TrendingUpRoundedIcon : tone === "down" ? TrendingDownRoundedIcon : TrendingFlatRoundedIcon;
  const color = tone === "up" ? ink("#4ade80") : tone === "warn" ? signal("#f59e0b") : "text.secondary";
  return (
    <Tile
      label={label}
      value={`${value} ${L("упр.", "ex.")}`}
      aside={value > 0 ? <Icon sx={{ fontSize: 18, color, alignSelf: "center" }} /> : undefined}
    />
  );
}

function StatTile({
  value,
  label,
  format = (v: number) => String(Math.round(v)),
}: {
  value: number;
  label: string;
  format?: (v: number) => string;
}) {
  return (
    <Tile label={label} value={<NumberTicker value={value} format={format} />} />
  );
}
