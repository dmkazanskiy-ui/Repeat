// Подробная статистика тренировки с часов (COROS, Garmin…): сводка, маршрут,
// графики на общей шкале активного времени, зоны и отрезки. Грузится только
// при открытии экрана — в синхронизацию тяжёлые данные не попадают.
// Чего нет в источнике — того нет на экране: ни пустых графиков, ни нулей.
import { useEffect, useMemo, useRef, useState } from "react";
import { Box, Button, CircularProgress, IconButton, Typography } from "@mui/material";
import { alpha, useTheme } from "@mui/material/styles";
import { Card, Section, radius } from "../ui";
import Segmented from "../ui/Segmented";
import { ink, MONO, monoStep } from "../lib/themeMode";
import { L, useT } from "../lib/i18n";
import { formatDate } from "../lib/format";
import { sessionDurationSec } from "../lib/types";
import { FOCUS_LABELS, activityDisc, avgSpeed, heroMetrics, metrics, pace100, teWord, type Disc, type Metric } from "../lib/activityMetrics";
import ActivityStats, { MetricGrid } from "./ActivityStats";
import { clock, fetchDetail, lapPace, minMaxDownsample, pace, type DetailDoc, type DetailLap } from "../lib/activityDetail";
import type { Session } from "../lib/types";
import { decoupling, decouplingText } from "../lib/analytics/intensity";
import { GradeDot, methodNote, pctLabel } from "./analytics/DecouplingCard";

const NUM = { fontVariantNumeric: "tabular-nums" } as const;
const C = {
  pace: ink("#f472b6"),
  hr: ink("#f87171"),
  alt: ink("#2dd4bf"),
  cad: ink("#a78bfa"),
  pow: ink("#facc15"),
  gct: ink("#38bdf8"),
};

export default function ActivityDetail({ session, sessions = [] }: { session: Session; sessions?: Session[] }) {
  const t = useT();
  const src = session.source!;
  const [doc, setDoc] = useState<DetailDoc | null>(null);
  const [state, setState] = useState<"loading" | "error" | "none" | "ok">("loading");
  const load = () => {
    setState("loading");
    fetchDetail(src.provider, src.externalId)
      .then((d) => {
        setDoc(d);
        setState("ok");
      })
      .catch((e: Error) => setState(e.message === "none" ? "none" : "error"));
  };
  useEffect(load, [src.provider, src.externalId]); // eslint-disable-line react-hooks/exhaustive-deps

  if (state === "loading")
    return (
      <Box sx={{ display: "grid", placeItems: "center", py: 3 }}>
        <CircularProgress size={22} />
      </Box>
    );
  if (state === "none") return null;
  if (state === "error")
    return (
      <Card sx={{ mb: 2, display: "flex", alignItems: "center", gap: 1 }}>
        <Typography variant="body2" color="text.secondary" sx={{ flex: 1 }}>
          {t("Подробности не загрузились", "Details failed to load")}
        </Typography>
        <Button size="small" onClick={load}>
          {t("Повторить", "Retry")}
        </Button>
      </Card>
    );
  return <Detail doc={doc!} session={session} sessions={sessions} />;
}

type TabKey = "overview" | "charts" | "stats";

/**
 * Три вкладки: «Общее» — главное для вида, эффект и маршрут; «Графики» —
 * ряды на шкале активного времени, сравнение с прошлой похожей и зоны;
 * «Статистика» — всё по подкатегориям, отрезки, лучшее, бассейны, подходы.
 */
