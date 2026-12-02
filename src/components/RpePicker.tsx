import { Box, ButtonBase, Typography } from "@mui/material";
import { alpha, useTheme } from "@mui/material/styles";
import { L, useT } from "../lib/i18n";
import { feelLabel, rpeLabel, sessionFeel, sessionRpe } from "../lib/types";
import type { Session } from "../lib/types";
import { motion, radius, text, tr } from "../ui";

/**
 * Тяжесть тренировки по шкале RPE 1–10 (session RPE): одна шкала для зала,
 * бега и всего остального. Повторный тап снимает отметку. Старая отметка
 * «легко/средне/тяжело» показывается переведённой (3/5/8) до первой правки.
 */
export default function RpePicker({
  session,
  color,
  title,
  onChange,
}: {
  session: Session;
  color: string;
  title: string;
  onChange: (rpe: number | null) => void;
}) {
  const value = sessionRpe(session);
  return (
    <Scale
      value={value}
      legacy={session.rpe == null && value != null}
      color={color}
      title={title}
      hint={L("1 — разминка, 10 — на пределе", "1 — warm-up, 10 — all out")}
      word={rpeLabel}
      aria={L("Насколько тяжело", "How hard")}
      onChange={onChange}
    />
  );
}

/**
 * «Как ты после?» — одна шкала 1–10 вместо карты из двух осей: отвечается
 * одним касанием, пока не остыл. Старая точка на карте показывается
 * переведённой до первой правки.
 */
export function FeelPicker({ session, color, title, onChange }: { session: Session; color: string; title: string; onChange: (feel: number | null) => void }) {
  const value = sessionFeel(session);
  return (
    <Scale
      value={value}
      legacy={session.feel == null && value != null}
      color={color}
      title={title}
      hint={L("1 — выжат, 10 — полон сил", "1 — wrung out, 10 — full of energy")}
      word={feelLabel}
      aria={L("Самочувствие", "How you feel")}
      onChange={onChange}
    />
  );
}

function Scale({
  value,
  legacy,
  color,
  title,
  hint,
  word,
  aria,
  onChange,
}: {
  value: number | null;
  legacy: boolean;
  color: string;
  title: string;
  hint: string;
  word: (n: number) => string;
  aria: string;
  onChange: (v: number | null) => void;
}) {
  const t = useT();
  const theme = useTheme();
  return (
    <Box>
      <Box sx={{ display: "flex", alignItems: "baseline", justifyContent: "space-between", mb: 0.75, gap: 1 }}>
        <Typography sx={{ ...text.label }}>{title}</Typography>
        <Typography sx={{ fontSize: 12, fontWeight: 600, color: value != null ? "text.primary" : "text.secondary" }} noWrap>
          {value != null ? `${value} · ${word(value)}` : hint}
        </Typography>
      </Box>
      <Box role="radiogroup" aria-label={aria} sx={{ display: "grid", gridTemplateColumns: "repeat(10, minmax(0, 1fr))", gap: "4px" }}>
        {Array.from({ length: 10 }, (_, i) => i + 1).map((n) => {
          const active = value === n;
          const filled = value != null && n <= value;
          return (
            <ButtonBase
              key={n}
              role="radio"
              aria-checked={active}
              aria-label={`${n} — ${word(n)}`}
              onClick={() => onChange(active && !legacy ? null : n)}
              sx={{
                height: 40,
                borderRadius: radius.control,
                bgcolor: filled ? alpha(color, active ? 1 : 0.28) : "action.hover",
                color: active ? theme.palette.getContrastText(color) : "text.primary",
                fontSize: 14,
                fontWeight: 700,
                fontVariantNumeric: "tabular-nums",
                transition: tr("background-color", motion.fast, "ease"),
              }}
            >
              {n}
            </ButtonBase>
          );
        })}
      </Box>
      {legacy && (
        <Typography sx={{ fontSize: 11, color: "text.secondary", mt: 0.75 }}>
          {t("Переведено из старой отметки — поправь, если точнее.", "Converted from the old mark — adjust if you like.")}
        </Typography>
      )}
    </Box>
  );
}
