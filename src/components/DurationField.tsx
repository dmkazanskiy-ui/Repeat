import { useEffect, useRef, useState } from "react";
import TextField from "@mui/material/TextField";
import type { TextFieldProps } from "@mui/material/TextField";

type Props = Omit<TextFieldProps, "value" | "onChange" | "type"> & {
  /** Длительность в секундах. */
  value: number | null;
  onChange: (sec: number | null) => void;
};

/** 2186 → «36:26», 3912 → «1:05:12». */
export function toClock(sec: number | null): string {
  if (sec == null) return "";
  const s = Math.max(0, Math.round(sec));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const ss = String(s % 60).padStart(2, "0");
  return h ? `${h}:${String(m).padStart(2, "0")}:${ss}` : `${m}:${ss}`;
}

/**
 * «36:26» → 2186 с, «1:05:12» → 3912 с. Без двоеточия — минуты: «36» → 36 мин,
 * «36,5» → 36 мин 30 с (так тоже набирают).
 */
export function parseClock(text: string): number | null {
  const t = text.trim().replace(",", ".");
  if (!t || t === ":" || t === ".") return null;
  if (t.includes(":")) {
    const parts = t.split(":").map((p) => (p === "" ? 0 : Number(p)));
    if (parts.some((p) => !Number.isFinite(p)) || parts.length > 3) return null;
    const [a, b, c] = parts.length === 3 ? parts : [0, ...parts];
    return Math.round(a * 3600 + b * 60 + (c ?? 0));
  }
  const min = Number(t);
  return Number.isFinite(min) ? Math.round(min * 60) : null;
}

/**
 * Поле времени: показывает «мм:сс» (или «ч:мм:сс»), а не дробные минуты.
 * Пока поле в фокусе, источник правды — набранный текст (как в NumberField),
 * на выходе приводим к «36:26».
 */
export default function DurationField({ value, onChange, ...rest }: Props) {
  const [text, setText] = useState(() => toClock(value));
  const focused = useRef(false);
  useEffect(() => {
    if (!focused.current) setText(toClock(value));
  }, [value]);
  return (
    <TextField
      hiddenLabel={!rest.label}
      placeholder="мм:сс"
      {...rest}
      value={text}
      slotProps={{ ...rest.slotProps, htmlInput: { inputMode: "decimal", ...(typeof rest.slotProps?.htmlInput === "object" ? rest.slotProps.htmlInput : {}) } }}
      onFocus={(e) => {
        focused.current = true;
        rest.onFocus?.(e);
      }}
      onBlur={(e) => {
        focused.current = false;
        setText(toClock(parseClock(text)));
        rest.onBlur?.(e);
      }}
      onChange={(e) => {
        // Цифры, двоеточия (не больше двух) и запятая/точка для «36,5».
        const cleaned = e.target.value.replace(/[^\d:.,]/g, "").replace(/:(?=(?:[^:]*:){2})/g, "");
        setText(cleaned);
        onChange(parseClock(cleaned));
      }}
    />
  );
}
