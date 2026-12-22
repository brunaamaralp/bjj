/**
 * Adapta um Request (Web API, usado pelas functions do Netlify) para o par
 * req/res no estilo Vercel/Node que os handlers de api/*.js esperam:
 * req.query, req.body, req.headers, req.method, req.url, leitura do corpo bruto
 * via `for await (const chunk of req)`, e res.status().json(), res.setHeader(),
 * res.send(), res.end(), res.redirect().
 */
import { Buffer } from 'node:buffer';
import { Readable } from 'node:stream';

function parseBody(buffer, contentType) {
  if (!buffer.length) return undefined;
  const ct = String(contentType || '').toLowerCase();
  const text = buffer.toString('utf8');
  if (ct.includes('application/json') || ct.includes('+json')) {
    try {
      return JSON.parse(text);
    } catch {
      return text;
    }
  }
  if (ct.includes('application/x-www-form-urlencoded')) {
    return Object.fromEntries(new URLSearchParams(text));
  }
  if (ct.startsWith('text/')) return text;
  return buffer;
}

/**
 * @param {Request} request
 * @param {{ query: Record<string, string|string[]>, url: string, parseBody?: boolean, ip?: string }} opts
 */
export async function toNodeRequest(request, opts) {
  const buffer = Buffer.from(await request.arrayBuffer());
  const headers = {};
  request.headers.forEach((value, key) => {
    headers[key.toLowerCase()] = value;
  });
  // Corpo bruto disponível para handlers com bodyParser: false.
  const req = Readable.from(buffer.length ? [buffer] : []);
  req.method = request.method;
  req.url = opts.url;
  req.headers = headers;
  req.query = opts.query;
  req.socket = { remoteAddress: opts.ip || headers['x-nf-client-connection-ip'] || '' };
  req.connection = req.socket;
  if (opts.parseBody !== false) {
    req.body = parseBody(buffer, headers['content-type']);
  }
  return req;
}

/** Cria um res no estilo Vercel e uma Promise que resolve com o Response final. */
export function createNodeResponse() {
  let resolve;
  const done = new Promise((r) => {
    resolve = r;
  });
  const headers = new Map();
  const chunks = [];

  const res = {
    statusCode: 200,
    headersSent: false,
    finished: false,
    setHeader(name, value) {
      headers.set(String(name).toLowerCase(), value);
      return res;
    },
    getHeader(name) {
      return headers.get(String(name).toLowerCase());
    },
    removeHeader(name) {
      headers.delete(String(name).toLowerCase());
    },
    hasHeader(name) {
      return headers.has(String(name).toLowerCase());
    },
    writeHead(code, hdrs) {
      res.statusCode = code;
      if (hdrs && typeof hdrs === 'object') {
        for (const [k, v] of Object.entries(hdrs)) res.setHeader(k, v);
      }
      return res;
    },
    status(code) {
      res.statusCode = code;
      return res;
    },
    write(chunk) {
      if (chunk != null) chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk)));
      res.headersSent = true;
      return true;
    },
    json(body) {
      if (!res.hasHeader('content-type')) res.setHeader('Content-Type', 'application/json; charset=utf-8');
      return res.end(JSON.stringify(body));
    },
    send(body) {
      if (body == null) return res.end();
      if (Buffer.isBuffer(body) || body instanceof Uint8Array) return res.end(Buffer.from(body));
      if (typeof body === 'object') return res.json(body);
      if (!res.hasHeader('content-type')) res.setHeader('Content-Type', 'text/html; charset=utf-8');
      return res.end(String(body));
    },
    redirect(codeOrUrl, maybeUrl) {
      const code = typeof codeOrUrl === 'number' ? codeOrUrl : 302;
      const url = typeof codeOrUrl === 'number' ? maybeUrl : codeOrUrl;
      res.statusCode = code;
      res.setHeader('Location', url);
      return res.end();
    },
    end(chunk) {
      if (res.finished) return res;
      if (chunk != null && typeof chunk !== 'function') res.write(chunk);
      res.finished = true;
      res.headersSent = true;
      const out = new Headers();
      for (const [k, v] of headers) {
        if (Array.isArray(v)) v.forEach((item) => out.append(k, String(item)));
        else if (v != null) out.set(k, String(v));
      }
      const body = chunks.length ? Buffer.concat(chunks) : null;
      const noBody = res.statusCode === 204 || res.statusCode === 304;
      resolve(new Response(noBody ? null : body, { status: res.statusCode, headers: out }));
      return res;
    },
    on() {
      return res;
    },
    once() {
      return res;
    },
  };
  return { res, done };
}