function Detail({ doc, session, sessions }: { doc: DetailDoc; session: Session; sessions: Session[] }) {
  const t = useT();
  const disc = activityDisc(session, doc);
  const all = useMemo(() => metrics(doc, disc), [doc, disc]);
  const st = doc.streams ?? null;
  const hasGps = Boolean(st?.lat && st.lat.some((v) => v != null));
  const hasCharts = Boolean(st && (st.tt || st.t) && seriesOf(doc, disc).length > 0);
  const hasCharted = hasCharts || doc.zones.length > 0;
  const [tab, setTab] = useState<TabKey>("overview");
  const tabs: { value: TabKey; label: string }[] = [
    { value: "overview", label: t("Общее", "Overview") },
    ...(hasCharted ? [{ value: "charts" as const, label: t("Графики", "Charts") }] : []),
    { value: "stats", label: t("Статистика", "Stats") },
  ];
  return (
    <Box sx={{ mb: 2 }}>
      <Box sx={{ mb: 2 }}>
        <Segmented value={tab} onChange={setTab} options={tabs} ariaLabel={t("Разделы тренировки", "Workout sections")} />
      </Box>
      {tab === "overview" && (
        <>
          <HeroGrid doc={doc} items={heroMetrics(all, disc)} />
          <EffectCard doc={doc} />
          {hasGps && <RouteMap lat={st!.lat as (number | null)[]} lon={st!.lon as (number | null)[]} />}
          <Endurance doc={doc} />
        </>
      )}
      {tab === "charts" && (
        <>
          {hasCharts && <Charts doc={doc} disc={disc} session={session} sessions={sessions} />}
          {doc.zones.length > 0 && <Zones doc={doc} />}
        </>
      )}
      {tab === "stats" && (
        <>
          <ActivityStats doc={doc} disc={disc} metrics={all} session={session} sessions={sessions} splits={doc.laps.length > 0 ? <Laps laps={doc.laps} /> : undefined} />
          {doc.missing && doc.missing.length > 0 && (
            <Typography variant="caption" color="text.secondary" sx={{ display: "block", mt: 1.5 }}>
              {t("Нет в источнике", "Not in source")}: {doc.missing.join(", ")}
            </Typography>
          )}
        </>
      )}
    </Box>
  );
}

// ───────────── Общее ─────────────

function HeroGrid({ doc, items }: { doc: DetailDoc; items: Metric[] }) {
  const t = useT();
  if (!items.length) return null;
  return (
    <Card sx={{ mb: 2 }}>
      <Typography sx={{ fontSize: 12, fontWeight: 600, color: "text.secondary", mb: 1.25 }}>
        {doc.source.toUpperCase()} · {t("статистика часов", "watch stats")}
      </Typography>
      <MetricGrid items={items} />
    </Card>
  );
}

/** Эффект тренировки (Firstbeat): аэробный и анаэробный 0–5, фокус, нагрузка, что стоило телу. */
function EffectCard({ doc }: { doc: DetailDoc }) {
  const t = useT();
  const s = doc.summary;
  const n = (k: string) => (typeof s[k] === "number" ? (s[k] as number) : null);
  const aer = n("aerobicTE");
  const an = n("anaerobicTE");
  // 0,0 / 0,0 — часы эффект не считали (силовая, йога): карточка пустая по смыслу.
  if ((aer ?? 0) < 0.1 && (an ?? 0) < 0.1) return null;
  const focus = typeof s.trainingFocus === "string" ? FOCUS_LABELS[s.trainingFocus] ?? null : null;
  const body = [
    n("trainingLoad") != null ? t(`нагрузка ${Math.round(n("trainingLoad")!)}`, `load ${Math.round(n("trainingLoad")!)}`) : null,
    n("bodyBatteryDelta") != null ? `Body Battery ${n("bodyBatteryDelta")! > 0 ? "+" : "−"}${Math.abs(Math.round(n("bodyBatteryDelta")!))}` : null,
    n("sweatMl") != null ? t(`пот ${Math.round(n("sweatMl")!)} мл`, `sweat ${Math.round(n("sweatMl")!)} ml`) : null,
  ].filter(Boolean);
  const row = (label: string, v: number | null, color: string) =>
    v == null ? null : (
      <Box sx={{ display: "grid", gridTemplateColumns: "92px minmax(0,1fr) auto", alignItems: "center", gap: 1, mb: 0.75 }}>
        <Typography sx={{ fontSize: 12, color: "text.secondary" }} noWrap>
          {label}
        </Typography>
        <Box sx={{ height: 8, borderRadius: 4, bgcolor: "action.hover", overflow: "hidden" }}>
          <Box sx={{ width: `${Math.min(100, (v / 5) * 100)}%`, height: "100%", bgcolor: color, borderRadius: 4 }} />
        </Box>
        <Typography sx={{ fontSize: 12, ...NUM }} noWrap>
          <b>{v.toFixed(1).replace(".", t(",", "."))}</b> <Box component="span" sx={{ color: "text.secondary" }}>{teWord(v)}</Box>
        </Typography>
      </Box>
    );
  return (
    <Card sx={{ mb: 2 }}>
      <Typography sx={{ fontSize: 12, fontWeight: 600, color: "text.secondary", mb: 1 }}>
        {t("Эффект тренировки", "Training effect")}
        {focus ? ` · ${focus}` : ""}
      </Typography>
      {row(t("Аэробный", "Aerobic"), aer, C.alt)}
      {row(t("Анаэробный", "Anaerobic"), an, C.cad)}
      {body.length > 0 && (
        <Typography sx={{ fontSize: 12, color: "text.secondary", mt: 0.5, ...NUM }}>{body.join(" · ")}</Typography>
      )}
    </Card>
  );
}

