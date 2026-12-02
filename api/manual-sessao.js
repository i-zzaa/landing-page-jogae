// Troca a sessão do app (mesmo domínio, desafiae.com) pelo cookie do manual.
//
// A tela /acesso-manual do app manda o access_token do Supabase; aqui ele é
// conferido no próprio Supabase (/auth/v1/user) e, se valer, sai um cookie
// HttpOnly assinado (HMAC) que o middleware.js confere sem rede. O cookie não
// guarda token nenhum do Supabase — só quem é e até quando vale — então não
// mexe na sessão do app nem na rotação do refresh token.
export const config = { runtime: 'edge' };

const SUPABASE_URL = process.env.SUPABASE_URL || 'https://ckgxcylcnkqdhalsrptz.supabase.co';
const ORIGENS = ['https://desafiae.com', 'https://www.desafiae.com'];
const VALIDADE_SEGUNDOS = 7 * 24 * 60 * 60;

function json(status, corpo) {
  return new Response(JSON.stringify(corpo), {
    status,
    headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
  });
}

function base64url(bytes) {
  let s = '';
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

async function assinar(dados, segredo) {
  const corpo = base64url(new TextEncoder().encode(JSON.stringify(dados)));
  const chave = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(segredo),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  );
  const assinatura = await crypto.subtle.sign('HMAC', chave, new TextEncoder().encode(corpo));
  return `${corpo}.${base64url(new Uint8Array(assinatura))}`;
}

export default async function handler(request) {
  if (request.method !== 'POST') return json(405, { error: 'method_not_allowed' });

  // só a tela do app no próprio domínio pede o cookie
  if (!ORIGENS.includes(request.headers.get('origin') || '')) return json(403, { error: 'forbidden' });

  const segredo = process.env.MANUAL_COOKIE_SECRET;
  const anonKey = process.env.SUPABASE_ANON_KEY;
  if (!segredo || !anonKey) return json(500, { error: 'not_configured' });

  let token;
  try {
    ({ access_token: token } = await request.json());
  } catch {
    return json(400, { error: 'invalid_body' });
  }
  if (typeof token !== 'string' || token.length < 20) return json(400, { error: 'invalid_token' });

  const resposta = await fetch(`${SUPABASE_URL}/auth/v1/user`, {
    headers: { apikey: anonKey, Authorization: `Bearer ${token}` },
  });
  if (!resposta.ok) return json(401, { error: 'invalid_session' });
  const usuario = await resposta.json();
  if (!usuario?.id) return json(401, { error: 'invalid_session' });

  const cookie = await assinar(
    { sub: usuario.id, exp: Math.floor(Date.now() / 1000) + VALIDADE_SEGUNDOS },
    segredo,
  );
  return new Response(JSON.stringify({ ok: true }), {
    status: 200,
    headers: {
      'Content-Type': 'application/json',
      'Cache-Control': 'no-store',
      'Set-Cookie': `manual_sessao=${cookie}; Path=/manual; Max-Age=${VALIDADE_SEGUNDOS}; HttpOnly; Secure; SameSite=Lax`,
    },
  });
}
