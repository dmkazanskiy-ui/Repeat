import { Box, Typography } from "@mui/material";
import { MONO } from "../../lib/themeMode";
import { alpha, useTheme } from "@mui/material/styles";
import { Card, Tile } from "../../ui";
import Segmented from "../../ui/Segmented";
import { L, useT } from "../../lib/i18n";
import { INTENSITY_TIERS, INTENSITY_TIER_LABELS, intensitySummary } from "../../lib/analytics";
import type { IntensityDistribution, IntensityScope, IntensityTier } from "../../lib/analytics";

const NUM = { fontVariantNumeric: "tabular-nums" } as const;

/** Коротко, чтобы не переносилось: «42 мин», «7:06». */
function hm(sec: number): string {
  const m = Math.round(sec / 60);
  if (m < 60) return `${m} ${L("мин", "min")}`;
  return `${Math.floor(m / 60)}:${String(m % 60).padStart(2, "0")}`;
}

/** Цвета уровней: акцент — лёгкая (её и хотим больше), остальное — оттенки текста. */
function useTierColors(): Record<IntensityTier, string> {
  const theme = useTheme();
  // Монохром: порядок светлотой (лёгкая тише, тяжёлая ярче), нижняя ступень ≥ 3:1 к карточке.
  if (MONO) return { low: alpha(theme.palette.text.primary, 0.45), mid: alpha(theme.palette.text.primary, 0.7), high: theme.palette.text.primary };
  return {
    low: theme.palette.primary.main,
    mid: alpha(theme.palette.text.primary, 0.3),
    high: alpha(theme.palette.text.primary, 0.75),
  };
}

/** Колонки по неделям (дням): высота — минуты, слои — лёгкая / средняя / тяжёлая. */
function StackedBars({ d, labelOf }: { d: IntensityDistribution; labelOf: (key: string) => string }) {
  const c = useTierColors();
  const totals = d.buckets.map((_, i) => INTENSITY_TIERS.reduce((a, k) => a + d.series[k][i], 0));
  const max = Math.max(1, ...totals);
  return (
    <Box>
      <Box sx={{ display: "flex", alignItems: "flex-end", gap: "3px", height: 96 }} aria-hidden>
        {d.buckets.map((b, i) => (
          <Box key={b} sx={{ flex: 1, minWidth: 0, height: "100%", display: "flex", flexDirection: "column-reverse" }}>
            {INTENSITY_TIERS.map((k) => {
              const v = d.series[k][i];
              if (!v) return null;
              return <Box key={k} sx={{ height: `${(v / max) * 100}%`, bgcolor: c[k], minHeight: 2, "&:last-of-type": { borderTopLeftRadius: 3, borderTopRightRadius: 3 } }} />;
            })}
          </Box>
        ))}
      </Box>
      <Box sx={{ display: "flex", justifyContent: "space-between", mt: 0.5 }}>
        <Typography sx={{ fontSize: 11, color: "text.secondary" }}>{labelOf(d.buckets[0])}</Typography>
        {d.buckets.length > 1 && <Typography sx={{ fontSize: 11, color: "text.secondary" }}>{labelOf(d.buckets[d.buckets.length - 1])}</Typography>}
      </Box>
    </Box>
  );
}

/**
 * Распределение интенсивности за период: лёгкая / средняя / тяжёлая по
 * пульсу с часов, по неделям, и время в каждой из пяти зон.
 */
