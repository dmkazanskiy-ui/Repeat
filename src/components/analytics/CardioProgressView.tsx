import { useState } from "react";
import { Box, Stack, Typography } from "@mui/material";
import { Card, Section, Tile } from "../../ui";
import { L, useT } from "../../lib/i18n";
import { formatDate, formatDistance, formatDuration, formatPace, formatSpeed } from "../../lib/format";
import { DISCIPLINE_KIND } from "../../lib/analytics";
import type { CardioDiscipline, CardioMetric, CardioProgress, CardioTrend } from "../../lib/analytics";
import { ink } from "../../lib/themeMode";
import SeriesBars from "./SeriesBars";
import { Spark } from "./CapacitiesCard";
import DecouplingCard from "./DecouplingCard";
import type { DecouplingTrend } from "../../lib/analytics";

/** Темп — для бега и плавания, скорость — для ходьбы и вело. */
const usesPace = (d: CardioDiscipline) => d === "run" || d === "swim";

function speedText(d: CardioDiscipline, mps: number | null): string {
  if (!mps) return "—";
  return usesPace(d) ? formatPace(mps * 1000, 1000, DISCIPLINE_KIND[d]) : formatSpeed(mps * 1000, 1000);
}

function pct(cur: number, prev: number): number | null {
  return prev > 0 ? ((cur - prev) / prev) * 100 : null;
}

function DeltaAside({ value }: { value: number | null }) {
  if (value == null) return null;
  const r = Math.round(value);
  if (r === 0) return null;
  return (
    <Typography component="span" sx={{ fontSize: 11, fontWeight: 600, color: r > 0 ? "primary.main" : "text.secondary" }}>
      {r > 0 ? "+" : "−"}
      {Math.abs(r)}%
    </Typography>
  );
}

/** Изменение темпа в секундах: минус — быстрее (зелёным). */
function PaceDelta({ sec }: { sec: number }) {
  const r = Math.round(sec);
  if (r === 0) return null;
  return (
    <Typography component="span" sx={{ fontSize: 11, fontWeight: 600, color: r < 0 ? "primary.main" : "text.secondary" }}>
      {r < 0 ? "−" : "+"}
      {Math.abs(r)} {L("с", "s")}
    </Typography>
  );
}

const ARROW: Record<CardioTrend["direction"], string> = { up: "↑", down: "↓", flat: "→", none: "·" };

function trendText(tr: CardioTrend, pace = false): string {
  if (tr.direction === "none") return L("мало данных", "not enough data");
  if (tr.direction === "flat") return L("стабильно", "steady");
  const r = Math.round(tr.deltaPercent ?? 0);
  // У темпа «−2%» читается двусмысленно (меньше темп — быстрее), поэтому словами.
  if (pace) return r > 0 ? L(`быстрее на ${r}%`, `${r}% faster`) : L(`медленнее на ${-r}%`, `${-r}% slower`);
  return `${r > 0 ? "+" : ""}${r}%`;
}

function TrendTile({ label, value, trend, color, pace }: { label: string; value: string; trend: CardioTrend; color: string; pace?: boolean }) {
  const t = useT();
  const active = trend.direction !== "none";
  return (
    <Tile label={label} value={value} sx={{ display: "flex", flexDirection: "column", gap: 0.5 }}>
      <Stack direction="row" spacing={0.5} sx={{ alignItems: "baseline" }}>
        <Typography sx={{ fontSize: 15, fontWeight: 700, lineHeight: 1, color: trend.direction === "up" ? "primary.main" : "text.secondary" }}>
          {ARROW[trend.direction]}
        </Typography>
        <Typography variant="caption" sx={{ fontWeight: 600, color: trend.direction === "up" ? "primary.main" : "text.secondary" }}>
          {trendText(trend, pace)}
        </Typography>
      </Stack>
      <Spark series={trend.series} invert={false} color={active ? color : "rgba(148,163,179,0.5)"} />
      {active && trend.confidence === "preliminary" && (
        <Typography variant="caption" sx={{ color: "text.disabled", fontSize: 11 }}>
          {t("предварительно", "preliminary")}
        </Typography>
      )}
    </Tile>
  );
}

