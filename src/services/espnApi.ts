import { NBA_TEAMS, resolveTeamByAbbr } from '../data/teams';
import type { RestStatus } from '../lib/probability/situationalModel';

export type GameStatusState = 'pre' | 'in' | 'post';

export interface LiveGameCompetitor {
  teamId: string;
  espnAbbr: string;
  displayName: string;
  score: number;
  record: string;
  logo?: string;
}

export interface LiveNBAGame {
  id: string;
  shortName: string;
  date: string;
  dateKey: string;
  statusState: GameStatusState;
  statusDetail: string;
  period: number;
  displayClock: string;
  minutesRemaining: number;
  neutralSite: boolean;
  venueName?: string;
  oddsDetail?: string;
  overUnder?: number;
  home: LiveGameCompetitor;
  away: LiveGameCompetitor;
}

export interface InjuredPlayer {
  name: string;
  position: string;
  status: string;
  detail: string;
  estimatedImpact: number;
}

export interface TeamInjuryReport {
  teamId: string;
  players: InjuredPlayer[];
  totalImpact: number;
}

const ESPN_SCOREBOARD_BASE =
  'https://site.api.espn.com/apis/site/v2/sports/basketball/nba/scoreboard';
const ESPN_INJURIES_PROXY = '/api/espn/apis/site/v2/sports/basketball/nba/injuries';
const ESPN_INJURIES_DIRECT =
  'https://site.api.espn.com/apis/site/v2/sports/basketball/nba/injuries';

/** Format a Date offset (in days from today, using US Eastern approx or local) as YYYYMMDD */
function formatDateKey(offsetDays: number): string {
  // NBA schedule follows US Eastern time; shift -13h from Asia/Taipei to align with US game dates
  const now = new Date();
  const usApprox = new Date(now.getTime() - 13 * 60 * 60 * 1000);
  usApprox.setDate(usApprox.getDate() + offsetDays);
  const y = usApprox.getFullYear();
  const m = String(usApprox.getMonth() + 1).padStart(2, '0');
  const d = String(usApprox.getDate()).padStart(2, '0');
  return `${y}${m}${d}`;
}

export function parseClockToMinutesRemaining(
  period: number,
  displayClock: string,
  statusState: GameStatusState
): number {
  if (statusState === 'pre') return 48;
  if (statusState === 'post') return 0;

  let clockMinutes = 0;
  if (displayClock.includes(':')) {
    const [mStr, sStr] = displayClock.split(':');
    const mins = parseFloat(mStr) || 0;
    const secs = parseFloat(sStr) || 0;
    clockMinutes = mins + secs / 60;
  } else {
    const secs = parseFloat(displayClock) || 0;
    clockMinutes = secs / 60;
  }

  if (period >= 1 && period <= 4) {
    const fullQuartersLeft = Math.max(0, 4 - period);
    return Math.min(48, Math.max(0, fullQuartersLeft * 12 + clockMinutes));
  }

  return Math.min(5, Math.max(0.05, clockMinutes));
}

function parseScoreboardEvents(events: unknown[], dateKey: string): LiveNBAGame[] {
  const games: LiveNBAGame[] = [];
  for (const rawEvent of events) {
    const ev = rawEvent as Record<string, any>;
    const comp = ev?.competitions?.[0];
    if (!comp || !Array.isArray(comp.competitors)) continue;

    const homeRaw = comp.competitors.find((c: any) => c.homeAway === 'home');
    const awayRaw = comp.competitors.find((c: any) => c.homeAway === 'away');
    if (!homeRaw || !awayRaw) continue;

    const statusObj = comp.status ?? ev.status ?? {};
    const stateRaw = statusObj?.type?.state;
    const statusState: GameStatusState =
      stateRaw === 'in' || stateRaw === 'post' ? stateRaw : 'pre';

    const period = Number(statusObj?.period ?? 0);
    const displayClock = String(statusObj?.displayClock ?? '12:00');
    const statusDetail = String(statusObj?.type?.shortDetail ?? 'Scheduled');

    const mapCompetitor = (c: any): LiveGameCompetitor => {
      const abbr = String(c?.team?.abbreviation ?? 'NBA');
      const resolved = resolveTeamByAbbr(abbr);
      const overallRecord =
        Array.isArray(c?.records) && c.records[0]?.summary
          ? String(c.records[0].summary)
          : '';

      return {
        teamId: resolved?.id ?? abbr,
        espnAbbr: abbr,
        displayName: resolved?.nameZh ?? String(c?.team?.displayName ?? abbr),
        score: Number(c?.score ?? 0) || 0,
        record: overallRecord,
        logo: c?.team?.logo ? String(c.team.logo) : undefined,
      };
    };

    const odds = Array.isArray(comp.odds) && comp.odds[0] ? comp.odds[0] : undefined;

    games.push({
      id: String(ev.id),
      shortName: String(ev.shortName ?? ''),
      date: String(ev.date ?? ''),
      dateKey,
      statusState,
      statusDetail,
      period,
      displayClock,
      minutesRemaining: parseClockToMinutesRemaining(period, displayClock, statusState),
      neutralSite: Boolean(comp.neutralSite),
      venueName: comp.venue?.fullName ? String(comp.venue.fullName) : undefined,
      oddsDetail: odds?.details ? String(odds.details) : undefined,
      overUnder: typeof odds?.overUnder === 'number' ? odds.overUnder : undefined,
      home: mapCompetitor(homeRaw),
      away: mapCompetitor(awayRaw),
    });
  }
  return games;
}

