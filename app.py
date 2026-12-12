#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
NBA 今日勝率清單

雙擊 start.bat 就會執行這個程式：
  1. 讀專案資料夾裡的狀態檔（球隊評分、得分/失分率、預測紀錄）
  2. 向 ESPN 抓最近比賽結果與接下來賽程
  3. 已結束的比賽：更新球隊評分、結算先前記錄的預測
  4. 還沒開打的比賽：算出選誰、勝率%、預測贏幾分、預測總分，寫進紀錄檔
  5. 開本機網頁並自動打開瀏覽器

只用 Python 標準函式庫，不用安裝任何套件。

模型（白話）：
  每隊有一個強弱評分。打完一場，贏的加分、輸的扣分，
  贏強隊加得多、輸弱隊扣得多，贏越多分調整越大。
  主場有加分；休息越少扣分越多（昨天有打扣最多、休息一天扣少一點）。
  每個球員有一個價值分數；主力缺陣，球隊實力扣掉他的價值，
  傷兵名單每天向 ESPN 抓，確定缺陣全扣、出賽成疑扣一半。
  兩隊評分差換算成勝率與預測贏幾分；
  預測總分用兩隊的得分率與失分率估計。
  參數用前 2,460 場調好（只看調參段成績），
  再用後 342 場考試（考試只考一次、不挑參數）：
  猜對 66.1%、log loss 0.6221、Brier 0.2164，
  「永遠猜主隊贏」只有 51.2%。
  另外每天收集 ESPN 的勝率預測存檔，累積資料之後驗證它能不能幫忙。
