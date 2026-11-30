import { useState } from "react";
import { Box, Typography } from "@mui/material";
import { Card, Tile } from "../../ui";
import { L, useT } from "../../lib/i18n";
import { SLEEP_NEED_MIN, sleepSummary } from "../../lib/analytics";
import type { SleepMetric, SleepRecovery, SleepStat } from "../../lib/analytics";
import SeriesBars from "./SeriesBars";

function hm(min: number): string {
  const m = Math.round(min);
  return `${Math.floor(m / 60)}:${String(m % 60).padStart(2, "0")}`;
}

const META: Record<SleepMetric, { label: () => string; unit: () => string; format: (v: number) => string; higherIsBetter: boolean }> = {
  sleep: { label: () => L("Сон", "Sleep"), unit: () => L("ч", "h"), format: (v) => `${hm(v)} ${L("ч", "h")}`, higherIsBetter: true },
  hrv: { label: () => "HRV", unit: () => L("мс", "ms"), format: (v) => `${Math.round(v)} ${L("мс", "ms")}`, higherIsBetter: true },
  rhr: { label: () => L("Пульс покоя", "Resting HR"), unit: () => L("уд/мин", "bpm"), format: (v) => `${Math.round(v)} ${L("уд/мин", "bpm")}`, higherIsBetter: false },
  battery: { label: () => "Body Battery", unit: () => "", format: (v) => `${Math.round(v)}`, higherIsBetter: true },
};

function deltaText(metric: SleepMetric, st: SleepStat): string | null {
  if (st.delta == null) return null;
  const d = Math.round(st.delta);
  if (d === 0) return L("в норме", "at baseline");
  const sign = d > 0 ? "+" : "−";
  if (metric === "hrv") return `${sign}${Math.abs(d)}%`;
  if (metric === "sleep") return `${sign}${Math.abs(d)} ${L("мин", "min")}`;
  return `${sign}${Math.abs(d)}`;
}

/**
 * «Сон и восстановление» — данные часов за период: средние, отклонение от
 * своей нормы и график по дням. Метрику графика выбирают тапом по плитке,
 * как в «Обзоре». Блок рисуется только при ≥2 днях данных (решает экран).
 */
export default function SleepCard({ data, labelOf }: { data: SleepRecovery; labelOf: (key: string) => string }) {
  const t = useT();
  const metrics = (["sleep", "hrv", "rhr", "battery"] as SleepMetric[]).filter((m) => data[m].days > 0);
  const [picked, setPicked] = useState<SleepMetric>("sleep");
  const metric = metrics.includes(picked) ? picked : metrics[0];
  if (!metric) return null;
  const st = data[metric];
  const meta = META[metric];
  const reference =
    metric === "sleep"
      ? { value: SLEEP_NEED_MIN, label: L("7 ч", "7 h") }
      : (metric === "hrv" || metric === "rhr") && st.base != null
        ? { value: st.base, label: t("норма", "baseline") }
        : null;

  return (
    <Card>
      <Typography variant="subtitle2" sx={{ fontWeight: 600, lineHeight: 1.4, mb: 1.5 }}>
        {sleepSummary(data)}
      </Typography>

      <SeriesBars
        values={st.series}
        dates={data.buckets}
        labelOf={labelOf}
        format={meta.format}
        label={meta.label().toLowerCase()}
        reference={reference}
        resetKey={`${metric}|${data.buckets[0]}|${data.buckets.length}`}
      />

      <Box sx={{ display: "grid", gridTemplateColumns: "repeat(2, minmax(0, 1fr))", gap: 1, mt: 1.5 }}>
        {metrics.map((m) => {
          const s = data[m];
          const d = deltaText(m, s);
          const good = s.delta != null && (META[m].higherIsBetter ? s.delta > 0 : s.delta < 0);
          return (
            <Tile
              key={m}
              label={META[m].label()}
              selected={m === metric}
              onClick={() => setPicked(m)}
              value={s.avg != null ? (m === "sleep" ? hm(s.avg) : Math.round(s.avg)) : "—"}
              aside={
                <Typography component="span" sx={{ fontSize: 11, fontWeight: 600, color: d && good ? "primary.main" : "text.secondary" }}>
                  {d ?? META[m].unit()}
                </Typography>
              }
            >
              {m === "sleep" && data.sleep.score != null && (
                <Typography sx={{ fontSize: 11, color: "text.secondary", mt: 0.25 }}>
                  {t("оценка", "score")} {Math.round(data.sleep.score)}
                </Typography>
              )}
            </Tile>
          );
        })}
      </Box>

      <Typography variant="caption" color="text.secondary" sx={{ display: "block", mt: 1.25 }}>
        {data.sleep.debtMin > 0 && `${t("Недобор до 7 ч", "Short of 7 h")}: ${hm(data.sleep.debtMin)} ${t("ч", "h")} ${t("за", "over")} ${data.sleep.days} ${t("ноч.", "nights")} · `}
        {data.device ? `${t("С часов", "From")} ${data.device}` : t("С часов", "From your watch")}
        {` · ${t("норма — медиана 28 дней до периода", "baseline — 28-day median before the period")}`}
      </Typography>
    </Card>
  );
}
