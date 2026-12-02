import { useRef, useState } from "react";
import { Box, Typography } from "@mui/material";
import { alpha, useTheme } from "@mui/material/styles";
import { Card, ChartTip, Tile } from "../../ui";
import Segmented from "../../ui/Segmented";
import { L, useT } from "../../lib/i18n";
import { formatDate } from "../../lib/format";
import type { Pt } from "../../lib/chart";
import { changeSpan, type Advice, type Vo2Sport, type Vo2Trend } from "../../lib/analytics/aerobic";

const NUM = { fontVariantNumeric: "tabular-nums" } as const;
const dec = (v: number) => v.toFixed(1).replace(".", L(",", "."));
const signed = (v: number) => `${v > 0 ? "+" : v < 0 ? "−" : "±"}${dec(Math.abs(v))}`;

function summary(v: Vo2Trend): string {
  if (v.current == null) return L("Оценок VO2max пока нет", "No VO2max estimates yet");
  if (v.direction === "up") return L(`VO2max растёт: ${signed(v.change6w!)} ${changeSpan(v)}`, `VO2max is rising: ${signed(v.change6w!)} ${changeSpan(v)}`);
  if (v.direction === "down") return L(`VO2max снижается: ${signed(v.change6w!)} ${changeSpan(v)}`, `VO2max is dropping: ${signed(v.change6w!)} ${changeSpan(v)}`);
  if (v.direction === "flat") return L("VO2max держится ровно", "VO2max is steady");
  return L(`VO2max ${dec(v.current)} — истории мало для тренда`, `VO2max ${dec(v.current)} — not enough history for a trend`);
}

/** Линия VO2max за год, точки — оценки часов; тап — значение и дата. */
function Chart({ v }: { v: Vo2Trend }) {
  const theme = useTheme();
  const ref = useRef<HTMLDivElement>(null);
  const [pick, setPick] = useState<number | null>(null);
  const pts = v.points;
  const W = 300;
  const H = 110;
  if (pts.length < 2) return null;
  const t0 = Date.parse(pts[0].date);
  const t1 = Date.parse(pts[pts.length - 1].date);
  const lo = Math.floor(Math.min(...pts.map((p) => p.value)) - 1);
  const hi = Math.ceil(Math.max(...pts.map((p) => p.value)) + 1);
  const x = (d: string) => (t1 === t0 ? W / 2 : ((Date.parse(d) - t0) / (t1 - t0)) * W);
  const y = (val: number) => 6 + (1 - (val - lo) / Math.max(1, hi - lo)) * (H - 12);
  const line: Pt[] = pts.map((p) => [x(p.date), y(p.value)]);
  const accent = theme.palette.primary.main;
  const onMove = (clientX: number) => {
    const r = ref.current?.getBoundingClientRect();
    if (!r) return;
    const px = ((clientX - r.left) / r.width) * W;
    let best = 0;
    line.forEach((p, i) => {
      if (Math.abs(p[0] - px) < Math.abs(line[best][0] - px)) best = i;
    });
    setPick(best);
  };
  const p = pick != null ? pts[pick] : null;
  return (
    <Box
      ref={ref}
      sx={{ position: "relative", touchAction: "pan-y", userSelect: "none", mb: 0.5 }}
      onPointerDown={(e) => onMove(e.clientX)}
      onPointerMove={(e) => (e.buttons || e.pointerType === "touch" ? onMove(e.clientX) : null)}
      onPointerLeave={() => setPick(null)}
    >
      {p && pick != null && <ChartTip x={(line[pick][0] / W) * 100} value={`VO2max ${dec(p.value)}`} label={formatDate(p.date)} />}
      <svg viewBox={`0 0 ${W} ${H}`} width="100%" style={{ display: "block", overflow: "visible" }} aria-hidden>
        {[lo, hi].map((g) => (
          <line key={g} x1={0} x2={W} y1={y(g)} y2={y(g)} stroke={alpha(theme.palette.text.primary, 0.08)} strokeWidth={1} />
        ))}
        {/* Ломаная, не сглаживание: оценки редкие и неравномерные, кривая выдумывала бы провалы. */}
        <path d={line.map((q, i) => `${i ? "L" : "M"}${q[0].toFixed(1)},${q[1].toFixed(1)}`).join("")} fill="none" stroke={accent} strokeWidth={2.5} strokeLinecap="round" strokeLinejoin="round" />
        {line.map((q, i) => (
          <circle key={i} cx={q[0]} cy={q[1]} r={pick === i ? 4 : 2} fill={accent} />
        ))}
      </svg>
      <Box sx={{ display: "flex", justifyContent: "space-between", mt: 0.5 }}>
        <Typography sx={{ fontSize: 11, color: "text.secondary" }}>{formatDate(pts[0].date)}</Typography>
        <Typography sx={{ fontSize: 11, color: "text.secondary" }}>{formatDate(pts[pts.length - 1].date)}</Typography>
      </Box>
    </Box>
  );
}

