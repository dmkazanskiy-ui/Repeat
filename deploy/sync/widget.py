"""
Виджеты Telegram (Bot API 10.4): утренняя сводка и тренировка — не текстом,
а маленьким интерфейсом Repeat прямо в чате с ботом.

Виджет — неизменный HTML (widgets/*.html, до 4 КБ после сжатия) плюс
состояние чата (chat_data, до 1024 байт JSON), которое пишет только бот.
Утренний виджет — «дашборд дня»: кольца (движение, шаги, активность),
восстановление и план. Пока день не кончился, сервер тихо обновляет его
состояние (editMessageWidgetData: без уведомления и пометки «изменено»), когда
часы отдали новые шаги или записалась тренировка.

Если Telegram не принял виджет (старый API, ошибка) — шлём прежний текст,
чтобы сводка не пропала.
"""
import json
import os
import statistics
import time
import urllib.error
from datetime import date, timedelta

srv = None
morning = None

DIR = os.path.join(os.path.dirname(os.path.abspath(__file__)), "widgets")
MAX_DATA = 1024
_html: dict = {}


def bind(server_module, morning_module) -> None:
    global srv, morning
    srv, morning = server_module, morning_module


def html(name: str) -> str:
    """Шаблон без отступов и пустых строк (переводы строк сохраняем — JS на них полагается)."""
    if name not in _html:
        with open(os.path.join(DIR, name + ".html"), encoding="utf-8") as f:
            _html[name] = "\n".join(s.strip() for s in f.read().splitlines() if s.strip())
    return _html[name]


def pack(data: dict) -> str:
    return json.dumps(data, ensure_ascii=False, separators=(",", ":"))


def fit(data: dict, trims: list) -> str:
    """JSON состояния не длиннее 1024 байт: по очереди срезаем необязательное."""
    s = pack(data)
    for trim in trims:
        if len(s.encode()) <= MAX_DATA:
            break
        trim(data)
        s = pack(data)
    if len(s.encode()) > MAX_DATA:
        raise ValueError("widget data too large")
    return s


# Telegram с 13.11.2026 отвечает обычным ботам INPUT_MEDIA_WIDGET_NOT_ALLOWED даже в личке
# (tdlib/telegram-bot-api#947). Тогда сутки не пробуем — сразу текст — и проверяем снова.
RETRY_S = 24 * 3600


def available() -> bool:
    return srv.META.get("widgetsOffUntil", 0) <= time.time()


def send(uid: str, name: str, data: str, caption: str, button: str, url: str) -> int:
    if not available():
        raise RuntimeError("widgets_off")
    try:
        return _send(uid, name, data, caption, button, url)
    except urllib.error.HTTPError as e:
        try:
            why = json.loads(e.read() or b"{}").get("description") or str(e.code)
        except Exception:
            why = str(e.code)
        if "WIDGET_NOT_ALLOWED" in why:
            srv.META["widgetsOffUntil"] = int(time.time()) + RETRY_S
            srv.save_meta()
        raise RuntimeError(why) from None


def _send(uid: str, name: str, data: str, caption: str, button: str, url: str) -> int:
    res = srv.bot_api("sendWidget", {
        "chat_id": int(uid),
        "html": html(name),
        "chat_data": data,
        "caption": caption[:1024],
        "reply_markup": {"inline_keyboard": [[{"text": button, "web_app": {"url": url}}]]},
    }, timeout=15)
    return int((res or {}).get("message_id") or 0)


def edit(uid: str, mid: int, data: str) -> None:
    srv.bot_api("editMessageWidgetData", {"chat_id": int(uid), "message_id": mid, "chat_data": data})


# ───────────── Дашборд дня ─────────────

_CARDIO = {"run": "Бег", "treadmill_run": "Бег на дорожке", "bike": "Велосипед", "swim": "Плавание", "treadmill": "Ходьба на дорожке",
           "elliptical": "Эллипс", "stairs": "Ступеньки", "hiit": "HIIT"}