// ───────────── Маршрут ─────────────

const TILE = 256;
const lonX = (lon: number, z: number) => ((lon + 180) / 360) * TILE * 2 ** z;
const latY = (lat: number, z: number) => {
  const r = (lat * Math.PI) / 180;
  return ((1 - Math.log(Math.tan(r) + 1 / Math.cos(r)) / Math.PI) / 2) * TILE * 2 ** z;
};
/** Зона приватности: первые и последние ~250 м трека не рисуем — там часто дом. */
const PRIVACY_PTS = 25;

function RouteMap({ lat, lon }: { lat: (number | null)[]; lon: (number | null)[] }) {
  const t = useT();
  const theme = useTheme();
  const box = useRef<HTMLDivElement>(null);
  const [w, setW] = useState(340);
  const [zoomDelta, setZoomDelta] = useState(0);
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setW(el.clientWidth));
    ro.observe(el);
    setW(el.clientWidth);
    return () => ro.disconnect();
  }, []);
  const pts = useMemo(() => {
    const all = lat.map((la, i) => (la != null && lon[i] != null ? [la, lon[i] as number] : null)).filter(Boolean) as [number, number][];
    return all.length > PRIVACY_PTS * 3 ? all.slice(PRIVACY_PTS, all.length - PRIVACY_PTS) : all;
  }, [lat, lon]);
  const H = 240;
  if (pts.length < 2) return null;
  const minLa = Math.min(...pts.map((p) => p[0]));
  const maxLa = Math.max(...pts.map((p) => p[0]));
  const minLo = Math.min(...pts.map((p) => p[1]));
  const maxLo = Math.max(...pts.map((p) => p[1]));
  let z = 18;
  while (z > 2 && (lonX(maxLo, z) - lonX(minLo, z) > w - 32 || latY(minLa, z) - latY(maxLa, z) > H - 32)) z--;
  z = Math.max(2, Math.min(18, z + zoomDelta));
  const cx = (lonX(minLo, z) + lonX(maxLo, z)) / 2;
  const cy = (latY(minLa, z) + latY(maxLa, z)) / 2;
  const ox = cx - w / 2;
  const oy = cy - H / 2;
  const tiles: { x: number; y: number }[] = [];
  for (let tx = Math.floor(ox / TILE); tx <= Math.floor((ox + w) / TILE); tx++)
    for (let ty = Math.floor(oy / TILE); ty <= Math.floor((oy + H) / TILE); ty++) tiles.push({ x: tx, y: ty });
  const step = Math.max(1, Math.floor(pts.length / 800));
  const path = pts
    .filter((_, i) => i % step === 0 || i === pts.length - 1)
    .map((p, i) => `${i ? "L" : "M"}${(lonX(p[1], z) - ox).toFixed(1)},${(latY(p[0], z) - oy).toFixed(1)}`)
    .join("");
  const a = pts[0];
  const b = pts[pts.length - 1];
  const dark = theme.palette.mode === "dark";
  return (
    <Section first title={t("Маршрут", "Route")}>
      <Box ref={box} sx={{ position: "relative", height: H, borderRadius: radius.card, overflow: "hidden", border: "1px solid", borderColor: "divider", bgcolor: "action.hover", mb: 2 }}>
        {tiles.map(({ x, y }) => {
          const n = 2 ** z;
          const xx = ((x % n) + n) % n;
          return (
            <Box
              key={`${x}-${y}`}
              component="img"
              alt=""
              draggable={false}
              src={`https://tile.openstreetmap.org/${z}/${xx}/${y}.png`}
              sx={{ position: "absolute", left: x * TILE - ox, top: y * TILE - oy, width: TILE, height: TILE, filter: MONO ? (dark ? "grayscale(1) invert(1) brightness(0.85) contrast(0.9)" : "grayscale(1)") : dark ? "invert(1) hue-rotate(180deg) brightness(0.85) contrast(0.9)" : "none" }}
            />
          );
        })}
        <svg width={w} height={H} style={{ position: "absolute", inset: 0 }} aria-label={t("Трек пробежки", "Run track")}>
          <path d={path} fill="none" stroke={C.pace} strokeWidth={4} strokeLinejoin="round" strokeLinecap="round" />
          <circle cx={lonX(a[1], z) - ox} cy={latY(a[0], z) - oy} r={6} fill={MONO ? theme.palette.text.primary : "#22c55e"} stroke={MONO ? theme.palette.background.paper : "#fff"} strokeWidth={2} />
          <circle cx={lonX(b[1], z) - ox} cy={latY(b[0], z) - oy} r={6} fill={MONO ? theme.palette.background.paper : "#ef4444"} stroke={MONO ? theme.palette.text.primary : "#fff"} strokeWidth={2} />
        </svg>
        <Box sx={{ position: "absolute", right: 8, top: 8, display: "grid", gap: 0.5 }}>
          {[1, -1].map((d) => (
            <IconButton key={d} size="small" aria-label={d > 0 ? t("Приблизить", "Zoom in") : t("Отдалить", "Zoom out")} onClick={() => setZoomDelta((v) => v + d)} sx={{ bgcolor: "background.paper", border: "1px solid", borderColor: "divider", width: 32, height: 32, fontWeight: 800 }}>
              {d > 0 ? "+" : "−"}
            </IconButton>
          ))}
        </Box>
        <Typography component="a" href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener" sx={{ position: "absolute", right: 4, bottom: 2, fontSize: 10, color: "text.secondary", bgcolor: alpha(theme.palette.background.paper, 0.8), px: 0.5, borderRadius: "4px", textDecoration: "none" }}>
          © OpenStreetMap
        </Typography>
      </Box>
    </Section>
  );
}

