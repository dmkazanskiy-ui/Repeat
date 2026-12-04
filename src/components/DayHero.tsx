// «Итог дня» на главной: живая карточка, которая окрашивается тем, что было
// за день. Каждый вид — своё цветное пятно (силовая — фиолетовый, бег —
// розовый, вело — жёлтый, плавание — бирюзовый…), пятна смешиваются, и чем
// больше сделано, тем насыщеннее. Сверху — переключатель «День · Силовая ·
// Бег · Вело…», листается и свайпом: у каждого вида свой экран с крупной
// цифрой и своим графиком (бары упражнений, кольцо времени к цели плана).
// С 01.12.2026 это и есть дашборд дня: «День» — кольца целей с подписями,
// «Сон» — сон, HRV, пульс покоя к норме, дальше виды. Порядок постоянный,
// страницы одной высоты (flex-stretch), под дашбордом — только лента.
import { useEffect, useMemo, useRef, useState } from "react";
import { Box, ButtonBase, Typography } from "@mui/material";
import { alpha, useTheme, type Theme } from "@mui/material/styles";
import { radius } from "../ui";
import { CARD_IN } from "../theme";
import { ink, MODE, MONO, signal } from "../lib/themeMode";
import { L, useT } from "../lib/i18n";
import { haptic } from "../lib/telegram";
import { formatDistance, formatPace, formatVolume, weekGrid } from "../lib/format";
import { sessionsOn } from "../lib/store";
import { daySummary } from "../lib/analytics";
import { countedSession, exerciseName, sessionAvgHr, sessionDurationSec, sessionVolume } from "../lib/types";
import type { Exercise, PlannedSession, Session } from "../lib/types";
import { Rings, RING_COLOR, fmtNum } from "./DayRings";
import { DAY_METRICS, progress } from "../lib/dayActivity";
import type { DayActivity, DayGoals } from "../lib/dayActivity";
import type { BodySignals } from "../lib/bodySignals";

/** Данные страницы «Сон» за выбранный день (null — у человека нет часов, страницы нет). */
export interface SleepPageData {
  body: BodySignals | null;
  sleepScore: number | null;
  bodyBattery: number | null;
  device: string | null;
}

type Group = "strength" | "run" | "bike" | "swim" | "walk" | "cardio" | "wod" | "mobility" | "recovery";

const ORDER: Group[] = ["strength", "wod", "run", "bike", "swim", "walk", "cardio", "mobility", "recovery"];
const COLOR: Record<Group, string> = {
  strength: ink("#a78bfa"),
  wod: ink("#fb923c"),
  run: ink("#f472b6"),
  bike: ink("#facc15"),
  swim: ink("#22d3ee"),
  walk: ink("#2dd4bf"),
  cardio: ink("#f472b6"),
  mobility: ink("#4ade80"),
  recovery: ink("#38bdf8"),
};

function groupOf(s: { kind: Session["kind"]; cardioKind?: Session["cardioKind"] }): Group {
  if (s.kind !== "cardio") return s.kind;
  if (s.cardioKind === "run" || s.cardioKind === "treadmill_run") return "run";
  if (s.cardioKind === "bike") return "bike";
  if (s.cardioKind === "swim") return "swim";
  if (s.cardioKind === "treadmill") return "walk";
  return "cardio";
}

/** Минуты активности; у силовой без таймера — ~3 мин на подход. */
function minutesOf(s: Session): number {
  if (s.kind === "recovery") return s.recovery?.durationMin ?? 0;
  const sec = s.cardio?.durationSec ?? sessionDurationSec(s);
  if (sec) return sec / 60;
  if (s.kind === "strength") return countedSession(s).exercises.reduce((n, e) => n + e.sets.filter((x) => !x.warmup).length, 0) * 3;
  return 0;
}

interface Props {
  dayList: Session[];
  allSessions: Session[];
  selected: string;
  exercises: Exercise[];
  /** Карточки плана дня — цель для кольца времени. */
  planned?: PlannedSession[];
  /** Кольца целей дня — страница «День». */
  rings: { day: DayActivity; goals: DayGoals; synced: string | null };
  /** Страница «Сон»; null — не показываем (нет данных часов вообще). */
  sleep: SleepPageData | null;
  /** Тап по кольцам — забрать свежие цифры с часов и синхронизироваться. */
  onRefresh?: () => Promise<void>;
}

const SLEEP_OK = ink("#818cf8");
const SLEEP_WARN = signal("#f59e0b"); // «внимание» — цветом и в монохроме

