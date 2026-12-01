import { Box, ButtonBase, Typography } from "@mui/material";
import { alpha, useTheme } from "@mui/material/styles";
import { L, useT } from "../lib/i18n";
import { rpeLabel, sessionRpe } from "../lib/types";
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
  const t = useT();
  const theme = useTheme();
  const value = sessionRpe(session);
  const legacy = session.rpe == null && value != null;
  return (
    <Box>
      <Box sx={{ display: "flex", alignItems: "baseline", justifyContent: "space-between", mb: 0.75, gap: 1 }}>
        <Typography sx={{ ...text.label }}>{title}</Typography>
        <Typography sx={{ fontSize: 12, fontWeight: 600, color: value != null ? "text.primary" : "text.secondary" }} noWrap>
          {value != null ? `${value} · ${rpeLabel(value)}` : t("насколько тяжело, 1–10", "how hard, 1–10")}
        </Typography>
      </Box>
      <Box role="radiogroup" aria-label={L("Тяжесть RPE", "Effort RPE")} sx={{ display: "grid", gridTemplateColumns: "repeat(10, minmax(0, 1fr))", gap: "4px" }}>
        {Array.from({ length: 10 }, (_, i) => i + 1).map((n) => {
          const active = value === n;
          const filled = value != null && n <= value;
          return (
            <ButtonBase
              key={n}
              role="radio"
              aria-checked={active}
              aria-label={`${n} — ${rpeLabel(n)}`}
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
