"""Тесты сервера: python3 -m unittest deploy/sync/test_server.py (без сети)."""
import hashlib
import hmac
import json
import os
import sys
import tempfile
import time
import unittest
import urllib.parse
from datetime import date, timedelta

os.environ["BOT_TOKEN"] = "123:test"
os.environ["DATA_DIR"] = tempfile.mkdtemp()
sys.path.insert(0, os.path.dirname(__file__))
import server  # noqa: E402


def init_data(user: dict, age: int = 0) -> str:
    fields = {"auth_date": str(int(time.time()) - age), "user": json.dumps(user)}
    check = "\n".join(f"{k}={v}" for k, v in sorted(fields.items()))
    secret = hmac.new(b"WebAppData", server.BOT_TOKEN.encode(), hashlib.sha256).digest()
    fields["hash"] = hmac.new(secret, check.encode(), hashlib.sha256).hexdigest()
    return urllib.parse.urlencode(fields)


ADMIN = {"id": 111, "username": "DmKazanskiy", "first_name": "Дмитрий"}
OTHER = {"id": 222, "username": "someone", "first_name": "Ann"}


class Sent(list):
    def __call__(self, method, params, timeout=10):
        self.append((method, params))
        return {"username": "repeat_test_bot"} if method == "getMe" else {}


