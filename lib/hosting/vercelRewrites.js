/**
 * Aplica as regras de `rewrites` do vercel.json fora da Vercel (ex.: Netlify).
 *
 * Mantém o vercel.json como fonte única das rotas da API: o Netlify recebe
 * /api/* numa única function, que usa este módulo para descobrir qual
 * handler de api/*.js chamar e com quais parâmetros de query.
 *
 * Padrões suportados (subconjunto usado no projeto, path-to-regexp):
 *   :nome          um segmento
 *   :nome(.*)      regex livre (vira grupo de captura)
 *   $1, $2 / :nome no destino
 */

/** Escapa caracteres de regex fora dos parâmetros. */
function escapeLiteral(s) {
  return s.replace(/[.+*?^${}()|[\]\\]/g, '\\$&');
}

/**
 * Converte o `source` do vercel.json em RegExp + nomes dos parâmetros.
 * @param {string} source
 */
export function compileSource(source) {
  const names = [];
  let re = '';
  let i = 0;
  while (i < source.length) {
    const ch = source[i];
    if (ch === ':' && /[A-Za-z_]/.test(source[i + 1] || '')) {
      let j = i + 1;
      while (j < source.length && /[A-Za-z0-9_]/.test(source[j])) j += 1;
      const name = source.slice(i + 1, j);
      let pattern = '[^/]+';
      if (source[j] === '(') {
        let depth = 0;
        let k = j;
        for (; k < source.length; k += 1) {
          if (source[k] === '(') depth += 1;
          else if (source[k] === ')') {
            depth -= 1;
            if (depth === 0) break;
          }
        }
        pattern = source.slice(j + 1, k);
        j = k + 1;
      }
      names.push(name);
      re += `(${pattern})`;
      i = j;
      continue;
    }
    if (ch === '(') {
      // grupo regex literal (ex.: SPA fallback com lookahead) — copia como está
      let depth = 0;
      let k = i;
      for (; k < source.length; k += 1) {
        if (source[k] === '\\') {
          k += 1;
          continue;
        }
        if (source[k] === '(') depth += 1;
        else if (source[k] === ')') {
          depth -= 1;
          if (depth === 0) break;
        }
      }
      re += source.slice(i, k + 1);
      names.push(null);
      i = k + 1;
      continue;
    }
    re += escapeLiteral(ch);
    i += 1;
  }
  return { regex: new RegExp(`^${re}$`), names };
}

/**
 * Prepara as regras de rewrite que apontam para /api/*.js.
 * @param {{ rewrites?: Array<{source: string, destination: string}> }} vercelConfig
 */
export function buildRewriteRules(vercelConfig) {
  return (vercelConfig?.rewrites || [])
    .filter((r) => /^\/api\/.+\.js(\?|$)/.test(String(r.destination || '')))
    .map((r) => ({ ...r, ...compileSource(r.source) }));
}

function fillDestination(destination, values, names) {
  let out = destination.replace(/\$(\d+)/g, (_, n) => values[Number(n) - 1] ?? '');
  names.forEach((name, idx) => {
    if (!name) return;
    out = out.replace(new RegExp(`:${name}(?![A-Za-z0-9_])`, 'g'), values[idx] ?? '');
  });
  return out;
}

/**
 * Resolve um caminho público para o handler e a query de destino.
 *
 * @param {string} pathname — ex.: /api/students/list
 * @param {ReturnType<typeof buildRewriteRules>} rules
 * @returns {{ handlerPath: string, query: URLSearchParams } | null}
 *   handlerPath no formato `api/leads.js`
 */
export function resolveApiRoute(pathname, rules) {
  const path = pathname.replace(/\/+$/, '') || '/';
  for (const rule of rules) {
    const m = rule.regex.exec(path);
    if (!m) continue;
    const values = m.slice(1).map((v) => (v == null ? '' : decodeURIComponent(v)));
    const dest = fillDestination(rule.destination, values, rule.names);
    const [destPath, destQuery = ''] = dest.split('?');
    return { handlerPath: destPath.replace(/^\//, ''), query: new URLSearchParams(destQuery) };
  }
  // Sem rewrite: /api/finance → api/finance.js ; /api/cron/reset-usage → api/cron/reset-usage.js
  const direct = /^\/(api\/[A-Za-z0-9_\-/]+?)(?:\.js)?$/.exec(path);
  if (direct) return { handlerPath: `${direct[1]}.js`, query: new URLSearchParams() };
  return null;
}

/**
 * Junta a query original com a do destino (destino tem precedência, como na Vercel).
 * Chaves repetidas viram array.
 */
export function mergeQuery(originalParams, destParams) {
  const out = {};
  const add = (k, v) => {
    if (out[k] === undefined) out[k] = v;
    else if (Array.isArray(out[k])) out[k].push(v);
    else out[k] = [out[k], v];
  };
  for (const [k, v] of originalParams) if (!destParams.has(k)) add(k, v);
  for (const [k, v] of destParams) add(k, v);
  return out;
}
