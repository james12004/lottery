import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { BarChart3, History, Radio, Trophy, X } from 'lucide-react';
import { NBA_TEAMS, TEAM_BY_ID, resolveTeamByAbbr, type NBATeam } from './data/teams';
import {
  calculateInGameWinProb,
  calculatePreGameWinProb,
  type RestStatus,
} from './lib/probability/situationalModel';
import {
  TRAINED_MODEL_TRAINED_AT,
  TRAINED_MODEL_WEIGHTS,
} from './lib/probability/trainedWeights';
import { seasonOfDate } from './lib/probability/onlineUpdate';
import {
  catchUpOnOpen,
  loadHistory,
  makeManualRecordId,
  makeRecordId,
  recordManyPredictions,
  recordPrediction,
  saveHistory,
  settleAndLearn,
  updateSportslottery,
  type PredictionInput,
  type PredictionRecord,
} from './lib/predictionHistory';
import type { ParlayGame } from './lib/sportslottery/parlay';
import type { SportslotterySnapshot } from './lib/sportslottery/snapshot';
import {
  computeRestStatus,
  fetchNBAInjuries,
  fetchRecentAndUpcomingScoreboard,
  type LiveNBAGame,
  type TeamInjuryReport,
} from './services/espnApi';
import {
  LiveScoreboardBar,
  type GameCardPrediction,
} from './components/LiveScoreboardBar';
import { PreGameView } from './components/PreGameView';
import { InGameSimulator } from './components/InGameSimulator';
import { PredictionHistoryView } from './components/PredictionHistoryView';

type ActiveTab = 'pregame' | 'live' | 'history';

/** 賽程列的比賽日期（YYYY-MM-DD），預測紀錄的 id 與結算都用它對齊。 */
function gameDateOf(game: LiveNBAGame): string {
  return game.date ? game.date.slice(0, 10) : game.dateKey;
}

