// «Цели дня» — свои кольца Repeat: Движение (активные ккал), Шаги, Активность
// (минуты). Метафора колец Apple, но шкала своя и не зависит от часов: цифры
// идут по правилу «руками → часы → дневник» (lib/dayActivity). Под кольцами —
// сколько осталось до каждой цели (так ближе к цели и тянет дожать), откуда
// цифра и когда часы последний раз отдали данные.
import { useState } from "react";
import { Box, Button, ButtonBase, Dialog, DialogActions, DialogContent, DialogTitle, Stack, TextField, Typography } from "@mui/material";
import { alpha, useTheme } from "@mui/material/styles";
import { Card, motion, radius, tr } from "../ui";
import { L, useT } from "../lib/i18n";
import { DAY_METRICS, progress } from "../lib/dayActivity";
import type { DayActivity, DayGoals, DayMetric, ValueSource } from "../lib/dayActivity";

// Палитра проверена валидатором dataviz (тёмная и светлая темы): розовый /
// зелёный / синий различимы и при дальтонизме (без пары красный–зелёный).
export const RING_COLOR: Record<DayMetric, string> = {
  move: "#ec4899",
  steps: "#16a34a",
  active: "#3b82f6",
};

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

const SOURCE: Record<ValueSource, () => string> = {
  manual: () => L("вручную", "manual"),
  watch: () => L("часы", "watch"),
  diary: () => L("по тренировкам", "from workouts"),
};

export const fmtNum = (v: number) => Math.round(v).toLocaleString(L("ru-RU", "en-US"));

/** Концентрические дуги: снаружи внутрь — Движение, Шаги, Активность. */
export function Rings({ values, size = 104, label }: { values: Array<{ metric: DayMetric; p: number | null }>; size?: number; label?: string }) {
  const theme = useTheme();
  const summary =
    label ??
    values.map(({ metric, p }) => `${LABEL[metric]()}: ${p == null ? L("нет данных", "no data") : `${Math.round(p * 100)}%`}`).join(", ");
  const stroke = size * 0.105;
  const gap = stroke * 0.32;
  const c = size / 2;
  return (
    <Box
      component="svg"
      role="img"
      aria-label={summary}
      viewBox={`0 0 ${size} ${size}`}
      sx={{
        width: size,
        height: size,
        flexShrink: 0,
        transform: "rotate(-90deg)",
        "@media (prefers-reduced-motion: reduce)": { "& circle": { transition: "none !important" } },
      }}
    >
      {values.map(({ metric, p }, i) => {
        const r = c - stroke / 2 - i * (stroke + gap);
        const len = 2 * Math.PI * r;
        const frac = p == null ? 0 : Math.min(1, p);
        // Перевыполнение — второй круг поверх, чуть темнее: видно «больше цели», а не просто полное кольцо.
        const over = p != null && p > 1 ? Math.min(1, p - 1) : 0;
        const color = RING_COLOR[metric];
        return (
          <g key={metric}>
            <circle cx={c} cy={c} r={r} fill="none" stroke={alpha(color, theme.palette.mode === "dark" ? 0.18 : 0.2)} strokeWidth={stroke} />
            {frac > 0 && (
              <circle
                cx={c}
                cy={c}
                r={r}
                fill="none"
                stroke={color}
                strokeWidth={stroke}
                strokeLinecap="round"
                strokeDasharray={`${len * frac} ${len}`}
                style={{ transition: tr("stroke-dasharray", motion.base) }}
              />
            )}
            {over > 0 && (
              <circle
                cx={c}
                cy={c}
                r={r}
                fill="none"
                stroke={color}
                strokeWidth={stroke}
                strokeLinecap="round"
                strokeDasharray={`${len * over} ${len}`}
                style={{ filter: `drop-shadow(0 0 ${stroke * 0.25}px ${alpha("#000", 0.55)})` }}
              />
            )}
          </g>
        );
      })}
    </Box>
  );
}

function leftText(metric: DayMetric, value: number | null, goal: number): string {
  if (value == null) return L("нет данных", "no data");
  if (value >= goal) return L("цель есть ✓", "goal met ✓");
  return L(`ещё ${fmtNum(goal - value)} ${UNIT[metric]()}`, `${fmtNum(goal - value)} ${UNIT[metric]()} to go`);
}

interface Props {
  day: DayActivity;
  goals: DayGoals;
  /** Цели заданы руками (иначе — от истории). */
  customGoals: boolean;
  isToday: boolean;
  onManual: (metric: DayMetric, value: number | null) => void;
  onGoals: (next: Partial<DayGoals> | null) => void;
}

