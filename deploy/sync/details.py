"""
Подробности тренировки (круги, отрезки, зоны, временные ряды, маршрут) —
отдельно от синхронизации. Тренировка в данных человека остаётся лёгкой
(сводка + ссылка на источник), а тяжёлое лежит файлом на сервере
DATA_DIR/details/<uid>/<source>-<id>.json и отдаётся только владельцу при
открытии экрана тренировки. Так 200+ пробежек с секундными рядами не упираются
в лимит синхронизации и не тянутся на каждое устройство.

Откуда берутся: ИИ-помощник с доступом к часам (COROS MCP, Garmin MCP) зовёт
MCP-инструмент enrich_activity — со сводкой и кругами из API источника и/или
FIT-файлом (base64 или ссылка на скачивание). FIT разбирает fitparse.py.
В приложение уходит запись «входящих» типа enrich: человек подтверждает, что
тренировка обновится; новые тренировки этим путём не создаются.
"""
import base64
import hashlib
import json
import os
import re
import secrets
import time
import urllib.parse
import urllib.request
from datetime import datetime, timezone

import fitparse

srv = None
agent = None

MAX_FIT = 8 * 1024 * 1024
MAX_DOC = 6 * 1024 * 1024
SOURCES = {"coros", "garmin", "strava", "polar", "suunto", "other"}
ID_RE = re.compile(r"^[A-Za-z0-9_.:-]{1,64}$")
# Откуда сервер согласен скачивать FIT по ссылке (подписанные ссылки хранилищ источников).
FIT_HOSTS = tuple(h.strip() for h in os.environ.get("FIT_HOSTS", "coros.com,amazonaws.com,aliyuncs.com,myqcloud.com,garmin.com").split(",") if h.strip())

# Сводка: какие поля и в каких единицах принимаем от ИИ (адаптер источника — на его стороне по контракту).
SUMMARY_FIELDS = {
    "startedAt": str, "endedAt": str, "timezone": str,
    "timerSec": float, "elapsedSec": float, "movingSec": float,
    "distanceM": float, "calories": float,
    "avgPaceSec": float, "movingPaceSec": float, "effortPaceSec": float, "bestKmSec": float,
    "avgHr": float, "maxHr": float, "avgCadence": float, "maxCadence": float,
    "avgStrideM": float, "avgPower": float, "maxPower": float,
    "minAltM": float, "maxAltM": float, "avgAltM": float, "ascentM": float, "descentM": float,
    "trainingLoad": float, "aerobicTE": float, "anaerobicTE": float, "trainingFocus": str,
    "avgStanceTimeMs": float, "avgVerticalRatio": float, "avgVerticalOscillationCm": float,
    "efficiencyPct": float, "efficiencyLabel": str, "performanceLabel": str,
    # Garmin: сводка активности (activitylist) — то, чего нет в FIT.
    "normPower": float, "gapSec": float, "best5kSec": float, "bestMileSec": float,
    "bodyBatteryDelta": float, "sweatMl": float, "moderateMin": float, "vigorousMin": float,
    "avgRespiration": float, "avgStress": float, "steps": float, "vo2max": float,
    "totalSets": float, "totalReps": float, "aerobicTEMessage": str, "anaerobicTEMessage": str,
    "swolf": float, "activeLengths": float, "poolLengthM": float, "avgStrokesPerLength": float, "strokes": float,
    "minTempC": float, "maxTempC": float,
    # Тяжесть 1–10 — оценка человека на часах после активности (Garmin «Самооценка»).
    "rpe": float,
}
# Подходы по упражнениям из сводки Garmin (summarizedExerciseSets).
MAX_STRENGTH_GROUPS = 40
LAP_FIELDS = ("index", "startOffsetSec", "timerSec", "elapsedSec", "distanceM", "avgSpeed", "avgPaceSec",
              "avgHr", "maxHr", "avgCadence", "maxCadence", "avgPower", "maxPower", "ascentM", "descentM", "calories", "partial")


def bind(server_module, agent_module) -> None:
    global srv, agent
    srv, agent = server_module, agent_module


def _dir(uid: str) -> str:
    return os.path.join(srv.DATA_DIR, "details", str(int(uid)))


def _path(uid: str, source: str, ext_id: str) -> str:
    return os.path.join(_dir(uid), f"{source}-{ext_id}.json")


def load(uid: str, source: str, ext_id: str):
    if source not in SOURCES or not ID_RE.match(ext_id or ""):
        return None
    try:
        with open(_path(uid, source, ext_id), encoding="utf-8") as f:
            return json.load(f)
    except (OSError, ValueError):
        return None


def save(uid: str, source: str, ext_id: str, doc: dict) -> int:
    raw = json.dumps(doc, ensure_ascii=False, separators=(",", ":")).encode()
    if len(raw) > MAX_DOC:
        raise srv.ApiError(413, "detail too large")
    os.makedirs(_dir(uid), exist_ok=True)
    tmp = _path(uid, source, ext_id) + ".tmp"
    with open(tmp, "wb") as f:
        f.write(raw)
    os.replace(tmp, _path(uid, source, ext_id))
    return len(raw)


