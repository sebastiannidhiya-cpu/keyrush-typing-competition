import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  Clock,
  PauseCircle,
  Play,
  ShieldAlert,
} from 'lucide-react';
import {
  JoinedTeamCredentials,
  startTeamCompetition,
  subscribeSession,
  subscribeTeamStateByKey,
  syncTeamProgress,
} from '../services/competitionService';
import {
  AccuracyAnalysis,
  CompetitionSession,
  TeamState,
  TeamStatus,
} from '../types/competition';
import { analyzeAccuracy, formatElapsedTime } from '../utils/accuracy';

interface TeamArenaProps {
  credentials: JoinedTeamCredentials;
  serverOffsetMs: number;
  onLeaveStation: () => void;
}

export const TeamArena: React.FC<TeamArenaProps> = ({
  credentials,
  serverOffsetMs,
  onLeaveStation,
}) => {
  const { sessionId, teamNumber, teamDocKey, teamChainSeed, teamCode, stationId } = credentials;
  const [session, setSession] = useState<CompetitionSession | null>(null);
  const [team, setTeam] = useState<TeamState | null>(null);

  const [localText, setLocalText] = useState('');
  const [cursorPos, setCursorPos] = useState(0);
  const [inCorrectingMode, setInCorrectingMode] = useState(false);
  const [guardNotice, setGuardNotice] = useState<string | null>(null);
  const [startError, setStartError] = useState<string | null>(null);
  const [startingBusy, setStartingBusy] = useState(false);
  const [nowMs, setNowMs] = useState(() => Date.now());

  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const leftScrollRef = useRef<HTMLDivElement | null>(null);
  const activeWordRef = useRef<HTMLSpanElement | null>(null);

  const initializedResetSigRef = useRef<string | null>(null);
  const lastSyncedPayloadRef = useRef<string>('');
  const completionSubmittedRef = useRef(false);

  useEffect(() => {
    const unsubSession = subscribeSession(sessionId, setSession);
    const unsubTeam = subscribeTeamStateByKey(sessionId, teamDocKey, setTeam);
    return () => {
      unsubSession();
      unsubTeam();
    };
  }, [sessionId, teamDocKey]);

  // Immediately disconnect this station if Admin released the lock or rotated this team's access code
  useEffect(() => {
    if (team && team.claimedStationId !== stationId) {
      onLeaveStation();
    }
  }, [team, stationId, onLeaveStation]);

  const draftStorageKey = useMemo(() => {
    const resetId = session?.resetCount ?? 0;
    const teamResetId = team?.teamResetCount ?? 0;
    return `keyrush_draft_${sessionId}_${teamNumber}_r${resetId}_t${teamResetId}`;
  }, [sessionId, teamNumber, session?.resetCount, team?.teamResetCount]);

  // Restore text & verification state from Firestore / sessionStorage on initial load or session/team reset
  useEffect(() => {
    if (!session || !team) return;
    const resetSig = `${session.resetCount}:${team.teamResetCount ?? 0}`;
    if (initializedResetSigRef.current !== resetSig) {
      initializedResetSigRef.current = resetSig;
      completionSubmittedRef.current = team.status === 'completed';

      let initialText = team.typedText;
      if (team.status !== 'completed' && team.teamStartedAt !== null && session.status !== 'paused') {
        try {
          const savedDraft = sessionStorage.getItem(draftStorageKey);
          if (savedDraft !== null && savedDraft.length > initialText.length) {
            initialText = savedDraft;
          }
        } catch {
          // ignore
        }
      }

      setLocalText(initialText);
      setCursorPos(initialText.length);
      setInCorrectingMode(team.status === 'correcting');
      lastSyncedPayloadRef.current = initialText;
    } else if (team.status === 'completed') {
      completionSubmittedRef.current = true;
      setLocalText(team.typedText);
      setCursorPos(team.typedText.length);
      setInCorrectingMode(false);
    } else if (team.status === 'waiting' && team.teamStartedAt === null) {
      completionSubmittedRef.current = false;
      setLocalText('');
      setCursorPos(0);
      setInCorrectingMode(false);
    }
  }, [session, team, draftStorageKey]);

  const isTeamRunning = Boolean(
    session &&
      team &&
      session.status !== 'paused' &&
      session.status !== 'completed' &&
      team.teamStartedAt !== null &&
      team.status !== 'completed'
  );

  // Smooth continuous stopwatch ticker once this team clicks Start Competition
  useEffect(() => {
    if (!isTeamRunning) return;
    const id = setInterval(() => {
      setNowMs(Date.now());
    }, 50);
    return () => clearInterval(id);
  }, [isTeamRunning]);

  const getCurrentElapsedMs = useCallback(() => {
    if (!session || !team) return 0;
    if (team.status === 'completed' && team.completionTimeMs !== null) {
      return team.completionTimeMs;
    }
    if (!team.teamStartedAt || team.status === 'waiting') return 0;

    const effectivePaused = Math.max(
      0,
      (session.totalPausedMs || 0) - (team.startPausedOffsetMs || 0)
    );

    if (session.status === 'paused' && session.pausedAt) {
      return Math.max(0, session.pausedAt.toMillis() - team.teamStartedAt.toMillis() - effectivePaused);
    }

    const serverNow = Date.now() + serverOffsetMs;
    return Math.max(0, serverNow - team.teamStartedAt.toMillis() - effectivePaused);
  }, [session, team, serverOffsetMs]);

  const elapsedMs = useMemo(() => {
    if (!session || !team) return 0;
    if (team.status === 'completed' && team.completionTimeMs !== null) {
      return team.completionTimeMs;
    }
    if (!team.teamStartedAt || team.status === 'waiting') return 0;

    const effectivePaused = Math.max(
      0,
      (session.totalPausedMs || 0) - (team.startPausedOffsetMs || 0)
    );

    if (session.status === 'paused' && session.pausedAt) {
      return Math.max(0, session.pausedAt.toMillis() - team.teamStartedAt.toMillis() - effectivePaused);
    }

    const serverNow = nowMs + serverOffsetMs;
    return Math.max(0, serverNow - team.teamStartedAt.toMillis() - effectivePaused);
  }, [session, team, nowMs, serverOffsetMs]);

  const analysis: AccuracyAnalysis = useMemo(() => {
    if (!team) {
      return {
        isExactMatch: false,
        typedChars: 0,
        totalChars: 0,
        remainingChars: 0,
        typedProgressPct: 0,
        reachedEnd: false,
        lines: [],
        wordStates: [],
        activeWordIndex: 0,
        lineResults: [],
        errorLineNumbers: [],
      };
    }
    return analyzeAccuracy(localText, team.paragraph, cursorPos);
  }, [localText, team, cursorPos]);

  // Scroll Left Panel ONLY when the highlighted word approaches the top or bottom visible boundary
  useEffect(() => {
    const container = leftScrollRef.current;
    const wordEl = activeWordRef.current;
    if (!container || !wordEl || !team?.teamStartedAt) return;

    const containerRect = container.getBoundingClientRect();
    const wordRect = wordEl.getBoundingClientRect();
    const relTop = wordRect.top - containerRect.top;
    const relBottom = wordRect.bottom - containerRect.top;
    const margin = Math.min(72, container.clientHeight * 0.22);

    if (relTop < margin) {
      container.scrollTop = Math.max(0, container.scrollTop + (relTop - margin));
    } else if (relBottom > container.clientHeight - margin) {
      container.scrollTop = container.scrollTop + (relBottom - (container.clientHeight - margin));
    }
  }, [analysis.activeWordIndex, team?.teamStartedAt]);

  // Keep textarea scrolled to cursor when typing at the end
  useEffect(() => {
    const ta = textareaRef.current;
    if (!ta) return;
    if (!inCorrectingMode && document.activeElement === ta) {
      const atEnd = ta.selectionStart >= localText.length - 2;
      if (atEnd) {
        ta.scrollTop = ta.scrollHeight;
      }
    }
  }, [localText, inCorrectingMode]);

  useEffect(() => {
    if (!session || !team || team.status === 'completed' || team.status === 'waiting') return;
    try {
      sessionStorage.setItem(draftStorageKey, localText);
    } catch {
      // ignore
    }
  }, [localText, draftStorageKey, session, team]);

  const flushToFirestore = useCallback(
    async (
      textToSave: string,
      nextCorrecting: boolean,
      forceCompleteMs: number | null = null
    ) => {
      if (
        !session ||
        !team ||
        !team.teamStartedAt ||
        team.status === 'waiting' ||
        session.status === 'paused' ||
        session.status === 'completed' ||
        completionSubmittedRef.current
      ) {
        return;
      }

      const check = analyzeAccuracy(textToSave, team.paragraph);
      let nextStatus: TeamStatus = 'typing';
      let completionTimeMs: number | null = null;
      let progressPct = check.typedProgressPct;
      let correctChars = Math.min(Math.max(0, team.totalChars - 1), check.typedChars);
      let errorCount = 0;

      if (check.isExactMatch) {
        completionSubmittedRef.current = true;
        nextStatus = 'completed';
        completionTimeMs = Math.max(1000, Math.round(forceCompleteMs ?? getCurrentElapsedMs()));
        progressPct = 100;
        correctChars = team.totalChars;
        errorCount = 0;
      } else if (nextCorrecting) {
        nextStatus = 'correcting';
        const totalLines = Math.max(1, check.lineResults.length);
        const okLines = totalLines - check.errorLineNumbers.length;
        progressPct = Math.min(99.5, Math.round((okLines / totalLines) * 1000) / 10);
        correctChars = Math.min(
          Math.max(0, team.totalChars - 1),
          Math.round((okLines / totalLines) * team.totalChars)
        );
        errorCount = check.errorLineNumbers.length;
      }

      const payloadSig = `${textToSave}|${nextStatus}|${errorCount}|${progressPct}`;
      if (payloadSig === lastSyncedPayloadRef.current && nextStatus !== 'completed') {
        return;
      }
      lastSyncedPayloadRef.current = payloadSig;

      await syncTeamProgress(sessionId, teamDocKey, teamChainSeed, {
        typedText: textToSave,
        committedLength: 0,
        correctChars,
        totalChars: team.totalChars,
        progressPct,
        errorCount,
        status: nextStatus,
        completionTimeMs,
      });
    },
    [session, team, sessionId, teamDocKey, teamChainSeed, getCurrentElapsedMs]
  );

  // Debounced background sync to Firestore while typing continuously
  useEffect(() => {
    if (!isTeamRunning) return;
    const timer = setTimeout(() => {
      flushToFirestore(localText, inCorrectingMode);
    }, 1200);
    return () => clearTimeout(timer);
  }, [localText, inCorrectingMode, isTeamRunning, flushToFirestore]);

  const showTempNotice = (msg: string) => {
    setGuardNotice(msg);
    setTimeout(() => setGuardNotice(null), 2600);
  };

  const handleStartTeam = async () => {
    if (!session || !team || team.status !== 'waiting' || startingBusy) return;
    setStartError(null);
    setStartingBusy(true);
    try {
      await startTeamCompetition(sessionId, teamDocKey, teamChainSeed);
      setTimeout(() => {
        textareaRef.current?.focus();
      }, 60);
    } catch (err) {
      setStartError(err instanceof Error ? err.message : 'Unable to start team timer.');
    } finally {
      setStartingBusy(false);
    }
  };

  const handleTextChange = (e: React.ChangeEvent<HTMLTextAreaElement>) => {
    if (!isTeamRunning || !team) {
      return;
    }

    const nextVal = e.target.value;
    const nextCursor = e.target.selectionStart ?? nextVal.length;

    // Guard against accidental full-paragraph wipe (Ctrl+A + Backspace) while allowing editing any typo/sentence
    if (localText.length - nextVal.length > 60) {
      showTempNotice('Bulk deletion of more than 60 characters is blocked to protect your draft.');
      return;
    }

    setLocalText(nextVal);
    setCursorPos(nextCursor);

    const nextCheck = analyzeAccuracy(nextVal, team.paragraph, nextCursor);
    if (nextCheck.isExactMatch) {
      const exactMs = getCurrentElapsedMs();
      setInCorrectingMode(false);
      flushToFirestore(nextVal, false, exactMs);
      return;
    }

    // Automatically check full paragraph once team reaches the end, and recheck after every edit
    if (!inCorrectingMode && nextCheck.reachedEnd) {
      setInCorrectingMode(true);
      flushToFirestore(nextVal, true);
    }
  };

  const handleCheckAccuracy = () => {
    if (!team || !isTeamRunning) return;
    const check = analyzeAccuracy(localText, team.paragraph);
    if (check.isExactMatch) {
      const exactMs = getCurrentElapsedMs();
      setInCorrectingMode(false);
      flushToFirestore(localText, false, exactMs);
    } else {
      setInCorrectingMode(true);
      flushToFirestore(localText, true);
    }
  };

  if (!session || !team) {
    return (
      <div className="max-w-6xl mx-auto px-6 py-12">
        <div className="bg-white border border-slate-200 rounded-xl p-8 text-center text-sm text-slate-500">
          Connecting to Team {teamNumber} station ({teamCode})...
        </div>
      </div>
    );
  }

  const isWaitingToStart = team.status === 'waiting' && team.teamStartedAt === null;
  const isCompleted = team.status === 'completed';
  const isPaused = session.status === 'paused' && !isCompleted;
  const isCorrectingLayout = inCorrectingMode && !isCompleted;
  const inputLocked = isWaitingToStart || isPaused || isCompleted || session.status === 'completed';
  const currentWord = analysis.wordStates[analysis.activeWordIndex];
  const errorLineSet = new Set(analysis.errorLineNumbers);

  return (
    <div className="max-w-[1440px] mx-auto px-4 sm:px-6 py-3 space-y-3">
      {/* Top Bar: Team Name, Start Button (when waiting), and Overall Elapsed Competition Timer */}
      <div className="bg-white border border-slate-200 rounded-xl p-3.5 sm:p-4 flex flex-wrap items-center justify-between gap-4">
        <div className="space-y-0.5 min-w-0">
          <div className="flex flex-wrap items-center gap-2.5">
            <h1 className="text-xl sm:text-2xl font-bold text-slate-900 truncate">{team.teamName}</h1>
            <span className="text-slate-300" aria-hidden="true">
              ·
            </span>
            <span className="text-sm font-medium text-slate-600 truncate">{session.title}</span>
            <span className="text-slate-300" aria-hidden="true">
              ·
            </span>
            <span className="text-xs font-mono font-semibold text-slate-500">Code {teamCode}</span>
          </div>
          <div className="flex flex-wrap items-center gap-3 text-xs text-slate-500">
            <button
              type="button"
              onClick={onLeaveStation}
              className="font-medium text-slate-500 hover:text-slate-800 cursor-pointer"
            >
              Switch Team Code
            </button>
          </div>
        </div>

        <div className="flex items-center gap-3 shrink-0">
          {isWaitingToStart && !isPaused && (
            <button
              type="button"
              disabled={startingBusy}
              onClick={handleStartTeam}
              className="inline-flex items-center gap-2 px-5 py-2.5 bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-white text-sm font-semibold rounded-lg transition-colors cursor-pointer whitespace-nowrap shadow-xs"
            >
              <Play className="w-4 h-4" />
              {startingBusy ? 'Starting...' : 'Start Competition'}
            </button>
          )}

          {/* Overall Elapsed Competition Timer */}
          <div
            className={`rounded-lg border px-4 py-2 flex items-center gap-4 ${
              isCompleted
                ? 'border-emerald-300 bg-emerald-50/70'
                : inCorrectingMode
                  ? 'border-amber-300 bg-amber-50/50'
                  : 'border-slate-200 bg-slate-50/70'
            }`}
          >
            <div>
              <div className="text-xs font-semibold text-slate-600 flex items-center gap-1.5">
                <Clock className="w-3.5 h-3.5" />
                Overall Elapsed Time
              </div>
              <div className="text-[11px] text-slate-500">
                {isCompleted
                  ? 'Final completion time'
                  : isPaused
                    ? 'Paused by Administrator'
                    : isWaitingToStart
                      ? 'Starts when you click Start'
                      : 'Running until 100% accurate'}
              </div>
            </div>
            <div
              className={`text-2xl sm:text-3xl font-mono font-bold tabular-nums leading-none ${
                isCompleted
                  ? 'text-emerald-700'
                  : isTeamRunning
                    ? 'text-slate-900'
                    : 'text-slate-400'
              }`}
            >
              {formatElapsedTime(elapsedMs, isCompleted)}
            </div>
          </div>
        </div>
      </div>

      {startError && (
        <div className="bg-red-50 border border-red-200 rounded-xl px-4 py-2.5 text-sm text-red-700">
          {startError}
        </div>
      )}

      {/* Exact Completion Banner */}
      {isCompleted && (
        <div className="bg-emerald-50 border border-emerald-200 rounded-xl p-3.5 sm:p-4 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <CheckCircle2 className="w-6 h-6 text-emerald-600 shrink-0" />
            <div>
              <h2 className="text-base font-bold text-emerald-900">
                100% Accurate – Competition Completed!
              </h2>
              <p className="text-sm text-emerald-800">
                Final completion time:{' '}
                <span className="font-mono font-bold tabular-nums">
                  {formatElapsedTime(team.completionTimeMs ?? elapsedMs, true)}
                </span>
                . Your team&apos;s result has been recorded for the Administrator.
              </p>
            </div>
          </div>
        </div>
      )}

      {/* Line-Level Verification Banner (ONLY shown after reaching end with mistakes) */}
      {inCorrectingMode && !isCompleted && (
        <div className="bg-amber-50 border border-amber-300 rounded-xl p-3.5 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-start gap-3">
            <AlertCircle className="w-5 h-5 text-amber-700 shrink-0 mt-0.5" />
            <div>
              <h2 className="text-sm font-bold text-amber-950">
                Errors detected. Please correct your paragraph.
              </h2>
              <p className="text-xs text-amber-900 mt-0.5">
                Locate and fix any mistakes in the flagged lines below. Line status updates
                automatically as you edit, and your overall timer keeps running until 100% accurate.
              </p>
            </div>
          </div>
          <div className="text-xs font-mono font-semibold text-amber-950 bg-amber-200/70 px-3 py-1.5 rounded-lg">
            Lines with errors: {analysis.errorLineNumbers.join(', ')}
          </div>
        </div>
      )}

      {/* SPLIT-SCREEN TWO-COLUMN LAYOUT: 50:50 during typing, ~28:72 during correction stage */}
      <div
        className={`competition-split-grid ${
          isCorrectingLayout ? 'competition-split-grid--correcting' : ''
        }`}
      >
        {/* LEFT COLUMN: Original Paragraph in Consistent Numbered Lines + Current-Word Position Guide */}
        <div
          className={`competition-split-panel bg-white border border-slate-200 rounded-xl flex flex-col overflow-hidden ${
            isCorrectingLayout
              ? 'h-[360px] md:h-[clamp(520px,calc(100vh-235px),820px)] min-h-[340px]'
              : 'h-[430px] sm:h-[min(540px,calc(100vh-225px))] min-h-[380px]'
          }`}
        >
          <div className="px-4 py-3 border-b border-slate-200 bg-slate-50/70 flex flex-wrap items-center justify-between gap-2 shrink-0">
            <div>
              <h2 className="text-sm font-bold text-slate-900">
                {isCorrectingLayout ? 'Original Reference' : 'Original Paragraph'}
              </h2>
              {!isWaitingToStart && !isCompleted && currentWord && (
                <p className="text-xs text-slate-500 mt-0.5">
                  Current position (Line {currentWord.lineNumber}):{' '}
                  <span className="font-mono font-semibold text-slate-900 bg-yellow-200 px-1.5 py-0.5 rounded">
                    {currentWord.text}
                  </span>
                </p>
              )}
            </div>

            <span className="text-xs text-slate-500">
              {analysis.lines.length} numbered lines
            </span>
          </div>

          <div
            ref={leftScrollRef}
            className={`relative flex-1 overflow-y-auto select-none ${
              isCorrectingLayout ? 'p-3 sm:p-4 space-y-1.5' : 'p-4 sm:p-5 space-y-2'
            }`}
          >
            {isWaitingToStart ? (
              <div className="h-full flex items-center justify-center text-center p-6">
                <div className="space-y-2 max-w-sm">
                  <p className="text-sm font-semibold text-slate-800">
                    Your team’s assigned paragraph will appear here as soon as you start.
                  </p>
                  <p className="text-xs text-slate-500">
                    When all four team members are ready around this station, click Start Competition.
                  </p>
                </div>
              </div>
            ) : (
              analysis.lines.map((line) => {
                const lineHasError = inCorrectingMode && errorLineSet.has(line.lineNumber);
                const lineMarkedClean = inCorrectingMode && !lineHasError;

                return (
                  <div
                    key={line.lineNumber}
                    className={`flex items-baseline rounded-lg transition-colors ${
                      isCorrectingLayout ? 'gap-2 px-2 py-1' : 'gap-3 px-2.5 py-1.5'
                    } ${
                      lineHasError
                        ? 'bg-amber-50/90 ring-1 ring-amber-300'
                        : lineMarkedClean
                          ? 'bg-slate-50/60'
                          : ''
                    }`}
                  >
                    <div
                      className={`shrink-0 flex items-center justify-between text-xs font-mono tabular-nums text-slate-400 ${
                        isCorrectingLayout ? 'w-7' : 'w-12'
                      }`}
                    >
                      <span>L{line.lineNumber}</span>
                    </div>

                    <p
                      className={`flex-1 text-slate-800 font-normal ${
                        isCorrectingLayout
                          ? 'text-[14.5px] leading-[1.6]'
                          : 'text-[17px] leading-[1.75]'
                      }`}
                    >
                      {line.words.map((word) => {
                        const isFocal = word.wordIndex === analysis.activeWordIndex;
                        // Strictly neutral typing-position guide only (no green/red correctness clues)
                        let wordClass = 'text-slate-800';
                        if (word.status === 'passed') {
                          wordClass = 'text-slate-400';
                        } else if (word.status === 'current' && !isCompleted) {
                          wordClass =
                            'bg-yellow-300 text-slate-950 font-semibold rounded px-1 py-0.5 ring-1 ring-yellow-500';
                        }

                        return (
                          <React.Fragment key={word.wordIndex}>
                            <span
                              ref={isFocal ? activeWordRef : undefined}
                              className={`inline-block transition-colors duration-75 ${wordClass}`}
                            >
                              {word.text}
                            </span>
                            {word.trailingSpace}
                          </React.Fragment>
                        );
                      })}
                    </p>

                    {inCorrectingMode && !isCompleted && (
                      <span
                        className={`text-[11px] font-semibold whitespace-nowrap shrink-0 px-1.5 py-0.5 rounded ${
                          lineHasError
                            ? 'bg-amber-200/80 text-amber-950'
                            : 'bg-slate-200/70 text-slate-600'
                        }`}
                      >
                        {lineHasError ? 'Errors' : 'Correct'}
                      </span>
                    )}
                  </div>
                );
              })
            )}
          </div>
        </div>

        {/* RIGHT COLUMN: Continuous Typing Input (50% typing, ~72% expanded during correction stage) */}
        <div
          className={`competition-split-panel bg-white border rounded-xl flex flex-col overflow-hidden ${
            isCorrectingLayout
              ? 'border-amber-300 h-[560px] md:h-[clamp(520px,calc(100vh-235px),820px)] min-h-[500px]'
              : 'border-slate-200 h-[430px] sm:h-[min(540px,calc(100vh-225px))] min-h-[380px]'
          }`}
        >
          <div className="px-4 py-3 border-b border-slate-200 bg-slate-50/70 flex flex-wrap items-center justify-between gap-2 shrink-0">
            <div className="text-xs font-medium text-slate-600">
              {isCompleted
                ? 'Paragraph locked — 100% character match verified'
                : isCorrectingLayout
                  ? 'Correction Mode — Edit your typed paragraph below and re-check until all lines are Correct'
                  : 'Type continuously using spaces (rotate every 45s as announced; do not press Enter between lines)'}
            </div>

            {!isWaitingToStart &&
              !isCompleted &&
              isTeamRunning &&
              (inCorrectingMode || localText.length >= Math.floor(team.totalChars * 0.7)) && (
                <button
                  type="button"
                  onClick={handleCheckAccuracy}
                  className={`bg-blue-600 hover:bg-blue-700 text-white font-semibold rounded-lg transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                    isCorrectingLayout ? 'px-4 py-1.5 text-xs sm:text-sm shadow-xs' : 'px-3 py-1 text-xs'
                  }`}
                >
                  {inCorrectingMode ? 'Re-check Paragraph' : 'Check Accuracy'}
                </button>
              )}
          </div>

          {guardNotice && (
            <div className="mx-4 mt-2.5 flex items-center gap-2 text-xs font-medium text-amber-800 bg-amber-50 border border-amber-200 rounded-lg px-3 py-2 shrink-0">
              <ShieldAlert className="w-4 h-4 shrink-0" />
              <span>{guardNotice}</span>
            </div>
          )}

          {/* Line-by-Line Accuracy Verification Report (only after reaching end with mistakes; never shows words/chars/counts) */}
          {inCorrectingMode && !isCompleted && (
            <div className="mx-4 mt-2 p-2 bg-amber-50/70 border border-amber-200 rounded-lg max-h-24 overflow-y-auto shrink-0">
              <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 gap-x-3 gap-y-1 text-xs font-mono">
                {analysis.lineResults.map((res) => (
                  <div
                    key={res.lineNumber}
                    className={`flex items-center justify-between gap-2 px-2 py-0.5 rounded ${
                      res.hasError
                        ? 'bg-amber-200/80 text-amber-950 font-semibold'
                        : 'text-slate-600'
                    }`}
                  >
                    <span className="shrink-0">Line {res.lineNumber}</span>
                    <span className="truncate">{res.hasError ? 'Contains errors' : 'Correct'}</span>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Continuously Active Typing Textarea */}
          <div className={`relative flex-1 flex flex-col min-h-0 ${isCorrectingLayout ? 'p-3.5 sm:p-4' : 'p-4'}`}>
            <textarea
              ref={textareaRef}
              value={localText}
              onChange={handleTextChange}
              onSelect={(e) => {
                const pos = e.currentTarget.selectionStart;
                if (typeof pos === 'number') {
                  setCursorPos((prev) => (prev === pos ? prev : pos));
                }
              }}
              onClick={(e) => {
                const pos = e.currentTarget.selectionStart;
                if (typeof pos === 'number') {
                  setCursorPos((prev) => (prev === pos ? prev : pos));
                }
              }}
              onKeyUp={(e) => {
                const pos = e.currentTarget.selectionStart;
                if (typeof pos === 'number') {
                  setCursorPos((prev) => (prev === pos ? prev : pos));
                }
              }}
              onPaste={(e) => {
                e.preventDefault();
                showTempNotice('Copy-paste is disabled during the competition.');
              }}
              onDrop={(e) => {
                e.preventDefault();
              }}
              disabled={inputLocked}
              spellCheck={false}
              autoComplete="off"
              autoCorrect="off"
              autoCapitalize="off"
              placeholder={
                isWaitingToStart
                  ? 'Click Start Competition to unlock typing...'
                  : 'Begin typing the paragraph from Line 1 word by word...'
              }
              className={`w-full flex-1 min-h-0 rounded-xl border transition-colors resize-none focus:outline-none overflow-y-auto ${
                isCorrectingLayout
                  ? 'p-4 sm:p-5 font-mono text-base sm:text-[17px] leading-[1.85]'
                  : 'p-4 font-mono text-base sm:text-[17px] leading-[1.8]'
              } ${
                isCompleted
                  ? 'bg-emerald-50/40 border-emerald-200 text-slate-800'
                  : inCorrectingMode
                    ? 'bg-white border-amber-400 focus:ring-2 focus:ring-amber-500 text-slate-900'
                    : inputLocked
                      ? 'bg-slate-50 border-slate-200 text-slate-500'
                      : 'bg-white border-slate-300 focus:ring-2 focus:ring-blue-500 text-slate-900'
              }`}
            />

            {isWaitingToStart && !isPaused && (
              <div className="absolute inset-4 bg-slate-900/5 backdrop-blur-[1px] rounded-xl flex items-center justify-center p-4">
                <div className="bg-white border border-slate-200 rounded-xl px-6 py-5 text-center max-w-sm space-y-3 shadow-xs">
                  <div className="text-base font-bold text-slate-900">
                    {team.teamName} Station Ready
                  </div>
                  <p className="text-xs text-slate-500 leading-relaxed">
                    Click Start Competition to reveal your paragraph and begin your overall timer.
                    Team members rotate physically every 45 seconds when announced—keep typing without clicking anything.
                  </p>
                  <button
                    type="button"
                    disabled={startingBusy}
                    onClick={handleStartTeam}
                    className="inline-flex items-center justify-center gap-2 px-5 py-2.5 bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-white text-sm font-semibold rounded-lg transition-colors cursor-pointer"
                  >
                    <Play className="w-4 h-4" />
                    {startingBusy ? 'Starting...' : 'Start Competition'}
                  </button>
                </div>
              </div>
            )}

            {isPaused && (
              <div className="absolute inset-4 bg-slate-900/15 backdrop-blur-[1px] rounded-xl flex items-center justify-center p-4">
                <div className="bg-white border border-amber-200 rounded-xl px-6 py-4 text-center max-w-sm flex flex-col items-center gap-2">
                  <PauseCircle className="w-6 h-6 text-amber-600" />
                  <div className="text-sm font-bold text-slate-900">Competition Paused</div>
                  <p className="text-xs text-slate-500">
                    Typing is temporarily locked until the Administrator resumes.
                  </p>
                </div>
              </div>
            )}
          </div>

          {/* Typing Progress Bar (never displays live error clues) */}
          <div className="px-4 py-3 border-t border-slate-200 bg-slate-50/70 space-y-1.5 shrink-0">
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
              <span className="font-semibold text-slate-700">
                Typing Progress:{' '}
                <span className="font-mono font-bold text-slate-900 tabular-nums">
                  {(isCompleted ? 100 : analysis.typedProgressPct).toFixed(1)}%
                </span>
              </span>
              <div className="flex items-center gap-4 font-mono text-slate-600 tabular-nums">
                <span>
                  Typed:{' '}
                  <strong className="text-slate-900">
                    {isCompleted ? team.totalChars : analysis.typedChars}
                  </strong>
                </span>
                <span>
                  Remaining:{' '}
                  <strong className="text-slate-900">
                    {isCompleted ? 0 : analysis.remainingChars}
                  </strong>
                </span>
                <span>
                  Total: <strong className="text-slate-900">{team.totalChars}</strong>
                </span>
              </div>
            </div>
            <div className="h-2.5 bg-slate-200 rounded-full overflow-hidden">
              <div
                className={`h-full transition-all duration-200 ${
                  isCompleted
                    ? 'bg-emerald-600'
                    : inCorrectingMode
                      ? 'bg-amber-500'
                      : 'bg-blue-600'
                }`}
                style={{ width: `${isCompleted ? 100 : analysis.typedProgressPct}%` }}
              />
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