_MOBILITY = {"yoga": "Йога", "lfk": "ЛФК", "stretching": "Стретчинг", "meditation": "Медитация", "breathing": "Дыхание", "foam_rolling": "Массажный ролл"}
_RECOVERY = {"full_rest": "День отдыха", "sauna": "Сауна", "banya": "Баня", "steam": "Хаммам", "hot_bath": "Горячая ванна", "cold_plunge": "Холодная купель",
             "ice_bath": "Ледяная ванна", "cold_shower": "Холодный душ", "contrast": "Контраст", "massage": "Массаж"}
_KIND = {"strength": "Силовая", "cardio": "Кардио", "mobility": "Мобилити", "recovery": "Восстановление", "wod": "Задание"}


def kind_label(x: dict) -> str:
    """Вид словами, как в карточках приложения: «Бег», «Йога», «Сауна»."""
    if x.get("customKind"):
        return str(x["customKind"])
    if x.get("kind") == "cardio" and x.get("cardioKind") in _CARDIO:
        return _CARDIO[x["cardioKind"]]
    if x.get("kind") == "mobility" and x.get("mobilityKind") in _MOBILITY:
        return _MOBILITY[x["mobilityKind"]]
    rt = x.get("recoveryType") or (x.get("recovery") or {}).get("type")
    if x.get("kind") == "recovery" and rt in _RECOVERY:
        return _RECOVERY[rt]
    return _KIND.get(x.get("kind"), "Тренировка")


def _title(x: dict) -> str:
    k = kind_label(x)
    t = (x.get("title") or "").strip()
    return (f"{k} · {t}" if t and t.lower() != k.lower() and k.lower() not in t.lower() else (t or k))[:40]


def _num(v):
    return v if isinstance(v, (int, float)) and not isinstance(v, bool) and v >= 0 else None


def _round_to(v: float, step: int) -> int:
    return max(step, round(v / step) * step)


def goals(recs: list, saved, act: dict, day: str) -> list:
    """Цели колец, как в приложении (dayActivity.defaultGoals + свои)."""
    frm = (date.fromisoformat(day) - timedelta(days=28)).isoformat()
    rec = [r for r in recs if isinstance(r.get("date"), str)]
    past = [r["activeKcal"] for r in rec if frm <= r["date"] < day and _num(r.get("activeKcal")) is not None]
    move = _round_to(statistics.median(past) * 1.1, 50) if len(past) >= 7 else 500
    step_goal = act.get("stepGoal") or next((r["stepGoal"] for r in sorted(rec, key=lambda r: r["date"], reverse=True) if _num(r.get("stepGoal"))), None) or 10000
    saved = saved if isinstance(saved, dict) else {}
    pick = lambda k, d: saved[k] if _num(saved.get(k)) and saved[k] > 0 else d
    return [pick("move", move), pick("steps", step_goal), pick("active", 30)]


def items(uid: str, day: str) -> list:
    """«Сегодня»: план, тренировки дневника и записанные с часов — [название, мин, сделано, время]."""
    st = srv.load_state(uid) or {"records": {}}
    cards = morning.plan_today(uid, day)
    sessions = [r["data"] for r in st["records"].values()
                if r.get("c") == "sessions" and isinstance(r.get("data"), dict) and r["data"].get("date") == day]
    out, used = [], set()
    linked = {s.get("plannedSessionId") for s in sessions if s.get("plannedSessionId")}
    seen_ext = {str((s.get("source") or {}).get("externalId")) for s in sessions if (s.get("source") or {}).get("externalId")}
    # Тренировки с часов, которые приложение ещё не разобрало.
    imported = [w for w in (srv.META.get("garmin_import", {}).get(uid) or {}).get("today") or [] if w.get("date") == day and str(w.get("aid")) not in seen_ext]
    for c in cards:
        done = c.get("status") == "done" or c.get("id") in linked
        if not done:
            # Карточка того же вида, что записали часы, — считаем сделанной.
            m = next((w for w in imported if w["aid"] not in used and w.get("kind") == c.get("kind") and (w.get("cardioKind") or None) == (c.get("cardioKind") or None)), None)
            if m:
                used.add(m["aid"])
                done = True
        mins = c.get("durationMin")
        out.append([_title(c), mins, 1 if done else 0, c.get("time") or ""])
    for s in sessions:
        if s.get("plannedSessionId") in {c.get("id") for c in cards}:
            continue
        sec = None
        if s.get("startedAt") and s.get("endedAt"):
            try:
                from datetime import datetime
                sec = (datetime.fromisoformat(s["endedAt"].replace("Z", "+00:00")) - datetime.fromisoformat(s["startedAt"].replace("Z", "+00:00"))).total_seconds() - (s.get("pausedMs") or 0) / 1000
            except Exception:
                sec = None
        if sec is None:
            sec = (s.get("cardio") or {}).get("durationSec")
        done = bool(s.get("endedAt") or s.get("source"))
        out.append([_title(s), round(sec / 60) if sec else None, 1 if done else 0, s.get("time") or ""])
    for w in imported:
        if w["aid"] not in used:
            out.append([_title(w), w.get("min"), 1, w.get("time") or ""])
    out.sort(key=lambda x: (x[3] or "99", x[0]))
    return out[:6]