def forget(uid: str) -> None:
    """Удаление аккаунта: все подробности человека."""
    d = _dir(uid)
    if os.path.isdir(d):
        for p in os.listdir(d):
            try:
                os.remove(os.path.join(d, p))
            except OSError:
                pass
        try:
            os.rmdir(d)
        except OSError:
            pass


def _num(v, lo=-1e9, hi=1e9):
    if isinstance(v, bool) or not isinstance(v, (int, float)) or v != v or not (lo <= v <= hi):
        return None
    return v


def clean_summary(raw) -> dict:
    out = {}
    if not isinstance(raw, dict):
        return out
    for k, typ in SUMMARY_FIELDS.items():
        v = raw.get(k)
        if v is None:
            continue
        if typ is str:
            if isinstance(v, str) and v.strip():
                out[k] = v.strip()[:80]
        else:
            n = _num(v)
            if n is not None:
                out[k] = n
    return out


def clean_strength(raw) -> list:
    """Сводка силовой по упражнениям: [{category, subCategory, sets, reps, maxWeightKg, durationSec}]."""
    if not isinstance(raw, list):
        return []
    out = []
    for g in raw[:MAX_STRENGTH_GROUPS]:
        if not isinstance(g, dict):
            continue
        cat = srv.clean_text(g.get("category"), 40) if isinstance(g.get("category"), str) else None
        row = {"category": cat or "UNKNOWN"}
        if isinstance(g.get("subCategory"), str):
            row["subCategory"] = srv.clean_text(g["subCategory"], 40)
        for k, lim in (("sets", 200), ("reps", 5000), ("maxWeightKg", 1000), ("durationSec", 36000)):
            v = _num(g.get(k), 0, lim)
            if v is not None:
                row[k] = v
        out.append(row)
    return out


def clean_laps(raw) -> list:
    out = []
    if not isinstance(raw, list):
        return out
    for i, lp in enumerate(raw[:1000]):
        if not isinstance(lp, dict):
            continue
        row = {"group": str(lp.get("group") or "recorded")[:24]}
        for k in LAP_FIELDS:
            v = lp.get(k)
            if k == "partial":
                if v is True:
                    row[k] = True
                continue
            n = _num(v)
            if n is not None:
                row[k] = n
        row.setdefault("index", i + 1)
        out.append(row)
    return out


def clean_zones(raw) -> list:
    out = []
    if not isinstance(raw, list):
        return out
    for z in raw[:6]:
        if not isinstance(z, dict) or z.get("metric") not in ("hr", "pace", "power"):
            continue
        secs = [(_num(x, 0, 1e6)) for x in (z.get("seconds") or [])][:12]
        if not secs:
            continue
        out.append({
            "metric": z["metric"],
            "seconds": secs,
            "upperBounds": [_num(x) for x in (z.get("upperBounds") or [])][:12] or None,
            "names": [str(x)[:24] for x in (z.get("names") or [])][:12] or None,
            "origin": str(z.get("origin") or "source")[:24],
        })
    return out


class _NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        raise ValueError("fitUrl: редирект не поддерживается")


def _fetch_fit(url: str) -> bytes:
    u = urllib.parse.urlsplit(url or "")
    if u.scheme != "https" or not u.hostname or not any(u.hostname == h or u.hostname.endswith("." + h) for h in FIT_HOSTS):
        raise ValueError("fitUrl: разрешены только https-ссылки хранилищ источника")
    req = urllib.request.Request(url, headers={"User-Agent": "repeat-sync/1.0"})
    # Без переходов по редиректу: иначе разрешённый хост мог бы увести запрос на внутренний адрес сервера (SSRF).
    with urllib.request.build_opener(_NoRedirect).open(req, timeout=60) as r:
        data = r.read(MAX_FIT + 1)
    if len(data) > MAX_FIT:
        raise ValueError("FIT больше 8 МБ")
    return data


def _maybe_unzip(data: bytes) -> bytes:
    if data[:2] == b"PK":
        import io
        import zipfile

        with zipfile.ZipFile(io.BytesIO(data)) as z:
            for info in z.infolist():
                if info.filename.lower().endswith(".fit"):
                    # Zip-бомба: распакованный размер — в пределах лимита FIT.
                    if info.file_size > MAX_FIT:
                        raise ValueError("FIT больше 8 МБ")
                    with z.open(info) as f:
                        data = f.read(MAX_FIT + 1)
                    if len(data) > MAX_FIT:
                        raise ValueError("FIT больше 8 МБ")
                    return data
    return data


