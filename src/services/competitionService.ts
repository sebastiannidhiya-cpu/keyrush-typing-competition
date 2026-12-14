import {
  collection,
  doc,
  getDoc,
  getDocFromServer,
  getDocs,
  limit,
  onSnapshot,
  query,
  runTransaction,
  serverTimestamp,
  setDoc,
  Timestamp,
  where,
  writeBatch,
  Unsubscribe,
} from 'firebase/firestore';
import { db, handleFirestoreError, OperationType } from '../firebase';
import { getCommonParagraph, normalizeParagraphText } from '../data/paragraphs';
import {
  AdminWorkspaceSession,
  CompetitionSession,
  LeaderboardEntry,
  TeamCodeEntry,
  TeamState,
  TeamStatus,
} from '../types/competition';
import {
  generateRandomAlnum,
  generateReadableCode,
  getInitialChainTip,
  getNextChainProof,
} from '../utils/cryptoChain';

export function normalizeCodeInput(input: string): string {
  return input.trim().toUpperCase().replace(/[^A-Z0-9-]/g, '');
}

async function fetchAdminApi<T>(
  url: string,
  adminToken: string,
  body: Record<string, unknown>
): Promise<T> {
  const res = await fetch(url, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${adminToken}`,
    },
    body: JSON.stringify(body),
  });
  const data = await res.json();
  if (!res.ok) {
    throw new Error(data?.error || 'Administrator authorization failed.');
  }
  return data as T;
}

/**
 * Calibrates local clock against Firestore serverTimestamp for accurate multi-computer timing.
 */
export async function calibrateServerClock(
  sessionId: string,
  stationId: string
): Promise<number> {
  const path = `sessions/${sessionId}/clock/${stationId}`;
  const ref = doc(db, 'sessions', sessionId, 'clock', stationId);
  try {
    const t0 = Date.now();
    await setDoc(ref, { pingAt: serverTimestamp() });
    const snap = await getDocFromServer(ref);
    const t1 = Date.now();
    const rttMid = Math.round((t0 + t1) / 2);
    const serverTs = snap.data()?.pingAt as Timestamp | undefined;
    if (serverTs && typeof serverTs.toMillis === 'function') {
      return serverTs.toMillis() - rttMid;
    }
    return 0;
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function createCompetitionSession(
  adminToken: string,
  title: string
): Promise<AdminWorkspaceSession> {
  let code = generateReadableCode(6);
  const existingCheck = await getDoc(doc(db, 'sessions', code));
  if (existingCheck.exists()) {
    code = generateReadableCode(6);
  }

  const cleanTitle = title.trim().slice(0, 120) || 'Team Typing Championship';
  const commonPara = getCommonParagraph();

  const proofs = await fetchAdminApi<{
    adminKeyHash0: string;
    adminProof0: string;
    adminKeyHash1: string;
    adminIndexKey: string;
  }>('/api/admin/create-proof', adminToken, {
    sessionId: code,
    title: cleanTitle,
    paragraph: commonPara.text,
  });

  const path = `sessions/${code}`;
  try {
    // Step 1: Create parent session doc at adminSeq = 0 with the single common paragraph
    await setDoc(doc(db, 'sessions', code), {
      sessionCode: code,
      title: cleanTitle,
      status: 'lobby',
      commonParagraph: commonPara.text,
      commonTotalChars: commonPara.charCount,
      startedAt: null,
      pausedAt: null,
      totalPausedMs: 0,
      resetCount: 0,
      adminSeq: 0,
      adminKeyHash: proofs.adminKeyHash0,
      adminProof: '',
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });

    // Step 2: Atomically bump adminSeq 0 -> 1 and provision all 6 isolated team workspaces & codes
    const batch = writeBatch(db);
    batch.update(doc(db, 'sessions', code), {
      adminProof: proofs.adminProof0,
      adminKeyHash: proofs.adminKeyHash1,
      adminSeq: 1,
      updatedAt: serverTimestamp(),
    });

    const teamCodes: string[] = [];
    const teamDocKeys: string[] = [];

    for (let teamNum = 1; teamNum <= 6; teamNum++) {
      const defaultName = `Team ${teamNum}`;
      const teamAccessCode = `T${teamNum}-${generateReadableCode(6)}`;
      const teamDocKey = generateRandomAlnum(28);
      const teamChainSeed = generateRandomAlnum(28);
      const initialTip = getInitialChainTip(teamChainSeed);

      teamCodes.push(teamAccessCode);
      teamDocKeys.push(teamDocKey);

      batch.set(doc(db, 'teamCodes', teamAccessCode), {
        code: teamAccessCode,
        sessionId: code,
        teamNumber: teamNum,
        teamDocKey,
        teamChainSeed,
        createdAt: serverTimestamp(),
      });

      batch.set(doc(db, 'sessions', code, 'teams', teamDocKey), {
        sessionId: code,
        teamNumber: teamNum,
        teamName: defaultName,
        paragraph: commonPara.text,
        totalChars: commonPara.charCount,
        typedText: '',
        committedLength: 0,
        correctChars: 0,
        progressPct: 0,
        errorCount: 0,
        status: 'waiting',
        claimedStationId: null,
        teamStartedAt: null,
        startPausedOffsetMs: 0,
        completionTimeMs: null,
        chainTip: initialTip,
        chainStep: 0,
        teamResetCount: 0,
        updatedAt: serverTimestamp(),
      });
    }

    const workspaceEntry: AdminWorkspaceSession = {
      adminIndexKey: proofs.adminIndexKey,
      sessionId: code,
      title: cleanTitle,
      teamCodes,
      teamDocKeys,
      createdAt: null,
    };

    batch.set(
      doc(db, 'adminWorkspaces', proofs.adminIndexKey, 'sessions', code),
      {
        ...workspaceEntry,
        createdAt: serverTimestamp(),
      }
    );

    await batch.commit();
    return workspaceEntry;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function listAdminWorkspaceSessions(
  adminIndexKey: string
): Promise<AdminWorkspaceSession[]> {
  const path = `adminWorkspaces/${adminIndexKey}/sessions`;
  try {
    const q = query(
      collection(db, 'adminWorkspaces', adminIndexKey, 'sessions'),
      where('adminIndexKey', '==', adminIndexKey),
      limit(20)
    );
    const snap = await getDocs(q);
    const list = snap.docs.map((d) => d.data() as AdminWorkspaceSession);
    return list.sort((a, b) => {
      const ams = a.createdAt?.toMillis() ?? 0;
      const bms = b.createdAt?.toMillis() ?? 0;
      return bms - ams;
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function getAdminWorkspaceSession(
  adminIndexKey: string,
  sessionId: string
): Promise<AdminWorkspaceSession | null> {
  const path = `adminWorkspaces/${adminIndexKey}/sessions/${sessionId}`;
  try {
    const snap = await getDoc(doc(db, 'adminWorkspaces', adminIndexKey, 'sessions', sessionId));
    return snap.exists() ? (snap.data() as AdminWorkspaceSession) : null;
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, path);
  }
}

async function getActionProof(
  sessionId: string,
  adminSeq: number,
  adminToken: string,
  action: string,
  payload?: Record<string, unknown>
) {
  return fetchAdminApi<{
    adminProof: string;
    nextAdminKeyHash: string;
    adminIndexKey: string;
  }>('/api/admin/action-proof', adminToken, { sessionId, adminSeq, action, payload });
}

export async function updateTeamNames(
  sessionId: string,
  adminSeq: number,
  adminToken: string,
  teamDocKeys: string[],
  teamNames: Record<number, string>
): Promise<void> {
  const path = `sessions/${sessionId}/teams`;
  try {
    const cleanNames: Record<number, string> = {};
    for (let teamNum = 1; teamNum <= 6; teamNum++) {
      cleanNames[teamNum] =
        (teamNames[teamNum] || `Team ${teamNum}`).trim().slice(0, 50) || `Team ${teamNum}`;
    }

    const proof = await getActionProof(sessionId, adminSeq, adminToken, 'update-names', {
      teamNames: cleanNames,
    });
    const batch = writeBatch(db);
    batch.update(doc(db, 'sessions', sessionId), {
      adminProof: proof.adminProof,
      adminKeyHash: proof.nextAdminKeyHash,
      adminSeq: adminSeq + 1,
      updatedAt: serverTimestamp(),
    });

    for (let teamNum = 1; teamNum <= 6; teamNum++) {
      const teamKey = teamDocKeys[teamNum - 1];
      batch.update(doc(db, 'sessions', sessionId, 'teams', teamKey), {
        teamName: cleanNames[teamNum],
        updatedAt: serverTimestamp(),
      });
    }
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function updateCompetitionSettings(
  sessionId: string,
  adminSeq: number,
  adminToken: string,
  adminIndexKey: string,
  title: string
): Promise<string> {
  const path = `sessions/${sessionId}`;
  const cleanTitle = title.trim().slice(0, 120);
  if (!cleanTitle) {
    throw new Error('Competition title cannot be empty.');
  }
  try {
    const proof = await getActionProof(sessionId, adminSeq, adminToken, 'update-settings', {
      title: cleanTitle,
    });
    const batch = writeBatch(db);
    batch.update(doc(db, 'sessions', sessionId), {
      title: cleanTitle,
      adminProof: proof.adminProof,
      adminKeyHash: proof.nextAdminKeyHash,
      adminSeq: adminSeq + 1,
      updatedAt: serverTimestamp(),
    });
    batch.update(doc(db, 'adminWorkspaces', adminIndexKey, 'sessions', sessionId), {
      title: cleanTitle,
    });
    await batch.commit();
    return cleanTitle;
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function updateCommonParagraph(
  sessionId: string,
  adminSeq: number,
  adminToken: string,
  teamDocKeys: string[],
  rawParagraph: string
): Promise<string> {
  const path = `sessions/${sessionId}`;
  const normalized = normalizeParagraphText(rawParagraph);
  if (normalized.length < 100 || normalized.length > 5000) {
    throw new Error('Competition paragraph must be between 100 and 5,000 characters.');
  }
  try {
    const proof = await getActionProof(sessionId, adminSeq, adminToken, 'update-paragraph', {
      paragraph: normalized,
    });
    const batch = writeBatch(db);
    batch.update(doc(db, 'sessions', sessionId), {
      commonParagraph: normalized,
      commonTotalChars: normalized.length,
      adminProof: proof.adminProof,
      adminKeyHash: proof.nextAdminKeyHash,
      adminSeq: adminSeq + 1,
      updatedAt: serverTimestamp(),
    });

    for (let teamNum = 1; teamNum <= 6; teamNum++) {
      const teamKey = teamDocKeys[teamNum - 1];
      batch.update(doc(db, 'sessions', sessionId, 'teams', teamKey), {
        paragraph: normalized,
        totalChars: normalized.length,
        updatedAt: serverTimestamp(),
      });
    }
    await batch.commit();
    return normalized;
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function regenerateTeamCode(
  sessionId: string,
  adminSeq: number,
  adminToken: string,
  adminIndexKey: string,
  teamNumber: number,
  oldCode: string,
  teamDocKey: string,
  currentTeamCodes: string[]
): Promise<string[]> {
  const path = `teamCodes/${oldCode}`;
  try {
    const oldSnap = await getDoc(doc(db, 'teamCodes', oldCode));
    const existingSeed = oldSnap.exists()
      ? (oldSnap.data() as TeamCodeEntry).teamChainSeed
      : generateRandomAlnum(28);

    const newCode = `T${teamNumber}-${generateReadableCode(6)}`;
    const proof = await getActionProof(sessionId, adminSeq, adminToken, 'regenerate-code', {
      teamNumber,
      oldCode,
      newCode,
    });

    const nextCodes = currentTeamCodes.map((c, idx) => (idx === teamNumber - 1 ? newCode : c));
    const batch = writeBatch(db);

    batch.update(doc(db, 'sessions', sessionId), {
      adminProof: proof.adminProof,
      adminKeyHash: proof.nextAdminKeyHash,
      adminSeq: adminSeq + 1,
      updatedAt: serverTimestamp(),
    });

    if (oldSnap.exists()) {
      batch.delete(doc(db, 'teamCodes', oldCode));
    }

    batch.set(doc(db, 'teamCodes', newCode), {
      code: newCode,
      sessionId,
      teamNumber,
      teamDocKey,
      teamChainSeed: existingSeed,
      createdAt: serverTimestamp(),
    });

    batch.update(doc(db, 'sessions', sessionId, 'teams', teamDocKey), {
      claimedStationId: null,
      updatedAt: serverTimestamp(),
    });

    batch.update(doc(db, 'adminWorkspaces', adminIndexKey, 'sessions', sessionId), {
      teamCodes: nextCodes,
    });

    await batch.commit();
    return nextCodes;
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function pauseCompetition(
  sessionId: string,
  adminSeq: number,
  adminToken: string
): Promise<void> {
  const path = `sessions/${sessionId}`;
  try {
    const proof = await getActionProof(sessionId, adminSeq, adminToken, 'pause');
    const batch = writeBatch(db);
    batch.update(doc(db, 'sessions', sessionId), {
      status: 'paused',
      pausedAt: serverTimestamp(),
      adminProof: proof.adminProof,
      adminKeyHash: proof.nextAdminKeyHash,
      adminSeq: adminSeq + 1,
      updatedAt: serverTimestamp(),
    });
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function resumeCompetition(
  sessionId: string,
  session: CompetitionSession,
  adminToken: string,
  serverOffsetMs: number
): Promise<void> {
  const path = `sessions/${sessionId}`;
  try {
    const proof = await getActionProof(sessionId, session.adminSeq, adminToken, 'resume');
    const nowServer = Date.now() + serverOffsetMs;
    const pausedAtMs = session.pausedAt ? session.pausedAt.toMillis() : nowServer;
    const pausedDelta = Math.max(0, Math.round(nowServer - pausedAtMs));

    const batch = writeBatch(db);
    batch.update(doc(db, 'sessions', sessionId), {
      status: 'running',
      pausedAt: null,
      totalPausedMs: (session.totalPausedMs || 0) + pausedDelta,
      adminProof: proof.adminProof,
      adminKeyHash: proof.nextAdminKeyHash,
      adminSeq: session.adminSeq + 1,
      updatedAt: serverTimestamp(),
    });
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function markSessionCompleted(
  sessionId: string,
  adminSeq: number,
  adminToken: string
): Promise<void> {
  const path = `sessions/${sessionId}`;
  try {
    const proof = await getActionProof(sessionId, adminSeq, adminToken, 'complete');
    const batch = writeBatch(db);
    batch.update(doc(db, 'sessions', sessionId), {
      status: 'completed',
      adminProof: proof.adminProof,
      adminKeyHash: proof.nextAdminKeyHash,
      adminSeq: adminSeq + 1,
      updatedAt: serverTimestamp(),
    });
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function resetSingleTeam(
  sessionId: string,
  session: CompetitionSession,
  adminToken: string,
  teamNumber: number,
  teamDocKey: string,
  currentTeamResetCount: number,
  otherTeamsStarted: boolean
): Promise<void> {
  const path = `sessions/${sessionId}/teams/${teamDocKey}`;
  try {
    const proof = await getActionProof(sessionId, session.adminSeq, adminToken, 'reset-team', {
      teamNumber,
    });

    const nextSessionStatus =
      session.status === 'completed'
        ? otherTeamsStarted
          ? 'running'
          : 'lobby'
        : session.status;

    const batch = writeBatch(db);
    batch.update(doc(db, 'sessions', sessionId), {
      status: nextSessionStatus,
      adminProof: proof.adminProof,
      adminKeyHash: proof.nextAdminKeyHash,
      adminSeq: session.adminSeq + 1,
      updatedAt: serverTimestamp(),
    });

    batch.update(doc(db, 'sessions', sessionId, 'teams', teamDocKey), {
      typedText: '',
      committedLength: 0,
      correctChars: 0,
      progressPct: 0,
      errorCount: 0,
      status: 'waiting',
      teamStartedAt: null,
      startPausedOffsetMs: 0,
      completionTimeMs: null,
      teamResetCount: currentTeamResetCount + 1,
      updatedAt: serverTimestamp(),
    });

    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function resetCompetition(
  sessionId: string,
  session: CompetitionSession,
  adminToken: string,
  teamDocKeys: string[],
  currentTeams: TeamState[]
): Promise<void> {
  const path = `sessions/${sessionId}`;
  try {
    const proof = await getActionProof(sessionId, session.adminSeq, adminToken, 'reset-all');
    const batch = writeBatch(db);
    batch.update(doc(db, 'sessions', sessionId), {
      status: 'lobby',
      startedAt: null,
      pausedAt: null,
      totalPausedMs: 0,
      resetCount: session.resetCount + 1,
      adminProof: proof.adminProof,
      adminKeyHash: proof.nextAdminKeyHash,
      adminSeq: session.adminSeq + 1,
      updatedAt: serverTimestamp(),
    });

    for (let teamNum = 1; teamNum <= 6; teamNum++) {
      const teamKey = teamDocKeys[teamNum - 1];
      const currentTeam = currentTeams.find((t) => t.teamNumber === teamNum);
      batch.update(doc(db, 'sessions', sessionId, 'teams', teamKey), {
        typedText: '',
        committedLength: 0,
        correctChars: 0,
        progressPct: 0,
        errorCount: 0,
        status: 'waiting',
        teamStartedAt: null,
        startPausedOffsetMs: 0,
        completionTimeMs: null,
        teamResetCount: (currentTeam?.teamResetCount ?? 0) + 1,
        updatedAt: serverTimestamp(),
      });
    }

    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function releaseTeamStation(
  sessionId: string,
  adminSeq: number,
  adminToken: string,
  teamNumber: number,
  teamDocKey: string
): Promise<void> {
  const path = `sessions/${sessionId}/teams/${teamDocKey}`;
  try {
    const proof = await getActionProof(sessionId, adminSeq, adminToken, 'release-station', {
      teamNumber,
    });
    const batch = writeBatch(db);
    batch.update(doc(db, 'sessions', sessionId), {
      adminProof: proof.adminProof,
      adminKeyHash: proof.nextAdminKeyHash,
      adminSeq: adminSeq + 1,
      updatedAt: serverTimestamp(),
    });
    batch.update(doc(db, 'sessions', sessionId, 'teams', teamDocKey), {
      claimedStationId: null,
      updatedAt: serverTimestamp(),
    });
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export interface JoinedTeamCredentials {
  teamCode: string;
  sessionId: string;
  teamNumber: number;
  teamDocKey: string;
  teamChainSeed: string;
  stationId: string;
}

export async function joinByTeamCode(
  rawCode: string,
  stationId: string
): Promise<{ credentials: JoinedTeamCredentials; serverOffsetMs: number }> {
  const code = normalizeCodeInput(rawCode);
  if (!code || code.length < 6) {
    throw new Error('Please enter a valid Team Access Code.');
  }

  const codePath = `teamCodes/${code}`;
  let codeEntry: TeamCodeEntry;
  try {
    const snap = await getDoc(doc(db, 'teamCodes', code));
    if (!snap.exists()) {
      throw new Error('Invalid Team Access Code. Please check the code provided by the Administrator.');
    }
    codeEntry = snap.data() as TeamCodeEntry;
  } catch (error) {
    if (error instanceof Error && error.message.includes('Invalid Team Access Code')) {
      throw error;
    }
    handleFirestoreError(error, OperationType.GET, codePath);
  }

  const { sessionId, teamNumber, teamDocKey, teamChainSeed } = codeEntry;
  const teamRef = doc(db, 'sessions', sessionId, 'teams', teamDocKey);
  const path = `sessions/${sessionId}/teams/${teamDocKey}`;

  try {
    await runTransaction(db, async (tx) => {
      const teamSnap = await tx.get(teamRef);
      if (!teamSnap.exists()) {
        throw new Error('Competition session not found.');
      }
      const teamData = teamSnap.data() as TeamState;
      if (teamData.claimedStationId && teamData.claimedStationId !== stationId) {
        throw new Error(
          `${teamData.teamName} is already active on another computer. Ask the Administrator to release the station if you need to switch computers.`
        );
      }

      const { nextChainTip, nextChainStep } = getNextChainProof(teamChainSeed, teamData.chainStep);

      tx.update(teamRef, {
        claimedStationId: stationId,
        chainTip: nextChainTip,
        chainStep: nextChainStep,
        updatedAt: serverTimestamp(),
      });
    });
  } catch (error) {
    if (
      error instanceof Error &&
      (error.message.includes('already active') || error.message.includes('not found'))
    ) {
      throw error;
    }
    handleFirestoreError(error, OperationType.UPDATE, path);
  }

  const serverOffsetMs = await calibrateServerClock(sessionId, stationId);

  return {
    credentials: {
      teamCode: code,
      sessionId,
      teamNumber,
      teamDocKey,
      teamChainSeed,
      stationId,
    },
    serverOffsetMs,
  };
}

export async function startTeamCompetition(
  sessionId: string,
  teamDocKey: string,
  teamChainSeed: string
): Promise<void> {
  const sessionRef = doc(db, 'sessions', sessionId);
  const teamRef = doc(db, 'sessions', sessionId, 'teams', teamDocKey);
  const path = `sessions/${sessionId}/teams/${teamDocKey}`;

  try {
    await runTransaction(db, async (tx) => {
      const [sessionSnap, teamSnap] = await Promise.all([tx.get(sessionRef), tx.get(teamRef)]);
      if (!sessionSnap.exists() || !teamSnap.exists()) {
        throw new Error('Competition session not found.');
      }

      const sessionData = sessionSnap.data() as CompetitionSession;
      if (sessionData.status === 'paused') {
        throw new Error('Competition is currently paused by the Administrator.');
      }
      if (sessionData.status === 'completed') {
        throw new Error('This competition session has already been completed.');
      }

      const existingTeam = teamSnap.data() as TeamState;
      if (existingTeam.status !== 'waiting' || existingTeam.teamStartedAt !== null) {
        return;
      }

      const { nextChainTip, nextChainStep } = getNextChainProof(
        teamChainSeed,
        existingTeam.chainStep
      );
      const startPausedOffsetMs = sessionData.totalPausedMs || 0;

      tx.update(teamRef, {
        status: 'typing',
        teamStartedAt: serverTimestamp(),
        startPausedOffsetMs,
        chainTip: nextChainTip,
        chainStep: nextChainStep,
        updatedAt: serverTimestamp(),
      });
    });
  } catch (error) {
    if (
      error instanceof Error &&
      (error.message.includes('paused') ||
        error.message.includes('completed') ||
        error.message.includes('not found'))
    ) {
      throw error;
    }
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export interface SyncTeamPayload {
  typedText: string;
  committedLength: number;
  correctChars: number;
  totalChars: number;
  progressPct: number;
  errorCount: number;
  status: TeamStatus;
  completionTimeMs: number | null;
}

export async function syncTeamProgress(
  sessionId: string,
  teamDocKey: string,
  teamChainSeed: string,
  payload: SyncTeamPayload
): Promise<void> {
  const teamRef = doc(db, 'sessions', sessionId, 'teams', teamDocKey);
  const path = `sessions/${sessionId}/teams/${teamDocKey}`;

  try {
    await runTransaction(db, async (tx) => {
      const teamSnap = await tx.get(teamRef);
      if (!teamSnap.exists()) return;

      const existingTeam = teamSnap.data() as TeamState;
      if (existingTeam.status === 'completed' || existingTeam.teamStartedAt === null) return;

      const { nextChainTip, nextChainStep } = getNextChainProof(
        teamChainSeed,
        existingTeam.chainStep
      );

      tx.update(teamRef, {
        typedText: payload.typedText,
        committedLength: payload.committedLength,
        correctChars: payload.correctChars,
        progressPct: payload.progressPct,
        errorCount: payload.errorCount,
        status: payload.status,
        completionTimeMs: payload.completionTimeMs,
        chainTip: nextChainTip,
        chainStep: nextChainStep,
        updatedAt: serverTimestamp(),
      });
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export function subscribeSession(
  sessionId: string,
  onData: (session: CompetitionSession | null) => void
): Unsubscribe {
  const path = `sessions/${sessionId}`;
  return onSnapshot(
    doc(db, 'sessions', sessionId),
    (snap) => {
      onData(snap.exists() ? (snap.data() as CompetitionSession) : null);
    },
    (error) => {
      handleFirestoreError(error, OperationType.GET, path);
    }
  );
}

export function subscribeTeamStateByKey(
  sessionId: string,
  teamDocKey: string,
  onData: (team: TeamState | null) => void
): Unsubscribe {
  const path = `sessions/${sessionId}/teams/${teamDocKey}`;
  return onSnapshot(
    doc(db, 'sessions', sessionId, 'teams', teamDocKey),
    (snap) => {
      onData(snap.exists() ? (snap.data() as TeamState) : null);
    },
    (error) => {
      handleFirestoreError(error, OperationType.GET, path);
    }
  );
}

export function subscribeAllTeamsForAdminByKeys(
  sessionId: string,
  teamDocKeys: string[],
  onData: (teams: TeamState[]) => void
): Unsubscribe {
  const teamsMap = new Map<number, TeamState>();
  const unsubs = teamDocKeys.map((key) => {
    const path = `sessions/${sessionId}/teams/${key}`;
    return onSnapshot(
      doc(db, 'sessions', sessionId, 'teams', key),
      (snap) => {
        if (snap.exists()) {
          const data = snap.data() as TeamState;
          teamsMap.set(data.teamNumber, data);
          onData(
            Array.from(teamsMap.values()).sort((a, b) => a.teamNumber - b.teamNumber)
          );
        }
      },
      (error) => {
        handleFirestoreError(error, OperationType.GET, path);
      }
    );
  });

  return () => {
    unsubs.forEach((u) => u());
  };
}

export function teamsToLeaderboardEntries(teams: TeamState[]): LeaderboardEntry[] {
  return [...teams]
    .sort((a, b) => a.teamNumber - b.teamNumber)
    .map((t) => ({
      sessionId: t.sessionId,
      teamNumber: t.teamNumber,
      teamName: t.teamName,
      status: t.status,
      claimed: Boolean(t.claimedStationId),
      claimedStationId: t.claimedStationId,
      teamStartedAt: t.teamStartedAt,
      startPausedOffsetMs: t.startPausedOffsetMs,
      progressPct: t.progressPct ?? 0,
      correctChars: t.correctChars,
      totalChars: t.totalChars,
      errorCount: t.errorCount,
      completionTimeMs: t.completionTimeMs,
      updatedAt: t.updatedAt,
    }));
}

export function sortLeaderboardEntries(entries: LeaderboardEntry[]): LeaderboardEntry[] {
  return [...entries].sort((a, b) => {
    const aDone = a.status === 'completed' && a.completionTimeMs !== null;
    const bDone = b.status === 'completed' && b.completionTimeMs !== null;
    if (aDone && bDone) {
      return (a.completionTimeMs as number) - (b.completionTimeMs as number);
    }
    if (aDone) return -1;
    if (bDone) return 1;
    if (b.progressPct !== a.progressPct) {
      return b.progressPct - a.progressPct;
    }
    return a.teamNumber - b.teamNumber;
  });
}