"""

import argparse
import csv
import html
import json
import math
import os
import re
import sys
import threading
import unicodedata
import urllib.request
import webbrowser
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timedelta, timezone
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

# ---------------------------------------------------------------- 模型參數
# 用前 2,460 場調參段挑出（時間序驗證，只看調參段 log loss），
# 後 342 場考試段未參與挑選。加強紀錄（2026-12-11）：
# 休息天數分級（0 天扣 25、1 天扣 10）與參數再調，驗證 log loss
# 0.5954 -> 0.5942、猜對 68.6% -> 69.0%；比賽密度與機率收縮驗證無進步，未採用。
K_FACTOR = 10.0         # 每場比賽評分調整速度
HOME_ADV = 35.0         # 主場優勢（評分點）
B2B_PENALTY = 25.0      # 休息 0 天（背靠背）扣分（評分點）
REST1_PENALTY = 10.0    # 休息 1 天扣分（評分點）
SEASON_CARRY = 0.45     # 新球季評分保留比例（其餘拉回平均）
PROB_SCALE = 300.0      # 評分差換算勝率的比例
MARGIN_COEF = 0.06      # 評分差換算預測分差（分/評分點）
TOTAL_ALPHA = 0.09      # 得分/失分率更新速度
TOTAL_SHRINK = 1.1      # 總分預測放大係數
LEAGUE_PTS = 114.0      # 聯盟平均單隊得分（初始值）
BASE_RATING = 1500.0

# 球員缺陣調整參數（同樣只用調參段驗證挑出）：
# 驗證 log loss 0.5942 -> 0.5823、猜對 69.0% -> 69.3%；
# 考試 log loss 0.6232 -> 0.6221、猜對 66.1% 不變。
ADJ_COEF = 5.0          # 缺陣價值換算評分點的係數
PRIOR_MIN = 150.0       # 球員價值向聯盟平均收縮的強度（分鐘）
DECAY_GAMES = 15.0      # 球員價值半衰期（出賽場數）
EXP_WINDOW = 20         # 預期上場分鐘看最近幾場
REG_MIN = 6.0           # 預期分鐘達此值才算輪替球員
REPL_PM = 0.10          # 替補球員每分鐘價值
LEAGUE_GS_PM = 0.30     # 聯盟平均每分鐘價值
RAMP_GAMES = 30         # 球季前幾場調整力道漸增到全開

MODEL_VERSION = "elo3-2026-12-11"
EXAM = {
    "games": 342, "accuracy": 0.661, "logloss": 0.6221, "brier": 0.2164,
    "always_home": 0.512, "margin_mae": 11.16, "total_mae": 15.00,
}

BASE_DIR = Path(__file__).resolve().parent
DATA_DIR = BASE_DIR / "data"
SEED_CSV = DATA_DIR / "seed_games.csv"
SEED_MISSING = DATA_DIR / "seed_missing.csv"
SEED_PLAYERS = DATA_DIR / "seed_players.json"
STATE_FILE = DATA_DIR / "state.json"
PRED_FILE = DATA_DIR / "predictions.json"
BPI_FILE = DATA_DIR / "bpi_log.json"

TAIPEI = timezone(timedelta(hours=8))
EASTERN = timezone(timedelta(hours=-5))  # 日期歸屬用近似值即可

# ESPN 縮寫 -> 本程式縮寫
ESPN_ABBR = {"GS": "GSW", "NO": "NOP", "NY": "NYK",
             "SA": "SAS", "UTAH": "UTA", "WSH": "WAS"}

TEAM_ZH = {
    "ATL": "老鷹", "BKN": "籃網", "BOS": "塞爾提克", "CHA": "黃蜂",
    "CHI": "公牛", "CLE": "騎士", "DAL": "獨行俠", "DEN": "金塊",
    "DET": "活塞", "GSW": "勇士", "HOU": "火箭", "IND": "溜馬",
    "LAC": "快艇", "LAL": "湖人", "MEM": "灰熊", "MIA": "熱火",
    "MIL": "公鹿", "MIN": "灰狼", "NOP": "鵜鶘", "NYK": "尼克",
    "OKC": "雷霆", "ORL": "魔術", "PHI": "76人", "PHX": "太陽",
    "POR": "拓荒者", "SAC": "國王", "SAS": "馬刺", "TOR": "暴龍",
    "UTA": "爵士", "WAS": "巫師",
}

# ESPN 傷兵名單的球隊全名 -> 本程式縮寫
ESPN_TEAM_NAME = {
    "Atlanta Hawks": "ATL", "Boston Celtics": "BOS", "Brooklyn Nets": "BKN",
    "Charlotte Hornets": "CHA", "Chicago Bulls": "CHI",
    "Cleveland Cavaliers": "CLE", "Dallas Mavericks": "DAL",
    "Denver Nuggets": "DEN", "Detroit Pistons": "DET",
    "Golden State Warriors": "GSW", "Houston Rockets": "HOU",
    "Indiana Pacers": "IND", "LA Clippers": "LAC",
    "Los Angeles Clippers": "LAC", "Los Angeles Lakers": "LAL",
    "Memphis Grizzlies": "MEM", "Miami Heat": "MIA",
    "Milwaukee Bucks": "MIL", "Minnesota Timberwolves": "MIN",
    "New Orleans Pelicans": "NOP", "New York Knicks": "NYK",
    "Oklahoma City Thunder": "OKC", "Orlando Magic": "ORL",
    "Philadelphia 76ers": "PHI", "Phoenix Suns": "PHX",
    "Portland Trail Blazers": "POR", "Sacramento Kings": "SAC",
    "San Antonio Spurs": "SAS", "Toronto Raptors": "TOR",
    "Utah Jazz": "UTA", "Washington Wizards": "WAS",
}


# ---------------------------------------------------------------- 基本工具
def season_of(date_et):
    """美東日期 -> 球季標籤，例如 2026-27。"""
    y = date_et.year if date_et.month >= 9 else date_et.year - 1
    return "%d-%02d" % (y, (y + 1) % 100)


def load_json(path, default):
    try:
        with open(path, "r", encoding="utf-8") as f:
            return json.load(f)
    except Exception:
        return default


def save_json(path, obj):
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_suffix(".tmp")
    with open(tmp, "w", encoding="utf-8") as f:
        json.dump(obj, f, ensure_ascii=False, indent=1)
    os.replace(tmp, path)


def new_state():
    return {
        "version": MODEL_VERSION,
        "season": None,
        "ratings": {}, "off": {}, "def": {}, "last_played": {},
        "processed_ids": [], "processed_keys": [],
        "schedule_cache": [], "last_fetch": None, "fetch_ok": False,
        "seeded": False,
        # 球員層級：players 以姓名 key 為準；team_games 本季各隊已打場數
        "players": {}, "team_games": {}, "player_season": None,
        "boxscore_ids": [], "players_seeded": False,
    }


# ---------------------------------------------------------------- 模型核心
def regress_to_mean(state):
    """新球季：評分與得分率拉回聯盟平均。"""
    for t in state["ratings"]:
        state["ratings"][t] = BASE_RATING + SEASON_CARRY * (state["ratings"][t] - BASE_RATING)
    for key in ("off", "def"):
        for t in state[key]:
            state[key][t] = LEAGUE_PTS + 0.7 * (state[key][t] - LEAGUE_PTS)


def rest_penalty(rest_days):
    """休息天數扣分：0 天（背靠背）扣最多，1 天扣少一點，2 天以上不扣。"""
    if rest_days <= 0:
        return B2B_PENALTY
    if rest_days == 1:
        return REST1_PENALTY
    return 0.0


def rating_diff(state, home, away, home_rest, away_rest):
    rh = state["ratings"].get(home, BASE_RATING)
    ra = state["ratings"].get(away, BASE_RATING)
    return rh - ra + HOME_ADV + rest_penalty(away_rest) - rest_penalty(home_rest)


def predict(state, home, away, home_rest, away_rest, adj_diff=0.0):
    diff = rating_diff(state, home, away, home_rest, away_rest) + adj_diff
    p_home = 1.0 / (1.0 + 10.0 ** (-diff / PROB_SCALE))
    margin = diff * MARGIN_COEF  # 正數 = 主隊預測贏幾分
    ho = state["off"].get(home, LEAGUE_PTS)
    hd = state["def"].get(home, LEAGUE_PTS)
    ao = state["off"].get(away, LEAGUE_PTS)
    ad = state["def"].get(away, LEAGUE_PTS)
    raw_total = (ho + ad) / 2.0 + (ao + hd) / 2.0
    total = 2 * LEAGUE_PTS + TOTAL_SHRINK * (raw_total - 2 * LEAGUE_PTS)
    return p_home, margin, total


def apply_result(state, home, away, home_pts, away_pts, home_rest, away_rest,
                 date_et, adj_diff=0.0):
    """一場打完：更新評分與得分/失分率。adj_diff 是該場的缺陣調整（評分點）。"""
    season = season_of(date_et)
    if state["season"] is not None and season != state["season"]:
        regress_to_mean(state)
    state["season"] = season

    diff = rating_diff(state, home, away, home_rest, away_rest) + adj_diff
    p_home = 1.0 / (1.0 + 10.0 ** (-diff / PROB_SCALE))
    y = 1.0 if home_pts > away_pts else 0.0
    win_diff = diff if y else -diff
    mov_mult = math.log(abs(home_pts - away_pts) + 1) * (2.2 / (0.001 * win_diff + 2.2))
    delta = K_FACTOR * mov_mult * (y - p_home)
    state["ratings"][home] = state["ratings"].get(home, BASE_RATING) + delta
    state["ratings"][away] = state["ratings"].get(away, BASE_RATING) - delta

    for team, scored, allowed in ((home, home_pts, away_pts), (away, away_pts, home_pts)):
        off = state["off"].get(team, LEAGUE_PTS)
        dfn = state["def"].get(team, LEAGUE_PTS)
        state["off"][team] = off + TOTAL_ALPHA * (scored - off)
        state["def"][team] = dfn + TOTAL_ALPHA * (allowed - dfn)
        state["last_played"][team] = date_et.isoformat()


def seed_from_history(state):
    """第一次執行：重播歷史種子資料，建立目前評分（含缺陣調整，與驗證一致）。"""
    if state.get("seeded") or not SEED_CSV.exists():
        return
    last_played = {}
    team_games = {}
    season = None
    missing = {}
    if SEED_MISSING.exists():
        with open(SEED_MISSING, "r", encoding="utf-8", newline="") as f:
            for row in csv.DictReader(f):
                missing["%s|%s|%s" % (row["date"], row["away"], row["home"])] = (
                    float(row["home_missing"]), float(row["away_missing"]))
    with open(SEED_CSV, "r", encoding="utf-8", newline="") as f:
        for row in csv.DictReader(f):
            date_et = datetime.strptime(row["date"], "%Y-%m-%d").date()
            if season is not None and row["season"] != season:
                team_games = {}
            season = row["season"]

            def rest(team):
                prev = last_played.get(team)
                return (date_et - prev).days - 1 if prev else 4

            def scale(team):
                return min(1.0, team_games.get(team, 0) / RAMP_GAMES)

            home_missing, away_missing = missing.get(
                "%s|%s|%s" % (row["date"], row["away"], row["home"]), (0.0, 0.0))
            adj_diff = -ADJ_COEF * (
                scale(row["home"]) * home_missing
                - scale(row["away"]) * away_missing)
            apply_result(
                state, row["home"], row["away"],
                int(row["home_pts"]), int(row["away_pts"]),
                rest(row["home"]), rest(row["away"]), date_et,
                adj_diff=adj_diff,
            )
            last_played[row["home"]] = date_et
            last_played[row["away"]] = date_et
            team_games[row["home"]] = team_games.get(row["home"], 0) + 1
            team_games[row["away"]] = team_games.get(row["away"], 0) + 1
            key = "%s|%s|%s" % (row["date"], row["away"], row["home"])
            state["processed_keys"].append(key)
    state["seeded"] = True


# ---------------------------------------------------------------- 球員層級
def name_key(name):
    """球員姓名正規化，ESPN 與種子檔對照用。"""
    s = unicodedata.normalize("NFKD", name).encode("ascii", "ignore").decode()
    s = re.sub(r"[^a-z ]", "", s.lower()).strip()
    parts = [p for p in s.split() if p not in ("jr", "sr", "ii", "iii", "iv")]
    return " ".join(parts)


def seed_players(state):
    """第一次執行：載入球員種子（價值與上場分鐘紀錄）。"""
    if state.get("players_seeded") or not SEED_PLAYERS.exists():
        return
    seed = load_json(SEED_PLAYERS, {})
    state["players"] = seed.get("players", {})
    state["team_games"] = seed.get("team_games", {})
    state["player_season"] = seed.get("season")
    state["seed_through"] = seed.get("through", "")
    state["players_seeded"] = True


def player_value(player):
    """球員每分鐘價值（向聯盟平均收縮）。"""
    return ((player["gs"] + PRIOR_MIN * LEAGUE_GS_PM)
            / (player["min"] + PRIOR_MIN))


def expected_minutes(player, team):
    lst = player.get("teams", {}).get(team, [])
    return sum(lst) / len(lst) if lst else 0.0


def missing_value(state, team, absent):
    """缺陣損失：absent = {姓名key: 權重}（確定缺陣 1、出賽成疑 0.5）。

    回傳 (損失值, 缺陣主力姓名清單)。損失值乘上 ADJ_COEF 與球季漸進
    比例後才是評分點。
    """
    total = 0.0
    names = []
    for key, weight in absent.items():
        player = state["players"].get(key)
        if not player:
            continue
        exp_min = expected_minutes(player, team)
        if exp_min < REG_MIN:
            continue
        loss = max(0.0, player_value(player) - REPL_PM) * exp_min * weight
        total += loss
        if exp_min >= 15:
            names.append((loss, player["name"]))
    names.sort(reverse=True)
    return total, [n for _l, n in names[:4]]


def adj_diff_for(state, home, away, injuries):
    """一場比賽的缺陣調整（評分點，正數對主隊有利）與缺陣名單。"""
    def scale(team):
        return min(1.0, state["team_games"].get(team, 0) / RAMP_GAMES)

    home_loss, home_names = missing_value(state, home, injuries.get(home, {}))
    away_loss, away_names = missing_value(state, away, injuries.get(away, {}))
    adj = -ADJ_COEF * (scale(home) * home_loss - scale(away) * away_loss)
    return adj, home_names, away_names


def game_score(pts, fgm, fga, ftm, fta, orb, drb, stl, ast, blk, pf, tov):
    return (pts + 0.4 * fgm - 0.7 * fga - 0.4 * (fta - ftm)
            + 0.7 * orb + 0.3 * drb + stl + 0.7 * ast + 0.7 * blk
            - 0.4 * pf - tov)


def apply_boxscore(state, team, rows, date_et):
    """一場打完：更新該隊球員價值與上場分鐘紀錄。rows = [(姓名, 分鐘, 價值分)]"""
    season = season_of(date_et)
    if state.get("player_season") is not None and season != state["player_season"]:
        # 新球季：球員價值與分鐘紀錄重置（驗證顯示舊價值弊大於利）
        state["players"] = {}
        state["team_games"] = {}
    state["player_season"] = season
    decay = 0.5 ** (1.0 / DECAY_GAMES)
    played = {}
    for name, mins, gs in rows:
        if mins > 0:
            played[name_key(name)] = (name, mins, gs)
    known = {k for k, p in state["players"].items()
             if team in p.get("teams", {})} | set(played)
    for key in known:
        player = state["players"].setdefault(
            key, {"name": played.get(key, (key,))[0], "gs": 0.0, "min": 0.0,
                  "teams": {}})
        lst = player["teams"].setdefault(team, [])
        lst.append(round(played[key][1], 1) if key in played else 0.0)
        if len(lst) > EXP_WINDOW:
            del lst[:len(lst) - EXP_WINDOW]
    for key, (name, mins, gs) in played.items():
        player = state["players"][key]
        player["name"] = name
        player["gs"] = player["gs"] * decay + gs
        player["min"] = player["min"] * decay + mins
    state["team_games"][team] = state["team_games"].get(team, 0) + 1


# ---------------------------------------------------------------- ESPN 抓取
def fetch_day(date_str):
    url = ("https://site.api.espn.com/apis/site/v2/sports/basketball/"
           "nba/scoreboard?dates=%s&limit=100" % date_str)
    req = urllib.request.Request(url, headers={"User-Agent": "Mozilla/5.0"})
    with urllib.request.urlopen(req, timeout=15) as resp:
        data = json.load(resp)
    events = []
    for e in data.get("events", []):
        try:
            comp = e["competitions"][0]
            home = away = None
            for c in comp["competitors"]:
                abbr = ESPN_ABBR.get(c["team"]["abbreviation"], c["team"]["abbreviation"])
                info = (abbr, int(c.get("score") or 0))
                if c["homeAway"] == "home":
                    home = info
                else:
                    away = info
            tip = datetime.strptime(e["date"], "%Y-%m-%dT%H:%MZ").replace(tzinfo=timezone.utc)
            status = e["status"]["type"]
            events.append({
                "id": str(e["id"]),
                "tip_utc": tip.isoformat(),
                "date_et": tip.astimezone(EASTERN).date().isoformat(),
                "home": home[0], "away": away[0],
                "home_score": home[1], "away_score": away[1],
                "state": status["state"],  # pre / in / post
                "completed": bool(status.get("completed")),
            })
        except Exception:
            continue
    return events


def fetch_schedule(state):
    """抓最近與接下來幾天的賽程。回傳 (events, 成功與否)。"""
    today_et = datetime.now(EASTERN).date()
    start = today_et - timedelta(days=16)
    if state.get("last_fetch"):
        try:
            last = datetime.fromisoformat(state["last_fetch"]).astimezone(EASTERN).date()
            start = min(start, last - timedelta(days=3))
        except Exception:
            pass
    start = max(start, today_et - timedelta(days=45))
    days = []
    d = start
    while d <= today_et + timedelta(days=3):
        days.append(d.strftime("%Y%m%d"))
        d += timedelta(days=1)
    events, ok = [], False
    try:
        with ThreadPoolExecutor(max_workers=8) as pool:
            for day_events in pool.map(fetch_day, days):
                events.extend(day_events)
        ok = True
    except Exception:
        ok = False
    if ok and events:
        # 去重、排序
        by_id = {e["id"]: e for e in events}
        events = sorted(by_id.values(), key=lambda e: e["tip_utc"])
        state["schedule_cache"] = events
        state["last_fetch"] = datetime.now(timezone.utc).isoformat()
        state["fetch_ok"] = True
        return events, True
    state["fetch_ok"] = False
    return state.get("schedule_cache", []), False


def fetch_injuries():
    """抓 ESPN 傷兵名單。回傳 {球隊縮寫: {姓名key: 權重}}，抓不到回傳 {}。

    確定缺陣（Out/Suspension）權重 1，出賽成疑（Day-To-Day）權重 0.5。
    """
    url = ("https://site.api.espn.com/apis/site/v2/sports/basketball/"
           "nba/injuries")
    req = urllib.request.Request(url, headers={"User-Agent": "Mozilla/5.0"})
    try:
        with urllib.request.urlopen(req, timeout=15) as resp:
            data = json.load(resp)
    except Exception:
        return {}
    out = {}
    for team in data.get("injuries", []):
        abbr = ESPN_TEAM_NAME.get(team.get("displayName", ""))
        if not abbr:
            continue
        for inj in team.get("injuries", []):
            status = inj.get("status", "")
            if status in ("Out", "Suspension"):
                weight = 1.0
            elif status == "Day-To-Day":
                weight = 0.5
            else:
                continue
            name = inj.get("athlete", {}).get("displayName", "")
            if name:
                out.setdefault(abbr, {})[name_key(name)] = weight
    return out


def fetch_boxscore(game_id):
    """抓一場已結束比賽的球員數據。回傳 {球隊縮寫: [(姓名, 分鐘, 價值分)]}。

    抓不到回傳 None（下次執行再試）。
    """
    url = ("https://site.api.espn.com/apis/site/v2/sports/basketball/"
           "nba/summary?event=%s" % game_id)
    req = urllib.request.Request(url, headers={"User-Agent": "Mozilla/5.0"})
    try:
        with urllib.request.urlopen(req, timeout=15) as resp:
            data = json.load(resp)
        result = {}
        for team_block in data["boxscore"]["players"]:
            abbr = ESPN_ABBR.get(team_block["team"]["abbreviation"],
                                 team_block["team"]["abbreviation"])
            stats = team_block["statistics"][0]
            labels = stats["labels"]
            idx = {label: i for i, label in enumerate(labels)}
            rows = []
            for athlete in stats["athletes"]:
                s = athlete["stats"]
                if not s:
                    continue

                def num(label):
                    try:
                        return float(s[idx[label]] or 0)
                    except Exception:
                        return 0.0

                def made_att(label):
                    try:
                        made, att = s[idx[label]].split("-")
                        return float(made), float(att)
                    except Exception:
                        return 0.0, 0.0

                fgm, fga = made_att("FG")
                ftm, fta = made_att("FT")
                gs = game_score(num("PTS"), fgm, fga, ftm, fta,
                                num("OREB"), num("DREB"), num("STL"),
                                num("AST"), num("BLK"), num("PF"), num("TO"))
                rows.append((athlete["athlete"]["displayName"],
                             num("MIN"), gs))
            result[abbr] = rows
        return result or None
    except Exception:
        return None


# ---------------------------------------------------------------- 更新流程
def rest_days(team, game_date_et, team_dates):
    """距上一場休息幾天（0 = 背靠背）。查不到上一場就當休息充足。"""
    prev = [d for d in team_dates.get(team, []) if d < game_date_et]
    if not prev:
        return 4
    return (game_date_et - max(prev)).days - 1


def update(state, predictions, events, injuries=None):
    """處理已結束比賽、結算預測、為未開打比賽建立預測。"""
    injuries = injuries or {}
    processed_ids = set(state["processed_ids"])
    processed_keys = set(state["processed_keys"])
    boxscore_ids = set(state.get("boxscore_ids", []))
    seed_through = state.get("seed_through") or ""
    pred_by_id = {p["game_id"]: p for p in predictions}

    # 每隊比賽日期（判斷背靠背用，含已排定的未來比賽）
    team_dates = {}
    for team, d in state["last_played"].items():
        team_dates.setdefault(team, []).append(
            datetime.strptime(d, "%Y-%m-%d").date())
    for e in events:
        d = datetime.strptime(e["date_et"], "%Y-%m-%d").date()
        for team in (e["home"], e["away"]):
            if d not in team_dates.setdefault(team, []):
                team_dates[team].append(d)

    # 1) 已結束且未處理：更新評分、結算預測
    for e in sorted(events, key=lambda x: x["tip_utc"]):
        if not e["completed"]:
            continue
        key = "%s|%s|%s" % (e["date_et"], e["away"], e["home"])
        date_et = datetime.strptime(e["date_et"], "%Y-%m-%d").date()
        if e["id"] not in processed_ids and key not in processed_keys:
            pred = pred_by_id.get(e["id"])
            adj = pred.get("adj_diff", 0.0) if pred else 0.0
            apply_result(
                state, e["home"], e["away"], e["home_score"], e["away_score"],
                rest_days(e["home"], date_et, team_dates),
                rest_days(e["away"], date_et, team_dates),
                date_et, adj_diff=adj,
            )
            processed_ids.add(e["id"])
            processed_keys.add(key)
            if pred and not pred.get("settled"):
                home_won = e["home_score"] > e["away_score"]
                pred["settled"] = True
                pred["home_score"] = e["home_score"]
                pred["away_score"] = e["away_score"]
                pred["hit"] = (pred["pick"] == e["home"]) == home_won
        # 球員數據（種子日期之後的比賽才抓，種子已含之前的）
        if e["id"] not in boxscore_ids and e["date_et"] > seed_through:
            box = fetch_boxscore(e["id"])
            if box:
                for team in (e["home"], e["away"]):
                    if team in box:
                        apply_boxscore(state, team, box[team], date_et)
                boxscore_ids.add(e["id"])

    # 2) 未開打：建立預測（同一場只預測一次）
    now = datetime.now(timezone.utc)
    for e in events:
        if e["state"] != "pre" or e["id"] in pred_by_id:
            continue
        tip = datetime.fromisoformat(e["tip_utc"])
        if tip < now - timedelta(hours=6) or tip > now + timedelta(hours=36):
            continue
        date_et = datetime.strptime(e["date_et"], "%Y-%m-%d").date()
        adj, missing_home, missing_away = adj_diff_for(
            state, e["home"], e["away"], injuries)
        p_home, margin, total = predict(
            state, e["home"], e["away"],
            rest_days(e["home"], date_et, team_dates),
            rest_days(e["away"], date_et, team_dates),
            adj_diff=adj,
        )
        pick = e["home"] if p_home >= 0.5 else e["away"]
        pred = {
            "game_id": e["id"], "tip_utc": e["tip_utc"], "date_et": e["date_et"],
            "home": e["home"], "away": e["away"], "pick": pick,
            "prob": round(max(p_home, 1 - p_home), 4),
            "p_home": round(p_home, 4),
            "margin": round(abs(margin), 1), "total": round(total, 1),
            "adj_diff": round(adj, 2),
            "missing_home": missing_home, "missing_away": missing_away,
            "settled": False, "hit": None,
            "made_at": now.isoformat(),
        }
        predictions.append(pred)
        pred_by_id[e["id"]] = pred

    state["processed_ids"] = sorted(processed_ids)
    state["processed_keys"] = sorted(processed_keys)
    state["boxscore_ids"] = sorted(boxscore_ids)
    return state, predictions


# ---------------------------------------------------------------- ESPN 預測收集
def fetch_espn_projection(game_id):
    """抓 ESPN 對這場比賽的勝率預測（主隊勝率 0~1）。抓不到回傳 None。"""
    url = ("https://site.api.espn.com/apis/site/v2/sports/basketball/"
           "nba/summary?event=%s" % game_id)
    req = urllib.request.Request(url, headers={"User-Agent": "Mozilla/5.0"})
    with urllib.request.urlopen(req, timeout=15) as resp:
        data = json.load(resp)
    proj = data["predictor"]["homeTeam"]["gameProjection"]
    return float(proj) / 100.0


def collect_bpi(events, predictions, bpi_log):
    """收集 ESPN 對未開打比賽的勝率預測，只存檔、不影響目前預測。

    累積資料之後驗證 ESPN 預測能不能幫忙。抓取失敗就跳過，不影響主流程。
    """
    known = {row["game_id"] for row in bpi_log}
    now = datetime.now(timezone.utc)
    targets = []
    for e in events:
        if e["state"] != "pre" or e["id"] in known:
            continue
        tip = datetime.fromisoformat(e["tip_utc"])
        if tip < now - timedelta(hours=6) or tip > now + timedelta(hours=36):
            continue
        targets.append(e)
    if not targets:
        return bpi_log

    def grab(e):
        try:
            return e, fetch_espn_projection(e["id"])
        except Exception:
            return e, None

    with ThreadPoolExecutor(max_workers=8) as pool:
        for e, prob in pool.map(grab, targets):
            if prob is None:
                continue
            bpi_log.append({
                "game_id": e["id"], "tip_utc": e["tip_utc"],
                "home": e["home"], "away": e["away"],
                "espn_home_prob": round(prob, 4),
                "fetched_at": now.isoformat(),
            })
    return bpi_log


# ---------------------------------------------------------------- 網頁
def team_label(abbr):
    return "%s %s" % (TEAM_ZH.get(abbr, abbr), abbr)


def fmt_tip(tip_utc):
    tip = datetime.fromisoformat(tip_utc).astimezone(TAIPEI)
    today = datetime.now(TAIPEI).date()
    if tip.date() == today:
        day = "今天"
    elif tip.date() == today + timedelta(days=1):
        day = "明天"
    else:
        day = tip.strftime("%m/%d")
    return "%s %s" % (day, tip.strftime("%H:%M"))


def render_page(state, predictions, events):
    pred_by_id = {p["game_id"]: p for p in predictions}
    now = datetime.now(timezone.utc)
    upcoming, live, finished = [], [], []
    for e in events:
        tip = datetime.fromisoformat(e["tip_utc"])
        if e["completed"]:
            if tip > now - timedelta(days=3):
                finished.append(e)
        elif e["state"] == "in":
            live.append(e)
        elif tip > now - timedelta(hours=6) and tip < now + timedelta(hours=36):
            upcoming.append(e)

    def confidence(e):
        p = pred_by_id.get(e["id"])
        return p["prob"] if p else 0

    upcoming.sort(key=confidence, reverse=True)
    finished.sort(key=lambda e: e["tip_utc"], reverse=True)

    settled = [p for p in predictions if p.get("settled")]
    settled.sort(key=lambda p: p["tip_utc"])
    recent = settled[-30:]
    recent_hits = sum(1 for p in recent if p["hit"])

    def detail_html(e, p):
        """點開比賽看的詳細：預測內容、缺陣、（已結束）實際與誤差。"""
        if not p:
            return ""
        lines = []
        lines.append("預測選 %s，勝率 %.0f%%（主隊勝率 %.0f%%）" % (
            team_label(p["pick"]), p["prob"] * 100,
            p.get("p_home", 0) * 100))
        if e["completed"] and p.get("settled"):
            if p["pick"] == e["home"]:
                actual_margin = e["home_score"] - e["away_score"]
            else:
                actual_margin = e["away_score"] - e["home_score"]
            actual_total = e["home_score"] + e["away_score"]
            lines.append("分差：預測贏 %.1f 分，實際%s %d 分，誤差 %.1f 分" % (
                p["margin"], "贏" if actual_margin >= 0 else "輸",
                abs(actual_margin), abs(p["margin"] - actual_margin)))
            lines.append("總分：預測 %.0f 分，實際 %d 分，誤差 %.0f 分" % (
                p["total"], actual_total, abs(p["total"] - actual_total)))
            lines.append("結果：%s（%s %d : %d %s）" % (
                "猜中" if p["hit"] else "沒中",
                team_label(e["away"]), e["away_score"],
                e["home_score"], team_label(e["home"])))
        else:
            lines.append("預測分差：%s 贏 %.1f 分" % (
                team_label(p["pick"]), p["margin"]))
            lines.append("預測總分：%.0f 分" % p["total"])
        for side, key in (("客隊", "missing_away"), ("主隊", "missing_home")):
            names = p.get(key) or []
            lines.append("%s缺陣：%s" % (
                side, "、".join(names) if names else "無"))
        adj = p.get("adj_diff", 0)
        if adj:
            lines.append("缺陣調整：%+.1f 評分點（正數有利主隊）" % adj)
        if p.get("made_at"):
            made = datetime.fromisoformat(p["made_at"]).astimezone(TAIPEI)
            lines.append("預測時間：%s" % made.strftime("%m/%d %H:%M"))
        body = "".join('<div>%s</div>' % html.escape(x) for x in lines)
        return '<div class="detail">%s</div>' % body

    def match_cell(e, p, away_cls="", home_cls=""):
        label = ('<span class="%s">%s</span><span class="at">@</span>'
                 '<span class="%s">%s</span>' % (
                     away_cls, html.escape(team_label(e["away"])),
                     home_cls, html.escape(team_label(e["home"]))))
        if not p:
            return label
        return ('<details><summary title="點開看詳細">%s</summary>%s</details>'
                % (label, detail_html(e, p)))

    rows = []
    for e in upcoming:
        p = pred_by_id.get(e["id"])
        if not p:
            continue
        prob_pct = p["prob"] * 100
        missing_parts = []
        if p.get("missing_away"):
            missing_parts.append("%s 缺 %s" % (
                TEAM_ZH.get(e["away"], e["away"]),
                "、".join(p["missing_away"])))
        if p.get("missing_home"):
            missing_parts.append("%s 缺 %s" % (
                TEAM_ZH.get(e["home"], e["home"]),
                "、".join(p["missing_home"])))
        missing_note = ('<div class="note">%s</div>'
                        % html.escape("；".join(missing_parts))) if missing_parts else ""
        rows.append(
            '<tr>'
            '<td class="time">%s</td>'
            '<td class="match">%s%s</td>'
            '<td class="pick">%s</td>'
            '<td class="prob"><span class="prob-num">%.0f%%</span>'
            '<span class="bar"><span style="width:%.0f%%"></span></span></td>'
            '<td class="num">贏 %.1f 分</td>'
            '<td class="num">總分 %.0f</td>'
            '</tr>' % (
                fmt_tip(e["tip_utc"]),
                match_cell(e, p,
                           "picked" if p["pick"] == e["away"] else "",
                           "picked" if p["pick"] == e["home"] else ""),
                missing_note,
                html.escape(team_label(p["pick"])),
                prob_pct, prob_pct, p["margin"], p["total"],
            )
        )
    if not rows:
        rows.append('<tr><td colspan="6" class="empty">接下來幾天沒有未開打的比賽</td></tr>')

    live_rows = []
    for e in live:
        p = pred_by_id.get(e["id"])
        pick_txt = ("賽前選 %s（%.0f%%）" % (team_label(p["pick"]), p["prob"] * 100)) if p else ""
        live_rows.append(
            '<tr><td class="time">比賽中</td>'
            '<td class="match">%s</td>'
            '<td class="num">%d : %d</td><td class="note">%s</td></tr>' % (
                match_cell(e, p),
                e["away_score"], e["home_score"], html.escape(pick_txt)))

    fin_rows = []
    for e in finished[:15]:
        p = pred_by_id.get(e["id"])
        detail = ""
        if p and p.get("settled"):
            verdict = '<span class="hit">猜中</span>' if p["hit"] else '<span class="miss">沒中</span>'
            pick_txt = "選 %s %.0f%%" % (team_label(p["pick"]), p["prob"] * 100)
            # 分差/總分預測 vs 實際（分差以所選隊伍角度：正=贏，負=輸）
            if p["pick"] == e["home"]:
                actual_margin = e["home_score"] - e["away_score"]
            else:
                actual_margin = e["away_score"] - e["home_score"]
            actual_total = e["home_score"] + e["away_score"]
            margin_word = "贏" if actual_margin >= 0 else "輸"
            detail = ('<div class="note">分差預測贏 %.1f（實際%s %d，誤差 %.1f）'
                      '・總分預測 %.0f（實際 %d，誤差 %.0f）</div>' % (
                          p["margin"], margin_word, abs(actual_margin),
                          abs(p["margin"] - actual_margin),
                          p["total"], actual_total,
                          abs(p["total"] - actual_total)))
        elif p:
            verdict, pick_txt = "", "選 %s %.0f%%" % (team_label(p["pick"]), p["prob"] * 100)
        else:
            verdict, pick_txt = "", "（無賽前預測）"
        fin_rows.append(
            '<tr><td class="time">%s</td>'
            '<td class="match">%s%s</td>'
            '<td class="num">%d : %d</td>'
            '<td class="note">%s</td><td>%s</td></tr>' % (
                fmt_tip(e["tip_utc"]),
                match_cell(e, p),
                detail,
                e["away_score"], e["home_score"], html.escape(pick_txt), verdict))

    # 全部預測紀錄（已結算，新的在上；每場可點開看詳細）
    hist_rows = []
    for p in reversed(settled):
        if p.get("home_score") is None or p.get("away_score") is None:
            continue
        pseudo = {"home": p["home"], "away": p["away"], "completed": True,
                  "home_score": p["home_score"], "away_score": p["away_score"]}
        verdict = ('<span class="hit">猜中</span>' if p["hit"]
                   else '<span class="miss">沒中</span>')
        hist_rows.append(
            '<tr><td class="time">%s</td>'
            '<td class="match">%s</td>'
            '<td class="num">%d : %d</td>'
            '<td class="note">選 %s %.0f%%</td><td>%s</td></tr>' % (
                fmt_tip(p["tip_utc"]), match_cell(pseudo, p),
                p["away_score"], p["home_score"],
                html.escape(team_label(p["pick"])), p["prob"] * 100, verdict))
    hist_summary = ""
    if hist_rows:
        scored_all = [p for p in settled
                      if p.get("home_score") is not None
                      and p.get("away_score") is not None]
        hits_all = sum(1 for p in scored_all if p["hit"])
        def margin_err_all(p):
            actual = (p["home_score"] - p["away_score"]
                      if p["pick"] == p["home"]
                      else p["away_score"] - p["home_score"])
            return abs(p["margin"] - actual)
        hist_summary = (
            "共 %d 場，猜對 %d 場（%.0f%%），分差平均誤差 %.1f 分，"
            "總分平均誤差 %.1f 分" % (
                len(scored_all), hits_all,
                hits_all / len(scored_all) * 100,
                sum(margin_err_all(p) for p in scored_all) / len(scored_all),
                sum(abs(p["total"] - p["home_score"] - p["away_score"])
                    for p in scored_all) / len(scored_all)))

    updated = ""
    if state.get("last_fetch"):
        updated = datetime.fromisoformat(state["last_fetch"]).astimezone(TAIPEI).strftime("%m/%d %H:%M")
    banner = ""
    if not state.get("fetch_ok"):
        banner = '<div class="banner">資料抓取失敗，顯示上次抓到的資料（%s）。檢查網路後按「重新整理資料」。</div>' % updated

    record_chip = ""
    if recent:
        record_chip = '<span class="chip">近 %d 場猜對 %d 場</span>' % (len(recent), recent_hits)
        scored = [p for p in recent
                  if p.get("home_score") is not None and p.get("away_score") is not None]
        if scored:
            def margin_err(p):
                actual = (p["home_score"] - p["away_score"]
                          if p["pick"] == p["home"]
                          else p["away_score"] - p["home_score"])
                return abs(p["margin"] - actual)
            margin_mae = sum(margin_err(p) for p in scored) / len(scored)
            total_mae = sum(
                abs(p["total"] - p["home_score"] - p["away_score"])
                for p in scored) / len(scored)
            record_chip += ('<span class="chip">分差平均誤差 %.1f 分</span>'
                            '<span class="chip">總分平均誤差 %.1f 分</span>'
                            % (margin_mae, total_mae))

    return """<!DOCTYPE html>
