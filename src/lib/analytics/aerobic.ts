// Аэробная форма: VO2max с часов в динамике и советы, что делать дальше.
//
//   • VO2max — оценка часов (Firstbeat) по ровным тренировкам с пульсом, а не
//     измерение: шум ±1 мл/кг/мин. Поэтому тренд — разница медиан двух
//     окон по 21 дню (сейчас и 6 недель назад), «растёт/падает» — только при
//     сдвиге от 1,0; иначе «держится».
//   • Советы — таблица правил по своим данным: VO2max, распределение
//     интенсивности за 28 дней (по пульсу с часов), баланс формы (CTL/ATL),
//     дрейф пульса на длинных и объём кардио к прошлому месяцу. Не больше
//     трёх, в порядке важности; перегруз — всегда первым и без интервалов.

import { L } from "../i18n";
import { addDays, formatDate, today } from "../format";
import type { RecoveryEntry, Session } from "../types";
import { sessionDurationSec } from "../types";
import type { Fitness } from "./fitness";
import type { DecouplingTrend, IntensityDistribution } from "./intensity";

export type Vo2Sport = "run" | "bike";

export interface Vo2Point {
  date: string;
  value: number;
}

export interface Vo2Trend {
  sport: Vo2Sport;
  points: Vo2Point[];
  /** Последняя оценка. */
  current: number | null;
  currentDate: string | null;
  /** Медиана последних 21 дня минус медиана 21 дня шесть недель назад
      (нет оценок в том окне — последняя оценка до него, не старше 4 месяцев). */
  change6w: number | null;
  /** С какой даты сравнение, если это не ровно 6 недель (пропуск в данных). */
  changeFrom: string | null;
  direction: "up" | "down" | "flat" | null;
  /** Максимум за год и когда. */
  peak: Vo2Point | null;
}

export const VO2_NOISE = 1.0;

function median(v: number[]): number | null {
  if (!v.length) return null;
  const s = [...v].sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}

export function vo2Trend(recovery: RecoveryEntry[], sport: Vo2Sport, asOf = today(), days = 365): Vo2Trend {
  const field = sport === "run" ? "vo2Run" : "vo2Bike";
  const from = addDays(asOf, -days);
  const points = recovery
    .filter((e) => e.date >= from && e.date <= asOf && typeof e[field] === "number")
    .map((e) => ({ date: e.date, value: e[field] as number }))
    .sort((a, b) => (a.date < b.date ? -1 : 1));
  const last = points[points.length - 1] ?? null;
  const win = (end: string) => points.filter((p) => p.date > addDays(end, -21) && p.date <= end).map((p) => p.value);
  // «Сейчас» — от последней оценки, а не от сегодня: оценки бывают раз в несколько дней.
  const now = last ? median(win(last.date)) : null;
  let then = last ? median(win(addDays(last.date, -42))) : null;
  let changeFrom: string | null = null;
  if (last && then == null) {
    const cut = addDays(last.date, -42);
    const prev = [...points].reverse().find((p) => p.date <= cut && p.date >= addDays(last.date, -120));
    if (prev) {
      then = prev.value;
      changeFrom = prev.date;
    }
  }
  const change6w = now != null && then != null ? Math.round((now - then) * 10) / 10 : null;
  const peak = points.reduce<Vo2Point | null>((m, p) => (!m || p.value > m.value ? p : m), null);
  return {
    sport,
    points,
    current: last?.value ?? null,
    currentDate: last?.date ?? null,
    change6w,
    changeFrom,
    direction: change6w == null ? null : change6w >= VO2_NOISE ? "up" : change6w <= -VO2_NOISE ? "down" : "flat",
    peak,
  };
}

/** Вид с данными VO2max: бег, иначе велосипед. */
export function vo2Sports(recovery: RecoveryEntry[]): Vo2Sport[] {
  const out: Vo2Sport[] = [];
  if (recovery.some((e) => typeof e.vo2Run === "number")) out.push("run");
  if (recovery.some((e) => typeof e.vo2Bike === "number")) out.push("bike");
  return out;
}