type PageKey = Group | "day" | "sleep";

export default function DayHero({ dayList, allSessions, selected, exercises, planned = [], rings, sleep, onRefresh }: Props) {
  const t = useT();
  const theme = useTheme();
  const scroller = useRef<HTMLDivElement>(null);
  const [page, setPage] = useState(0);

  const groups = useMemo(() => {
    const by = new Map<Group, Session[]>();
    for (const s of dayList) by.set(groupOf(s), [...(by.get(groupOf(s)) ?? []), s]);
    return ORDER.filter((g) => by.has(g)).map((g) => ({ g, list: by.get(g)! }));
  }, [dayList]);
  const pages: { key: PageKey }[] = [{ key: "day" }, ...(sleep ? [{ key: "sleep" as const }] : []), ...groups.map((x) => ({ key: x.g }))];
  const sleepColor = sleep?.body?.overreach ? SLEEP_WARN : SLEEP_OK;
  const colorOf = (k: PageKey) => (k === "day" ? theme.palette.text.primary : k === "sleep" ? sleepColor : COLOR[k]);

  // Новый день — снова на «День».
  useEffect(() => {
    setPage(0);
    scroller.current?.scrollTo({ left: 0 });
  }, [selected]);

  // Слои цвета страниц: прозрачность — от положения прокрутки (1 на своей
  // странице, 0 через страницу), без React-рендера на каждый кадр.
  const tints = useRef<(HTMLDivElement | null)[]>([]);
  // Ряд чипов: при листании страниц активный чип подкатывается в зону видимости
  // (на последних страницах он уезжал за правый край, и было непонятно, где ты).
  const chipRow = useRef<HTMLDivElement>(null);
  const chips = useRef<(HTMLButtonElement | null)[]>([]);
  useEffect(() => {
    const row = chipRow.current;
    const chip = chips.current[page];
    if (!row || !chip) return;
    const pad = 16;
    const x = chip.offsetLeft - row.offsetLeft;
    const left = x - pad;
    const right = x + chip.offsetWidth + pad - row.clientWidth;
    // Двигаем ряд, только если чип хотя бы частично скрыт: видимый — не дёргаем.
    const target = row.scrollLeft > left ? left : row.scrollLeft < right ? right : null;
    if (target == null) return;
    const reduce = typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches;
    row.scrollTo({ left: Math.max(0, target), behavior: reduce ? "auto" : "smooth" });
  }, [page]);
  function paint(pos: number) {
    tints.current.forEach((el, i) => {
      if (el) el.style.opacity = String(Math.max(0, 1 - Math.abs(pos - i)));
    });
  }
  useEffect(() => {
    const el = scroller.current;
    paint(el ? el.scrollLeft / Math.max(1, el.clientWidth) : 0);
  });

  function go(i: number) {
    const el = scroller.current;
    if (!el) return;
    el.scrollTo({ left: i * el.clientWidth, behavior: "smooth" });
  }

  // Пятна цвета: по одному на вид, сила — от доли времени и числа тренировок.
  const totalMin = Math.max(1, groups.reduce((a, x) => a + x.list.reduce((m, s) => m + Math.max(minutesOf(s), 10), 0), 0));
  const spots = [
    ["12% 0%", "90% 110%"],
    ["100% 0%", "80% 90%"],
    ["0% 100%", "80% 80%"],
    ["90% 100%", "70% 80%"],
    ["50% 50%", "60% 60%"],
  ];
  const strength = MODE === "light" ? 0.55 : 1;
  const active = pages[page]?.key ?? "day";
  const bg = groups
    .slice(0, 5)
    .map(({ g, list }, i) => {
      const share = list.reduce((m, s) => m + Math.max(minutesOf(s), 10), 0) / totalMin;
      const a = Math.min(0.62, (0.2 + 0.28 * share + 0.07 * (list.length - 1) + 0.04 * (dayList.length - 1)) * strength);
      return `radial-gradient(${spots[i][1]} at ${spots[i][0]}, ${alpha(COLOR[g], a)}, transparent 70%)`;
    })
    .join(", ");

  return (
    <Box
      sx={{
        position: "relative",
        mb: 1.5,
        borderRadius: radius.card,
        border: "1px solid",
        borderColor: "divider",
        overflow: "hidden",
        animation: CARD_IN,
        bgcolor: "background.paper",
        // На экране вида его цвет выходит вперёд, на «Дне» — все виды вместе.
        // Пятна видов дня — постоянный фон. Цвет страницы — отдельными
        // слоями ниже: их прозрачность идёт за пальцем (см. paint). Раньше
        // фон менялся целиком с transition на background-image — WebKit
        // (Telegram на iPhone) перекрашивает список слоёв скачком: на «Сне»
        // и «Дне» цвет вспыхивал и потом гас.
        // Монохром — «стерильно»: ни пятен видов, ни цветных подложек страниц.
        backgroundImage: MONO ? "none" : bg || "none",
        isolation: "isolate",
      }}
    >
      {pages.map((p, i) =>
        p.key === "day" || MONO ? null : (
          <Box
            key={p.key}
            ref={(el: HTMLDivElement | null) => {
              tints.current[i] = el;
            }}
            aria-hidden
            sx={{
              position: "absolute",
              inset: 0,
              zIndex: -1,
              pointerEvents: "none",
              opacity: i === page ? 1 : 0,
              backgroundImage: `radial-gradient(120% 100% at 0% 0%, ${alpha(colorOf(p.key), MODE === "light" ? 0.22 : 0.38)}, transparent 65%)`,
            }}
          />
        ),
      )}
      {/* Переключатель видов */}
      {pages.length > 1 && (
        <Box ref={chipRow} sx={{ display: "flex", gap: 0.75, px: 2, pt: 1.75, overflowX: "auto", scrollbarWidth: "none", "&::-webkit-scrollbar": { display: "none" } }}>
          {pages.map((p, i) => {
            const on = i === page;
            const c = colorOf(p.key);
            return (
              <ButtonBase
                key={p.key}
                ref={(el: HTMLButtonElement | null) => {
                  chips.current[i] = el;
                }}
                aria-pressed={on}
                onClick={() => go(i)}
                sx={{
                  flex: "none",
                  px: 1.25,
                  height: 28,
                  borderRadius: 14,
                  fontSize: 13,
                  fontWeight: 700,
                  // Монохром: активный чип — инверсия (как «День»), без цвета вида.
                  color: on ? (p.key === "day" || MONO ? theme.palette.background.paper : "#0b0f14") : "text.primary",
                  bgcolor: on ? (MONO ? theme.palette.text.primary : c) : alpha(theme.palette.text.primary, 0.08),
                  transition: "background-color .25s ease, color .25s ease",
                  display: "flex",
                  gap: 0.75,
                }}
              >
                {p.key !== "day" && !on && <Box component="span" sx={{ width: 8, height: 8, borderRadius: "50%", bgcolor: c }} />}
                {groupLabel(p.key, t)}
              </ButtonBase>
            );
          })}
        </Box>
      )}

      <Box
        ref={scroller}
        onScroll={(e) => {
          const el = e.currentTarget;
          const pos = el.scrollLeft / Math.max(1, el.clientWidth);
          paint(pos);
          const i = Math.round(pos);
          if (i !== page) setPage(i);
        }}
        sx={{ display: "flex", overflowX: "auto", scrollSnapType: "x mandatory", scrollbarWidth: "none", "&::-webkit-scrollbar": { display: "none" } }}
      >
        <Page>
          <DayPage dayList={dayList} allSessions={allSessions} selected={selected} rings={rings} onRefresh={onRefresh} />
        </Page>
        {sleep && (
          <Page>
            <SleepPage data={sleep} color={sleepColor} />
          </Page>
        )}
        {groups.map(({ g, list }) => (
          <Page key={g}>
            {g === "strength" ? (
              <StrengthPage list={list} exercises={exercises} color={COLOR[g]} />
            ) : (
              <TimePage g={g} list={list} color={COLOR[g]} planned={planned.filter((p) => groupOf(p) === g)} dayMinutes={dayList.reduce((a, s) => a + minutesOf(s), 0)} label={groupLabel(g, t)} />
            )}
          </Page>
        ))}
      </Box>

      {pages.length > 1 && (
        <Box sx={{ display: "flex", justifyContent: "center", gap: 0.75, pb: 1.25 }} aria-hidden>
          {pages.map((p, i) => (
            <Box
              key={p.key}
              sx={{
                width: i === page ? 16 : 6,
                height: 6,
                borderRadius: 3,
                bgcolor: i === page ? colorOf(active) : alpha(theme.palette.text.primary, 0.25),
                transition: "width .25s ease, background-color .25s ease",
              }}
            />
          ))}
        </Box>
      )}
    </Box>
  );
}