// ───────────── Графики ─────────────

interface Series {
  key: string;
  label: string;
  unit: string;
  color: string;
  values: (number | null)[];
  invert?: boolean;
  /** Среднее из сводки источника (для темпа — по времени и дистанции, не среднее точек). */
  avg?: number;
  fmt: (v: number) => string;
}

/** Ряды для графиков: у вело — скорость, у плавания — темп на 100 м, у бега — темп на км. */
function seriesOf(doc: DetailDoc, disc: Disc): Series[] {
  const st = doc.streams;
  if (!st) return [];
  const series: Series[] = [];
  const speed = st.speed;
  const sm = doc.summary;
  const spdAvg = avgSpeed(doc) ?? undefined;
  if (speed && speed.some((v) => v != null && v > 0)) {
    if (disc === "bike")
      series.push({ key: "pace", label: L("Скорость", "Speed"), unit: L("км/ч", "km/h"), color: C.pace, avg: spdAvg ? spdAvg * 3.6 : undefined, values: speed.map((v) => (v != null && v > 0.5 ? v * 3.6 : null)), fmt: (v) => v.toFixed(1).replace(".", L(",", ".")) });
    else if (disc === "swim")
      series.push({ key: "pace", label: L("Темп", "Pace"), unit: L("/100 м", "/100 m"), color: C.pace, invert: true, avg: spdAvg ? 100 / spdAvg : undefined, values: speed.map((v) => (v && v > 0.2 ? 100 / v : null)), fmt: (v) => pace100(v) });
    else {
      const sumPace = typeof sm.avgPaceSec === "number" ? sm.avgPaceSec : spdAvg ? 1000 / spdAvg : undefined;
      series.push({ key: "pace", label: L("Темп", "Pace"), unit: L("/км", "/km"), color: C.pace, invert: true, avg: sumPace, values: speed.map((v) => (v && v > 0.5 ? 1000 / v : null)), fmt: (v) => pace(v) });
    }
  }
  const add = (key: keyof typeof C, label: string, unit: string, fmt: (v: number) => string) => {
    const v = st[key];
    if (v && v.some((y) => y != null && y !== 0)) series.push({ key, label, unit, color: C[key], values: v, fmt });
  };
  add("hr", L("Пульс", "Heart rate"), L("уд/мин", "bpm"), (v) => String(Math.round(v)));
  add("alt", L("Высота", "Elevation"), L("м", "m"), (v) => v.toFixed(0));
  add("cad", L("Каденс", "Cadence"), disc === "bike" ? L("об/мин", "rpm") : L("шаг/мин", "spm"), (v) => String(Math.round(v)));
  add("pow", L("Мощность", "Power"), L("Вт", "W"), (v) => String(Math.round(v)));
  add("gct", L("Контакт с землёй", "Ground contact"), L("мс", "ms"), (v) => String(Math.round(v)));
  return series;
}

