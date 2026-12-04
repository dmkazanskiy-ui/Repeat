"""
Утренняя сводка: каждое утро сервер сам забирает из Garmin ночной HRV, пульс
покоя и сон, кладёт их в Repeat и присылает короткое сообщение от бота.

Без ИИ: перенос цифр — детерминированная загрузка (ingestion job). Garmin не
даёт личному ключу push-уведомлений о синхронизации (они только у партнёров
Health API), поэтому «сразу после синхронизации» делаем частой лёгкой
проверкой: с 04:30 до 11:00 по местному времени (MORNING_TZ, по умолчанию
Asia/Makassar) раз в 3 минуты — два коротких запроса «есть ли сон и HRV за
эту ночь». Как только часы отдали ночь в Garmin Connect, сводка уходит в
течение ~3 минут; после отправки до завтра проверок нет.

Ключ Garmin Personal API — личный ключ владельца, лежит вне репозитория:
systemd LoadCredential (CREDENTIALS_DIRECTORY/garmin) или GARMIN_KEY_FILE.
Сводка — только для владельца (админа Repeat), чей это ключ.

Данные в приложение идут как запись «входящих» типа checkin (как от MCP):
приложение вписывает их в самочувствие, ничего не удаляя.
"""
import json
import os
import statistics
import threading
import time
import urllib.error
import urllib.parse
import urllib.request
from datetime import date, datetime, timedelta

srv = None
agent = None

GARMIN = "https://personal.connectapi.garmin.com"
TOKEN_PATH = "/personalapitoken-service/personal-api/personal-api-key/token"
TZ = os.environ.get("MORNING_TZ", "Asia/Makassar")
START_HOUR, START_MIN, END_HOUR = 4, 30, 11
POLL_S = 180
UA = "repeat-sync/1.0"

state_lock = threading.Lock()
# Импорт тренировок — один за раз: фоновый круг и «обновить» по тапу не должны
# забрать одну активность дважды.
import_lock = threading.Lock()


def bind(server_module, agent_module) -> None:
    global srv, agent
    srv, agent = server_module, agent_module


def log(step: str, detail: str = "") -> None:
    try:
        import sys

        print(json.dumps({"t": int(time.time()), "morning": step, "d": str(detail)[:160]}, ensure_ascii=False), file=sys.stderr, flush=True)
    except Exception:
        pass


# ───────────── Garmin ─────────────


def key_path():
    cred = os.environ.get("CREDENTIALS_DIRECTORY")
    if cred and os.path.exists(os.path.join(cred, "garmin")):
        return os.path.join(cred, "garmin")
    p = os.environ.get("GARMIN_KEY_FILE", "")
    return p if p and os.path.exists(p) else None


def configured() -> bool:
    return key_path() is not None


def _token_file() -> str:
    return os.path.join(srv.DATA_DIR, "garmin-token.json")


def _token(force: bool = False) -> str:
    if not force:
        try:
            with open(_token_file(), encoding="utf-8") as f:
                t = json.load(f)
            if t.get("exp", 0) > time.time():
                return t["token"]
        except (OSError, ValueError, KeyError):
            pass
    with open(key_path(), encoding="utf-8") as f:
        key = f.read().strip()
    req = urllib.request.Request(GARMIN + TOKEN_PATH, data=b"", method="POST", headers={"Authorization": f"ApiKey {key}", "User-Agent": UA})
    try:
        with urllib.request.urlopen(req, timeout=30) as r:
            text = r.read().decode().strip()
    except urllib.error.HTTPError as e:
        if e.code in (401, 403):
            raise RuntimeError("garmin_key_rejected")
        raise
    try:
        data = json.loads(text)
        tok = (data.get("access_token") or data.get("accessToken")) if isinstance(data, dict) else data
    except ValueError:
        tok = text
    tok = str(tok).strip('"')
    tmp = _token_file() + ".tmp"
    with open(tmp, "w", encoding="utf-8") as f:
        json.dump({"token": tok, "exp": time.time() + 23 * 3600}, f)
    os.replace(tmp, _token_file())
    return tok


def garmin_get(path: str, params=None):
    q = ("?" + urllib.parse.urlencode(params)) if params else ""
    for attempt in range(2):
        req = urllib.request.Request(GARMIN + path + q, headers={"Authorization": f"Bearer {_token(force=attempt == 1)}", "User-Agent": UA})
        try:
            with urllib.request.urlopen(req, timeout=60) as r:
                raw = r.read()
            return json.loads(raw) if raw else None
        except urllib.error.HTTPError as e:
            if e.code == 401 and attempt == 0:
                continue
            raise
    return None


def garmin_raw(path: str) -> bytes:
    for attempt in range(2):
        req = urllib.request.Request(GARMIN + path, headers={"Authorization": f"Bearer {_token(force=attempt == 1)}", "User-Agent": UA})
        try:
            with urllib.request.urlopen(req, timeout=90) as r:
                return r.read(9 * 1024 * 1024)
        except urllib.error.HTTPError as e:
            if e.code == 401 and attempt == 0:
                continue
            raise
    return b""


def night_ready(day: str) -> bool:
    """Лёгкая проверка: за эту ночь в Garmin уже есть сон и HRV."""
    sleep = garmin_get("/sleep-service/sleep/dailySleepSummariesByDate", {"startDate": day, "endDate": day}) or []
    if not any(s.get("calendarDate") == day and s.get("sleepTimeSeconds") for s in sleep):
        return False
    hrv = (garmin_get(f"/hrv-service/hrv/daily/{day}/{day}") or {}).get("hrvSummaries") or []
    return any(h.get("calendarDate") == day and h.get("lastNightAvg") for h in hrv)