function groupLabel(g: PageKey, t: ReturnType<typeof useT>): string {
  return {
    day: t("День", "Day"),
    sleep: t("Сон", "Sleep"),
    strength: t("Силовая", "Strength"),
    wod: t("Задание", "WOD"),
    run: t("Бег", "Run"),
    bike: t("Вело", "Bike"),
    swim: t("Плавание", "Swim"),
    walk: t("Ходьба", "Walk"),
    cardio: t("Кардио", "Cardio"),
    mobility: t("Мобилити", "Mobility"),
    recovery: t("Восстановление", "Recovery"),
  }[g];
}

// ───────────── Сетка страницы ─────────────
//
// Все страницы — один шаблон, как циферблат часов: данные всегда на своих местах.
//
//   подпись                         ┌──────┐
//   ГЛАВНОЕ ЧИСЛО ед.               │визуал│  88×88: бары / кольцо
//                                   └──────┘
//   ─────────────────────────────────────────
//   метрика      метрика      метрика          три равные колонки
//   значение ед. значение ед. значение ед.
//   сноска в одну строку
//
// Шкала: подпись 12/600, главное 34/800, единица 15/700, метрика 17/700 с
// подписью 12/500, сноска 12/500. Цифры моноширинные (tabular-nums), единица
// всегда мельче числа и на одной базовой линии.