/** Прошлая похожая тренировка: тот же вид, дистанция (или время) ±25%, с рядами. */
export function similarBefore(session: Session, sessions: Session[]): Session | null {
  const disc = activityDisc(session);
  const dist = session.cardio?.distanceM ?? null;
  const dur = sessionDurationSec(session);
  const key = `${session.date} ${session.time ?? ""}`;
  let best: Session | null = null;
  for (const s of sessions) {
    if (s.id === session.id || s.source?.detail !== "streams" || activityDisc(s) !== disc) continue;
    if (`${s.date} ${s.time ?? ""}` >= key) continue;
    const d2 = s.cardio?.distanceM ?? null;
    const t2 = sessionDurationSec(s);
    const close = dist && d2 ? Math.abs(d2 - dist) / dist <= 0.25 : dur && t2 ? Math.abs(t2 - dur) / dur <= 0.25 : false;
    if (!close) continue;
    if (!best || `${s.date} ${s.time ?? ""}` > `${best.date} ${best.time ?? ""}`) best = s;
  }
  return best;
}

function Charts({ doc, disc, session, sessions }: { doc: DetailDoc; disc: Disc; session: Session; sessions: Session[] }) {
  const t = useT();
  const theme = useTheme();
  const st = doc.streams!;
  const x = (st.tt ?? st.t) as number[];
  const [hover, setHover] = useState<number | null>(null);
  const series = useMemo(() => seriesOf(doc, disc), [doc, disc]);
  const prev = useMemo(() => similarBefore(session, sessions), [session, sessions]);
  const [cmpOn, setCmpOn] = useState(false);
  const [cmp, setCmp] = useState<{ doc: DetailDoc; x: number[]; series: Series[] } | null>(null);
  const [cmpState, setCmpState] = useState<"idle" | "loading" | "error">("idle");
  useEffect(() => {
    if (!cmpOn || !prev?.source || cmp) return;
    setCmpState("loading");
    fetchDetail(prev.source.provider, prev.source.externalId)
      .then((d) => {
        const cx = (d.streams?.tt ?? d.streams?.t) as number[] | undefined;
        if (!cx) throw new Error("none");
        setCmp({ doc: d, x: cx, series: seriesOf(d, disc) });
        setCmpState("idle");
      })
      .catch(() => setCmpState("error"));
  }, [cmpOn, prev, cmp, disc]);
  if (!series.length) return null;
  const pauses = doc.pauses?.length ?? 0;
  const shown = cmpOn && cmp ? cmp : null;
  return (
    <Section first title={t("Графики", "Charts")}>
      {prev && (
        <Box sx={{ display: "flex", alignItems: "center", gap: 1, mb: 1.25 }}>
          <Button
            size="small"
            variant={cmpOn ? "contained" : "outlined"}
            disableElevation
            onClick={() => setCmpOn((v) => !v)}
            sx={{ borderRadius: 999, textTransform: "none", fontWeight: 600 }}
          >
            {t(`Сравнить с ${formatDate(prev.date)}`, `Compare with ${formatDate(prev.date)}`)}
          </Button>
          {cmpOn && cmpState === "loading" && <CircularProgress size={16} />}
          {cmpOn && cmpState === "error" && (
            <Typography variant="caption" color="text.secondary">
              {t("не загрузилось", "failed to load")}
            </Typography>
          )}
        </Box>
      )}
      <Card sx={{ mb: 2, px: 1.5 }}>
        <Typography variant="caption" color="text.secondary" sx={{ display: "block", mb: 1 }}>
          {t("Ось — активное время", "Axis — active time")}
          {pauses ? t(` · паузы вырезаны (${pauses})`, ` · pauses removed (${pauses})`) : ""}
          {hover != null ? ` · ${clock(x[hover])}` : t(" · проведи пальцем по графику", " · drag across a chart")}
        </Typography>
        {shown && (
          <Box sx={{ display: "flex", gap: 2, mb: 1, alignItems: "center" }}>
            <Box sx={{ display: "flex", alignItems: "center", gap: 0.75 }}>
              <Box sx={{ width: 14, borderTop: `2px solid ${theme.palette.text.primary}` }} />
              <Typography sx={{ fontSize: 11, color: "text.secondary" }}>{t("эта", "this")}</Typography>
            </Box>
            <Box sx={{ display: "flex", alignItems: "center", gap: 0.75 }}>
              <Box sx={{ width: 14, borderTop: `2px dashed ${alpha(theme.palette.text.primary, 0.5)}` }} />
              <Typography sx={{ fontSize: 11, color: "text.secondary" }}>{formatDate(prev!.date)}</Typography>
            </Box>
          </Box>
        )}
        {series.map((s) => {
          const c = shown?.series.find((y) => y.key === s.key);
          return <Chart key={s.key} s={s} x={x} hover={hover} onHover={setHover} cmp={c && shown ? { x: shown.x, values: c.values } : undefined} />;
        })}
      </Card>
    </Section>
  );
}