interface Props {
  v: Vo2Trend;
  sports: Vo2Sport[];
  onSport: (s: Vo2Sport) => void;
  age: { age: number; target: number | null } | null;
  advice: Advice[];
}

/**
 * Аэробная форма: VO2max с часов за год, тренд за 6 недель (с порогом шума),
 * возраст по форме и до трёх советов по своим данным.
 */
export default function AerobicCard({ v, sports, onSport, age, advice }: Props) {
  const t = useT();
  return (
    <Card>
      {sports.length > 1 && (
        <Box sx={{ mb: 1.5 }}>
          <Segmented
            size="small"
            value={v.sport}
            onChange={onSport}
            options={sports.map((s) => ({ value: s, label: s === "run" ? t("Бег", "Running") : t("Велосипед", "Cycling") }))}
          />
        </Box>
      )}
      <Typography variant="subtitle2" sx={{ fontWeight: 600, lineHeight: 1.4, mb: 1.5 }}>
        {summary(v)}
      </Typography>
      <Box sx={{ display: "grid", gridTemplateColumns: "repeat(3, minmax(0, 1fr))", gap: 1, mb: 2 }}>
        <Tile label="VO2max" value={v.current != null ? dec(v.current) : "—"}>
          <Typography sx={{ fontSize: 11, color: v.direction === "up" ? "primary.main" : v.direction === "down" ? "warning.main" : "text.secondary", fontWeight: 600, ...NUM }} noWrap>
            {v.change6w != null ? `${signed(v.change6w)} ${v.changeFrom ? t(`с ${formatDate(v.changeFrom)}`, `since ${formatDate(v.changeFrom)}`) : t("за 6 нед", "6 wk")}` : t("мл/кг/мин", "ml/kg/min")}
          </Typography>
        </Tile>
        <Tile label={t("Пик за год", "Year peak")} value={v.peak ? dec(v.peak.value) : "—"}>
          <Typography sx={{ fontSize: 11, color: "text.secondary", ...NUM }} noWrap>
            {v.peak ? formatDate(v.peak.date) : ""}
          </Typography>
        </Tile>
        <Tile label={t("Возраст по форме", "Fitness age")} value={age ? dec(age.age) : "—"}>
          <Typography sx={{ fontSize: 11, color: "text.secondary", ...NUM }} noWrap>
            {age?.target != null ? t(`можно ${dec(age.target)}`, `could be ${dec(age.target)}`) : "Garmin"}
          </Typography>
        </Tile>
      </Box>
      <Chart v={v} />
      {advice.length > 0 && (
        <Box sx={{ mt: 2, display: "grid", gap: 1 }}>
          <Typography sx={{ fontSize: 12, fontWeight: 700, color: "text.secondary" }}>{t("Что делать дальше", "What to do next")}</Typography>
          {advice.map((a) => (
            <Box key={a.key} sx={{ p: 1.5, borderRadius: "14px", bgcolor: "action.hover" }}>
              <Typography sx={{ fontSize: 14, fontWeight: 700, mb: 0.5 }}>{a.title}</Typography>
              <Typography variant="body2" sx={{ mb: a.why ? 0.5 : 0 }}>
                {a.text}
              </Typography>
              {a.why && (
                <Typography sx={{ fontSize: 11, color: "text.secondary", ...NUM }}>
                  {t("Почему", "Why")}: {a.why}
                </Typography>
              )}
            </Box>
          ))}
        </Box>
      )}
      <Typography variant="caption" color="text.secondary" sx={{ display: "block", mt: 1.25 }}>
        {t(
          "VO2max — оценка часов по ровным тренировкам с пульсом (не лабораторный тест), колеблется на ±1. Тренд — медиана последних трёх недель против трёх недель шесть недель назад (при пропуске в данных — с последней оценкой до него); меньше 1 — «ровно». Советы — по зонам пульса за 28 дней, балансу формы и дрейфу пульса.",
          "VO2max is the watch's estimate from steady HR workouts (not a lab test) and wobbles by ±1. Trend compares the median of the last three weeks with three weeks six weeks earlier; under 1 is “steady”. Advice uses 28-day HR zones, form balance and HR drift.",
        )}
      </Typography>
    </Card>
  );
}