def enrich(ident: dict, args: dict, with_inbox: bool = True) -> dict:
    """MCP enrich_activity: собрать документ подробностей, сохранить, положить «входящее»."""
    if ident.get("scope") != "write":
        raise srv.ApiError(403, "read-only key")
    source = str(args.get("source") or "").lower()
    ext_id = str(args.get("externalActivityId") or "").strip()
    if source not in SOURCES:
        return {"ok": False, "errors": [f"source — одно из {sorted(SOURCES)}"]}
    if not ID_RE.match(ext_id):
        return {"ok": False, "errors": ["externalActivityId — строка (длинные ID COROS передавай строкой)"]}
    uid = ident["uid"]
    prev = load(uid, source, ext_id) or {}
    doc = {
        "version": 1,
        "source": source,
        "externalActivityId": ext_id,
        "sportType": args.get("sportType") if isinstance(args.get("sportType"), (int, str)) else prev.get("sportType"),
        "summary": dict(prev.get("summary") or {}),
        "laps": list(prev.get("laps") or []),
        "zones": list(prev.get("zones") or []),
        "streams": prev.get("streams"),
        "pauses": prev.get("pauses") or [],
        "lengths": prev.get("lengths") or [],
        "sets": prev.get("sets") or [],
        "strength": prev.get("strength") or [],
        "missing": [],
    }
    errors = []
    fit = None
    try:
        if isinstance(args.get("fitBase64"), str) and args["fitBase64"]:
            raw = args["fitBase64"]
            if len(raw) > MAX_FIT * 4 // 3 + 16:
                raise ValueError("FIT больше 8 МБ")
            fit = base64.b64decode(raw)
        elif isinstance(args.get("fitUrl"), str) and args["fitUrl"]:
            fit = _fetch_fit(args["fitUrl"])
    except Exception as e:  # плохая ссылка/кодировка — не роняем остальное
        errors.append(f"FIT не получен: {str(e)[:120]}")
    if fit:
        try:
            parsed = fitparse.parse(_maybe_unzip(fit))
            # FIT — первоисточник рядов и записанных кругов; сводку из API не затираем.
            for k, v in parsed["summary"].items():
                doc["summary"].setdefault(k, v)
            if parsed["laps"]:
                doc["laps"] = [lp for lp in doc["laps"] if lp.get("group") != "recorded"] + parsed["laps"]
            if parsed["zones"] and not any(z.get("metric") == "hr" for z in doc["zones"]):
                doc["zones"] += parsed["zones"]
            if len(parsed["streams"].get("t") or []) > 1:
                doc["streams"] = parsed["streams"]
                doc["pauses"] = parsed["pauses"]
            if parsed.get("lengths"):
                doc["lengths"] = parsed["lengths"]
            if parsed.get("sets"):
                doc["sets"] = parsed["sets"]
            doc["parser"] = parsed["parser"]
        except Exception as e:
            errors.append(f"FIT не разобран: {type(e).__name__}")
    # Сводка и группы отрезков от источника — поверх (они точнее для проприетарных метрик).
    doc["summary"].update(clean_summary(args.get("summary")))
    strength = clean_strength(args.get("strength"))
    if strength:
        doc["strength"] = strength
    laps = clean_laps(args.get("laps"))
    if laps:
        groups = {lp["group"] for lp in laps}
        doc["laps"] = [lp for lp in doc["laps"] if lp.get("group") not in groups] + laps
    zones = clean_zones(args.get("zones"))
    if zones:
        metrics = {z["metric"] for z in zones}
        doc["zones"] = [z for z in doc["zones"] if z.get("metric") not in metrics] + zones
    # Отрезки по 1/5 км — из рядов (активное время), если источник их не прислал.
    st = doc.get("streams") or {}
    have = {lp.get("group") for lp in doc["laps"]}
    if st.get("dist"):
        if "km" not in have:
            doc["laps"] += fitparse.splits(st, 1000, "km")
        if "km5" not in have and (doc["summary"].get("distanceM") or 0) > 5000:
            doc["laps"] += fitparse.splits(st, 5000, "km5")
    for key, label in (("streams", "временные ряды"), ("zones", "зоны")):
        if not doc.get(key):
            doc["missing"].append(label)
    if not (st.get("lat") and any(x is not None for x in st.get("lat", []))):
        doc["missing"].append("маршрут")
    level = "streams" if st.get("t") else ("laps" if doc["laps"] else "summary")
    doc["level"] = level
    doc["updatedAt"] = datetime.now(timezone.utc).isoformat().replace("+00:00", "Z")
    if not doc["summary"] and not doc["laps"] and not st:
        return {"ok": False, "errors": errors or ["нечего сохранить: пришли summary, laps или FIT"]}
    size = save(uid, source, ext_id, doc)
    if fit:
        _note_fit(uid, source)
    if not with_inbox:  # автоимпорт сам кладёт тренировку во «входящие»
        return {"ok": True, "level": level, "summary": doc["summary"], "missing": doc["missing"], "warnings": errors}

    # Во «входящие» — только сводка: тренировка обновится после подтверждения.
    brief = {k: doc["summary"][k] for k in ("startedAt", "endedAt", "timerSec", "elapsedSec", "movingSec", "distanceM", "calories",
                                            "avgHr", "maxHr", "avgCadence", "avgPower", "ascentM", "descentM", "trainingLoad",
                                            "aerobicTE", "anaerobicTE", "trainingFocus", "avgPaceSec", "bestKmSec") if k in doc["summary"]}
    item_id = "in_" + secrets.token_hex(8)
    digest = hashlib.sha256(f"{source}:{ext_id}:{json.dumps(brief, sort_keys=True)}:{level}".encode()).hexdigest()[:24]
    item = {
        "id": item_id,
        "type": "enrich",
        "payload": {"source": source, "externalActivityId": ext_id, "summary": brief, "level": level,
                    "laps": sum(1 for lp in doc["laps"] if lp.get("group") == "recorded"), "missing": doc["missing"]},
        "source": srv.clean_text(ident.get("name"), 40) or "ИИ",
        "note": None,
        "createdAt": doc["updatedAt"],
        "digest": digest,
    }
    with srv.lock:
        state = srv.load_state(uid)
        if state is None:
            return {"ok": False, "errors": ["у пользователя ещё нет данных"]}
        pending = [r for r in state["records"].values() if r["c"] == "inbox" and r.get("data") is not None]
        if not any(isinstance(r["data"], dict) and r["data"].get("digest") == digest for r in pending):
            if len(pending) >= agent.MAX_INBOX * 3:
                return {"ok": False, "errors": ["во «входящих» слишком много неразобранного — попроси человека открыть Repeat"]}
            state["rev"] += 1
            state["records"][f"inbox\u0000{item_id}"] = {"c": "inbox", "id": item_id, "ts": int(time.time() * 1000), "rev": state["rev"], "data": item}
            srv.save_state(uid, state, json.dumps(state, ensure_ascii=False, separators=(",", ":")).encode())
    srv.log_event("agent_enrich", uid, source, level)
    out = {"ok": True, "level": level, "laps": sum(1 for lp in doc["laps"] if lp.get("group") == "recorded"),
           "points": len(st.get("t") or []), "missing": doc["missing"], "bytes": size,
           "message": "Подробности сохранены. Тренировка обновится в Repeat после подтверждения человеком."}
    if errors:
        out["warnings"] = errors
    return out


