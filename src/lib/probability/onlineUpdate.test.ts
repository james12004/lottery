import { describe, expect, it } from 'vitest';
import {
  DEFAULT_ONLINE_PARAMS,
  applyDelta,
  applyStepToDelta,
  catchUpLearning,
  checkRollback,
  emptyOnlineState,
  loadOnlineState,
  onlineStep,
  probitProb,
  replayLearning,
  saveOnlineState,
  seasonOfDate,
  ZERO_DELTA,
  type LearnableGame,
  type ModelWeights,
} from './onlineUpdate';
import { TRAINED_MODEL_WEIGHTS } from './trainedWeights';

const BASE: ModelWeights = {
  homeCourtAdvantage: 1.93,
  netRatingWeight: 0.575,
  homeB2BPenalty: -2.64,
  awayB2BPenalty: -0.6,
  momentumWeight: 1.53,
  efgWeight: 0.02,
  gameStdDev: 11.5,
};

// 與 backend/online_update.py 共用的測試向量：5 場比賽、舊權重當基礎、
// 預設參數、從空狀態開始。預期 delta 是 Python 版算出的值
//（python3 backend/online_update.py --check-vectors）；
// TS 的 normalCDF 是 Abramowitz & Stegun 近似（誤差 < 7.5e-8），
// 所以比對容差取 1e-6，而不是 1e-9——差異來自 CDF 近似，不是邏輯不同。
export const TEST_VECTOR_GAMES: LearnableGame[] = [
  {
    id: 'g1@2026-12-01', date: '2026-12-01', season: '2026-27', status: 'settled',
    actualHomeWin: true,
    features: { netDiff: 5.0, homeB2B: 0, awayB2B: 0, momentumDiff: 0.2, efgDiff: 2.0 },
  },
  {
    id: 'g2@2026-12-02', date: '2026-12-02', season: '2026-27', status: 'settled',
    actualHomeWin: false,
    features: { netDiff: -3.0, homeB2B: 1, awayB2B: 0, momentumDiff: -0.1, efgDiff: -1.5 },
  },
  {
    id: 'g3@2026-12-03', date: '2026-12-03', season: '2026-27', status: 'settled',
    actualHomeWin: true,
    features: { netDiff: 8.0, homeB2B: 0, awayB2B: 1, momentumDiff: 0.4, efgDiff: 4.0 },
  },
  {
    id: 'g4@2026-12-04', date: '2026-12-04', season: '2026-27', status: 'settled',
    actualHomeWin: false,
    features: { netDiff: 1.0, homeB2B: 0, awayB2B: 0, momentumDiff: 0.0, efgDiff: 0.5 },
  },
  {
    id: 'g5@2026-12-05', date: '2026-12-05', season: '2026-27', status: 'settled',
    actualHomeWin: true,
    features: { netDiff: -6.0, homeB2B: 0, awayB2B: 1, momentumDiff: -0.3, efgDiff: -3.0 },
  },
];

export const TEST_VECTOR_EXPECTED_DELTA = {
  homeCourtAdvantage: -0.0735694675120057,
  netRatingWeight: -0.04391390721471447,
  homeB2BPenalty: -0.008468145001805429,
  awayB2BPenalty: -0.004035896712325352,
  momentumWeight: 0.0008377583503002865,
  efgWeight: -0.02348139651840362,
};