def day_data(uid: str, day: str, base: dict) -> dict:
    """Состояние виджета дня: восстановление (утром, из base) + кольца и «Сегодня» (свежие)."""
    st = srv.load_state(uid) or {"records": {}}
    recs = [r["data"] for r in st["records"].values() if r.get("c") == "recovery" and isinstance(r.get("data"), dict)]
    saved = (st["records"].get("settings\u0000dayGoals") or {}).get("data")
    m = srv.META.get("morning", {}).get(uid, {})
    act = dict((m.get("steps") or {}).get("act") or {}) if (m.get("steps") or {}).get("date") == day else {}
    entry = next((r for r in recs if r.get("date") == day), {})
    manual = entry.get("manual") if isinstance(entry.get("manual"), dict) else {}
    val = lambda k: next((v for v in (manual.get(k), act.get(k), entry.get(k)) if _num(v) is not None), None)
    g = goals(recs, saved, act, day)
    d = {**base, "d": day, "r": [[val("activeKcal"), g[0]], [val("steps"), g[1]], [val("activeMin"), g[2]]], "w": items(uid, day)}
    synced = (m.get("steps") or {}).get("synced") if (m.get("steps") or {}).get("date") == day else None
    if isinstance(synced, str) and len(synced) >= 16:
        d["u"] = synced[11:16]
    return d


def day_base(sig: dict, hide: bool) -> dict:
    """Утренняя часть: статус и, если цифры не скрыты, сон / HRV / пульс / Body Battery."""
    b = {"o": 1 if sig.get("overreach") else 0}
    if not hide:
        if sig.get("sleepMin"):
            b["s"] = [sig["sleepMin"], sig.get("sleepScore")]
        if sig.get("hrv"):
            b["h"] = [round(sig["hrv"]), round(sig["hrvBase"]) if sig.get("hrvBase") else None]
        if sig.get("rhr"):
            b["p"] = [round(sig["rhr"]), round(sig["rhrBase"]) if sig.get("rhrBase") else None]
        if sig.get("bodyBattery") is not None:
            b["b"] = sig["bodyBattery"]
    return b


def _day_json(d: dict) -> str:
    return fit(d, [lambda x: x.__setitem__("w", [[w[0][:20], *w[1:]] for w in x["w"]]), lambda x: x.__setitem__("w", x["w"][:3])])


def send_day(uid: str, day: str, sig: dict, hide: bool, caption: str) -> int:
    base = day_base(sig, hide)
    d = day_data(uid, day, base)
    s = _day_json(d)
    mid = send(uid, "day", s, caption, "Открыть Repeat", srv.APP_URL)
    with morning.state_lock:
        srv.META.setdefault("morning", {}).setdefault(uid, {})["widget"] = {"date": day, "mid": mid, "base": base, "sent": s}
        srv.save_meta()
    return mid


