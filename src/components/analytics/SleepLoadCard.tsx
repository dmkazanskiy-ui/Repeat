import { Box, Typography } from "@mui/material";
import { alpha, useTheme } from "@mui/material/styles";
import { Card, Tile } from "../../ui";
import { L, useT } from "../../lib/i18n";
import { LOAD_TIERS, LOAD_TIER_LABELS, sleepLoadSummary } from "../../lib/analytics";
import type { NightStats, SleepLoad } from "../../lib/analytics";
import { fmtNum } from "../DayRings";

const hm = (min: number) => {
  const m = Math.round(min);
  return `${Math.floor(m / 60)}:${String(m % 60).padStart(2, "0")}`;
};

/** Отклонение HRV от нормы — полоска от центра (0%): влево ниже нормы, вправо выше. */
function DeviationBar({ pct, scale }: { pct: number | null; scale: number }) {
  const theme = useTheme();
  const track = alpha(theme.palette.text.primary, 0.1);
  if (pct == null) return <Box sx={{ height: 6, borderRadius: 3, bgcolor: track, mt: 1 }} />;
  const w = Math.min(50, (Math.abs(pct) / scale) * 50);
  return (
    <Box sx={{ position: "relative", height: 6, borderRadius: 3, bgcolor: track, mt: 1 }} aria-hidden>
      <Box sx={{ position: "absolute", left: "50%", top: -2, bottom: -2, width: "1px", bgcolor: alpha(theme.palette.text.primary, 0.4) }} />
      <Box
        sx={{
          position: "absolute",
          top: 0,
          bottom: 0,
          borderRadius: 3,
          bgcolor: pct >= 0 ? "primary.main" : alpha(theme.palette.text.primary, 0.55),
          ...(pct >= 0 ? { left: "50%", width: `${w}%` } : { right: "50%", width: `${w}%` }),
        }}
      />
    </Box>
  );
}

function pctText(v: number | null): string {
  if (v == null) return "—";
  const r = Math.round(v);
  return `${r > 0 ? "+" : r < 0 ? "−" : ""}${Math.abs(r)}%`;
}

/**
 * «Сон после нагрузки»: ночь после лёгких / обычных / тяжёлых дней — HRV к
 * своей норме (полоска от нуля), сон и сколько ночей в выборке.
 */
export default function SleepLoadCard({ data }: { data: SleepLoad }) {
  const t = useT();
  const scale = Math.max(5, ...LOAD_TIERS.map((k) => Math.abs(data.tiers[k].hrvPct ?? 0)));
  const range = (k: (typeof LOAD_TIERS)[number]) =>
    !data.cut
      ? ""
      : k === "low"
        ? `< ${fmtNum(data.cut.low)}`
        : k === "high"
          ? `≥ ${fmtNum(data.cut.high)}`
          : `${fmtNum(data.cut.low)}–${fmtNum(data.cut.high)}`;
  const row = (s: NightStats) => (s.sleepMin != null ? `${t("сон", "sleep")} ${hm(s.sleepMin)}` : "");

  return (
    <Card>
      <Typography variant="subtitle2" sx={{ fontWeight: 600, lineHeight: 1.4, mb: 1.5 }}>
        {sleepLoadSummary(data)}
      </Typography>
      <Box sx={{ display: "grid", gridTemplateColumns: "repeat(3, minmax(0, 1fr))", gap: 1 }}>
        {LOAD_TIERS.map((k) => {
          const s = data.tiers[k];
          return (
            <Tile
              key={k}
              label={LOAD_TIER_LABELS[k]}
              value={pctText(s.hrvPct)}
            >
              <Typography sx={{ fontSize: 11, color: "text.secondary" }}>{t("HRV к норме", "HRV vs baseline")}</Typography>
              <DeviationBar pct={s.hrvPct} scale={scale} />
              <Typography sx={{ fontSize: 12, mt: 1, fontVariantNumeric: "tabular-nums" }} noWrap>
                {row(s) || "—"}
              </Typography>
              <Typography sx={{ fontSize: 11, color: "text.secondary" }} noWrap>
                {range(k)} {t("ккал", "kcal")} · {s.nights} {t("ноч.", "n.")}
              </Typography>
            </Tile>
          );
        })}
      </Box>
      <Typography variant="caption" color="text.secondary" sx={{ display: "block", mt: 1.25 }}>
        {L(
          `Последние ${data.windowDays} дней. Нагрузка дня — активные калории, дни поделены на трети по твоей же истории. Ночь — следующая за днём; HRV — к норме за 28 дней. Это связь, а не причина.`,
          `Last ${data.windowDays} days. Day load is active calories, split into thirds of your own history. The night is the one after the day; HRV vs your 28-day baseline. A link, not a cause.`,
        )}
      </Typography>
    </Card>
  );
}
