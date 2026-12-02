// «Цели дня» — свои кольца Repeat: Движение (активные ккал), Шаги, Активность
// (минуты). Метафора колец Apple, но шкала своя и не зависит от часов: цифры
// идут по правилу «руками → часы → дневник» (lib/dayActivity). Сами кольца —
// на странице «День» дашборда (DayHero); здесь Rings, цвета и настройка целей
// с поправкой руками для Профиля.
import { useState } from "react";
import { Box, Button, ButtonBase, Dialog, DialogActions, DialogContent, DialogTitle, Stack, TextField, Typography } from "@mui/material";
import { alpha, useTheme } from "@mui/material/styles";
import { Card, motion, radius, tr } from "../ui";
import { L, useT } from "../lib/i18n";
import { MODE, MONO } from "../lib/themeMode";
import { DAY_METRICS, progress } from "../lib/dayActivity";
import type { DayActivity, DayGoals, DayMetric, ValueSource } from "../lib/dayActivity";

// Палитра проверена валидатором dataviz (тёмная и светлая темы): розовый /
// зелёный / синий различимы и при дальтонизме (без пары красный–зелёный).
// Монохром: три ступени серого от внешнего кольца к внутреннему (≥ 3:1 к
// карточке), различаются порядком и подписями.
export const RING_COLOR: Record<DayMetric, string> = MONO
  ? MODE === "light"
    ? { move: "#111111", steps: "#5c5c5c", active: "#8f8f8f" }
    : { move: "#f2f2f2", steps: "#ababab", active: "#7a7a7a" }
  : {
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

interface Props {
  /** Цифры сегодняшнего дня — для поправки руками. */
  day: DayActivity;
  goals: DayGoals;
  /** Цели заданы руками (иначе — от истории). */
  customGoals: boolean;
  onManual: (metric: DayMetric, value: number | null) => void;
  onGoals: (next: Partial<DayGoals> | null) => void;
}

/**
 * «Цели дня» в Профиле: сами кольца живут на странице «День» дашборда
 * (DayHero), а здесь — цели и поправка сегодняшних цифр руками. На дашборде
 * тапов нет: он листается, и тап не должен спорить со свайпом.
 */
export default function DayGoalsSettings({ day, goals, customGoals, onManual, onGoals }: Props) {
  const t = useT();
  const [edit, setEdit] = useState<DayMetric | null>(null);
  const [goalsOpen, setGoalsOpen] = useState(false);
  return (
    <Card sx={{ mb: 1.5 }}>
      <ButtonBase
        onClick={() => setGoalsOpen(true)}
        aria-label={t("Изменить цели дня", "Edit daily goals")}
        sx={{ display: "flex", width: "100%", alignItems: "center", gap: 1.5, textAlign: "left", borderRadius: radius.control }}
      >
        <Rings size={40} values={DAY_METRICS.map((m) => ({ metric: m, p: progress(day[m], goals[m]) }))} />
        <Box sx={{ flex: 1, minWidth: 0 }}>
          <Typography variant="subtitle2" sx={{ fontWeight: 700 }}>
            {t("Цели дня", "Daily goals")}
          </Typography>
          <Typography variant="caption" color="text.secondary" noWrap sx={{ display: "block", fontVariantNumeric: "tabular-nums" }}>
            {DAY_METRICS.map((m) => `${fmtNum(goals[m])} ${UNIT[m]()}`).join(" · ")}
            {customGoals ? "" : ` · ${t("по истории", "from history")}`}
          </Typography>
        </Box>
        <Typography sx={{ fontSize: 13, fontWeight: 600, color: "primary.main" }}>{t("Изменить", "Edit")}</Typography>
      </ButtonBase>
      <Typography sx={{ fontSize: 12, color: "text.secondary", mt: 1.5, mb: 0.75 }}>
        {t("Поправить сегодня (главнее часов)", "Fix today's numbers (overrides watch)")}
      </Typography>
      <Box sx={{ display: "grid", gridTemplateColumns: "repeat(3, minmax(0, 1fr))", gap: 1 }}>
        {DAY_METRICS.map((m) => (
          <ButtonBase
            key={m}
            onClick={() => setEdit(m)}
            aria-label={`${LABEL[m]()}: ${day[m].value != null ? fmtNum(day[m].value!) : "—"}. ${t("Поправить", "Edit")}`}
            sx={{ display: "block", textAlign: "left", p: 1.25, borderRadius: radius.tile, bgcolor: "action.hover", minWidth: 0 }}
          >
            <Stack direction="row" spacing={0.75} sx={{ alignItems: "center" }}>
              <Box sx={{ width: 8, height: 8, borderRadius: "50%", bgcolor: RING_COLOR[m], flexShrink: 0 }} />
              <Typography sx={{ fontSize: 12, color: "text.secondary" }} noWrap>
                {m === "active" ? L("Активность", "Active") : LABEL[m]()}
              </Typography>
            </Stack>
            <Typography sx={{ fontSize: 15, fontWeight: 700, fontVariantNumeric: "tabular-nums", mt: 0.25 }} noWrap>
              {day[m].value != null ? fmtNum(day[m].value!) : "—"}
              {day[m].source === "manual" && (
                <Typography component="span" sx={{ fontSize: 11, fontWeight: 500, color: "text.secondary" }}>
                  {" "}
                  {SOURCE.manual()}
                </Typography>
              )}
            </Typography>
          </ButtonBase>
        ))}
      </Box>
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