def day_activity(d: dict) -> dict:
    """Дневная активность из сводки Garmin: шаги, расход (активные / базовые ккал),
    минуты активности. Нет поля — нет ключа (не 0)."""
    out = {}
    num = lambda v: isinstance(v, (int, float)) and not isinstance(v, bool) and v > 0
    steps = (d.get("movement") or {}).get("steps") or {}
    if num(steps.get("value")):
        out["steps"] = round(steps["value"])
        if num(steps.get("goal")):
            out["stepGoal"] = round(steps["goal"])
    cal = d.get("calories") or {}
    if num(cal.get("burnedActive")):
        out["activeKcal"] = round(cal["burnedActive"])
    if num(cal.get("burnedResting")):
        out["restingKcal"] = round(cal["burnedResting"])
    im = d.get("intensityMinutes") or {}
    minutes = (im.get("moderate") or 0) + (im.get("vigorous") or 0)
    if num(minutes):
        out["activeMin"] = round(minutes)
    return out


# Garmin отдаёт дневные ряды окнами; длинную историю берём кусками по 28 дней.
CHUNK_DAYS = 28


def collect(day: str, back: int = 30) -> dict:
    """Дни [day-back, day] → {date: {hrvMs, restingHr, sleepMin, sleepScore, bodyBattery}} + статус HRV Garmin."""
    if back > CHUNK_DAYS:
        out: dict = {}
        status: dict = {}
        end = date.fromisoformat(day)
        start = end - timedelta(days=back)
        while end >= start:
            span = min(CHUNK_DAYS - 1, (end - start).days)
            part = collect(end.isoformat(), span)
            out.update(part["days"])
            if end.isoformat() == day:
                status = part["garmin"]
            end -= timedelta(days=span + 1)
        return {"days": out, "garmin": status}
    a = (date.fromisoformat(day) - timedelta(days=back)).isoformat()
    out: dict = {}
    garmin_status = {}

    def row(d):
        return out.setdefault(d, {"date": d})

    hrv = (garmin_get(f"/hrv-service/hrv/daily/{a}/{day}") or {}).get("hrvSummaries") or []
    for h in hrv:
        if h.get("lastNightAvg"):
            row(h["calendarDate"])["hrvMs"] = h["lastNightAvg"]
        if h.get("calendarDate") == day:
            b = h.get("baseline") or {}
            garmin_status = {"status": h.get("status"), "low": b.get("balancedLow"), "high": b.get("balancedUpper")}
    for s in garmin_get("/sleep-service/sleep/dailySleepSummariesByDate", {"startDate": a, "endDate": day}) or []:
        if s.get("sleepTimeSeconds"):
            r = row(s["calendarDate"])
            r["sleepMin"] = round(s["sleepTimeSeconds"] / 60)
            score = ((s.get("sleepScores") or {}).get("overall") or {}).get("value")
            if isinstance(score, (int, float)):
                r["sleepScore"] = round(score)
    for d in (garmin_get("/usersummary-service/v2/dailysummaries", {"startDate": a, "endDate": day}) or {}).get("data") or []:
        r = row(d["calendarDate"])
        rest = (d.get("heartRate") or {}).get("restingValue")
        if rest:
            r["restingHr"] = rest
        bb = (d.get("bodyBattery") or {}).get("maxValue")
        if isinstance(bb, (int, float)) and 0 <= bb <= 100:
            r["bodyBattery"] = round(bb)
        r.update(day_activity(d))
    return {"days": out, "garmin": garmin_status}


# ───────────── Сводка ─────────────


def local_now() -> datetime:
    try:
        from zoneinfo import ZoneInfo

        return datetime.now(ZoneInfo(TZ))
    except Exception:
        return datetime.utcnow() + timedelta(hours=8)


def owner():
    return srv.META.get("admin")


def settings(uid: str) -> dict:
    st = srv.load_state(uid) or {"records": {}}
    rec = st["records"].get("settings\u0000morning")
    data = rec.get("data") if rec else None
    out = {"telegram": True, "hideNumbers": False}
    if isinstance(data, dict):
        out.update({k: bool(data[k]) for k in ("telegram", "hideNumbers") if k in data})
    return out


def plan_today(uid: str, day: str) -> list:
    st = srv.load_state(uid) or {"records": {}}
    recs = [r for r in st["records"].values() if r.get("data") is not None]
    live = {r["id"] for r in recs if r["c"] == "plans" and not r["data"].get("archivedAt")}
    cards = [r["data"] for r in recs if r["c"] == "plannedSessions" and r["data"].get("planId") in live and r["data"].get("date") == day and r["data"].get("status") != "skipped"]
    cards.sort(key=lambda c: (c.get("time") or "", c.get("id") or ""))
    return cards


def signals(days: dict, day: str, garmin: dict) -> dict:
    cur = days.get(day, {})
    past = [v for k, v in days.items() if k < day and k >= (date.fromisoformat(day) - timedelta(days=28)).isoformat()]
    hrv_vals = [v["hrvMs"] for v in past if v.get("hrvMs")]
    rhr_vals = [v["restingHr"] for v in past if v.get("restingHr")]
    hrv_base = statistics.median(hrv_vals) if len(hrv_vals) >= 5 else None
    rhr_base = statistics.median(rhr_vals) if len(rhr_vals) >= 5 else None
    hrv, rhr = cur.get("hrvMs"), cur.get("restingHr")

    def low(v):
        return v is not None and (v < hrv_base * 0.9 if hrv_base else v < 50)

    streak, d = 0, date.fromisoformat(day)
    for _ in range(7):
        if low(days.get(d.isoformat(), {}).get("hrvMs")):
            streak += 1
            d -= timedelta(days=1)
        else:
            break
    rhr_high = rhr is not None and (rhr >= rhr_base + 5 if rhr_base else rhr > 52)
    return {
        "hrv": hrv, "hrvBase": hrv_base, "rhr": rhr, "rhrBase": rhr_base,
        "sleepMin": cur.get("sleepMin"), "sleepScore": cur.get("sleepScore"), "bodyBattery": cur.get("bodyBattery"),
        "lowHrvDays": streak, "rhrHigh": rhr_high, "overreach": streak >= 2 or rhr_high,
        "garminStatus": garmin.get("status"),
    }


def _pct(v, base):
    return round((v / base - 1) * 100) if v and base else None


