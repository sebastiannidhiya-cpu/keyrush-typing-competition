/**
 * Security Rules Verification Suite — Strict Participant Privacy & Admin-Only Control
 */
export const DIRTY_DOZEN_TESTS = [
  { id: 1, name: 'Team Code Enumeration', path: '/teamCodes', operation: 'list', expected: 'PERMISSION_DENIED' },
  { id: 2, name: 'Team Workspace Enumeration', path: '/sessions/RT4829/teams', operation: 'list', expected: 'PERMISSION_DENIED' },
  { id: 3, name: 'Participant Leaderboard Read', path: '/sessions/RT4829/leaderboard/team_2', operation: 'get', expected: 'PERMISSION_DENIED' },
  { id: 4, name: 'Unauthorized Admin Control', path: '/sessions/RT4829', operation: 'update', payload: { status: 'paused', adminProof: 'wrong' }, expected: 'PERMISSION_DENIED' },
  { id: 5, name: 'Unauthorized Common Paragraph Edit', path: '/sessions/RT4829', operation: 'update', payload: { commonParagraph: 'Short tampered paragraph', adminProof: 'wrong' }, expected: 'PERMISSION_DENIED' },
  { id: 6, name: 'Participant Self-Reset Attack', path: '/sessions/RT4829/teams/secretKey123456789012', operation: 'update', payload: { status: 'waiting', teamStartedAt: null }, expected: 'PERMISSION_DENIED' },
  { id: 7, name: 'Shadow Field Injection', path: '/sessions/RT4829/teams/secretKey123456789012', operation: 'update', payload: { extraFlag: true }, expected: 'PERMISSION_DENIED' },
  { id: 8, name: 'Paragraph Overwrite Attack', path: '/sessions/RT4829/teams/secretKey123456789012', operation: 'update', payload: { paragraph: 'short', totalChars: 5 }, expected: 'PERMISSION_DENIED' },
  { id: 9, name: 'Fake Completion Time', path: '/sessions/RT4829/teams/secretKey123456789012', operation: 'update', payload: { status: 'completed', completionTimeMs: 50 }, expected: 'PERMISSION_DENIED' },
  { id: 10, name: 'Post-Completion Mutation', path: '/sessions/RT4829/teams/secretKey123456789012', operation: 'update', payload: { completionTimeMs: 12000 }, expected: 'PERMISSION_DENIED' },
  { id: 11, name: 'Station Hijack Attempt', path: '/sessions/RT4829/teams/secretKey123456789012', operation: 'update', payload: { claimedStationId: 'other_computer' }, expected: 'PERMISSION_DENIED' },
  { id: 12, name: 'Admin Workspace Scraping', path: '/adminWorkspaces/0000/sessions', operation: 'list', expected: 'PERMISSION_DENIED' },
];
