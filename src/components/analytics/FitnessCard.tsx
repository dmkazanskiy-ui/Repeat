import { useRef, useState } from "react";
import { Box, Typography } from "@mui/material";
import { alpha, useTheme } from "@mui/material/styles";
import { Card, ChartTip, Tile } from "../../ui";
import { L, useT } from "../../lib/i18n";
import { formatDate } from "../../lib/format";
import { smoothPath, type Pt } from "../../lib/chart";
import type { Fitness, FormZone } from "../../lib/analytics";

const NUM = { fontVariantNumeric: "tabular-nums" } as const;

export const FORM_ZONE_LABELS: Record<FormZone, string> = {
  get transition() { return L("Отдых затянулся", "Detraining"); },
  get fresh() { return L("Свежий", "Fresh"); },
  get grey() { return L("Серая зона", "Grey zone"); },
  get optimal() { return L("Продуктивная нагрузка", "Productive"); },
  get risk() { return L("Риск перегруза", "High risk"); },
};

function summary(f: Fitness): string {
  const ch = f.ctlChangePct;
  const trend =
    ch == null || Math.abs(ch) < 3
      ? L("Форма держится ровно", "Fitness is steady")
      : ch > 0
        ? L(`Форма растёт: +${Math.round(ch)}% за 4 недели`, `Fitness is rising: +${Math.round(ch)}% in 4 weeks`)
        : L(`Форма снижается: ${Math.round(ch)}% за 4 недели`, `Fitness is dropping: ${Math.round(ch)}% in 4 weeks`);
  const tail: Record<FormZone, string> = {
    transition: L("давно без нагрузки — можно прибавлять.", "long without load — time to build."),
    fresh: L("ты отдохнувший — хороший день для теста или старта.", "you're rested — a good day for a test or race."),
    grey: L("нагрузка поддерживающая, без особого стимула.", "maintenance load, little stimulus."),
    optimal: L("нагрузка развивающая, усталость в норме.", "productive load, fatigue under control."),
    risk: L("усталость сильно выше формы — нужен лёгкий день.", "fatigue is far above fitness — take an easy day."),
  };
  return f.zone ? `${trend}; ${tail[f.zone]}` : `${trend}.`;
}

const signed = (v: number) => `${v > 0 ? "+" : v < 0 ? "−" : ""}${Math.abs(Math.round(v))}`;

/** График: форма (линия-акцент), усталость (серая линия), баланс — столбики от нуля. */
function Chart({ f }: { f: Fitness }) {
  const theme = useTheme();
  const t = useT();
  const ref = useRef<HTMLDivElement>(null);
  const [pick, setPick] = useState<number | null>(null);
  const W = 300;
  const H = 120;
  const B = 34; // полоса баланса снизу
  const days = f.days;
  const n = days.length;
  const max = Math.max(1, ...days.map((d) => Math.max(d.ctl, d.atl)));
  const tsbMax = Math.max(1, ...days.map((d) => Math.abs(d.tsb)));
  const x = (i: number) => (n <= 1 ? W / 2 : (i / (n - 1)) * W);
  const y = (v: number) => 4 + (1 - v / max) * (H - 8);
  const ctl: Pt[] = days.map((d, i) => [x(i), y(d.ctl)]);
  const atl: Pt[] = days.map((d, i) => [x(i), y(d.atl)]);
  const mid = H + 6 + B / 2;
  const bw = Math.max(1, W / n - 0.6);
  const accent = theme.palette.primary.main;
  const grey = alpha(theme.palette.text.primary, 0.45);
  const onMove = (clientX: number) => {
    const r = ref.current?.getBoundingClientRect();
    if (!r || n === 0) return;
    const i = Math.round(((clientX - r.left) / r.width) * (n - 1));
    setPick(Math.max(0, Math.min(n - 1, i)));
  };
  const p = pick != null ? days[pick] : null;
  return (
    <Box
      ref={ref}
      sx={{ position: "relative", touchAction: "pan-y", userSelect: "none" }}
      onPointerDown={(e) => onMove(e.clientX)}
      onPointerMove={(e) => (e.buttons || e.pointerType === "touch" ? onMove(e.clientX) : null)}
      onPointerLeave={() => setPick(null)}
    >
      {p && pick != null && (
        <ChartTip
          x={(pick / Math.max(1, n - 1)) * 100}
          value={`${t("форма", "fitness")} ${Math.round(p.ctl)} · ${t("уст.", "fat.")} ${Math.round(p.atl)} · ${signed(p.tsb)}`}
          label={formatDate(p.date)}
        />
      )}
      <svg viewBox={`0 0 ${W} ${H + 6 + B}`} width="100%" style={{ display: "block", overflow: "visible" }} aria-hidden>
        <line x1={0} x2={W} y1={mid} y2={mid} stroke={alpha(theme.palette.text.primary, 0.15)} strokeWidth={1} />
        {days.map((d, i) => {
          const h = (Math.abs(d.tsb) / tsbMax) * (B / 2);
          if (h < 0.3) return null;
          return (
            <rect
              key={d.date}
              x={x(i) - bw / 2}
              y={d.tsb >= 0 ? mid - h : mid}
              width={bw}
              height={h}
              fill={d.tsb >= 0 ? alpha(accent, 0.55) : alpha(theme.palette.text.primary, 0.3)}
            />
          );
        })}
        <path d={smoothPath(atl)} fill="none" stroke={grey} strokeWidth={1.5} strokeDasharray="3 3" />
        <path d={smoothPath(ctl)} fill="none" stroke={accent} strokeWidth={2.5} strokeLinecap="round" />
        {pick != null && <line x1={x(pick)} x2={x(pick)} y1={0} y2={H + 6 + B} stroke={alpha(theme.palette.text.primary, 0.35)} strokeWidth={1} />}
      </svg>
      <Box sx={{ display: "flex", justifyContent: "space-between", mt: 0.5 }}>
        <Typography sx={{ fontSize: 11, color: "text.secondary" }}>{n ? formatDate(days[0].date) : ""}</Typography>
        <Typography sx={{ fontSize: 11, color: "text.secondary" }}>{t("сегодня", "today")}</Typography>
      </Box>
      <Box sx={{ display: "flex", gap: 2, mt: 1, flexWrap: "wrap" }}>
        {[
          { c: accent, dash: false, l: t("Форма", "Fitness") },
          { c: grey, dash: true, l: t("Усталость", "Fatigue") },
          { c: alpha(accent, 0.55), bar: true, l: t("Баланс", "Form") },
        ].map((it) => (
          <Box key={it.l} sx={{ display: "flex", alignItems: "center", gap: 0.75 }}>
            <Box sx={{ width: it.bar ? 8 : 14, height: it.bar ? 8 : 0, borderTop: it.bar ? 0 : `2px ${it.dash ? "dashed" : "solid"} ${it.c}`, bgcolor: it.bar ? it.c : "transparent", borderRadius: it.bar ? "2px" : 0 }} />
            <Typography sx={{ fontSize: 11, color: "text.secondary" }}>{it.l}</Typography>
          </Box>
        ))}
      </Box>
    </Box>
  );
}