class ServerTest(unittest.TestCase):
    def setUp(self):
        for p in os.listdir(server.DATA_DIR):
            path = os.path.join(server.DATA_DIR, p)
            if os.path.isfile(path):
                os.remove(path)
        server.META = {"admin": None, "users": {}, "sessions": {}}
        server.SOCIAL = {"profiles": {}, "posts": {}, "follows": {}, "photos": {}}
        server.logins.clear()
        server.bot_info.update(username=None, polling="on")
        self.sent = Sent()
        server.bot_api = self.sent

    def ident(self, user):
        return {"uid": str(user["id"]), "via": "tg", "user": user}

    def test_init_data(self):
        self.assertEqual(server.verify_init_data(init_data(ADMIN))["id"], 111)
        self.assertIsNone(server.verify_init_data(init_data(ADMIN, age=2 * 86400)))
        self.assertIsNone(server.verify_init_data(init_data(ADMIN) + "x"))

    def test_admin_pinned_by_username_once(self):
        r = server.hello(self.ident(ADMIN), {"platform": "tg:ios"})
        self.assertTrue(r["admin"])
        self.assertEqual(server.META["admin"], "111")
        # Кто-то другой взял тот же юзернейм — админом не становится.
        imposter = {"id": 333, "username": "dmkazanskiy"}
        self.assertFalse(server.hello(self.ident(imposter), {})["admin"])
        self.assertFalse(server.hello(self.ident(OTHER), {})["admin"])

    def test_visits_are_deduplicated(self):
        server.hello(self.ident(OTHER), {"platform": "tg:android"})
        server.hello(self.ident(OTHER), {"platform": "tg:android"})
        self.assertEqual(server.META["users"]["222"]["visits"], 1)
        kinds = [e["e"] for e in server.read_events()]
        self.assertEqual(kinds.count("visit"), 1)
        self.assertIn("new_user", kinds)

    def test_web_login_flow(self):
        start = server.web_login_start()
        self.assertTrue(start["url"].startswith("https://t.me/repeat_test_bot?start=login_"))
        code = start["code"]
        self.assertEqual(server.web_login_poll({"code": code})["status"], "pending")
        server.handle_update({"message": {"text": f"/start login_{code}", "from": OTHER, "chat": {"id": 222}}})
        self.assertEqual(self.sent[-1][0], "sendMessage")
        server.handle_update({"callback_query": {"id": "q", "data": f"ok:{code}", "from": OTHER, "message": {"chat": {"id": 222}, "message_id": 5}}})
        res = server.web_login_poll({"code": code})
        self.assertEqual(res["status"], "ok")
        uid, _ = server.session_uid(res["token"])
        self.assertEqual(uid, "222")
        # Код одноразовый, токен хранится только хэшем.
        self.assertEqual(server.web_login_poll({"code": code})["status"], "expired")
        self.assertNotIn(res["token"], json.dumps(server.META))

    def test_denied_and_blocked(self):
        code = server.web_login_start()["code"]
        server.handle_update({"callback_query": {"id": "q", "data": f"no:{code}", "from": OTHER, "message": {}}})
        self.assertEqual(server.web_login_poll({"code": code})["status"], "denied")
        server.touch_user("222", OTHER)
        server.META["users"]["222"]["blocked"] = True
        code = server.web_login_start()["code"]
        server.handle_update({"callback_query": {"id": "q", "data": f"ok:{code}", "from": OTHER, "message": {}}})
        self.assertEqual(server.web_login_poll({"code": code})["status"], "denied")

    def test_admin_actions_and_delete(self):
        server.hello(self.ident(ADMIN), {})
        server.hello(self.ident(OTHER), {})
        token = server.new_session("222", "web")
        server.sync("222", {"since": 0, "changes": [{"c": "sessions", "id": "s1", "ts": 1, "data": {"secret": "x"}}]})
        ov = server.admin_overview()
        other = next(u for u in ov["users"] if u["id"] == "222")
        self.assertEqual((other["workouts"], other["webSessions"], other["username"]), (1, 1, "someone"))
        self.assertNotIn("secret", json.dumps(ov))
        with self.assertRaises(server.ApiError):
            server.admin_user("111", {"uid": "111", "action": "block"})
        server.admin_user("111", {"uid": "222", "action": "block"})
        self.assertTrue(server.is_blocked("222"))
        self.assertEqual(server.session_uid(token), (None, None))
        server.admin_user("111", {"uid": "222", "action": "delete"})
        self.assertNotIn("222", server.META["users"])
        self.assertFalse(any(e.get("uid") == "222" for e in server.read_events()))


    def test_social_flow(self):
        server.hello(self.ident(ADMIN), {})
        server.hello(self.ident(OTHER), {})
        snap = {"kind": "strength", "title": "Грудь", "date": "2026-11-21", "notes": "секрет", "avgHr": 150,
                "exercises": [{"name": "Жим", "sets": [{"w": 80, "r": 8}]}]}
        # Закрытый профиль публиковать не может; открыть — только с согласием.
        with self.assertRaises(server.ApiError):
            server.publish("222", {"upsert": [{"sid": "s1", "snap": snap}]})
        with self.assertRaises(server.ApiError):
            server.set_profile("222", {"public": True})
        server.set_profile("222", {"public": True, "consent": True, "bio": "бегаю", "acts": ["run", "hack"]})
        self.assertEqual(server.own_profile("222")["acts"], ["run"])
        server.publish("222", {"upsert": [{"sid": "s1", "hash": "h1", "snap": snap}]})
        self.assertEqual(server.published("222")["posts"], {"s1": "h1"})
        f = server.feed("111", {})
        self.assertEqual(len(f["posts"]), 1)
        dump = json.dumps(f)
        self.assertNotIn("секрет", dump)
        self.assertNotIn("150", dump)
        self.assertNotIn("222", dump)  # telegram id наружу не уходит
        post = f["posts"][0]["id"]
        server.like("111", {"post": post, "on": True})
        # Комментировать можно только с открытым профилем.
        with self.assertRaises(server.ApiError):
            server.comment("111", {"post": post, "text": "огонь"})
        server.set_profile("111", {"public": True, "consent": True})
        full = server.comment("111", {"post": post, "text": "огонь"})
        self.assertEqual((full["likes"], len(full["commentList"])), (1, 1))
        # Закрыл профиль — посты пропали из ленты.
        server.set_profile("222", {"public": False})
        self.assertEqual(server.feed("111", {})["posts"], [])
        server.set_profile("222", {"public": True, "consent": True})
        server.publish("222", {"upsert": [{"sid": "s1", "hash": "h1", "snap": snap}]})
        # Фото: прикрепить к посту можно только своё.
        import base64
        jpeg = "data:image/jpeg;base64," + base64.b64encode(b"\xff\xd8\xff" + b"0" * 100).decode()
        mine = server.upload_photo("222", {"data": jpeg, "w": 1080, "h": 1350})
        theirs = server.upload_photo("111", {"data": jpeg, "w": 10, "h": 10})
        snap2 = dict(snap, photos=[{"id": mine["id"]}, {"id": theirs["id"]}])
        server.publish("222", {"upsert": [{"sid": "s1", "hash": "h2", "snap": snap2}]})
        photos = server.feed("111", {})["posts"][0]["snap"]["photos"]
        self.assertEqual([p["id"] for p in photos], [mine["id"]])
        self.assertEqual(photos[0]["h"], 1350)
        self.assertIsNotNone(server.serve_photo(mine["id"]))
        # Подписка: только на открытый профиль, наружу — числа.
        anna = server.own_profile("222")["pid"]
        pr = server.follow("111", {"pid": anna, "on": True})
        self.assertEqual((pr["followers"], pr["followed"]), (1, True))
        with self.assertRaises(server.ApiError):
            server.follow("111", {"pid": server.own_profile("111")["pid"], "on": True})
        # Удаление аккаунта стирает соцданные.
        server.delete_account("111")
        p = server.feed("222", {})["posts"][0]
        self.assertEqual((p["likes"], p["comments"]), (0, 0))
        self.assertEqual(server.public_profile("222", anna)["followers"], 0)
        self.assertIsNone(server.serve_photo(theirs["id"]))

    def test_sync_conflict_by_base(self):
        rec = lambda done: {"id": "w", "date": "2026-11-23", "kind": "strength", "exercises": [{"id": "e1", "sets": [{"id": "s1", "done": done}]}]}
        first = server.sync("111", {"since": 0, "changes": [{"c": "sessions", "id": "w", "ts": 100, "data": rec(False)}]})
        self.assertEqual(first["conflicts"], [])
        # Телефон отметил подход поверх версии 100 — принято.
        ok = server.sync("111", {"since": 0, "changes": [{"c": "sessions", "id": "w", "ts": 200, "base": 100, "data": rec(True)}]})
        self.assertEqual(ok["conflicts"], [])
        phone_ts = [c for c in ok["changes"] if c["id"] == "w"][0]["ts"]
        # Ноутбук со старой копией (base 100) и более поздним временем — конфликт, не затирает.
        late = server.sync("111", {"since": 0, "changes": [{"c": "sessions", "id": "w", "ts": 300, "base": 100, "data": {**rec(False), "endedAt": "x"}}]})
        self.assertEqual(late["conflicts"], [{"c": "sessions", "id": "w"}])
        back = [c for c in late["changes"] if c["id"] == "w"][0]
        self.assertTrue(back["data"]["exercises"][0]["sets"][0]["done"])
        # После слияния — правка поверх актуальной версии; ts растёт, даже если часы устройства отстают.
        merged = server.sync("111", {"since": 0, "changes": [{"c": "sessions", "id": "w", "ts": 50, "base": phone_ts, "data": {**rec(True), "endedAt": "x"}}]})
        self.assertEqual(merged["conflicts"], [])
        w = [c for c in merged["changes"] if c["id"] == "w"][0]
        self.assertEqual(w["data"]["endedAt"], "x")
        self.assertGreater(w["ts"], phone_ts)

    def test_agent_done_for_records_without_timer(self):
        agent = server.agent
        server.hello(self.ident(ADMIN), {})
        server.sync("111", {"since": 0, "changes": [
            {"c": "sessions", "id": "r1", "ts": 1, "data": {"id": "r1", "date": "2026-11-28", "kind": "recovery", "recovery": {"type": "sauna"}}},
            {"c": "sessions", "id": "f1", "ts": 1, "data": {"id": "f1", "date": (date.today() + timedelta(days=2)).isoformat(), "kind": "recovery", "recovery": {"type": "sauna"}}},
            {"c": "sessions", "id": "g1", "ts": 1, "data": {"id": "g1", "date": "2026-11-28", "kind": "strength", "startedAt": "2026-11-28T10:00:00Z"}},
        ]})
        res = agent.call_tool({"uid": "111", "scope": "read"}, "list_workouts", {"from": "2026-11-01", "to": (date.today() + timedelta(days=5)).isoformat()})
        done = {w["id"]: w["done"] for w in json.loads(res["content"][0]["text"])["workouts"]}
        self.assertEqual(done, {"r1": True, "f1": False, "g1": False})

    def test_agent_key_mcp_and_inbox(self):
        agent = server.agent
        server.hello(self.ident(ADMIN), {})
        server.sync("111", {"since": 0, "changes": [
            {"c": "sessions", "id": "s1", "ts": 1, "data": {"id": "s1", "date": "2026-11-20", "kind": "strength", "notes": "секрет",
             "mood": {"x": 0.1, "y": 0.9}, "startedAt": "2026-11-20T10:00:00Z", "endedAt": "2026-11-20T11:00:00Z",
             "exercises": [{"exerciseId": "base:Жим штанги лёжа", "sets": [{"weight": 60, "reps": 10, "warmup": True, "done": True}, {"weight": 90, "reps": 8, "done": True}]}]}},
        ]})
        ro = agent.create_key("111", {"name": "Чтение", "scope": "read"})["token"]
        rw = agent.create_key("111", {"name": "Claude Code", "scope": "write"})["token"]
        self.assertTrue(ro.startswith("rpk_"))
        # Без токена — 401 с адресом метаданных OAuth.
        code, hdr, _ = agent.handle_mcp("", {"jsonrpc": "2.0", "id": 1, "method": "initialize", "params": {}})
        self.assertEqual(code, 401)
        self.assertIn("oauth-protected-resource", hdr["WWW-Authenticate"])
        code, _, res = agent.handle_mcp("Bearer " + rw, {"jsonrpc": "2.0", "id": 1, "method": "initialize", "params": {"protocolVersion": "2025-06-18"}})
        self.assertEqual((code, res["result"]["protocolVersion"]), (200, "2025-06-18"))
        self.assertEqual(agent.handle_mcp("Bearer " + rw, {"jsonrpc": "2.0", "method": "notifications/initialized"})[0], 202)
        names = [t["name"] for t in agent.handle_mcp("Bearer " + ro, {"jsonrpc": "2.0", "id": 2, "method": "tools/list"})[2]["result"]["tools"]]
        self.assertNotIn("submit_plan", names)  # ключ «только чтение» писать не может
        _, _, res = agent.handle_mcp("Bearer " + ro, {"jsonrpc": "2.0", "id": 3, "method": "tools/call", "params": {"name": "list_workouts", "arguments": {"from": "2026-11-01", "to": "2026-11-30"}}})
        text = res["result"]["content"][0]["text"]
        data = json.loads(text)
        self.assertEqual(data["workouts"][0]["exercises"][0]["exercise"], "Жим штанги лёжа")
        self.assertNotIn("секрет", text)
        self.assertNotIn("mood", text)
        ctx = json.loads(agent.call_tool({"uid": "111", "scope": "read"}, "get_context", {})["content"][0]["text"])
        self.assertIn("today", ctx)
        # Запись: ошибки формата видны сразу, правильный план — во «входящие».
        _, _, bad = agent.handle_mcp("Bearer " + rw, {"jsonrpc": "2.0", "id": 4, "method": "tools/call", "params": {"name": "submit_plan", "arguments": {"plan": {"format": "repeat-plan"}}}})
        self.assertTrue(bad["result"]["isError"])
        plan = {"format": "repeat-plan", "version": 1, "name": "Тест", "start": "2026-11-30",
                "days": [{"date": "2026-11-30", "sessions": [{"slot": "morning", "kind": "cardio", "cardioKind": "run", "durationMin": 30}]}]}
        _, _, ok = agent.handle_mcp("Bearer " + rw, {"jsonrpc": "2.0", "id": 5, "method": "tools/call", "params": {"name": "submit_plan", "arguments": {"plan": plan, "note": "на декабрь"}}})
        self.assertFalse(ok["result"].get("isError"))
        pulled = server.sync("111", {"since": 0, "changes": []})["changes"]
        inbox = [c for c in pulled if c["c"] == "inbox"]
        self.assertEqual(len(inbox), 1)
        self.assertEqual((inbox[0]["data"]["type"], inbox[0]["data"]["source"], inbox[0]["data"]["note"]), ("plan", "Claude Code", "на декабрь"))
        with self.assertRaises(server.ApiError):
            agent.submit({"uid": "111", "scope": "read", "name": "x"}, "plan", plan)
        # Повтор того же документа и повтор по idempotencyKey — без второго «входящего».
        w = {"uid": "111", "scope": "write", "name": "Claude Code"}
        again = agent.submit(w, "plan", plan, "на декабрь")
        self.assertTrue(again["duplicate"])
        wk = [{"date": "2026-12-01", "kind": "cardio", "cardioKind": "run", "done": True, "durationMin": 30}]
        first = agent.submit(w, "workout", wk, None, "run-1")
        server.sync("111", {"since": 0, "changes": [{"c": "inbox", "id": first["inboxId"], "ts": 10**13, "data": None}]})
        repeat = agent.submit(w, "workout", wk, None, "run-1")
        self.assertEqual((repeat["inboxId"], repeat.get("duplicate")), (first["inboxId"], True))
        pending = [c for c in server.sync("111", {"since": 0, "changes": []})["changes"] if c["c"] == "inbox" and c["data"]]
        self.assertEqual(len(pending), 1)
        # archive_plan: только активный план, по id или точному названию; дубль просьбы не создаётся.
        server.sync("111", {"since": 0, "changes": [
            {"c": "plans", "id": "p1", "ts": 1, "data": {"id": "p1", "name": "Гибрид: декабрь 2026", "start": "2026-11-30", "end": "2026-12-27"}},
            {"c": "plans", "id": "p2", "ts": 1, "data": {"id": "p2", "name": "Гибрид: декабрь 2026 (v2)", "start": "2026-11-30", "end": "2026-12-27"}},
        ]})
        miss = agent.submit_archive(w, None, "нет такого")
        self.assertFalse(miss["ok"])
        self.assertEqual(len(miss["activePlans"]), 2)
        ok = agent.submit_archive(w, None, "гибрид: декабрь 2026", "дубль")
        self.assertTrue(ok["ok"])
        self.assertTrue(agent.submit_archive(w, "p1")["duplicate"])
        item = [c for c in server.sync("111", {"since": 0, "changes": []})["changes"] if c["c"] == "inbox" and c["id"] == ok["inboxId"]][0]["data"]
        self.assertEqual((item["type"], item["payload"]["planId"]), ("archive_plan", "p1"))
        # submit_checkin: числа вне диапазона отбрасываются, повтор не плодится.
        ck = agent.submit_checkin(w, [{"date": "2026-11-26", "hrvMs": 44, "restingHr": 55, "sleepMin": 412}, {"date": "2026-11-25", "hrvMs": 999}])
        self.assertEqual((ck["ok"], ck["days"]), (True, 1))
        self.assertIn("skipped", ck)
        self.assertTrue(agent.submit_checkin(w, [{"date": "2026-11-26", "hrvMs": 44, "restingHr": 55, "sleepMin": 412}])["duplicate"])
        self.assertFalse(agent.submit_checkin(w, [])["ok"])
        # Отзыв ключа — сразу без доступа.
        gid = [g["id"] for g in agent.list_grants("111")["grants"] if g["name"] == "Claude Code"][0]
        agent.revoke("111", {"id": gid})
        self.assertEqual(agent.handle_mcp("Bearer " + rw, {"jsonrpc": "2.0", "id": 6, "method": "ping"})[0], 401)
        with self.assertRaises(server.ApiError):
            agent.revoke("222", {"id": [g["id"] for g in agent.list_grants("111")["grants"]][0]})

    def test_agent_oauth_flow(self):
        import base64
        agent = server.agent
        server.hello(self.ident(ADMIN), {})
        meta = agent.auth_server_meta()
        self.assertTrue(meta["token_endpoint"].endswith("/api/oauth/token"))
        code, client = agent.register_client({"client_name": "Claude", "redirect_uris": ["https://claude.ai/api/mcp/auth_callback"]})
        self.assertEqual(code, 201)
        self.assertEqual(agent.register_client({"redirect_uris": ["javascript:alert(1)"]})[0], 400)
        verifier = "v" * 50
        challenge = base64.urlsafe_b64encode(hashlib.sha256(verifier.encode()).digest()).rstrip(b"=").decode()
        q = {"client_id": client["client_id"], "redirect_uri": "https://claude.ai/api/mcp/auth_callback", "response_type": "code",
             "code_challenge": challenge, "code_challenge_method": "S256", "state": "xyz", "scope": "read write"}
        status, page, nonce = agent.authorize_page({k: [v] for k, v in q.items()})
        self.assertEqual(status, 200)
        self.assertIn("Claude", page)
        self.assertIn(f'<script nonce="{nonce}">', page)
        self.assertIn("claude.ai", page)  # куда уйдёт доступ — видно на странице
        # XSS: state из адреса не закрывает <script> (иначе чужой скрипт прочитал бы сессию сайта).
        evil = {**{k: [v] for k, v in q.items()}, "state": ["</script><script>alert(1)</script>"]}
        page2 = agent.authorize_page(evil)[1]
        self.assertNotIn("<script>alert(1)", page2)
        self.assertIn("\\u003c/script\\u003e", page2)
        self.assertIn("script-src 'nonce-", agent.authorize_csp(nonce))
        self.assertEqual(agent.authorize_page({**{k: [v] for k, v in q.items()}, "redirect_uri": ["https://evil.example/cb"]})[0], 400)
        redirect = agent.approve("111", {**q, "write": True})["redirect"]
        parsed = urllib.parse.parse_qs(urllib.parse.urlsplit(redirect).query)
        self.assertEqual(parsed["state"], ["xyz"])
        form = {"grant_type": "authorization_code", "code": parsed["code"][0], "redirect_uri": q["redirect_uri"], "client_id": client["client_id"]}
        self.assertEqual(agent.token({**form, "code_verifier": "wrong"}, "")[0], 400)
        # Код одноразовый: после неудачной попытки — новый.
        redirect = agent.approve("111", {**q, "write": True})["redirect"]
        form["code"] = urllib.parse.parse_qs(urllib.parse.urlsplit(redirect).query)["code"][0]
        code, tok = agent.token({**form, "code_verifier": verifier}, "")
        self.assertEqual((code, tok["scope"]), (200, "write"))
        self.assertEqual(agent.token({**form, "code_verifier": verifier}, "")[0], 400)
        code, _, res = agent.handle_mcp("Bearer " + tok["access_token"], {"jsonrpc": "2.0", "id": 1, "method": "tools/list"})
        self.assertIn("submit_workouts", [t["name"] for t in res["result"]["tools"]])
        code, tok2 = agent.token({"grant_type": "refresh_token", "refresh_token": tok["refresh_token"], "client_id": client["client_id"]}, "")
        self.assertEqual(code, 200)
        self.assertEqual(agent.handle_mcp("Bearer " + tok["access_token"], {"jsonrpc": "2.0", "id": 2, "method": "ping"})[0], 401)
        self.assertEqual(agent.handle_mcp("Bearer " + tok2["access_token"], {"jsonrpc": "2.0", "id": 2, "method": "ping"})[0], 200)
        grants = agent.list_grants("111")["grants"]
        self.assertEqual([(g["kind"], g["name"]) for g in grants], [("oauth", "Claude")])
        # Удаление аккаунта убирает и доступы ИИ.
        server.delete_account("111")
        self.assertEqual(agent.handle_mcp("Bearer " + tok2["access_token"], {"jsonrpc": "2.0", "id": 3, "method": "ping"})[0], 401)

    def test_morning_summary(self):
        morning = server.morning
        real_collect, real_ready, real_conf = morning.collect, morning.night_ready, morning.configured
        self.addCleanup(lambda: setattr(morning, "collect", real_collect))
        self.addCleanup(lambda: setattr(morning, "night_ready", real_ready))
        self.addCleanup(lambda: setattr(morning, "configured", real_conf))
        server.hello(self.ident(ADMIN), {})
        day = morning.local_now().date()
        days = {}
        for i in range(1, 21):
            d = (day - __import__("datetime").timedelta(days=i)).isoformat()
            days[d] = {"date": d, "hrvMs": 60, "restingHr": 48, "sleepMin": 450}
        y = (day - __import__("datetime").timedelta(days=1)).isoformat()
        days[y]["hrvMs"] = 50
        days[day.isoformat()] = {"date": day.isoformat(), "hrvMs": 51, "restingHr": 49, "sleepMin": 400, "sleepScore": 70}
        morning.collect = lambda d, back=30: {"days": days, "garmin": {"status": "LOW"}}
        morning.configured = lambda: True
        morning.night_ready = lambda d: True
        server.sync("111", {"since": 0, "changes": [
            {"c": "plans", "id": "p", "ts": 1, "data": {"id": "p", "name": "План", "start": "2026-01-01", "end": "2027-01-01"}},
            {"c": "plannedSessions", "id": "c", "ts": 1, "data": {"id": "c", "planId": "p", "date": day.isoformat(), "time": "05:45", "kind": "strength", "title": "Зал Б", "status": "planned"}},
        ]})
        sent = []
        # Telegram без виджетов — прежний текст.
        def no_widgets(m, p, timeout=10):
            if m == "sendWidget":
                raise RuntimeError(m)
            sent.append(p)
            return {}
        server.bot_api = no_widgets
        r = morning.run("111")
        self.assertEqual(r["status"], "sent")
        self.assertTrue(r["summary"]["overreach"])
        text = sent[0]["text"]
        self.assertIn("день полегче", text)
        self.assertIn("05:45 Зал Б", text)
        self.assertIn("заменить дорожкой", text)
        # Второй запуск в тот же день — без повтора; без цифр — цифр нет.
        self.assertEqual(morning.run("111")["status"], "already_sent")
        # Виджет «дашборд дня»: состояние — JSON до 1024 байт, подпись — для списка чатов.
        calls = []
        server.bot_api = lambda m, p, timeout=10: calls.append((m, p)) or {"message_id": 77}
        morning.run("111", force=True)
        m, p = calls[-1]
        self.assertEqual(m, "sendWidget")
        self.assertLessEqual(len(p["chat_data"].encode()), 1024)
        self.assertIn("<script>", p["html"])
        d = json.loads(p["chat_data"])
        self.assertEqual(d["o"], 1)
        self.assertEqual(d["s"], [400, 70])
        self.assertEqual(d["w"], [["Силовая · Зал Б", None, 0, "05:45"]])
        self.assertEqual(p["caption"], "⚠️ Сегодня полегче — сон 6:40 · HRV 51")
        self.assertEqual(server.META["morning"]["111"]["widget"]["mid"], 77)
        # Днём: часы отдали шаги, тренировку отметили — тихая правка того же сообщения, без повтора.
        server.META["morning"]["111"]["steps"] = {"date": day.isoformat(), "act": {"steps": 7400, "stepGoal": 10000, "activeKcal": 420, "activeMin": 35}, "synced": f"{day.isoformat()}T14:20:00.0"}
        server.sync("111", {"since": 0, "changes": [{"c": "plannedSessions", "id": "c", "ts": 3, "data": {"id": "c", "planId": "p", "date": day.isoformat(), "time": "05:45", "kind": "strength", "title": "Зал Б", "status": "done"}}]})
        self.assertTrue(server.widget.refresh_day("111"))
        m, p = calls[-1]
        self.assertEqual((m, p["message_id"]), ("editMessageWidgetData", 77))
        d = json.loads(p["chat_data"])
        self.assertEqual(d["r"], [[420, 500], [7400, 10000], [35, 30]])
        self.assertEqual(d["w"][0][2], 1)
        self.assertEqual(d["u"], "14:20")
        self.assertFalse(server.widget.refresh_day("111"))  # ничего не поменялось — не трогаем
        server.bot_api = lambda m, p, timeout=10: sent.append(p) or ({"message_id": 78} if m == "sendWidget" else {})
        server.sync("111", {"since": 0, "changes": [{"c": "settings", "id": "morning", "ts": 2, "data": {"telegram": True, "hideNumbers": True}}]})
        morning.run("111", force=True)
        self.assertNotIn("HRV", sent[-1]["caption"])
        self.assertNotIn('"h"', sent[-1]["chat_data"])
        inbox = [c for c in server.sync("111", {"since": 0, "changes": []})["changes"] if c["c"] == "inbox" and c["data"]]
        self.assertEqual(inbox[0]["data"]["type"], "checkin")
        self.assertEqual(len(inbox[0]["data"]["payload"]["days"]), 21)  # первый раз — месяц для нормы
        # Heartbeat: окно закрылось без отправки — одна строка «часы не синхронизировались», не чаще раза в день.
        server.META["morning"]["111"]["date"] = "2000-01-01"
        real_now = morning.local_now
        late = real_now().replace(hour=11, minute=5)
        morning.local_now = lambda: late
        try:
            before = len(sent)
            morning.tick()
            morning.tick()
            self.assertEqual(len(sent), before + 1)
            self.assertIn("не отдали ночь", sent[-1]["text"])
        finally:
            morning.local_now = real_now

    def test_sleep_history_backfill(self):
        morning = server.morning
        real = (morning.garmin_get, morning.configured)
        calls = []

        def fake_get(path, params=None):
            if "hrv-service" in path:
                a, b = path.rstrip("/").split("/")[-2:]
                calls.append((a, b))
                d0, d1 = date.fromisoformat(a), date.fromisoformat(b)
                self.assertLessEqual((d1 - d0).days, morning.CHUNK_DAYS - 1)
                n = (d1 - d0).days + 1
                return {"hrvSummaries": [{"calendarDate": (d0 + timedelta(days=i)).isoformat(), "lastNightAvg": 55} for i in range(n)]}
            return [] if "sleep-service" in path else {"data": []}

        try:
            morning.garmin_get = fake_get
            morning.configured = lambda: True
            server.hello(self.ident(ADMIN), {})
            server.sync("111", {"since": 0, "changes": [{"c": "settings", "id": "focusGoal", "ts": 1, "data": "strength"}]})
            res = morning.backfill_history("111")
            self.assertEqual(res["status"], "saved")
            self.assertEqual(res["days"], morning.HISTORY_DAYS + 1)
            # Окна идут встык, без пропусков и наложений.
            spans = sorted(calls)
            for (a1, b1), (a2, _) in zip(spans, spans[1:]):
                self.assertEqual(date.fromisoformat(b1) + timedelta(days=1), date.fromisoformat(a2))
            inbox = [c["data"] for c in server.sync("111", {"since": 0, "changes": []})["changes"] if c["c"] == "inbox" and c["data"] and c["data"]["type"] == "checkin"]
            self.assertEqual(sum(len(i["payload"]["days"]) for i in inbox), morning.HISTORY_DAYS + 1)
            self.assertTrue(all(len(i["payload"]["days"]) <= 60 for i in inbox))
            # Второй раз — не повторяется.
            self.assertEqual(morning.backfill_history("111")["status"], "done_before")
        finally:
            morning.garmin_get, morning.configured = real

    def test_steps_during_day(self):
        morning = server.morning
        real = morning.garmin_get
        self.addCleanup(lambda: setattr(morning, "garmin_get", real))
        day = morning.local_now().date().isoformat()
        state = {"value": 3000, "end": f"{day}T10:00:00.0"}
        morning.garmin_get = lambda path, params=None: {"data": [{"calendarDate": day, "wellnessChronology": {"endTimestampLocal": state["end"]},
                                                                  "movement": {"steps": {"value": state["value"], "goal": 10000}},
                                                                  "calories": {"burnedActive": 300, "burnedResting": 2400},
                                                                  "intensityMinutes": {"moderate": 20, "vigorous": 10}}]}
        server.hello(self.ident(ADMIN), {})
        server.sync("111", {"since": 0, "changes": [{"c": "settings", "id": "focusGoal", "ts": 1, "data": "strength"}]})
        self.assertEqual(morning.steps_tick("111")["status"], "saved")
        self.assertEqual(morning.steps_tick("111")["status"], "same")  # часы не синхронизировались
        state.update(value=6500, end=f"{day}T14:00:00.0")
        self.assertEqual(morning.steps_tick("111")["steps"], 6500)
        inbox = [c["data"] for c in server.sync("111", {"since": 0, "changes": []})["changes"] if c["c"] == "inbox" and c["data"]]
        # Одна запись на день — перезаписана, а не вторая.
        self.assertEqual(len(inbox), 1)
        self.assertEqual(inbox[0]["payload"]["days"], [{"date": day, "steps": 6500, "stepGoal": 10000, "activeKcal": 300, "restingKcal": 2400, "activeMin": 30}])
        self.assertEqual(inbox[0]["payload"]["syncedAt"], f"{day}T14:00:00")

    def test_watch_refresh_on_tap(self):
        morning = server.morning
        real = (morning.garmin_get, morning.configured)
        self.addCleanup(lambda: (setattr(morning, "garmin_get", real[0]), setattr(morning, "configured", real[1])))
        day = morning.local_now().date().isoformat()
        calls = []

        def gget(path, params=None):
            calls.append(path)
            if "dailysummaries" in path:
                return {"data": [{"calendarDate": day, "wellnessChronology": {"endTimestampLocal": f"{day}T14:55:00.0"}, "movement": {"steps": {"value": 6779, "goal": 10000}}}]}
            return []
        morning.garmin_get = gget
        morning.configured = lambda: True
        server.hello(self.ident(ADMIN), {})
        server.hello(self.ident(OTHER), {})
        server.sync("111", {"since": 0, "changes": [{"c": "settings", "id": "focusGoal", "ts": 1, "data": "strength"}]})
        self.assertEqual(morning.refresh_now("222"), {"ok": False, "error": "unavailable"})  # чужой ключ Garmin — нет
        r = morning.refresh_now("111")
        self.assertEqual((r["status"], r["steps"], r["synced"]), ("done", "saved", f"{day}T14:55:00.0"))
        self.assertTrue(any("activities/search" in c for c in calls))  # и новые тренировки
        n = len(calls)
        self.assertEqual(morning.refresh_now("111")["status"], "recent")  # второй тап сразу — без запросов в Garmin
        self.assertEqual(len(calls), n)

    def test_details_intensity_and_decoupling(self):
        d = server.details
        # 60 мин ровной ходьбы 1,5 м/с: пульс 120 в первой половине, 126 во второй.
        t = list(range(0, 3601, 5))
        hr = [120 if x < 600 + (3600 - 600) / 2 else 126 for x in t]
        doc = {"source": "garmin", "externalActivityId": "42", "summary": {"startedAt": "2026-11-30T01:00:00Z"},
               "streams": {"t": t, "tt": t, "hr": hr, "speed": [1.5] * len(t), "lat": [None] * len(t)},
               "zones": [{"metric": "hr", "seconds": [1, 2, 3, 4, 5, 6], "upperBounds": [106, 125, 146, 167, 191, 212], "origin": "recorded"}]}
        a = d.analyze(doc)
        self.assertAlmostEqual(sum(a["hrHist"].values()), 3600, delta=5)
        self.assertEqual(a["watchBounds"], [106, 125, 146, 167, 191, 212])
        dec = a["decoupling"]
        self.assertEqual(dec["method"], "pace")
        self.assertEqual(dec["first"]["hr"], 120)
        self.assertAlmostEqual(dec["second"]["hr"], 126, delta=0.2)
        self.assertEqual(dec["cv"], 0)
        # Короче 30 минут — дрейф не считаем.
        short = {**doc, "streams": {**doc["streams"], "t": t[:300], "tt": t[:300], "hr": hr[:300]}}
        self.assertNotIn("decoupling", d.analyze(short))
        # Индекс: файл → выжимка, пересчёт только по изменению.
        server.hello(self.ident(ADMIN), {})
        d.save("111", "garmin", "42", doc)
        r = d.intensity("111")
        self.assertEqual([(x["source"], x["id"]) for x in r["items"]], [("garmin", "42")])
        self.assertEqual(r["watchBounds"], [106, 125, 146, 167, 191, 212])
        self.assertEqual(d.intensity("222")["items"], [])
        # Общие зоны — самые частые: свежий велосипед со своими зонами их не меняет.
        bike = {**doc, "externalActivityId": "43", "summary": {"startedAt": "2026-12-01T01:00:00Z"},
                "zones": [{"metric": "hr", "seconds": [0] * 6, "upperBounds": [97, 116, 136, 156, 177, 197], "origin": "recorded"}]}
        d.save("111", "garmin", "44", {**doc, "externalActivityId": "44"})
        d.save("111", "garmin", "43", bike)
        self.assertEqual(d.intensity("111")["watchBounds"], [106, 125, 146, 167, 191, 212])
        self.assertIsNone(d._decoupling_pct({"method": "power", "first": {"hr": 65, "power": 200}, "second": {"hr": 50, "power": 200}}))

    def test_training_summary(self):
        from datetime import date, timedelta
        d = server.details
        server.hello(self.ident(ADMIN), {})
        # Пробежка с пульсом: 30 мин Z2 + 30 мин Z3 (+10 мин ниже Z1) → TRIMP 150, как в приложении.
        t = list(range(0, 4201, 5))
        hr = [90 if x < 600 else (130 if x < 2400 else 150) for x in t]
        d.save("111", "garmin", "7", {"source": "garmin", "externalActivityId": "7", "summary": {},
               "streams": {"t": t, "tt": t, "hr": hr},
               "zones": [{"metric": "hr", "seconds": [0] * 6, "upperBounds": [106, 125, 146, 167, 191, 212], "origin": "recorded"}]})
        today = "2026-12-01"
        sessions = [{"id": "a", "date": today, "kind": "cardio", "cardioKind": "run", "source": {"provider": "garmin", "externalId": "7"}}]
        # 60 дней по часу без пульса и без отметки: 120 в день.
        for i in range(1, 61):
            day = (date(2026, 12, 1) - timedelta(days=i)).isoformat()
            sessions.append({"id": f"s{i}", "date": day, "kind": "strength", "startedAt": f"{day}T06:00:00Z", "endedAt": f"{day}T07:00:00Z"})
        sessions.append({"id": "sauna", "date": today, "kind": "recovery", "startedAt": f"{today}T08:00:00Z", "endedAt": f"{today}T09:00:00Z"})
        r = d.training_summary("111", sessions, today)
        self.assertEqual(r["hrZones"]["floors"], [106, 125, 146, 167, 191])
        self.assertEqual(r["intensity28d"]["cardio"], {"minutes": 70, "lowPct": 57, "midPct": 43, "highPct": 0, "zoneMinutes": [0, 30, 30, 0, 0]})
        self.assertFalse(r["load"]["preliminary"])
        self.assertAlmostEqual(r["load"]["fitness"], 120 * (1 - 2.718281828 ** (-61 / 42)) + 0, delta=8)
        self.assertEqual(r["load"]["formPct"], -31)  # 60 дней — форма ещё не догнала усталость (то же даёт fitness.ts)
        self.assertEqual(len(r["load"]["weekly"]), 8)
        # RPE: своя отметка главнее старой «тяжело» (= 8).
        self.assertEqual((d.session_rpe({"intensity": "hard"}), d.session_rpe({"rpe": 6.6, "intensity": "easy"}), d.session_rpe({"rpe": 11})), (8, 7, None))
        # Контекст MCP отдаёт сводку.
        self.assertIn("training", server.agent.context_view("111"))

    def test_details_enrich_from_fit(self):
        import base64, struct
        agent = server.agent
        server.hello(self.ident(ADMIN), {})
        server.sync("111", {"since": 0, "changes": [{"c": "sessions", "id": "s1", "ts": 1, "data": {"id": "s1", "date": "2026-11-25", "kind": "cardio"}}]})

        def defn(local, num, fields):
            b = bytes([0x40 | local, 0, 0]) + struct.pack("<HB", num, len(fields))
            return b + b"".join(bytes([f, size, bt]) for f, size, bt in fields)

        T0 = 1100000000
        body = b""
        body += defn(0, 20, [(253, 4, 0x86), (5, 4, 0x86), (3, 1, 0x02), (0, 4, 0x85), (1, 4, 0x85)])
        for i in range(0, 1300, 10):  # 13 км за 1300 с, пауза 600–700
            if 600 < i < 700:
                continue
            body += bytes([0]) + struct.pack("<IIBii", T0 + i, i * 1000, 150, int(55.75 / 180 * 2**31), int(37.6 / 180 * 2**31))
        body += defn(1, 21, [(253, 4, 0x86), (0, 1, 0x00), (1, 1, 0x00)])
        body += bytes([1]) + struct.pack("<IBB", T0 + 600, 0, 1) + bytes([1]) + struct.pack("<IBB", T0 + 700, 0, 0)
        body += defn(2, 19, [(2, 4, 0x86), (7, 4, 0x86), (8, 4, 0x86), (9, 4, 0x86), (15, 1, 0x02)])
        body += bytes([2]) + struct.pack("<IIIIB", T0, 1290000, 1190000, 1290000, 150)
        body += defn(3, 18, [(2, 4, 0x86), (7, 4, 0x86), (8, 4, 0x86), (9, 4, 0x86), (16, 1, 0x02), (17, 1, 0x02), (5, 1, 0x00)])
        body += bytes([3]) + struct.pack("<IIIIBBB", T0, 1290000, 1190000, 1290000, 150, 170, 1)
        fit = struct.pack("<BBHI4s", 12, 0x20, 2100, len(body), b".FIT") + body + b"\x00\x00"

        w = {"uid": "111", "scope": "write", "name": "Claude"}
        self.assertFalse(server.details.enrich(w, {"source": "coros", "externalActivityId": 482013868569166128})["ok"])  # ID — только строкой
        args = {"source": "coros", "externalActivityId": "482013868569166128", "sportType": 100,
                "summary": {"trainingLoad": 199, "aerobicTE": 3.3, "anaerobicTE": 3.5, "elapsedSec": 5485, "bogus": 1},
                "laps": [{"group": "recorded", "index": 1, "distanceM": 0.0, "timerSec": 1.98, "avgHr": 107}],
                "fitBase64": base64.b64encode(fit).decode()}
        r = server.details.enrich(w, args)
        self.assertTrue(r["ok"], r)
        self.assertEqual(r["level"], "streams")
        doc = server.details.load("111", "coros", "482013868569166128")
        self.assertEqual(doc["summary"]["timerSec"], 1190)       # из FIT
        self.assertEqual(doc["summary"]["elapsedSec"], 5485)     # сводка источника поверх FIT
        self.assertEqual(doc["summary"]["trainingLoad"], 199)
        self.assertNotIn("bogus", doc["summary"])
        self.assertEqual(doc["pauses"], [[600, 700]])
        self.assertEqual([lp["group"] for lp in doc["laps"] if lp["group"] == "recorded"], ["recorded"])  # круги источника заменили FIT-круги
        km = [lp for lp in doc["laps"] if lp["group"] == "km"]
        self.assertTrue(km and all(lp["timerSec"] < 200 for lp in km))  # отрезки по активному времени, пауза не внутри
        self.assertAlmostEqual(doc["streams"]["lat"][0], 55.75, places=4)
        # Повтор того же — один документ и одно «входящее»; чужой не видит.
        server.details.enrich(w, args)
        inbox = [c for c in server.sync("111", {"since": 0, "changes": []})["changes"] if c["c"] == "inbox" and c["data"] and c["data"]["type"] == "enrich"]
        self.assertEqual(len(inbox), 1)
        self.assertIsNone(server.details.load("222", "coros", "482013868569166128"))
        # Очередь: связанная тренировка уже с рядами, лимит FIT уменьшился.
        server.sync("111", {"since": 0, "changes": [
            {"c": "sessions", "id": "s2", "ts": 5, "data": {"id": "s2", "date": "2026-11-26", "kind": "cardio", "source": {"provider": "coros", "externalId": "999"}}},
            {"c": "sessions", "id": "s3", "ts": 5, "data": {"id": "s3", "date": "2026-11-24", "kind": "cardio", "source": {"provider": "coros", "externalId": "482013868569166128"}}},
        ]})
        q = server.details.queue("111")
        self.assertEqual((q["total"], q["counts"]["streams"], q["counts"]["none"]), (2, 1, 1))
        self.assertEqual(q["next"]["fit"][0]["externalActivityId"], "999")
        self.assertEqual(q["fitLeftToday"], 43)  # два FIT за сутки
        # Ссылка на FIT — только https и хранилища источника.
        bad = server.details.enrich(w, {"source": "coros", "externalActivityId": "1", "summary": {"timerSec": 10}, "fitUrl": "http://127.0.0.1/x.fit"})
        self.assertIn("warnings", bad)
        server.delete_account("111")
        self.assertIsNone(server.details.load("111", "coros", "482013868569166128"))

    def test_fitness_vo2max_import(self):
        morning = server.morning
        server.hello(self.ident(ADMIN), {})
        server.sync("111", {"since": 0, "changes": [{"c": "sessions", "id": "x", "ts": 1, "data": {"id": "x", "date": "2026-11-20", "kind": "cardio"}}]})
        from datetime import datetime as dt
        morning.local_now = lambda: dt(2026, 12, 2, 9, 0)
        calls = []
        def get(path, params=None):
            calls.append(path)
            if "maxmet" in path:
                return [{"generic": {"calendarDate": "2026-11-25", "vo2MaxPreciseValue": 43.5, "vo2MaxValue": 43.0}, "cycling": None},
                        {"generic": {"calendarDate": "2026-12-02", "vo2MaxPreciseValue": 43.7}, "cycling": {"calendarDate": "2026-12-02", "vo2MaxValue": 51.0}}]
            return {"fitnessAge": 27.855, "achievableFitnessAge": 21.05}
        morning.garmin_get = get
        r = morning.fitness_tick("111")
        self.assertEqual(r["days"], 2)
        self.assertIn("/2025-12-02/2026-12-02", calls[0])  # первый раз — год
        inbox = [c["data"] for c in server.sync("111", {"since": 0, "changes": []})["changes"] if c["c"] == "inbox" and c["data"]]
        days = inbox[0]["payload"]["days"]
        self.assertEqual(days[1], {"date": "2026-12-02", "vo2Run": 43.7, "vo2Bike": 51.0, "fitnessAge": 27.9, "fitnessAgeTarget": 21.1})
        self.assertEqual(morning.fitness_tick("111")["status"], "done")  # раз в день
        a = server.details.aerobic_summary([{"date": "2026-10-10", "vo2Run": 42.0}, {"date": "2026-11-25", "vo2Run": 43.5}, {"date": "2026-12-02", "vo2Run": 43.7},
                                            {"date": "2026-12-02", "fitnessAge": 27.9, "fitnessAgeTarget": 21.1}], "2026-12-02")
        self.assertEqual((a["run"]["current"], a["run"]["change6w"], a["run"]["trend"]), (43.7, 1.6, "up"))
        self.assertEqual(a["fitnessAge"]["age"], 27.9)

    def test_best_efforts_and_swim_strength_fit(self):
        import struct
        d = server.details
        t = list(range(0, 1800))
        pw = [200] * 1800
        for i in range(600, 900):
            pw[i] = 300  # 5 минут по 300 Вт
        best = d._best({"tt": t, "pow": pw, "hr": [150] * 1800, "speed": [3.0] * 1800})
        self.assertEqual(best["pow"]["300"], 300.0)
        self.assertEqual(best["pow"]["1200"], 225.0)
        self.assertNotIn("3600", best["pow"])  # тренировка короче часа
        self.assertEqual(best["speed"]["60"], 3.0)

        def defn(local, num, fields):
            b = bytes([0x40 | local, 0, 0]) + struct.pack("<HB", num, len(fields))
            return b + b"".join(bytes([f, size, bt]) for f, size, bt in fields)
        body = defn(0, 101, [(253, 4, 0x86), (4, 4, 0x86), (5, 2, 0x84), (7, 1, 0x00), (12, 1, 0x00)])
        body += bytes([0]) + struct.pack("<IIHBB", 1000, 30000, 18, 0, 1)
        body += bytes([0]) + struct.pack("<IIHBB", 1030, 32000, 20, 0, 1)
        body += bytes([0]) + struct.pack("<IIHBB", 1060, 20000, 0, 0xFF, 0)  # отдых
        body += defn(1, 225, [(254, 4, 0x86), (0, 4, 0x86), (3, 2, 0x84), (4, 2, 0x84), (5, 1, 0x00), (7, 2, 0x84)])
        body += bytes([1]) + struct.pack("<IIHHBH", 2000, 45000, 8, 80 * 16, 1, 0)
        fit = struct.pack("<BBHI4s", 12, 0x20, 2100, len(body), b".FIT") + body + b"\x00\x00"
        p = server.details.fitparse.parse(fit)
        self.assertEqual([x["active"] for x in p["lengths"]], [True, True, False])
        self.assertEqual(p["summary"]["swolf"], 50.0)  # (30+18 + 32+20) / 2
        self.assertEqual(p["sets"][0], {"index": 1, "timerSec": 45.0, "reps": 8, "weightKg": 80.0, "active": True, "category": "BENCH_PRESS"})

    def test_channel_notes(self):
        notes = server.notes
        server.hello(self.ident(ADMIN), {})
        server.hello(self.ident(OTHER), {})
        ch = {"id": -1001234567890, "type": "channel", "title": "День за днём"}
        add = lambda who, st="administrator": server.handle_update({"my_chat_member": {"chat": ch, "from": who, "date": 1796200000, "new_chat_member": {"status": st}}})
        post = lambda mid, text, edited=False, chat=ch, **kw: server.handle_update({("edited_channel_post" if edited else "channel_post"): {"chat": chat, "message_id": mid, "date": 1796220000, **({"text": text} if text is not None else {}), **kw}})
        # Пост до подключения и из чужого канала — не берём.
        post(1, "до подключения")
        add(ADMIN)
        self.assertEqual(server.META["channels"]["-1001234567890"]["uid"], "111")
        self.assertIn("подключён", self.sent[-1][1]["text"])
        add(OTHER)  # чужой не перехватит уже привязанный канал
        self.assertEqual(server.META["channels"]["-1001234567890"]["uid"], "111")
        post(2, "День 12. Устал, сравниваю себя с другими")
        post(3, None, caption="Фото с пробежки", photo=[{"file_id": "x"}])
        post(4, None, photo=[{"file_id": "y"}])  # без текста — нечего хранить
        post(5, "чужой", chat={"id": -1009, "type": "channel", "title": "X"})
        post(2, "День 12. Устал, но доволен", edited=True)
        st = notes.status("111")
        self.assertEqual((st["count"], st["ai"], st["channels"][0]["title"]), (2, True, "День за днём"))
        self.assertEqual(notes.status("222")["count"], 0)
        day = notes._local(1796220000).date().isoformat()
        v = notes.view("111", {"from": day, "to": day})
        self.assertEqual([n["text"] for n in v["notes"]], ["День 12. Устал, но доволен", "Фото с пробежки"])
        self.assertEqual(v["notes"][0]["link"], "https://t.me/c/1234567890/2")
        self.assertTrue(v["notes"][0]["edited"])
        self.assertNotIn("photo", json.dumps(v))
        # MCP: инструмент только на чтение, виден и ключу без записи.
        tool = next(t for t in server.agent.TOOLS if t["name"] == "get_notes")
        self.assertTrue(tool["annotations"]["readOnlyHint"])
        out = server.agent.call_tool({"uid": "111", "scope": "read"}, "get_notes", {"from": day, "to": day})
        self.assertIn("Устал, но доволен", out["content"][0]["text"])
        # Переключатель: ИИ не видит, посты остаются.
        notes.set_cfg("111", {"ai": False})
        self.assertFalse(notes.view("111", {})["enabled"])
        self.assertNotIn("notes", server.agent.context_view("111"))
        notes.set_cfg("111", {"ai": True})
        # Чужой не отвяжет, свой — отвязывает и стирает посты, бот выходит из канала.
        with self.assertRaises(server.ApiError):
            notes.unlink("222", {"id": "-1001234567890"})
        notes.unlink("111", {"id": "-1001234567890"})
        self.assertEqual(self.sent[-1], ("leaveChat", {"chat_id": -1001234567890}))
        self.assertEqual(notes.status("111")["count"], 0)
        post(6, "после отключения")
        self.assertEqual(notes.status("111")["count"], 0)
        # Удаление аккаунта стирает всё.
        add(ADMIN)
        post(7, "ещё")
        server.delete_account("111")
        self.assertEqual(server.META["channels"], {})
        self.assertFalse(os.path.exists(notes._path("111")))

    def test_widgets_not_allowed_backoff(self):
        import io
        import urllib.error
        server.hello(self.ident(ADMIN), {})
        calls = []

        def api(method, params, timeout=10):
            calls.append(method)
            if method == "sendWidget":
                raise urllib.error.HTTPError("u", 400, "Bad Request", {}, io.BytesIO(b'{"ok":false,"description":"Bad Request: INPUT_MEDIA_WIDGET_NOT_ALLOWED"}'))
            return {}
        server.bot_api = api
        self.addCleanup(lambda: server.META.pop("widgetsOffUntil", None))
        with self.assertRaisesRegex(RuntimeError, "WIDGET_NOT_ALLOWED"):
            server.widget.send("111", "day", "{}", "c", "b", "https://x/")
        # Сутки виджеты не пробуем — сразу запасной текст, без лишнего запроса.
        with self.assertRaisesRegex(RuntimeError, "widgets_off"):
            server.widget.send("111", "day", "{}", "c", "b", "https://x/")
        self.assertEqual(calls, ["sendWidget"])

    def test_garmin_auto_import(self):
        morning = server.morning
        server.hello(self.ident(ADMIN), {})
        server.sync("111", {"since": 0, "changes": [{"c": "sessions", "id": "x", "ts": 1, "data": {"id": "x", "date": "2026-11-20", "kind": "cardio"}}]})
        acts = [{"activityId": 25190042001, "activityName": "Убуд Бег", "startTimeLocal": "2026-11-25 06:02:59",
                 "activityType": {"typeKey": "running"}, "distance": 5009.97, "duration": 2355.7, "movingDuration": 2079.9, "averageHR": 151, "calories": 478, "directWorkoutRpe": 70},
                {"activityId": 7, "activityName": None, "startTimeLocal": "2026-11-25 18:00:00", "activityType": {"typeKey": "walking"}, "duration": 1800,
                 "startLatitude": -8.5, "startLongitude": 115.26, "hasPolyline": True},
                {"activityId": 8, "activityName": "Ходьба", "startTimeLocal": "2026-11-25 19:00:00", "activityType": {"typeKey": "walking"}, "duration": 3000, "distance": 3790}]
        morning.garmin_get = lambda path, params=None: acts
        def no_fit(path):
            raise RuntimeError("offline")
        morning.garmin_raw = no_fit
        r = morning.import_new("111")
        self.assertEqual(r["added"], ["25190042001", "7", "8"])
        inbox = [c["data"] for c in server.sync("111", {"since": 0, "changes": []})["changes"] if c["c"] == "inbox" and c["data"]]
        self.assertEqual(len(inbox), 1)  # один день — одна пачка
        ws = {w["source"]["externalId"]: w for w in inbox[0]["payload"]["workouts"]}
        run = ws["25190042001"]
        self.assertEqual((run["kind"], run["cardioKind"], run["time"], run["summary"]["distanceM"], run["summary"]["movingSec"]), ("cardio", "run", "06:02", 5009.97, 2079.9))
        self.assertEqual(run["rpe"], 7)  # самооценка на часах: Garmin хранит ×10
        self.assertNotIn("rpe", ws["7"])
        walk = ws["7"]
        self.assertEqual(walk["cardioKind"], "Прогулка")
        self.assertEqual(ws["8"]["cardioKind"], "treadmill")  # «Ходьба» без GPS — дорожка
        self.assertEqual(morning.import_new("111")["added"], [])  # уже видели — без повтора
        # По виджету на тренировку, с кнопкой на неё.
        msgs = [p for m, p in self.sent if m == "sendWidget"]
        self.assertEqual(len(msgs), 3)
        self.assertEqual(msgs[0]["caption"], "Тренировка записалась: Убуд Бег · 35 мин · 5,0 км · пульс 151 · 478 ккал")
        d = json.loads(msgs[0]["chat_data"])
        self.assertEqual((d["n"], d["t"], d["k"], d["d"], d["p"], d["hr"], d["c"]), ("Убуд Бег", "06:02", "run", 5010, 415, [151, None], 478))
        self.assertTrue(msgs[0]["reply_markup"]["inline_keyboard"][0][0]["web_app"]["url"].endswith("?open=garmin%3A25190042001"))
        self.assertTrue(msgs[2]["reply_markup"]["inline_keyboard"][0][0]["web_app"]["url"].endswith("?open=garmin%3A8"))
        self.assertEqual(server.META["garmin_import"]["111"]["outbox"], [])
        # Telegram недоступен — сообщение ждёт и уходит на следующем круге, один раз.
        def down(method, params, timeout=10):
            raise RuntimeError("down")
        server.bot_api = down
        acts[:] = [{"activityId": 9, "activityName": "Вело", "startTimeLocal": "2026-11-26 07:00:00", "activityType": {"typeKey": "cycling"}, "duration": 3600, "distance": 24300}]
        morning.import_new("111")
        self.assertEqual(len(server.META["garmin_import"]["111"]["outbox"]), 1)
        server.bot_api = self.sent
        self.assertEqual(morning.flush_outbox("111"), 1)
        self.assertEqual(morning.flush_outbox("111"), 0)
        self.assertIn("Тренировка записалась: Вело · 1 ч 00 мин · 24,3 км", self.sent[-1][1]["caption"])
        # Виджет не принят — тот же текст обычным сообщением.
        def old_api(method, params, timeout=10):
            if method == "sendWidget":
                raise RuntimeError(method)
            return self.sent(method, params, timeout)
        server.bot_api = old_api
        acts[:] = [{"activityId": 10, "activityName": "Йога", "startTimeLocal": "2026-11-26 09:00:00", "activityType": {"typeKey": "yoga"}, "duration": 1800}]
        morning.import_new("111")
        self.assertEqual(self.sent[-1][0], "sendMessage")
        self.assertTrue(self.sent[-1][1]["text"].startswith("Тренировка записалась: Йога · 30 мин"))


if __name__ == "__main__":
    unittest.main()
