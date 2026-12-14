import crypto from 'node:crypto';
import path from 'node:path';
import express from 'express';
import dotenv from 'dotenv';

dotenv.config();

const PORT = 3000;
const TOKEN_TTL_MS = 12 * 60 * 60 * 1000;

// In-memory signing secret for Bearer tokens (process-scoped fallback)
const tokenSigningKey = crypto.randomBytes(32);

// First-run fallback admin credential (used only when process.env.ADMIN_PASSWORD is unset)
let claimedSalt: string | null = null;
let claimedHashHex: string | null = null;
let claimedMasterSecret: string | null = null;

function getEnvAdminPassword(): string | null {
  const val = process.env.ADMIN_PASSWORD;
  if (typeof val === 'string' && val.trim().length > 0) {
    return val;
  }
  return null;
}

function sha256Hex(input: string): string {
  return crypto.createHash('sha256').update(input, 'utf8').digest('hex');
}

function getActiveMasterSecret(): string | null {
  const envPw = getEnvAdminPassword();
  if (envPw) {
    return sha256Hex(`relaytype_env_master:${envPw}`);
  }
  return claimedMasterSecret;
}

function getAdminIndexKey(): string | null {
  const master = getActiveMasterSecret();
  if (!master) return null;
  return sha256Hex(`relaytype_admin_index:${master}`);
}

function deriveRollingProof(sessionId: string, seq: number): string {
  const master = getActiveMasterSecret();
  if (!master) {
    throw new Error('Administrator master key unavailable');
  }
  return crypto
    .createHmac('sha256', master)
    .update(`${sessionId}:${seq}`, 'utf8')
    .digest('hex');
}

function signAdminToken(indexKey: string): string {
  const payload = JSON.stringify({
    sub: 'admin',
    idx: indexKey,
    exp: Date.now() + TOKEN_TTL_MS,
    jti: crypto.randomBytes(12).toString('hex'),
  });
  const payloadB64 = Buffer.from(payload, 'utf8').toString('base64url');
  const sigB64 = crypto
    .createHmac('sha256', tokenSigningKey)
    .update(payloadB64, 'utf8')
    .digest('base64url');
  return `${payloadB64}.${sigB64}`;
}

function verifyAdminToken(token: string): { idx: string; exp: number } | null {
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [payloadB64, sigB64] = parts;
  if (!payloadB64 || !sigB64) return null;

  const expectedSig = crypto
    .createHmac('sha256', tokenSigningKey)
    .update(payloadB64, 'utf8')
    .digest('base64url');

  const a = Buffer.from(sigB64, 'utf8');
  const b = Buffer.from(expectedSig, 'utf8');
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
    return null;
  }

  try {
    const parsed = JSON.parse(Buffer.from(payloadB64, 'base64url').toString('utf8'));
    if (!parsed || parsed.sub !== 'admin' || typeof parsed.exp !== 'number' || typeof parsed.idx !== 'string') {
      return null;
    }
    if (Date.now() > parsed.exp) {
      return null;
    }
    const currentIdx = getAdminIndexKey();
    if (!currentIdx || parsed.idx !== currentIdx) {
      return null;
    }
    return { idx: parsed.idx, exp: parsed.exp };
  } catch {
    return null;
  }
}

function extractBearerToken(req: express.Request): string | null {
  const authHeader = req.headers.authorization;
  if (typeof authHeader !== 'string' || !authHeader.startsWith('Bearer ')) {
    return null;
  }
  return authHeader.slice(7).trim() || null;
}

function requireAdmin(
  req: express.Request,
  res: express.Response,
  next: express.NextFunction
): void {
  const token = extractBearerToken(req);
  if (!token) {
    res.status(401).json({ error: 'Administrator authentication required.' });
    return;
  }
  const verified = verifyAdminToken(token);
  if (!verified) {
    res.status(401).json({ error: 'Invalid or expired administrator session.' });
    return;
  }
  res.locals.adminIndexKey = verified.idx;
  next();
}