async function fetchScoreboardForDate(dateKey: string): Promise<LiveNBAGame[]> {
  const res = await fetch(`${ESPN_SCOREBOARD_BASE}?dates=${dateKey}`, {
    cache: 'no-store',
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const data = await res.json();
  const events: unknown[] = Array.isArray(data?.events) ? data.events : [];
  return parseScoreboardEvents(events, dateKey);
}

/**
 * Determine rest status for a given team on a target dateKey
 * using the set of recent game dateKeys it played in.
 */
export function computeRestStatus(
  teamId: string,
  targetDateKey: string,
  playedDatesByTeam: Map<string, Set<string>>
): RestStatus {
  const played = playedDatesByTeam.get(teamId);
  if (!played || played.size === 0) return 'rested_3plus';

  const toDate = (k: string) => {
    const y = Number(k.slice(0, 4));
    const m = Number(k.slice(4, 6)) - 1;
    const d = Number(k.slice(6, 8));
    return new Date(y, m, d).getTime();
  };

  const targetMs = toDate(targetDateKey);
  const dayMs = 24 * 60 * 60 * 1000;

  let playedYesterday = false;
  let gamesInLast3Days = 0;

  for (const dk of played) {
    const diffDays = Math.round((targetMs - toDate(dk)) / dayMs);
    if (diffDays === 1) playedYesterday = true;
    if (diffDays >= 1 && diffDays <= 3) gamesInLast3Days++;
  }

  if (playedYesterday) return 'b2b';
  if (gamesInLast3Days >= 2) return '3_in_4';
  if (gamesInLast3Days === 0) return 'rested_3plus';
  return 'normal';
}

export interface ScoreboardBundle {
  /** Today + next 2 days of games (live, upcoming, and today's final) */
  games: LiveNBAGame[];
  /** Auto-detected rest status per team for today */
  restByTeam: Record<string, RestStatus>;
  /** All played dates by team (past 3 days) so any future game date can also compute rest */
  playedDatesByTeam: Map<string, Set<string>>;
  fetchedAt: string;
  source: 'espn-live' | 'fallback';
  errorMessage?: string;
}

export async function fetchRecentAndUpcomingScoreboard(): Promise<ScoreboardBundle> {
  try {
    const pastKeys = [formatDateKey(-3), formatDateKey(-2), formatDateKey(-1)];
    const todayKey = formatDateKey(0);
    const futureKeys = [formatDateKey(1), formatDateKey(2)];

    const allKeys = [...pastKeys, todayKey, ...futureKeys];
    const results = await Promise.all(
      allKeys.map((k) => fetchScoreboardForDate(k).catch(() => [] as LiveNBAGame[]))
    );

    const playedDatesByTeam = new Map<string, Set<string>>();
    const markPlayed = (teamId: string, dateKey: string) => {
      if (!playedDatesByTeam.has(teamId)) playedDatesByTeam.set(teamId, new Set());
      playedDatesByTeam.get(teamId)!.add(dateKey);
    };

    // Past 3 days + any finished/in-progress today games count as played
    results.slice(0, 4).forEach((dayGames) => {
      dayGames.forEach((g) => {
        if (g.dateKey !== todayKey || g.statusState !== 'pre') {
          markPlayed(g.away.teamId, g.dateKey);
          markPlayed(g.home.teamId, g.dateKey);
        }
      });
    });

    // Combine today + next 2 days for the top scoreboard bar, deduped by game id
    const seenIds = new Set<string>();
    const combinedGames: LiveNBAGame[] = [];
    for (const dayGames of results.slice(3)) {
      for (const g of dayGames) {
        if (!seenIds.has(g.id)) {
          seenIds.add(g.id);
          combinedGames.push(g);
        }
      }
    }

    // Sort: Live ('in') first, then Upcoming ('pre') by date, then Final ('post')
    const stateOrder: Record<GameStatusState, number> = { in: 0, pre: 1, post: 2 };
    combinedGames.sort((a, b) => {
      if (stateOrder[a.statusState] !== stateOrder[b.statusState]) {
        return stateOrder[a.statusState] - stateOrder[b.statusState];
      }
      return a.date.localeCompare(b.date);
    });

    const restByTeam: Record<string, RestStatus> = {};
    for (const teamId of playedDatesByTeam.keys()) {
      restByTeam[teamId] = computeRestStatus(teamId, todayKey, playedDatesByTeam);
    }

    return {
      games: combinedGames,
      restByTeam,
      playedDatesByTeam,
      fetchedAt: new Date().toISOString(),
      source: 'espn-live',
    };
  } catch (err) {
    return {
      games: [],
      restByTeam: {},
      playedDatesByTeam: new Map(),
      fetchedAt: new Date().toISOString(),
      source: 'fallback',
      errorMessage: err instanceof Error ? err.message : 'Unable to reach ESPN API',
    };
  }
}

function estimateSingleInjuryImpact(status: string): number {
  const s = status.toUpperCase();
  if (s.includes('OUT')) return -1.8;
  if (s.includes('DOUBTFUL')) return -1.3;
  if (s.includes('QUESTIONABLE') || s.includes('DAY-TO-DAY')) return -0.7;
  return -0.3;
}

export async function fetchNBAInjuries(): Promise<Record<string, TeamInjuryReport>> {
  const urls = [ESPN_INJURIES_PROXY, ESPN_INJURIES_DIRECT];
  for (const url of urls) {
    try {
      const res = await fetch(url, { cache: 'no-store' });
      if (!res.ok) continue;
      const data = await res.json();
      const teamsRaw: any[] = Array.isArray(data?.injuries) ? data.injuries : [];
      const reportMap: Record<string, TeamInjuryReport> = {};

      for (const teamEntry of teamsRaw) {
        const displayName = String(teamEntry?.displayName ?? '').toLowerCase();
        const abbr = String(
          teamEntry?.team?.abbreviation ??
            teamEntry?.injuries?.[0]?.athlete?.team?.abbreviation ??
            ''
        );
        const byAbbr = abbr ? resolveTeamByAbbr(abbr) : undefined;
        const byName = displayName
          ? NBA_TEAMS.find(
              (t) =>
                t.name.toLowerCase() === displayName ||
                displayName.includes(t.name.toLowerCase().split(' ').pop() ?? '')
            )
          : undefined;
        const resolved = byAbbr ?? byName;

        const matchedTeamId = resolved?.id ?? abbr;
        if (!matchedTeamId) continue;

        const players: InjuredPlayer[] = [];
        const rawList: any[] = Array.isArray(teamEntry?.injuries)
          ? teamEntry.injuries
          : [];

        for (const item of rawList) {
          const athlete = item?.athlete ?? {};
          const name = String(athlete?.displayName ?? athlete?.shortName ?? 'Unknown');
          const position = String(athlete?.position?.abbreviation ?? '');
          const status = String(item?.status ?? 'Day-To-Day');
          const detail = String(item?.shortComment ?? item?.longComment ?? '');
          const estimatedImpact = estimateSingleInjuryImpact(status);
          players.push({ name, position, status, detail, estimatedImpact });
        }

        // Cap total auto-injury impact per team at -8.5 pts so bench injuries don't over-penalize
        const rawSum = players.reduce((acc, p) => acc + p.estimatedImpact, 0);
        const totalImpact = Math.max(-8.5, Number(rawSum.toFixed(1)));

        reportMap[matchedTeamId] = {
          teamId: matchedTeamId,
          players,
          totalImpact,
        };
      }

      return reportMap;
    } catch {
      // Try next URL
    }
  }
  return {};
}
