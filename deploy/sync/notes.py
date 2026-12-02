"""
Заметки дня из своего Telegram-канала: посты видит ИИ-наставник рядом со сном,
HRV и тренировками — мысли и настроение часто меняются раньше, чем цифры.

Как подключается: человек добавляет бота Repeat админом своего канала (права
можно снять все — читать посты бот может и без них). Telegram присылает
`my_chat_member` с тем, кто добавил: канал привязывается к его аккаунту
Repeat. Дальше бот получает `channel_post` / `edited_channel_post` и берёт их
только из привязанных каналов (проверка по ID канала).

Что храним: дату, время, текст (или подпись к медиа) и ссылку на пост. Фото,
видео и файлы не скачиваем и не храним. «Отключить канал» стирает его посты.
ИИ видит посты (get_notes, MCP только на чтение), пока включён переключатель
в «ИИ-помощнике».
"""
import json
import os
import threading
from datetime import datetime, timezone

srv = None
lock = threading.Lock()

MAX_TEXT = 4000
MAX_NOTES = 5000
DEFAULT_DAYS = 14
MAX_DAYS = 92


def bind(server_module) -> None:
    global srv
    srv = server_module


def _path(uid: str) -> str:
    d = os.path.join(srv.DATA_DIR, "notes")
    os.makedirs(d, exist_ok=True)
    return os.path.join(d, f"{int(uid)}.json")


def _load(uid: str) -> list:
    try:
        with open(_path(uid), encoding="utf-8") as f:
            data = json.load(f)
        return data if isinstance(data, list) else []
    except (FileNotFoundError, ValueError):
        return []


def _save(uid: str, notes: list) -> None:
    p = _path(uid)
    tmp = p + ".tmp"
    with open(tmp, "w", encoding="utf-8") as f:
        json.dump(notes[-MAX_NOTES:], f, ensure_ascii=False, separators=(",", ":"))
    os.replace(tmp, p)


def channels() -> dict:
    return srv.META.setdefault("channels", {})


def cfg(uid: str) -> dict:
    return {"ai": True, **(srv.META.get("notes_cfg", {}).get(uid) or {})}


def _local(ts: int) -> datetime:
    try:
        from zoneinfo import ZoneInfo

        return datetime.fromtimestamp(ts, ZoneInfo(srv.morning.TZ))
    except Exception:
        return datetime.fromtimestamp(ts, timezone.utc)


def _link(chat: dict, mid: int) -> str:
    if chat.get("username"):
        return f"https://t.me/{chat['username']}/{mid}"
    cid = str(chat.get("id", ""))
    return f"https://t.me/c/{cid[4:] if cid.startswith('-100') else cid.lstrip('-')}/{mid}"


# ───────────── Обновления бота ─────────────


def on_member(upd: dict) -> None:
    """Бота добавили в канал или убрали: привязать к тому, кто добавил, или отвязать."""
    chat = upd.get("chat") or {}
    if chat.get("type") != "channel":
        return
    cid = str(chat.get("id"))
    status = (upd.get("new_chat_member") or {}).get("status")
    uid = str((upd.get("from") or {}).get("id", ""))
    if status in ("administrator", "member"):
        if not uid.isdigit() or uid not in srv.META["users"] or not srv.allowed(uid):
            return
        with lock:
            prev = channels().get(cid)
            if prev and prev.get("uid") != uid:
                return  # канал уже привязан к другому человеку — не перехватываем
            channels()[cid] = {"uid": uid, "title": srv.clean_text(chat.get("title"), 80), "username": chat.get("username") or None,
                               "since": int(upd.get("date") or 0)}
            srv.save_meta()
        srv.log_event("notes_channel", uid, "linked")
        if not prev:
            try:
                srv.bot_api("sendMessage", {"chat_id": int(uid), "text": f"Канал «{channels()[cid]['title']}» подключён к Repeat. Новые посты станут заметками дня — их увидит ИИ-помощник рядом со сном и тренировками. Фото и видео не сохраняются. Выключить — в Repeat: Профиль → ИИ-помощник → «Заметки из канала»."})
            except Exception:
                pass
    elif status in ("left", "kicked"):
        with lock:
            ch = channels().pop(cid, None)
            if ch:
                srv.save_meta()
        if ch:
            srv.log_event("notes_channel", ch["uid"], "unlinked")


