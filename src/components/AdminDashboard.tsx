import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  BookOpen,
  Check,
  Copy,
  KeyRound,
  Monitor,
  Pause,
  Play,
  RefreshCw,
  RotateCcw,
  Save,
  SlidersHorizontal,
  Trophy,
  Unlock,
  Users,
} from 'lucide-react';
import {
  markSessionCompleted,
  pauseCompetition,
  regenerateTeamCode,
  releaseTeamStation,
  resetCompetition,
  resetSingleTeam,
  resumeCompetition,
  subscribeAllTeamsForAdminByKeys,
  subscribeSession,
  teamsToLeaderboardEntries,
  updateCommonParagraph,
  updateCompetitionSettings,
  updateTeamNames,
} from '../services/competitionService';
import {
  buildParagraphMeta,
  DEFAULT_COMMON_PARAGRAPH,
  normalizeParagraphText,
} from '../data/paragraphs';
import {
  AdminWorkspaceSession,
  CompetitionSession,
  LeaderboardEntry,
  TeamState,
} from '../types/competition';
import { formatElapsedTime, splitParagraphIntoLines } from '../utils/accuracy';
import { LeaderboardTable } from './LeaderboardTable';
import { ResultsScreen } from './ResultsScreen';

interface AdminDashboardProps {
  workspaceSession: AdminWorkspaceSession;
  adminToken: string;
  serverOffsetMs: number;
  onExitSession: () => void;
  onWorkspaceUpdated?: (updated: AdminWorkspaceSession) => void;
}

