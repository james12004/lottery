import { describe, expect, it } from 'vitest';
import {
  calibrationBuckets,
  computeMetrics,
  historyToCsv,
  makeRecordId,
  mergeHistories,
  parseImportedHistory,
  recordPrediction,
  settlePredictions,
  type PredictionInput,
  type PredictionRecord,
} from './predictionHistory';

function makeInput(overrides: Partial<PredictionInput> = {}): PredictionInput {
  return {
    id: makeRecordId('123', '2026-12-05'),
    date: '2026-12-05',
    awayTeamId: 'MEM',
    homeTeamId: 'POR',
    predictedHomeWinProb: 0.6,
    predictedAwayWinProb: 0.4,
    projectedSpread: 2.5,
    projectedTotal: 220,
    projectedHomeScore: 111,
    projectedAwayScore: 109,
    factors: [],
    homeRestStatus: 'normal',
    awayRestStatus: 'normal',
    homeInjuryImpact: 0,
    awayInjuryImpact: 0,
    isNeutralSite: false,
    source: 'live',
    ...overrides,
  };
}

function settledRecord(overrides: Partial<PredictionRecord> = {}): PredictionRecord {
  return {
    ...makeInput(),
    modelVersion: '2026-12-06',
    status: 'settled',
    actualHomePts: 110,
    actualAwayPts: 100,
    actualHomeWin: true,
    correct: true,
    createdAt: '2026-12-05T00:00:00.000Z',
    settledAt: '2026-12-05T10:00:00.000Z',
    ...overrides,
  };
}

describe('prediction history', () => {
  it('dedupes the same game instead of duplicating on every refresh', () => {
    const once = recordPrediction([], makeInput());
    expect(once).toHaveLength(1);
    const twice = recordPrediction(once, makeInput());
    expect(twice).toHaveLength(1);
    // 同一參照代表內容完全沒變，App 可以用來判斷不需重寫。
    expect(twice).toBe(once);
  });

  it('updates a pending record when the prediction changes, but never overwrites a settled one', () => {
    const pending = recordPrediction([], makeInput());
    const updated = recordPrediction(pending, makeInput({ predictedHomeWinProb: 0.7 }));
    expect(updated[0].predictedHomeWinProb).toBeCloseTo(0.7);

    const settled = settlePredictions(updated, [
      { gameId: '123', date: '2026-12-05', homeScore: 110, awayScore: 100 },
    ]);
    expect(settled.settledCount).toBe(1);
    expect(settled.records[0].correct).toBe(true);

    const afterSettle = recordPrediction(settled.records, makeInput({ predictedHomeWinProb: 0.9 }));
    expect(afterSettle[0].predictedHomeWinProb).toBeCloseTo(0.7);
  });

  it('settles only matching games and marks correctness from the final score', () => {
    const records = recordPrediction([], makeInput({ predictedHomeWinProb: 0.4 }));
    const { records: settled, settledCount } = settlePredictions(records, [
      { gameId: '123', date: '2026-12-05', homeScore: 88, awayScore: 102 },
    ]);
    expect(settledCount).toBe(1);
    expect(settled[0].actualHomeWin).toBe(false);
    expect(settled[0].correct).toBe(true); // 預測主隊輸，真的輸了
  });

  it('computes accuracy, Brier and log loss from settled records only', () => {
    const records = [
      settledRecord({ predictedHomeWinProb: 0.8, actualHomeWin: true, correct: true }),
      settledRecord({
        id: makeRecordId('124', '2026-12-04'),
        predictedHomeWinProb: 0.8,
        actualHomeWin: false,
        correct: false,
      }),
    ];
    const m = computeMetrics(records);
    expect(m.settled).toBe(2);
    expect(m.accuracy).toBeCloseTo(0.5);
    // Brier: ((0.8-1)^2 + (0.8-0)^2) / 2 = 0.34
    expect(m.brierScore).toBeCloseTo(0.34);
    expect(m.logLoss).toBeGreaterThan(0);

    const empty = computeMetrics([]);
    expect(empty.accuracy).toBeNull();
    expect(empty.brierScore).toBeNull();
    expect(empty.logLoss).toBeNull();
  });

  it('buckets calibration by predicted home-win probability', () => {
    const records = [
      settledRecord({ predictedHomeWinProb: 0.75, actualHomeWin: true }),
      settledRecord({ predictedHomeWinProb: 0.75, actualHomeWin: false }),
    ];
    const buckets = calibrationBuckets(records);
    const bucket70 = buckets.find((b) => b.label === '70–80%');
    expect(bucket70?.count).toBe(2);
    expect(bucket70?.actualHomeWinRate).toBeCloseTo(0.5);
  });

  it('exports CSV with the columns train.py expects and round-trips JSON import', () => {
    const records = [settledRecord()];
    const csv = historyToCsv(records);
    expect(csv.split('\n')[0]).toContain('predictedHomeWinProb,projectedSpread');
    expect(csv).toContain('MEM,POR,0.600');

    const json = JSON.stringify({ version: 1, records });
    const imported = parseImportedHistory(json);
    expect(imported).toHaveLength(1);
    expect(parseImportedHistory('not json')).toHaveLength(0);
    expect(parseImportedHistory('{"records":[{"id":123}]}')).toHaveLength(0);

    const merged = mergeHistories([], imported);
    expect(merged).toHaveLength(1);
  });
});