const VIS = 88;
const NUM = { fontVariantNumeric: "tabular-nums", fontFeatureSettings: '"tnum"' } as const;
/** Приглушённый текст незакрытого кольца: в тёмной теме 50% белого (~5:1 на карточке), в светлой — вторичный (#5b6676, 6:1): светлее уже не читается мелким кеглем. */
const DIM = (th: Theme) => (th.palette.mode === "dark" ? alpha(th.palette.text.primary, 0.5) : th.palette.text.secondary);

/** «7 650 кг» → ["7 650", "кг"], «6:09/км» → ["6:09", "/км"], «3 тренировки» → ["3", "тренировки"]. */
function split(text: string): [string, string] {
  const m = text.match(/^([\d\s.,:–-]+?)\s?((?:\/|[^\d\s.,:]).*)$/);
  return m ? [m[1].trim(), m[2].trim()] : [text, ""];
}

interface Stat {
  label: string;
  value: string | null;
  /** Цвет точки перед подписью — подпись кольца. */
  dot?: string;
  /** Вторая строка под значением: «из 400», «+3% к норме». */
  note?: string;
  noteTone?: "ok";
  /** Кольцо цели: false — не закрыто (всё приглушено, точка-контур), true — закрыто (число белое, точка залита). */
  done?: boolean;
}

function Page({ children }: { children: React.ReactNode }) {
  return <Box sx={{ flex: "0 0 100%", minWidth: 0, scrollSnapAlign: "start", px: 2, pt: 1.5, pb: 1.5 }}>{children}</Box>;
}

function Value({ text, size, unitSize, fit, dim }: { text: string; size: number; unitSize: number; fit?: boolean; dim?: boolean }) {
  const [num, unit] = split(text);
  const chars = num.length + unit.length * 0.75;
  return (
    <Box sx={{ containerType: fit ? "inline-size" : undefined, minWidth: 0 }}>
      <Box
        sx={{
          display: "flex",
          alignItems: "baseline",
          gap: "0.22em",
          whiteSpace: "nowrap",
          lineHeight: 1,
          fontSize: fit ? `clamp(22px, calc(100cqi / ${(Math.max(3, chars) * 0.6).toFixed(2)}), ${size}px)` : size,
        }}
      >
        <Box component="span" sx={{ fontWeight: 800, letterSpacing: "-0.02em", color: dim ? DIM : "text.primary", transition: "color .3s ease", ...NUM }}>
          {num}
        </Box>
        {unit && (
          <Box component="span" sx={{ fontSize: `${(unitSize / size).toFixed(3)}em`, fontWeight: 700, color: dim ? DIM : "text.secondary", transition: "color .3s ease" }}>
            {unit}
          </Box>
        )}
      </Box>
    </Box>
  );
}

