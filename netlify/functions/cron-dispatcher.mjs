/**
 * Substitui os "crons" do vercel.json no Netlify.
 *
 * Roda a cada 15 minutos, vê quais crons do vercel.json caem nesta janela e
 * chama os endpoints do próprio site com `Authorization: Bearer CRON_SECRET`
 * (o mesmo que a Vercel envia). Cada chamada roda numa execução separada da
 * function `api`. Ver docs/netlify.md.
 */
import { createRequire } from 'node:module';
import { dueCrons } from '../../lib/hosting/cronSchedule.js';

const require = createRequire(import.meta.url);
const vercelConfig = require('../../vercel.json');

export default async function cronDispatcher() {
  const base = String(process.env.URL || '').replace(/\/+$/, '');
  const secret = String(process.env.CRON_SECRET || '').trim();
  if (!base || !secret) {
    console.error(JSON.stringify({ msg: 'cron_dispatcher_misconfigured', hasUrl: Boolean(base), hasSecret: Boolean(secret) }));
    return new Response('misconfigured', { status: 500 });
  }
  const due = dueCrons(vercelConfig, new Date());
  const results = await Promise.allSettled(
    due.map(async (c) => {
      const r = await fetch(`${base}${c.path}`, {
        method: 'GET',
        headers: { authorization: `Bearer ${secret}`, 'user-agent': 'netlify-cron-dispatcher' },
        signal: AbortSignal.timeout(25000),
      });
      return { path: c.path, status: r.status };
    })
  );
  console.log(
    JSON.stringify({
      msg: 'cron_dispatcher_run',
      at: new Date().toISOString(),
      results: results.map((r, i) =>
        r.status === 'fulfilled' ? r.value : { path: due[i].path, error: String(r.reason?.message || r.reason) }
      ),
    })
  );
  return new Response('ok');
}

export const config = {
  schedule: '*/15 * * * *',
};
