// Вкладка «Статистика» тренировки с часов: все показатели по подкатегориям,
// отрезки, лучшие отрезки по времени (с отметкой «лучшее за 90 дней»),
// бассейны и подходы. Подвкладки — только те, где есть данные.
import { useMemo, useState, type ReactNode } from "react";
import { Box, Typography } from "@mui/material";
import { Card } from "../ui";
import Segmented from "../ui/Segmented";
import { L, useT } from "../lib/i18n";
import { addDays } from "../lib/format";
import { clock, pace, type DetailDoc } from "../lib/activityDetail";
import {
  BEST_LABEL,
  GROUP_LABELS,
  METRIC_GROUPS,
  STROKE_LABELS,
  activityDisc,
  categoryLabel,
  pace100,
  type Disc,
  type Metric,
} from "../lib/activityMetrics";
import { indexBySource, type IntensityItem } from "../lib/analytics/intensity";
import { useIntensity } from "../lib/intensityData";
import type { Session } from "../lib/types";

const NUM = { fontVariantNumeric: "tabular-nums" } as const;

type Sub = "all" | "splits" | "best" | "pool" | "sets";

interface Props {
  doc: DetailDoc;
  disc: Disc;
  metrics: Metric[];
  session: Session;
  sessions: Session[];
  /** Отрезки (таблица кругов) — рисует экран тренировки. */
  splits?: ReactNode;
}

export default function ActivityStats({ doc, disc, metrics, session, sessions, splits }: Props) {
  const t = useT();
  const best = doc.analysis?.best;
  const hasBest = Boolean(best && Object.keys(best).length) || ["bestKmSec", "best5kSec", "bestMileSec"].some((k) => typeof doc.summary[k] === "number");
  const pool = (doc.lengths ?? []).length > 0;
  const sets = (doc.sets ?? []).some((s) => s.active) || (doc.strength ?? []).length > 0;
  const subs: { value: Sub; label: string }[] = [
    { value: "all", label: t("Показатели", "Metrics") },
    ...(splits ? [{ value: "splits" as const, label: t("Отрезки", "Splits") }] : []),
    ...(hasBest ? [{ value: "best" as const, label: t("Лучшее", "Bests") }] : []),
    ...(pool ? [{ value: "pool" as const, label: t("Бассейны", "Lengths") }] : []),
    ...(sets ? [{ value: "sets" as const, label: t("Подходы", "Sets") }] : []),
  ];
  const [sub, setSub] = useState<Sub>("all");
  return (
    <Box>
      {subs.length > 1 && (
        <Box sx={{ mb: 1.5 }}>
          <Segmented size="small" fit="content" value={sub} onChange={setSub} options={subs} ariaLabel={t("Подкатегории", "Subcategories")} />
        </Box>
      )}
      {sub === "all" && <Grouped metrics={metrics} />}
      {sub === "splits" && splits}
      {sub === "best" && <Bests doc={doc} disc={disc} session={session} sessions={sessions} />}
      {sub === "pool" && <Lengths doc={doc} />}
      {sub === "sets" && <Sets doc={doc} />}
    </Box>
  );
}