def refresh_day(uid: str) -> bool:
    """Тихо обновить сегодняшний виджет, если что-то поменялось (шаги, тренировки, план)."""
    w = srv.META.get("morning", {}).get(uid, {}).get("widget") or {}
    day = morning.local_now().date().isoformat()
    if w.get("date") != day or not w.get("mid"):
        return False
    s = _day_json(day_data(uid, day, w.get("base") or {}))
    if s == w.get("sent"):
        return False
    try:
        edit(uid, w["mid"], s)
    except Exception as e:
        # Удалённое сообщение и т. п. — больше не трогаем его сегодня.
        morning.log("widget_edit_error", type(e).__name__)
        if "HTTPError" in type(e).__name__:
            with morning.state_lock:
                srv.META["morning"][uid]["widget"]["mid"] = 0
        return False
    with morning.state_lock:
        srv.META["morning"][uid]["widget"]["sent"] = s
        srv.save_meta()
    return True


# ───────────── Тренировка ─────────────

_SPARK = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_"


def spark(hr: list, n: int = 60):
    """Пульс по ходу тренировки: n точек (медиана окна), каждая — символ 0…63."""
    v = [x for x in hr or [] if isinstance(x, (int, float)) and 30 <= x <= 230]
    if len(v) < 20:
        return None
    step = len(v) / n
    pts = []
    for i in range(n):
        win = v[int(i * step): max(int(i * step) + 1, int((i + 1) * step))]
        pts.append(statistics.median(win))
    lo, hi = min(pts), max(pts)
    if hi - lo < 3:
        return None
    return "".join(_SPARK[round((p - lo) / (hi - lo) * 63)] for p in pts), [round(lo), round(hi)]


def _disc(w: dict, sport: str) -> str:
    ck = w.get("cardioKind") or ""
    s = (sport or "").lower()
    if ck == "swim" or "swim" in s:
        return "swim"
    if ck == "bike" or "cycl" in s or "bik" in s:
        return "bike"
    if ck in ("run", "treadmill_run") or "run" in s:
        return "run"
    if w.get("kind") == "strength":
        return "str"
    return "oth"


def workout_data(w: dict, doc, praise: str) -> str:
    sm = w.get("summary") or {}
    doc = doc or {}
    sport = str(doc.get("sportType") or "")
    k = _disc(w, sport)
    d = {"n": _title({**w, "title": w.get("title")}), "t": w.get("time") or "", "k": k}
    sec = sm.get("timerSec") or sm.get("movingSec") or sm.get("elapsedSec")
    if sec:
        d["e"] = round(sec)
    dist = sm.get("distanceM")
    if dist and dist >= 50 and k != "str":
        d["d"] = round(dist)
        moving = sm.get("movingSec") or sec
        if moving:
            per = 100 if k == "swim" else 1000
            d["p"] = round(moving / dist * per)
    if sm.get("totalSets"):
        d["r"] = round(sm["totalSets"])
    if sm.get("totalReps"):
        d["rp"] = round(sm["totalReps"])
    if sm.get("avgHr"):
        d["hr"] = [round(sm["avgHr"]), round(sm["maxHr"]) if sm.get("maxHr") else None]
    if sm.get("calories"):
        d["c"] = round(sm["calories"])
    if sm.get("ascentM") and sm["ascentM"] >= 5 and k in ("run", "bike", "oth"):
        d["a"] = round(sm["ascentM"])
    if sm.get("aerobicTE"):
        d["te"] = round(sm["aerobicTE"], 1)
    if sm.get("trainingLoad"):
        d["l"] = round(sm["trainingLoad"])
    sp = spark(((doc.get("streams") or {}).get("hr")))
    if sp:
        d["g"], d["gl"] = sp
    z = next((z for z in doc.get("zones") or [] if z.get("metric") == "hr"), None)
    if z:
        secs = [s or 0 for s in z.get("seconds") or []]
        # Garmin пишет 6 значений: «ниже Z1» + пять зон — первое прибавляем к Z1.
        if len(secs) >= 6:
            secs = [secs[0] + secs[1]] + secs[2:5] + [sum(secs[5:])]
        if len(secs) == 5 and sum(secs) > 0:
            d["z"] = [round(s) for s in secs]
    if praise:
        d["q"] = praise
    return fit(d, [lambda x: x.pop("q", None), lambda x: (x.pop("g", None), x.pop("gl", None)), lambda x: x.__setitem__("n", x["n"][:20])])
