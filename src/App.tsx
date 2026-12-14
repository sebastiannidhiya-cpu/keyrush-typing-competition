import React, { useEffect, useState } from 'react';
import {
  ArrowRight,
  KeyRound,
  Lock,
  LogOut,
  Monitor,
  Plus,
  ShieldCheck,
} from 'lucide-react';
import { testConnection } from './firebase';
import {
  calibrateServerClock,
  createCompetitionSession,
  getAdminWorkspaceSession,
  joinByTeamCode,
  JoinedTeamCredentials,
  listAdminWorkspaceSessions,
  normalizeCodeInput,
} from './services/competitionService';
import { AdminWorkspaceSession } from './types/competition';
import { generateRandomAlnum } from './utils/cryptoChain';
import { AdminDashboard } from './components/AdminDashboard';
import { TeamArena } from './components/TeamArena';
import { ErrorBoundary } from './components/ErrorBoundary';

const TAB_TEAM_STORAGE_KEY = 'relaytype_tab_team_credentials';
const DEVICE_TEAM_STORAGE_KEY = 'relaytype_device_team_credentials';
const DEVICE_STATION_ID_KEY = 'relaytype_device_station_id';
const TAB_STATION_ID_KEY = 'relaytype_tab_station_id';

function getOrCreateStationId(): string {
  // Per-tab sessionStorage ID takes precedence so multi-tab testing works cleanly,
  // while localStorage persists across browser restarts on dedicated computers.
  try {
    let tabId = sessionStorage.getItem(TAB_STATION_ID_KEY);
    if (tabId) return tabId;

    const existingDevice = localStorage.getItem(DEVICE_TEAM_STORAGE_KEY);
    let deviceId = localStorage.getItem(DEVICE_STATION_ID_KEY);
    if (!deviceId) {
      deviceId = `st_${generateRandomAlnum(16)}`;
      localStorage.setItem(DEVICE_STATION_ID_KEY, deviceId);
    }

    // If this browser doesn't already have another active tab claiming deviceId, reuse deviceId;
    // otherwise mint a per-tab station ID.
    tabId = existingDevice ? `st_${generateRandomAlnum(16)}` : deviceId;
    sessionStorage.setItem(TAB_STATION_ID_KEY, tabId);
    return tabId;
  } catch {
    return `st_${generateRandomAlnum(16)}`;
  }
}

function loadSavedTeamCredentials(): JoinedTeamCredentials | null {
  try {
    const tabRaw = sessionStorage.getItem(TAB_TEAM_STORAGE_KEY);
    if (tabRaw) return JSON.parse(tabRaw) as JoinedTeamCredentials;

    const devRaw = localStorage.getItem(DEVICE_TEAM_STORAGE_KEY);
    if (devRaw) {
      const parsed = JSON.parse(devRaw) as JoinedTeamCredentials;
      sessionStorage.setItem(TAB_TEAM_STORAGE_KEY, devRaw);
      sessionStorage.setItem(TAB_STATION_ID_KEY, parsed.stationId);
      return parsed;
    }
  } catch {
    // ignore
  }
  return null;
}

interface AdminAuthState {
  configured: boolean;
  claimed: boolean;
  token: string | null;
  adminIndexKey: string | null;
}

