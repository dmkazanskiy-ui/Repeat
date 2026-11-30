import { useState } from "react";
import { Box, Stack, Typography } from "@mui/material";
import { Card, Tile } from "../../ui";
import { L, useT } from "../../lib/i18n";
import { DAY_METRICS } from "../../lib/dayActivity";
import type { DayGoals, DayMetric } from "../../lib/dayActivity";
import type { DayGoalsStats } from "../../lib/analytics";
import { Rings, RING_COLOR, fmtNum } from "../DayRings";
import SeriesBars from "./SeriesBars";

const LABEL: Record<DayMetric, () => string> = {
  move: () => L("Движение", "Move"),
  steps: () => L("Шаги", "Steps"),
  active: () => L("Активные минуты", "Active minutes"),
};
const UNIT: Record<DayMetric, () => string> = {
  move: () => L("ккал", "kcal"),
  steps: () => L("шагов", "steps"),
  active: () => L("мин", "min"),
};

/**
 * «Цели дня» за период: кольца — средняя доля целей, сводка (все цели
 * закрыты, серия, полный расход), график выбранной цели с линией цели и
 * плитки «в среднем за день · закрыто N из M».
 */
export default function DayGoalsCard({ data, goals, labelOf }: { data: DayGoalsStats; goals: DayGoals; labelOf: (key: string) => string }) {
  const t = useT();
  const metrics = DAY_METRICS.filter((m) => data.metrics[m].days > 0 || data.metrics[m].series.some((v) => v != null));
  const [picked, setPicked] = useState<DayMetric>("move");
  const metric = metrics.includes(picked) ? picked : metrics[0];
  if (!metric) return null;
  const st = data.metrics[metric];
  const days = Math.max(...metrics.map((m) => data.metrics[m].days), 0);

  return (
    <Card>
      <Stack direction="row" spacing={2} sx={{ alignItems: "center", mb: 1.5 }}>
        <Rings values={metrics.map((m) => ({ metric: m, p: data.fill[m] }))} size={76} label={t("Среднее выполнение целей за период", "Average goal completion for the period")} />
        <Box sx={{ minWidth: 0 }}>
          <Typography variant="subtitle2" sx={{ fontWeight: 600, lineHeight: 1.35 }}>
            {days
              ? t(`Все цели закрыты ${data.allClosed} из ${days} дн.`, `All goals met on ${data.allClosed} of ${days} days`)
              : t("Сегодня — первый день с данными", "Today is the first day with data")}
          </Typography>
          <Typography sx={{ fontSize: 12, color: "text.secondary", mt: 0.25 }}>
            {data.streak > 0 && `${t("Движение закрыто", "Move met")} ${data.streak} ${t("дн. подряд", "days in a row")}`}
            {data.streak > 0 && data.totalKcalAvg != null && " · "}
            {data.totalKcalAvg != null && `${t("всего за сутки", "total a day")} ≈ ${fmtNum(data.totalKcalAvg)} ${t("ккал", "kcal")}`}
          </Typography>
        </Box>
      </Stack>

      <SeriesBars
        values={st.series}
        dates={data.buckets}
        labelOf={labelOf}
        format={(v) => `${fmtNum(v)} ${UNIT[metric]()}`}
        label={LABEL[metric]().toLowerCase()}
        reference={{ value: goals[metric], label: t("цель", "goal") }}
        resetKey={`goals|${metric}|${data.buckets[0]}|${data.buckets.length}`}
        accent={RING_COLOR[metric]}
      />

      <Box sx={{ display: "grid", gridTemplateColumns: `repeat(${metrics.length}, minmax(0, 1fr))`, gap: 1, mt: 1.5 }}>
        {metrics.map((m) => {
          const s = data.metrics[m];
          const delta = s.avg != null && s.prevAvg ? Math.round(((s.avg - s.prevAvg) / s.prevAvg) * 100) : null;
          return (
            <Tile
              key={m}
              selected={m === metric}
              onClick={() => setPicked(m)}
              label={
                <Box component="span" sx={{ display: "inline-flex", alignItems: "center", gap: 0.5 }}>
                  <Box component="span" sx={{ width: 7, height: 7, borderRadius: "50%", bgcolor: RING_COLOR[m] }} />
                  {LABEL[m]()}
                </Box>
              }
              value={s.avg != null ? fmtNum(s.avg) : "—"}
              aside={
                delta != null && delta !== 0 ? (
                  <Typography component="span" sx={{ fontSize: 11, fontWeight: 600, color: delta > 0 ? "primary.main" : "text.secondary" }}>
                    {delta > 0 ? "+" : "−"}
                    {Math.abs(delta)}%
                  </Typography>
                ) : undefined
              }
            >
              <Typography sx={{ fontSize: 11, color: "text.secondary", mt: 0.25 }} noWrap>
                {s.days ? `${t("цель", "goal")} ${s.closed}/${s.days}` : t("в среднем", "avg")}
              </Typography>
            </Tile>
          );
        })}
      </Box>
      <Typography variant="caption" color="text.secondary" sx={{ display: "block", mt: 1.25 }}>
        {t("В среднем за день к прошлому периоду. Сегодня не входит — день ещё идёт.", "Daily average vs the previous period. Today is excluded — it's still going.")}
      </Typography>
    </Card>
  );
}