const ELLIPSIS = { whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" } as const;

/**
 * Сетка главного на «Общем»: подпись → крупное число с единицей → вторичная
 * строка («макс 173»). В ячейке одно число — составные «155 / 173 уд/мин»
 * не помещались в треть экрана и налезали на соседей.
 */
export function MetricGrid({ items }: { items: Metric[] }) {
  return (
    <Box sx={{ display: "grid", gridTemplateColumns: "repeat(3, minmax(0, 1fr))", columnGap: 1.5, rowGap: 2 }}>
      {items.map((it) => (
        <Box key={it.key} sx={{ minWidth: 0 }}>
          <Typography sx={{ fontSize: 12, fontWeight: 500, color: "text.secondary", lineHeight: "16px", mb: 0.5, ...ELLIPSIS }}>{it.label}</Typography>
          <Box sx={{ display: "flex", alignItems: "baseline", gap: "3px", lineHeight: 1.1, minWidth: 0, ...ELLIPSIS }}>
            <Box component="span" sx={{ fontSize: 20, fontWeight: 800, letterSpacing: "-0.01em", ...NUM }}>
              {it.value}
            </Box>
            {it.unit && (
              <Box component="span" sx={{ fontSize: 12, fontWeight: 600, color: "text.secondary" }}>
                {it.unit}
              </Box>
            )}
          </Box>
          <Typography sx={{ fontSize: 12, color: "text.secondary", lineHeight: "16px", mt: 0.25, minHeight: 16, ...ELLIPSIS, ...NUM }}>{it.sub ?? ""}</Typography>
        </Box>
      ))}
    </Box>
  );
}

/**
 * «Показатели»: сгруппированный список (как в «Настройках» и «Здоровье»):
 * заголовок группы над карточкой, строки «подпись слева — значение справа».
 * Полные подписи помещаются, число читается по правому краю столбиком.
 */
function Grouped({ metrics }: { metrics: Metric[] }) {
  const t = useT();
  if (!metrics.length) return <Typography color="text.secondary">{t("Часы не прислали показателей", "No metrics from the watch")}</Typography>;
  const groups = METRIC_GROUPS.map((g) => ({ g, items: metrics.filter((m) => m.group === g) })).filter((x) => x.items.length);
  return (
    <Box sx={{ display: "grid", gap: 2.5 }}>
      {groups.map(({ g, items }) => (
        <Box key={g} component="section" aria-label={GROUP_LABELS[g]}>
          <Typography sx={{ fontSize: 13, fontWeight: 600, color: "text.secondary", mb: 0.75, px: 0.5 }}>{GROUP_LABELS[g]}</Typography>
          <Card sx={{ p: 0, overflow: "hidden" }}>
            {items.map((it, i) => (
              <Box
                key={it.key}
                sx={{
                  display: "flex",
                  alignItems: "center",
                  gap: 2,
                  minHeight: 48,
                  px: 2,
                  py: 1,
                  position: "relative",
                  // Разделитель с отступом слева, как у строк iOS: группа читается одним блоком.
                  "&::before": i ? { content: '""', position: "absolute", top: 0, left: 16, right: 0, borderTop: "1px solid", borderColor: "divider" } : undefined,
                }}
              >
                <Typography sx={{ fontSize: 15, flex: 1, minWidth: 0, lineHeight: 1.3 }}>{it.long ?? it.label}</Typography>
                <Box sx={{ textAlign: "right", flex: "none" }}>
                  <Box sx={{ whiteSpace: "nowrap", lineHeight: 1.2 }}>
                    <Box component="span" sx={{ fontSize: 16, fontWeight: 700, ...NUM }}>
                      {it.value}
                    </Box>
                    {it.unit && (
                      <Box component="span" sx={{ fontSize: 13, fontWeight: 500, color: "text.secondary", ml: "4px" }}>
                        {it.unit}
                      </Box>
                    )}
                  </Box>
                  {it.sub && <Typography sx={{ fontSize: 12, color: "text.secondary", lineHeight: 1.3, ...NUM }}>{it.sub}</Typography>}
                </Box>
              </Box>
            ))}
          </Card>
        </Box>
      ))}
    </Box>
  );
}

// ───────────── Лучшее ─────────────

type BestKey = "speed" | "pow" | "hr";

/** Лучшие значения тех же окон у тренировок того же вида за 90 дней до этой (без неё). */
export function bestsBefore(items: IntensityItem[], session: Session, sessions: Session[], days = 90): Partial<Record<BestKey, Record<string, number>>> {
  const by = indexBySource({ items, watchBounds: null });
  const disc = activityDisc(session);
  const from = addDays(session.date, -days);
  const out: Partial<Record<BestKey, Record<string, number>>> = {};
  for (const s of sessions) {
    if (s.id === session.id || !s.source || s.date < from || s.date > session.date || activityDisc(s) !== disc) continue;
    const it = by.get(`${s.source.provider}:${s.source.externalId}`);
    if (!it?.best) continue;
    for (const k of ["speed", "pow", "hr"] as BestKey[]) {
      for (const [d, v] of Object.entries(it.best[k] ?? {})) {
        const cur = (out[k] ??= {});
        if (cur[d] == null || v > cur[d]) cur[d] = v;
      }
    }
  }
  return out;
}

function Bests({ doc, disc, session, sessions }: { doc: DetailDoc; disc: Disc; session: Session; sessions: Session[] }) {
  const t = useT();
  const idx = useIntensity();
  const prior = useMemo(() => bestsBefore(idx.items, session, sessions), [idx.items, session, sessions]);
  const best = doc.analysis?.best ?? {};
  const durs = [...new Set(Object.values(best).flatMap((r) => Object.keys(r ?? {})))].map(Number).sort((a, b) => a - b);
  const fmtSpeed = (v: number) => (disc === "bike" ? `${(v * 3.6).toFixed(1).replace(".", L(",", "."))}` : disc === "swim" ? pace100(100 / v) : pace(1000 / v));
  const speedUnit = disc === "bike" ? t("км/ч", "km/h") : disc === "swim" ? t("/100 м", "/100 m") : t("/км", "/km");
  const cols: { key: BestKey; label: string; fmt: (v: number) => string }[] = [
    ...(best.speed ? [{ key: "speed" as const, label: `${disc === "bike" ? t("Скорость", "Speed") : t("Темп", "Pace")}, ${speedUnit}`, fmt: fmtSpeed }] : []),
    ...(best.pow ? [{ key: "pow" as const, label: t("Мощность, Вт", "Power, W"), fmt: (v: number) => String(Math.round(v)) }] : []),
    ...(best.hr ? [{ key: "hr" as const, label: t("Пульс", "HR"), fmt: (v: number) => String(Math.round(v)) }] : []),
  ];
  const isPr = (k: BestKey, d: string, v: number) => {
    const p = prior[k]?.[d];
    return p != null && v >= p - 1e-9 && k !== "hr";
  };
  const s = doc.summary;
  const dist = [
    ["bestKmSec", t("1 км", "1 km")],
    ["bestMileSec", t("1 миля", "1 mile")],
    ["best5kSec", t("5 км", "5 km")],
  ].filter(([k]) => typeof s[k] === "number") as [string, string][];
  const anyPr = cols.some((c) => durs.some((d) => best[c.key]?.[String(d)] != null && isPr(c.key, String(d), best[c.key]![String(d)])));
  return (
    <>
      {durs.length > 0 && cols.length > 0 && (
        <Card sx={{ p: 0, overflow: "hidden", mb: 1.5 }}>
          <Table>
            <thead>
              <tr>
                <th>{t("Окно", "Window")}</th>
                {cols.map((c) => (
                  <th key={c.key}>{c.label}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {durs.map((d) => (
                <tr key={d}>
                  <td>{BEST_LABEL[String(d)] ?? `${d} с`}</td>
                  {cols.map((c) => {
                    const v = best[c.key]?.[String(d)];
                    return (
                      <td key={c.key}>
                        {v != null ? c.fmt(v) : "—"}
                        {v != null && isPr(c.key, String(d), v) ? <Box component="span" sx={{ color: "primary.main", fontWeight: 800 }}> ★</Box> : null}
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </Table>
        </Card>
      )}
      {dist.length > 0 && (
        <Card sx={{ mb: 1.5 }}>
          <Typography sx={{ fontSize: 12, fontWeight: 600, color: "text.secondary", mb: 1 }}>{t("Быстрейшие отрезки по дистанции", "Fastest by distance")}</Typography>
          <Box sx={{ display: "grid", gridTemplateColumns: "repeat(3, minmax(0, 1fr))", gap: 1.5 }}>
            {dist.map(([k, label]) => (
              <Box key={k}>
                <Typography sx={{ fontSize: 12, color: "text.secondary", mb: 0.5 }}>{label}</Typography>
                <Typography sx={{ fontSize: 17, fontWeight: 800, ...NUM }}>{clock(s[k] as number)}</Typography>
              </Box>
            ))}
          </Box>
        </Card>
      )}
      <Typography variant="caption" color="text.secondary" sx={{ display: "block" }}>
        {t(
          `Лучшее среднее за окно активного времени.${anyPr ? " ★ — лучшее за 90 дней среди тренировок этого вида." : ""}`,
          `Best average over a window of active time.${anyPr ? " ★ — best in 90 days for this sport." : ""}`,
        )}
      </Typography>
    </>
  );
}

// ───────────── Бассейны ─────────────

function Lengths({ doc }: { doc: DetailDoc }) {
  const t = useT();
  const rows = doc.lengths ?? [];
  let n = 0;
  return (
    <Card sx={{ p: 0, overflow: "hidden" }}>
      <Table>
        <thead>
          <tr>
            <th>№</th>
            <th className="text">{t("Стиль", "Stroke")}</th>
            <th>{t("Время", "Time")}</th>
            <th>{t("Гребки", "Strokes")}</th>
            <th>SWOLF</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) =>
            r.active ? (
              <tr key={r.index}>
                <td>{++n}</td>
                <td className="text">{r.stroke ? STROKE_LABELS[r.stroke] ?? r.stroke : "—"}</td>
                <td>{clock(r.timerSec)}</td>
                <td>{r.strokes ?? "—"}</td>
                <td>{r.strokes ? Math.round(r.timerSec + r.strokes) : "—"}</td>
              </tr>
            ) : (
              <tr key={r.index} className="rest">
                <td colSpan={5}>
                  {t("отдых", "rest")} {clock(r.timerSec)}
                </td>
              </tr>
            ),
          )}
        </tbody>
      </Table>
    </Card>
  );
}

// ───────────── Подходы ─────────────

function Sets({ doc }: { doc: DetailDoc }) {
  const t = useT();
  const active = (doc.sets ?? []).filter((s) => s.active);
  if (active.length) {
    return (
      <Card sx={{ p: 0, overflow: "hidden" }}>
        <Table>
          <thead>
            <tr>
              <th>№</th>
              <th className="text">{t("Упражнение", "Exercise")}</th>
              <th>{t("Повт.", "Reps")}</th>
              <th>{t("Вес", "Weight")}</th>
              <th>{t("Время", "Time")}</th>
            </tr>
          </thead>
          <tbody>
            {active.map((s, i) => (
              <tr key={s.index}>
                <td>{i + 1}</td>
                <td className="text">{categoryLabel(s.category)}</td>
                <td>{s.reps ?? "—"}</td>
                <td>{s.weightKg ? `${String(s.weightKg).replace(".", L(",", "."))}` : "—"}</td>
                <td>{s.timerSec != null ? clock(s.timerSec) : "—"}</td>
              </tr>
            ))}
          </tbody>
        </Table>
      </Card>
    );
  }
  const groups = doc.strength ?? [];
  return (
    <Card sx={{ p: 0, overflow: "hidden" }}>
      <Table>
        <thead>
          <tr>
            <th>{t("Упражнение", "Exercise")}</th>
            <th>{t("Подх.", "Sets")}</th>
            <th>{t("Повт.", "Reps")}</th>
            <th>{t("Время", "Time")}</th>
          </tr>
        </thead>
        <tbody>
          {groups.map((g, i) => (
            <tr key={i}>
              <td className="text">{categoryLabel(g.category, g.subCategory)}</td>
              <td>{g.sets ?? "—"}</td>
              <td>{g.reps ?? "—"}</td>
              <td>{g.durationSec != null ? clock(g.durationSec) : "—"}</td>
            </tr>
          ))}
        </tbody>
      </Table>
    </Card>
  );
}

function Table({ children }: { children: ReactNode }) {
  return (
    <Box sx={{ overflowX: "auto" }}>
      <Box
        component="table"
        sx={{
          width: "100%",
          borderCollapse: "collapse",
          fontSize: 13,
          ...NUM,
          "& th, & td": { px: 1.25, py: 0.9, textAlign: "right", whiteSpace: "nowrap" },
          "& th:first-of-type, & td:first-of-type, & .text": { textAlign: "left" },
          "& td.text": { whiteSpace: "normal" },
          "& th": { fontSize: 11, fontWeight: 600, color: "text.secondary" },
          "& tbody tr:nth-of-type(odd)": { bgcolor: "action.hover" },
          "& tr.rest td": { color: "text.secondary", fontSize: 12, textAlign: "left" },
        }}
      >
        {children}
      </Box>
    </Box>
  );
}