function Layout({ eyebrow, value, visual, stats, foot, footColor }: { eyebrow: string; value: string; visual: React.ReactNode; stats: Stat[]; foot?: string; footColor?: string }) {
  const theme = useTheme();
  return (
    <Box>
      <Box sx={{ display: "grid", gridTemplateColumns: `minmax(0, 1fr) ${VIS}px`, columnGap: 2, alignItems: "center", minHeight: VIS }}>
        <Box sx={{ minWidth: 0 }}>
          <Typography sx={{ fontSize: 12, fontWeight: 600, color: "text.secondary", lineHeight: "16px", mb: 0.75 }} noWrap>
            {eyebrow}
          </Typography>
          <Value text={value} size={34} unitSize={15} fit />
        </Box>
        <Box sx={{ width: VIS, height: VIS, display: "grid", placeItems: "center" }}>{visual}</Box>
      </Box>
      <Box sx={{ height: "1px", bgcolor: alpha(theme.palette.text.primary, 0.1), my: 1.5 }} />
      <Box sx={{ display: "grid", gridTemplateColumns: "repeat(3, minmax(0, 1fr))", columnGap: 1.5 }}>
        {stats.slice(0, 3).map((st) => (
          <Box key={st.label} sx={{ minWidth: 0 }}>
            <Box sx={{ display: "flex", alignItems: "center", gap: 0.75, mb: 0.5, minWidth: 0 }}>
              {st.dot && (
                // Не только цветом: закрытое кольцо — залитая точка, незакрытое — контур.
                <Box sx={{ width: 8, height: 8, borderRadius: "50%", flex: "none", boxSizing: "border-box", border: `2px solid ${st.dot}`, bgcolor: st.done === false ? "transparent" : st.dot, transition: "background-color .3s ease" }} />
              )}
              <Typography sx={{ fontSize: 12, fontWeight: 500, color: "text.secondary", lineHeight: "16px" }} noWrap>
                {st.label}
              </Typography>
            </Box>
            {st.value ? <Value text={st.value} size={17} unitSize={12} dim={st.done === false} /> : <Box sx={{ fontSize: 17, fontWeight: 800, lineHeight: 1, color: "text.disabled" }}>—</Box>}
            {st.note != null && (
              <Typography sx={{ fontSize: 12, fontWeight: 500, lineHeight: "16px", mt: 0.5, color: st.noteTone === "ok" ? "primary.main" : st.done === false ? DIM : "text.secondary", transition: "color .3s ease", ...NUM }} noWrap>
                {st.note}
              </Typography>
            )}
          </Box>
        ))}
      </Box>
      <Typography sx={{ fontSize: 12, fontWeight: footColor ? 600 : 500, color: footColor ?? "text.secondary", lineHeight: "16px", mt: 1.25, minHeight: 16 }} noWrap>
        {foot ?? ""}
      </Typography>
    </Box>
  );
}

const km = (m: number, kind: Session["cardioKind"]) => (m > 0 ? formatDistance(m, kind) : null);
const fmtMin = (m: number, t: ReturnType<typeof useT>) => (m > 0 ? `${Math.round(m)} ${t("мин", "min")}` : null);

const RING_LABEL = { move: () => L("Движение", "Move"), steps: () => L("Шаги", "Steps"), active: () => L("Активность", "Active") };
const RING_UNIT = { move: () => L("ккал", "kcal"), steps: () => "", active: () => L("мин", "min") };

/**
 * «День»: сколько тренировок и кольца целей — Движение, Шаги, Активность.
 * Под кольцами — их подписи цветом кольца: факт и «из цели». Цифры по
 * правилу «руками → часы → дневник» (lib/dayActivity); цели — в Профиле.
 */
