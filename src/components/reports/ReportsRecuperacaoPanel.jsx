import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { Download, Loader2, Phone, RefreshCw, UserCheck, UserMinus, UserX, Users } from 'lucide-react';
import { fetchRecoveryReport } from '../../lib/recoveryReportApi.js';
import { friendlyError } from '../../lib/errorMessages.js';
import { downloadCsvMatrix } from '../../lib/reportsExport.js';
import {
  RECOVERY_GROUPS,
  RECOVERY_GROUP_LABELS,
  RECOVERY_REASONS,
} from '../../../lib/recoveryReport.js';
import ErrorBanner from '../shared/ErrorBanner.jsx';
import ReportDataTable from './shared/ReportDataTable.jsx';
import ReportsPanelShell from './shared/ReportsPanelShell.jsx';
import ReportsPanelSection from './shared/ReportsPanelSection.jsx';
import ReportKpiCard from './shared/ReportKpiCard.jsx';
import './reports.css';

const GROUP_KEYS = [RECOVERY_GROUPS.ATTENDED, RECOVERY_GROUPS.MISSED, RECOVERY_GROUPS.FORMER];
const GROUP_SHORT = {
  [RECOVERY_GROUPS.ATTENDED]: 'Compareceu',
  [RECOVERY_GROUPS.MISSED]: 'Não foi',
  [RECOVERY_GROUPS.FORMER]: 'Ex-alunos',
};

function brDate(ymd) {
  const s = String(ymd || '');
  return /^\d{4}-\d{2}-\d{2}$/.test(s) ? `${s.slice(8, 10)}/${s.slice(5, 7)}/${s.slice(0, 4)}` : '';
}

function rowNotes(r) {
  const parts = [];
  if (r.reasonText) parts.push(`Motivo: ${r.reasonText}`);
  if (r.lastNote) parts.push(`Última nota: ${r.lastNote}`);
  if (r.minorWithoutGuardian) parts.push('Menor sem responsável cadastrado');
  if (r.sharedPhoneWith?.length) parts.push(`Mesmo telefone: ${r.sharedPhoneWith.join(', ')}`);
  return parts.join(' | ');
}

const CSV_HEADERS = [
  'grupo',
  'nome',
  'responsável',
  'telefone',
  'turma',
  'data da experimental',
  'data de saída',
  'último contato',
  'motivo registrado',
  'observações',
  'grupo_telefone',
];