async function startServer() {
  const app = express();
  app.use(express.json({ limit: '32kb' }));

  app.get('/api/admin/status', (req, res) => {
    const configured = Boolean(getEnvAdminPassword());
    const claimed = Boolean(claimedHashHex);
    const token = extractBearerToken(req);
    const verified = token ? verifyAdminToken(token) : null;
    res.json({
      configured,
      claimed,
      authenticated: Boolean(verified),
      adminIndexKey: verified ? verified.idx : null,
    });
  });

  app.post('/api/admin/claim', (req, res) => {
    if (getEnvAdminPassword() || claimedHashHex) {
      res.status(409).json({ error: 'Administrator password is already configured.' });
      return;
    }
    const password = req.body?.password;
    if (typeof password !== 'string' || password.length < 6 || password.length > 128) {
      res.status(400).json({ error: 'Password must be between 6 and 128 characters.' });
      return;
    }

    const salt = crypto.randomBytes(16).toString('hex');
    const derived = crypto.scryptSync(password, salt, 64).toString('hex');
    claimedSalt = salt;
    claimedHashHex = derived;
    claimedMasterSecret = sha256Hex(`relaytype_claimed_master:${salt}:${derived}`);

    const indexKey = getAdminIndexKey();
    if (!indexKey) {
      res.status(500).json({ error: 'Unable to initialize administrator workspace.' });
      return;
    }
    const token = signAdminToken(indexKey);
    res.json({ token, adminIndexKey: indexKey });
  });

  app.post('/api/admin/login', (req, res) => {
    const password = req.body?.password;
    if (typeof password !== 'string' || password.length === 0 || password.length > 128) {
      res.status(400).json({ error: 'Please enter the administrator password.' });
      return;
    }

    const envPw = getEnvAdminPassword();
    let valid = false;

    if (envPw) {
      const a = crypto.createHash('sha256').update(password, 'utf8').digest();
      const b = crypto.createHash('sha256').update(envPw, 'utf8').digest();
      valid = crypto.timingSafeEqual(a, b);
    } else if (claimedSalt && claimedHashHex) {
      const candidate = crypto.scryptSync(password, claimedSalt, 64);
      const stored = Buffer.from(claimedHashHex, 'hex');
      valid = candidate.length === stored.length && crypto.timingSafeEqual(candidate, stored);
    } else {
      res.status(403).json({ error: 'Administrator password has not been set up yet.' });
      return;
    }

    if (!valid) {
      res.status(401).json({ error: 'Incorrect administrator password.' });
      return;
    }

    const indexKey = getAdminIndexKey();
    if (!indexKey) {
      res.status(500).json({ error: 'Administrator configuration error.' });
      return;
    }
    const token = signAdminToken(indexKey);
    res.json({ token, adminIndexKey: indexKey });
  });

  app.post('/api/admin/create-proof', requireAdmin, (req, res) => {
    const sessionId = req.body?.sessionId;
    const title = req.body?.title;
    const paragraph = req.body?.paragraph;
    if (typeof sessionId !== 'string' || !/^[A-Z0-9-]{4,16}$/.test(sessionId)) {
      res.status(400).json({ error: 'Invalid session ID.' });
      return;
    }
    if (typeof title !== 'string' || title.trim().length < 1 || title.trim().length > 120) {
      res.status(400).json({ error: 'Competition title must be between 1 and 120 characters.' });
      return;
    }
    if (typeof paragraph !== 'string' || paragraph.trim().length < 100 || paragraph.trim().length > 5000) {
      res.status(400).json({ error: 'Common paragraph must be between 100 and 5,000 characters.' });
      return;
    }
    const proof0 = deriveRollingProof(sessionId, 0);
    const proof1 = deriveRollingProof(sessionId, 1);
    res.json({
      adminKeyHash0: sha256Hex(proof0),
      adminProof0: proof0,
      adminKeyHash1: sha256Hex(proof1),
      adminIndexKey: res.locals.adminIndexKey,
    });
  });

  const ALLOWED_ADMIN_ACTIONS = new Set([
    'update-names',
    'update-paragraph',
    'update-settings',
    'regenerate-code',
    'reset-team',
    'reset-all',
    'release-station',
    'pause',
    'resume',
    'complete',
  ]);

  app.post('/api/admin/action-proof', requireAdmin, (req, res) => {
    const { sessionId, adminSeq, action, payload } = req.body ?? {};
    if (typeof sessionId !== 'string' || !/^[A-Z0-9-]{4,16}$/.test(sessionId)) {
      res.status(400).json({ error: 'Invalid session ID.' });
      return;
    }
    if (typeof adminSeq !== 'number' || !Number.isInteger(adminSeq) || adminSeq < 0 || adminSeq > 100000) {
      res.status(400).json({ error: 'Invalid admin sequence counter.' });
      return;
    }
    if (typeof action !== 'string' || !ALLOWED_ADMIN_ACTIONS.has(action)) {
      res.status(400).json({ error: 'Invalid or unsupported administrator action.' });
      return;
    }

    if (action === 'update-names') {
      const teamNames = payload?.teamNames;
      if (!teamNames || typeof teamNames !== 'object') {
        res.status(400).json({ error: 'Invalid team names payload.' });
        return;
      }
      for (let num = 1; num <= 6; num++) {
        const val = teamNames[num] ?? teamNames[String(num)];
        if (typeof val !== 'string' || val.trim().length < 1 || val.trim().length > 50) {
          res.status(400).json({ error: `Team ${num} name must be between 1 and 50 characters.` });
          return;
        }
      }
    } else if (action === 'update-paragraph') {
      const paragraph = payload?.paragraph;
      if (
        typeof paragraph !== 'string' ||
        paragraph.trim().length < 100 ||
        paragraph.trim().length > 5000
      ) {
        res.status(400).json({
          error: 'Competition paragraph must be between 100 and 5,000 characters.',
        });
        return;
      }
    } else if (action === 'update-settings') {
      const title = payload?.title;
      if (typeof title !== 'string' || title.trim().length < 1 || title.trim().length > 120) {
        res.status(400).json({ error: 'Competition title must be between 1 and 120 characters.' });
        return;
      }
    } else if (action === 'regenerate-code') {
      const teamNumber = payload?.teamNumber;
      const oldCode = payload?.oldCode;
      const newCode = payload?.newCode;
      if (
        typeof teamNumber !== 'number' ||
        !Number.isInteger(teamNumber) ||
        teamNumber < 1 ||
        teamNumber > 6
      ) {
        res.status(400).json({ error: 'Invalid team number.' });
        return;
      }
      if (
        typeof oldCode !== 'string' ||
        !/^[A-Z0-9-]{6,20}$/.test(oldCode) ||
        typeof newCode !== 'string' ||
        !/^[A-Z0-9-]{6,20}$/.test(newCode) ||
        oldCode === newCode
      ) {
        res.status(400).json({ error: 'Invalid team access code rotation parameters.' });
        return;
      }
    } else if (action === 'reset-team' || action === 'release-station') {
      const teamNumber = payload?.teamNumber;
      if (
        typeof teamNumber !== 'number' ||
        !Number.isInteger(teamNumber) ||
        teamNumber < 1 ||
        teamNumber > 6
      ) {
        res.status(400).json({ error: 'Invalid team number.' });
        return;
      }
    }

    const currentProof = deriveRollingProof(sessionId, adminSeq);
    const nextProof = deriveRollingProof(sessionId, adminSeq + 1);
    res.json({
      adminProof: currentProof,
      nextAdminKeyHash: sha256Hex(nextProof),
      adminIndexKey: res.locals.adminIndexKey,
    });
  });

  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`KEYRUSH server listening on http://0.0.0.0:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
