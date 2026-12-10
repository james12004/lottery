import React from 'react';
import type { NBATeam } from '../data/teams';

interface ProbabilityBarProps {
  awayTeam: NBATeam;
  homeTeam: NBATeam;
  awayWinProb: number;
  homeWinProb: number;
  subtitle?: string;
}

export const ProbabilityBar: React.FC<ProbabilityBarProps> = ({
  awayTeam,
  homeTeam,
  awayWinProb,
  homeWinProb,
  subtitle,
}) => {
  const awayPct = (awayWinProb * 100).toFixed(1);
  const homePct = (homeWinProb * 100).toFixed(1);

  return (
    <div className="rounded-2xl border border-slate-800 bg-slate-900/90 p-5 shadow-xl">
      <div className="mb-3 flex items-end justify-between gap-4">
        <div>
          <div className="flex items-center gap-2">
            <span
              className="inline-block h-3 w-3 rounded-full"
              style={{ backgroundColor: awayTeam.color }}
            />
            <span className="text-xs font-semibold uppercase tracking-wider text-slate-400">
              客隊 Away
            </span>
          </div>
          <div className="mt-0.5 text-lg font-bold text-white sm:text-xl">
            {awayTeam.nameZh} <span className="text-sm font-normal text-slate-400">({awayTeam.id})</span>
          </div>
          <div className="mt-1 font-mono text-3xl font-extrabold text-white sm:text-4xl">
            {awayPct}%
          </div>
        </div>

        {subtitle && (
          <div className="hidden rounded-full border border-slate-700/80 bg-slate-800/80 px-3 py-1 text-xs font-medium text-slate-300 sm:block">
            {subtitle}
          </div>
        )}

        <div className="text-right">
          <div className="flex items-center justify-end gap-2">
            <span className="text-xs font-semibold uppercase tracking-wider text-slate-400">
              主隊 Home
            </span>
            <span
              className="inline-block h-3 w-3 rounded-full"
              style={{ backgroundColor: homeTeam.color }}
            />
          </div>
          <div className="mt-0.5 text-lg font-bold text-white sm:text-xl">
            {homeTeam.nameZh} <span className="text-sm font-normal text-slate-400">({homeTeam.id})</span>
          </div>
          <div className="mt-1 font-mono text-3xl font-extrabold text-amber-400 sm:text-4xl">
            {homePct}%
          </div>
        </div>
      </div>

      {/* Dual progress bar */}
      <div className="relative flex h-4 w-full overflow-hidden rounded-full bg-slate-800 ring-1 ring-slate-700">
        <div
          className="h-full transition-all duration-300 ease-out"
          style={{
            width: `${awayWinProb * 100}%`,
            backgroundColor: awayTeam.color,
          }}
        />
        <div
          className="h-full transition-all duration-300 ease-out"
          style={{
            width: `${homeWinProb * 100}%`,
            backgroundColor: homeTeam.color === awayTeam.color ? '#f59e0b' : homeTeam.color,
          }}
        />
        <div className="absolute left-1/2 top-0 h-full w-0.5 -translate-x-1/2 bg-white/40" />
      </div>

      {subtitle && (
        <div className="mt-2.5 text-center text-xs text-slate-400 sm:hidden">{subtitle}</div>
      )}
    </div>
  );
};