function DayPage({ dayList, allSessions, selected, rings, onRefresh }: { dayList: Session[]; allSessions: Session[]; selected: string; rings: Props["rings"]; onRefresh?: () => Promise<void> }) {
  const t = useT();
  const [busy, setBusy] = useState(false);
  const sum = daySummary(dayList);
  const week = weekGrid(selected);
  const weekCount = week.reduce((a, d) => a + sessionsOn(allSessions, d).length, 0);
  const weekMin = week.reduce((a, d) => a + sessionsOn(allSessions, d).reduce((m, s) => m + minutesOf(s), 0), 0);
  const { day, goals, synced } = rings;
  const stats: Stat[] = DAY_METRICS.map((m) => {
    const v = day[m].value;
    const unit = RING_UNIT[m]();
    return {
      label: RING_LABEL[m](),
      dot: RING_COLOR[m],
      value: v != null ? `${fmtNum(v)}${unit ? ` ${unit}` : ""}` : null,
      // Всегда «из цели» — и при перевыполнении («11 200 из 10 000»): видно, насколько.
      note: `${t("из", "of")} ${fmtNum(goals[m])}`,
      done: v != null && v >= goals[m],
    };
  });
  return (
    <Layout
      eyebrow={`${t("Итог дня", "Day summary")}${synced ? ` · ${t("часы на", "watch at")} ${synced}` : ""}`}
      value={sum.shortHeadline || t("Без тренировок", "No workouts")}
      stats={stats}
      foot={t(`Неделя: ${weekCount} трен. · ${Math.round(weekMin)} мин`, `Week: ${weekCount} workouts · ${Math.round(weekMin)} min`)}
      visual={
        onRefresh ? (
          // Тап по кольцам — свежие цифры с часов: пока обновляется, кольца крутятся.
          <ButtonBase
            aria-label={t("Обновить данные с часов", "Refresh watch data")}
            disabled={busy}
            onClick={async () => {
              haptic("light");
              setBusy(true);
              try {
                await onRefresh();
              } finally {
                setBusy(false);
              }
            }}
            sx={{
              borderRadius: "50%",
              "@keyframes ringsSpin": { to: { transform: "rotate(360deg)" } },
              "@keyframes ringsPulse": { "50%": { opacity: 0.45 } },
              "& > *": busy ? { animation: "ringsSpin 1.1s cubic-bezier(.45,.05,.55,.95) infinite" } : { transition: "transform .2s" },
              "&:active > *": { transform: "scale(.94)" },
              "@media (prefers-reduced-motion: reduce)": { "& > *": busy ? { animation: "ringsPulse 1.2s ease-in-out infinite" } : {} },
            }}
          >
            <Rings size={VIS} values={DAY_METRICS.map((m) => ({ metric: m, p: progress(day[m], goals[m]) }))} />
          </ButtonBase>
        ) : (
          <Rings size={VIS} values={DAY_METRICS.map((m) => ({ metric: m, p: progress(day[m], goals[m]) }))} />
        )
      }
    />
  );
}

/** «Сон»: сон за ночь, оценка кольцом; HRV, пульс покоя к своей норме, Body Battery. */
function SleepPage({ data, color }: { data: SleepPageData; color: string }) {
  const t = useT();
  const theme = useTheme();
  const b = data.body;
  const sign = (v: number) => (v > 0 ? `+${v}` : v < 0 ? `−${Math.abs(v)}` : "0");
  const pct = b?.hrv != null && b.hrvBase ? Math.round((b.hrv / b.hrvBase - 1) * 100) : null;
  const drhr = b?.rhr != null && b.rhrBase ? Math.round(b.rhr - b.rhrBase) : null;
  const sleep = b?.sleepMin != null ? `${Math.floor(b.sleepMin / 60)}:${String(b.sleepMin % 60).padStart(2, "0")} ${t("ч", "h")}` : "—";
  const has = b != null && (b.hrv != null || b.rhr != null || b.sleepMin != null);
  const status = !has
    ? t("Данных с часов за этот день нет", "No watch data for this day")
    : b!.overreach
      ? [t("День полегче", "Take it easier"), b!.lowHrvDays >= 2 ? t(`HRV ниже нормы ${b!.lowHrvDays} дн.`, `HRV low ${b!.lowHrvDays} days`) : "", b!.rhrHigh ? t("пульс покоя выше нормы", "resting HR high") : ""].filter(Boolean).join(" · ")
      : t("Восстановление в норме", "Recovery on track");
  const score = data.sleepScore;
  const R = 36;
  const C = 2 * Math.PI * R;
  return (
    <Layout
      eyebrow={`${t("Сон", "Sleep")}${data.device ? ` · ${data.device}` : ""}`}
      value={sleep}
      stats={[
        { label: "HRV", value: b?.hrv != null ? `${b.hrv} ${t("мс", "ms")}` : null, note: pct != null ? t(`${sign(pct)}% к норме`, `${sign(pct)}% vs normal`) : "" },
        { label: t("Пульс покоя", "Resting HR"), value: b?.rhr != null ? `${b.rhr} ${t("уд", "bpm")}` : null, note: drhr != null ? t(`${sign(drhr)} к норме`, `${sign(drhr)} vs normal`) : "" },
        { label: "Body Battery", value: data.bodyBattery != null ? String(data.bodyBattery) : null, note: data.bodyBattery != null ? t("утром", "morning") : "" },
      ]}
      foot={status}
      footColor={has ? color : undefined}
      visual={
        <Box sx={{ position: "relative", width: VIS, height: VIS }} role="img" aria-label={score != null ? t(`Оценка сна ${score} из 100`, `Sleep score ${score} of 100`) : t("Оценки сна нет", "No sleep score")}>
          <svg viewBox={`0 0 ${VIS} ${VIS}`} width={VIS} height={VIS} style={{ transform: "rotate(-90deg)" }} aria-hidden>
            <circle cx={VIS / 2} cy={VIS / 2} r={R} fill="none" stroke={alpha(theme.palette.text.primary, 0.12)} strokeWidth={8} />
            {score != null && (
              <circle
                cx={VIS / 2}
                cy={VIS / 2}
                r={R}
                fill="none"
                stroke={color}
                strokeWidth={8}
                strokeLinecap="round"
                strokeDasharray={C}
                strokeDashoffset={C * (1 - Math.min(1, score / 100))}
                style={{ transition: "stroke-dashoffset .8s cubic-bezier(.2,.8,.2,1)" }}
              />
            )}
          </svg>
          <Box sx={{ position: "absolute", inset: 0, display: "grid", placeItems: "center" }}>
            <Value text={score != null ? `${score} %` : "—"} size={17} unitSize={12} />
          </Box>
        </Box>
      }
    />
  );
}