# ───────────── Интенсивность и аэробная устойчивость ─────────────
#
# Для аналитики по многим тренировкам секундные ряды не нужны — нужна выжимка:
# сколько секунд на каждом значении пульса (гистограмма по уд/мин; зоны
# накладывает приложение — их можно поменять, не пересчитывая файлы) и
# «дрейф» второй половины к первой (aerobic decoupling, Pa:HR по Фрилу).
# Выжимка считается лениво и лежит в _index.json рядом с файлами, с mtime файла.

ANALYSIS_VERSION = 2
# Лучшие отрезки по активному времени (mean-maximal): длительности, с.
BEST_SEC = {"pow": (5, 60, 300, 1200, 3600), "speed": (60, 300, 1200, 3600), "hr": (60, 300, 1200)}
INDEX = "_index.json"
MIN_DECOUPLE_SEC = 30 * 60
MAX_GAP_SEC = 10


def _samples(st: dict):
    """(активное время, пульс, скорость, мощность) — только точки с пульсом и шагом до 10 с."""
    t = st.get("tt") or st.get("t") or []
    hr = st.get("hr") or []
    spd = st.get("speed") or []
    pw = st.get("pow") or []
    out = []
    for i in range(1, min(len(t), len(hr))):
        h, a, b = hr[i], t[i - 1], t[i]
        if h is None or a is None or b is None or not (30 <= h <= 240):
            continue
        dt = b - a
        if dt <= 0 or dt > MAX_GAP_SEC:
            continue
        s = spd[i] if i < len(spd) else None
        p = pw[i] if i < len(pw) else None
        out.append((b, dt, h, s, p))
    return out