def on_post(msg: dict, edited: bool = False) -> bool:
    """Пост или правка поста из привязанного канала → заметка дня."""
    chat = msg.get("chat") or {}
    ch = channels().get(str(chat.get("id")))
    if not ch or chat.get("type") != "channel":
        return False
    text = msg.get("text") or msg.get("caption") or ""
    if not isinstance(text, str) or not text.strip():
        return False
    uid, mid = ch["uid"], int(msg.get("message_id") or 0)
    when = _local(int(msg.get("date") or 0))
    note = {"ch": str(chat["id"]), "id": mid, "date": when.date().isoformat(), "time": when.strftime("%H:%M"),
            "text": text.strip()[:MAX_TEXT], "link": _link(chat, mid)}
    with lock:
        notes = _load(uid)
        i = next((k for k, n in enumerate(notes) if n["ch"] == note["ch"] and n["id"] == mid), None)
        if i is None:
            if edited:
                return False  # правка поста до подключения — не наш
            notes.append(note)
        else:
            notes[i] = {**notes[i], "text": note["text"], "edited": True}
        _save(uid, notes)
    return True


# ───────────── Приложение ─────────────


def status(uid: str) -> dict:
    mine = [{"id": cid, "title": c.get("title"), "username": c.get("username")} for cid, c in channels().items() if c.get("uid") == uid]
    notes = _load(uid)
    return {"ok": True, "bot": srv.bot_username(), "channels": mine, "count": len(notes),
            "last": notes[-1]["date"] if notes else None, "ai": cfg(uid)["ai"]}


def set_cfg(uid: str, body) -> dict:
    if not isinstance(body, dict) or not isinstance(body.get("ai"), bool):
        raise srv.ApiError(400, "ai: bool")
    with lock:
        srv.META.setdefault("notes_cfg", {})[uid] = {"ai": body["ai"]}
        srv.save_meta()
    return status(uid)


def unlink(uid: str, body) -> dict:
    """Отвязать канал и стереть его посты. Бот выходит из канала."""
    cid = str((body or {}).get("id") or "")
    with lock:
        ch = channels().get(cid)
        if not ch or ch.get("uid") != uid:
            raise srv.ApiError(404, "no channel")
        channels().pop(cid)
        _save(uid, [n for n in _load(uid) if n["ch"] != cid])
        srv.save_meta()
    try:
        srv.bot_api("leaveChat", {"chat_id": int(cid)})
    except Exception:
        pass
    srv.log_event("notes_channel", uid, "unlinked")
    return status(uid)


def forget(uid: str) -> None:
    """Удаление аккаунта: посты и привязки."""
    with lock:
        for cid in [c for c, v in channels().items() if v.get("uid") == uid]:
            channels().pop(cid)
        srv.META.get("notes_cfg", {}).pop(uid, None)
        try:
            os.remove(_path(uid))
        except FileNotFoundError:
            pass


# ───────────── ИИ ─────────────


def view(uid: str, args: dict) -> dict:
    """get_notes: посты за период (по умолчанию 14 дней, не больше 92)."""
    if not cfg(uid)["ai"]:
        return {"enabled": False, "notes": [], "hint": "Пользователь выключил передачу постов канала ИИ (Repeat → ИИ-помощник → «Заметки из канала»)."}
    from datetime import date, timedelta

    today = _local(int(datetime.now(timezone.utc).timestamp())).date()
    try:
        to = date.fromisoformat(str(args.get("to"))) if args.get("to") else today
        frm = date.fromisoformat(str(args.get("from"))) if args.get("from") else to - timedelta(days=DEFAULT_DAYS - 1)
    except ValueError:
        return {"error": "from/to — YYYY-MM-DD"}
    if frm > to:
        frm, to = to, frm
    frm = max(frm, to - timedelta(days=MAX_DAYS - 1))
    notes = [{k: n[k] for k in ("date", "time", "text", "link") if k in n} | ({"edited": True} if n.get("edited") else {})
             for n in _load(uid) if frm.isoformat() <= n["date"] <= to.isoformat()]
    notes.sort(key=lambda n: (n["date"], n["time"]))
    return {"enabled": True, "from": frm.isoformat(), "to": to.isoformat(), "notes": notes,
            "channels": [c.get("title") for c in channels().values() if c.get("uid") == uid]}


def recent_count(uid: str, days: int = 7) -> int:
    if not cfg(uid)["ai"]:
        return 0
    from datetime import timedelta

    frm = (_local(int(datetime.now(timezone.utc).timestamp())).date() - timedelta(days=days - 1)).isoformat()
    return sum(1 for n in _load(uid) if n["date"] >= frm)