/** Индекс ближайшей точки не раньше tx (x — по возрастанию). */
function atTime(x: number[], tx: number): number {
  let i = x.length - 1;
  let lo = 0;
  let hi = x.length - 1;
  while (lo <= hi) {
    const m = (lo + hi) >> 1;
    if (x[m] < tx) lo = m + 1;
    else {
      i = m;
      hi = m - 1;
    }
  }
  return i;
}

function Chart({ s, x, hover, onHover, cmp }: { s: Series; x: number[]; hover: number | null; onHover: (i: number | null) => void; cmp?: { x: number[]; values: (number | null)[] } }) {
  const theme = useTheme();
  const ref = useRef<HTMLDivElement>(null);
  const [w, setW] = useState(320);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setW(el.clientWidth));
    ro.observe(el);
    setW(el.clientWidth);
    return () => ro.disconnect();
  }, []);
  const H = 72;
  // Статистика — до прореживания.
  const vals = s.values.filter((v): v is number => v != null);
  // Шкала — общая для обеих тренировок при сравнении.
  const scale = cmp ? [...vals, ...cmp.values.filter((v): v is number => v != null)] : vals;
  const sorted = [...scale].sort((a, b) => a - b);
  const own = cmp ? [...vals].sort((a, b) => a - b) : sorted;
  // Края по 1–99 перцентилю: одна выброшенная точка GPS не сплющивает график.
  const lo = sorted[Math.floor(sorted.length * 0.01)] ?? 0;
  const hi = sorted[Math.ceil(sorted.length * 0.99) - 1] ?? 1;
  const avg = s.avg ?? vals.reduce((a, b) => a + b, 0) / Math.max(1, vals.length);
  const best = s.invert ? own[0] : own[own.length - 1];
  const xmax = Math.max(x[x.length - 1] || 1, cmp ? cmp.x[cmp.x.length - 1] || 1 : 1);
  const pts = minMaxDownsample(x, s.values, Math.max(40, Math.floor(w / 2)));
  const yOf = (v: number) => {
    const k = hi === lo ? 0.5 : (Math.min(hi, Math.max(lo, v)) - lo) / (hi - lo);
    return 4 + (s.invert ? k : 1 - k) * (H - 8);
  };
  const pathOf = (list: { x: number; y: number | null }[]) => {
    let d = "";
    let pen = false;
    for (const p of list) {
      if (p.y == null) {
        pen = false;
        continue;
      }
      d += `${pen ? "L" : "M"}${((p.x / xmax) * w).toFixed(1)},${yOf(p.y).toFixed(1)}`;
      pen = true;
    }
    return d;
  };
  const d = pathOf(pts);
  const dc = cmp ? pathOf(minMaxDownsample(cmp.x, cmp.values, Math.max(40, Math.floor(w / 2)))) : "";
  const hv = hover != null ? s.values[hover] : null;
  const cv = hover != null && cmp && x[hover] <= (cmp.x[cmp.x.length - 1] ?? 0) ? cmp.values[atTime(cmp.x, x[hover])] : null;
  const move = (clientX: number) => {
    const r = ref.current!.getBoundingClientRect();
    const tx = ((clientX - r.left) / r.width) * xmax;
    onHover(Math.min(atTime(x, tx), x.length - 1));
  };
  return (
    <Box sx={{ mb: 1.5 }}>
      <Box sx={{ display: "flex", alignItems: "baseline", gap: 1, mb: 0.5 }}>
        <Box sx={{ width: 8, height: 8, borderRadius: "50%", bgcolor: s.color, flex: "none", alignSelf: "center" }} />
        <Typography sx={{ fontSize: 13, fontWeight: 700, flex: 1 }}>{s.label}</Typography>
        <Typography sx={{ fontSize: 12, color: "text.secondary", ...NUM }}>
          {hv != null ? (
            <>
              <b style={{ color: theme.palette.text.primary }}>
                {s.fmt(hv)} {s.unit}
              </b>
              {cv != null ? ` · ${L("было", "was")} ${s.fmt(cv)}` : ""}
            </>
          ) : (
            <>
              ср {s.fmt(avg)} · {s.invert ? "лучш" : "макс"} {s.fmt(best)} {s.unit}
            </>
          )}
        </Typography>
      </Box>
      <Box
        ref={ref}
        onPointerDown={(e) => move(e.clientX)}
        onPointerMove={(e) => (e.buttons || e.pointerType === "mouse") && move(e.clientX)}
        onPointerLeave={() => onHover(null)}
        sx={{ position: "relative", height: H, touchAction: "pan-y", cursor: "crosshair" }}
      >
        <svg width={w} height={H} style={{ display: "block" }} aria-hidden>
          {dc && <path d={dc} fill="none" stroke={alpha(theme.palette.text.primary, 0.45)} strokeWidth={1.4} strokeDasharray="4 3" strokeLinejoin="round" />}
          <path d={d} fill="none" stroke={s.color} strokeWidth={1.6} strokeLinejoin="round" />
          {hover != null && <line x1={(x[hover] / xmax) * w} x2={(x[hover] / xmax) * w} y1={0} y2={H} stroke={theme.palette.text.secondary} strokeDasharray="3 3" />}
        </svg>
      </Box>
    </Box>
  );
}