export const AdminDashboard: React.FC<AdminDashboardProps> = ({
  workspaceSession,
  adminToken,
  serverOffsetMs,
  onExitSession,
  onWorkspaceUpdated,
}) => {
  const sessionId = workspaceSession.sessionId;
  const [session, setSession] = useState<CompetitionSession | null>(null);
  const [teams, setTeams] = useState<TeamState[]>([]);
  const [teamCodes, setTeamCodes] = useState<string[]>(workspaceSession.teamCodes);
  const [activeTab, setActiveTab] = useState<'monitor' | 'paragraphs' | 'results'>('monitor');

  const [titleDraft, setTitleDraft] = useState(workspaceSession.title);
  const [titleDirty, setTitleDirty] = useState(false);
  const [savingTitle, setSavingTitle] = useState(false);
  const [titleSavedMsg, setTitleSavedMsg] = useState('');

  const [paragraphDraft, setParagraphDraft] = useState(DEFAULT_COMMON_PARAGRAPH.text);
  const [paragraphDirty, setParagraphDirty] = useState(false);
  const [savingParagraph, setSavingParagraph] = useState(false);
  const [paragraphSavedMsg, setParagraphSavedMsg] = useState('');

  const [editingNames, setEditingNames] = useState<Record<number, string>>({
    1: 'Team 1',
    2: 'Team 2',
    3: 'Team 3',
    4: 'Team 4',
    5: 'Team 5',
    6: 'Team 6',
  });
  const [namesDirty, setNamesDirty] = useState(false);
  const [savingNames, setSavingNames] = useState(false);
  const [namesSavedMsg, setNamesSavedMsg] = useState('');

  const [copiedCodeIdx, setCopiedCodeIdx] = useState<number | 'all' | null>(null);
  const [confirmRegenTeam, setConfirmRegenTeam] = useState<number | null>(null);
  const [confirmResetTeam, setConfirmResetTeam] = useState<number | null>(null);
  const [busyAction, setBusyAction] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const [showResetConfirm, setShowResetConfirm] = useState(false);

  const [nowMs, setNowMs] = useState(() => Date.now());

  useEffect(() => {
    setTeamCodes(workspaceSession.teamCodes);
  }, [workspaceSession.sessionId, workspaceSession.teamCodes]);

  useEffect(() => {
    const unsubSession = subscribeSession(sessionId, (data) => {
      setSession(data);
    });
    const unsubTeams = subscribeAllTeamsForAdminByKeys(
      sessionId,
      workspaceSession.teamDocKeys,
      (data) => {
        setTeams(data);
      }
    );
    return () => {
      unsubSession();
      unsubTeams();
    };
  }, [sessionId, workspaceSession.teamDocKeys]);

  const leaderboard = useMemo(() => teamsToLeaderboardEntries(teams), [teams]);

  useEffect(() => {
    if (!session) return;
    if (!titleDirty) {
      setTitleDraft(session.title);
    }
    if (!paragraphDirty) {
      setParagraphDraft(session.commonParagraph || DEFAULT_COMMON_PARAGRAPH.text);
    }
  }, [session, titleDirty, paragraphDirty]);

  useEffect(() => {
    if (!namesDirty && leaderboard.length === 6) {
      const next: Record<number, string> = {};
      leaderboard.forEach((entry) => {
        next[entry.teamNumber] = entry.teamName;
      });
      setEditingNames(next);
    }
  }, [leaderboard, namesDirty]);

  const hasAnyActiveTeam = useMemo(
    () => leaderboard.some((e) => e.status === 'typing' || e.status === 'correcting'),
    [leaderboard]
  );

  const hasAnyStartedTeam = useMemo(
    () => leaderboard.some((e) => e.status !== 'waiting' || e.teamStartedAt !== null),
    [leaderboard]
  );

  useEffect(() => {
    if (!session || session.status === 'paused' || session.status === 'completed' || !hasAnyActiveTeam) {
      return;
    }
    const interval = setInterval(() => {
      setNowMs(Date.now());
    }, 100);
    return () => clearInterval(interval);
  }, [session?.status, hasAnyActiveTeam]);

  const completedCount = useMemo(
    () => leaderboard.filter((e) => e.status === 'completed').length,
    [leaderboard]
  );

  useEffect(() => {
    if (session && session.status !== 'completed' && completedCount === 6 && teams.length === 6) {
      markSessionCompleted(sessionId, session.adminSeq, adminToken).catch(console.error);
    }
  }, [session, completedCount, teams.length, sessionId, adminToken]);

  const getTeamElapsedMs = (entry?: LeaderboardEntry): number => {
    if (!session || !entry || !entry.teamStartedAt || entry.status === 'waiting') return 0;
    if (entry.status === 'completed' && entry.completionTimeMs !== null) {
      return entry.completionTimeMs;
    }
    const effectivePaused = Math.max(
      0,
      (session.totalPausedMs || 0) - (entry.startPausedOffsetMs || 0)
    );
    if (session.status === 'paused' && session.pausedAt) {
      return Math.max(
        0,
        session.pausedAt.toMillis() - entry.teamStartedAt.toMillis() - effectivePaused
      );
    }
    const serverNow = nowMs + serverOffsetMs;
    return Math.max(0, serverNow - entry.teamStartedAt.toMillis() - effectivePaused);
  };

  if (!session) {
    return (
      <div className="max-w-6xl mx-auto px-6 py-12">
        <div className="bg-white border border-slate-200 rounded-xl p-8 text-center text-sm text-slate-500">
          Loading competition session {sessionId}...
        </div>
      </div>
    );
  }

  const canEditLobbyConfig = session.status === 'lobby' && !hasAnyStartedTeam;
  const activeParagraphText =
    normalizeParagraphText(paragraphDraft) || session.commonParagraph || DEFAULT_COMMON_PARAGRAPH.text;
  const paragraphMeta = buildParagraphMeta(activeParagraphText, 'Common Competition Paragraph');
  const previewLines = splitParagraphIntoLines(activeParagraphText);

  const handleCopyCode = async (code: string, idx: number | 'all') => {
    try {
      await navigator.clipboard.writeText(code);
      setCopiedCodeIdx(idx);
      setTimeout(() => setCopiedCodeIdx(null), 2000);
    } catch {
      // ignore
    }
  };

  const handleCopyAllCodes = () => {
    const lines = teamCodes.map((code, idx) => {
      const name = editingNames[idx + 1] ?? `Team ${idx + 1}`;
      return `${name}: ${code}`;
    });
    handleCopyCode(lines.join('\n'), 'all');
  };

  const handleSaveTitle = async (e: React.FormEvent) => {
    e.preventDefault();
    setActionError(null);
    setSavingTitle(true);
    try {
      const updatedTitle = await updateCompetitionSettings(
        sessionId,
        session.adminSeq,
        adminToken,
        workspaceSession.adminIndexKey,
        titleDraft
      );
      setTitleDirty(false);
      setTitleDraft(updatedTitle);
      setTitleSavedMsg('Competition title saved.');
      setTimeout(() => setTitleSavedMsg(''), 2500);
      if (onWorkspaceUpdated) {
        onWorkspaceUpdated({ ...workspaceSession, title: updatedTitle, teamCodes });
      }
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Unable to save competition title.');
    } finally {
      setSavingTitle(false);
    }
  };

  const handleSaveParagraph = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canEditLobbyConfig) return;
    setActionError(null);
    setSavingParagraph(true);
    try {
      const saved = await updateCommonParagraph(
        sessionId,
        session.adminSeq,
        adminToken,
        workspaceSession.teamDocKeys,
        paragraphDraft
      );
      setParagraphDirty(false);
      setParagraphDraft(saved);
      setParagraphSavedMsg('Common paragraph updated for all 6 teams.');
      setTimeout(() => setParagraphSavedMsg(''), 3000);
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Unable to save competition paragraph.');
    } finally {
      setSavingParagraph(false);
    }
  };

  const handleRestoreDefaultParagraph = () => {
    if (!canEditLobbyConfig) return;
    setParagraphDraft(DEFAULT_COMMON_PARAGRAPH.text);
    setParagraphDirty(
      normalizeParagraphText(DEFAULT_COMMON_PARAGRAPH.text) !==
        normalizeParagraphText(session.commonParagraph)
    );
  };

  const handleSaveNames = async (e: React.FormEvent) => {
    e.preventDefault();
    setActionError(null);
    setSavingNames(true);
    try {
      await updateTeamNames(
        sessionId,
        session.adminSeq,
        adminToken,
        workspaceSession.teamDocKeys,
        editingNames
      );
      setNamesDirty(false);
      setNamesSavedMsg('Team names updated.');
      setTimeout(() => setNamesSavedMsg(''), 2500);
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Unable to save team names.');
    } finally {
      setSavingNames(false);
    }
  };

  const handleRegenerateCode = async (teamNum: number) => {
    setActionError(null);
    setBusyAction(true);
    try {
      const oldCode = teamCodes[teamNum - 1];
      const nextCodes = await regenerateTeamCode(
        sessionId,
        session.adminSeq,
        adminToken,
        workspaceSession.adminIndexKey,
        teamNum,
        oldCode,
        workspaceSession.teamDocKeys[teamNum - 1],
        teamCodes
      );
      setTeamCodes(nextCodes);
      setConfirmRegenTeam(null);
      if (onWorkspaceUpdated) {
        onWorkspaceUpdated({ ...workspaceSession, title: session.title, teamCodes: nextCodes });
      }
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Unable to regenerate team code.');
    } finally {
      setBusyAction(false);
    }
  };

  const handleResetSingleTeam = async (teamNum: number) => {
    setActionError(null);
    setBusyAction(true);
    try {
      const targetTeam = teams.find((t) => t.teamNumber === teamNum);
      const otherTeamsStarted = teams.some(
        (t) => t.teamNumber !== teamNum && (t.status !== 'waiting' || t.teamStartedAt !== null)
      );
      await resetSingleTeam(
        sessionId,
        session,
        adminToken,
        teamNum,
        workspaceSession.teamDocKeys[teamNum - 1],
        targetTeam?.teamResetCount ?? 0,
        otherTeamsStarted
      );
      setConfirmResetTeam(null);
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Unable to reset team station.');
    } finally {
      setBusyAction(false);
    }
  };

  const handlePause = async () => {
    setActionError(null);
    setBusyAction(true);
    try {
      await pauseCompetition(sessionId, session.adminSeq, adminToken);
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Unable to pause competition.');
    } finally {
      setBusyAction(false);
    }
  };

  const handleResume = async () => {
    setActionError(null);
    setBusyAction(true);
    try {
      await resumeCompetition(sessionId, session, adminToken, serverOffsetMs);
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Unable to resume competition.');
    } finally {
      setBusyAction(false);
    }
  };

  const handleConfirmReset = async () => {
    setActionError(null);
    setBusyAction(true);
    try {
      await resetCompetition(
        sessionId,
        session,
        adminToken,
        workspaceSession.teamDocKeys,
        teams
      );
      setShowResetConfirm(false);
      setConfirmResetTeam(null);
      setActiveTab('monitor');
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Unable to reset competition.');
    } finally {
      setBusyAction(false);
    }
  };

  const handleReleaseStation = async (teamNum: number) => {
    setActionError(null);
    setBusyAction(true);
    try {
      await releaseTeamStation(
        sessionId,
        session.adminSeq,
        adminToken,
        teamNum,
        workspaceSession.teamDocKeys[teamNum - 1]
      );
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Unable to release station.');
    } finally {
      setBusyAction(false);
    }
  };

  if (activeTab === 'results') {
    return (
      <ResultsScreen
        session={session}
        entries={leaderboard}
        onBack={() => setActiveTab('monitor')}
        backLabel="Back to Admin Monitor"
      />
    );
  }

  const claimedCount = leaderboard.filter((e) => e.claimed).length;

  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 py-6 space-y-6">
      {/* Admin Control Header */}
      <div className="bg-white border border-slate-200 rounded-xl p-5 sm:p-6 flex flex-col lg:flex-row lg:items-center justify-between gap-5">
        <div className="space-y-1">
          <div className="flex flex-wrap items-center gap-3 text-xs font-medium text-slate-500">
            <span>Administrator Control Panel</span>
            <span aria-hidden="true">·</span>
            <span>Session {session.sessionCode}</span>
            <span aria-hidden="true">·</span>
            <span>{claimedCount} / 6 Stations Joined</span>
            <span aria-hidden="true">·</span>
            <span
              className={
                session.status === 'paused'
                  ? 'text-orange-600 font-semibold'
                  : session.status === 'completed'
                    ? 'text-emerald-700 font-semibold'
                    : hasAnyActiveTeam
                      ? 'text-blue-600 font-semibold'
                      : 'text-slate-700 font-semibold'
              }
            >
              {session.status === 'paused'
                ? 'Paused'
                : session.status === 'completed'
                  ? 'Completed'
                  : hasAnyActiveTeam
                    ? 'Teams Active'
                    : 'Stations Ready (Teams Start Independently)'}
            </span>
          </div>
          <h1 className="text-2xl font-bold text-slate-900">{session.title}</h1>
        </div>

        <div className="flex flex-wrap items-center gap-2.5 shrink-0">
          {hasAnyActiveTeam && session.status !== 'paused' && session.status !== 'completed' && (
            <button
              type="button"
              disabled={busyAction}
              onClick={handlePause}
              className="inline-flex items-center gap-2 px-4 py-2.5 bg-orange-600 hover:bg-orange-700 disabled:opacity-50 text-white text-sm font-semibold rounded-lg transition-colors cursor-pointer whitespace-nowrap"
            >
              <Pause className="w-4 h-4" />
              Pause All Teams
            </button>
          )}

          {session.status === 'paused' && (
            <button
              type="button"
              disabled={busyAction}
              onClick={handleResume}
              className="inline-flex items-center gap-2 px-4 py-2.5 bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-white text-sm font-semibold rounded-lg transition-colors cursor-pointer whitespace-nowrap"
            >
              <Play className="w-4 h-4" />
              Resume All Teams
            </button>
          )}

          {(completedCount > 0 || session.status === 'completed') && (
            <button
              type="button"
              onClick={() => setActiveTab('results')}
              className="inline-flex items-center gap-2 px-4 py-2.5 bg-emerald-600 hover:bg-emerald-700 text-white text-sm font-semibold rounded-lg transition-colors cursor-pointer whitespace-nowrap"
            >
              <Trophy className="w-4 h-4" />
              Final Results
            </button>
          )}

          {(hasAnyStartedTeam || session.status !== 'lobby') && (
            <button
              type="button"
              disabled={busyAction}
              onClick={() => setShowResetConfirm(true)}
              className="inline-flex items-center gap-2 px-4 py-2.5 bg-white hover:bg-slate-50 border border-slate-300 text-slate-700 text-sm font-medium rounded-lg transition-colors cursor-pointer whitespace-nowrap"
            >
              <RotateCcw className="w-4 h-4" />
              Reset All
            </button>
          )}

          <button
            type="button"
            onClick={onExitSession}
            className="px-3.5 py-2.5 text-sm font-medium text-slate-600 hover:text-slate-900 cursor-pointer whitespace-nowrap"
          >
            Switch Session
          </button>
        </div>
      </div>

      {actionError && (
        <div className="bg-red-50 border border-red-200 rounded-xl px-4 py-3 text-sm text-red-700">
          {actionError}
        </div>
      )}

      {/* Sub-Navigation & Shared Clock */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="flex items-center gap-1 p-1 bg-slate-200/70 rounded-lg w-fit">
          <button
            type="button"
            onClick={() => setActiveTab('monitor')}
            className={`inline-flex items-center gap-2 px-3.5 py-2 text-xs font-semibold rounded-md transition-colors cursor-pointer whitespace-nowrap ${
              activeTab === 'monitor'
                ? 'bg-white text-slate-900 shadow-xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <Monitor className="w-3.5 h-3.5" />
            Live Monitor & Leaderboard
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('paragraphs')}
            className={`inline-flex items-center gap-2 px-3.5 py-2 text-xs font-semibold rounded-md transition-colors cursor-pointer whitespace-nowrap ${
              activeTab === 'paragraphs'
                ? 'bg-white text-slate-900 shadow-xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <BookOpen className="w-3.5 h-3.5" />
            Competition Paragraph
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-4 bg-white border border-slate-200 rounded-lg px-4 py-2 text-xs text-slate-600">
          <span>
            Started Teams:{' '}
            <strong className="font-mono text-slate-900">
              {leaderboard.filter((e) => e.teamStartedAt !== null).length} / 6
            </strong>
          </span>
          <span aria-hidden="true">·</span>
          <span>
            Verified Complete:{' '}
            <strong className="font-mono text-emerald-700">{completedCount} / 6</strong>
          </span>
          <span aria-hidden="true">·</span>
          <span>
            Member Rotation Guide: <strong className="font-mono text-slate-900">45s</strong> (manual)
          </span>
        </div>
      </div>

      {activeTab === 'monitor' ? (
        <div className="space-y-8">
          {/* Competition Settings (Admin Only) */}
          <form
            onSubmit={handleSaveTitle}
            className="bg-white border border-slate-200 rounded-xl p-5 flex flex-col sm:flex-row sm:items-end gap-4"
          >
            <label className="flex-1 block space-y-1.5">
              <span className="text-sm font-semibold text-slate-900 flex items-center gap-2">
                <SlidersHorizontal className="w-4 h-4 text-slate-500" />
                Competition Title & Settings
              </span>
              <input
                type="text"
                maxLength={120}
                required
                value={titleDraft}
                onChange={(e) => {
                  setTitleDirty(true);
                  setTitleDraft(e.target.value);
                }}
                className="w-full px-3.5 py-2 text-sm bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500 focus:bg-white"
              />
            </label>
            <div className="flex items-center gap-3 shrink-0">
              {titleSavedMsg && (
                <span className="text-xs font-medium text-emerald-700">{titleSavedMsg}</span>
              )}
              <button
                type="submit"
                disabled={savingTitle || !titleDirty || !titleDraft.trim()}
                className="inline-flex items-center gap-1.5 px-4 py-2 bg-slate-900 hover:bg-slate-800 disabled:opacity-40 text-white text-xs font-semibold rounded-lg transition-colors cursor-pointer whitespace-nowrap"
              >
                <Save className="w-3.5 h-3.5" />
                {savingTitle ? 'Saving...' : 'Save Settings'}
              </button>
            </div>
          </form>

          {/* Unique Team Access Codes Panel */}
          <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="text-base font-semibold text-slate-900 flex items-center gap-2">
                  <KeyRound className="w-4 h-4 text-blue-600" />
                  Unique Team Access Codes
                </h2>
                <p className="text-xs text-slate-500 mt-0.5">
                  Each team receives its own access code for private station login and can only access
                  its own typing workspace.
                </p>
              </div>
              <button
                type="button"
                onClick={handleCopyAllCodes}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 bg-slate-100 hover:bg-slate-200 border border-slate-200 text-slate-800 text-xs font-semibold rounded-lg transition-colors cursor-pointer whitespace-nowrap"
              >
                {copiedCodeIdx === 'all' ? (
                  <>
                    <Check className="w-3.5 h-3.5 text-emerald-600" />
                    Copied All Codes
                  </>
                ) : (
                  <>
                    <Copy className="w-3.5 h-3.5 text-slate-500" />
                    Copy All 6 Codes
                  </>
                )}
              </button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
              {teamCodes.map((code, idx) => {
                const num = idx + 1;
                const entry = leaderboard.find((e) => e.teamNumber === num);
                const isConfirmingRegen = confirmRegenTeam === num;
                return (
                  <div
                    key={code}
                    className="px-3.5 py-2.5 bg-slate-50 border border-slate-200 rounded-lg space-y-2"
                  >
                    <div className="flex items-center justify-between gap-3">
                      <div className="min-w-0">
                        <div className="text-xs font-medium text-slate-500 truncate">
                          {entry?.teamName ?? `Team ${num}`} ·{' '}
                          <span className={entry?.claimed ? 'text-emerald-700' : 'text-slate-400'}>
                            {entry?.claimed ? 'Joined' : 'Waiting'}
                          </span>
                        </div>
                        <div className="font-mono font-bold text-sm text-slate-900 tracking-wide mt-0.5">
                          {code}
                        </div>
                      </div>
                      <div className="flex items-center gap-1 shrink-0">
                        <button
                          type="button"
                          onClick={() => handleCopyCode(code, idx)}
                          title={`Copy code for Team ${num}`}
                          className="p-2 text-slate-500 hover:text-slate-900 hover:bg-slate-200/60 rounded-md transition-colors cursor-pointer"
                        >
                          {copiedCodeIdx === idx ? (
                            <Check className="w-4 h-4 text-emerald-600" />
                          ) : (
                            <Copy className="w-4 h-4" />
                          )}
                        </button>
                        <button
                          type="button"
                          disabled={busyAction}
                          onClick={() =>
                            setConfirmRegenTeam(isConfirmingRegen ? null : num)
                          }
                          title={`Regenerate access code for Team ${num}`}
                          className="p-2 text-slate-500 hover:text-blue-700 hover:bg-slate-200/60 rounded-md transition-colors cursor-pointer disabled:opacity-40"
                        >
                          <RefreshCw className="w-4 h-4" />
                        </button>
                      </div>
                    </div>

                    {isConfirmingRegen && (
                      <div className="flex items-center justify-between gap-2 pt-1.5 border-t border-slate-200 text-xs">
                        <span className="text-amber-800 font-medium">Replace this team code?</span>
                        <div className="flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => setConfirmRegenTeam(null)}
                            className="px-2 py-1 text-slate-600 hover:text-slate-900 cursor-pointer"
                          >
                            Cancel
                          </button>
                          <button
                            type="button"
                            disabled={busyAction}
                            onClick={() => handleRegenerateCode(num)}
                            className="px-2.5 py-1 bg-blue-600 hover:bg-blue-700 text-white font-semibold rounded cursor-pointer disabled:opacity-50"
                          >
                            Regenerate
                          </button>
                        </div>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </div>

          {/* Team Name Management (Editable before teams start) */}
          {session.status !== 'completed' && !hasAnyStartedTeam && (
            <form
              onSubmit={handleSaveNames}
              className="bg-white border border-slate-200 rounded-xl p-5 space-y-4"
            >
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h2 className="text-base font-semibold text-slate-900 flex items-center gap-2">
                    <Users className="w-4 h-4 text-slate-500" />
                    Edit Team Names
                  </h2>
                  <p className="text-xs text-slate-500 mt-0.5">
                    Customize the six team names before teams begin typing.
                  </p>
                </div>
                <div className="flex items-center gap-3">
                  {namesSavedMsg && (
                    <span className="text-xs font-medium text-emerald-700">{namesSavedMsg}</span>
                  )}
                  <button
                    type="submit"
                    disabled={savingNames || !namesDirty}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 bg-slate-900 hover:bg-slate-800 disabled:opacity-40 text-white text-xs font-semibold rounded-lg transition-colors cursor-pointer"
                  >
                    <Save className="w-3.5 h-3.5" />
                    {savingNames ? 'Saving...' : 'Save Team Names'}
                  </button>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                {[1, 2, 3, 4, 5, 6].map((num) => (
                  <label key={num} className="block space-y-1">
                    <span className="text-xs font-medium text-slate-500">
                      Team {num} ({teamCodes[num - 1]})
                    </span>
                    <input
                      type="text"
                      maxLength={50}
                      value={editingNames[num] ?? `Team ${num}`}
                      onChange={(e) => {
                        setNamesDirty(true);
                        setEditingNames((prev) => ({ ...prev, [num]: e.target.value }));
                      }}
                      className="w-full px-3 py-2 text-sm bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500 focus:bg-white"
                    />
                  </label>
                ))}
              </div>
            </form>
          )}

          {/* Centralised Live Leaderboard (Administrator View Only) */}
          <div className="space-y-3">
            <div className="flex items-center justify-between">
              <h2 className="text-lg font-semibold text-slate-900">
                Centralised Live Leaderboard (Admin Only)
              </h2>
              <span className="text-xs text-slate-500 tabular-nums">
                {completedCount} of 6 teams verified complete
              </span>
            </div>
            <LeaderboardTable entries={leaderboard} showExtendedColumns />
          </div>

          {/* 6-Team Simultaneous Station Monitor */}
          <div className="space-y-3">
            <h2 className="text-lg font-semibold text-slate-900">Six-Station Live Monitor</h2>
            <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
              {[1, 2, 3, 4, 5, 6].map((num) => {
                const entry = leaderboard.find((e) => e.teamNumber === num);
                const team = teams.find((t) => t.teamNumber === num);
                const status = entry?.status ?? 'waiting';
                const teamElapsed = getTeamElapsedMs(entry);
                const canResetTeam =
                  team !== undefined && (team.status !== 'waiting' || team.teamStartedAt !== null);

                const borderColor =
                  status === 'completed'
                    ? 'border-emerald-300'
                    : status === 'correcting'
                      ? 'border-amber-300'
                      : status === 'typing'
                        ? 'border-blue-200'
                        : 'border-slate-200';

                return (
                  <div
                    key={num}
                    className={`bg-white border ${borderColor} rounded-xl p-5 space-y-4`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <div className="text-xs text-slate-500">
                          <span className="font-mono font-semibold text-slate-700">
                            {teamCodes[num - 1]}
                          </span>{' '}
                          · {entry?.claimed ? 'Computer Connected' : 'Awaiting Join'}
                        </div>
                        <h3 className="text-base font-bold text-slate-900 mt-0.5">
                          {entry?.teamName ?? `Team ${num}`}
                        </h3>
                      </div>
                      <span
                        className={`text-xs font-semibold ${
                          status === 'completed'
                            ? 'text-emerald-700'
                            : status === 'correcting'
                              ? 'text-amber-700'
                              : status === 'typing'
                                ? 'text-blue-600'
                                : 'text-slate-500'
                        }`}
                      >
                        {status === 'completed'
                          ? 'Completed'
                          : status === 'correcting'
                            ? `Correcting (${entry?.errorCount ?? 0} lines)`
                            : status === 'typing'
                              ? 'Typing'
                              : 'Waiting'}
                      </span>
                    </div>

                    <div className="grid grid-cols-2 gap-2 py-2 border-y border-slate-100 text-xs">
                      <div>
                        <div className="text-slate-400">Elapsed Timer</div>
                        <div className="font-mono font-semibold text-slate-900 tabular-nums mt-0.5">
                          {formatElapsedTime(teamElapsed, status === 'completed')}
                        </div>
                      </div>
                      <div className="text-right">
                        <div className="text-slate-400">Progress</div>
                        <div className="font-mono font-semibold text-slate-900 tabular-nums mt-0.5">
                          {entry?.correctChars ?? 0}/{entry?.totalChars ?? 0}
                        </div>
                      </div>
                    </div>

                    <div className="space-y-1.5">
                      <div className="flex justify-between text-xs text-slate-500">
                        <span>Accuracy Progress</span>
                        <span className="font-mono font-semibold text-slate-700 tabular-nums">
                          {(entry?.progressPct ?? 0).toFixed(1)}%
                        </span>
                      </div>
                      <div className="h-2 bg-slate-100 rounded-full overflow-hidden">
                        <div
                          className={`h-full transition-all duration-300 ${
                            status === 'completed'
                              ? 'bg-emerald-600'
                              : status === 'correcting'
                                ? 'bg-orange-500'
                                : 'bg-blue-600'
                          }`}
                          style={{ width: `${Math.min(100, entry?.progressPct ?? 0)}%` }}
                        />
                      </div>
                    </div>

                    {team && team.typedText.length > 0 && (
                      <p className="text-xs text-slate-500 font-mono truncate">
                        Latest: &ldquo;{team.typedText.slice(-48)}&rdquo;
                      </p>
                    )}

                    {(entry?.claimed || canResetTeam) && (
                      <div className="pt-1 flex flex-wrap items-center justify-between gap-2 text-xs">
                        {entry?.claimed && (
                          <button
                            type="button"
                            disabled={busyAction}
                            onClick={() => handleReleaseStation(num)}
                            className="inline-flex items-center gap-1.5 font-medium text-slate-500 hover:text-slate-800 cursor-pointer disabled:opacity-40"
                          >
                            <Unlock className="w-3.5 h-3.5" />
                            Release Station Lock
                          </button>
                        )}

                        {canResetTeam && confirmResetTeam !== num && (
                          <button
                            type="button"
                            disabled={busyAction}
                            onClick={() => setConfirmResetTeam(num)}
                            className="inline-flex items-center gap-1.5 font-medium text-red-600 hover:text-red-800 cursor-pointer disabled:opacity-40 ml-auto"
                          >
                            <RotateCcw className="w-3.5 h-3.5" />
                            Reset Team
                          </button>
                        )}
                      </div>
                    )}

                    {confirmResetTeam === num && (
                      <div className="flex items-center justify-between gap-2 pt-2 border-t border-slate-100 text-xs">
                        <span className="text-red-700 font-medium">
                          Reset {entry?.teamName ?? `Team ${num}`} only?
                        </span>
                        <div className="flex items-center gap-2">
                          <button
                            type="button"
                            onClick={() => setConfirmResetTeam(null)}
                            className="text-slate-600 hover:text-slate-900 cursor-pointer"
                          >
                            Cancel
                          </button>
                          <button
                            type="button"
                            disabled={busyAction}
                            onClick={() => handleResetSingleTeam(num)}
                            className="px-2.5 py-1 bg-red-600 hover:bg-red-700 text-white font-semibold rounded cursor-pointer disabled:opacity-50"
                          >
                            Confirm
                          </button>
                        </div>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      ) : (
        /* Shared Common Paragraph Editor & Consistent Line Preview */
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          <form
            onSubmit={handleSaveParagraph}
            className="bg-white border border-slate-200 rounded-xl p-6 space-y-4 flex flex-col"
          >
            <div className="flex flex-wrap items-start justify-between gap-3 border-b border-slate-100 pb-4">
              <div>
                <h2 className="text-base font-bold text-slate-900">
                  Shared Competition Paragraph
                </h2>
                <p className="text-xs text-slate-500 mt-0.5">
                  All 6 teams receive this identical paragraph, wording, spacing, punctuation, and
                  line layout.
                </p>
              </div>
              <div className="text-xs font-mono text-slate-600 tabular-nums text-right shrink-0">
                <div>{paragraphMeta.wordCount} words</div>
                <div>{paragraphMeta.charCount} chars</div>
              </div>
            </div>

            {!canEditLobbyConfig && (
              <div className="bg-amber-50 border border-amber-200 rounded-lg px-3.5 py-2.5 text-xs text-amber-900">
                Paragraph editing is locked because at least one team has started typing or the
                session is completed. Use Reset All to modify the competition paragraph.
              </div>
            )}

            <textarea
              value={paragraphDraft}
              disabled={!canEditLobbyConfig || savingParagraph}
              onChange={(e) => {
                setParagraphDirty(true);
                setParagraphDraft(e.target.value);
              }}
              rows={11}
              spellCheck
              className="w-full flex-1 min-h-[260px] p-4 font-mono text-sm leading-relaxed bg-slate-50 border border-slate-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-blue-500 focus:bg-white disabled:opacity-70"
            />

            <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
              <div className="flex items-center gap-3">
                <button
                  type="button"
                  disabled={!canEditLobbyConfig || savingParagraph}
                  onClick={handleRestoreDefaultParagraph}
                  className="px-3 py-2 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 disabled:opacity-40 rounded-lg transition-colors cursor-pointer"
                >
                  Restore Default (165 words)
                </button>
                {paragraphSavedMsg && (
                  <span className="text-xs font-medium text-emerald-700">{paragraphSavedMsg}</span>
                )}
              </div>
              <button
                type="submit"
                disabled={
                  !canEditLobbyConfig ||
                  savingParagraph ||
                  paragraphMeta.charCount < 100 ||
                  paragraphMeta.charCount > 5000
                }
                className="inline-flex items-center gap-1.5 px-4 py-2 bg-blue-600 hover:bg-blue-700 disabled:opacity-40 text-white text-xs font-semibold rounded-lg transition-colors cursor-pointer whitespace-nowrap"
              >
                <Save className="w-3.5 h-3.5" />
                {savingParagraph ? 'Saving...' : 'Save Common Paragraph'}
              </button>
            </div>
          </form>

          <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
            <div className="flex items-center justify-between gap-2 border-b border-slate-100 pb-4">
              <div>
                <h2 className="text-base font-bold text-slate-900">
                  Team Station Numbered-Line Preview
                </h2>
                <p className="text-xs text-slate-500 mt-0.5">
                  Exact L1–L{previewLines.length} structure shown identically to all 6 teams.
                </p>
              </div>
              <span className="text-xs font-mono text-slate-500">
                {previewLines.length} lines
              </span>
            </div>

            <div className="space-y-1.5 max-h-[420px] overflow-y-auto pr-1">
              {previewLines.map((line) => (
                <div
                  key={line.lineNumber}
                  className="flex items-baseline gap-3 px-2.5 py-1.5 rounded-lg bg-slate-50/70"
                >
                  <span className="w-8 shrink-0 text-xs font-mono tabular-nums text-slate-400">
                    L{line.lineNumber}
                  </span>
                  <span className="text-sm text-slate-800 leading-relaxed">{line.displayText}</span>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {showResetConfirm && (
        <div className="fixed inset-0 z-50 bg-slate-900/40 flex items-center justify-center p-4">
          <div className="bg-white border border-slate-200 rounded-xl max-w-md w-full p-6 space-y-4">
            <div className="flex items-center gap-3 text-orange-600">
              <AlertTriangle className="w-6 h-6 shrink-0" />
              <h3 className="text-lg font-bold text-slate-900">Reset Competition Session?</h3>
            </div>
            <p className="text-sm text-slate-600 leading-relaxed">
              This will clear all six teams&apos; typed text, completion times, and timers, returning
              the session to the Lobby state. Station connections, team codes, and custom team names
              will be preserved.
            </p>
            <div className="flex items-center justify-end gap-3 pt-2">
              <button
                type="button"
                onClick={() => setShowResetConfirm(false)}
                className="px-4 py-2 text-sm font-medium text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={busyAction}
                onClick={handleConfirmReset}
                className="px-4 py-2 text-sm font-semibold text-white bg-red-600 hover:bg-red-700 rounded-lg cursor-pointer"
              >
                {busyAction ? 'Resetting...' : 'Confirm Reset'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