export default function ReportsRecuperacaoPanel({ academyId }) {
  const currentYear = new Date().getFullYear();
  const [year, setYear] = useState(currentYear);
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [group, setGroup] = useState('');
  const [reason, setReason] = useState('');
  const [search, setSearch] = useState('');

  const load = useCallback(async () => {
    if (!academyId) return;
    setLoading(true);
    setError('');
    try {
      setData(await fetchRecoveryReport({ academyId, year }));
    } catch (e) {
      setError(friendlyError(e, 'load'));
    } finally {
      setLoading(false);
    }
  }, [academyId, year]);

  useEffect(() => {
    void load();
  }, [load]);

  const summary = data?.summary;
  const redacted = data?.contactsRedacted === true;

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return (data?.rows || []).filter((r) => {
      if (group && r.group !== group) return false;
      if (reason && r.reason !== reason) return false;
      if (q && !`${r.name} ${r.guardian} ${r.turma}`.toLowerCase().includes(q)) return false;
      return true;
    });
  }, [data, group, reason, search]);

  const uniqueNumbersFiltered = useMemo(
    () => new Set(filtered.map((r) => r.phoneGroup).filter(Boolean)).size,
    [filtered]
  );

  const handleExport = useCallback(() => {
    const matrix = filtered.map((r) => [
      r.groupLabel,
      r.name,
      r.guardian,
      r.phone,
      r.turma,
      brDate(r.experimentalDate),
      brDate(r.exitDate),
      brDate(r.lastContact),
      r.reason,
      rowNotes(r),
      r.phoneGroup,
    ]);
    downloadCsvMatrix(CSV_HEADERS, matrix, `recuperacao-${year}.csv`);
  }, [filtered, year]);

  const columns = useMemo(
    () => [
      { key: 'group', label: 'Grupo', render: (r) => GROUP_SHORT[r.group] },
      {
        key: 'name',
        label: 'Nome',
        render: (r) => (
          <Link
            to={r.group === RECOVERY_GROUPS.FORMER ? `/student/${r.id}` : `/lead/${r.id}`}
            className="reports-inline-link"
          >
            {r.name || '—'}
          </Link>
        ),
      },
      { key: 'guardian', label: 'Responsável', render: (r) => r.guardian || '—' },
      {
        key: 'phone',
        label: 'Telefone',
        render: (r) => <span className="reports-recovery-nowrap">{r.phone || '—'}</span>,
      },
      { key: 'phoneGroup', label: 'Grupo tel.', render: (r) => r.phoneGroup || '—' },
      { key: 'turma', label: 'Turma', render: (r) => r.turma || '—' },
      {
        key: 'date',
        label: 'Experimental / saída',
        render: (r) => brDate(r.exitDate) || brDate(r.experimentalDate) || '—',
      },
      { key: 'lastContact', label: 'Último contato', render: (r) => brDate(r.lastContact) || '—' },
      {
        key: 'reason',
        label: 'Motivo',
        render: (r) => <span title={r.reasonText || undefined}>{r.reason}</span>,
      },
      {
        key: 'notes',
        label: 'Observações',
        render: (r) => {
          const notes = rowNotes(r);
          return notes ? (
            <span className="reports-recovery-notes" title={notes}>
              {notes}
            </span>
          ) : (
            '—'
          );
        },
      },
    ],
    []
  );

  const yearOptions = [currentYear, currentYear - 1];

  return (
    <ReportsPanelShell>
      <div className="reports-freq-toolbar navi-toolbar">
        <label className="reports-freq-filter">
          <span className="reports-freq-filter__label">Experimentais de</span>
          <select
            className="form-input navi-control--toolbar reports-freq-filter__select"
            value={year}
            onChange={(e) => setYear(Number(e.target.value))}
          >
            {yearOptions.map((y) => (
              <option key={y} value={y}>
                {y}
              </option>
            ))}
          </select>
        </label>
        <label className="reports-freq-filter">
          <span className="reports-freq-filter__label">Grupo</span>
          <select
            className="form-input navi-control--toolbar reports-freq-filter__select"
            value={group}
            onChange={(e) => setGroup(e.target.value)}
          >
            <option value="">Todos</option>
            {GROUP_KEYS.map((g) => (
              <option key={g} value={g}>
                {RECOVERY_GROUP_LABELS[g]}
              </option>
            ))}
          </select>
        </label>
        <label className="reports-freq-filter">
          <span className="reports-freq-filter__label">Motivo</span>
          <select
            className="form-input navi-control--toolbar reports-freq-filter__select"
            value={reason}
            onChange={(e) => setReason(e.target.value)}
          >
            <option value="">Todos</option>
            {RECOVERY_REASONS.map((r) => (
              <option key={r} value={r}>
                {r}
              </option>
            ))}
          </select>
        </label>
        <label className="reports-freq-filter">
          <span className="reports-freq-filter__label">Buscar</span>
          <input
            type="search"
            className="form-input navi-control--toolbar"
            placeholder="Nome, responsável ou turma"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
        </label>
        <button
          type="button"
          className="btn-outline navi-btn--toolbar reports-freq-refresh"
          onClick={() => void load()}
          disabled={loading}
        >
          {loading ? <Loader2 size={16} className="reports-spin" aria-hidden /> : <RefreshCw size={16} aria-hidden />}
          Atualizar
        </button>
      </div>

      {error ? <ErrorBanner message={error} onRetry={() => void load()} /> : null}

      {summary ? (
        <>
          <ReportsPanelSection
            title="Quem dá para recuperar"
            subtitle={`Experimentais de ${data.year} sem matrícula e ex-alunos de qualquer ano. Sem alunos ativos e sem matrículas deste mês.`}
          >
            <div className="reports-freq-kpi-grid">
              <ReportKpiCard label="Total" value={summary.total} icon={<Users size={20} strokeWidth={2.25} />} />
              <ReportKpiCard
                label="Compareceu e não fechou"
                value={summary.byGroup[RECOVERY_GROUPS.ATTENDED]}
                highlight="warning"
                icon={<UserCheck size={20} strokeWidth={2.25} />}
              />
              <ReportKpiCard
                label="Agendou e não foi"
                value={summary.byGroup[RECOVERY_GROUPS.MISSED]}
                icon={<UserX size={20} strokeWidth={2.25} />}
              />
              <ReportKpiCard
                label="Ex-alunos"
                value={summary.byGroup[RECOVERY_GROUPS.FORMER]}
                highlight="danger"
                icon={<UserMinus size={20} strokeWidth={2.25} />}
              />
              <ReportKpiCard
                label="Números para contatar"
                value={summary.phoneNumbers}
                sublabel={
                  summary.sharedPhoneNumbers
                    ? `${summary.sharedPhoneNumbers} números com mais de uma pessoa`
                    : undefined
                }
                icon={<Phone size={20} strokeWidth={2.25} />}
              />
            </div>
          </ReportsPanelSection>

          <ReportsPanelSection
            title="Motivos registrados"
            subtitle="Classificados só pelo motivo gravado no cadastro. Sem registro ou sem pista clara = desconhecido."
          >
            <div className="report-data-table-wrap">
              <table className="report-data-table reports-recovery-matrix">
                <thead>
                  <tr>
                    <th scope="col">Motivo</th>
                    {GROUP_KEYS.map((g) => (
                      <th key={g} scope="col" className="report-data-table__align-right">
                        {GROUP_SHORT[g]}
                      </th>
                    ))}
                    <th scope="col" className="report-data-table__align-right">
                      Total
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {RECOVERY_REASONS.map((r) => (
                    <tr key={r}>
                      <th scope="row">
                        <button
                          type="button"
                          className="reports-inline-link reports-recovery-reason-btn"
                          onClick={() => setReason(reason === r ? '' : r)}
                          aria-pressed={reason === r}
                        >
                          {r}
                        </button>
                      </th>
                      {GROUP_KEYS.map((g) => (
                        <td key={g} className="report-data-table__align-right">
                          {summary.byGroupReason[g][r]}
                        </td>
                      ))}
                      <td className="report-data-table__align-right">
                        <strong>{summary.byReason[r]}</strong>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </ReportsPanelSection>

          <ReportsPanelSection title="Qualidade do cadastro" subtitle="Dados que faltam para um contato melhor">
            <ul className="reports-recovery-quality">
              <li>
                <strong>{summary.withoutPhone}</strong> sem telefone
              </li>
              <li>
                <strong>{summary.minorsWithoutGuardian}</strong> menores sem responsável
              </li>
              <li>
                <strong>{summary.withoutTurma}</strong> sem turma
              </li>
              <li>
                <strong>{summary.withoutLastContact}</strong> sem último contato registrado
              </li>
              <li>
                <strong>{summary.excluded.excludedActiveOrEnrolled}</strong> fora da lista por serem alunos ativos ou
                matriculados este mês
              </li>
              <li>
                <strong>{summary.excluded.excludedOptOut}</strong> fora da lista por pedido de não contato nas notas
              </li>
            </ul>
            <p className="text-small reports-recovery-hint">
              Não existe um campo de &quot;não quero contato&quot;: o pedido só é reconhecido quando está escrito nas
              notas ou no motivo (ex.: &quot;não ligar&quot;, &quot;sair da lista&quot;).
            </p>
          </ReportsPanelSection>

          <ReportsPanelSection
            title={`Contatos (${filtered.length} pessoas · ${uniqueNumbersFiltered} números)`}
            subtitle="Mesmo “Grupo tel.” = mesmo número: envie uma mensagem só."
            action={
              <button
                type="button"
                className="btn-outline btn-sm"
                onClick={handleExport}
                disabled={redacted || filtered.length === 0}
                title={redacted ? 'Exportação com contatos disponível só para o dono da academia' : undefined}
              >
                <Download size={16} aria-hidden /> Exportar CSV
              </button>
            }
          >
            {redacted ? (
              <p className="text-small reports-recovery-hint">
                Telefones e responsáveis aparecem só para o dono da academia.
              </p>
            ) : null}
            <ReportDataTable
              columns={columns}
              rows={filtered}
              loading={loading && !data}
              stickyHeader
              emptyMessage="Ninguém nesta combinação de filtros."
            />
          </ReportsPanelSection>
        </>
      ) : null}

      {!summary && loading ? (
        <div className="reports-sync-bar mt-3" role="status" aria-live="polite">
          <Loader2 size={18} className="reports-spin" aria-hidden />
          <span>Montando a lista…</span>
        </div>
      ) : null}
    </ReportsPanelShell>
  );
}