function formSummary(p: CardioProgress): string {
  const sp = p.speedTrend.direction;
  const ef = p.efficiency.direction;
  const what = usesPace(p.discipline) ? L("темп", "pace") : L("скорость", "speed");
  if (ef === "up") return L("Та же скорость даётся на меньшем пульсе — аэробная форма растёт.", "Same speed at a lower heart rate — aerobic fitness is improving.");
  if (sp === "up") return L(`${what[0].toUpperCase()}${what.slice(1)} растёт от тренировки к тренировке.`, `Your ${what} is improving session to session.`);
  if (ef === "down") return L("Пульс на той же скорости выше обычного — возможно, усталость, жара или недосып.", "Heart rate is higher at the same speed — fatigue, heat or poor sleep may be the cause.");
  if (sp === "flat" || ef === "flat") return L(`${what[0].toUpperCase()}${what.slice(1)} держится ровно.`, `Your ${what} is holding steady.`);
  return L("Для тренда нужно хотя бы 3 тренировки с дистанцией и временем.", "A trend needs at least 3 sessions with distance and time.");
}

/**
 * Прогресс одной кардио-дисциплины: объём к прошлому периоду, форма
 * (темп/скорость и аэробная эффективность) и рекорды за всю историю.
 */
export default function CardioProgressView({
  p,
  labelOf,
  decoupling,
}: {
  p: CardioProgress;
  labelOf: (key: string) => string;
  /** Аэробная устойчивость по данным часов — когда есть длинные тренировки с рядами. */
  decoupling?: DecouplingTrend | null;
}) {
  const t = useT();
  const [metric, setMetric] = useState<CardioMetric>("distance");
  const kind = DISCIPLINE_KIND[p.discipline];
  const color = ink("#f472b6");

  const metaOf: Record<CardioMetric, { label: string; format: (v: number) => string }> = {
    count: { label: t("Тренировки", "Sessions"), format: (v) => `${Math.round(v)}` },
    distance: { label: t("Дистанция", "Distance"), format: (v) => formatDistance(v, kind) },
    duration: { label: t("Время", "Time"), format: (v) => formatDuration(v) },
    speed: { label: usesPace(p.discipline) ? t("Темп", "Pace") : t("Скорость", "Speed"), format: (v) => speedText(p.discipline, v) },
  };
  const tiles: Array<{ m: CardioMetric; value: string; delta: number | null }> = [
    { m: "count", value: `${p.count}`, delta: pct(p.count, p.prevCount) },
    { m: "distance", value: p.distanceM ? formatDistance(p.distanceM, kind) : "—", delta: pct(p.distanceM, p.prevDistanceM) },
    { m: "duration", value: formatDuration(p.durationSec), delta: pct(p.durationSec, p.prevDurationSec) },
    { m: "speed", value: speedText(p.discipline, p.speed), delta: p.speed && p.prevSpeed ? pct(p.speed, p.prevSpeed) : null },
  ];
  // Темп сравниваем в секундах на км (на 100 м у плавания): «−7 с» понятнее процентов.
  const paceAside =
    usesPace(p.discipline) && p.speed && p.prevSpeed ? (
      <PaceDelta sec={(p.discipline === "swim" ? 100 : 1000) * (1 / p.speed - 1 / p.prevSpeed)} />
    ) : null;

  if (!p.hasData) {
    return (
      <Card>
        <Typography variant="body2" color="text.secondary">
          {t("За этот период тренировок нет — выбери период шире.", "No sessions in this period — try a longer one.")}
        </Typography>
      </Card>
    );
  }

  const records = [
    p.records.distance && { label: t("Самая длинная", "Longest"), value: formatDistance(p.records.distance.value, kind), r: p.records.distance },
    p.records.duration && { label: t("Самая долгая", "Longest time"), value: formatDuration(p.records.duration.value), r: p.records.duration },
    p.records.speed && {
      label: usesPace(p.discipline) ? t("Лучший темп", "Best pace") : t("Лучшая скорость", "Top speed"),
      value: speedText(p.discipline, p.records.speed.value),
      r: p.records.speed,
    },
  ].filter(Boolean) as Array<{ label: string; value: string; r: { date: string; inPeriod: boolean } }>;

  return (
    <>
      <Card>
        <SeriesBars
          values={p.series[metric]}
          dates={p.buckets}
          labelOf={labelOf}
          format={metaOf[metric].format}
          label={metaOf[metric].label.toLowerCase()}
          resetKey={`${p.discipline}|${metric}|${p.buckets[0]}|${p.buckets.length}`}
        />
        <Box sx={{ display: "grid", gridTemplateColumns: "repeat(2, minmax(0, 1fr))", gap: 1, mt: 1.5 }}>
          {tiles.map(({ m, value, delta }) => (
            <Tile key={m} label={metaOf[m].label} value={value} aside={m === "speed" && paceAside ? paceAside : <DeltaAside value={delta} />} selected={m === metric} onClick={() => setMetric(m)} />
          ))}
        </Box>
        <Typography variant="caption" color="text.secondary" sx={{ display: "block", mt: 1.25 }}>
          {t("К прошлому периоду такой же длины.", "Compared with the previous period of the same length.")}
          {p.avgHr != null && ` ${t("Средний пульс", "Avg HR")} ${Math.round(p.avgHr)}.`}
          {(p.discipline === "run" || p.discipline === "walk") && p.indoor > 0 && ` ${t("На дорожке", "Treadmill")}: ${p.indoor} ${t("из", "of")} ${p.count}.`}
        </Typography>
      </Card>

      <Section title={t("Форма", "Fitness")}>
        <Card>
          <Typography variant="subtitle2" sx={{ fontWeight: 600, lineHeight: 1.4, mb: 1.5 }}>
            {formSummary(p)}
          </Typography>
          <Box sx={{ display: "grid", gridTemplateColumns: "repeat(2, minmax(0, 1fr))", gap: 1 }}>
            <TrendTile label={metaOf.speed.label} value={speedText(p.discipline, p.speedTrend.latest)} trend={p.speedTrend} color={color} pace={usesPace(p.discipline)} />
            <TrendTile
              label={t("Эффективность", "Efficiency")}
              value={p.efficiency.latest != null ? `${p.efficiency.latest.toFixed(2).replace(".", L(",", "."))} ${t("м/удар", "m/beat")}` : "—"}
              trend={p.efficiency}
              color={color}
            />
          </Box>
          <Typography variant="caption" color="text.secondary" sx={{ display: "block", mt: 1.25 }}>
            {t(
              "Эффективность — сколько метров ты проходишь за один удар сердца (по тренировкам от 10 мин с пульсом). Растёт — та же скорость даётся легче.",
              "Efficiency — metres covered per heartbeat (sessions of 10+ min with heart rate). Rising means the same speed feels easier.",
            )}
            {p.discipline === "walk" && ` ${t("Наклон дорожки не учитывается — сравнивай похожие тренировки.", "Treadmill incline is not accounted for — compare similar sessions.")}`}
          </Typography>
        </Card>
      </Section>

      {decoupling && decoupling.points.length > 0 && (
        <Section title={t("Выносливость", "Endurance")}>
          <DecouplingCard trend={decoupling} />
        </Section>
      )}

      {records.length > 0 && (
        <Section title={t("Рекорды", "Records")}>
          <Card>
            <Stack spacing={1}>
              {records.map(({ label, value, r }) => (
                <Stack key={label} direction="row" sx={{ alignItems: "baseline", gap: 1 }}>
                  <Typography variant="body2" sx={{ flex: 1 }} color="text.secondary">
                    {label}
                  </Typography>
                  <Typography variant="body2" sx={{ fontWeight: 700, fontVariantNumeric: "tabular-nums" }}>
                    {value}
                  </Typography>
                  <Typography variant="caption" sx={{ minWidth: 72, textAlign: "right", color: r.inPeriod ? "primary.main" : "text.secondary", fontWeight: r.inPeriod ? 600 : 400 }}>
                    {r.inPeriod ? t("новый", "new") : formatDate(r.date)}
                  </Typography>
                </Stack>
              ))}
            </Stack>
          </Card>
        </Section>
      )}
    </>
  );
}