export function App() {
  const [activeTab, setActiveTab] = useState<ActiveTab>('pregame');

  // ESPN Live & Upcoming Scoreboard + Auto Schedule/Injury Intelligence
  const [games, setGames] = useState<LiveNBAGame[]>([]);
  const [restByTeam, setRestByTeam] = useState<Record<string, RestStatus>>({});
  const [playedDatesByTeam, setPlayedDatesByTeam] = useState<Map<string, Set<string>>>(
    () => new Map()
  );
  const [injuriesByTeam, setInjuriesByTeam] = useState<Record<string, TeamInjuryReport>>({});
  const [loadingGames, setLoadingGames] = useState<boolean>(true);
  const [apiSource, setApiSource] = useState<'espn-live' | 'fallback'>('espn-live');
  const [apiError, setApiError] = useState<string | undefined>(undefined);
  const [lastUpdated, setLastUpdated] = useState<string | null>(null);
  const [selectedGameId, setSelectedGameId] = useState<string | null>(null);
  const [hasInitializedSelection, setHasInitializedSelection] = useState(false);

  // 預測紀錄：第一次開啟時 loadHistory() 會先用 model_weights.json 的
  // 10 場回測當種子，之後的預測會自動記下來、打完自動結算。
  const [history, setHistory] = useState<PredictionRecord[]>(() => loadHistory());
  const historyRef = useRef(history);
  historyRef.current = history;
  useEffect(() => {
    saveHistory(history);
  }, [history]);
  // 開 App 時補算：把之前已結算、有特徵值、但還沒被線上學習學過的
  // 比賽（例如匯入的舊紀錄）按日期順序補學起來。沒有排程，靠打開 App 觸發。
  useEffect(() => {
    const { records, learnedCount } = catchUpOnOpen(
      historyRef.current,
      TRAINED_MODEL_WEIGHTS
    );
    if (learnedCount > 0) setHistory(records);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  // Picking a game only selects it — it never silently switches tabs.
  const [selectionNotice, setSelectionNotice] = useState<{
    text: string;
    gameStatus: 'pre' | 'in' | 'post';
  } | null>(null);

  // Teams
  const [awayTeam, setAwayTeam] = useState<NBATeam>(TEAM_BY_ID['LAL'] ?? NBA_TEAMS[0]);
  const [homeTeam, setHomeTeam] = useState<NBATeam>(TEAM_BY_ID['BOS'] ?? NBA_TEAMS[1]);

  // Manual override state (default false -> uses auto-detected B2B & ESPN injuries)
  const [isManualOverride, setIsManualOverride] = useState(false);
  const [isNeutralSite, setIsNeutralSite] = useState(false);
  const [manualAwayRest, setManualAwayRest] = useState<RestStatus>('normal');
  const [manualHomeRest, setManualHomeRest] = useState<RestStatus>('normal');
  const [manualAwayInjury, setManualAwayInjury] = useState(0);
  const [manualHomeInjury, setManualHomeInjury] = useState(0);
  const [enableFourFactors, setEnableFourFactors] = useState(true);
  const [enableMomentum, setEnableMomentum] = useState(true);

  // In-game live state
  const [awayScore, setAwayScore] = useState(0);
  const [homeScore, setHomeScore] = useState(0);
  const [minutesRemaining, setMinutesRemaining] = useState(48);
  const [isOvertime, setIsOvertime] = useState(false);

  const loadAllIntelligence = useCallback(async () => {
    setLoadingGames(true);
    const [scoreboardBundle, injuryReports] = await Promise.all([
      fetchRecentAndUpcomingScoreboard(),
      fetchNBAInjuries(),
    ]);
    setGames(scoreboardBundle.games);
    setRestByTeam(scoreboardBundle.restByTeam);
    setPlayedDatesByTeam(scoreboardBundle.playedDatesByTeam);
    setInjuriesByTeam(injuryReports);
    setApiSource(scoreboardBundle.source);
    setApiError(scoreboardBundle.errorMessage);
    setLastUpdated(scoreboardBundle.fetchedAt);
    setLoadingGames(false);
  }, []);

  useEffect(() => {
    loadAllIntelligence();
    const timer = window.setInterval(loadAllIntelligence, 30000);
    return () => window.clearInterval(timer);
  }, [loadAllIntelligence]);

  // Auto-select first live or upcoming game on initial load
  useEffect(() => {
    if (!hasInitializedSelection && games.length > 0) {
      const firstFeatured =
        games.find((g) => g.statusState === 'in') ??
        games.find((g) => g.statusState === 'pre') ??
        games[0];
      if (firstFeatured) {
        const resolvedAway = resolveTeamByAbbr(firstFeatured.away.espnAbbr);
        const resolvedHome = resolveTeamByAbbr(firstFeatured.home.espnAbbr);
        if (resolvedAway) setAwayTeam(resolvedAway);
        if (resolvedHome) setHomeTeam(resolvedHome);
        setSelectedGameId(firstFeatured.id);
        setIsNeutralSite(firstFeatured.neutralSite);
        setAwayScore(firstFeatured.away.score);
        setHomeScore(firstFeatured.home.score);
        setIsOvertime(firstFeatured.period > 4);
        setMinutesRemaining(firstFeatured.minutesRemaining);
      }
      setHasInitializedSelection(true);
    }
  }, [games, hasInitializedSelection]);

  const syncedLiveGame = useMemo(
    () => games.find((g) => g.id === selectedGameId) ?? null,
    [games, selectedGameId]
  );

  // Teams playing in one of today's loaded games — the team picker
  // lists them first so the user usually finds their game right away.
  const todayTeamIds = useMemo(() => {
    const ids = new Set<string>();
    for (const g of games) {
      const a = resolveTeamByAbbr(g.away.espnAbbr);
      const h = resolveTeamByAbbr(g.home.espnAbbr);
      if (a) ids.add(a.id);
      if (h) ids.add(h.id);
    }
    return ids;
  }, [games]);

  // Pre-compute Pre-Game Win Probabilities for every game card in the top bar
  const predictionsByGameId = useMemo<Record<string, GameCardPrediction>>(() => {
    const map: Record<string, GameCardPrediction> = {};
    for (const g of games) {
      const aTeam = resolveTeamByAbbr(g.away.espnAbbr);
      const hTeam = resolveTeamByAbbr(g.home.espnAbbr);
      if (!aTeam || !hTeam) continue;

      const aRest =
        playedDatesByTeam.size > 0
          ? computeRestStatus(aTeam.id, g.dateKey, playedDatesByTeam)
          : 'normal';
      const hRest =
        playedDatesByTeam.size > 0
          ? computeRestStatus(hTeam.id, g.dateKey, playedDatesByTeam)
          : 'normal';

      const aInj = injuriesByTeam[aTeam.id]?.totalImpact ?? 0;
      const hInj = injuriesByTeam[hTeam.id]?.totalImpact ?? 0;

      const res = calculatePreGameWinProb({
        homeTeam: hTeam,
        awayTeam: aTeam,
        isNeutralSite: g.neutralSite,
        homeRestStatus: hRest,
        awayRestStatus: aRest,
        homeInjuryImpact: hInj,
        awayInjuryImpact: aInj,
        enableFourFactors: true,
        enableMomentum: true,
      });

      map[g.id] = {
        awayWinProb: res.awayWinProb,
        homeWinProb: res.homeWinProb,
        projectedSpread: res.projectedSpread,
        projectedTotal: res.projectedTotal,
        awayB2B: aRest === 'b2b',
        homeB2B: hRest === 'b2b',
        awayInjuriesCount: injuriesByTeam[aTeam.id]?.players.length ?? 0,
        homeInjuriesCount: injuriesByTeam[hTeam.id]?.players.length ?? 0,
      };
    }
    return map;
  }, [games, playedDatesByTeam, injuriesByTeam]);

  // 自動記錄預測：賽程列上每一場比賽的賽前預測都記一筆。
  // recordPrediction 會用 game id 去重，30 秒刷新不會重複記。
  useEffect(() => {
    if (games.length === 0) return;
    const inputs: PredictionInput[] = [];
    for (const g of games) {
      const aTeam = resolveTeamByAbbr(g.away.espnAbbr);
      const hTeam = resolveTeamByAbbr(g.home.espnAbbr);
      if (!aTeam || !hTeam) continue;
      const aRest =
        playedDatesByTeam.size > 0
          ? computeRestStatus(aTeam.id, g.dateKey, playedDatesByTeam)
          : 'normal';
      const hRest =
        playedDatesByTeam.size > 0
          ? computeRestStatus(hTeam.id, g.dateKey, playedDatesByTeam)
          : 'normal';
      const aInj = injuriesByTeam[aTeam.id]?.totalImpact ?? 0;
      const hInj = injuriesByTeam[hTeam.id]?.totalImpact ?? 0;
      const res = calculatePreGameWinProb({
        homeTeam: hTeam,
        awayTeam: aTeam,
        isNeutralSite: g.neutralSite,
        homeRestStatus: hRest,
        awayRestStatus: aRest,
        homeInjuryImpact: hInj,
        awayInjuryImpact: aInj,
        enableFourFactors: true,
        enableMomentum: true,
      });
      inputs.push({
        id: makeRecordId(g.id, gameDateOf(g)),
        date: gameDateOf(g),
        awayTeamId: aTeam.id,
        homeTeamId: hTeam.id,
        predictedHomeWinProb: res.homeWinProb,
        predictedAwayWinProb: res.awayWinProb,
        projectedSpread: res.projectedSpread,
        projectedTotal: res.projectedTotal,
        projectedHomeScore: res.projectedHomeScore,
        projectedAwayScore: res.projectedAwayScore,
        factors: res.factors,
        homeRestStatus: hRest,
        awayRestStatus: aRest,
        homeInjuryImpact: hInj,
        awayInjuryImpact: aInj,
        isNeutralSite: g.neutralSite,
        source: 'live',
        season: seasonOfDate(gameDateOf(g)),
        features: res.features,
      });
    }
    const next = recordManyPredictions(historyRef.current, inputs);
    if (next !== historyRef.current) setHistory(next);
  }, [games, playedDatesByTeam, injuriesByTeam]);

  // 自動結算＋學習：ESPN 回報終場比分的比賽，把對應的待結算紀錄結算掉，
  // 結算完立刻用存下的特徵值做一次線上學習（同一場只學一次）。
  useEffect(() => {
    const finals = games
      .filter((g) => g.statusState === 'post')
      .map((g) => ({
        gameId: g.id,
        date: gameDateOf(g),
        homeScore: g.home.score,
        awayScore: g.away.score,
      }));
    if (finals.length === 0) return;
    const { records, settledCount, learnedCount } = settleAndLearn(
      historyRef.current,
      finals,
      TRAINED_MODEL_WEIGHTS
    );
    if (settledCount > 0 || learnedCount > 0) setHistory(records);
  }, [games]);

  // Effective rest & injury values (auto-detected unless manually overridden)
  const autoAwayRest: RestStatus = useMemo(() => {
    if (syncedLiveGame && playedDatesByTeam.size > 0) {
      return computeRestStatus(awayTeam.id, syncedLiveGame.dateKey, playedDatesByTeam);
    }
    return restByTeam[awayTeam.id] ?? 'normal';
  }, [syncedLiveGame, playedDatesByTeam, restByTeam, awayTeam.id]);

  const autoHomeRest: RestStatus = useMemo(() => {
    if (syncedLiveGame && playedDatesByTeam.size > 0) {
      return computeRestStatus(homeTeam.id, syncedLiveGame.dateKey, playedDatesByTeam);
    }
    return restByTeam[homeTeam.id] ?? 'normal';
  }, [syncedLiveGame, playedDatesByTeam, restByTeam, homeTeam.id]);

  const autoAwayInjury = injuriesByTeam[awayTeam.id]?.totalImpact ?? 0;
  const autoHomeInjury = injuriesByTeam[homeTeam.id]?.totalImpact ?? 0;

  const effectiveAwayRest = isManualOverride ? manualAwayRest : autoAwayRest;
  const effectiveHomeRest = isManualOverride ? manualHomeRest : autoHomeRest;
  const effectiveAwayInjury = isManualOverride ? manualAwayInjury : autoAwayInjury;
  const effectiveHomeInjury = isManualOverride ? manualHomeInjury : autoHomeInjury;

  const applyGameToState = useCallback((game: LiveNBAGame) => {
    const resolvedAway = resolveTeamByAbbr(game.away.espnAbbr);
    const resolvedHome = resolveTeamByAbbr(game.home.espnAbbr);
    if (resolvedAway) setAwayTeam(resolvedAway);
    if (resolvedHome) setHomeTeam(resolvedHome);

    setIsManualOverride(false);
    setIsNeutralSite(game.neutralSite);
    setSelectedGameId(game.id);

    if (game.statusState === 'in' || game.statusState === 'post') {
      setAwayScore(game.away.score);
      setHomeScore(game.home.score);
      setIsOvertime(game.period > 4);
      setMinutesRemaining(game.minutesRemaining);
    } else {
      setAwayScore(0);
      setHomeScore(0);
      setIsOvertime(false);
      setMinutesRemaining(48);
    }
    // Selecting a game never switches tabs on its own. Tell the user
    // what was selected and let them choose where to look next.
    const matchup =
      resolvedAway && resolvedHome
        ? `${resolvedAway.nameZh} vs ${resolvedHome.nameZh}`
        : '這場比賽';
    setSelectionNotice({
      text:
        game.statusState === 'pre'
          ? `已選取 ${matchup}（尚未開賽）。下方是這場的賽前預測，也可以切到「即時賽況勝率」等開賽後追蹤。`
          : `已選取 ${matchup}。比分已同步到即時模擬器，切到「即時賽況勝率」就能看到即時勝率。`,
      gameStatus: game.statusState,
    });
  }, []);

  const preGameAnalysis = useMemo(
    () =>
      calculatePreGameWinProb({
        homeTeam,
        awayTeam,
        isNeutralSite,
        homeRestStatus: effectiveHomeRest,
        awayRestStatus: effectiveAwayRest,
        homeInjuryImpact: effectiveHomeInjury,
        awayInjuryImpact: effectiveAwayInjury,
        enableFourFactors,
        enableMomentum,
      }),
    [
      homeTeam,
      awayTeam,
      isNeutralSite,
      effectiveHomeRest,
      effectiveAwayRest,
      effectiveHomeInjury,
      effectiveAwayInjury,
      enableFourFactors,
      enableMomentum,
    ]
  );

  // 手動選隊的預測也記一筆（沒有對應的賽程比賽時才記，否則上面
  // 的賽程紀錄已經涵蓋了）。同一天同一對戰只會更新，不會重複記。
  useEffect(() => {
    if (selectedGameId !== null) return;
    const today = new Date().toISOString().slice(0, 10);
    const next = recordPrediction(historyRef.current, {
      id: makeManualRecordId(today, awayTeam.id, homeTeam.id),
      date: today,
      awayTeamId: awayTeam.id,
      homeTeamId: homeTeam.id,
      predictedHomeWinProb: preGameAnalysis.homeWinProb,
      predictedAwayWinProb: preGameAnalysis.awayWinProb,
      projectedSpread: preGameAnalysis.projectedSpread,
      projectedTotal: preGameAnalysis.projectedTotal,
      projectedHomeScore: preGameAnalysis.projectedHomeScore,
      projectedAwayScore: preGameAnalysis.projectedAwayScore,
      factors: preGameAnalysis.factors,
      homeRestStatus: effectiveHomeRest,
      awayRestStatus: effectiveAwayRest,
      homeInjuryImpact: effectiveHomeInjury,
      awayInjuryImpact: effectiveAwayInjury,
      isNeutralSite,
      source: 'manual',
      season: seasonOfDate(today),
      features: preGameAnalysis.features,
    });
    if (next !== historyRef.current) setHistory(next);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [preGameAnalysis, selectedGameId]);

  const inGameAnalysis = useMemo(
    () =>
      calculateInGameWinProb({
        preGameSpread: preGameAnalysis.projectedSpread,
        homeScore,
        awayScore,
        minutesRemaining,
        isOvertime,
      }),
    [preGameAnalysis.projectedSpread, homeScore, awayScore, minutesRemaining, isOvertime]
  );

  // 運彩對照用的比賽 key：有選賽程比賽時用該場的紀錄 id，
  // 手動選隊時用手動對戰 id（與預測紀錄的 id 規則相同）。
  const todayDate = new Date().toISOString().slice(0, 10);
  const sportslotteryGameKey = selectedGameId
    ? makeRecordId(selectedGameId, syncedLiveGame ? gameDateOf(syncedLiveGame) : todayDate)
    : makeManualRecordId(todayDate, awayTeam.id, homeTeam.id);
  const sportslotteryGameDate = selectedGameId
    ? syncedLiveGame
      ? gameDateOf(syncedLiveGame)
      : todayDate
    : todayDate;

  // 過關計算器用的今天比賽清單（附賽前分析）。
  const parlayGames = useMemo<ParlayGame[]>(() => {
    const list: ParlayGame[] = [];
    for (const g of games) {
      const pred = predictionsByGameId[g.id];
      const aTeam = resolveTeamByAbbr(g.away.espnAbbr);
      const hTeam = resolveTeamByAbbr(g.home.espnAbbr);
      if (!pred || !aTeam || !hTeam) continue;
      list.push({
        gameKey: makeRecordId(g.id, gameDateOf(g)),
        date: gameDateOf(g),
        awayTeamId: aTeam.id,
        homeTeamId: hTeam.id,
        projectedSpread: pred.projectedSpread,
        projectedTotal: pred.projectedTotal,
        homeWinProb: pred.homeWinProb,
        awayWinProb: pred.awayWinProb,
      });
    }
    return list;
  }, [games, predictionsByGameId]);

  // 運彩快照變更時（使用者在「運彩對照」輸入盤口／賠率），
  // 同步進該場的待結算預測紀錄；已結算的不動。
  const handleSportslotterySnapshotChange = useCallback(
    (recordId: string, snapshot: SportslotterySnapshot) => {
      setHistory((prev) => updateSportslottery(prev, recordId, snapshot));
    },
    []
  );

  const handleSwapTeams = () => {
    setAwayTeam(homeTeam);
    setHomeTeam(awayTeam);
    if (isManualOverride) {
      setManualAwayRest(manualHomeRest);
      setManualHomeRest(manualAwayRest);
      setManualAwayInjury(manualHomeInjury);
      setManualHomeInjury(manualAwayInjury);
    }
  };

  const enterManualOverride = () => {
    if (!isManualOverride) {
      setManualAwayRest(autoAwayRest);
      setManualHomeRest(autoHomeRest);
      setManualAwayInjury(autoAwayInjury);
      setManualHomeInjury(autoHomeInjury);
      setIsManualOverride(true);
    }
  };

  return (
    <div className="min-h-screen bg-slate-950 text-slate-100">
      {/* Header */}
      <header className="border-b border-slate-800 bg-slate-950/90 backdrop-blur">
        <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-4 px-4 py-4">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-amber-500/15 text-amber-400 ring-1 ring-amber-500/30">
              <Trophy className="h-5 w-5" />
            </div>
            <div>
              <h1 className="text-lg font-extrabold tracking-tight text-white sm:text-xl">
                NBA 勝率情勢分析引擎
              </h1>
              <p className="text-xs text-slate-400">
                自動整合 ESPN 近期賽程、B2B 疲勞與傷兵名單 × 即時賽況勝率
              </p>
            </div>
          </div>

          {/* Mode Tabs */}
          <div className="flex rounded-xl border border-slate-800 bg-slate-900 p-1">
            <button
              type="button"
              onClick={() => setActiveTab('pregame')}
              className={`inline-flex items-center gap-2 rounded-lg px-4 py-2 text-xs font-bold transition sm:text-sm ${
                activeTab === 'pregame'
                  ? 'bg-amber-500 text-slate-950 shadow'
                  : 'text-slate-300 hover:text-white'
              }`}
            >
              <BarChart3 className="h-4 w-4" />
              賽前情勢預測
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('live')}
              className={`inline-flex items-center gap-2 rounded-lg px-4 py-2 text-xs font-bold transition sm:text-sm ${
                activeTab === 'live'
                  ? 'bg-rose-500 text-white shadow'
                  : 'text-slate-300 hover:text-white'
              }`}
            >
              <Radio className="h-4 w-4" />
              即時賽況勝率
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('history')}
              className={`inline-flex items-center gap-2 rounded-lg px-4 py-2 text-xs font-bold transition sm:text-sm ${
                activeTab === 'history'
                  ? 'bg-sky-500 text-white shadow'
                  : 'text-slate-300 hover:text-white'
              }`}
            >
              <History className="h-4 w-4" />
              預測紀錄
            </button>
          </div>
        </div>
      </header>

      {/* Live & Upcoming ESPN Scoreboard Strip with Auto Pre-Game Predictions */}
      <LiveScoreboardBar
        games={games}
        predictionsByGameId={predictionsByGameId}
        loading={loadingGames}
        source={apiSource}
        errorMessage={apiError}
        selectedGameId={selectedGameId}
        lastUpdated={lastUpdated}
        onRefresh={loadAllIntelligence}
        onSelectGame={applyGameToState}
      />

      {/* Main Content */}
      <main className="mx-auto max-w-7xl px-4 py-6">
        {activeTab === 'history' ? (
          <PredictionHistoryView records={history} onRecordsChange={setHistory} />
        ) : (
          <>
            {selectionNotice && (
          <div className="mb-5 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-500/40 bg-amber-500/10 px-4 py-3 text-sm text-amber-200">
            <span>{selectionNotice.text}</span>
            <span className="flex items-center gap-2">
              {selectionNotice.gameStatus === 'pre' ? (
                <button
                  type="button"
                  onClick={() => setActiveTab('pregame')}
                  className="rounded-lg bg-amber-500 px-3 py-1.5 text-xs font-bold text-slate-950 transition hover:bg-amber-400"
                >
                  查看賽前預測
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => setActiveTab('live')}
                  className="rounded-lg bg-amber-500 px-3 py-1.5 text-xs font-bold text-slate-950 transition hover:bg-amber-400"
                >
                  查看即時勝率 →
                </button>
              )}
              <button
                type="button"
                onClick={() => setSelectionNotice(null)}
                aria-label="關閉提示"
                title="關閉提示"
                className="flex h-7 w-7 items-center justify-center rounded-lg text-amber-300 transition hover:bg-amber-500/20 hover:text-white"
              >
                <X className="h-4 w-4" />
              </button>
            </span>
          </div>
        )}
        {activeTab === 'pregame' ? (
          <PreGameView
            awayTeam={awayTeam}
            homeTeam={homeTeam}
            onChangeAwayTeam={(t) => {
              setSelectedGameId(null);
              setSelectionNotice(null);
              setIsManualOverride(false);
              setAwayTeam(t);
            }}
            onChangeHomeTeam={(t) => {
              setSelectedGameId(null);
              setSelectionNotice(null);
              setIsManualOverride(false);
              setHomeTeam(t);
            }}
            onSwapTeams={handleSwapTeams}
            todayTeamIds={todayTeamIds}
            isNeutralSite={isNeutralSite}
            onChangeNeutralSite={(v) => {
              enterManualOverride();
              setIsNeutralSite(v);
            }}
            awayRestStatus={effectiveAwayRest}
            homeRestStatus={effectiveHomeRest}
            onChangeAwayRestStatus={(v) => {
              enterManualOverride();
              setManualAwayRest(v);
            }}
            onChangeHomeRestStatus={(v) => {
              enterManualOverride();
              setManualHomeRest(v);
            }}
            awayInjuryImpact={effectiveAwayInjury}
            homeInjuryImpact={effectiveHomeInjury}
            onChangeAwayInjuryImpact={(v) => {
              enterManualOverride();
              setManualAwayInjury(v);
            }}
            onChangeHomeInjuryImpact={(v) => {
              enterManualOverride();
              setManualHomeInjury(v);
            }}
            awayInjuryReport={injuriesByTeam[awayTeam.id]}
            homeInjuryReport={injuriesByTeam[homeTeam.id]}
            isManualOverride={isManualOverride}
            onResetToAuto={() => {
              setIsManualOverride(false);
              setIsNeutralSite(syncedLiveGame?.neutralSite ?? false);
              setEnableFourFactors(true);
              setEnableMomentum(true);
            }}
            enableFourFactors={enableFourFactors}
            onChangeEnableFourFactors={setEnableFourFactors}
            enableMomentum={enableMomentum}
            onChangeEnableMomentum={setEnableMomentum}
            analysis={preGameAnalysis}
            modelTrainedAt={TRAINED_MODEL_TRAINED_AT}
            onGoToLiveSimulator={() => setActiveTab('live')}
            sportslotteryGameKey={sportslotteryGameKey}
            sportslotteryGameDate={sportslotteryGameDate}
            parlayGames={parlayGames}
            onSportslotterySnapshotChange={handleSportslotterySnapshotChange}
          />
        ) : (
          <InGameSimulator
            awayTeam={awayTeam}
            homeTeam={homeTeam}
            awayScore={awayScore}
            homeScore={homeScore}
            onChangeAwayScore={setAwayScore}
            onChangeHomeScore={setHomeScore}
            minutesRemaining={minutesRemaining}
            onChangeMinutesRemaining={setMinutesRemaining}
            isOvertime={isOvertime}
            onChangeIsOvertime={setIsOvertime}
            preGameSpread={preGameAnalysis.projectedSpread}
            analysis={inGameAnalysis}
            syncedLiveGame={syncedLiveGame}
            onSyncFromLiveGame={() => syncedLiveGame && applyGameToState(syncedLiveGame)}
            onResetSimulator={() => {
              setAwayScore(0);
              setHomeScore(0);
              setIsOvertime(false);
              setMinutesRemaining(48);
            }}
          />
        )}
          </>
        )}
      </main>
    </div>
  );
}

export default App;
