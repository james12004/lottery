import { describe, expect, it } from 'vitest';
import type { PreGameAnalysis } from '../probability/situationalModel';
import { formatEnteredAt, isStaleLine, normalizeGameLines } from './lines';
import { buildSnapshot, settleSnapshot, summarizeOutcomes } from './snapshot';

function analysis(): PreGameAnalysis {
  return {
    homeWinProb: 0.65,
    awayWinProb: 0.35,
    projectedSpread: 5,
    projectedTotal: 228,
    projectedHomeScore: 116.5,
    projectedAwayScore: 111.5,
    factors: [],
    features: { netDiff: 5, homeB2B: 0, awayB2B: 0, momentumDiff: 0.1, efgDiff: 2 },
  };
}

describe('盤口輸入儲存', () => {
  it('無效賠率會被清掉，有效賠率保留', () => {
    const lines = normalizeGameLines({
      moneyline: {
        home: { odds: 1.4, enteredAt: '2026-12-11T00:00:00.000Z' },
        away: { odds: 0.9, enteredAt: '2026-12-11T00:00:00.000Z' },
      },
      spreads: [{ line: 3.5, home: { odds: 1.75, enteredAt: '2026-12-11T00:00:00.000Z' } }],
    });
    expect(lines.moneyline?.home?.odds).toBe(1.4);
    expect(lines.moneyline?.away).toBeUndefined();
    expect(lines.spreads?.[0].line).toBe(3.5);
  });

  it('讓分線最多存 3 條', () => {
    const lines = normalizeGameLines({
      spreads: [1.5, 2.5, 3.5, 4.5].map((line) => ({ line })),
    });
    expect(lines.spreads).toHaveLength(3);
  });

  it('盤口超過 24 小時算過期', () => {
    const now = new Date('2026-12-12T09:00:00.000Z');
    expect(isStaleLine('2026-12-11T08:00:00.000Z', now)).toBe(true);
    expect(isStaleLine('2026-12-12T08:00:00.000Z', now)).toBe(false);
    expect(isStaleLine('不是時間', now)).toBe(true);
  });

  it('輸入時間顯示成 MM/DD HH:mm', () => {
    expect(formatEnteredAt('2026-12-11T00:30:00.000Z')).toMatch(/12\/11 \d{2}:30/);
  });
});

describe('快照建立', () => {
  it('沒輸入任何盤口時，機率欄位是 null 或空的，不會壞掉', () => {
    const snap = buildSnapshot({}, analysis());
    expect(snap.probs.moneylineHome).toBe(0.65);
    expect(snap.probs.totalOver).toBeNull();
    expect(snap.probs.spread).toEqual({});
    expect(snap.probs.margin12['home-1-5']).toBeGreaterThan(0);
    expect(snap.probs.margin12['home-1-5']).toBeLessThan(1);
  });

  it('有輸入讓分線與總分線時，算出對應機率與複合聯合機率', () => {
    const snap = buildSnapshot(
      {
        spreads: [{ line: 3.5 }],
        total: { line: 228.5 },
      },
      analysis()
    );
    expect(snap.probs.spread['3.5'].homeCover).toBeGreaterThan(0.5);
    expect(snap.probs.totalOver).toBeCloseTo(0.5, 1);
    expect(snap.probs.compound['win-over']).toBeGreaterThan(0);
    expect(snap.probs.compound['win-over']).toBeLessThan(0.65);
  });
});

describe('快照結算', () => {
  it('主隊贏 7 分、總分 220 分時，各玩法對帳正確', () => {
    const snap = buildSnapshot(
      {
        moneyline: {
          home: { odds: 1.4, enteredAt: '2026-12-11T00:00:00.000Z' },
          away: { odds: 2.2, enteredAt: '2026-12-11T00:00:00.000Z' },
        },
        spreads: [
          {
            line: 3.5,
            home: { odds: 1.75, enteredAt: '2026-12-11T00:00:00.000Z' },
            away: { odds: 1.8, enteredAt: '2026-12-11T00:00:00.000Z' },
          },
        ],
        total: {
          line: 208.5,
          over: { odds: 1.7, enteredAt: '2026-12-11T00:00:00.000Z' },
          under: { odds: 1.8, enteredAt: '2026-12-11T00:00:00.000Z' },
        },
        margin12: {
          'home-6-10': { odds: 4.0, enteredAt: '2026-12-11T00:00:00.000Z' },
          'home-1-5': { odds: 4.1, enteredAt: '2026-12-11T00:00:00.000Z' },
        },
        oddEven: {
          odd: { odds: 1.7, enteredAt: '2026-12-11T00:00:00.000Z' },
          even: { odds: 1.73, enteredAt: '2026-12-11T00:00:00.000Z' },
        },
      },
      analysis()
    );
    // 終場：主隊 113、客隊 106 → 分差 +7、總分 219（單數）
    const outcomes = settleSnapshot(snap, 113, 106);
    const byId = new Map(outcomes.map((o) => [o.optionId, o.result]));
    expect(byId.get('ml:home')).toBe('hit');
    expect(byId.get('ml:away')).toBe('miss');
    expect(byId.get('spread:3.5:home')).toBe('hit');
    expect(byId.get('spread:3.5:away')).toBe('miss');
    expect(byId.get('total:over')).toBe('hit');
    expect(byId.get('total:under')).toBe('miss');
    expect(byId.get('margin12:home-6-10')).toBe('hit');
    expect(byId.get('margin12:home-1-5')).toBe('miss');
    expect(byId.get('odd-even:odd')).toBe('hit');
    expect(byId.get('odd-even:even')).toBe('miss');
    const summary = summarizeOutcomes(outcomes);
    expect(summary.total).toBe(10);
    expect(summary.hit).toBe(5);
  });

  it('整數盤剛好等於分差時走盤', () => {
    const snap = buildSnapshot(
      {
        spreads: [
          {
            line: 5,
            home: { odds: 1.75, enteredAt: '2026-12-11T00:00:00.000Z' },
            away: { odds: 1.8, enteredAt: '2026-12-11T00:00:00.000Z' },
          },
        ],
        total: {
          line: 220,
          over: { odds: 1.7, enteredAt: '2026-12-11T00:00:00.000Z' },
        },
      },
      analysis()
    );
    // 終場：主隊 112、客隊 107 → 分差剛好 5、總分 219
    const outcomes = settleSnapshot(snap, 112, 107);
    const byId = new Map(outcomes.map((o) => [o.optionId, o.result]));
    expect(byId.get('spread:5:home')).toBe('push');
    expect(byId.get('spread:5:away')).toBe('push');
    expect(byId.get('total:over')).toBe('miss');
  });

  it('沒填賠率的選項不列入對帳', () => {
    const snap = buildSnapshot(
      {
        moneyline: {
          home: { odds: 1.4, enteredAt: '2026-12-11T00:00:00.000Z' },
        },
      },
      analysis()
    );
    const outcomes = settleSnapshot(snap, 110, 100);
    expect(outcomes).toHaveLength(1);
    expect(outcomes[0].optionId).toBe('ml:home');
  });
});