function AppContent() {
  const [dbOnline, setDbOnline] = useState(true);
  const [portalMode, setPortalMode] = useState<'team' | 'admin'>('team');

  // Team station state (persists across refresh/reopen so code is entered only once)
  const [teamCreds, setTeamCreds] = useState<JoinedTeamCredentials | null>(() =>
    loadSavedTeamCredentials()
  );
  const [serverOffsetMs, setServerOffsetMs] = useState(0);
  const [restoringTeam, setRestoringTeam] = useState(false);

  const [teamCodeInput, setTeamCodeInput] = useState('');
  const [joinError, setJoinError] = useState<string | null>(null);
  const [joiningBusy, setJoiningBusy] = useState(false);

  // Admin password auth state (Bearer token kept strictly in React memory)
  const [adminStatusLoaded, setAdminStatusLoaded] = useState(false);
  const [adminAuth, setAdminAuth] = useState<AdminAuthState>({
    configured: false,
    claimed: false,
    token: null,
    adminIndexKey: null,
  });
  const [adminPasswordInput, setAdminPasswordInput] = useState('');
  const [adminConfirmInput, setAdminConfirmInput] = useState('');
  const [adminAuthError, setAdminAuthError] = useState<string | null>(null);
  const [adminAuthBusy, setAdminAuthBusy] = useState(false);

  const [newTitle, setNewTitle] = useState('KEYRUSH Team Typing Championship');
  const [adminSessions, setAdminSessions] = useState<AdminWorkspaceSession[]>([]);
  const [activeAdminWorkspace, setActiveAdminWorkspace] =
    useState<AdminWorkspaceSession | null>(null);
  const [creatingBusy, setCreatingBusy] = useState(false);

  useEffect(() => {
    testConnection().then((ok) => setDbOnline(ok));
    fetch('/api/admin/status')
      .then((res) => res.json())
      .then((data) => {
        setAdminAuth((prev) => ({
          ...prev,
          configured: Boolean(data.configured),
          claimed: Boolean(data.claimed),
        }));
      })
      .catch(() => {})
      .finally(() => setAdminStatusLoaded(true));
  }, []);

  // Re-calibrate server clock when restoring a saved team station on refresh
  useEffect(() => {
    if (!teamCreds) return;
    let active = true;
    setRestoringTeam(true);
    calibrateServerClock(teamCreds.sessionId, teamCreds.stationId)
      .then((offset) => {
        if (active) setServerOffsetMs(offset);
      })
      .catch((err) => {
        console.error(err);
      })
      .finally(() => {
        if (active) setRestoringTeam(false);
      });
    return () => {
      active = false;
    };
  }, [teamCreds?.sessionId, teamCreds?.stationId]);

  // Load admin sessions when admin logs in
  useEffect(() => {
    if (!adminAuth.token || !adminAuth.adminIndexKey || activeAdminWorkspace) return;
    listAdminWorkspaceSessions(adminAuth.adminIndexKey)
      .then(setAdminSessions)
      .catch((err) => console.error(err));
  }, [adminAuth.token, adminAuth.adminIndexKey, activeAdminWorkspace]);

  const handleJoinByCode = async (e: React.FormEvent) => {
    e.preventDefault();
    setJoinError(null);
    setJoiningBusy(true);
    try {
      const stationId = getOrCreateStationId();
      const { credentials, serverOffsetMs: offset } = await joinByTeamCode(
        normalizeCodeInput(teamCodeInput),
        stationId
      );
      setServerOffsetMs(offset);
      setTeamCreds(credentials);
      try {
        const serialized = JSON.stringify(credentials);
        sessionStorage.setItem(TAB_TEAM_STORAGE_KEY, serialized);
        localStorage.setItem(DEVICE_TEAM_STORAGE_KEY, serialized);
      } catch {
        // ignore storage restrictions
      }
    } catch (err) {
      setJoinError(err instanceof Error ? err.message : 'Unable to join with that team code.');
    } finally {
      setJoiningBusy(false);
    }
  };

  const handleLeaveStation = () => {
    setTeamCreds(null);
    setTeamCodeInput('');
    try {
      sessionStorage.removeItem(TAB_TEAM_STORAGE_KEY);
      localStorage.removeItem(DEVICE_TEAM_STORAGE_KEY);
    } catch {
      // ignore
    }
  };

  const handleAdminClaim = async (e: React.FormEvent) => {
    e.preventDefault();
    setAdminAuthError(null);
    if (adminPasswordInput.length < 6) {
      setAdminAuthError('Administrator password must be at least 6 characters.');
      return;
    }
    if (adminPasswordInput !== adminConfirmInput) {
      setAdminAuthError('Passwords do not match.');
      return;
    }
    setAdminAuthBusy(true);
    try {
      const res = await fetch('/api/admin/claim', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ password: adminPasswordInput }),
      });
      const data = await res.json();
      if (!res.ok) {
        setAdminAuthError(data.error || 'Failed to set administrator password.');
        return;
      }
      setAdminPasswordInput('');
      setAdminConfirmInput('');
      setAdminAuth({
        configured: false,
        claimed: true,
        token: data.token,
        adminIndexKey: data.adminIndexKey,
      });
    } catch {
      setAdminAuthError('Network error communicating with server.');
    } finally {
      setAdminAuthBusy(false);
    }
  };

  const handleAdminLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setAdminAuthError(null);
    setAdminAuthBusy(true);
    try {
      const res = await fetch('/api/admin/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ password: adminPasswordInput }),
      });
      const data = await res.json();
      if (!res.ok) {
        setAdminAuthError(data.error || 'Incorrect administrator password.');
        return;
      }
      setAdminPasswordInput('');
      setAdminAuth((prev) => ({
        ...prev,
        token: data.token,
        adminIndexKey: data.adminIndexKey,
      }));
    } catch {
      setAdminAuthError('Network error communicating with server.');
    } finally {
      setAdminAuthBusy(false);
    }
  };

  const handleAdminLogout = () => {
    setActiveAdminWorkspace(null);
    setAdminAuth((prev) => ({ ...prev, token: null, adminIndexKey: null }));
    setAdminSessions([]);
  };

  const handleCreateSession = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!adminAuth.token) return;
    setAdminAuthError(null);
    setCreatingBusy(true);
    try {
      const workspace = await createCompetitionSession(adminAuth.token, newTitle);
      const offset = await calibrateServerClock(workspace.sessionId, `admin_${generateRandomAlnum(8)}`);
      setServerOffsetMs(offset);
      setActiveAdminWorkspace(workspace);
    } catch (err) {
      setAdminAuthError(
        err instanceof Error ? err.message : 'Failed to create competition session.'
      );
    } finally {
      setCreatingBusy(false);
    }
  };

  const handleOpenAdminSession = async (sessionId: string) => {
    if (!adminAuth.adminIndexKey) return;
    setAdminAuthError(null);
    setCreatingBusy(true);
    try {
      const ws = await getAdminWorkspaceSession(adminAuth.adminIndexKey, sessionId);
      if (!ws) {
        setAdminAuthError('Competition session not found.');
        return;
      }
      const offset = await calibrateServerClock(ws.sessionId, `admin_${generateRandomAlnum(8)}`);
      setServerOffsetMs(offset);
      setActiveAdminWorkspace(ws);
    } catch (err) {
      setAdminAuthError(err instanceof Error ? err.message : 'Unable to open session.');
    } finally {
      setCreatingBusy(false);
    }
  };

  const isInActiveAdmin = Boolean(adminAuth.token && activeAdminWorkspace);

  return (
    <div className="min-h-screen bg-slate-50 flex flex-col">
      {/* Three-Zone Top Bar */}
      <header className="bg-white border-b border-slate-200 px-4 sm:px-6 h-14 flex items-center justify-between gap-8">
        <button
          type="button"
          onClick={() => {
            if (isInActiveAdmin) {
              setActiveAdminWorkspace(null);
            } else if (!teamCreds) {
              setPortalMode('team');
            }
          }}
          className="text-xl font-bold tracking-tight text-slate-900 whitespace-nowrap shrink-0 cursor-pointer"
        >
          KEYRUSH
        </button>

        <nav className="hidden md:flex items-center gap-6 text-sm font-medium text-slate-600">
          <span className="whitespace-nowrap shrink-0">6 Team Stations</span>
          <span className="whitespace-nowrap shrink-0">Continuous Team Typing</span>
          <span className="whitespace-nowrap shrink-0">Line-Level Accuracy Gate</span>
          <span className="whitespace-nowrap shrink-0">
            {adminAuth.token ? 'Admin Live Leaderboard' : 'Private Team Workspace'}
          </span>
        </nav>

        <div className="flex items-center gap-3 shrink-0">
          {adminAuth.token ? (
            <button
              type="button"
              onClick={handleAdminLogout}
              className="inline-flex items-center gap-2 px-3.5 py-2 text-xs font-semibold text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg transition-colors cursor-pointer whitespace-nowrap shrink-0"
            >
              <LogOut className="w-3.5 h-3.5" />
              Admin Sign Out
            </button>
          ) : !teamCreds ? (
            <button
              type="button"
              onClick={() => setPortalMode(portalMode === 'team' ? 'admin' : 'team')}
              className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold text-slate-800 bg-slate-100 hover:bg-slate-200 rounded-lg transition-colors cursor-pointer whitespace-nowrap shrink-0"
            >
              {portalMode === 'team' ? (
                <>
                  <ShieldCheck className="w-3.5 h-3.5" />
                  Administrator Login
                </>
              ) : (
                <>
                  <Monitor className="w-3.5 h-3.5" />
                  Team Station Join
                </>
              )}
            </button>
          ) : (
            <span className="text-xs font-mono font-semibold text-slate-600 whitespace-nowrap shrink-0">
              {teamCreds.teamCode}
            </span>
          )}
        </div>
      </header>

      {!dbOnline && (
        <div className="bg-red-50 border-b border-red-200 px-6 py-2.5 text-xs font-medium text-red-700 text-center">
          Unable to reach Firestore backend. Check network connectivity and refresh.
        </div>
      )}

      <main className="flex-1">
        {/* Active Admin Session */}
        {isInActiveAdmin && activeAdminWorkspace && adminAuth.token ? (
          <AdminDashboard
            workspaceSession={activeAdminWorkspace}
            adminToken={adminAuth.token}
            serverOffsetMs={serverOffsetMs}
            onExitSession={() => setActiveAdminWorkspace(null)}
            onWorkspaceUpdated={setActiveAdminWorkspace}
          />
        ) : adminAuth.token ? (
          /* Authenticated Admin Lobby: Create or Open Session */
          <div className="max-w-4xl mx-auto px-4 sm:px-6 py-10 space-y-6">
            <div className="bg-white border border-slate-200 rounded-xl p-6 sm:p-8 space-y-6">
              <div className="flex items-center gap-3 border-b border-slate-100 pb-4">
                <ShieldCheck className="w-6 h-6 text-slate-900" />
                <div>
                  <h1 className="text-xl font-bold text-slate-900">Administrator Console</h1>
                  <p className="text-xs text-slate-500">
                    Create a new six-team competition session or open an existing session.
                  </p>
                </div>
              </div>

              <form onSubmit={handleCreateSession} className="flex flex-col sm:flex-row gap-3">
                <input
                  type="text"
                  maxLength={120}
                  required
                  value={newTitle}
                  onChange={(e) => setNewTitle(e.target.value)}
                  placeholder="Competition Title (e.g. Annual Inter-Team Typing Relay)"
                  className="flex-1 px-4 py-2.5 text-sm bg-slate-50 border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500 focus:bg-white"
                />
                <button
                  type="submit"
                  disabled={creatingBusy || !newTitle.trim()}
                  className="inline-flex items-center justify-center gap-2 px-5 py-2.5 bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-white text-sm font-semibold rounded-lg transition-colors cursor-pointer whitespace-nowrap"
                >
                  <Plus className="w-4 h-4" />
                  {creatingBusy ? 'Creating...' : 'Create Competition'}
                </button>
              </form>

              {adminAuthError && (
                <div className="text-sm text-red-600 bg-red-50 border border-red-200 rounded-lg px-4 py-2.5">
                  {adminAuthError}
                </div>
              )}

              {adminSessions.length > 0 && (
                <div className="space-y-2.5 pt-2 border-t border-slate-100">
                  <div className="text-xs font-semibold text-slate-500">
                    Active & Previous Sessions
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    {adminSessions.map((sess) => (
                      <button
                        key={sess.sessionId}
                        type="button"
                        onClick={() => handleOpenAdminSession(sess.sessionId)}
                        className="flex items-center justify-between gap-3 p-4 rounded-lg border border-slate-200 hover:border-blue-300 hover:bg-slate-50 text-left transition-colors cursor-pointer"
                      >
                        <div className="min-w-0">
                          <div className="text-sm font-bold text-slate-900 truncate">
                            {sess.title}
                          </div>
                          <div className="text-xs text-slate-500 font-mono mt-0.5">
                            Session {sess.sessionId} · 6 Team Codes Ready
                          </div>
                        </div>
                        <ArrowRight className="w-4 h-4 text-slate-400 shrink-0" />
                      </button>
                    ))}
                  </div>
                </div>
              )}
            </div>
          </div>
        ) : teamCreds ? (
          /* Active Team Station */
          restoringTeam ? (
            <div className="max-w-3xl mx-auto px-6 py-16 text-center text-sm text-slate-500">
              Restoring Team {teamCreds.teamNumber} station and synchronizing competition timer...
            </div>
          ) : (
            <TeamArena
              credentials={teamCreds}
              serverOffsetMs={serverOffsetMs}
              onLeaveStation={handleLeaveStation}
            />
          )
        ) : portalMode === 'admin' ? (
          /* Administrator Password Login / First-Run Claim */
          <div className="max-w-md mx-auto px-4 sm:px-6 py-14">
            <div className="bg-white border border-slate-200 rounded-xl p-7 space-y-5">
              <div className="flex items-center gap-2.5 border-b border-slate-100 pb-4">
                <Lock className="w-5 h-5 text-slate-800" />
                <div>
                  <h1 className="text-lg font-bold text-slate-900">
                    {!adminStatusLoaded
                      ? 'Administrator Access'
                      : !adminAuth.configured && !adminAuth.claimed
                        ? 'Set Administrator Password'
                        : 'Administrator Login'}
                  </h1>
                  <p className="text-xs text-slate-500">
                    {!adminAuth.configured && !adminAuth.claimed
                      ? 'Create an administrator password to manage competitions.'
                      : 'Enter the administrator password to control the competition.'}
                  </p>
                </div>
              </div>

              {adminAuthError && (
                <div className="text-sm text-red-600 bg-red-50 border border-red-200 rounded-lg px-3.5 py-2.5">
                  {adminAuthError}
                </div>
              )}

              {!adminStatusLoaded ? (
                <div className="text-sm text-slate-500 py-4 text-center">
                  Checking administrator configuration...
                </div>
              ) : !adminAuth.configured && !adminAuth.claimed ? (
                <form onSubmit={handleAdminClaim} className="space-y-4">
                  <label className="block space-y-1.5">
                    <span className="text-xs font-semibold text-slate-600">
                      New Administrator Password
                    </span>
                    <input
                      type="password"
                      required
                      minLength={6}
                      maxLength={128}
                      value={adminPasswordInput}
                      onChange={(e) => setAdminPasswordInput(e.target.value)}
                      placeholder="Minimum 6 characters"
                      className="w-full px-3.5 py-2.5 text-sm bg-slate-50 border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500 focus:bg-white"
                    />
                  </label>
                  <label className="block space-y-1.5">
                    <span className="text-xs font-semibold text-slate-600">
                      Confirm Password
                    </span>
                    <input
                      type="password"
                      required
                      minLength={6}
                      maxLength={128}
                      value={adminConfirmInput}
                      onChange={(e) => setAdminConfirmInput(e.target.value)}
                      placeholder="Re-enter password"
                      className="w-full px-3.5 py-2.5 text-sm bg-slate-50 border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500 focus:bg-white"
                    />
                  </label>
                  <button
                    type="submit"
                    disabled={adminAuthBusy}
                    className="w-full py-2.5 bg-slate-900 hover:bg-slate-800 disabled:opacity-50 text-white text-sm font-semibold rounded-lg transition-colors cursor-pointer"
                  >
                    {adminAuthBusy ? 'Saving...' : 'Set Password & Enter Console'}
                  </button>
                </form>
              ) : (
                <form onSubmit={handleAdminLogin} className="space-y-4">
                  <label className="block space-y-1.5">
                    <span className="text-xs font-semibold text-slate-600">
                      Administrator Password
                    </span>
                    <input
                      type="password"
                      required
                      maxLength={128}
                      value={adminPasswordInput}
                      onChange={(e) => setAdminPasswordInput(e.target.value)}
                      placeholder="Enter administrator password"
                      className="w-full px-3.5 py-2.5 text-sm bg-slate-50 border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500 focus:bg-white"
                    />
                  </label>
                  <button
                    type="submit"
                    disabled={adminAuthBusy}
                    className="w-full py-2.5 bg-slate-900 hover:bg-slate-800 disabled:opacity-50 text-white text-sm font-semibold rounded-lg transition-colors cursor-pointer"
                  >
                    {adminAuthBusy ? 'Verifying...' : 'Unlock Administrator Console'}
                  </button>
                </form>
              )}
            </div>
          </div>
        ) : (
          /* Default Entry: Team Access Code Join */
          <div className="max-w-4xl mx-auto px-4 sm:px-6 py-12 space-y-8">
            <div className="bg-white border border-slate-200 rounded-xl p-7 sm:p-10 space-y-6">
              <div className="space-y-2">
                <p className="text-xs font-semibold text-blue-600">
                  Team Station Access · No Account Required
                </p>
                <h1 className="text-3xl font-bold text-slate-900">
                  Enter Your Team Access Code
                </h1>
                <p className="text-sm sm:text-base text-slate-600 leading-relaxed max-w-2xl">
                  Enter the unique team code assigned to this computer by your Administrator. You
                  only need to enter the code once—your assigned paragraph, typing progress, and
                  competition timers remain synchronized automatically.
                </p>
              </div>

              <form onSubmit={handleJoinByCode} className="flex flex-col sm:flex-row gap-3">
                <div className="flex-1 relative">
                  <KeyRound className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    value={teamCodeInput}
                    onChange={(e) => setTeamCodeInput(e.target.value.toUpperCase())}
                    placeholder="Enter Team Code (e.g. T1-K7M4P9)"
                    maxLength={20}
                    required
                    className="w-full pl-10 pr-4 py-3 text-base font-mono uppercase bg-slate-50 border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500 focus:bg-white"
                  />
                </div>
                <button
                  type="submit"
                  disabled={joiningBusy || !teamCodeInput.trim()}
                  className="inline-flex items-center justify-center gap-2 px-6 py-3 bg-blue-600 hover:bg-blue-700 disabled:opacity-40 text-white text-sm font-semibold rounded-lg transition-colors cursor-pointer whitespace-nowrap"
                >
                  <span>{joiningBusy ? 'Joining...' : 'Join Competition'}</span>
                  <ArrowRight className="w-4 h-4" />
                </button>
              </form>

              {joinError && (
                <div className="text-sm text-red-600 bg-red-50 border border-red-200 rounded-lg px-4 py-2.5">
                  {joinError}
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 pt-5 border-t border-slate-100 text-sm">
                <div>
                  <div className="font-semibold text-slate-900">1. Enter Code Once</div>
                  <p className="text-xs text-slate-500 mt-0.5">
                    Each of the 6 computers joins directly with its unique team code.
                  </p>
                </div>
                <div>
                  <div className="font-semibold text-slate-900">2. Independent Team Start</div>
                  <p className="text-xs text-slate-500 mt-0.5">
                    Each team clicks Start Competition and types continuously while members rotate physically every 45 seconds as announced.
                  </p>
                </div>
                <div>
                  <div className="font-semibold text-slate-900">3. 100% Accuracy</div>
                  <p className="text-xs text-slate-500 mt-0.5">
                    Line-level error check guides self-correction until every character matches exactly.
                  </p>
                </div>
              </div>
            </div>

            <div className="flex items-center justify-between px-1 text-xs text-slate-500">
              <span>Running the competition?</span>
              <button
                type="button"
                onClick={() => setPortalMode('admin')}
                className="font-semibold text-slate-700 hover:text-slate-900 underline underline-offset-4 cursor-pointer"
              >
                Open Administrator Login
              </button>
            </div>
          </div>
        )}
      </main>
    </div>
  );
}

export default function App() {
  return (
    <ErrorBoundary>
      <AppContent />
    </ErrorBoundary>
  );
}