def message(sig: dict, cards: list, hide: bool) -> str:
    lines = []
    head = "⚠️ Организм просит день полегче" if sig["overreach"] else "☀️ Доброе утро — восстановление в норме"
    lines.append(head)
    if not hide:
        parts = []
        if sig["sleepMin"]:
            s = f"сон {sig['sleepMin'] // 60} ч {sig['sleepMin'] % 60:02d} мин"
            if sig.get("sleepScore"):
                s += f" ({sig['sleepScore']})"
            parts.append(s)
        if sig["hrv"]:
            p = _pct(sig["hrv"], sig["hrvBase"])
            parts.append(f"HRV {sig['hrv']}" + (f" ({'+' if p >= 0 else ''}{p}% к норме)" if p is not None else ""))
        if sig["rhr"]:
            d = round(sig["rhr"] - sig["rhrBase"]) if sig["rhrBase"] else None
            parts.append(f"пульс покоя {sig['rhr']}" + (f" ({'+' if d >= 0 else ''}{d})" if d is not None else ""))
        if parts:
            lines.append(" · ".join(parts))
    if cards:
        plan = ", ".join(f"{c.get('time') + ' ' if c.get('time') else ''}{c.get('title')}" for c in cards[:4])
        lines.append(f"Сегодня: {plan}")
        if sig["overreach"] and any(c.get("kind") == "strength" and c.get("status") == "planned" for c in cards):
            lines.append("Силовую лучше заменить дорожкой — кнопка на экране дня.")
    else:
        lines.append("По плану сегодня отдых.")
    return "\n".join(lines)


def caption(sig: dict, hide: bool) -> str:
    """Подпись под виджетом — она же текст в списке чатов и уведомлении."""
    head = "⚠️ Сегодня полегче" if sig["overreach"] else "☀️ Доброе утро"
    if hide or not sig.get("sleepMin"):
        return head
    s = f"сон {sig['sleepMin'] // 60}:{sig['sleepMin'] % 60:02d}"
    if sig.get("hrv"):
        s += f" · HRV {round(sig['hrv'])}"
    return f"{head} — {s}"


def run(uid: str, force: bool = False) -> dict:
    """Собрать и отправить сводку. force — отправить сейчас (кнопка «Прислать сейчас»)."""
    if not configured():
        return {"ok": False, "error": "garmin_not_configured"}
    day = local_now().date().isoformat()
    with state_lock:
        m = srv.META.setdefault("morning", {})
        rec = m.get(uid, {})
        if rec.get("date") == day and not force:
            return {"ok": True, "status": "already_sent"}
        first = not rec.get("backfilled")
    try:
        if not force and not night_ready(day):
            return {"ok": True, "status": "waiting"}
        log("night_synced", day)
        got = collect(day, 30)
    except RuntimeError as e:
        log("garmin_error", str(e))
        return {"ok": False, "error": str(e)}
    except Exception as e:  # сеть, формат
        log("garmin_error", type(e).__name__)
        return {"ok": False, "error": "garmin_unavailable"}
    days = got["days"]
    today = days.get(day, {})
    if not force and not (today.get("sleepMin") and today.get("hrvMs")):
        log("wait", "ночные данные ещё не синхронизировались")
        return {"ok": True, "status": "waiting"}
    # В приложение: в первый раз — месяц (для личной нормы), дальше — 3 дня.
    keep = sorted(days)[-31:] if first else sorted(days)[-3:]
    push = [days[k] for k in keep if len(days[k]) > 1]
    if push:
        agent.submit_checkin({"uid": uid, "scope": "write", "name": "Garmin"}, push, "Garmin")
    sig = signals(days, day, got["garmin"])
    cfg = settings(uid)
    sent = False
    if cfg["telegram"]:
        text = message(sig, plan_today(uid, day), cfg["hideNumbers"])
        # Сначала виджет «дашборд дня»; не принял Telegram — прежний текст.
        try:
            srv.widget.send_day(uid, day, sig, cfg["hideNumbers"], caption(sig, cfg["hideNumbers"]))
            sent = True
        except Exception as e:
            log("widget_error", f"{type(e).__name__}: {e}"[:120])
        if not sent:
            try:
                srv.bot_api("sendMessage", {
                    "chat_id": int(uid),
                    "text": text,
                    "reply_markup": {"inline_keyboard": [[{"text": "Открыть Repeat", "web_app": {"url": srv.APP_URL}}]]},
                })
                sent = True
            except Exception as e:
                log("telegram_error", type(e).__name__)
    with state_lock:
        # Дополняем, а не заменяем: в записи ещё виджет дня, история, шаги, VO2max.
        srv.META.setdefault("morning", {}).setdefault(uid, {}).update({"date": day, "t": int(time.time()), "backfilled": True, "sent": sent})
        srv.save_meta()
    srv.log_event("morning", uid, "sent" if sent else "saved", f"{len(push)} дн.")
    log("done", f"days={len(push)} telegram={sent} overreach={sig['overreach']}")
    return {"ok": True, "status": "sent" if sent else "saved", "summary": sig}


def notify_once(uid: str, kind: str, text: str) -> bool:
    """Служебное сообщение не чаще раза в день на вид (heartbeat)."""
    day = local_now().date().isoformat()
    with state_lock:
        rec = srv.META.setdefault("morning", {}).setdefault(uid, {})
        alerts = rec.setdefault("alerts", {})
        if alerts.get(kind) == day:
            return False
        alerts[kind] = day
        srv.save_meta()
    if not settings(uid)["telegram"]:
        return False
    try:
        srv.bot_api("sendMessage", {"chat_id": int(uid), "text": text, "reply_markup": {"inline_keyboard": [[{"text": "Открыть Repeat", "web_app": {"url": srv.APP_URL}}]]}})
        log("alert", kind)
        return True
    except Exception as e:
        log("telegram_error", type(e).__name__)
        return False


