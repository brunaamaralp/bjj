/**
 * Netlify Function única para toda a API (/api/*, /push, /result, /v1/webhooks/*).
 *
 * Reaproveita os handlers de api/*.js (escritos para a Vercel) sem alteração:
 * as rotas vêm dos `rewrites` do vercel.json e o req/res é adaptado em
 * lib/hosting/nodeReqRes.js. Ver docs/netlify.md.
 */
import { createRequire } from 'node:module';
import * as agent from '../../api/agent.js';
import * as billing from '../../api/billing.js';
import * as contracts from '../../api/contracts.js';
import * as conversations from '../../api/conversations.js';
import * as finance from '../../api/finance.js';
import * as leads from '../../api/leads.js';
import * as reports from '../../api/reports.js';
import * as tasks from '../../api/tasks.js';
import * as webhooks from '../../api/webhooks.js';
import * as whatsapp from '../../api/whatsapp.js';
import * as cronResetUsage from '../../api/cron/reset-usage.js';
import * as cronAutomationsFrequent from '../../api/cron/automations-frequent.js';
import { buildRewriteRules, mergeQuery, resolveApiRoute } from '../../lib/hosting/vercelRewrites.js';
import { createNodeResponse, toNodeRequest } from '../../lib/hosting/nodeReqRes.js';

const require = createRequire(import.meta.url);
const vercelConfig = require('../../vercel.json');
const RULES = buildRewriteRules(vercelConfig);

const HANDLERS = {
  'api/agent.js': agent,
  'api/billing.js': billing,
  'api/contracts.js': contracts,
  'api/conversations.js': conversations,
  'api/finance.js': finance,
  'api/leads.js': leads,
  'api/reports.js': reports,
  'api/tasks.js': tasks,
  'api/webhooks.js': webhooks,
  'api/whatsapp.js': whatsapp,
  'api/cron/reset-usage.js': cronResetUsage,
  'api/cron/automations-frequent.js': cronAutomationsFrequent,
};

const REQ_CONTEXT = Symbol.for('@vercel/request-context');

function jsonResponse(status, body) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8' },
  });
}

/** Variáveis que o código lê da Vercel e que no Netlify têm outro nome. */
function applyHostingEnv() {
  if (!process.env.VERCEL_URL) {
    const base = process.env.URL || process.env.DEPLOY_PRIME_URL || '';
    if (base) process.env.VERCEL_URL = base.replace(/^https?:\/\//, '');
  }
}

export default async function netlifyApi(request, context) {
  applyHostingEnv();
  const url = new URL(request.url);
  let pathname = url.pathname;
  // Chamada direta pelo nome da function (/.netlify/functions/api/...) também funciona.
  pathname = pathname.replace(/^\/\.netlify\/functions\/api(?=\/|$)/, '') || '/';

  const route = resolveApiRoute(pathname, RULES);
  const mod = route && HANDLERS[route.handlerPath];
  if (!mod?.default) return jsonResponse(404, { ok: false, error: 'not_found' });

  const query = mergeQuery(url.searchParams, route.query);
  const qs = new URLSearchParams();
  for (const [k, v] of Object.entries(query)) {
    (Array.isArray(v) ? v : [v]).forEach((item) => qs.append(k, item));
  }
  const parseBody = mod.config?.api?.bodyParser !== false;
  const req = await toNodeRequest(request, {
    query,
    url: `${pathname}${qs.toString() ? `?${qs}` : ''}`,
    parseBody,
    ip: context?.ip,
  });
  const { res, done } = createNodeResponse();

  // waitUntil de @vercel/functions → context.waitUntil do Netlify.
  globalThis[REQ_CONTEXT] = {
    get: () => ({ waitUntil: (p) => context?.waitUntil?.(p) }),
  };

  try {
    await mod.default(req, res);
  } catch (err) {
    console.error(JSON.stringify({ msg: 'netlify_api_unhandled', path: pathname, error: String(err?.message || err) }));
    if (!res.finished) res.status(500).json({ ok: false, error: 'internal_error' });
  }
  return done;
}

export const config = {
  path: ['/api/*', '/push', '/result', '/v1/webhooks/*'],
  preferStatic: false,
};
