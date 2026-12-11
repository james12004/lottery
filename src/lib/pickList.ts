import type { LiveNBAGame } from '../services/espnApi';

/**
 * 今日清單（大改計畫任務 1）的排序邏輯。
 *
 * 清單只用現有模型算好的數字（勝率、預測分差、預測總分），
 * 這裡只負責把比賽整理成「選誰、贏的機率幾%」的列並排序：
 * - 還沒開打的排前面，照把握程度（被看好那隊的勝率）由高到低；
 * - 已開打／已結束的沉到底部，不跟還沒開打的混在一起誤導。
 */

export interface PickListPrediction {
  homeWinProb: number;
  awayWinProb: number;
  /** 正 = 主隊被看好贏幾分，負 = 客隊被看好。 */
  projectedSpread: number;
  projectedTotal: number;
}

export interface PickRow {
  game: LiveNBAGame;
  /** 模型看好哪一邊。 */
  pickSide: 'home' | 'away';
  /** 被看好那隊的勝率（0..1），永遠 >= 0.5。 */
  pickProb: number;
  /** 預測被看好那隊贏幾分（正數）。 */
  predictedMargin: number;
  /** 預測兩隊總分。 */
  projectedTotal: number;
}

export interface PickList {
  /** 還沒開打，照把握程度由高到低。 */
  upcoming: PickRow[];
  /** 已開打或已結束，沉在清單底部。 */
  started: PickRow[];
}

function toRow(game: LiveNBAGame, pred: PickListPrediction): PickRow {
  const pickSide = pred.homeWinProb >= pred.awayWinProb ? 'home' : 'away';
  return {
    game,
    pickSide,
    pickProb: pickSide === 'home' ? pred.homeWinProb : pred.awayWinProb,
    predictedMargin: Math.abs(pred.projectedSpread),
    projectedTotal: pred.projectedTotal,
  };
}

export function buildPickList(
  games: LiveNBAGame[],
  predictionsByGameId: Record<string, PickListPrediction>
): PickList {
  const upcoming: PickRow[] = [];
  const started: PickRow[] = [];

  for (const game of games) {
    const pred = predictionsByGameId[game.id];
    // 沒有預測（球隊對不上）就不列，免得出現沒有答案的一列。
    if (!pred) continue;
    const row = toRow(game, pred);
    if (game.statusState === 'pre') {
      upcoming.push(row);
    } else {
      started.push(row);
    }
  }

  // 最有把握的在最上面；把握程度相同時，開打時間早的在前面。
  upcoming.sort((a, b) => {
    if (b.pickProb !== a.pickProb) return b.pickProb - a.pickProb;
    return a.game.date.localeCompare(b.game.date);
  });

  // 已開打的在已結束的前面，同狀態照開打時間排。
  const stateOrder = { in: 0, post: 1, pre: 2 } as const;
  started.sort((a, b) => {
    const byState = stateOrder[a.game.statusState] - stateOrder[b.game.statusState];
    if (byState !== 0) return byState;
    return a.game.date.localeCompare(b.game.date);
  });

  return { upcoming, started };
}