/**
 * Форма и усталость по всем видам (CTL/ATL/TSB): нагрузка каждой тренировки
 * по пульсу с часов или по отметке усилия, экспоненциальные средние 42 и 7 дней.
 */
export default function FitnessCard({ f }: { f: Fitness }) {
  const t = useT();
  return (
    <Card>
      <Typography variant="subtitle2" sx={{ fontWeight: 600, lineHeight: 1.4, mb: 1.5 }}>
        {summary(f)}
      </Typography>
      <Box sx={{ display: "grid", gridTemplateColumns: "repeat(3, minmax(0, 1fr))", gap: 1, mb: 2 }}>
        <Tile label={t("Форма", "Fitness")} value={Math.round(f.ctl)}>
          <Typography sx={{ fontSize: 11, color: "text.secondary", ...NUM }} noWrap>
            {f.ctlChangePct != null ? `${signed(f.ctlChangePct)}%/${t("мес", "mo")}` : t("42 дня", "42 days")}
          </Typography>
        </Tile>
        <Tile label={t("Усталость", "Fatigue")} value={Math.round(f.atl)}>
          <Typography sx={{ fontSize: 11, color: "text.secondary" }} noWrap>
            {t("7 дней", "7 days")}
          </Typography>
        </Tile>
        <Tile label={t("Баланс", "Form")} value={f.formPct != null ? `${signed(f.formPct)}%` : "—"}>
          <Typography sx={{ fontSize: 11, color: f.zone === "risk" ? "warning.main" : f.zone === "optimal" ? "primary.main" : "text.secondary", fontWeight: 600 }} noWrap>
            {f.zone ? FORM_ZONE_LABELS[f.zone] : "—"}
          </Typography>
        </Tile>
      </Box>
      <Chart f={f} />
      <Typography variant="caption" color="text.secondary" sx={{ display: "block", mt: 1.25 }}>
        {f.preliminary && L("Истории меньше 6 недель — форма ещё набирается, цифры занижены. ", "Less than 6 weeks of history — fitness is still building, numbers are low. ")}
        {L(
          `Нагрузка тренировки — по пульсу с часов (минуты в зоне × номер зоны) или, без пульса, по длительности и отметке усилия; по пульсу — ${Math.round(f.hrShare * 100)}% нагрузки за 6 недель. Форма — среднее за 42 дня, усталость — за 7, баланс — их разница к форме: от −10 до −30% — развивающая нагрузка, ниже −30% — перегруз.`,
          `Session load comes from watch heart rate (minutes in zone × zone number) or, without HR, from duration and effort; ${Math.round(f.hrShare * 100)}% of the last 6 weeks is HR-based. Fitness is a 42-day average, fatigue 7-day, form is their difference relative to fitness: −10 to −30% is productive, below −30% is overload.`,
        )}
      </Typography>
    </Card>
  );
}