def _decoupling(st: dict, smp: list):
    if len(smp) < 60:
        return None
    t0, t1 = smp[0][0], smp[-1][0]
    total = t1 - t0
    if total < MIN_DECOUPLE_SEC:
        return None
    warm = min(600, 0.15 * total)  # разминку не считаем
    a = t0 + warm
    mid = a + (t1 - a) / 2
    halves = [[], []]
    for row in smp:
        if row[0] >= a:
            halves[0 if row[0] < mid else 1].append(row)
    if min(len(halves[0]), len(halves[1])) < 30:
        return None
    n = sum(1 for r in smp if r[0] >= a)
    has_pw = sum(1 for r in smp if r[0] >= a and r[4]) >= 0.8 * n
    has_spd = sum(1 for r in smp if r[0] >= a and r[3] and r[3] > 0.3) >= 0.8 * n
    gps = any(x is not None for x in (st.get("lat") or []))
    method = "power" if has_pw else ("pace" if has_spd else "hr")

    def mean(rows, k, positive=False):
        w = [(r[1], r[k]) for r in rows if r[k] is not None and (not positive or r[k] > 0)]
        tw = sum(x for x, _ in w)
        return sum(x * v for x, v in w) / tw if tw else None

    out = {"method": method, "durationSec": round(t1 - a), "warmupSec": round(warm), "gps": gps}
    for i, rows in enumerate(halves):
        part = {"hr": round(mean(rows, 2), 1)}
        sp = mean(rows, 3, True)
        pw = mean(rows, 4, True)
        if sp:
            part["speed"] = round(sp, 3)
        if pw:
            part["power"] = round(pw, 1)
        out["first" if i == 0 else "second"] = part
    # Ровность нагрузки: разброс средней по минутам. Интервалы — не для этой метрики.
    k = 4 if method == "power" else 3
    if method != "hr":
        buckets: dict = {}
        for r in smp:
            if r[0] >= a and r[k]:
                b = buckets.setdefault(int((r[0] - a) // 60), [0.0, 0.0])
                b[0] += r[1] * r[k]
                b[1] += r[1]
        mins = [x / w for x, w in buckets.values() if w >= 30]
        if len(mins) >= 10:
            m = sum(mins) / len(mins)
            sd = (sum((x - m) ** 2 for x in mins) / len(mins)) ** 0.5
            out["cv"] = round(sd / m, 3) if m else None
    return out


def _best(st: dict) -> dict:
    """Лучшее среднее за 5 с … 60 мин активного времени (окно по времени, вес — шаг)."""
    t = st.get("tt") or st.get("t") or []
    out = {}
    for key, durs in BEST_SEC.items():
        vals = st.get(key) or []
        pts = []
        for i in range(1, min(len(t), len(vals))):
            v, a, b = vals[i], t[i - 1], t[i]
            if v is None or a is None or b is None:
                continue
            dt = b - a
            if dt <= 0 or dt > MAX_GAP_SEC:
                continue
            if (key == "hr" and not 30 <= v <= 240) or (key == "speed" and v <= 0.3) or (key == "pow" and v < 0):
                continue
            pts.append((b, dt, v))
        if len(pts) < 10:
            continue
        res = {}
        for d in durs:
            lo, acc, w, best = 0, 0.0, 0.0, None
            for hi in range(len(pts)):
                acc += pts[hi][1] * pts[hi][2]
                w += pts[hi][1]
                while lo < hi and pts[hi][0] - pts[lo][0] + pts[lo][1] > d:
                    acc -= pts[lo][1] * pts[lo][2]
                    w -= pts[lo][1]
                    lo += 1
                # Окно засчитываем, только если оно покрыто данными хотя бы на 90%.
                if pts[hi][0] - pts[lo][0] + pts[lo][1] >= d and w >= 0.9 * d:
                    m = acc / w
                    best = m if best is None or m > best else best
            if best is not None:
                res[str(d)] = round(best, 3 if key == "speed" else 1)
        if res:
            out[key] = res
    return out


def analyze(doc: dict) -> dict:
    st = doc.get("streams") or {}
    sm = doc.get("summary") or {}
    out = {"v": ANALYSIS_VERSION, "startedAt": sm.get("startedAt")}
    smp = _samples(st)
    hist: dict = {}
    for _, dt, h, _, _ in smp:
        k = str(int(round(h)))
        hist[k] = hist.get(k, 0) + dt
    if hist:
        out["hrHist"] = {k: round(v, 1) for k, v in hist.items()}
    for z in doc.get("zones") or []:
        if z.get("metric") != "hr":
            continue
        if z.get("upperBounds") and z.get("origin") == "recorded":
            out["watchBounds"] = z["upperBounds"]
        if not hist and any(z.get("seconds") or []):
            # Рядов нет (сводка от источника) — хотя бы готовые секунды по зонам часов.
            out["zoneSec"] = z.get("seconds")
            out["zoneBounds"] = z.get("upperBounds")
    dec = _decoupling(st, smp)
    if dec:
        out["decoupling"] = dec
    best = _best(st)
    if best:
        out["best"] = best
    if isinstance(doc.get("sportType"), str):
        out["sport"] = doc["sportType"][:40]
    return out


def intensity(uid: str) -> dict:
    """Выжимки по всем тренировкам с подробностями. Пересчитываются только изменившиеся файлы."""
    d = _dir(uid)
    if not os.path.isdir(d):
        return {"items": [], "watchBounds": None}
    idx_path = os.path.join(d, INDEX)
    try:
        with open(idx_path, encoding="utf-8") as f:
            idx = json.load(f)
    except (OSError, ValueError):
        idx = {}
    changed = False
    seen = set()
    for name in os.listdir(d):
        if not name.endswith(".json") or name == INDEX:
            continue
        seen.add(name)
        try:
            mt = os.path.getmtime(os.path.join(d, name))
        except OSError:
            continue
        cur = idx.get(name)
        if cur and cur.get("mtime") == mt and cur.get("a", {}).get("v") == ANALYSIS_VERSION:
            continue
        try:
            with open(os.path.join(d, name), encoding="utf-8") as f:
                doc = json.load(f)
        except (OSError, ValueError):
            continue
        idx[name] = {"mtime": mt, "source": doc.get("source"), "id": doc.get("externalActivityId"), "a": analyze(doc)}
        changed = True
    for name in [n for n in idx if n not in seen]:
        del idx[name]
        changed = True
    if changed:
        tmp = idx_path + ".tmp"
        with open(tmp, "w", encoding="utf-8") as f:
            json.dump(idx, f, ensure_ascii=False, separators=(",", ":"))
        os.replace(tmp, idx_path)
    items = [{"source": e["source"], "id": e["id"], **e["a"]} for e in idx.values() if e.get("source") and e.get("id")]
    items.sort(key=lambda x: x.get("startedAt") or "")
    # Общие зоны для подписей — самые частые среди записей часов (у Garmin
    # зоны по видам: последний велосипед не должен задавать зоны для бега).
    # Каждая тренировка раскладывается по своим зонам (watchBounds у записи).
    counts: dict = {}
    for i, x in enumerate(items):
        if x.get("watchBounds"):
            k = tuple(x["watchBounds"])
            n, _ = counts.get(k, (0, 0))
            counts[k] = (n + 1, i)
    wb = list(max(counts.items(), key=lambda kv: kv[1])[0]) if counts else None
    return {"items": items, "watchBounds": wb}


def aerobic_summary(recovery: list, today: str) -> dict:
    """VO2max с часов (как src/lib/analytics/aerobic.ts): последняя, тренд медиан 21 дня к 6 неделям раньше, по месяцам за год."""
    from datetime import date as _date, timedelta as _td
    from statistics import median

    out = {}
    year_ago = (_date.fromisoformat(today) - _td(days=365)).isoformat()
    for field, key in (("vo2Run", "run"), ("vo2Bike", "bike")):
        pts = sorted((e["date"], e[field]) for e in recovery
                     if isinstance(e, dict) and isinstance(e.get(field), (int, float)) and year_ago <= (e.get("date") or "") <= today)
        if not pts:
            continue
        last_d = _date.fromisoformat(pts[-1][0])

        def win(end):
            a = (end - _td(days=21)).isoformat()
            return [v for d, v in pts if a < d <= end.isoformat()]

        now, then = win(last_d), win(last_d - _td(days=42))
        since = None
        if now and not then:  # пропуск в данных — последняя оценка до окна, не старше 4 месяцев
            cut, lo = (last_d - _td(days=42)).isoformat(), (last_d - _td(days=120)).isoformat()
            prev = [(d, v) for d, v in pts if lo <= d <= cut]
            if prev:
                then, since = [prev[-1][1]], prev[-1][0]
        ch = round(median(now) - median(then), 1) if now and then else None
        monthly: dict = {}
        for d, v in pts:
            monthly[d[:7]] = v  # последняя оценка месяца
        out[key] = {"current": pts[-1][1], "date": pts[-1][0], "change6w": ch, **({"changeSince": since} if since else {}),
                    "trend": None if ch is None else "up" if ch >= 1 else "down" if ch <= -1 else "flat",
                    "peak": max(v for _, v in pts), "monthly": monthly}
    fa = sorted((e for e in recovery if isinstance(e, dict) and isinstance(e.get("fitnessAge"), (int, float))), key=lambda e: e.get("date") or "")
    if fa:
        out["fitnessAge"] = {"age": fa[-1]["fitnessAge"], "achievable": fa[-1].get("fitnessAgeTarget"), "date": fa[-1]["date"]}
    if out:
        out["about"] = ("VO2max — оценка часов (Firstbeat) по ровным тренировкам с пульсом, шум ±1. change6w — медиана последних 21 дня "
                        "минус медиана 21 дня шесть недель назад; |change| < 1 — flat. Развивать: 80% времени Z1–Z2, раз в неделю "
                        "интервалы 4×4 мин Z4–Z5, без перегруза (formZone risk — сначала восстановление).")
    return out


# ───────────── Сводка нагрузки для ИИ (get_context) ─────────────
#
# Та же логика, что в приложении (src/lib/analytics/intensity.ts и fitness.ts):
# зоны часов → лёгкая/средняя/тяжёлая, TRIMP Эдвардса или оценка по усилию,
# форма CTL 42 дня / усталость ATL 7 дней, дрейф второй половины. Меняешь
# там — поменяй здесь (тест test_training_summary сверяет числа).

_PCT = (0.5, 0.6, 0.7, 0.8, 0.9)
_INTENSITY_TO_RPE = {"easy": 3, "medium": 5, "hard": 8}


def session_rpe(s: dict):
    """RPE 1–10: своя отметка или перевод старой «легко/средне/тяжело» (3/5/8), как sessionRpe в приложении."""
    r = s.get("rpe")
    if isinstance(r, (int, float)) and not isinstance(r, bool) and 1 <= r <= 10:
        return int(round(r))
    return _INTENSITY_TO_RPE.get(s.get("intensity"))


def _scheme(idx: dict):
    b = [x for x in (idx.get("watchBounds") or []) if isinstance(x, (int, float)) and x > 0]
    if len(b) >= 6:
        return {"floors": b[:5], "origin": "watch", "maxHr": b[5]}
    if len(b) == 5:
        return {"floors": [round(b[4] * _PCT[0])] + b[:4], "origin": "watch", "maxHr": b[4]}
    mx = 0
    for it in idx.get("items") or []:
        for k, v in (it.get("hrHist") or {}).items():
            if v >= 10 and int(k) > mx:
                mx = int(k)
    if mx < 120:
        return None
    return {"floors": [round(mx * p) for p in _PCT], "origin": "estimated", "maxHr": mx}


def _zone_sec(it: dict, sc: dict) -> list:
    out = [0.0] * 6
    # Свои зоны записи (по виду спорта на часах) главнее общих.
    sc = _scheme({"watchBounds": it.get("watchBounds")}) or sc
    if it.get("hrHist"):
        for k, v in it["hrHist"].items():
            hr, z = int(k), 0
            for i in range(4, -1, -1):
                if hr >= sc["floors"][i]:
                    z = i + 1
                    break
            out[z] += v
        return out
    zs = [x or 0 for x in (it.get("zoneSec") or [])]
    if len(zs) >= 6:
        out = [float(x) for x in zs[:6]]
    elif len(zs) == 5:
        out = [0.0] + [float(x) for x in zs]
    return out


def _duration_sec(s: dict):
    a, b = s.get("startedAt"), s.get("endedAt")
    if isinstance(a, str) and isinstance(b, str):
        try:
            ms = (datetime.fromisoformat(b.replace("Z", "+00:00")) - datetime.fromisoformat(a.replace("Z", "+00:00"))).total_seconds() * 1000 - (s.get("pausedMs") or 0)
            if ms > 0:
                return ms / 1000
        except ValueError:
            pass
    if s.get("kind") == "cardio":
        return (s.get("cardio") or {}).get("durationSec")
    return None


def _discipline(s: dict):
    if s.get("kind") != "cardio":
        return None
    ck = s.get("cardioKind")
    m = {"run": "run", "treadmill_run": "run", "treadmill": "walk", "bike": "bike", "swim": "swim"}
    if ck in m:
        return m[ck]
    name = str(s.get("customKind") or ck or "").lower()
    for d, pat in (("run", r"бег|run|jog"), ("walk", r"ходьб|прогул|поход|walk|hik"), ("bike", r"вело|bike|cycl|ride"), ("swim", r"плав|swim")):
        if re.search(pat, name):
            return d
    return None


def _decoupling_pct(d: dict):
    p = _decoupling_raw_pct(d)
    # Больше 25% в любую сторону — сбой датчика (пульс с запястья на дорожке), а не физиология.
    return p if p is not None and abs(p) <= 25 else None


def _decoupling_raw_pct(d: dict):
    a, b = d.get("first") or {}, d.get("second") or {}
    if not a.get("hr") or not b.get("hr"):
        return None
    m = d.get("method")
    if m == "power" and a.get("power") and b.get("power"):
        e1 = a["power"] / a["hr"]
        return (e1 - b["power"] / b["hr"]) / e1 * 100
    if m == "pace" and a.get("speed") and b.get("speed"):
        e1 = a["speed"] / a["hr"]
        return (e1 - b["speed"] / b["hr"]) / e1 * 100
    if m == "hr":
        return (b["hr"] / a["hr"] - 1) * 100
    return None


def _form_zone(pct: float) -> str:
    return "transition" if pct > 25 else "fresh" if pct > 5 else "grey" if pct >= -10 else "optimal" if pct >= -30 else "risk"


def training_summary(uid: str, sessions: list, today: str) -> dict:
    """Зоны, распределение интенсивности за 28 дней, форма/усталость и дрейф — для get_context."""
    from datetime import date as _date, timedelta as _td

    idx = intensity(uid)
    by = {f"{it['source']}:{it['id']}": it for it in idx["items"]}
    sc = _scheme(idx)
    t = _date.fromisoformat(today)
    since28 = (t - _td(days=27)).isoformat()
    since42 = (t - _td(days=41)).isoformat()
    dist = {"cardio": [0.0] * 6, "all": [0.0] * 6}
    daily: dict = {}
    hr_load = all_load = 0.0
    dec: dict = {}
    for s in sessions:
        d = s.get("date") or ""
        if not d or d > today or s.get("kind") == "recovery":
            continue
        src = s.get("source") or {}
        it = by.get(f"{src.get('provider')}:{src.get('externalId')}") if src else None
        z = _zone_sec(it, sc) if it and sc else None
        load = None
        hr_based = False
        if z and sum(z) >= 300:
            load, hr_based = sum(sec / 60 * i for i, sec in enumerate(z)), True
            if d >= since28:
                for k in ("all",) + (("cardio",) if s.get("kind") == "cardio" else ()):
                    dist[k] = [x + y for x, y in zip(dist[k], z)]
        else:
            sec = _duration_sec(s)
            if sec and sec > 0:
                rpe = session_rpe(s) or (3 if s.get("kind") == "mobility" else 4)
                load = sec / 60 * rpe * 0.5
        if load is not None:
            daily[d] = daily.get(d, 0) + load
            if d >= since42:
                all_load += load
                hr_load += load if hr_based else 0
        if it and it.get("decoupling"):
            disc = _discipline(s)
            pct = _decoupling_pct(it["decoupling"])
            if disc and pct is not None:
                raw = it["decoupling"]
                steady = raw.get("method") == "hr" or raw.get("cv") is None or raw["cv"] <= 0.15
                dec.setdefault(disc, []).append({"date": d, "pct": round(pct, 1), "method": raw.get("method"),
                                                 "durationMin": round((raw.get("durationSec") or 0) / 60), "steady": steady})
    out: dict = {
        "about": "Зоны пульса — как на часах (или 50–90% макс. из истории). Интенсивность за 28 дней: low = Z1–Z2 и ниже, mid = Z3, high = Z4–Z5. "
                 "Нагрузка тренировки — TRIMP (минуты в зоне × номер зоны), без пульса — минуты × RPE × 0,5 (RPE не отмечено — 4). "
                 "fitness = CTL (42 дня), fatigue = ATL (7 дней), formPct = (CTL−ATL)/CTL: от −10 до −30% продуктивно, ниже −30% перегруз, выше +5% свежий. "
                 "decoupling — насколько вторая половина «дороже» первой: до 5% аэробная база держит, больше 10% — темп высок для длительности; steady=false — интервалы, не сравнивать.",
    }
    if sc:
        out["hrZones"] = {"floors": sc["floors"], "origin": sc["origin"], "maxHr": sc["maxHr"]}
    for k, z in dist.items():
        tot = sum(z)
        if tot >= 600:
            out.setdefault("intensity28d", {})[k] = {
                "minutes": round(tot / 60), "lowPct": round((z[0] + z[1] + z[2]) / tot * 100),
                "midPct": round(z[3] / tot * 100), "highPct": round((z[4] + z[5]) / tot * 100),
                "zoneMinutes": [round(x / 60) for x in z[1:]],
            }
    if daily:
        import math

        kc, ka = 1 - math.exp(-1 / 42), 1 - math.exp(-1 / 7)
        ctl = atl = 0.0
        first = _date.fromisoformat(min(daily))
        hist = []
        dd = first
        while dd <= t:
            tsb = ctl - atl
            l = daily.get(dd.isoformat(), 0)
            ctl += (l - ctl) * kc
            atl += (l - atl) * ka
            hist.append((dd.isoformat(), ctl, atl, tsb))
            dd += _td(days=1)
        _, c, a, tsb = hist[-1]
        f = {"fitness": round(c, 1), "fatigue": round(a, 1), "preliminary": len(hist) < 42,
             "hrBasedSharePct": round(hr_load / all_load * 100) if all_load else 0}
        if c >= 1:
            f["formPct"] = round(tsb / c * 100)
            f["formZone"] = _form_zone(tsb / c * 100)
        if len(hist) > 28 and hist[-29][1] >= 1:
            f["fitnessChange28dPct"] = round((c - hist[-29][1]) / hist[-29][1] * 100)
        f["weekly"] = [{"weekEnding": h[0], "fitness": round(h[1]), "fatigue": round(h[2])} for h in hist[::-7][:8]][::-1]
        out["load"] = f
    if dec:
        out["decoupling"] = {k: sorted(v, key=lambda x: x["date"])[-6:] for k, v in dec.items()}
    return out


# ───────────── Очередь догрузки истории ─────────────
#
# В источник (COROS) ходит ИИ-помощник, а не сервер, поэтому очередь — это
# ответ на вопрос «что догрузить следующим»: тренировки, связанные с
# источником, у которых нет кругов или рядов, свежие первыми, и сколько FIT
# ещё можно взять сегодня (лимит COROS — 50 файлов за 24 часа, берём 45 с запасом).

FIT_DAILY = {"coros": 45}


def _note_fit(uid: str, source: str) -> None:
    now = int(time.time())
    with srv.meta_lock:
        log = srv.META.setdefault("fit_log", {}).setdefault(f"{uid}:{source}", [])
        log.append(now)
        log[:] = [t for t in log if now - t < 86400]
        srv.mark_dirty()


def fit_left(uid: str, source: str):
    cap = FIT_DAILY.get(source)
    if cap is None:
        return None
    now = int(time.time())
    with srv.meta_lock:
        used = [t for t in srv.META.get("fit_log", {}).get(f"{uid}:{source}", []) if now - t < 86400]
    return max(0, cap - len(used))


def queue(uid: str, source: str = "coros", limit: int = 20) -> dict:
    state = srv.load_state(uid) or {"records": {}}
    items = []
    for r in state["records"].values():
        d = r.get("data")
        if r["c"] != "sessions" or not isinstance(d, dict):
            continue
        src = d.get("source") or {}
        if src.get("provider") != source or not ID_RE.match(str(src.get("externalId") or "")):
            continue
        doc = load(uid, source, src["externalId"])
        level = (doc or {}).get("level") or "none"
        items.append({
            "externalActivityId": src["externalId"],
            "sportType": src.get("sportType"),
            "date": d.get("date"),
            "kind": d.get("kind"),
            "cardioKind": d.get("cardioKind"),
            "level": level,
        })
    items.sort(key=lambda x: x.get("date") or "", reverse=True)
    counts = {lv: sum(1 for x in items if x["level"] == lv) for lv in ("none", "summary", "laps", "streams")}
    # Сначала всем сводку и круги (без лимита), потом FIT для бега — по лимиту.
    need_summary = [x for x in items if x["level"] in ("none", "summary")]
    need_fit = [x for x in items if x["level"] != "streams" and x["kind"] == "cardio"]
    left = fit_left(uid, source)
    return {
        "source": source,
        "total": len(items),
        "counts": counts,
        "fitLeftToday": left,
        "next": {
            "summaryAndLaps": need_summary[: max(1, min(100, limit))],
            "fit": need_fit[: (min(limit, left) if left is not None else limit)],
        },
        "hint": "Сначала summary + laps для всех (getActivityDetail, queryActivityLapData), затем FIT для бега по лимиту источника — свежие первыми. Повтор того же — без дублей.",
    }