# ───────────── История сна и восстановления ─────────────
#
# Разово подтягиваем полгода сна, HRV, пульса покоя и Body Battery, чтобы
# аналитика «Сон и восстановление» и личная норма работали сразу, а не копили
# данные с нуля. Во «входящие» — пачками по 60 дней (лимит чек-ина 62), их
# приложение пишет в самочувствие без подтверждения: только дополняет поля.

HISTORY_DAYS = 180
HISTORY_BATCH = 60
# Поднять, когда в историю добавляется новое поле: подтянем ещё раз
# (2 — шаги, 3 — расход ккал и минуты активности).
HISTORY_VERSION = 3


def backfill_history(uid: str) -> dict:
    """Один раз на пользователя: история с часов за HISTORY_DAYS дней."""
    with state_lock:
        rec = srv.META.setdefault("morning", {}).setdefault(uid, {})
        if (rec.get("history") or {}).get("v", 1) >= HISTORY_VERSION:
            return {"ok": True, "status": "done_before"}
        # Не чаще раза в час: при плохом ключе или сбое не долбим Garmin каждые 3 мин.
        if time.time() - rec.get("historyTry", 0) < 3600:
            return {"ok": True, "status": "later"}
        rec["historyTry"] = int(time.time())
    day = local_now().date().isoformat()
    try:
        got = collect(day, HISTORY_DAYS)
    except Exception as e:  # сеть, ключ — попробуем в следующий раз
        log("history_error", type(e).__name__)
        return {"ok": False, "error": type(e).__name__}
    rows = [got["days"][k] for k in sorted(got["days"]) if len(got["days"][k]) > 1]
    for i in range(0, len(rows), HISTORY_BATCH):
        res = agent.submit_checkin({"uid": uid, "scope": "write", "name": "Garmin"}, rows[i : i + HISTORY_BATCH], "Garmin")
        if not res.get("ok"):  # «входящие» переполнены и т. п. — повторим позже целиком
            log("history_error", "; ".join(res.get("errors") or [])[:120])
            return {"ok": False, "error": "inbox"}
    with state_lock:
        srv.META.setdefault("morning", {}).setdefault(uid, {})["history"] = {"date": day, "days": len(rows), "v": HISTORY_VERSION}
        srv.save_meta()
    srv.log_event("morning", uid, "history", f"{len(rows)} дн.")
    log("history", f"days={len(rows)}")
    return {"ok": True, "status": "saved", "days": len(rows)}


def tick() -> None:
    uid = owner()
    if not uid or not configured():
        return
    if (srv.META.get("morning", {}).get(uid, {}).get("history") or {}).get("v", 1) < HISTORY_VERSION:
        backfill_history(uid)
    now = local_now()
    day = now.date().isoformat()
    if (now.hour, now.minute) < (START_HOUR, START_MIN):
        return
    sent_today = srv.META.get("morning", {}).get(uid, {}).get("date") == day
    if now.hour >= END_HOUR:
        # Окно закрылось, а ночи так и нет — одна строка вместо тишины.
        if not sent_today and now.hour < END_HOUR + 2:
            notify_once(uid, "missing", "Часы не отдали ночь в Garmin Connect — утренней сводки сегодня не будет. Открой Garmin Connect на телефоне, чтобы синхронизировать.")
        return
    res = run(uid)
    if res.get("error") == "garmin_key_rejected":
        notify_once(uid, "key", "Garmin отклонил ключ — утренняя сводка не работает. Создай новый ключ в Garmin Connect и пришли его, я положу на сервер.")


def loop() -> None:
    time.sleep(30)
    while True:
        try:
            tick()
        except Exception as e:
            log("tick_error", type(e).__name__)
        time.sleep(POLL_S)


# ───────────── Автоимпорт тренировок Garmin ─────────────
#
# Раз в 5 минут смотрим новые активности в Garmin за последние 3 дня, скачиваем
# FIT, раскладываем подробности (details.py) и кладём тренировку во «входящие»
# (тип workout, с source=garmin и сводкой). Приложение не создаст дубль: та же
# активность по source+ID — пропуск, похожая тренировка того же вида в пределах
# 15 минут — дополнение, а не новая. Импортированные ID помним в meta.json.

IMPORT_POLL_S = 180
OUTBOX_TRIES = 6
IMPORT_DAYS = 3


def _kind(type_key: str, act=None):
    k = (type_key or "").lower()
    # Ходьба на дорожке на часах часто пишется обычной «Ходьбой» (не «в
    # помещении»): без GPS-координат считаем её дорожкой, с маршрутом — прогулкой.
    no_gps = act is not None and act.get("startLatitude") is None and not act.get("hasPolyline")
    if "run" in k and ("treadmill" in k or "indoor" in k):
        return {"kind": "cardio", "cardioKind": "treadmill_run"}
    if "run" in k:
        return {"kind": "cardio", "cardioKind": "run"}
    if "cycl" in k or "bik" in k or "ride" in k:
        return {"kind": "cardio", "cardioKind": "bike"}
    if "swim" in k:
        return {"kind": "cardio", "cardioKind": "swim"}
    if k in ("treadmill_walking", "indoor_walking"):
        return {"kind": "cardio", "cardioKind": "treadmill"}
    if "elliptical" in k:
        return {"kind": "cardio", "cardioKind": "elliptical"}
    if "stair" in k:
        return {"kind": "cardio", "cardioKind": "stairs"}
    if "strength" in k:
        return {"kind": "strength"}
    if "yoga" in k:
        return {"kind": "mobility", "mobilityKind": "yoga"}
    if "breath" in k:
        return {"kind": "mobility", "mobilityKind": "breathing"}
    if "walk" in k or "hik" in k:
        # Уличной ходьбы среди видов нет — свой вид «Прогулка» (дорожка — отдельно).
        if "hik" in k:
            return {"kind": "cardio", "cardioKind": "Поход"}
        return {"kind": "cardio", "cardioKind": "treadmill" if ("indoor" in k or no_gps) else "Прогулка"}
    return {"kind": "cardio", "cardioKind": None}


