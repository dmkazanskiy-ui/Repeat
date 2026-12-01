import { Box, Stack, Typography } from "@mui/material";
import { alpha, useTheme } from "@mui/material/styles";
import { Card, Tile } from "../../ui";
import { L, useT } from "../../lib/i18n";
import { formatDate, formatDuration } from "../../lib/format";
import { decouplingGrade, decouplingText } from "../../lib/analytics";
import type { Decoupling, DecouplingTrend } from "../../lib/analytics";

const NUM = { fontVariantNumeric: "tabular-nums" } as const;

export function pctLabel(v: number): string {
  const r = Math.round(v * 10) / 10;
  return `${r > 0 ? "+" : r < 0 ? "−" : ""}${Math.abs(r).toFixed(1).replace(".", L(",", "."))}%`;
}

/** Точка оценки: зелёная — до 5%, серая — 5–10%, тёмная — больше. */
export function GradeDot({ d }: { d: Decoupling }) {
  const theme = useTheme();
  const g = decouplingGrade(d.pct);
  const color = g === "good" ? theme.palette.primary.main : g === "ok" ? alpha(theme.palette.text.primary, 0.35) : alpha(theme.palette.text.primary, 0.8);
  return <Box sx={{ width: 8, height: 8, borderRadius: 4, bgcolor: color, flexShrink: 0 }} />;
}

export function methodNote(m: Decoupling["method"] | null): string {
  if (m === "power") return L("мощность к пульсу", "power to heart rate");
  if (m === "pace") return L("скорость к пульсу", "speed to heart rate");
  return L("дрейф пульса", "heart-rate drift");
}

/**
 * Аэробная устойчивость дисциплины: aerobic decoupling (Pa:HR) по длинным
 * ровным тренировкам — свежие против прежних и последние тренировки списком.
 */
export default function DecouplingCard({ trend }: { trend: DecouplingTrend }) {
  const t = useT();
  const last = [...trend.points].reverse().find((p) => p.d.steady) ?? trend.points[trend.points.length - 1];
  const rows = trend.points.slice(-6).reverse();
  const delta = trend.recent != null && trend.earlier != null ? trend.recent - trend.earlier : null;
  return (
    <Card>
      {last && (
        <Typography variant="subtitle2" sx={{ fontWeight: 600, lineHeight: 1.4, mb: 1.5 }}>
          {decouplingText(last.d)}
        </Typography>
      )}
      {trend.recent != null && (
        <Box sx={{ display: "grid", gridTemplateColumns: "repeat(2, minmax(0, 1fr))", gap: 1, mb: 1.5 }}>
          <Tile label={t("Сейчас", "Now")} value={pctLabel(trend.recent)}>
            <Typography sx={{ fontSize: 11, color: "text.secondary" }}>{t("медиана 5 последних", "median of last 5")}</Typography>
          </Tile>
          <Tile
            label={t("Раньше", "Before")}
            value={trend.earlier != null ? pctLabel(trend.earlier) : "—"}
            aside={
              delta != null && Math.abs(delta) >= 1 ? (
                <Typography component="span" sx={{ fontSize: 11, fontWeight: 600, color: delta < 0 ? "primary.main" : "text.secondary" }}>
                  {delta < 0 ? t("лучше", "better") : t("хуже", "worse")}
                </Typography>
              ) : null
            }
          >
            <Typography sx={{ fontSize: 11, color: "text.secondary" }}>{trend.earlier != null ? t("5 до них", "5 before those") : t("мало тренировок", "too few sessions")}</Typography>
          </Tile>
        </Box>
      )}
      <Stack spacing={0.75}>
        {rows.map((p) => (
          <Stack key={p.sessionId} direction="row" sx={{ alignItems: "center", gap: 1, opacity: p.d.steady ? 1 : 0.55 }}>
            <GradeDot d={p.d} />
            <Typography variant="body2" sx={{ minWidth: 64 }} color="text.secondary">
              {formatDate(p.date)}
            </Typography>
            <Typography variant="body2" sx={{ flex: 1, minWidth: 0 }} noWrap>
              {formatDuration(p.d.durationSec)}
              {!p.d.steady && ` · ${t("интервалы", "intervals")}`}
            </Typography>
            <Typography variant="body2" sx={{ fontWeight: 700, ...NUM }}>
              {pctLabel(p.d.pct)}
            </Typography>
          </Stack>
        ))}
      </Stack>
      <Typography variant="caption" color="text.secondary" sx={{ display: "block", mt: 1.25 }}>
        {L(
          `Насколько вторая половина тренировки «дороже» первой (${methodNote(trend.method)}), без первых 10 минут разминки. До 5% — аэробная база держит эту длительность, больше 10% — темп высоковат или мешают жара и усталость. Тренировки от 30 минут с часов; интервалы в сравнение не входят.`,
          `How much "costlier" the second half is than the first (${methodNote(trend.method)}), excluding the first 10 min warm-up. Under 5% — your aerobic base holds this duration; over 10% — pace too high, or heat and fatigue. Watch sessions of 30+ min; intervals are excluded.`,
        )}
      </Typography>
    </Card>
  );
}
