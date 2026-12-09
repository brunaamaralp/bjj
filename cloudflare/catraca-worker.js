/**
 * Cloudflare Worker: ponte HTTP → HTTPS para a catraca Control iD.
 *
 * A catraca chama http://catraca.navefit.com (porta 80, sem TLS, sem seguir redirect).
 * O Worker repassa para https://www.navefit.com mantendo método, caminho, query e corpo, e adiciona
 * o cabeçalho X-Catraca-Secret (env.CATRACA_SECRET), que o Nave exige nas rotas da catraca.
 *
 * Variáveis do Worker (Settings → Variables and Secrets):
 *   CATRACA_SECRET  (Secret, obrigatória) mesmo valor da env CATRACA_SECRET na Vercel
 *   ALLOWED_IPS     (Text, opcional)      IPs públicos aceitos, separados por vírgula (lidos do
 *                                         CF-Connecting-IP). Vazia = libera tudo.
 *   ORIGIN          (Text, opcional)      padrão https://www.navefit.com
 *
 * Só repassa os caminhos da catraca: /push, /result e /api/catraca/*. O resto responde 404,
 * para o subdomínio não virar um proxy do site inteiro com o segredo anexado.
 */

const DEFAULT_ORIGIN = 'https://www.navefit.com';

function isCatracaPath(pathname) {
  return pathname === '/push' || pathname === '/result' || pathname.startsWith('/api/catraca/');
}

function parseAllowedIps(raw) {
  return String(raw || '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const clientIp = request.headers.get('CF-Connecting-IP') || '';

    const allowed = parseAllowedIps(env.ALLOWED_IPS);
    if (allowed.length && !allowed.includes(clientIp)) {
      console.log(JSON.stringify({ scope: 'catraca-worker', event: 'ip_bloqueado', ip: clientIp, path: url.pathname }));
      return new Response(null, { status: 403 });
    }

    if (!isCatracaPath(url.pathname)) {
      return new Response(null, { status: 404 });
    }

    if (!env.CATRACA_SECRET) {
      console.log(JSON.stringify({ scope: 'catraca-worker', event: 'secret_nao_configurado' }));
      return new Response(null, { status: 500 });
    }

    const origin = String(env.ORIGIN || DEFAULT_ORIGIN).replace(/\/+$/, '');
    const target = `${origin}${url.pathname}${url.search}`;

    const headers = new Headers(request.headers);
    headers.delete('host');
    headers.set('X-Catraca-Secret', env.CATRACA_SECRET);
    // IP real da catraca (o CF-Connecting-IP da subrequisição pode ser o do próprio Worker). Só para log.
    headers.set('X-Catraca-Client-Ip', clientIp);

    const hasBody = request.method !== 'GET' && request.method !== 'HEAD';
    let upstream;
    try {
      upstream = await fetch(target, {
        method: request.method,
        headers,
        body: hasBody ? request.body : undefined,
        redirect: 'manual', // nunca seguir redirect: o problema que este Worker resolve
      });
    } catch (e) {
      console.log(JSON.stringify({ scope: 'catraca-worker', event: 'origem_falhou', erro: String(e?.message || e) }));
      return new Response(null, { status: 502 });
    }

    // Repassa status, corpo e cabeçalhos úteis; corpo vazio continua vazio (= "sem comando" no /push).
    const out = new Headers();
    const ct = upstream.headers.get('content-type');
    if (ct) out.set('content-type', ct);
    out.set('cache-control', 'no-store');
    return new Response(upstream.body, { status: upstream.status, headers: out });
  },
};
