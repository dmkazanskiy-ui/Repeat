// Подсказка перегруза под дашбордом: HRV ниже нормы два дня или пульс покоя
// выше — по правилу плана силовую сегодня лучше заменить дорожкой. Сами цифры
// сна и восстановления — на странице «Сон» дашборда (DayHero).
import { Box, Button, Stack, Typography } from "@mui/material";
import { alpha, useTheme } from "@mui/material/styles";
import { radius } from "../ui";
import { CARD_IN } from "../theme";
import { signal } from "../lib/themeMode";
import { useT } from "../lib/i18n";
import type { BodySignals } from "../lib/bodySignals";
import type { PlannedSession } from "../lib/types";

const WARN = signal("#f59e0b");

export default function OverreachTip({ body, strengthCard, onSwap, onKeep }: { body: BodySignals; strengthCard: PlannedSession; onSwap: (card: PlannedSession) => void; onKeep: () => void }) {
  const t = useT();
  const theme = useTheme();
  const why = [
    body.lowHrvDays >= 2 ? t(`HRV ниже нормы ${body.lowHrvDays} дн. подряд`, `HRV below normal ${body.lowHrvDays} days in a row`) : "",
    body.rhrHigh ? t("пульс покоя выше нормы", "resting HR above normal") : "",
  ]
    .filter(Boolean)
    .join(" · ");
  return (
    <Box
      sx={{
        mb: 1.5,
        p: 2,
        borderRadius: radius.card,
        border: "1px solid",
        borderColor: "divider",
        bgcolor: "background.paper",
        backgroundImage: `radial-gradient(120% 120% at 0% 0%, ${alpha(WARN, theme.palette.mode === "light" ? 0.12 : 0.2)}, transparent 60%)`,
        animation: CARD_IN,
      }}
    >
      <Typography sx={{ fontSize: 15, fontWeight: 700, display: "flex", alignItems: "center", gap: 1 }}>
        <Box component="span" sx={{ width: 10, height: 10, borderRadius: "50%", bgcolor: WARN, flex: "none" }} />
        {t("День полегче", "Take it easier")}
      </Typography>
      <Typography variant="body2" color="text.secondary" sx={{ mt: 0.5 }}>
        {why}
        {t(`. По правилу плана «${strengthCard.title}» лучше заменить дорожкой.`, `. Per plan rule, swap "${strengthCard.title}" for the treadmill.`)}
      </Typography>
      <Stack direction="row" spacing={1} sx={{ mt: 1.5 }}>
        <Button size="small" variant="contained" onClick={() => onSwap(strengthCard)}>
          {t("Заменить на дорожку", "Swap to treadmill")}
        </Button>
        <Button size="small" color="inherit" sx={{ color: "text.secondary" }} onClick={onKeep}>
          {t("Оставить зал", "Keep gym")}
        </Button>
      </Stack>
    </Box>
  );
}
