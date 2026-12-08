import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { extractMcpToken, parseMcpTokens, resolveAcademyForToken } from '../mcpAuth.js';
import {
  addDaysYmd,
  buildExperimentalSummary,
  buildPendingFollowups,
  listToolDescriptors,
  resolvePeriod,
  summarizeIndicators,
  todayYmd,
} from '../mcpTools.js';
import { handleRpcMessage } from '../mcpHandler.js';
import { aggregateLeadsReport } from '../../reportsAggregate.js';

const TOKEN = 'a'.repeat(40);
const OTHER = 'b'.repeat(40);

describe('mcpAuth', () => {
  it('resolve academia pelo token e rejeita token curto ou desconhecido', () => {
    const entries = parseMcpTokens(JSON.stringify({ [TOKEN]: 'acad-1', short: 'acad-2' }));
    expect(entries).toHaveLength(1);
    expect(resolveAcademyForToken(TOKEN, entries)).toBe('acad-1');
    expect(resolveAcademyForToken(OTHER, entries)).toBeNull();
    expect(resolveAcademyForToken('short', entries)).toBeNull();
    expect(resolveAcademyForToken('', entries)).toBeNull();
  });

  it('ignora JSON inválido', () => {
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {});
    expect(parseMcpTokens('{nope')).toEqual([]);
    spy.mockRestore();
  });

  it('lê token do header Bearer ou da query', () => {
    expect(extractMcpToken({ headers: { authorization: `Bearer ${TOKEN}` }, query: {} })).toBe(TOKEN);
    expect(extractMcpToken({ headers: {}, query: { token: OTHER } })).toBe(OTHER);
    expect(extractMcpToken({ headers: {}, query: {} })).toBe('');
  });
});

describe('datas', () => {
  it('usa o fuso -03:00 para "hoje"', () => {
    expect(todayYmd(new Date('2026-12-08T01:00:00Z'), '-03:00')).toBe('2026-12-07');
    expect(addDaysYmd('2026-03-01', -1)).toBe('2026-02-28');
  });

  it('valida período', () => {
    const now = new Date('2026-12-08T15:00:00Z');
    expect(resolvePeriod({}, 7, now)).toEqual({ de: '2026-12-02', ate: '2026-12-08' });
    expect(() => resolvePeriod({ de: '08/12/2026' }, 7, now)).toThrow(/AAAA-MM-DD/);
    expect(() => resolvePeriod({ de: '2026-12-09', ate: '2026-12-01' }, 7, now)).toThrow();
  });
});

describe('buildExperimentalSummary', () => {
  const leads = [
    { $id: 'l1', name: 'Ana', phone: '1', scheduledDate: '2026-12-01', status: 'Compareceu', attended_at: '2026-12-01T20:00:00Z' },
    { $id: 'l2', name: 'Bruno', phone: '2', scheduledDate: '2026-12-02', status: 'Não Compareceu', missed_at: '2026-12-02T20:00:00Z' },
    { $id: 'l3', name: 'Carla', phone: '3', scheduledDate: '2026-12-10', status: 'Agendado' },
    { $id: 'l4', name: 'Duda', phone: '4', scheduledDate: '2026-12-03', status: 'Não fechou', attended_at: '2026-12-03T20:00:00Z', lostReason: 'Preço' },
    { $id: 'l5', name: 'Fora', phone: '5', scheduledDate: '2026-11-01', status: 'Compareceu' },
    { $id: 'l6', name: 'Import', origin: 'Planilha', scheduledDate: '2026-12-01', status: 'Compareceu' },
  ];
  const students = [
    { $id: 's1', name: 'Eva', phone: '6', scheduledDate: '2026-12-04', attended_at: '2026-12-04T20:00:00Z', enrollmentDate: '2026-12-05' },
  ];

  it('classifica cada experimental e calcula taxas', () => {
    const out = buildExperimentalSummary(leads, students, { de: '2026-12-01', ate: '2026-12-31', hoje: '2026-12-08' });
    const byName = Object.fromEntries(out.itens.map((i) => [i.nome, i.situacao]));
    expect(byName).toEqual({ Ana: 'compareceu', Bruno: 'faltou', Duda: 'nao_fechou', Eva: 'matriculado', Carla: 'agendada' });
    expect(out.totais.experimentais).toBe(5);
    expect(out.totais.compareceram).toBe(3);
    expect(out.totais.aguardando_decisao).toBe(1);
    expect(out.totais.taxa_comparecimento_pct).toBe(75);
    expect(out.totais.taxa_matricula_apos_aula_pct).toBe(33.3);
  });
});

describe('buildPendingFollowups', () => {
  it('prioriza quem está há mais tempo sem contato e exclui matriculados/concluídos', () => {
    const now = new Date('2026-12-08T15:00:00Z');
    const leads = [
      { $id: 'a', name: 'Sem contato', status: 'Compareceu', scheduledDate: '2026-12-04', $createdAt: '2026-12-01T00:00:00Z' },
      { $id: 'b', name: 'Ontem', status: 'Compareceu', scheduledDate: '2026-12-07', $createdAt: '2026-12-01T00:00:00Z' },
      { $id: 'c', name: 'Concluído', status: 'Compareceu', scheduledDate: '2026-12-05', $createdAt: '2026-12-01T00:00:00Z' },
      { $id: 'd', name: 'Matriculado', status: 'Matriculado', scheduledDate: '2026-12-05', $createdAt: '2026-12-01T00:00:00Z' },
      { $id: 'e', name: 'Antigo', status: 'Não Compareceu', scheduledDate: '2026-11-20', $createdAt: '2026-11-01T00:00:00Z' },
    ];
    const events = [{ lead_id: 'c', type: 'followup_done', at: '2026-12-06T12:00:00Z' }];
    const out = buildPendingFollowups(leads, events, null, { now, incluirAntigos: false });
    expect(out.itens.map((i) => i.nome)).toEqual(['Sem contato', 'Ontem']);
    expect(out.itens[0].temperatura).toBe('critico');
    expect(out.itens[0].dias_desde_aula).toBe(4);

    const all = buildPendingFollowups(leads, events, null, { now, incluirAntigos: true });
    expect(all.itens.map((i) => i.nome)).toContain('Antigo');
  });
});