export default function DayRings({ day, goals, customGoals, isToday, onManual, onGoals }: Props) {
  const t = useT();
  const [edit, setEdit] = useState<DayMetric | null>(null);
  const [goalsOpen, setGoalsOpen] = useState(false);
  const shown = DAY_METRICS.filter((m) => m !== "steps" || day.steps.value != null);
  if (shown.every((m) => day[m].value == null) && !isToday) return null;

  const synced = day.syncedAt && isToday ? day.syncedAt.slice(11, 16) : null;

  return (
    <Card sx={{ mb: 1.5 }}>
      <Stack direction="row" spacing={1} sx={{ alignItems: "baseline", mb: 1.5 }}>
        <Typography sx={{ fontSize: 12, color: "text.secondary", flex: 1 }}>
          {t("Цели дня", "Daily goals")}
          {synced && ` · ${t("по часам на", "watch as of")} ${synced}`}
        </Typography>
        <ButtonBase
          onClick={() => setGoalsOpen(true)}
          aria-label={t("Изменить цели дня", "Edit daily goals")}
          sx={{ fontSize: 13, fontWeight: 600, color: "primary.main", borderRadius: radius.control, px: 1.25, minHeight: 32, my: -0.75, mr: -1 }}
        >
          {t("Цели", "Goals")}
        </ButtonBase>
      </Stack>
      <Stack direction="row" spacing={2} sx={{ alignItems: "center" }}>
        <Rings values={shown.map((m) => ({ metric: m, p: progress(day[m], goals[m]) }))} />
        <Stack spacing={0.75} sx={{ flex: 1, minWidth: 0 }}>
          {shown.map((m) => {
            const v = day[m];
            return (
              <ButtonBase
                key={m}
                onClick={() => setEdit(m)}
                aria-label={`${LABEL[m]()}: ${v.value != null ? fmtNum(v.value) : "—"} ${t("из", "of")} ${fmtNum(goals[m])} ${UNIT[m]()}. ${t("Поправить", "Edit")}`}
                sx={{ display: "block", textAlign: "left", borderRadius: radius.control, mx: -0.5, px: 0.5 }}
              >
                <Stack direction="row" spacing={0.75} sx={{ alignItems: "center" }}>
                  <Box sx={{ width: 8, height: 8, borderRadius: "50%", bgcolor: RING_COLOR[m], flexShrink: 0 }} />
                  <Typography sx={{ fontSize: 12, color: "text.secondary" }} noWrap>
                    {LABEL[m]()}
                    {v.source && v.source !== "watch" ? ` · ${SOURCE[v.source]()}` : ""}
                  </Typography>
                </Stack>
                <Typography sx={{ fontSize: 15, fontWeight: 700, fontVariantNumeric: "tabular-nums", lineHeight: 1.3 }} noWrap>
                  {v.value != null ? fmtNum(v.value) : "—"}
                  <Typography component="span" sx={{ fontSize: 12, fontWeight: 400, color: "text.secondary" }}>
                    {" "}/ {fmtNum(goals[m])} {UNIT[m]()}
                  </Typography>
                </Typography>
                <Typography sx={{ fontSize: 11, color: v.value != null && v.value >= goals[m] ? "primary.main" : "text.secondary", fontWeight: 600 }} noWrap>
                  {leftText(m, v.value, goals[m])}
                </Typography>
              </ButtonBase>
            );
          })}
        </Stack>
      </Stack>
      {shown.every((m) => day[m].value == null) && (
        <Typography sx={{ fontSize: 12, color: "text.secondary", mt: 1.25 }}>
          {t(
            "Кольца заполнятся с часов (Garmin) или по тренировкам дня.",
            "Rings fill from your watch (Garmin) or from today's workouts.",
          )}
        </Typography>
      )}
      {day.totalKcal != null && (
        <Typography sx={{ fontSize: 12, color: "text.secondary", mt: 1.25 }}>
          {t("Всего за сутки", "Total for the day")} {fmtNum(day.totalKcal)} {t("ккал", "kcal")} · {t("базовый обмен", "resting")} {fmtNum(day.restingKcal ?? 0)}
        </Typography>
      )}

      {edit && (
        <ManualDialog
          metric={edit}
          current={day[edit].value}
          source={day[edit].source}
          onClose={() => setEdit(null)}
          onSave={(v) => {
            onManual(edit, v);
            setEdit(null);
          }}
        />
      )}
      {goalsOpen && (
        <GoalsDialog
          goals={goals}
          custom={customGoals}
          onClose={() => setGoalsOpen(false)}
          onSave={(g) => {
            onGoals(g);
            setGoalsOpen(false);
          }}
        />
      )}
    </Card>
  );
}

