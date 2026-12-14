# Security Specification — Strict Participant Privacy & Admin-Only Control

## 1. Data Invariants
1. **Strict Participant Privacy (Zero Cross-Team Visibility)**: Predictable `/sessions/{sessionId}/leaderboard/{teamId}` documents have `allow read, write: if false;`. Each team's progress, typed text, error count, status, and completion time exist exclusively on `/sessions/{sessionId}/teams/{teamDocKey}` where `teamDocKey` is an unguessable 28-character secret issued only to that team's access code and the Administrator's private workspace.
2. **Backend-Validated Admin Control + Rolling Cryptographic Proof**: Every Administrator operation (`create-proof`, `update-names`, `update-paragraph`, `update-settings`, `regenerate-code`, `reset-team`, `reset-all`, `release-station`, `pause`, `resume`, `complete`) requires a valid HMAC Bearer token verified on `/api/admin/*`, validates inputs on the backend, and consumes a rolling single-use `adminProof` whose SHA-256 matches `adminKeyHash` in `/sessions/{sessionId}`.
3. **Immutable Common Paragraph for Participants**: All six teams receive the exact same `commonParagraph`. Only the Administrator can edit `commonParagraph` in `lobby` status before teams start, atomically updating all six team documents. Participants can never alter `paragraph`, `totalChars`, `teamName`, `title`, or `teamResetCount`.
4. **No Participant Self-Reset or Time Manipulation**: Participants can only claim their own station, start their own `waiting -> typing` timer, and update/complete their own typing draft with valid hash-chain preimages (`chainTip` / `chainStep`). `status` cannot revert from `typing`/`correcting`/`completed` back to `waiting` without an atomic Admin proof, and `completionTimeMs` is verified against `request.time`.
5. **Admin-Only Code Management**: `/teamCodes/{code}` disallows `list` and `update`; only an atomic Admin proof can create or delete (revoke) team access codes.

## 2. The "Dirty Dozen" Adversarial Payloads
1. **Team Code Enumeration**: Attacker runs `list` on `/teamCodes`. -> `PERMISSION_DENIED`.
2. **Team Workspace Enumeration**: Attacker runs `list` on `/sessions/RT4829/teams`. -> `PERMISSION_DENIED`.
3. **Public Leaderboard Scraping**: Participant runs `get` or `list` on `/sessions/RT4829/leaderboard` or `/sessions/RT4829/leaderboard/team_2`. -> `PERMISSION_DENIED`.
4. **Unauthorized Admin Control**: Participant tries to `update` `/sessions/RT4829` `{ status: 'paused', adminProof: 'guess' }`. -> `PERMISSION_DENIED`.
5. **Unauthorized Common Paragraph Edit**: Participant tries to `update` `/sessions/RT4829` `{ commonParagraph: 'hacked', adminProof: 'guess' }`. -> `PERMISSION_DENIED`.
6. **Participant Self-Reset Attack**: Team 1 tries to `update` its own `/teams/{key}` back to `{ status: 'waiting', teamStartedAt: null }`. -> `PERMISSION_DENIED`.
7. **Shadow Field Injection**: Team 1 sends `{ typedText: 'abc', extraFlag: true }` to `/teams/{key}`. -> `PERMISSION_DENIED`.
8. **Team Paragraph Tampering**: Team 1 tries to overwrite `paragraph` or `totalChars` in `/teams/{key}`. -> `PERMISSION_DENIED`.
9. **Fake Completion Time**: Team 1 sets `status: 'completed', completionTimeMs: 50`. -> `PERMISSION_DENIED`.
10. **Post-Completion Mutation**: Team 1 tries to update `completionTimeMs` after `status == 'completed'`. -> `PERMISSION_DENIED`.
11. **Station Hijack / Cross-Team Write**: Second computer or Team 1 tries to update `claimedStationId` or `typedText` on an already-claimed team without matching `claimedStationId` & `chainTip`. -> `PERMISSION_DENIED`.
12. **Admin Workspace Scraping**: Attacker guesses short `adminIndexKey` or runs `list` on `/adminWorkspaces/{badKey}/sessions` without matching `adminIndexKey`. -> `PERMISSION_DENIED`.