export default function IntensityCard({
  d,
  scope,
  onScope,
  labelOf,
}: {
  d: IntensityDistribution;
  scope: IntensityScope;
  onScope: (s: IntensityScope) => void;
  labelOf: (key: string) => string;
}) {
  const t = useT();
  const theme = useTheme();
  const c = useTierColors();
  const scheme = d.scheme;
  const zoneTotal = d.totalSec || 1;

  return (
    <Card>
      <Box sx={{ mb: 1.5 }}>
        <Segmented
          size="small"
          fit="content"
          ariaLabel={t("Какие тренировки", "Which sessions")}
          value={scope}
          onChange={onScope}
          options={[
            { value: "cardio" as IntensityScope, label: t("Кардио", "Cardio") },
            { value: "all" as IntensityScope, label: t("Все с пульсом", "All with HR") },
          ]}
        />
      </Box>
      {!d.hasData ? (
        <Typography variant="body2" color="text.secondary">
          {t("За период нет тренировок с пульсом с часов.", "No sessions with watch heart rate in this period.")}
        </Typography>
      ) : (
        <>
          <Typography variant="subtitle2" sx={{ fontWeight: 600, lineHeight: 1.4, mb: 1.5 }}>
            {intensitySummary(d)}
          </Typography>
          {/* Доля уровней одной полосой */}
          <Box sx={{ display: "flex", height: 10, borderRadius: 5, overflow: "hidden", bgcolor: "action.hover", mb: 1.5 }} aria-hidden>
            {INTENSITY_TIERS.map((k) => (d.share[k] > 0 ? <Box key={k} sx={{ width: `${d.share[k] * 100}%`, bgcolor: c[k] }} /> : null))}
          </Box>
          <Box sx={{ display: "grid", gridTemplateColumns: "repeat(3, minmax(0, 1fr))", gap: 1, mb: 2 }}>
            {INTENSITY_TIERS.map((k) => (
              <Tile key={k} label={INTENSITY_TIER_LABELS[k]} value={`${Math.round(d.share[k] * 100)}%`}>
                <Box sx={{ display: "flex", alignItems: "center", gap: 0.75, mt: 0.5 }}>
                  <Box sx={{ width: 8, height: 8, borderRadius: 4, bgcolor: c[k], flexShrink: 0 }} />
                  <Typography sx={{ fontSize: 12, color: "text.secondary", ...NUM }} noWrap>
                    {d.tiers[k] ? hm(d.tiers[k]) : "—"}
                  </Typography>
                </Box>
              </Tile>
            ))}
          </Box>
          {d.buckets.length > 1 && <StackedBars d={d} labelOf={labelOf} />}

          {scheme && (
            <Box sx={{ mt: 2 }}>
              {[1, 2, 3, 4, 5].map((z) => {
                const v = d.zones[z] + (z === 1 ? d.zones[0] : 0);
                const pct = Math.round((v / zoneTotal) * 100);
                const lo = z === 1 ? null : scheme.floors[z - 1];
                const hi = z < 5 ? scheme.floors[z] - 1 : null;
                const range = lo == null ? `< ${scheme.floors[1]}` : hi == null ? `≥ ${lo}` : `${lo}–${hi}`;
                const tier: IntensityTier = z <= 2 ? "low" : z === 3 ? "mid" : "high";
                return (
                  <Box key={z} sx={{ display: "grid", gridTemplateColumns: "24px 60px minmax(0,1fr) 50px 32px", alignItems: "center", gap: 1, mb: 0.75 }}>
                    <Typography sx={{ fontSize: 12, fontWeight: 700 }}>Z{z}</Typography>
                    <Typography sx={{ fontSize: 11, color: "text.secondary", ...NUM }} noWrap>
                      {range}
                    </Typography>
                    <Box sx={{ height: 8, borderRadius: 4, bgcolor: alpha(theme.palette.text.primary, 0.08), overflow: "hidden" }}>
                      <Box sx={{ width: `${pct}%`, height: "100%", bgcolor: c[tier], borderRadius: 4 }} />
                    </Box>
                    <Typography sx={{ fontSize: 12, textAlign: "right", ...NUM }} noWrap>{hm(v)}</Typography>
                    <Typography sx={{ fontSize: 12, color: "text.secondary", textAlign: "right", ...NUM }}>{pct}%</Typography>
                  </Box>
                );
              })}
            </Box>
          )}
        </>
      )}
      <Typography variant="caption" color="text.secondary" sx={{ display: "block", mt: 1.25 }}>
        {d.hasData && `${t("Тренировок", "Sessions")}: ${d.sessions}. `}
        {scheme?.origin === "watch"
          ? L("Зоны — как на часах (уд/мин); у каждой тренировки — зоны её вида, как настроено в часах. ", "Zones as set on the watch (bpm); each session uses its sport's zones. ")
          : scheme
            ? L(`Зоны — оценка: 50–90% от максимума ${scheme.maxHr} из твоих тренировок. `, `Estimated zones: 50–90% of your observed max ${scheme.maxHr}. `)
            : ""}
        {L(
          "Лёгкая — Z1–Z2, средняя — Z3, тяжёлая — Z4–Z5; время ниже Z1 считается лёгким. Только тренировки с часов с записью пульса.",
          "Easy is Z1–Z2, moderate Z3, hard Z4–Z5; time below Z1 counts as easy. Watch sessions with recorded heart rate only.",
        )}
      </Typography>
    </Card>
  );
}
