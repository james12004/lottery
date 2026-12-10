export interface TeamFourFactors {
  /** Effective Field Goal Percentage (%) */
  efgPct: number;
  /** Turnover Percentage (%) - lower is better */
  tovPct: number;
  /** Offensive Rebound Percentage (%) */
  orbPct: number;
  /** Free Throw Rate (FTA / FGA %) */
  ftr: number;
}

export interface NBATeam {
  id: string;
  espnAbbr: string;
  name: string;
  nameZh: string;
  conference: 'East' | 'West';
  color: string;
  secondaryColor: string;
  /** High-altitude home court bonus in points (e.g. DEN = 1.0, UTA = 0.5) */
  altitudeBonus: number;
  /** Offensive Rating (points per 100 possessions) */
  ortg: number;
  /** Defensive Rating (points allowed per 100 possessions) */
  drtg: number;
  /** Possessions per 48 minutes */
  pace: number;
  /** Recent 10-game win rate (0 to 1) */
  last10WinPct: number;
  fourFactors: TeamFourFactors;
}

export const NBA_TEAMS: NBATeam[] = [
  // Eastern Conference
  {
    id: 'BOS', espnAbbr: 'BOS', name: 'Boston Celtics', nameZh: '波士頓塞爾提克',
    conference: 'East', color: '#007A33', secondaryColor: '#BA9653', altitudeBonus: 0,
    ortg: 120.8, drtg: 110.5, pace: 97.4, last10WinPct: 0.8,
    fourFactors: { efgPct: 57.2, tovPct: 11.8, orbPct: 26.5, ftr: 22.1 },
  },
  {
    id: 'CLE', espnAbbr: 'CLE', name: 'Cleveland Cavaliers', nameZh: '克里夫蘭騎士',
    conference: 'East', color: '#860038', secondaryColor: '#FDBB30', altitudeBonus: 0,
    ortg: 121.2, drtg: 111.2, pace: 99.1, last10WinPct: 0.8,
    fourFactors: { efgPct: 57.6, tovPct: 12.4, orbPct: 25.8, ftr: 21.8 },
  },
  {
    id: 'NYK', espnAbbr: 'NY', name: 'New York Knicks', nameZh: '紐約尼克',
    conference: 'East', color: '#F58426', secondaryColor: '#006BB6', altitudeBonus: 0,
    ortg: 119.5, drtg: 112.8, pace: 96.8, last10WinPct: 0.7,
    fourFactors: { efgPct: 55.9, tovPct: 12.1, orbPct: 28.4, ftr: 23.0 },
  },
  {
    id: 'ORL', espnAbbr: 'ORL', name: 'Orlando Magic', nameZh: '奧蘭多魔術',
    conference: 'East', color: '#0077C0', secondaryColor: '#C4CED4', altitudeBonus: 0,
    ortg: 112.4, drtg: 107.6, pace: 96.2, last10WinPct: 0.7,
    fourFactors: { efgPct: 52.8, tovPct: 13.5, orbPct: 27.1, ftr: 25.4 },
  },
  {
    id: 'MIL', espnAbbr: 'MIL', name: 'Milwaukee Bucks', nameZh: '密爾瓦基公鹿',
    conference: 'East', color: '#00471B', secondaryColor: '#EEE1C6', altitudeBonus: 0,
    ortg: 117.1, drtg: 113.4, pace: 99.5, last10WinPct: 0.6,
    fourFactors: { efgPct: 56.1, tovPct: 12.9, orbPct: 23.8, ftr: 24.5 },
  },
  {
    id: 'MIA', espnAbbr: 'MIA', name: 'Miami Heat', nameZh: '邁阿密熱火',
    conference: 'East', color: '#98002E', secondaryColor: '#F9A01B', altitudeBonus: 0,
    ortg: 114.2, drtg: 112.0, pace: 96.0, last10WinPct: 0.6,
    fourFactors: { efgPct: 54.0, tovPct: 12.5, orbPct: 24.5, ftr: 23.2 },
  },
  {
    id: 'IND', espnAbbr: 'IND', name: 'Indiana Pacers', nameZh: '印第安納溜馬',
    conference: 'East', color: '#002D62', secondaryColor: '#FDBB30', altitudeBonus: 0,
    ortg: 118.4, drtg: 116.5, pace: 102.3, last10WinPct: 0.5,
    fourFactors: { efgPct: 56.4, tovPct: 12.6, orbPct: 24.2, ftr: 21.5 },
  },
  {
    id: 'PHI', espnAbbr: 'PHI', name: 'Philadelphia 76ers', nameZh: '費城 76 人',
    conference: 'East', color: '#006BB6', secondaryColor: '#ED174C', altitudeBonus: 0,
    ortg: 113.8, drtg: 113.5, pace: 97.2, last10WinPct: 0.5,
    fourFactors: { efgPct: 53.5, tovPct: 12.8, orbPct: 25.0, ftr: 26.2 },
  },
  {
    id: 'ATL', espnAbbr: 'ATL', name: 'Atlanta Hawks', nameZh: '亞特蘭大老鷹',
    conference: 'East', color: '#E03A3E', secondaryColor: '#C1D32F', altitudeBonus: 0,
    ortg: 115.6, drtg: 116.2, pace: 101.8, last10WinPct: 0.5,
    fourFactors: { efgPct: 54.3, tovPct: 13.7, orbPct: 27.8, ftr: 22.9 },
  },
  {
    id: 'CHI', espnAbbr: 'CHI', name: 'Chicago Bulls', nameZh: '芝加哥公牛',
    conference: 'East', color: '#CE1141', secondaryColor: '#111111', altitudeBonus: 0,
    ortg: 114.0, drtg: 116.8, pace: 100.4, last10WinPct: 0.4,
    fourFactors: { efgPct: 54.1, tovPct: 13.2, orbPct: 24.0, ftr: 20.8 },
  },
  {
    id: 'DET', espnAbbr: 'DET', name: 'Detroit Pistons', nameZh: '底特律活塞',
    conference: 'East', color: '#C8102E', secondaryColor: '#1D42BA', altitudeBonus: 0,
    ortg: 113.2, drtg: 114.1, pace: 98.8, last10WinPct: 0.5,
    fourFactors: { efgPct: 53.4, tovPct: 14.0, orbPct: 26.9, ftr: 22.0 },
  },
  {
    id: 'BKN', espnAbbr: 'BKN', name: 'Brooklyn Nets', nameZh: '布魯克林籃網',
    conference: 'East', color: '#777D84', secondaryColor: '#FFFFFF', altitudeBonus: 0,
    ortg: 112.5, drtg: 115.8, pace: 97.6, last10WinPct: 0.4,
    fourFactors: { efgPct: 53.8, tovPct: 13.6, orbPct: 24.6, ftr: 21.7 },
  },
  {
    id: 'TOR', espnAbbr: 'TOR', name: 'Toronto Raptors', nameZh: '多倫多暴龍',
    conference: 'East', color: '#CE1141', secondaryColor: '#A1A1AA', altitudeBonus: 0,
    ortg: 111.8, drtg: 116.4, pace: 99.3, last10WinPct: 0.3,
    fourFactors: { efgPct: 52.6, tovPct: 14.2, orbPct: 27.5, ftr: 22.3 },
  },
  {
    id: 'CHA', espnAbbr: 'CHA', name: 'Charlotte Hornets', nameZh: '夏洛特黃蜂',
    conference: 'East', color: '#00788C', secondaryColor: '#1D1160', altitudeBonus: 0,
    ortg: 110.9, drtg: 116.9, pace: 98.5, last10WinPct: 0.3,
    fourFactors: { efgPct: 52.4, tovPct: 14.5, orbPct: 26.2, ftr: 21.0 },
  },
  {
    id: 'WAS', espnAbbr: 'WSH', name: 'Washington Wizards', nameZh: '華盛頓巫師',
    conference: 'East', color: '#002B5C', secondaryColor: '#E31837', altitudeBonus: 0,
    ortg: 108.5, drtg: 119.2, pace: 101.2, last10WinPct: 0.2,
    fourFactors: { efgPct: 51.2, tovPct: 14.8, orbPct: 23.1, ftr: 20.4 },
  },

  // Western Conference
  {
    id: 'OKC', espnAbbr: 'OKC', name: 'Oklahoma City Thunder', nameZh: '奧克拉荷馬雷霆',
    conference: 'West', color: '#007AC1', secondaryColor: '#EF3B24', altitudeBonus: 0,
    ortg: 119.8, drtg: 106.8, pace: 99.6, last10WinPct: 0.8,
    fourFactors: { efgPct: 56.5, tovPct: 11.4, orbPct: 24.8, ftr: 23.1 },
  },
  {
    id: 'DEN', espnAbbr: 'DEN', name: 'Denver Nuggets', nameZh: '丹佛金塊',
    conference: 'West', color: '#0E2240', secondaryColor: '#FEC524', altitudeBonus: 1.0,
    ortg: 118.9, drtg: 113.2, pace: 98.4, last10WinPct: 0.7,
    fourFactors: { efgPct: 56.8, tovPct: 12.5, orbPct: 27.6, ftr: 23.8 },
  },
  {
    id: 'MEM', espnAbbr: 'MEM', name: 'Memphis Grizzlies', nameZh: '曼斐斯灰熊',
    conference: 'West', color: '#5D76A9', secondaryColor: '#12173F', altitudeBonus: 0,
    ortg: 118.2, drtg: 111.5, pace: 102.6, last10WinPct: 0.7,
    fourFactors: { efgPct: 55.4, tovPct: 13.4, orbPct: 28.9, ftr: 24.1 },
  },
  {
    id: 'HOU', espnAbbr: 'HOU', name: 'Houston Rockets', nameZh: '休士頓火箭',
    conference: 'West', color: '#CE1141', secondaryColor: '#C4CED4', altitudeBonus: 0,
    ortg: 115.8, drtg: 109.4, pace: 99.2, last10WinPct: 0.7,
    fourFactors: { efgPct: 53.6, tovPct: 12.2, orbPct: 30.2, ftr: 23.5 },
  },
  {
    id: 'DAL', espnAbbr: 'DAL', name: 'Dallas Mavericks', nameZh: '達拉斯獨行俠',
    conference: 'West', color: '#00538C', secondaryColor: '#B8C4CA', altitudeBonus: 0,
    ortg: 118.6, drtg: 112.9, pace: 99.0, last10WinPct: 0.7,
    fourFactors: { efgPct: 56.3, tovPct: 12.3, orbPct: 25.4, ftr: 23.4 },
  },
  {
    id: 'GSW', espnAbbr: 'GS', name: 'Golden State Warriors', nameZh: '金州勇士',
    conference: 'West', color: '#1D428A', secondaryColor: '#FFC72C', altitudeBonus: 0,
    ortg: 116.4, drtg: 111.8, pace: 100.1, last10WinPct: 0.6,
    fourFactors: { efgPct: 55.2, tovPct: 13.1, orbPct: 27.4, ftr: 20.9 },
  },
  {
    id: 'LAL', espnAbbr: 'LAL', name: 'Los Angeles Lakers', nameZh: '洛杉磯湖人',
    conference: 'West', color: '#552583', secondaryColor: '#FDB927', altitudeBonus: 0,
    ortg: 116.1, drtg: 114.6, pace: 99.4, last10WinPct: 0.6,
    fourFactors: { efgPct: 55.3, tovPct: 12.8, orbPct: 24.1, ftr: 26.8 },
  },
  {
    id: 'LAC', espnAbbr: 'LAC', name: 'LA Clippers', nameZh: '洛杉磯快艇',
    conference: 'West', color: '#C8102E', secondaryColor: '#1D428A', altitudeBonus: 0,
    ortg: 114.5, drtg: 111.6, pace: 97.1, last10WinPct: 0.6,
    fourFactors: { efgPct: 54.6, tovPct: 13.3, orbPct: 25.2, ftr: 22.7 },
  },
  {
    id: 'MIN', espnAbbr: 'MIN', name: 'Minnesota Timberwolves', nameZh: '明尼蘇達灰狼',
    conference: 'West', color: '#0C2340', secondaryColor: '#78BE20', altitudeBonus: 0,
    ortg: 114.9, drtg: 110.2, pace: 97.8, last10WinPct: 0.6,
    fourFactors: { efgPct: 55.0, tovPct: 13.4, orbPct: 25.1, ftr: 23.0 },
  },
  {
    id: 'PHX', espnAbbr: 'PHX', name: 'Phoenix Suns', nameZh: '鳳凰城太陽',
    conference: 'West', color: '#1D1160', secondaryColor: '#E56020', altitudeBonus: 0,
    ortg: 116.5, drtg: 114.8, pace: 98.2, last10WinPct: 0.5,
    fourFactors: { efgPct: 55.7, tovPct: 13.2, orbPct: 24.4, ftr: 23.6 },
  },
  {
    id: 'SAC', espnAbbr: 'SAC', name: 'Sacramento Kings', nameZh: '沙加緬度國王',
    conference: 'West', color: '#5A2D81', secondaryColor: '#63727A', altitudeBonus: 0,
    ortg: 116.2, drtg: 114.9, pace: 100.3, last10WinPct: 0.5,
    fourFactors: { efgPct: 55.1, tovPct: 12.6, orbPct: 24.9, ftr: 22.8 },
  },
  {
    id: 'SAS', espnAbbr: 'SA', name: 'San Antonio Spurs', nameZh: '聖安東尼奧馬刺',
    conference: 'West', color: '#C4CED4', secondaryColor: '#111111', altitudeBonus: 0,
    ortg: 113.8, drtg: 114.2, pace: 99.8, last10WinPct: 0.5,
    fourFactors: { efgPct: 53.9, tovPct: 13.5, orbPct: 25.6, ftr: 21.9 },
  },
  {
    id: 'POR', espnAbbr: 'POR', name: 'Portland Trail Blazers', nameZh: '波特蘭拓荒者',
    conference: 'West', color: '#E03A3E', secondaryColor: '#111111', altitudeBonus: 0,
    ortg: 110.6, drtg: 116.5, pace: 99.5, last10WinPct: 0.3,
    fourFactors: { efgPct: 51.8, tovPct: 14.3, orbPct: 27.2, ftr: 22.4 },
  },
  {
    id: 'UTA', espnAbbr: 'UTAH', name: 'Utah Jazz', nameZh: '猶他爵士',
    conference: 'West', color: '#002B5C', secondaryColor: '#F9A01B', altitudeBonus: 0.5,
    ortg: 111.4, drtg: 118.1, pace: 99.7, last10WinPct: 0.3,
    fourFactors: { efgPct: 52.9, tovPct: 14.9, orbPct: 26.8, ftr: 22.6 },
  },
  {
    id: 'NOP', espnAbbr: 'NO', name: 'New Orleans Pelicans', nameZh: '紐奧良鵜鶘',
    conference: 'West', color: '#0C2340', secondaryColor: '#C8102E', altitudeBonus: 0,
    ortg: 111.2, drtg: 117.4, pace: 98.1, last10WinPct: 0.3,
    fourFactors: { efgPct: 52.3, tovPct: 13.8, orbPct: 26.1, ftr: 22.5 },
  },
];

export const TEAM_BY_ID: Record<string, NBATeam> = Object.fromEntries(
  NBA_TEAMS.map((t) => [t.id, t])
);

export const TEAM_BY_ESPN_ABBR: Record<string, NBATeam> = Object.fromEntries(
  NBA_TEAMS.map((t) => [t.espnAbbr.toUpperCase(), t])
);

export function resolveTeamByAbbr(abbr: string): NBATeam | undefined {
  const upper = abbr.toUpperCase();
  return TEAM_BY_ID[upper] ?? TEAM_BY_ESPN_ABBR[upper];
}
