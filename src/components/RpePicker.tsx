import { Box, Typography } from "@mui/material";
import JellySlider from "./JellySlider";
import { L, useT } from "../lib/i18n";
import { rpeLabel, sessionRpe } from "../lib/types";
import type { Session } from "../lib/types";
import { text } from "../ui";

/** RPE 1–10 ↔ положение бегунка 0–1. */
const toPos = (r: number) => (r - 1) / 9;
const toRpe = (v: number) => Math.min(10, Math.max(1, Math.round(1 + v * 9)));

/**
 * «Насколько тяжело» — тяжесть тренировки по шкале RPE 1–10 (session RPE),
 * одна для зала, бега и всего остального. «Желейный» слайдер: тянешь каплю,
 * в ней число, на отпускании встаёт на целое. Старая отметка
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
  title?: string;
  onChange: (rpe: number) => void;
}) {
  const t = useT();
  const value = sessionRpe(session);
  const legacy = session.rpe == null && value != null;
  return (
    <Box>
      <Box sx={{ display: "flex", alignItems: "baseline", justifyContent: "space-between", gap: 1 }}>
        <Typography sx={{ ...text.label }}>{title ?? t("Насколько тяжело", "How hard")}</Typography>
        <Typography sx={{ fontSize: 12, fontWeight: 600, color: value != null ? "text.primary" : "text.secondary" }} noWrap>
          {value != null ? `${value} · ${rpeLabel(value)}` : t("потяни каплю", "drag the drop")}
        </Typography>
      </Box>
      <JellySlider
        hideLabel
        label={L("Насколько тяжело", "How hard")}
        scale={[1, 10]}
        ends={[L("разминка", "warm-up"), L("на пределе", "all out")]}
        value={value != null ? toPos(value) : null}
        onChange={(v) => {
          const r = toRpe(v);
          if (r !== session.rpe) onChange(r);
        }}
        color={color}
      />
      {legacy && (
        <Typography sx={{ fontSize: 11, color: "text.secondary" }}>
          {t("Переведено из старой отметки — поправь, если точнее.", "Converted from the old mark — adjust if you like.")}
        </Typography>
      )}
    </Box>
  );
}
