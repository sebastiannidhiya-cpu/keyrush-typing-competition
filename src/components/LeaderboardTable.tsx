import React from 'react';
import { AlertCircle, CheckCircle2, Clock, Keyboard } from 'lucide-react';
import { LeaderboardEntry } from '../types/competition';
import { formatElapsedTime } from '../utils/accuracy';
import { sortLeaderboardEntries } from '../services/competitionService';

interface LeaderboardTableProps {
  entries: LeaderboardEntry[];
  highlightTeamNumber?: number;
  showExtendedColumns?: boolean;
}

export const LeaderboardTable: React.FC<LeaderboardTableProps> = ({
  entries,
  highlightTeamNumber,
  showExtendedColumns = false,
}) => {
  const sorted = sortLeaderboardEntries(entries);

  const renderStatus = (status: LeaderboardEntry['status']) => {
    switch (status) {
      case 'completed':
        return (
          <span className="inline-flex items-center gap-1.5 text-emerald-700 font-medium whitespace-nowrap">
            <CheckCircle2 className="w-4 h-4 shrink-0" />
            Completed
          </span>
        );
      case 'correcting':
        return (
          <span className="inline-flex items-center gap-1.5 text-orange-600 font-medium whitespace-nowrap">
            <AlertCircle className="w-4 h-4 shrink-0" />
            Correcting Errors
          </span>
        );
      case 'typing':
        return (
          <span className="inline-flex items-center gap-1.5 text-blue-600 font-medium whitespace-nowrap">
            <Keyboard className="w-4 h-4 shrink-0" />
            In Progress
          </span>
        );
      default:
        return (
          <span className="inline-flex items-center gap-1.5 text-slate-500 font-medium whitespace-nowrap">
            <Clock className="w-4 h-4 shrink-0" />
            In Progress
          </span>
        );
    }
  };

  // Determine display status: in lobby/waiting before start, show "Waiting"; once competition runs or typing begins, show In Progress / Correcting Errors / Completed
  const renderEntryStatus = (entry: LeaderboardEntry) => {
    if (entry.status === 'waiting') {
      return (
        <span className="inline-flex items-center gap-1.5 text-slate-500 font-medium whitespace-nowrap">
          <Clock className="w-4 h-4 shrink-0" />
          Waiting
        </span>
      );
    }
    return renderStatus(entry.status);
  };

  return (
    <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
      <div className="overflow-x-auto">
        <table className="w-full text-left border-collapse">
          <thead>
            <tr className="border-b border-slate-200 bg-slate-50/70 text-xs font-semibold text-slate-500">
              <th className="py-3 px-4 w-16">Rank</th>
              <th className="py-3 px-4">Team</th>
              <th className="py-3 px-4">Status</th>
              {showExtendedColumns && (
                <th className="py-3 px-4 w-44">Progress</th>
              )}
              <th className="py-3 px-4 text-right">Completion Time</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100 text-sm">
            {sorted.map((entry, idx) => {
              const isCompleted = entry.status === 'completed' && entry.completionTimeMs !== null;
              const isCurrent = highlightTeamNumber === entry.teamNumber;
              return (
                <tr
                  key={entry.teamNumber}
                  className={`transition-colors ${
                    isCurrent ? 'bg-blue-50/60' : 'hover:bg-slate-50/70'
                  }`}
                >
                  <td className="py-3 px-4 font-mono font-semibold text-slate-700 tabular-nums">
                    {isCompleted ? idx + 1 : '—'}
                  </td>
                  <td className="py-3 px-4">
                    <div className="flex items-center gap-2">
                      <span className="font-semibold text-slate-900">{entry.teamName}</span>
                      {isCurrent && (
                        <span className="text-xs font-medium text-blue-600">(Your Team)</span>
                      )}
                    </div>
                  </td>
                  <td className="py-3 px-4">{renderEntryStatus(entry)}</td>
                  {showExtendedColumns && (
                    <td className="py-3 px-4">
                        <div className="flex items-center gap-2.5">
                          <div className="flex-1 h-2 bg-slate-100 rounded-full overflow-hidden">
                            <div
                              className={`h-full transition-all duration-300 ${
                                entry.status === 'completed'
                                  ? 'bg-emerald-600'
                                  : entry.status === 'correcting'
                                    ? 'bg-orange-500'
                                    : 'bg-blue-600'
                              }`}
                              style={{ width: `${Math.min(100, entry.progressPct)}%` }}
                            />
                          </div>
                          <span className="font-mono text-xs text-slate-600 tabular-nums w-12 text-right">
                            {entry.progressPct.toFixed(0)}%
                          </span>
                        </div>
                      </td>
                  )}
                  <td className="py-3 px-4 text-right font-mono font-semibold tabular-nums text-slate-900">
                    {isCompleted && entry.completionTimeMs !== null
                      ? formatElapsedTime(entry.completionTimeMs, true)
                      : '—'}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
};
