// 手動輸入的盤口／賠率，存在瀏覽器 localStorage。
//
// 台灣運彩沒有公開 API，盤口與賠率只能由使用者對照官網當日賽事表
// 手動輸入。這裡只存使用者自己輸入的數字，不存任何爬蟲結果。
// key 是比賽的預測紀錄 id（`<gameId>@<date>`，手動對戰為
// `manual:<date>:<away>-at-<home>`），與 predictionHistory 共用。
//
// 設計：賠率用「選項」為單位存（例如 `ml:home`、`spread:3.5:home`、
// `margin12:home-1-5`），盤口數字另外存；「玩法存在但暫無賠率」
// 是正常狀態——賠率欄位留空就好，App 只顯示模型機率。
import { isValidOdds } from './odds';

export const SPORTSLOTTERY_LINES_STORAGE_KEY = 'nba-sportslottery-lines-v1';

export interface EnteredOdds {
  odds: number;
  /** 輸入時間（ISO 字串），用來標示盤口是否過期。 */
  enteredAt: string;
}

export interface EnteredSpreadLine {
  line: number;
  home?: EnteredOdds;
  away?: EnteredOdds;
}

export interface EnteredTotalLine {
  line?: number;
  over?: EnteredOdds;
  under?: EnteredOdds;
}

/** 一場比賽使用者輸入的全部盤口／賠率。 */
export interface GameLines {
  moneyline?: { home?: EnteredOdds; away?: EnteredOdds };
  /** 讓分線：官網上多條線是各自獨立的玩法群組（3.5／4.5／5.5），最多存 3 條。 */
  spreads?: EnteredSpreadLine[];
  total?: EnteredTotalLine;
  /** 勝分差 12 選項賠率，key 是 margin band id（例如 home-1-5）。 */
  margin12?: Record<string, EnteredOdds>;
  /** 勝分差 6 選項賠率，key 是 margin band id（例如 home-10-plus）。 */
  margin6?: Record<string, EnteredOdds>;
  /** 勝分差 3 選項賠率，key 是 home-6-plus / other / away-6-plus。 */
  margin3?: Record<string, EnteredOdds>;
  oddEven?: { odd?: EnteredOdds; even?: EnteredOdds };
  homeTeamTotal?: EnteredTotalLine;
  awayTeamTotal?: EnteredTotalLine;
  /**
   * 複合玩法賠率，key 是組合 id：
   *   win-over / win-under / lose-over / lose-under（不讓分／大小），
   *   cover-over / cover-under / cover-away-over / cover-away-under（讓分／大小）。
   */
  compound?: Record<string, EnteredOdds>;
}

export const MAX_SPREAD_LINES = 3;

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

function normalizeOdds(v: unknown): EnteredOdds | undefined {
  if (!isRecord(v)) return undefined;
  if (!isValidOdds(v.odds)) return undefined;
  if (typeof v.enteredAt !== 'string') return undefined;
  return { odds: v.odds, enteredAt: v.enteredAt };
}

function normalizeTotalLine(v: unknown): EnteredTotalLine | undefined {
  if (!isRecord(v)) return undefined;
  const line = typeof v.line === 'number' && Number.isFinite(v.line) ? v.line : undefined;
  const over = normalizeOdds(v.over);
  const under = normalizeOdds(v.under);
  if (line === undefined && !over && !under) return undefined;
  return { line, over, under };
}

function normalizeOddsMap(v: unknown): Record<string, EnteredOdds> | undefined {
  if (!isRecord(v)) return undefined;
  const out: Record<string, EnteredOdds> = {};
  for (const [k, val] of Object.entries(v)) {
    const o = normalizeOdds(val);
    if (o) out[k] = o;
  }
  return Object.keys(out).length > 0 ? out : undefined;
}