/** Последний «возраст по форме» с часов. */
export function fitnessAge(recovery: RecoveryEntry[]): { age: number; target: number | null; date: string } | null {
  const e = [...recovery].filter((x) => typeof x.fitnessAge === "number").sort((a, b) => (a.date < b.date ? 1 : -1))[0];
  return e ? { age: e.fitnessAge as number, target: e.fitnessAgeTarget ?? null, date: e.date } : null;
}

/** Минуты кардио за [from, to]. */
function cardioMin(sessions: Session[], from: string, to: string): number {
  let sec = 0;
  for (const s of sessions) if (s.kind === "cardio" && s.date >= from && s.date <= to) sec += sessionDurationSec(s) ?? 0;
  return sec / 60;
}

export type AdviceKey = "recover" | "volume" | "intervals" | "grey" | "easyMore" | "longEasy" | "keep" | "start";

export interface Advice {
  key: AdviceKey;
  title: string;
  text: string;
  /** На каких цифрах основано. */
  why: string;
}

export interface AdviceInput {
  vo2: Vo2Trend | null;
  intensity: IntensityDistribution | null;
  fitness: Fitness | null;
  decoupling: DecouplingTrend | null;
  sessions: Session[];
  asOf?: string;
}

/** «за 6 недель» или «с 15 авг.», если сравнение через пропуск в данных. */
export function changeSpan(v: Vo2Trend): string {
  return v.changeFrom ? L(`с ${formatDate(v.changeFrom)}`, `since ${formatDate(v.changeFrom)}`) : L("за 6 недель", "in 6 weeks");
}

const pct = (v: number) => `${Math.round(v * 100)}%`;
const dec = (v: number) => v.toFixed(1).replace(".", L(",", "."));