# Поля сводки Garmin (activitylist) → поля документа подробностей.
_API_FIELDS = {
    "aerobicTrainingEffect": "aerobicTE", "anaerobicTrainingEffect": "anaerobicTE", "activityTrainingLoad": "trainingLoad",
    "trainingEffectLabel": "trainingFocus", "aerobicTrainingEffectMessage": "aerobicTEMessage",
    "anaerobicTrainingEffectMessage": "anaerobicTEMessage", "normPower": "normPower", "avgPower": "avgPower", "maxPower": "maxPower",
    "differenceBodyBattery": "bodyBatteryDelta", "waterEstimated": "sweatMl", "moderateIntensityMinutes": "moderateMin",
    "vigorousIntensityMinutes": "vigorousMin", "avgRespirationRate": "avgRespiration", "avgStress": "avgStress", "steps": "steps",
    "vO2MaxValue": "vo2max", "totalSets": "totalSets", "totalReps": "totalReps", "averageSwolf": "swolf", "activeLengths": "activeLengths",
    "strokes": "strokes", "minTemperature": "minTempC", "maxTemperature": "maxTempC", "elevationGain": "ascentM", "elevationLoss": "descentM",
    "minElevation": "minAltM", "maxElevation": "maxAltM", "avgGroundContactTime": "avgStanceTimeMs", "avgVerticalRatio": "avgVerticalRatio",
    "avgVerticalOscillation": "avgVerticalOscillationCm", "maxHR": "maxHr", "averageHR": "avgHr", "calories": "calories",
    "fastestSplit_1000": "bestKmSec", "fastestSplit_5000": "best5kSec", "fastestSplit_1609": "bestMileSec",
}


def api_summary(act: dict) -> dict:
    out = {}
    for src, dst in _API_FIELDS.items():
        v = act.get(src)
        if isinstance(v, (int, float, str)) and not isinstance(v, bool):
            out[dst] = round(v, 2) if isinstance(v, float) else v
    if isinstance(act.get("avgStrideLength"), (int, float)):
        out["avgStrideM"] = round(act["avgStrideLength"] / 100, 2)  # Garmin — в см
    if isinstance(act.get("poolLength"), (int, float)):
        out["poolLengthM"] = act["poolLength"] / 100 if act.get("unitOfPoolLength", {}).get("unitKey") == "centimeter" else act["poolLength"]
    if isinstance(act.get("avgGradeAdjustedSpeed"), (int, float)) and act["avgGradeAdjustedSpeed"] > 0.3:
        out["gapSec"] = round(1000 / act["avgGradeAdjustedSpeed"], 1)  # темп с поправкой на рельеф, с/км
    for k in ("averageRunningCadenceInStepsPerMinute", "averageBikingCadenceInRevPerMinute", "averageSwimCadenceInStrokesPerMinute"):
        if isinstance(act.get(k), (int, float)):
            out["avgCadence"] = round(act[k], 1)
    # Самооценка на часах после активности: Garmin хранит RPE ×10 (10…100).
    rpe = act.get("directWorkoutRpe")
    if isinstance(rpe, (int, float)) and not isinstance(rpe, bool) and 10 <= rpe <= 100:
        out["rpe"] = round(rpe / 10)
    for k in ("maxRunningCadenceInStepsPerMinute", "maxBikingCadenceInRevPerMinute", "maxSwimCadenceInStrokesPerMinute"):
        if isinstance(act.get(k), (int, float)):
            out["maxCadence"] = round(act[k], 1)
    return out


def api_strength(act: dict) -> list:
    out = []
    for g in act.get("summarizedExerciseSets") or []:
        if not isinstance(g, dict):
            continue
        row = {"category": g.get("category"), "sets": g.get("sets"), "reps": g.get("reps")}
        if g.get("subCategory"):
            row["subCategory"] = g["subCategory"]
        if isinstance(g.get("maxWeight"), (int, float)) and g["maxWeight"] > 0:
            row["maxWeightKg"] = round(g["maxWeight"] / 1000, 1)  # Garmin — в граммах
        if isinstance(g.get("duration"), (int, float)):
            row["durationSec"] = round(g["duration"] / 1000)
        out.append(row)
    return out