/** Силовая: тоннаж, бары по упражнениям. */
function StrengthPage({ list, exercises, color }: { list: Session[]; exercises: Exercise[]; color: string }) {
  const t = useT();
  const per = new Map<string, number>();
  let sets = 0;
  let reps = 0;
  for (const s of list) {
    for (const e of countedSession(s).exercises) {
      const work = e.sets.filter((x) => !x.warmup);
      per.set(e.exerciseId, (per.get(e.exerciseId) ?? 0) + work.reduce((a, x) => a + (x.weight ?? 0) * (x.reps ?? 0), 0));
      sets += work.length;
      reps += work.reduce((a, x) => a + (x.reps ?? 0), 0);
    }
  }
  const vol = list.reduce((a, s) => a + sessionVolume(s), 0);
  const bars = [...per.entries()];
  const max = Math.max(1, ...bars.map(([, v]) => v));
  const top = bars.slice().sort((a, b) => b[1] - a[1])[0];
  return (
    <Layout
      eyebrow={t("Силовая · тоннаж", "Strength · tonnage")}
      value={vol > 0 ? formatVolume(vol) : "—"}
      stats={[
        { label: t("Упражнения", "Exercises"), value: bars.length ? String(bars.length) : null },
        { label: t("Подходы", "Sets"), value: sets ? String(sets) : null },
        { label: t("Повторы", "Reps"), value: reps ? String(reps) : null },
      ]}
      foot={top && top[1] > 0 ? t(`Больше всего — ${exerciseName(exercises.find((e) => e.id === top[0]))}`, `Most volume — ${exerciseName(exercises.find((e) => e.id === top[0]))}`) : undefined}
      visual={
        <Box sx={{ width: VIS, height: VIS, display: "flex", alignItems: "flex-end", gap: "3px" }} aria-hidden>
          {bars.slice(0, 10).map(([id, v]) => (
            <Box key={id} sx={{ flex: 1, height: `${Math.max(8, (v / max) * 100)}%`, borderRadius: "4px", background: `linear-gradient(to top, ${alpha(color, 0.5)}, ${color})` }} />
          ))}
        </Box>
      }
    />
  );
}