function ManualDialog({
  metric,
  current,
  source,
  onClose,
  onSave,
}: {
  metric: DayMetric;
  current: number | null;
  source: ValueSource | null;
  onClose: () => void;
  onSave: (v: number | null) => void;
}) {
  const t = useT();
  const [text, setText] = useState(current != null ? String(Math.round(current)) : "");
  const n = Number(text.replace(/\s/g, "").replace(",", "."));
  const valid = text.trim() !== "" && Number.isFinite(n) && n >= 0;
  return (
    <Dialog open onClose={onClose} fullWidth maxWidth="xs">
      <DialogTitle>{LABEL[metric]()}</DialogTitle>
      <DialogContent>
        <Typography variant="body2" color="text.secondary" sx={{ mb: 1.5 }}>
          {t(
            "Поправка руками главнее часов: синхронизация её не перезапишет.",
            "A manual value overrides the watch: syncing won't overwrite it.",
          )}
        </Typography>
        <TextField
          autoFocus
          fullWidth
          label={UNIT[metric]()}
          value={text}
          onChange={(e) => setText(e.target.value)}
          slotProps={{ htmlInput: { inputMode: "numeric" } }}
        />
      </DialogContent>
      <DialogActions>
        {source === "manual" && (
          <Button onClick={() => onSave(null)} sx={{ mr: "auto" }}>
            {t("Вернуть данные часов", "Use watch data")}
          </Button>
        )}
        <Button onClick={onClose}>{t("Отмена", "Cancel")}</Button>
        <Button
          variant="contained"
          disabled={!valid}
          // То же число, что пришло с часов, — не поправка: не фиксируем его руками,
          // иначе следующая синхронизация уже не обновит цифру.
          onClick={() => (source !== "manual" && current != null && Math.round(n) === Math.round(current) ? onClose() : onSave(Math.round(n)))}
        >
          {t("Сохранить", "Save")}
        </Button>
      </DialogActions>
    </Dialog>
  );
}

function GoalsDialog({
  goals,
  custom,
  onClose,
  onSave,
}: {
  goals: DayGoals;
  custom: boolean;
  onClose: () => void;
  onSave: (g: Partial<DayGoals> | null) => void;
}) {
  const t = useT();
  const [vals, setVals] = useState<Record<DayMetric, string>>({
    move: String(goals.move),
    steps: String(goals.steps),
    active: String(goals.active),
  });
  const parsed = Object.fromEntries(
    DAY_METRICS.map((m) => [m, Number(vals[m].replace(/\s/g, ""))]),
  ) as Record<DayMetric, number>;
  const valid = DAY_METRICS.every((m) => Number.isFinite(parsed[m]) && parsed[m] > 0);
  return (
    <Dialog open onClose={onClose} fullWidth maxWidth="xs">
      <DialogTitle>{t("Цели дня", "Daily goals")}</DialogTitle>
      <DialogContent>
        <Typography variant="body2" color="text.secondary" sx={{ mb: 1.5 }}>
          {t(
            "Движение — активные калории сверх базового обмена. По умолчанию цели считаются от твоей истории.",
            "Move is active calories above resting. By default goals come from your history.",
          )}
        </Typography>
        <Stack spacing={1.5}>
          {DAY_METRICS.map((m) => (
            <TextField
              key={m}
              label={`${LABEL[m]()}, ${UNIT[m]()}`}
              value={vals[m]}
              onChange={(e) => setVals((p) => ({ ...p, [m]: e.target.value }))}
              slotProps={{ htmlInput: { inputMode: "numeric" } }}
            />
          ))}
        </Stack>
      </DialogContent>
      <DialogActions>
        {custom && (
          <Button onClick={() => onSave(null)} sx={{ mr: "auto" }}>
            {t("По истории", "From history")}
          </Button>
        )}
        <Button onClick={onClose}>{t("Отмена", "Cancel")}</Button>
        <Button variant="contained" disabled={!valid} onClick={() => onSave(parsed)}>
          {t("Сохранить", "Save")}
        </Button>
      </DialogActions>
    </Dialog>
  );
}
