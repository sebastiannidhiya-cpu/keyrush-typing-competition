import React, { useEffect, useRef } from 'react';
import confetti from 'canvas-confetti';
import { Award, CheckCircle2, Medal, Trophy, ArrowLeft } from 'lucide-react';
import { CompetitionSession, LeaderboardEntry } from '../types/competition';
import { formatElapsedTime } from '../utils/accuracy';
import { sortLeaderboardEntries } from '../services/competitionService';

interface ResultsScreenProps {
  session: CompetitionSession;
  entries: LeaderboardEntry[];
  onBack?: () => void;
  backLabel?: string;
}

export const ResultsScreen: React.FC<ResultsScreenProps> = ({
  session,
  entries,
  onBack,
  backLabel = 'Return to Dashboard',
}) => {
  const confettiFiredRef = useRef(false);
  const sorted = sortLeaderboardEntries(entries);
  const completedEntries = sorted.filter(
    (e) => e.status === 'completed' && e.completionTimeMs !== null
  );
  const allCompleted = completedEntries.length === 6;

  useEffect(() => {
    if (allCompleted && !confettiFiredRef.current) {
      confettiFiredRef.current = true;
      confetti({
        particleCount: 90,
        spread: 75,
        origin: { y: 0.6 },
      });
    }
  }, [allCompleted]);

  const first = completedEntries[0] ?? null;
  const second = completedEntries[1] ?? null;
  const third = completedEntries[2] ?? null;

  const avgTimeMs =
    completedEntries.length > 0
      ? Math.round(
          completedEntries.reduce((acc, e) => acc + (e.completionTimeMs ?? 0), 0) /
            completedEntries.length
        )
      : 0;
  const totalVerifiedChars = entries.reduce((acc, e) => acc + e.correctChars, 0);

  return (
    <div className="max-w-5xl mx-auto px-4 sm:px-6 py-8 space-y-8">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <p className="text-sm font-medium text-emerald-700">
            Official Competition Results · Session {session.sessionCode}
          </p>
          <h1 className="text-3xl sm:text-4xl font-bold text-slate-900 mt-1">
            {session.title}
          </h1>
        </div>
        {onBack && (
          <button
            type="button"
            onClick={onBack}
            className="inline-flex items-center gap-2 px-4 py-2 text-sm font-medium text-slate-700 bg-white border border-slate-200 rounded-lg hover:bg-slate-50 transition-colors cursor-pointer whitespace-nowrap shrink-0"
          >
            <ArrowLeft className="w-4 h-4" />
            {backLabel}
          </button>
        )}
      </div>

      {/* Celebratory Winner Banner */}
      {first ? (
        <div className="bg-emerald-50 border border-emerald-200 rounded-xl p-6 sm:p-8 flex flex-col sm:flex-row sm:items-center justify-between gap-6">
          <div className="space-y-2">
            <div className="inline-flex items-center gap-2 text-emerald-700 text-sm font-semibold">
              <Trophy className="w-5 h-5" />
              {allCompleted ? 'Competition Complete — Champion Crowned' : 'Current Leader'}
            </div>
            <h2 className="text-2xl sm:text-3xl font-bold text-slate-900">
              {first.teamName} Wins First Place
            </h2>
            <p className="text-sm text-slate-600 max-w-xl">
              Completed their assigned paragraph with 100% character accuracy across all{' '}
              {first.totalChars} characters.
            </p>
          </div>
          <div className="bg-white border border-emerald-200 rounded-lg px-6 py-4 text-left sm:text-right shrink-0">
            <div className="text-xs font-medium text-slate-500">Official Winning Time</div>
            <div className="text-3xl font-mono font-bold text-emerald-700 tabular-nums mt-1">
              {formatElapsedTime(first.completionTimeMs ?? 0, true)}
            </div>
          </div>
        </div>
      ) : (
        <div className="bg-white border border-slate-200 rounded-xl p-6 text-slate-600 text-sm">
          No team has completed 100% verification yet. Standings will finalize as teams finish.
        </div>
      )}

      {/* Top 3 Podium */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
        {[
          { label: '1st Place — Winner', entry: first, icon: Trophy, accent: 'border-emerald-300 bg-white' },
          { label: '2nd Place — Runner-Up', entry: second, icon: Medal, accent: 'border-slate-200 bg-white' },
          { label: '3rd Place — Third', entry: third, icon: Award, accent: 'border-slate-200 bg-white' },
        ].map((slot, index) => {
          const Icon = slot.icon;
          return (
            <div
              key={slot.label}
              className={`border rounded-xl p-5 flex flex-col justify-between gap-4 ${slot.accent}`}
            >
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold text-slate-500">{slot.label}</span>
                <Icon
                  className={`w-5 h-5 ${
                    index === 0 ? 'text-emerald-600' : 'text-slate-400'
                  }`}
                />
              </div>
              {slot.entry ? (
                <div>
                  <div className="text-xl font-bold text-slate-900">{slot.entry.teamName}</div>
                  <div className="text-2xl font-mono font-bold text-slate-900 tabular-nums mt-2">
                    {formatElapsedTime(slot.entry.completionTimeMs ?? 0, true)}
                  </div>
                  <div className="text-xs text-slate-500 mt-1 tabular-nums">
                    {slot.entry.totalChars} characters · 100% accurate
                  </div>
                </div>
              ) : (
                <div className="text-sm text-slate-400 py-3">Awaiting completion</div>
              )}
            </div>
          );
        })}
      </div>

      {/* Summary Metrics */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <div className="text-xs font-medium text-slate-500">Teams Completed</div>
          <div className="text-2xl font-mono font-bold text-slate-900 tabular-nums mt-1">
            {completedEntries.length} / 6
          </div>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <div className="text-xs font-medium text-slate-500">Fastest Time</div>
          <div className="text-2xl font-mono font-bold text-emerald-700 tabular-nums mt-1">
            {first?.completionTimeMs ? formatElapsedTime(first.completionTimeMs, true) : '—'}
          </div>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <div className="text-xs font-medium text-slate-500">Average Finish</div>
          <div className="text-2xl font-mono font-bold text-slate-900 tabular-nums mt-1">
            {avgTimeMs > 0 ? formatElapsedTime(avgTimeMs, true) : '—'}
          </div>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <div className="text-xs font-medium text-slate-500">Verified Characters</div>
          <div className="text-2xl font-mono font-bold text-slate-900 tabular-nums mt-1">
            {totalVerifiedChars.toLocaleString()}
          </div>
        </div>
      </div>

      {/* Complete 6-Team Final Standings */}
      <div className="space-y-3">
        <h3 className="text-lg font-semibold text-slate-900">Final Standings — All Six Teams</h3>
        <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50 text-xs font-semibold text-slate-500">
                <th className="py-3 px-4 w-20">Rank</th>
                <th className="py-3 px-4">Team</th>
                <th className="py-3 px-4">Status</th>
                <th className="py-3 px-4 text-right">Characters</th>
                <th className="py-3 px-4 text-right">Final Time</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 text-sm">
              {sorted.map((entry, idx) => {
                const done = entry.status === 'completed' && entry.completionTimeMs !== null;
                return (
                  <tr key={entry.teamNumber} className={idx === 0 && done ? 'bg-emerald-50/40' : ''}>
                    <td className="py-3.5 px-4 font-mono font-bold text-slate-800 tabular-nums">
                      {done ? `#${idx + 1}` : '—'}
                    </td>
                    <td className="py-3.5 px-4 font-semibold text-slate-900">{entry.teamName}</td>
                    <td className="py-3.5 px-4">
                      {done ? (
                        <span className="inline-flex items-center gap-1.5 text-emerald-700 font-medium">
                          <CheckCircle2 className="w-4 h-4" />
                          Verified 100%
                        </span>
                      ) : (
                        <span className="text-slate-500">
                          {entry.status === 'correcting' ? 'Correcting Errors' : 'In Progress'}
                        </span>
                      )}
                    </td>
                    <td className="py-3.5 px-4 text-right font-mono text-slate-600 tabular-nums">
                      {entry.correctChars} / {entry.totalChars}
                    </td>
                    <td className="py-3.5 px-4 text-right font-mono font-bold text-slate-900 tabular-nums">
                      {done && entry.completionTimeMs !== null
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
    </div>
  );
};
