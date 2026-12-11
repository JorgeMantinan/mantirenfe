/**
 * Supabase Auth FALSO para la demo local.
 *
 * La web hace `signInWithPassword` contra VITE_SUPABASE_URL y el API valida
 * los access tokens (ES256) contra SUPABASE_URL/auth/v1/.well-known/jwks.json
 * y refresca contra /auth/v1/token. Mientras Supabase está caído por cuota,
 * este servidor imita ese surface para que el login, el dashboard y las
 * alertas funcionen contra la BD local:
 *
 *   GET  /auth/v1/.well-known/jwks.json   → clave pública (ES256)
 *   POST /auth/v1/token                   → password | refresh_token | pkce
 *   GET  /auth/v1/user                    → usuario del token
 *   POST /auth/v1/logout                  → {}
 *
 * Cualquier contraseña vale (es una demo): entra el email que escribas.
 * La clave se guarda en demo/.clave-auth.json para que los tokens sigan
 * validando si se reinicia el servidor.
 *
 * Uso:  node demo/auth-falso.mjs   (puerto 54329)
 */
import { createServer } from 'node:http';
import {
  createHmac,
  createPrivateKey,
  createPublicKey,
  generateKeyPairSync,
  randomUUID,
  sign,
} from 'node:crypto';
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const PUERTO = Number(process.env.AUTH_DEMO_PUERTO ?? 54329);
const BASE = process.env.AUTH_DEMO_BASE ?? `http://127.0.0.1:${PUERTO}`;
const RUTA_CLAVE = join(dirname(fileURLToPath(import.meta.url)), '.clave-auth.json');

/** Par ES256 persistido (si no, se genera): los tokens deben sobrevivir reinicios. */
function cargarClave() {
  if (existsSync(RUTA_CLAVE)) {
    const guardada = JSON.parse(readFileSync(RUTA_CLAVE, 'utf8'));
    return guardada;
  }
  const { privateKey, publicKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' });
  const priv = privateKey.export({ format: 'jwk' });
  const pub = publicKey.export({ format: 'jwk' });
  const kid = randomUUID();
  const guardada = { kid, priv, pub: { ...pub, kid, alg: 'ES256', use: 'sig' } };
  writeFileSync(RUTA_CLAVE, JSON.stringify(guardada), { mode: 0o600 });
  return guardada;
}

const clave = cargarClave();
const privadaJwk = { ...clave.priv, key_ops: undefined, ext: undefined };

const b64url = (buf) => Buffer.from(buf).toString('base64url');

function firmar(payload) {
  const cabecera = { alg: 'ES256', typ: 'JWT', kid: clave.kid };
  const datos = `${b64url(JSON.stringify(cabecera))}.${b64url(JSON.stringify(payload))}`;
  const firma = sign('sha256', Buffer.from(datos), {
    key: createPrivateKey({ key: privadaJwk, format: 'jwk' }),
    dsaEncoding: 'ieee-p1363',
  });
  return `${datos}.${b64url(firma)}`;
}

function usuario(email) {
  const ahora = new Date().toISOString();
  return {
    id: randomUUID(),
    aud: 'authenticated',
    role: 'authenticated',
    email: email || 'demo@mantirenfe.es',
    email_confirmed_at: ahora,
    created_at: ahora,
    updated_at: ahora,
    phone: '',
    confirmed_at: ahora,
    last_sign_in_at: ahora,
    user_metadata: { full_name: 'Demo' },
    app_metadata: { provider: 'email', providers: ['email'] },
    identities: [],
    is_sso_user: false,
  };
}

function crearSesion(email) {
  const ahora = Math.floor(Date.now() / 1000);
  const user = usuario(email);
  const accessToken = firmar({
    iss: `${BASE}/auth/v1`,
    sub: user.id,
    aud: 'authenticated',
    role: 'authenticated',
    email: user.email,
    phone: '',
    app_metadata: user.app_metadata,
    user_metadata: user.user_metadata,
    exp: ahora + 3600,
    iat: ahora,
    session_id: randomUUID(),
    aal: 'aal1',
    amr: [{ method: 'password', provider: 'email', at: new Date().toISOString() }],
    scope: 'authenticated',
  });
  return {
    access_token: accessToken,
    token_type: 'bearer',
    expires_in: 3600,
    expires_at: ahora + 3600,
    refresh_token: randomUUID(),
    user,
  };
}

const cabecerasCors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
  'Content-Type': 'application/json; charset=utf-8',
};

const servidor = createServer((req, res) => {
  const url = new URL(req.url ?? '/', BASE);
  if (req.method === 'OPTIONS') {
    res.writeHead(204, cabecerasCors);
    res.end();
    return;
  }

  const responder = (codigo, cuerpo) => {
    res.writeHead(codigo, cabecerasCors);
    res.end(JSON.stringify(cuerpo));
  };

  const leerCuerpo = () =>
    new Promise((resolve) => {
      let datos = '';
      req.on('data', (c) => (datos += c));
      req.on('end', () => {
        try {
          resolve(datos ? JSON.parse(datos) : {});
        } catch {
          resolve({});
        }
      });
    });

  if (url.pathname === '/auth/v1/.well-known/jwks.json') {
    responder(200, { keys: [clave.pub] });
    return;
  }

  if (url.pathname === '/auth/v1/token' && req.method === 'POST') {
    void leerCuerpo().then((cuerpo) => {
      const grant = url.searchParams.get('grant_type') ?? 'password';
      if (
        grant === 'refresh_token' ||
        grant === 'pkce' ||
        grant === 'pkce_code' ||
        grant === 'password'
      ) {
        responder(200, crearSesion(typeof cuerpo.email === 'string' ? cuerpo.email : ''));
      } else {
        responder(400, { code: 400, error: 'unsupported_grant_type', error_description: grant });
      }
    });
    return;
  }

  if (url.pathname === '/auth/v1/user' && req.method === 'GET') {
    responder(200, usuario('demo@mantirenfe.es'));
    return;
  }

  if (url.pathname === '/auth/v1/logout' && req.method === 'POST') {
    responder(200, {});
    return;
  }

  responder(404, { code: 404, error: 'not_found', msg: `${req.method} ${url.pathname}` });
});

servidor.listen(PUERTO, '127.0.0.1', () => {
  console.log(`[auth-falso] Supabase Auth simulado en ${BASE} (cualquier contraseña vale)`);
});