export function aerobicAdvice({ vo2, intensity, fitness, decoupling, sessions, asOf = today() }: AdviceInput): Advice[] {
  const out: Advice[] = [];
  const risk = fitness?.zone === "risk";
  const share = intensity?.hasData && intensity.totalSec >= 60 * 60 ? intensity.share : null;
  const recent = cardioMin(sessions, addDays(asOf, -27), asOf);
  const before = cardioMin(sessions, addDays(asOf, -55), addDays(asOf, -28));
  const vo2Why = vo2?.change6w != null && vo2.current != null ? `VO2max ${dec(vo2.current)}, ${vo2.change6w > 0 ? "+" : ""}${dec(vo2.change6w)} ${changeSpan(vo2)}` : "";

  if (risk) {
    out.push({
      key: "recover",
      title: L("Сначала восстановись", "Recover first"),
      text: L(
        "Усталость сильно выше формы. 3–5 дней только лёгкое (Z1–Z2) или отдых, интервалы — после. Форма растёт на отдыхе после нагрузки, а не во время.",
        "Fatigue is far above fitness. 3–5 days easy (Z1–Z2) or rest, intervals later. Fitness grows in the recovery after load.",
      ),
      why: L(`баланс формы ${Math.round(fitness!.formPct ?? 0)}%`, `form ${Math.round(fitness!.formPct ?? 0)}%`),
    });
  }
  if (before >= 60 && recent < before * 0.7) {
    out.push({
      key: "volume",
      title: L("Верни объём", "Bring back volume"),
      text: L(
        "Кардио стало заметно меньше — VO2max падает первой. 3 лёгкие тренировки в неделю по 40–60 минут вернут базу за 3–4 недели.",
        "Cardio dropped noticeably — VO2max goes first. Three easy 40–60 min sessions a week rebuild the base in 3–4 weeks.",
      ),
      why: L(`кардио ${Math.round(recent)} мин за 4 недели против ${Math.round(before)} до этого`, `${Math.round(recent)} cardio min in 4 weeks vs ${Math.round(before)} before`) + (vo2Why ? ` · ${vo2Why}` : ""),
    });
  }
  if (!risk && share && share.mid >= 0.25) {
    out.push({
      key: "grey",
      title: L("Меньше «средне»", "Less moderate"),
      text: L(
        "Много времени в Z3: устаёшь, но стимул слабый. Лёгкие делай по-настоящему лёгкими (можно говорить), а тяжесть собери в одну интервальную в неделю.",
        "Lots of Z3: tiring but a weak stimulus. Make easy days truly easy (you can talk) and put intensity into one interval session a week.",
      ),
      why: L(`Z3 — ${pct(share.mid)} времени за 28 дней`, `Z3 is ${pct(share.mid)} of 28 days`),
    });
  }
  if (!risk && share && share.high < 0.08 && recent >= 90) {
    out.push({
      key: "intervals",
      title: L("Добавь интервалы на VO2max", "Add VO2max intervals"),
      text: L(
        "Раз в неделю 4×4 минуты в Z4–Z5 (тяжело, но ровно) с 3 минутами трусцой между. Это главный стимул именно для VO2max; остальное — лёгкое.",
        "Once a week 4×4 min in Z4–Z5 (hard but even) with 3 min jog between. The key stimulus for VO2max; keep the rest easy.",
      ),
      why: L(`Z4–Z5 — ${pct(share.high)} времени за 28 дней`, `Z4–Z5 is ${pct(share.high)} of 28 days`) + (vo2Why ? ` · ${vo2Why}` : ""),
    });
  }
  if (!risk && share && share.low < 0.7 && share.mid < 0.25) {
    out.push({
      key: "easyMore",
      title: L("Больше лёгкого", "More easy time"),
      text: L(
        "Около 80% времени стоит проводить в Z1–Z2: на этом растёт аэробная база, и тяжёлые тренировки идут лучше.",
        "About 80% of time belongs in Z1–Z2: that builds the aerobic base and makes hard sessions better.",
      ),
      why: L(`Z1–Z2 — ${pct(share.low)} времени`, `Z1–Z2 is ${pct(share.low)} of time`),
    });
  }
  if (!risk && decoupling?.recent != null && decoupling.recent > 5) {
    out.push({
      key: "longEasy",
      title: L("Длинная лёгкая раз в неделю", "One long easy session a week"),
      text: L(
        "Пульс заметно растёт ко второй половине. 60–90 минут ровно в Z2 раз в неделю — так выносливость догонит скорость.",
        "Heart rate drifts up in the second half. 60–90 min steady in Z2 weekly lets endurance catch up with speed.",
      ),
      why: L(`дрейф пульса ${dec(decoupling.recent)}% на последних ровных`, `HR drift ${dec(decoupling.recent)}% on recent steady sessions`),
    });
  }
  if (!out.length && vo2?.direction === "up") {
    out.push({
      key: "keep",
      title: L("Работает — так держать", "It's working — keep going"),
      text: L(
        "VO2max растёт. Сохрани структуру недели; прибавляй объём не больше чем на 10% в неделю и раз в 3–4 недели делай лёгкую.",
        "VO2max is rising. Keep the week's structure; add no more than 10% volume a week and take an easy week every 3–4.",
      ),
      why: vo2Why,
    });
  }
  if (!out.length && !share) {
    out.push({
      key: "start",
      title: L("Нужны тренировки с пульсом", "Need workouts with heart rate"),
      text: L(
        "Советы строятся по зонам пульса с часов. Пара недель кардио с часами — и здесь появится разбор.",
        "Advice is built from watch heart-rate zones. A couple of weeks of cardio with the watch and it will show up here.",
      ),
      why: L("за 28 дней мало кардио с пульсом", "little cardio with HR in 28 days"),
    });
  }
  return out.slice(0, 3);
}