// ───────────── Зоны ─────────────

function Zones({ doc }: { doc: DetailDoc }) {
  const t = useT();
  // Монохром: зоны — ступени серого по порядку (Z0 тише, Z6 ярче), а не радуга.
  const zcolors = MONO ? Array.from({ length: 7 }, (_, i) => monoStep(i, 7)) : ["#94a3b8", "#38bdf8", "#4ade80", "#facc15", "#fb923c", "#f87171", "#e11d48"].map(ink);
  return (
    <Section first title={t("Зоны", "Zones")}>
      {doc.zones.map((z) => {
        const secs = z.seconds.map((v) => v ?? 0);
        const total = secs.reduce((a, b) => a + b, 0) || 1;
        return (
          <Card key={z.metric} sx={{ mb: 2 }}>
            <Typography sx={{ fontSize: 12, fontWeight: 600, color: "text.secondary", mb: 1 }}>
              {z.metric === "hr" ? t("Пульс", "Heart rate") : z.metric === "pace" ? t("Темп", "Pace") : t("Мощность", "Power")}
              {z.origin === "recorded" ? t(" · границы из записи часов", " · bounds recorded by watch") : ""}
            </Typography>
            {secs.map((v, i) => {
              const lo = i > 0 ? z.upperBounds?.[i - 1] : null;
              const hi = z.upperBounds?.[i];
              const pct = Math.round((v / total) * 100);
              return (
                <Box key={i} sx={{ display: "grid", gridTemplateColumns: "34px minmax(0,1fr) 54px 36px", alignItems: "center", gap: 1, mb: 0.75 }}>
                  <Typography sx={{ fontSize: 12, fontWeight: 700 }}>{z.names?.[i] ?? `Z${i}`}</Typography>
                  <Box sx={{ height: 10, borderRadius: 5, bgcolor: "action.hover", overflow: "hidden" }}>
                    <Box sx={{ width: `${pct}%`, height: "100%", bgcolor: zcolors[Math.min(i, zcolors.length - 1)], borderRadius: 5 }} />
                  </Box>
                  <Typography sx={{ fontSize: 12, textAlign: "right", ...NUM }}>{clock(v)}</Typography>
                  <Typography sx={{ fontSize: 12, color: "text.secondary", textAlign: "right", ...NUM }}>{pct}%</Typography>
                  {(lo != null || hi != null) && z.metric === "hr" && (
                    <Typography sx={{ gridColumn: "2 / -1", fontSize: 11, color: "text.secondary", mt: -0.5, ...NUM }}>
                      {lo != null && hi != null ? `${lo}–${hi}` : hi != null ? `< ${hi}` : `> ${lo}`} {t("уд/мин", "bpm")}
                    </Typography>
                  )}
                </Box>
              );
            })}
          </Card>
        );
      })}
    </Section>
  );
}

// ───────────── Устойчивость (aerobic decoupling) ─────────────