def import_new(uid: str) -> dict:
    day = local_now().date()
    a = (day - timedelta(days=IMPORT_DAYS)).isoformat()
    with state_lock:
        st = srv.META.setdefault("garmin_import", {}).setdefault(uid, {"seen": []})
        seen = set(st.get("seen", []))
    acts = garmin_get("/activitylist-service/activities/search/activities", {"start": 0, "limit": 20, "startDate": a, "endDate": day.isoformat()})
    acts = acts if isinstance(acts, list) else (acts or {}).get("activityList") or []
    added = []
    fresh: list = []
    by_date: dict = {}
    for act in sorted(acts, key=lambda x: x.get("startTimeLocal") or ""):
        aid = str(act.get("activityId") or "")
        if not aid or aid in seen:
            continue
        kind = _kind((act.get("activityType") or {}).get("typeKey"), act)
        name = (act.get("activityName") or "").strip()[:80] or None
        # Подробности: FIT (графики, маршрут, круги, бассейны, подходы) + сводка
        # Garmin (эффект, нагрузка, Body Battery, лучшие отрезки…). Без FIT — только сводка.
        args = {"source": "garmin", "externalActivityId": aid, "sportType": (act.get("activityType") or {}).get("typeKey"),
                "summary": api_summary(act), "strength": api_strength(act)}
        try:
            import base64

            args["fitBase64"] = base64.b64encode(garmin_raw(f"/download-service/files/activity/{aid}")).decode()
        except Exception as e:
            log("garmin_fit_error", type(e).__name__)
        res = {"ok": False}
        try:
            res = srv.details.enrich({"uid": uid, "scope": "write", "name": "Garmin"}, args, with_inbox=False)
        except Exception as e:
            log("garmin_detail_error", type(e).__name__)
        summary = dict(res.get("summary") or {}) if res.get("ok") else {}
        for k, src in (("distanceM", "distance"), ("elapsedSec", "duration"), ("movingSec", "movingDuration"), ("avgHr", "averageHR"),
                       ("maxHr", "maxHR"), ("calories", "calories"), ("ascentM", "elevationGain")):
            if summary.get(k) is None and isinstance(act.get(src), (int, float)):
                summary[k] = act[src]
        start_local = act.get("startTimeLocal") or ""
        date = start_local[:10] or day.isoformat()
        time_hm = start_local[11:16] or None
        timer = summary.get("timerSec") or summary.get("movingSec") or summary.get("elapsedSec")
        w = {
            "date": date,
            "time": time_hm,
            "kind": kind["kind"],
            "title": name,
            "done": True,
            "durationMin": round(timer / 60, 2) if timer else None,
            "source": {"provider": "garmin", "externalId": aid, "detail": res.get("level") if res.get("ok") else "summary"},
            "summary": {k: v for k, v in summary.items() if not isinstance(v, (dict, list))},
        }
        if kind.get("cardioKind"):
            w["cardioKind"] = kind["cardioKind"]
        if kind.get("mobilityKind"):
            w["mobilityKind"] = kind["mobilityKind"]
        if summary.get("distanceM"):
            w["distanceKm"] = round(summary["distanceM"] / 1000, 3)
        if summary.get("avgHr"):
            w["avgHr"] = summary["avgHr"]
        if summary.get("calories"):
            w["calories"] = summary["calories"]
        if isinstance(summary.get("rpe"), (int, float)) and 1 <= summary["rpe"] <= 10:
            w["rpe"] = round(summary["rpe"])
        by_date.setdefault(date, []).append((aid, w))
    # Одна пачка на день: приложение сопоставит все тренировки дня с дневником
    # сразу (две пробежки на часах при одной в дневнике — пара по времени + новая).
    for date, items in sorted(by_date.items()):
        doc = {"format": "repeat-workout", "version": 1, "workouts": [w for _, w in items]}
        ids = [aid for aid, _ in items]
        r = agent.submit({"uid": uid, "scope": "write", "name": "Garmin"}, "workout", doc, None, "garmin-" + "-".join(ids))
        if r.get("ok"):
            added.extend(ids)
            seen.update(ids)
            fresh.extend(w for _, w in items)
    with state_lock:
        st = srv.META.setdefault("garmin_import", {}).setdefault(uid, {"seen": []})
        st["seen"] = (st.get("seen", []) + [x for x in added if x not in st.get("seen", [])])[-500:]
        # Исходящая очередь (transactional outbox): сообщение кладём вместе с
        # отметкой «видели», отправляет flush_outbox — с повтором при сбое
        # Telegram и ровно одно на тренировку.
        today = local_now().date().isoformat()
        st["today"] = [x for x in st.get("today") or [] if x.get("date") == today] + [
            {"aid": str(w["source"]["externalId"]), "date": w["date"], "time": w.get("time"), "kind": w["kind"], "cardioKind": w.get("cardioKind"),
             "mobilityKind": w.get("mobilityKind"), "title": w.get("title"), "min": round(w["durationMin"]) if w.get("durationMin") else None}
            for w in fresh if w["date"] == today]
        if fresh and import_settings(uid).get("notify", True):
            box = st.setdefault("outbox", [])
            # По виджету на тренировку; текст — подпись и запасной вариант.
            for w in fresh:
                aid = str(w["source"]["externalId"])
                item = {"id": aid, "text": workout_message([w]), "caption": f"Тренировка записалась: {workout_line(w)}", "open": f"garmin:{aid}", "tries": 0}
                try:
                    item["widget"] = srv.widget.workout_data(w, srv.details.load(uid, "garmin", aid), _praise(w))
                except Exception as e:
                    log("widget_error", type(e).__name__)
                box.append(item)
            st["outbox"] = box[-20:]
        srv.save_meta()
    if added:
        log("garmin_import", f"{len(added)}")
        flush_outbox(uid)
    return {"ok": True, "added": added}


# ───────────── Сообщение «тренировка записалась» ─────────────

_KIND_RU = {"strength": "Силовая", "mobility": "Йога и растяжка", "recovery": "Восстановление"}
_CARDIO_RU = {"run": "Бег", "treadmill_run": "Бег на дорожке", "bike": "Велосипед", "swim": "Плавание", "treadmill": "Ходьба на дорожке", "elliptical": "Эллипс", "stairs": "Лестница", "Прогулка": "Прогулка", "Поход": "Поход"}


def _dur(sec) -> str:
    m = round(sec / 60)
    return f"{m // 60} ч {m % 60:02d} мин" if m >= 60 else f"{m} мин"


def _praise(w: dict) -> str:
    sm = w.get("summary") or {}
    te = sm.get("aerobicTE")
    sec = sm.get("timerSec") or sm.get("movingSec") or sm.get("elapsedSec") or 0
    if isinstance(te, (int, float)) and te >= 4:
        return "Мощная тренировка — дай телу восстановиться, завтра полегче."
    if sec >= 90 * 60:
        return "Длинная работа — отличный вклад в выносливость."
    if w.get("kind") == "strength":
        return "Хорошая силовая — подходы допиши в приложении, если нужно."
    if w.get("kind") in ("mobility", "recovery"):
        return "Хорошо для восстановления."
    phrases = ["Отличная тренировка!", "Хорошая работа!", "Так держать!", "Ещё один кирпичик в форму."]
    return phrases[int(str((w.get("source") or {}).get("externalId") or 0)[-2:] or 0) % len(phrases)]


def workout_line(w: dict) -> str:
    sm = w.get("summary") or {}
    name = w.get("title") or _CARDIO_RU.get(w.get("cardioKind") or "") or _KIND_RU.get(w.get("kind"), "Тренировка")
    parts = []
    sec = sm.get("timerSec") or sm.get("movingSec") or sm.get("elapsedSec")
    if sec:
        parts.append(_dur(sec))
    if w.get("distanceKm"):
        parts.append(f"{w['distanceKm']:.1f} км".replace(".", ","))
    if w.get("avgHr"):
        parts.append(f"пульс {round(w['avgHr'])}")
    if w.get("calories"):
        parts.append(f"{round(w['calories'])} ккал")
    return f"{name}" + (f" · {' · '.join(parts)}" if parts else "")


