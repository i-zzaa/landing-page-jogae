// Trava do manual e das regras.
//
// - Robôs de IA conhecidos levam 403 em /manual e /regras (o robots.txt pede o
//   mesmo, mas só robô educado lê o robots.txt).
// - O manual só abre com o cookie `manual_sessao`, assinado pela
//   /api/manual-sessao depois de conferir a sessão do Supabase. Sem ele, a
//   pessoa vai pra /acesso-manual (tela do app, mesmo domínio), que leva pro
//   login de sempre e devolve pra página pedida.
//
// O cookie é conferido aqui mesmo (HMAC), sem chamar o Supabase: cada página
// do manual carrega dezenas de imagens e cada uma passa por este middleware.

export const config = {
  matcher: ['/manual', '/manual/:path*', '/regras', '/regras.html'],
};

const ROBOS_DE_IA = /GPTBot|ChatGPT-User|OAI-SearchBot|ClaudeBot|Claude-Web|Claude-User|Claude-SearchBot|anthropic-ai|PerplexityBot|Perplexity-User|CCBot|Bytespider|Amazonbot|meta-externalagent|meta-externalfetcher|FacebookBot|cohere-ai|cohere-training-data-crawler|Diffbot|YouBot|MistralAI-User|DuckAssistBot|Timpibot|ImagesiftBot|omgili|AI2Bot|Ai2Bot-Dolma|Kangaroo Bot|PanguBot|Google-CloudVertexBot|GoogleAgent|Gemini-Deep-Research|Novellum|Applebot-Extended|Grok|xAI-Bot|DeepSeekBot|QualifiedBot|SemrushBot-OCOB|webzio-extended|img2dataset|Scrapy|Firecrawl|FirecrawlAgent|Crawl4AI|Jina|ChatGLM-Spider/i;

const COOKIE = 'manual_sessao';

// mesma coisa que o next() do @vercel/functions, sem precisar do pacote
function segue() {
  return new Response(null, { headers: { 'x-middleware-next': '1' } });
}

function base64urlParaBytes(texto) {
  const b64 = texto.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((texto.length + 3) % 4);
  return Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
}

async function cookieValido(valor, segredo) {
  if (!valor || !segredo) return false;
  const [corpo, assinatura] = valor.split('.');
  if (!corpo || !assinatura) return false;
  try {
    const chave = await crypto.subtle.importKey(
      'raw',
      new TextEncoder().encode(segredo),
      { name: 'HMAC', hash: 'SHA-256' },
      false,
      ['verify'],
    );
    const ok = await crypto.subtle.verify(
      'HMAC',
      chave,
      base64urlParaBytes(assinatura),
      new TextEncoder().encode(corpo),
    );
    if (!ok) return false;
    const dados = JSON.parse(new TextDecoder().decode(base64urlParaBytes(corpo)));
    return typeof dados.exp === 'number' && dados.exp * 1000 > Date.now();
  } catch {
    return false;
  }
}

function lerCookie(request, nome) {
  const cabecalho = request.headers.get('cookie') || '';
  for (const parte of cabecalho.split(';')) {
    const [k, ...v] = parte.trim().split('=');
    if (k === nome) return v.join('=');
  }
  return null;
}

export default async function middleware(request) {
  const url = new URL(request.url);

  if (ROBOS_DE_IA.test(request.headers.get('user-agent') || '')) {
    return new Response('Acesso não permitido.', {
      status: 403,
      headers: { 'Content-Type': 'text/plain; charset=utf-8', 'X-Robots-Tag': 'noindex, noai, noimageai' },
    });
  }

  // Só /regras passa livre; qualquer outro caminho que chega aqui é o manual. O
  // pathname vem como foi digitado (/%6Danual abre o manual na Vercel), por isso
  // decodifica antes e, na dúvida, tranca.
  let caminho;
  try {
    caminho = decodeURIComponent(url.pathname);
  } catch {
    caminho = '/manual';
  }
  if (caminho === '/regras' || caminho === '/regras.html') return segue();

  if (await cookieValido(lerCookie(request, COOKIE), process.env.MANUAL_COOKIE_SECRET)) return segue();

  // pedido de imagem/estilo sem sessão não vira página de login
  if (/\.(jpg|jpeg|png|webp|gif|svg|css|js|ico)$/i.test(caminho)) {
    return new Response(null, { status: 401 });
  }

  const volta = caminho === '/manual' ? '/manual/' : caminho;
  const destino = new URL('/acesso-manual', url.origin);
  destino.searchParams.set('volta', volta);
  return new Response(null, {
    status: 302,
    headers: { Location: destino.toString(), 'Cache-Control': 'no-store' },
  });
}
