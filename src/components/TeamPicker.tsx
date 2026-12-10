import React, { useMemo, useRef, useState } from 'react';
import { Check, ChevronDown, Search } from 'lucide-react';
import { NBA_TEAMS, type NBATeam } from '../data/teams';

interface TeamPickerProps {
  label: string;
  value: NBATeam;
  onChange: (team: NBATeam) => void;
  /** Team ids that play in one of today's loaded games — shown first. */
  todayTeamIds: ReadonlySet<string>;
  /** Team id already picked on the other side; shown disabled. */
  disabledId?: string;
  disabledNote?: string;
}

function netRating(team: NBATeam): string {
  const net = team.ortg - team.drtg;
  return `${net >= 0 ? '+' : ''}${net.toFixed(1)}`;
}

function matchesQuery(team: NBATeam, query: string): boolean {
  const q = query.trim().toLowerCase();
  if (!q) return true;
  return (
    team.nameZh.includes(query.trim()) ||
    team.name.toLowerCase().includes(q) ||
    team.id.toLowerCase().includes(q)
  );
}

/**
 * Searchable team picker that replaces the native 30-team <select>.
 * Today's teams are grouped first so the user usually finds their game
 * without scrolling through the whole league.
 */
export const TeamPicker: React.FC<TeamPickerProps> = ({
  label,
  value,
  onChange,
  todayTeamIds,
  disabledId,
  disabledNote,
}) => {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const searchRef = useRef<HTMLInputElement>(null);

  const todayTeams = useMemo(
    () =>
      NBA_TEAMS.filter(
        (t) => todayTeamIds.has(t.id) && matchesQuery(t, query),
      ),
    [todayTeamIds, query],
  );
  const otherTeams = useMemo(
    () =>
      NBA_TEAMS.filter(
        (t) => !todayTeamIds.has(t.id) && matchesQuery(t, query),
      ),
    [todayTeamIds, query],
  );

  const openPicker = () => {
    setQuery('');
    setOpen(true);
    window.setTimeout(() => searchRef.current?.focus(), 0);
  };

  const renderTeamRow = (team: NBATeam) => {
    const isSelected = team.id === value.id;
    const isDisabled = team.id === disabledId;
    return (
      <li key={team.id}>
        <button
          type="button"
          disabled={isDisabled}
          onClick={() => {
            onChange(team);
            setOpen(false);
          }}
          className={`flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-left text-sm transition ${
            isSelected
              ? 'bg-amber-500/15 font-bold text-amber-300'
              : isDisabled
                ? 'cursor-not-allowed text-slate-600'
                : 'text-slate-200 hover:bg-slate-800'
          }`}
        >
          <span
            className="h-3 w-3 shrink-0 rounded-full"
            style={{ backgroundColor: team.color }}
          />
          <span className="min-w-0 flex-1 truncate">
            {team.nameZh}{' '}
            <span className="text-xs font-normal text-slate-400">
              ({team.id})
            </span>
            {isDisabled && disabledNote && (
              <span className="ml-1 text-[11px] text-slate-500">
                {disabledNote}
              </span>
            )}
          </span>
          <span className="shrink-0 font-mono text-xs text-slate-400">
            Net {netRating(team)}
          </span>
          {isSelected && <Check className="h-4 w-4 shrink-0" />}
        </button>
      </li>
    );
  };

  return (
    <div className="relative">
      <label className="mb-1.5 block text-xs font-semibold uppercase tracking-wider text-slate-400">
        {label}
      </label>
      <button
        type="button"
        onClick={() => (open ? setOpen(false) : openPicker())}
        aria-haspopup="listbox"
        aria-expanded={open}
        className="flex w-full items-center gap-2.5 rounded-xl border border-slate-700 bg-slate-950 px-3.5 py-2.5 text-left text-sm font-medium text-white outline-none transition focus:border-amber-400"
      >
        <span
          className="h-3 w-3 shrink-0 rounded-full"
          style={{ backgroundColor: value.color }}
        />
        <span className="min-w-0 flex-1 truncate">
          {value.nameZh}{' '}
          <span className="text-xs font-normal text-slate-400">
            ({value.id})
          </span>
        </span>
        <span className="shrink-0 font-mono text-xs text-slate-400">
          Net {netRating(value)}
        </span>
        <ChevronDown
          className={`h-4 w-4 shrink-0 text-slate-400 transition ${
            open ? 'rotate-180' : ''
          }`}
        />
      </button>

      {open && (
        <>
          <button
            type="button"
            aria-label="關閉球隊選單"
            onClick={() => setOpen(false)}
            className="fixed inset-0 z-10 cursor-default bg-transparent"
          />
          <div className="absolute z-20 mt-2 w-full overflow-hidden rounded-xl border border-slate-700 bg-slate-900 shadow-xl">
            <div className="flex items-center gap-2 border-b border-slate-800 px-3 py-2">
              <Search className="h-4 w-4 shrink-0 text-slate-400" />
              <input
                ref={searchRef}
                type="text"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="搜尋球隊中文、英文或縮寫，例如：湖人、LAL"
                className="w-full bg-transparent text-sm text-white outline-none placeholder:text-slate-500"
              />
            </div>
            <div className="max-h-80 overflow-y-auto p-1.5">
              {todayTeams.length > 0 && (
                <>
                  <div className="px-2.5 pb-1 pt-2 text-[11px] font-bold text-emerald-400">
                    今日有比賽
                  </div>
                  <ul>{todayTeams.map(renderTeamRow)}</ul>
                </>
              )}
              {otherTeams.length > 0 && (
                <>
                  <div className="px-2.5 pb-1 pt-2 text-[11px] font-bold text-slate-400">
                    其他球隊
                  </div>
                  <ul>{otherTeams.map(renderTeamRow)}</ul>
                </>
              )}
              {todayTeams.length === 0 && otherTeams.length === 0 && (
                <div className="px-3 py-4 text-center text-xs text-slate-400">
                  找不到「{query}」，試試其他關鍵字
                </div>
              )}
            </div>
          </div>
        </>
      )}
    </div>
  );
};