<html lang="zh-Hant"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>NBA 今日勝率清單</title>
<style>
  * { box-sizing: border-box; }
  body { margin:0; background:#0d1117; color:#e6edf3;
         font-family:"Microsoft JhengHei","PingFang TC",system-ui,sans-serif; }
  .wrap { max-width:980px; margin:0 auto; padding:28px 18px 48px; }
  header { display:flex; align-items:baseline; gap:14px; flex-wrap:wrap;
           border-bottom:2px solid #f5a623; padding-bottom:14px; }
  h1 { font-size:26px; margin:0; letter-spacing:.5px; }
  .sub { color:#8b949e; font-size:13px; }
  .chip { background:#1c2430; border:1px solid #30363d; border-radius:999px;
          padding:3px 12px; font-size:13px; color:#f5a623; }
  .refresh { margin-left:auto; color:#f5a623; text-decoration:none; font-size:14px;
             border:1px solid #f5a623; border-radius:6px; padding:5px 14px; }
  .refresh:hover { background:#f5a623; color:#0d1117; }
  .banner { background:#3a2a10; border:1px solid #f5a623; color:#f5c66b;
            padding:10px 14px; border-radius:6px; margin:16px 0 0; font-size:14px; }
  h2 { font-size:16px; color:#8b949e; margin:30px 0 10px; font-weight:600;
       letter-spacing:2px; }
  table { width:100%%; border-collapse:collapse; font-variant-numeric:tabular-nums; }
  th { text-align:left; color:#8b949e; font-size:12px; font-weight:500;
       padding:6px 10px; border-bottom:1px solid #30363d; letter-spacing:1px; }
  td { padding:11px 10px; border-bottom:1px solid #1c2430; font-size:15px;
       vertical-align:middle; }
  tr:hover td { background:#11161d; }
  .time { color:#8b949e; white-space:nowrap; font-size:13px; }
  .match { white-space:nowrap; }
  .at { color:#8b949e; margin:0 8px; }
  .picked { color:#f5a623; font-weight:700; }
  .pick { color:#f5a623; font-weight:700; white-space:nowrap; }
  .prob { white-space:nowrap; min-width:170px; }
  .prob-num { font-size:24px; font-weight:700; margin-right:10px; }
  .bar { display:inline-block; width:80px; height:6px; background:#21262d;
         border-radius:3px; vertical-align:middle; overflow:hidden; }
  .bar span { display:block; height:100%%; background:#f5a623; }
  .num { white-space:nowrap; color:#c9d1d9; }
  .note { color:#8b949e; font-size:13px; white-space:nowrap; }
  details summary { cursor:pointer; list-style:none; }
  details summary::-webkit-details-marker { display:none; }
  details summary:hover { color:#f5a623; }
  details summary::after { content:" ▸"; color:#8b949e; font-size:12px; }
  details[open] summary::after { content:" ▾"; }
  .detail { margin:8px 0 2px; padding:10px 12px; background:#11161d;
            border:1px solid #21262d; border-radius:6px; color:#c9d1d9;
            font-size:13.5px; line-height:1.75; white-space:nowrap; }
  .hit { color:#3fb950; font-weight:700; }
  .miss { color:#f85149; font-weight:700; }
  .empty { color:#8b949e; text-align:center; padding:28px 0; }
  footer { color:#6e7681; font-size:12.5px; line-height:1.7; margin-top:36px;
           border-top:1px solid #21262d; padding-top:14px; }
  @media (max-width:720px) {
    .prob { min-width:0; } .bar { display:none; }
    td { font-size:13.5px; padding:9px 6px; } .prob-num { font-size:19px; }
  }
</style></head><body><div class="wrap">
<header>
  <h1>NBA 今日勝率清單</h1>
  <span class="sub">資料更新 %(updated)s</span>
  %(record_chip)s
  <a class="refresh" href="/refresh">重新整理資料</a>
</header>
%(banner)s
<h2>還沒開打 · 照把握程度排</h2>
<table>
<tr><th>開打時間（台灣）</th><th>對戰（客 @ 主）</th><th>選誰</th>
<th>贏的機率</th><th>預測分差</th><th>預測總分</th></tr>
%(rows)s
</table>
%(live_section)s
%(fin_section)s
%(hist_section)s
<footer>
模型 %(version)s：每隊一個強弱評分，打完一場就調整（贏強隊加得多、輸弱隊扣得多），
主場加分、休息越少扣分越多，主力缺陣扣球員價值，評分差換算勝率與分差；總分用兩隊得分/失分率估計。<br>
考試成績（2026-27 前 342 場，模型沒看過）：猜對 66.1%%，log loss 0.6221，Brier 0.2164；
「永遠猜主隊贏」只有 51.2%%。分差平均誤差 11.2 分、總分平均誤差 15.0 分。<br>
勝率是機率不是保證：寫 70%% 的比賽，長期大約贏七成。
資料存在專案 data 資料夾，預測紀錄也在那裡。
</footer>
</div></body></html>""" % {
        "updated": updated or "—",
        "record_chip": record_chip,
        "banner": banner,
        "rows": "\n".join(rows),
        "live_section": ("<h2>比賽中</h2><table>%s</table>" % "\n".join(live_rows)) if live_rows else "",
        "fin_section": ("<h2>最近結束</h2><table>%s</table>" % "\n".join(fin_rows)) if fin_rows else "",
        "hist_section": (
            "<h2>全部預測紀錄</h2>"
            '<p class="sub">%s。點隊名看每場詳細。</p>'
            "<table>%s</table>" % (hist_summary, "\n".join(hist_rows))
        ) if hist_rows else "",
        "version": MODEL_VERSION,
    }


# ---------------------------------------------------------------- 主流程
class App:
    def __init__(self):
        self.state = load_json(STATE_FILE, new_state())
        self.predictions = load_json(PRED_FILE, [])
        self.bpi_log = load_json(BPI_FILE, [])
        self.events = self.state.get("schedule_cache", [])
        self.lock = threading.Lock()
        if self.state.get("version") != MODEL_VERSION:
            # 模型換版：評分與球員價值從種子重建；已結算預測保留，
            # 未結算的用新模型重新算（都還沒開打）。
            cache = self.state.get("schedule_cache", [])
            last_fetch = self.state.get("last_fetch")
            self.state = new_state()
            self.state["schedule_cache"] = cache
            self.state["last_fetch"] = last_fetch
            self.events = cache
            self.predictions = [p for p in self.predictions if p.get("settled")]

    def refresh(self):
        with self.lock:
            seed_from_history(self.state)
            seed_players(self.state)
            self.events, _ok = fetch_schedule(self.state)
            injuries = fetch_injuries()
            self.state, self.predictions = update(
                self.state, self.predictions, self.events, injuries)
            self.bpi_log = collect_bpi(self.events, self.predictions, self.bpi_log)
            save_json(STATE_FILE, self.state)
            save_json(PRED_FILE, self.predictions)
            save_json(BPI_FILE, self.bpi_log)

    def page(self):
        with self.lock:
            return render_page(self.state, self.predictions, self.events)


def main():
    parser = argparse.ArgumentParser(description="NBA 今日勝率清單")
    parser.add_argument("--port", type=int, default=8765)
    parser.add_argument("--no-browser", action="store_true", help="不要自動打開瀏覽器")
    parser.add_argument("--once", action="store_true",
                        help="只更新資料並產生頁面檔後結束（測試用）")
    args = parser.parse_args()

    app = App()
    print("抓取賽程與更新評分中…")
    app.refresh()
    upcoming = [p for p in app.predictions if not p.get("settled")]
    print("完成：未結算預測 %d 場，資料抓取%s。"
          % (len(upcoming), "成功" if app.state.get("fetch_ok") else "失敗（用快取）"))

    if args.once:
        out = BASE_DIR / "data" / "page_preview.html"
        out.write_text(app.page(), encoding="utf-8")
        print("頁面已產生：%s" % out)
        return

    class Handler(BaseHTTPRequestHandler):
        def do_GET(self):
            if self.path.startswith("/refresh"):
                app.refresh()
                self.send_response(303)
                self.send_header("Location", "/")
                self.end_headers()
                return
            body = app.page().encode("utf-8")
            self.send_response(200)
            self.send_header("Content-Type", "text/html; charset=utf-8")
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)

        def log_message(self, *a):
            pass

    server = None
    for port in range(args.port, args.port + 10):
        try:
            server = ThreadingHTTPServer(("127.0.0.1", port), Handler)
            break
        except OSError:
            continue
    if server is None:
        print("找不到可用的 port，請關掉其他程式再試。")
        return
    url = "http://127.0.0.1:%d/" % server.server_address[1]
    print("清單在這裡：%s" % url)
    print("不要關掉這個視窗；要結束按 Ctrl+C。")
    if not args.no_browser:
        threading.Timer(0.5, lambda: webbrowser.open(url)).start()
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        print("結束。")


if __name__ == "__main__":
    main()