/** Кардио, мобилити, восстановление: минуты, кольцо — к цели плана или доля дня. */
function TimePage({ g, list, color, planned, dayMinutes, label }: { g: Group; list: Session[]; color: string; planned: PlannedSession[]; dayMinutes: number; label: string }) {
  const t = useT();
  const theme = useTheme();
  const minutes = list.reduce((a, s) => a + minutesOf(s), 0);
  const goal = planned.reduce((a, p) => a + (p.durationMaxMin != null && p.durationMin != null ? (p.durationMin + p.durationMaxMin) / 2 : (p.durationMin ?? 0)), 0);
  const share = goal > 0 ? Math.min(1, minutes / goal) : dayMinutes > 0 ? Math.min(1, minutes / dayMinutes) : 0;
  const dist = list.reduce((a, s) => a + (s.cardio?.distanceM ?? 0), 0);
  const sec = list.reduce((a, s) => a + (s.cardio?.durationSec ?? sessionDurationSec(s) ?? 0), 0);
  const hrs = list.map(sessionAvgHr).filter((x): x is number => x != null);
  const hr = hrs.length ? `${Math.round(hrs.reduce((a, b) => a + b, 0) / hrs.length)} ${t("уд/мин", "bpm")}` : null;
  const kcalN = list.reduce((a, s) => a + (s.calories ?? s.caloriesEst ?? 0), 0);
  const kcal = kcalN > 0 ? `${Math.round(kcalN)} ${t("ккал", "kcal")}` : null;
  const kind = list[0]?.cardioKind ?? null;
  const pace = dist > 0 && sec > 0 ? formatPace(dist, sec, kind) : null;
  const speed = dist > 0 && sec > 0 ? `${((dist / sec) * 3.6).toFixed(1).replace(".", t(",", "."))} ${t("км/ч", "km/h")}` : null;
  const inc = list.map((s) => s.cardio?.inclineDeg).filter((x): x is number => x != null);
  const heat = list.filter((s) => s.recovery && ["sauna", "banya", "steam", "hot_bath"].includes(s.recovery.type)).reduce((a, s) => a + (s.recovery?.durationMin ?? 0), 0);
  const cold = list.filter((s) => s.recovery && ["cold_plunge", "ice_bath", "cold_shower", "contrast"].includes(s.recovery.type)).reduce((a, s) => a + (s.recovery?.durationMin ?? 0), 0);

  const stats: Stat[] =
    g === "run" || g === "swim"
      ? [{ label: t("Дистанция", "Distance"), value: km(dist, kind) }, { label: t("Темп", "Pace"), value: pace }, { label: t("Пульс", "HR"), value: hr }]
      : g === "bike"
        ? [{ label: t("Дистанция", "Distance"), value: km(dist, kind) }, { label: t("Скорость", "Speed"), value: speed }, { label: t("Пульс", "HR"), value: hr }]
        : g === "walk"
          ? [{ label: t("Дистанция", "Distance"), value: km(dist, kind) }, { label: t("Наклон", "Incline"), value: inc.length ? `${Math.max(...inc)}°` : null }, { label: t("Пульс", "HR"), value: hr }]
          : g === "recovery"
            ? [{ label: t("Процедуры", "Sessions"), value: String(list.length) }, { label: t("Тепло", "Heat"), value: fmtMin(heat, t) }, { label: t("Холод", "Cold"), value: fmtMin(cold, t) }]
            : [{ label: t("Дистанция", "Distance"), value: km(dist, kind) }, { label: t("Пульс", "HR"), value: hr }, { label: t("Энергия", "Energy"), value: kcal }];

  const R = 36;
  const C = 2 * Math.PI * R;
  return (
    <Layout
      eyebrow={`${label} · ${t("время", "time")}`}
      value={fmtMin(minutes, t) ?? "—"}
      stats={stats}
      foot={
        goal > 0
          ? minutes >= goal
            ? t(`Цель плана ${Math.round(goal)} мин выполнена`, `Plan goal of ${Math.round(goal)} min reached`)
            : t(`Цель плана ${Math.round(goal)} мин · осталось ${Math.round(goal - minutes)}`, `Plan goal ${Math.round(goal)} min · ${Math.round(goal - minutes)} to go`)
          : t(`${Math.round(share * 100)}% активного времени дня`, `${Math.round(share * 100)}% of the day's active time`)
      }
      visual={
        <Box sx={{ position: "relative", width: VIS, height: VIS }}>
          <svg viewBox={`0 0 ${VIS} ${VIS}`} width={VIS} height={VIS} style={{ transform: "rotate(-90deg)" }} aria-hidden>
            <circle cx={VIS / 2} cy={VIS / 2} r={R} fill="none" stroke={alpha(theme.palette.text.primary, 0.12)} strokeWidth={8} />
            <circle
              cx={VIS / 2}
              cy={VIS / 2}
              r={R}
              fill="none"
              stroke={color}
              strokeWidth={8}
              strokeLinecap="round"
              strokeDasharray={C}
              strokeDashoffset={C * (1 - share)}
              style={{ transition: "stroke-dashoffset .8s cubic-bezier(.2,.8,.2,1)" }}
            />
          </svg>
          <Box sx={{ position: "absolute", inset: 0, display: "grid", placeItems: "center" }}>
            <Value text={`${Math.round(share * 100)} %`} size={17} unitSize={12} />
          </Box>
        </Box>
      }
    />
  );
}