describe('summarizeIndicators', () => {
  it('compara com o período anterior e indica tendência', () => {
    const people = [
      { $id: '1', $createdAt: '2026-11-10T12:00:00Z', scheduledDate: '2026-11-12', attended_at: '2026-11-12T22:00:00Z' },
      { $id: '2', $createdAt: '2026-11-11T12:00:00Z', scheduledDate: '2026-11-13', attended_at: '2026-11-13T22:00:00Z', converted_at: '2026-11-14T12:00:00Z', enrollmentDate: '2026-11-14', contact_type: 'student' },
      { $id: '3', $createdAt: '2026-10-20T12:00:00Z' },
    ];
    const agg = aggregateLeadsReport(people, {
      from: '2026-11-01T00:00:00.000-03:00',
      to: '2026-11-30T23:59:59.999-03:00',
      prevFrom: '2026-10-02T00:00:00.000-03:00',
      prevTo: '2026-10-31T23:59:59.999-03:00',
    });
    const out = summarizeIndicators(agg, { de: '2026-11-01', ate: '2026-11-30', prevDe: '2026-10-02', prevAte: '2026-10-31', agrupamento: 'semanal' });
    expect(out.indicadores.novos_leads).toMatchObject({ atual: 2, anterior: 1, tendencia: 'subindo' });
    expect(out.indicadores.compareceram.atual).toBe(2);
    expect(out.indicadores.taxa_comparecimento_pct.atual).toBe(100);
    expect(out.serie.buckets.length).toBeGreaterThan(0);
  });
});

describe('handleRpcMessage', () => {
  const ctx = { academyId: 'acad-1' };

  it('initialize negocia versão do protocolo', async () => {
    const r = await handleRpcMessage({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-03-26' } }, ctx);
    expect(r.result.protocolVersion).toBe('2025-03-26');
    expect(r.result.capabilities.tools).toBeDefined();
    const r2 = await handleRpcMessage({ jsonrpc: '2.0', id: 2, method: 'initialize', params: { protocolVersion: '1999-01-01' } }, ctx);
    expect(r2.result.protocolVersion).toBe('2025-06-18');
  });

  it('notificações não têm resposta', async () => {
    expect(await handleRpcMessage({ jsonrpc: '2.0', method: 'notifications/initialized' }, ctx)).toBeNull();
  });

  it('tools/list expõe apenas ferramentas somente leitura', async () => {
    const r = await handleRpcMessage({ jsonrpc: '2.0', id: 3, method: 'tools/list' }, ctx);
    expect(r.result.tools.map((t) => t.name)).toEqual(['resumo_experimentais', 'followups_pendentes', 'indicadores_conversao']);
    for (const t of listToolDescriptors()) {
      expect(t.annotations.readOnlyHint).toBe(true);
      expect(t.run).toBeUndefined();
    }
  });

  it('método desconhecido e ferramenta desconhecida', async () => {
    expect((await handleRpcMessage({ jsonrpc: '2.0', id: 4, method: 'x' }, ctx)).error.code).toBe(-32601);
    expect((await handleRpcMessage({ jsonrpc: '2.0', id: 5, method: 'tools/call', params: { name: 'nope' } }, ctx)).error.code).toBe(-32602);
  });

  describe('tools/call com Appwrite simulado', () => {
    beforeEach(() => vi.useFakeTimers().setSystemTime(new Date('2026-12-08T15:00:00Z')));
    afterEach(() => vi.useRealTimers());

    it('resumo_experimentais consulta só a academia do token', async () => {
      const listDocuments = vi.fn(async (_db, col, queries) => {
        const filter = JSON.stringify(queries);
        expect(filter).toContain('acad-1');
        if (col === 'leads') {
          return { documents: [{ $id: 'l1', name: 'Ana', scheduledDate: '2026-12-05', status: 'Compareceu', attended_at: '2026-12-05T22:00:00Z' }] };
        }
        return { documents: [] };
      });
      const r = await handleRpcMessage(
        { jsonrpc: '2.0', id: 6, method: 'tools/call', params: { name: 'resumo_experimentais', arguments: {} } },
        { academyId: 'acad-1', dbId: 'db', databases: { listDocuments }, collections: { leads: 'leads', students: 'students' }, now: new Date() }
      );
      expect(r.result.isError).toBe(false);
      expect(r.result.structuredContent.totais.experimentais).toBe(1);
      expect(JSON.parse(r.result.content[0].text).itens[0].nome).toBe('Ana');
    });

    it('erro de validação volta como isError', async () => {
      const r = await handleRpcMessage(
        { jsonrpc: '2.0', id: 7, method: 'tools/call', params: { name: 'resumo_experimentais', arguments: { de: 'ontem' } } },
        { academyId: 'acad-1', collections: {} }
      );
      expect(r.result.isError).toBe(true);
      expect(r.result.content[0].text).toMatch(/AAAA-MM-DD/);
    });
  });
});