def workout_message(ws: list) -> str:
    if len(ws) == 1:
        return f"Тренировка записалась: {workout_line(ws[0])}\n\n{_praise(ws[0])}"
    lines = "\n".join(f"• {workout_line(w)}" for w in ws)
    return f"Записал тренировок: {len(ws)}\n{lines}\n\n{_praise(max(ws, key=lambda w: (w.get('summary') or {}).get('timerSec') or 0))}"


def flush_outbox(uid: str) -> int:
    """Отправить накопленные сообщения; неудачные — повтор на следующем круге (до OUTBOX_TRIES)."""
    with state_lock:
        box = list((srv.META.get("garmin_import", {}).get(uid) or {}).get("outbox") or [])
    if not box:
        return 0
    sent, keep = 0, []
    for m in box:
        try:
            url = srv.APP_URL + ("&" if "?" in srv.APP_URL else "?") + "open=" + urllib.parse.quote(m["open"])
            done = False
            if m.get("widget"):
                try:
                    srv.widget.send(uid, "workout", m["widget"], m.get("caption") or m["text"], "Открыть тренировку", url)
                    done = True
                except Exception as e:
                    log("widget_error", f"{type(e).__name__}: {e}"[:120])
            if not done:
                srv.bot_api("sendMessage", {"chat_id": int(uid), "text": m["text"],
                                            "reply_markup": {"inline_keyboard": [[{"text": "Открыть тренировку", "web_app": {"url": url}}]]}})
            sent += 1
        except Exception as e:
            log("workout_notify_error", type(e).__name__)
            m = {**m, "tries": m.get("tries", 0) + 1}
            if m["tries"] < OUTBOX_TRIES:
                keep.append(m)
    with state_lock:
        st = srv.META.setdefault("garmin_import", {}).setdefault(uid, {"seen": []})
        done = {m["id"] for m in box}
        # Пока отправляли, могли добавиться новые — их не теряем.
        st["outbox"] = keep + [m for m in st.get("outbox") or [] if m["id"] not in done]
        srv.save_meta()
    if sent:
        log("workout_notify", str(sent))
    return sent


# ───────────── VO2max и возраст по форме ─────────────
#
# Раз в день (после утренней сводки, когда часы уже отдали ночь): VO2max по
# бегу и велосипеду (оценка Firstbeat по ровным тренировкам с пульсом) и
# «возраст по форме». Первый раз — история за год. В приложение — чек-ином
# (поля vo2Run, vo2Bike, fitnessAge), пачками по 60 дней.

FITNESS_HISTORY_DAYS = 365


def collect_fitness(day: str, back: int) -> list:
    a = (date.fromisoformat(day) - timedelta(days=back)).isoformat()
    rows: dict = {}
    for d in garmin_get(f"/metrics-service/metrics/maxmet/daily/{a}/{day}") or []:
        for key, field in (("generic", "vo2Run"), ("cycling", "vo2Bike")):
            m = (d or {}).get(key) or {}
            v = m.get("vo2MaxPreciseValue") or m.get("vo2MaxValue")
            # generic — бег; ходьбу (sport WALKING) тоже считают по бегу Garmin.
            if isinstance(v, (int, float)) and m.get("calendarDate"):
                rows.setdefault(m["calendarDate"], {"date": m["calendarDate"]})[field] = round(v, 1)
    try:
        fa = garmin_get(f"/fitnessage-service/fitnessage/v2/{day}") or {}
        if isinstance(fa.get("fitnessAge"), (int, float)):
            r = rows.setdefault(day, {"date": day})
            r["fitnessAge"] = round(fa["fitnessAge"], 1)
            if isinstance(fa.get("achievableFitnessAge"), (int, float)):
                r["fitnessAgeTarget"] = round(fa["achievableFitnessAge"], 1)
    except Exception as e:
        log("fitnessage_error", type(e).__name__)
    return [rows[k] for k in sorted(rows)]


def fitness_tick(uid: str) -> dict:
    now = local_now()
    day = now.date().isoformat()
    if now.hour < 5:
        return {"ok": True, "status": "early"}
    with state_lock:
        rec = srv.META.setdefault("morning", {}).setdefault(uid, {})
        fit = rec.get("fitness") or {}
        if fit.get("date") == day:
            return {"ok": True, "status": "done"}
        if time.time() - fit.get("try", 0) < 3600:
            return {"ok": True, "status": "later"}
        rec["fitness"] = {**fit, "try": int(time.time())}
    back = 14 if fit.get("history") else FITNESS_HISTORY_DAYS
    try:
        rows = collect_fitness(day, back)
    except Exception as e:
        log("fitness_error", type(e).__name__)
        return {"ok": False, "error": type(e).__name__}
    for i in range(0, len(rows), HISTORY_BATCH):
        part = rows[i : i + HISTORY_BATCH]
        res = agent.put_checkin(uid, f"in_fitness_{part[0]['date']}", part, "Garmin")
        if not res.get("ok") and res.get("errors") != ["нет данных"]:
            log("fitness_error", "; ".join(res.get("errors") or [])[:120])
            return {"ok": False, "error": "inbox"}
    with state_lock:
        srv.META.setdefault("morning", {}).setdefault(uid, {})["fitness"] = {"date": day, "history": True, "days": len(rows)}
        srv.save_meta()
    log("fitness", f"days={len(rows)}")
    return {"ok": True, "status": "saved", "days": len(rows)}


# Разово дописать к уже импортированным тренировкам сводку Garmin (эффект,
# Body Battery, лучшие отрезки) и подходы/бассейны из FIT — у старых их нет.
DETAIL_REFRESH_V = 1
REFRESH_DAYS = 180


