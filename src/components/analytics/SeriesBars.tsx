import { useState } from "react";
import { Box, Typography } from "@mui/material";
import { alpha, useTheme } from "@mui/material/styles";
import { motion, radius, tr } from "../../ui";

interface Props {
  /** Значение по корзинам (день или неделя); null — нет данных. */
  values: (number | null)[];
  /** Начала корзин, YYYY-MM-DD. */
  dates: string[];
  labelOf: (dateKey: string) => string;
  format: (v: number) => string;
  /** Подпись метрики над графиком, строчными: «сон», «дистанция». */
  label: string;
  /** Пунктирная линия-ориентир (норма, порог) и её подпись. */
  reference?: { value: number; label: string } | null;
  /** Ключ сброса выбора: смена метрики или периода. */
  resetKey: string;
  /** Цвет выбранного столбика — цвет сущности (кольца цели); по умолчанию акцент. */
  accent?: string;
}

/**
 * Столбики в стиле «Обзора»: серые, один зелёный — выбранный тапом или
 * последний с данными. Пустые корзины — низкая серая риска, а не ноль-столбик.
 */
export default function SeriesBars({ values, dates, labelOf, format, label, reference, resetKey, accent }: Props) {
  const theme = useTheme();
  const [picked, setPicked] = useState<{ key: string; i: number } | null>(null);
  const n = values.length;
  if (n === 0) return null;
  const lastIdx = values.reduce<number>((acc, v, i) => (v != null ? i : acc), -1);
  const hi = picked?.key === resetKey ? picked.i : lastIdx;
  const present = values.filter((v): v is number => v != null);
  const max = Math.max(...present, reference?.value ?? 0, 1e-9);
  const grey = alpha(theme.palette.text.primary, theme.palette.mode === "dark" ? 0.16 : 0.12);
  const showLabels = n <= 8;
  const hiValue = hi >= 0 ? values[hi] : null;
  const H = 112;

  return (
    <Box sx={{ borderRadius: radius.tile, bgcolor: "action.hover", px: 1.75, pt: 1.5, pb: 1.25 }}>
      <Box sx={{ display: "flex", alignItems: "baseline", gap: 1, mb: 1.5, minHeight: 22 }}>
        <Typography sx={{ fontSize: 15, fontWeight: 700, fontVariantNumeric: "tabular-nums" }}>
          {hiValue != null ? format(hiValue) : "—"}
        </Typography>
        {hi >= 0 && (
          <Typography variant="caption" color="text.secondary" noWrap>
            {label} · {labelOf(dates[hi])}
          </Typography>
        )}
      </Box>
      <Box sx={{ position: "relative", display: "flex", alignItems: "flex-end", gap: n > 16 ? "2px" : "6px", height: H }}>
        {reference && (
          <Box
            aria-hidden
            sx={{
              position: "absolute",
              left: 0,
              right: 0,
              bottom: `${(reference.value / max) * 100}%`,
              borderTop: `1px dashed ${alpha(theme.palette.text.primary, 0.4)}`,
              pointerEvents: "none",
            }}
          >
            <Typography sx={{ position: "absolute", right: 0, bottom: 2, fontSize: 11, color: "text.secondary" }}>
              {reference.label}
            </Typography>
          </Box>
        )}
        {values.map((v, i) => {
          const on = i === hi;
          const pct = v != null && v > 0 ? Math.max(6, (v / max) * 100) : 3;
          return (
            <Box
              key={dates[i]}
              role="button"
              tabIndex={v != null ? 0 : -1}
              aria-label={`${labelOf(dates[i])}: ${v != null ? format(v) : "—"}`}
              onClick={() => v != null && setPicked({ key: resetKey, i })}
              onKeyDown={(e) => {
                if ((e.key === "Enter" || e.key === " ") && v != null) {
                  e.preventDefault();
                  setPicked({ key: resetKey, i });
                }
              }}
              sx={{ flex: 1, height: "100%", display: "flex", alignItems: "flex-end", cursor: v != null ? "pointer" : "default" }}
            >
              <Box
                sx={{
                  width: "100%",
                  height: `${pct}%`,
                  borderRadius: n > 16 ? "3px" : "7px",
                  bgcolor: on ? (accent ?? "primary.main") : grey,
                  opacity: v != null ? 1 : 0.5,
                  transition: `${tr("height", motion.base)}, ${tr("background-color", motion.fast, "ease")}`,
                }}
              />
            </Box>
          );
        })}
      </Box>
      {showLabels ? (
        <Box sx={{ display: "flex", gap: "6px", mt: 0.75 }}>
          {dates.map((d, i) => (
            <Typography
              key={d}
              noWrap
              sx={{ flex: 1, textAlign: "center", fontSize: 11, color: i === hi ? "text.primary" : "text.secondary", fontWeight: i === hi ? 600 : 400 }}
            >
              {labelOf(d)}
            </Typography>
          ))}
        </Box>
      ) : (
        <Box sx={{ display: "flex", justifyContent: "space-between", mt: 0.75 }}>
          <Typography sx={{ fontSize: 11 }} color="text.secondary">{labelOf(dates[0])}</Typography>
          <Typography sx={{ fontSize: 11 }} color="text.secondary">{labelOf(dates[n - 1])}</Typography>
        </Box>
      )}
    </Box>
  );
}