export function normalizeGameLines(v: unknown): GameLines {
  if (!isRecord(v)) return {};
  const out: GameLines = {};
  if (isRecord(v.moneyline)) {
    const home = normalizeOdds(v.moneyline.home);
    const away = normalizeOdds(v.moneyline.away);
    if (home || away) out.moneyline = { home, away };
  }
  if (Array.isArray(v.spreads)) {
    const spreads: EnteredSpreadLine[] = [];
    for (const s of v.spreads.slice(0, MAX_SPREAD_LINES)) {
      if (!isRecord(s)) continue;
      if (typeof s.line !== 'number' || !Number.isFinite(s.line)) continue;
      const home = normalizeOdds(s.home);
      const away = normalizeOdds(s.away);
      spreads.push({ line: s.line, home, away });
    }
    if (spreads.length > 0) out.spreads = spreads;
  }
  const total = normalizeTotalLine(v.total);
  if (total) out.total = total;
  const margin12 = normalizeOddsMap(v.margin12);
  if (margin12) out.margin12 = margin12;
  const margin6 = normalizeOddsMap(v.margin6);
  if (margin6) out.margin6 = margin6;
  const margin3 = normalizeOddsMap(v.margin3);
  if (margin3) out.margin3 = margin3;
  if (isRecord(v.oddEven)) {
    const odd = normalizeOdds(v.oddEven.odd);
    const even = normalizeOdds(v.oddEven.even);
    if (odd || even) out.oddEven = { odd, even };
  }
  const homeTeamTotal = normalizeTotalLine(v.homeTeamTotal);
  if (homeTeamTotal) out.homeTeamTotal = homeTeamTotal;
  const awayTeamTotal = normalizeTotalLine(v.awayTeamTotal);
  if (awayTeamTotal) out.awayTeamTotal = awayTeamTotal;
  const compound = normalizeOddsMap(v.compound);
  if (compound) out.compound = compound;
  return out;
}

function readStorage(): Record<string, GameLines> {
  if (typeof localStorage === 'undefined') return {};
  try {
    const raw = localStorage.getItem(SPORTSLOTTERY_LINES_STORAGE_KEY);
    if (!raw) return {};
    const parsed: unknown = JSON.parse(raw);
    if (!isRecord(parsed)) return {};
    const out: Record<string, GameLines> = {};
    for (const [k, v] of Object.entries(parsed)) {
      out[k] = normalizeGameLines(v);
    }
    return out;
  } catch {
    return {};
  }
}

function writeStorage(all: Record<string, GameLines>): void {
  if (typeof localStorage === 'undefined') return;
  try {
    localStorage.setItem(SPORTSLOTTERY_LINES_STORAGE_KEY, JSON.stringify(all));
  } catch {
    // localStorage 滿了或被停用時不讓 App 壞掉。
  }
}

export function loadGameLines(gameKey: string): GameLines {
  return readStorage()[gameKey] ?? {};
}

export function saveGameLines(gameKey: string, lines: GameLines): void {
  const all = readStorage();
  const normalized = normalizeGameLines(lines);
  if (Object.keys(normalized).length === 0) {
    delete all[gameKey];
  } else {
    all[gameKey] = normalized;
  }
  writeStorage(all);
}

/** 這場比賽有沒有輸入任何盤口／賠率。 */
export function hasAnyLines(lines: GameLines): boolean {
  return Object.keys(normalizeGameLines(lines)).length > 0;
}

/**
 * 盤口是否過期：輸入時間超過 24 小時就算過期，UI 會標示出來，
 * 提醒使用者對照官網重新輸入。now 可注入，方便測試。
 */
export function isStaleLine(enteredAt: string, now: Date = new Date()): boolean {
  const t = Date.parse(enteredAt);
  if (!Number.isFinite(t)) return true;
  return now.getTime() - t > 24 * 60 * 60 * 1000;
}

/** 把 ISO 時間顯示成「12/11 08:30」這種短格式。 */
export function formatEnteredAt(enteredAt: string): string {
  const d = new Date(enteredAt);
  if (Number.isNaN(d.getTime())) return enteredAt;
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const dd = String(d.getDate()).padStart(2, '0');
  const hh = String(d.getHours()).padStart(2, '0');
  const min = String(d.getMinutes()).padStart(2, '0');
  return `${mm}/${dd} ${hh}:${min}`;
}
