import { Box, Button, Drawer, Typography } from "@mui/material";
import RpePicker from "./RpePicker";
import WorkoutPhotos from "./social/WorkoutPhotos";
import { typeColor } from "../lib/activityColors";
import { useT } from "../lib/i18n";
import { activityLabel, SESSION_LABELS, sessionDurationSec } from "../lib/types";
import type { Session } from "../lib/types";
import { radius } from "../ui";

/**
 * После «Завершить» — как в Strava: тренировка уже записана, а здесь одним
 * движением — насколько было тяжело и фото. Можно просто закрыть: всё
 * поправимо потом в «Изменить».
 */
export default function AfterWorkoutSheet({ session, onChange, onClose }: { session: Session | null; onChange: (s: Session) => void; onClose: () => void }) {
  const t = useT();
  const s = session;
  const min = s ? sessionDurationSec(s) : null;
  return (
    <Drawer
      anchor="bottom"
      open={Boolean(s)}
      onClose={onClose}
      slotProps={{ paper: { sx: { borderTopLeftRadius: 24, borderTopRightRadius: 24, maxWidth: 600, mx: "auto", px: 2, pt: 1, pb: "calc(16px + env(safe-area-inset-bottom, 0px))" } } }}
    >
      {s && (
        <Box>
          <Box sx={{ width: 36, height: 4, borderRadius: 2, bgcolor: "action.selected", mx: "auto", mb: 2 }} />
          <Typography sx={{ fontSize: 20, fontWeight: 800, lineHeight: 1.2 }}>{t("Тренировка записана", "Workout saved")}</Typography>
          <Typography variant="body2" color="text.secondary" sx={{ mb: 2.5 }}>
            {[activityLabel(s) || SESSION_LABELS[s.kind], min != null ? t(`${Math.round(min / 60)} мин`, `${Math.round(min / 60)} min`) : null].filter(Boolean).join(" · ")}
          </Typography>
          {s.kind !== "recovery" && !s.source && (
            <Box sx={{ mb: 2 }}>
              <RpePicker session={s} color={typeColor(s.kind)} onChange={(rpe) => onChange({ ...s, rpe, intensity: null })} />
            </Box>
          )}
          <WorkoutPhotos photos={s.photos ?? []} onChange={(photos) => onChange({ ...s, photos })} />
          <Button fullWidth variant="contained" onClick={onClose} sx={{ height: 52, borderRadius: radius.tile, fontSize: 16, mt: 1 }}>
            {t("Готово", "Done")}
          </Button>
        </Box>
      )}
    </Drawer>
  );
}