function Endurance({ doc }: { doc: DetailDoc }) {
  const t = useT();
  const d = decoupling(doc.analysis?.decoupling);
  if (!d) return null;
  const out = (h: { speed?: number; power?: number }) =>
    d.method === "power" && h.power ? `${Math.round(h.power)} ${t("Вт", "W")}` : d.method === "pace" && h.speed ? `${pace(1000 / h.speed)} /${t("км", "km")}` : null;
  return (
    <Section first title={t("Устойчивость", "Durability")}>
      <Card sx={{ mb: 2 }}>
        <Box sx={{ display: "flex", alignItems: "center", gap: 1, mb: 1 }}>
          <GradeDot d={d} />
          <Typography sx={{ fontSize: 22, fontWeight: 700, ...NUM }}>{pctLabel(d.pct)}</Typography>
          <Typography sx={{ fontSize: 12, color: "text.secondary" }}>{methodNote(d.method)}</Typography>
        </Box>
        <Typography variant="body2" sx={{ mb: 1.25 }}>
          {d.steady ? decouplingText(d) : t("Нагрузка неровная (интервалы) — для этой метрики нужна ровная работа.", "Uneven effort (intervals) — this metric needs steady work.")}
        </Typography>
        <Box sx={{ display: "grid", gridTemplateColumns: "repeat(2, minmax(0, 1fr))", gap: 1 }}>
          {([["Первая половина", "First half", d.first], ["Вторая половина", "Second half", d.second]] as const).map(([ru, en, h]) => (
            <Box key={en} sx={{ p: 1.25, borderRadius: radius.tile, bgcolor: "action.hover", minWidth: 0 }}>
              <Typography sx={{ fontSize: 11, color: "text.secondary", mb: 0.5 }}>{t(ru, en)}</Typography>
              <Typography sx={{ fontSize: 13, fontWeight: 600, ...NUM }} noWrap>
                {Math.round(h.hr)} {t("уд/мин", "bpm")}
              </Typography>
              {out(h) && (
                <Typography sx={{ fontSize: 12, color: "text.secondary", ...NUM }} noWrap>
                  {out(h)}
                </Typography>
              )}
            </Box>
          ))}
        </Box>
        <Typography variant="caption" color="text.secondary" sx={{ display: "block", mt: 1 }}>
          {t(`${clock(d.durationSec)} после разминки, две равные половины. До 5% — хорошо.`, `${clock(d.durationSec)} after warm-up, two equal halves. Under 5% is good.`)}
        </Typography>
      </Card>
    </Section>
  );
}

// ───────────── Отрезки ─────────────

const GROUP_LABEL: Record<string, [string, string]> = {
  recorded: ["Круги", "Laps"],
  km: ["По 1 км", "Per 1 km"],
  km5: ["По 5 км", "Per 5 km"],
  km10: ["По 10 км", "Per 10 km"],
};

function Laps({ laps }: { laps: DetailLap[] }) {
  const t = useT();
  const groups = [...new Set(laps.map((l) => l.group))].sort((a, b) => Object.keys(GROUP_LABEL).indexOf(a) - Object.keys(GROUP_LABEL).indexOf(b));
  const [group, setGroup] = useState(groups[0]);
  const rows = laps.filter((l) => l.group === group).sort((a, b) => a.index - b.index);
  return (
    <>
      {groups.length > 1 && (
        <Box sx={{ mb: 1 }}>
          <Segmented size="small" fit="content" value={group} onChange={setGroup} options={groups.map((g) => ({ value: g, label: GROUP_LABEL[g] ? t(...GROUP_LABEL[g]) : g }))} />
        </Box>
      )}
      <Card sx={{ p: 0, overflow: "hidden" }}>
        <Box sx={{ overflowX: "auto" }}>
          <Box component="table" sx={{ width: "100%", borderCollapse: "collapse", fontSize: 13, ...NUM, "& th, & td": { px: 1.25, py: 0.9, textAlign: "right", whiteSpace: "nowrap" }, "& th:first-of-type, & td:first-of-type": { textAlign: "left" }, "& th": { fontSize: 11, fontWeight: 600, color: "text.secondary" }, "& tbody tr:nth-of-type(odd)": { bgcolor: "action.hover" } }}>
            <thead>
              <tr>
                <th>№</th>
                <th>{t("Дист., км", "Dist, km")}</th>
                <th>{t("Время", "Time")}</th>
                <th>{t("Темп", "Pace")}</th>
                <th>{t("Пульс", "HR")}</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((l) => (
                <tr key={`${l.group}-${l.index}`}>
                  <td>
                    {l.index}
                    {l.partial ? "*" : ""}
                  </td>
                  <td>{l.distanceM != null ? (l.distanceM / 1000).toFixed(2).replace(".", t(",", ".")) : "—"}</td>
                  <td>{clock(l.timerSec, (l.timerSec ?? 99) < 60)}</td>
                  <td>{pace(lapPace(l))}</td>
                  <td>{l.avgHr ?? "—"}</td>
                </tr>
              ))}
            </tbody>
          </Box>
        </Box>
      </Card>
      {rows.some((r) => r.partial) && (
        <Typography variant="caption" color="text.secondary" sx={{ display: "block", mt: 0.5 }}>
          {t("* неполный отрезок", "* partial split")}
        </Typography>
      )}
    </>
  );
}
