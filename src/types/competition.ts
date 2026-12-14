import { Timestamp } from 'firebase/firestore';

export type SessionStatus = 'lobby' | 'running' | 'paused' | 'completed';
export type TeamStatus = 'waiting' | 'typing' | 'correcting' | 'completed';

export interface CompetitionSession {
  sessionCode: string;
  title: string;
  status: SessionStatus;
  commonParagraph: string;
  commonTotalChars: number;
  startedAt: Timestamp | null;
  pausedAt: Timestamp | null;
  totalPausedMs: number;
  resetCount: number;
  adminSeq: number;
  adminKeyHash: string;
  adminProof: string;
  createdAt: Timestamp | null;
  updatedAt: Timestamp | null;
}

export interface LeaderboardEntry {
  sessionId: string;
  teamNumber: number;
  teamName: string;
  status: TeamStatus;
  claimed: boolean;
  claimedStationId: string | null;
  teamStartedAt: Timestamp | null;
  startPausedOffsetMs: number;
  progressPct: number;
  correctChars: number;
  totalChars: number;
  errorCount: number;
  completionTimeMs: number | null;
  updatedAt: Timestamp | null;
}

export interface TeamState {
  sessionId: string;
  teamNumber: number;
  teamName: string;
  paragraph: string;
  totalChars: number;
  typedText: string;
  committedLength: number;
  correctChars: number;
  progressPct: number;
  errorCount: number;
  status: TeamStatus;
  claimedStationId: string | null;
  teamStartedAt: Timestamp | null;
  startPausedOffsetMs: number;
  completionTimeMs: number | null;
  chainTip: string;
  chainStep: number;
  teamResetCount: number;
  updatedAt: Timestamp | null;
}

export interface TeamCodeEntry {
  code: string;
  sessionId: string;
  teamNumber: number;
  teamDocKey: string;
  teamChainSeed: string;
  createdAt: Timestamp | null;
}

export interface AdminWorkspaceSession {
  adminIndexKey: string;
  sessionId: string;
  title: string;
  teamCodes: string[];
  teamDocKeys: string[];
  createdAt: Timestamp | null;
}

export type WordHighlightStatus = 'passed' | 'current' | 'upcoming';

export interface WordTokenState {
  wordIndex: number;
  lineNumber: number;
  text: string;
  trailingSpace: string;
  startIndex: number;
  endIndex: number;
  status: WordHighlightStatus;
}

export interface ParagraphLine {
  lineNumber: number;
  displayText: string;
  rawSlice: string;
  startChar: number;
  endChar: number;
  words: WordTokenState[];
}

export interface LineCheckResult {
  lineNumber: number;
  hasError: boolean;
}

export interface AccuracyAnalysis {
  isExactMatch: boolean;
  typedChars: number;
  totalChars: number;
  remainingChars: number;
  typedProgressPct: number;
  reachedEnd: boolean;
  lines: ParagraphLine[];
  wordStates: WordTokenState[];
  activeWordIndex: number;
  lineResults: LineCheckResult[];
  errorLineNumbers: number[];
}