describe('onlineUpdate', () => {
  it('與 Python 版共用測試向量算出相同的 delta（交叉驗證）', () => {
    const state = replayLearning(TEST_VECTOR_GAMES, BASE, DEFAULT_ONLINE_PARAMS, 'test-vector');
    expect(state.updatedGames).toBe(5);
    for (const k of Object.keys(TEST_VECTOR_EXPECTED_DELTA) as (keyof typeof TEST_VECTOR_EXPECTED_DELTA)[]) {
      expect(Math.abs(state.delta[k] - TEST_VECTOR_EXPECTED_DELTA[k])).toBeLessThan(1e-6);
    }
  });

  it('一步更新的方向正確：猜對時往該場的特徵方向推，猜錯時反向推', () => {
    const features = { netDiff: 6, homeB2B: 0, awayB2B: 0, momentumDiff: 0.2, efgDiff: 2 };
    // 主隊被看好但輸了：勝率該下修，主場優勢與 Net 權重往下走。
    const stepLose = onlineStep(BASE, features, false);
    expect(stepLose.homeCourtAdvantage).toBeLessThan(0);
    expect(stepLose.netRatingWeight).toBeLessThan(0);
    // 客隊被看好但主隊贏了：反向。
    const stepWin = onlineStep(BASE, features, true);
    expect(stepWin.homeCourtAdvantage).toBeGreaterThan(0);
    expect(stepWin.netRatingWeight).toBeGreaterThan(0);
  });

  it('單場勝率變動有上限：很有把握卻猜錯時，梯度截斷不會讓模型跳太遠', () => {
    // 模型幾乎篤定主隊會贏（z 很大），結果主隊輸了。
    const features = { netDiff: 45, homeB2B: 0, awayB2B: 0, momentumDiff: 1, efgDiff: 10 };
    const before = probitProb(BASE, features);
    expect(before).toBeGreaterThan(0.99);
    const step = onlineStep(BASE, features, false);
    const after = applyDelta(BASE, step);
    const afterProb = probitProb(after, features);
    // 截斷後單場勝率變動約 2 個百分點，不會因為一次驚嚇就崩掉。
    expect(before - afterProb).toBeLessThan(0.05);
    expect(before - afterProb).toBeGreaterThan(0);
  });

  it('正則化拉回：沒有新比賽時 delta 會慢慢回到 0', () => {
    const delta = { ...ZERO_DELTA, homeCourtAdvantage: 0.4 };
    const step = { ...ZERO_DELTA };
    const { delta: pulled } = applyStepToDelta(delta, step);
    expect(pulled.homeCourtAdvantage).toBeLessThan(0.4);
    expect(pulled.homeCourtAdvantage).toBeCloseTo(0.4 * (1 - DEFAULT_ONLINE_PARAMS.rho));
  });

  it('硬上限凍結：delta 推到上限就停住，不會超過', () => {
    const delta = { ...ZERO_DELTA, netRatingWeight: 0.19 };
    const bigStep = { ...ZERO_DELTA, netRatingWeight: 0.5 };
    const { delta: capped, frozen } = applyStepToDelta(delta, bigStep);
    expect(capped.netRatingWeight).toBeCloseTo(0.2);
    expect(frozen).toContain('netRatingWeight');
  });

  it('補算按日期順序：亂序輸入也按日期學，結果與順序輸入一致', () => {
    const shuffled = [
      TEST_VECTOR_GAMES[4],
      TEST_VECTOR_GAMES[2],
      TEST_VECTOR_GAMES[0],
      TEST_VECTOR_GAMES[3],
      TEST_VECTOR_GAMES[1],
    ];
    const a = replayLearning(TEST_VECTOR_GAMES, BASE, DEFAULT_ONLINE_PARAMS, 'test-vector');
    const b = replayLearning(shuffled, BASE, DEFAULT_ONLINE_PARAMS, 'test-vector');
    for (const k of Object.keys(a.delta) as (keyof typeof a.delta)[]) {
      expect(Math.abs(a.delta[k] - b.delta[k])).toBeLessThan(1e-12);
    }
  });

  it('補算只學還沒學過的場：已標記 learned 的不重複學', () => {
    const state = emptyOnlineState('test-vector');
    const first = catchUpLearning(TEST_VECTOR_GAMES, BASE, DEFAULT_ONLINE_PARAMS, state);
    expect(first.learnedCount).toBe(5);
    const marked = TEST_VECTOR_GAMES.map((g) => ({ ...g, learned: true }));
    const second = catchUpLearning(marked, BASE, DEFAULT_ONLINE_PARAMS, first.state);
    expect(second.learnedCount).toBe(0);
    expect(second.state.updatedGames).toBe(5);
  });

  it('新賽季熱身：前 30 場學習率減半', () => {
    const features = { netDiff: 6, homeB2B: 0, awayB2B: 0, momentumDiff: 0.2, efgDiff: 2 };
    const warm = onlineStep(BASE, features, true, DEFAULT_ONLINE_PARAMS, 0.5);
    const full = onlineStep(BASE, features, true, DEFAULT_ONLINE_PARAMS, 1);
    expect(warm.homeCourtAdvantage).toBeCloseTo(full.homeCourtAdvantage / 2);
  });

  it('重播一致性：從空狀態重算的 delta 與一路累積的相同', () => {
    const state = emptyOnlineState('test-vector');
    const acc = catchUpLearning(TEST_VECTOR_GAMES, BASE, DEFAULT_ONLINE_PARAMS, state);
    const replayed = replayLearning(
      TEST_VECTOR_GAMES.map((g) => ({ ...g, learned: true })),
      BASE,
      DEFAULT_ONLINE_PARAMS,
      'test-vector'
    );
    for (const k of Object.keys(acc.state.delta) as (keyof typeof acc.state.delta)[]) {
      expect(Math.abs(acc.state.delta[k] - replayed.delta[k])).toBeLessThan(1e-12);
    }
  });

  it('自動退回：線上權重最近 50 場明顯變差時觸發，場數太少時不觸發', () => {
    // 50 場特徵都說主隊大勝、實際主隊也都贏了（基礎模型是對的）。
    const good: LearnableGame[] = [];
    for (let i = 0; i < 50; i++) {
      good.push({
        id: `good${i}@2026-12-${String((i % 28) + 1).padStart(2, '0')}`,
        date: `2026-12-${String((i % 28) + 1).padStart(2, '0')}`,
        season: '2026-27',
        status: 'settled',
        actualHomeWin: true,
        features: { netDiff: 20, homeB2B: 0, awayB2B: 0, momentumDiff: 1, efgDiff: 10 },
      });
    }
    // 手動構造一個明顯學壞的 delta（各項都推到負上限）：線上模型
    // 會系統性低估主隊，Brier 差約 0.03、logLoss 差約 0.12，兩項都超標。
    const badState = emptyOnlineState('t');
    badState.delta = {
      homeCourtAdvantage: -0.5,
      netRatingWeight: -0.2,
      homeB2BPenalty: 0,
      awayB2BPenalty: 0,
      momentumWeight: -0.5,
      efgWeight: -0.05,
    };
    const check = checkRollback(good, BASE, badState);
    expect(check.shouldRollback).toBe(true);
    expect(check.online.brierScore as number).toBeGreaterThan(
      (check.base.brierScore as number) + 0.01
    );
    expect(check.online.logLoss as number).toBeGreaterThan(
      (check.base.logLoss as number) + 0.02
    );

    // delta 為 0 時不退回；場數少於 20 時也不退回。
    expect(checkRollback(good, BASE, emptyOnlineState('t')).shouldRollback).toBe(false);
    expect(checkRollback(good.slice(0, 10), BASE, badState).shouldRollback).toBe(false);
  });

  it('賽季推算：10 月開季、1 月接續正確', () => {
    expect(seasonOfDate('2026-10-22')).toBe('2026-27');
    expect(seasonOfDate('2026-12-05')).toBe('2026-27');
    expect(seasonOfDate('2027-01-15')).toBe('2026-27');
    expect(seasonOfDate('2027-06-01')).toBe('2026-27');
  });

  it('localStorage 不存在時（測試環境）不壞掉，讀到空狀態', () => {
    expect(loadOnlineState('x').delta).toEqual(ZERO_DELTA);
    // save 時不拋錯。
    expect(() => saveOnlineState(emptyOnlineState('x'))).not.toThrow();
  });

  it('基礎權重換版時舊 delta 歸零', () => {
    // 用 in-memory 的 localStorage mock，驗證 save → 換版 load 的行為。
    const store = new Map<string, string>();
    const mock = {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => {
        store.set(k, v);
      },
      removeItem: (k: string) => {
        store.delete(k);
      },
    };
    (globalThis as unknown as { localStorage: unknown }).localStorage = mock;
    try {
      const state = emptyOnlineState('v1');
      state.delta.homeCourtAdvantage = 0.3;
      saveOnlineState(state);
      expect(loadOnlineState('v1').delta.homeCourtAdvantage).toBeCloseTo(0.3);
      const loaded = loadOnlineState('v2');
      expect(loaded.delta).toEqual(ZERO_DELTA);
      expect(loaded.baseVersion).toBe('v2');
    } finally {
      delete (globalThis as unknown as { localStorage?: unknown }).localStorage;
    }
  });

  it('有效權重 = 基礎權重 + delta', () => {
    const eff = applyDelta(BASE, { ...ZERO_DELTA, netRatingWeight: 0.1 });
    expect(eff.netRatingWeight).toBeCloseTo(0.675);
    expect(eff.gameStdDev).toBe(11.5);
    expect(TRAINED_MODEL_WEIGHTS.gameStdDev).toBe(11.5);
  });
});
