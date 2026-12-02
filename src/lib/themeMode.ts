// Светлая и тёмная тема. Режим вычисляется один раз при запуске — до того,
// как модули соберут свои цветовые константы, — поэтому смена темы
// перезапускает приложение (данные в IndexedDB, ничего не теряется).
//
// «Авто» внутри Telegram следует теме Telegram (её пользователь и считает
// системной), в браузере — prefers-color-scheme.

/** black / white — монохромные «стерильные» темы: только градации серого и один-два сигнальных цвета. */
export type ThemePref = "auto" | "light" | "dark" | "black" | "white";
export type Mode = "light" | "dark";

const KEY = "repeat_theme";

export function loadThemePref(): ThemePref {
  try {
    const v = localStorage.getItem(KEY);
    return v === "light" || v === "dark" || v === "black" || v === "white" ? v : "auto";
  } catch {
    return "auto";
  }
}

export function saveThemePref(pref: ThemePref): void {
  try {
    if (pref === "auto") localStorage.removeItem(KEY);
    else localStorage.setItem(KEY, pref);
  } catch {
    /* приватный режим — останется авто */
  }
}

export function systemMode(): Mode {
  if (typeof window === "undefined") return "dark";
  const tg = window.Telegram?.WebApp;
  if (tg?.initData && tg.colorScheme) return tg.colorScheme;
  return window.matchMedia?.("(prefers-color-scheme: light)").matches ? "light" : "dark";
}

export function resolveMode(pref: ThemePref): Mode {
  if (pref === "black") return "dark";
  if (pref === "white") return "light";
  return pref === "auto" ? systemMode() : pref;
}

/** Режим этого запуска. */
export const MODE: Mode = typeof window === "undefined" ? "dark" : resolveMode(loadThemePref());

/** Монохромная тема этого запуска (чёрная или белая). */
export const MONO: boolean = typeof window === "undefined" ? false : ["black", "white"].includes(loadThemePref());

/**
 * Неоновые акценты придуманы под тёмный фон; на белом они не читаются.
 * В светлой теме — те же оттенки, но глубже (контраст ≥ 3:1 к белому).
 */
const LIGHT: Record<string, string> = {
  "#4ade80": "#16a34a", // зелёный акцент
  "#a78bfa": "#7c3aed", // силовая
  "#f472b6": "#db2777", // кардио
  "#38bdf8": "#0284c7", // восстановление
  "#fb923c": "#ea580c", // задания
  "#f59e0b": "#d97706", // янтарь (плато, откат)
  "#f87171": "#dc2626", // ошибки
  "#2dd4bf": "#0d9488",
  "#facc15": "#ca8a04", // велосипед
  "#22d3ee": "#0891b2", // плавание
  "#94a3b3": "#64748b",
  "#94a3b8": "#64748b",
};

// ───────────── Монохром ─────────────
//
// Цвет в монохроме остаётся только сигналом: красный — ошибка/удаление,
// янтарный — «внимание» (signal()). Всё остальное — серый: светлота
// сохраняет порядок исходных тонов (светлый цвет → светлее серый), так
// соседние серии и виды всё ещё различимы; смысл держат подписи и иконки.

/** Красные — сигнал ошибки/удаления: в монохроме остаются красными. */
const RED = new Set(["#f87171", "#ef4444", "#dc2626", "#e11d48", "#fb7185"]);

function luminance(hex: string): number {
  const h = hex.replace("#", "");
  if (!/^[0-9a-f]{6}$/i.test(h)) return 0.5;
  const ch = [0, 2, 4].map((i) => {
    const c = parseInt(h.slice(i, i + 2), 16) / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * ch[0] + 0.7152 * ch[1] + 0.0722 * ch[2];
}

const grayHex = (v: number) => {
  const x = Math.round(Math.max(0, Math.min(255, v))).toString(16).padStart(2, "0");
  return `#${x}${x}${x}`;
};

/**
 * Серый для цвета: в чёрной теме — от #8c8c8c до #ededed (все ≥ 5:1 к
 * карточке #1e1e1e), в белой — от #6b6b6b до #1a1a1a (≥ 5:1 к белому).
 */
export function monoGray(hex: string): string {
  const l = Math.min(1, luminance(hex) / 0.75);
  return MODE === "light" ? grayHex(107 - l * 81) : grayHex(140 + l * 97);
}

/** n упорядоченных ступеней серого (зоны пульса, интенсивность): i = 0 — самая тихая. */
export function monoStep(i: number, n: number): string {
  const k = n <= 1 ? 1 : i / (n - 1);
  // Нижняя ступень — ≥ 3:1 к карточке (WCAG 1.4.11 для графических элементов).
  return MODE === "light" ? grayHex(145 - k * 127) : grayHex(110 + k * 132);
}

/** Цвет акцента для текущей темы. */
export function ink(hex: string): string {
  const h = hex.toLowerCase();
  if (MONO) return RED.has(h) ? (MODE === "light" ? "#dc2626" : "#f87171") : monoGray(h);
  return MODE === "light" ? (LIGHT[h] ?? hex) : hex;
}

/** Сигнальный цвет («внимание», «перегруз»): остаётся цветом и в монохроме. */
export function signal(hex: string): string {
  const h = hex.toLowerCase();
  return MODE === "light" ? (LIGHT[h] ?? hex) : hex;
}

/** Системная тема поменялась, пока приложение открыто (только для «Авто»). */
export function onSystemModeChange(cb: () => void): () => void {
  const tg = window.Telegram?.WebApp;
  const mq = window.matchMedia?.("(prefers-color-scheme: light)");
  const handler = () => cb();
  if (tg?.initData && tg.onEvent) {
    tg.onEvent("themeChanged", handler);
    return () => tg.offEvent?.("themeChanged", handler);
  }
  mq?.addEventListener?.("change", handler);
  return () => mq?.removeEventListener?.("change", handler);
}

/** Полупрозрачный акцент (подложки, свечение): зелёный, в монохроме — цвет текста темы. */
export function accentRgba(a: number): string {
  if (MONO) return MODE === "light" ? `rgba(17,17,17,${a})` : `rgba(242,242,242,${a})`;
  return `rgba(74,222,128,${a})`;
}