def refresh_details(uid: str) -> dict:
    with state_lock:
        st = srv.META.setdefault("garmin_import", {}).setdefault(uid, {"seen": []})
        if st.get("detailV") == DETAIL_REFRESH_V:
            return {"ok": True, "status": "done"}
    day = local_now().date()
    a = (day - timedelta(days=REFRESH_DAYS)).isoformat()
    acts = garmin_get("/activitylist-service/activities/search/activities", {"start": 0, "limit": 200, "startDate": a, "endDate": day.isoformat()})
    acts = acts if isinstance(acts, list) else (acts or {}).get("activityList") or []
    n = 0
    for act in acts:
        aid = str(act.get("activityId") or "")
        if not aid or not srv.details.load(uid, "garmin", aid):
            continue
        tk = (act.get("activityType") or {}).get("typeKey") or ""
        args = {"source": "garmin", "externalActivityId": aid, "sportType": tk, "summary": api_summary(act), "strength": api_strength(act)}
        if "swim" in tk or "strength" in tk:
            try:
                import base64

                args["fitBase64"] = base64.b64encode(garmin_raw(f"/download-service/files/activity/{aid}")).decode()
            except Exception as e:
                log("garmin_fit_error", type(e).__name__)
        try:
            if srv.details.enrich({"uid": uid, "scope": "write", "name": "Garmin"}, args, with_inbox=False).get("ok"):
                n += 1
        except Exception as e:
            log("garmin_detail_error", type(e).__name__)
    with state_lock:
        srv.META.setdefault("garmin_import", {}).setdefault(uid, {"seen": []})["detailV"] = DETAIL_REFRESH_V
        srv.save_meta()
    log("garmin_refresh", str(n))
    return {"ok": True, "status": "refreshed", "count": n}


def import_settings(uid: str) -> dict:
    st = srv.load_state(uid) or {"records": {}}
    rec = st["records"].get("settings\u0000watchImport")
    data = rec.get("data") if rec else None
    return {"enabled": True, **(data if isinstance(data, dict) else {})}


# ───────────── Шаги в течение дня ─────────────
#
# Раз в 5 минут — сводка Garmin за сегодня (один запрос). Если часы с прошлого
# раза синхронизировались (сдвинулся конец данных дня) и шаги изменились —
# обновляем запись дня во «входящих». У записи постоянный id на дату, поэтому
# неразобранная пачка перезаписывается, а не копится.


def steps_tick(uid: str) -> dict:
    """Шаги, расход ккал и минуты активности за сегодня — после синхронизации часов."""
    day = local_now().date().isoformat()
    data = (garmin_get("/usersummary-service/v2/dailysummaries", {"startDate": day, "endDate": day}) or {}).get("data") or []
    cur = next((d for d in data if d.get("calendarDate") == day), None)
    if not cur:
        return {"ok": True, "status": "no_data"}
    act = day_activity(cur)
    if not act:
        return {"ok": True, "status": "no_steps"}
    synced = (cur.get("wellnessChronology") or {}).get("endTimestampLocal")
    sig = json.dumps(act, sort_keys=True)
    with state_lock:
        rec = srv.META.setdefault("morning", {}).setdefault(uid, {})
        last = rec.get("steps") or {}
        if last.get("date") == day and last.get("synced") == synced and last.get("sig") == sig:
            return {"ok": True, "status": "same"}
    # syncedAt — когда часы отдали эти цифры: «по часам на 14:20» под кольцами.
    row = {"date": day, **act}
    res = agent.put_checkin(uid, f"in_steps_{day}", [row], "Garmin", synced_at=synced)
    if res.get("ok"):
        with state_lock:
            srv.META.setdefault("morning", {}).setdefault(uid, {})["steps"] = {"date": day, "synced": synced, "sig": sig, "act": act}
            srv.save_meta()
    return {"ok": bool(res.get("ok")), "status": "saved", "steps": act.get("steps")}


REFRESH_MIN_S = 20


def refresh_now(uid: str) -> dict:
    """Тап по кольцам: сразу забрать из Garmin шаги/ккал/минуты и новые тренировки,
    не дожидаясь фонового круга. Garmin знает только то, что часы уже отдали в
    Garmin Connect, поэтому отвечаем, на какое время у него данные."""
    if uid != owner() or not configured():
        return {"ok": False, "error": "unavailable"}
    with state_lock:
        rec = srv.META.setdefault("morning", {}).setdefault(uid, {})
        if time.time() - rec.get("refreshAt", 0) < REFRESH_MIN_S:
            return {"ok": True, "status": "recent", "synced": (rec.get("steps") or {}).get("synced")}
        rec["refreshAt"] = int(time.time())
    out = {"ok": True, "status": "done", "added": 0}
    try:
        out["steps"] = steps_tick(uid).get("status")
    except Exception as e:
        log("refresh_error", type(e).__name__)
        out["steps"] = "error"
    if import_settings(uid).get("enabled", True) and import_lock.acquire(blocking=False):
        try:
            out["added"] = len(import_new(uid).get("added") or [])
        except Exception as e:
            log("refresh_error", type(e).__name__)
        finally:
            import_lock.release()
    try:
        srv.widget.refresh_day(uid)
    except Exception:
        pass
    out["synced"] = (srv.META.get("morning", {}).get(uid, {}).get("steps") or {}).get("synced")
    return out


def import_loop() -> None:
    time.sleep(60)
    while True:
        try:
            uid = owner()
            if uid and configured() and import_settings(uid).get("enabled", True):
                with import_lock:
                    import_new(uid)
            if uid:
                flush_outbox(uid)
            if uid and configured():
                refresh_details(uid)
            if uid and configured():
                fitness_tick(uid)
        except Exception as e:
            log("import_error", type(e).__name__)
        try:
            uid = owner()
            if uid and configured():
                steps_tick(uid)
        except Exception as e:
            log("steps_error", type(e).__name__)
        # Виджет дня в чате: новые шаги, тренировки, отметки плана — тихой правкой.
        try:
            uid = owner()
            if uid:
                srv.widget.refresh_day(uid)
        except Exception as e:
            log("widget_error", type(e).__name__)
        time.sleep(IMPORT_POLL_S)
