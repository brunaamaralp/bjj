import { normalizeStudentStatus } from './studentStatus.js';
import { normalizeSexo } from './leadSexo.js';
import { parsePayerAliasesJson } from './studentPayerAliases.js';
import { deriveBeltFields, parseBeltHistoryJson } from './beltHistory.js';
import {
  STUDENT_CUSTOM_ANSWER_FIRST_EXPERIENCE_KEY,
} from './leadStudentPayload.js';
import { normalizeDiscountType } from './planBilling.js';
import { normalizeProfileKind, normalizeStaffProfileRole } from '../../lib/staffProfile.js';

function parseCustomAnswersJson(raw) {
  if (!raw || typeof raw !== 'string') return {};
  try {
    const o = JSON.parse(raw);
    return o && typeof o === 'object' && !Array.isArray(o) ? o : {};
  } catch {
    return {};
  }
}

function ageYearsFromBirthDate(ymd) {
  const m = String(ymd || '').slice(0, 10).match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) return '';
  const birth = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  const today = new Date();
  let years = today.getFullYear() - birth.getFullYear();
  const monthDelta = today.getMonth() - birth.getMonth();
  if (monthDelta < 0 || (monthDelta === 0 && today.getDate() < birth.getDate())) years -= 1;
  return years >= 0 && years <= 120 ? String(years) : '';
}

/**
 * Mapeia documento Appwrite (students) → objeto UI (camelCase).
 * @param {object} doc
 */
export function mapAppwriteDocToStudent(doc) {
  const dueDayRaw = Number(doc.due_day ?? doc.dueDay ?? 0);
  const dueDay = Number.isFinite(dueDayRaw) && dueDayRaw >= 1 && dueDayRaw <= 31 ? Math.trunc(dueDayRaw) : null;
  const discountRaw = Number(doc.discount_amount ?? doc.discountAmount ?? 0);
  const discountAmount =
    Number.isFinite(discountRaw) && discountRaw >= 0 ? Math.round(discountRaw * 100) / 100 : 0;
  const discountType = normalizeDiscountType(doc);
  const turmaRaw = String(doc.turma ?? doc.class_name ?? doc.className ?? '').trim();
  const birthDate = doc.birth_date || doc.birthDate || '';
  const customAnswers = parseCustomAnswersJson(doc.custom_answers_json);

  return {
    id: doc.$id,
    _isStudent: true,
    name: doc.name,
    phone: doc.phone,
    email: String(doc.email || '').trim(),
    type: doc.type || 'Adulto',
    profileKind: normalizeProfileKind(doc.profile_kind ?? doc.profileKind),
    staffRole: normalizeStaffProfileRole(doc.staff_role ?? doc.staffRole),
    turma: turmaRaw,
    className: turmaRaw,
    sexo: normalizeSexo(doc.sexo),
    origin: doc.source_origin || doc.origin || '',
    sourceOrigin: doc.source_origin || doc.origin || '',
    status: 'Matriculado',
    contact_type: 'student',
    pipelineStage: 'Matriculado',
    parentName: doc.parentName || '',
    age: String(doc.age || '').trim() || ageYearsFromBirthDate(birthDate),
    birthDate,
    notes: [],
    isFirstExperience:
      doc.is_first_experience ||
      customAnswers[STUDENT_CUSTOM_ANSWER_FIRST_EXPERIENCE_KEY] ||
      'Sim',
    belt: doc.belt || '',
    beltHistory: parseBeltHistoryJson(doc.belt_history_json),
    beltSince: (() => {
      const fromAttr = String(doc.belt_since || '').trim().slice(0, 10);
      if (fromAttr) return fromAttr;
      return deriveBeltFields(parseBeltHistoryJson(doc.belt_history_json)).beltSince;
    })(),
    customAnswers,
    createdAt: doc.$createdAt,
    convertedAt: doc.converted_at || doc.convertedAt || null,
    plan: doc.plan || '',
    planPrice: (() => {
      const raw = doc.plan_price ?? doc.planPrice;
      if (raw == null || raw === '') return null;
      const n = Number(raw);
      return Number.isFinite(n) && n >= 0 ? Math.round(n * 100) / 100 : null;
    })(),
    discountAmount,
    discountType,
    dueDay,
    enrollmentDate: doc.enrollmentDate || doc.enrollment_date || '',
    emergencyContact: doc.emergencyContact || '',
    emergencyPhone: doc.emergencyPhone || '',
    cpf: doc.cpf || '',
    responsavel: doc.responsavel || '',
    cpfResponsavel: doc.cpf_responsavel || doc.cpfResponsavel || '',
    payerAliases: parsePayerAliasesJson(doc.payer_aliases_json),
    preferredPaymentMethod: doc.preferred_payment_method || '',
    preferredPaymentAccount: doc.preferred_payment_account || '',
    studentStatus: normalizeStudentStatus(doc.student_status ?? doc.studentStatus),
    exitReason: String(doc.exit_reason ?? doc.exitReason ?? '').trim(),
    exitDate: String(doc.exit_date ?? doc.exitDate ?? '').trim().slice(0, 10),
    device_id: doc.device_id != null ? Number(doc.device_id) : null,
    controlid_user_id: doc.controlid_user_id != null ? Number(doc.controlid_user_id) : null,
    controlid_synced: doc.controlid_synced === true,
    controlid_sync_error: String(doc.controlid_sync_error || '').trim() || null,
    photo_url: String(doc.photo_url || doc.photoUrl || '').trim() || null,
    plan_billing: String(doc.plan_billing || doc.planBilling || '').trim() || null,
    freeze_start: doc.freeze_start || null,
    freeze_end: doc.freeze_end || null,
    freeze_days_used: Number(doc.freeze_days_used ?? doc.freezeDaysUsed ?? 0) || 0,
    freeze_status: doc.freeze_status || doc.freezeStatus || null,
    freeze_quota_year: String(doc.freeze_quota_year || doc.freezeQuotaYear || '').trim() || null,
    retention_in_contact: doc.retention_in_contact === true,
    retention_snoozed_until: String(doc.retention_snoozed_until ?? doc.retentionSnoozedUntil ?? '').trim(),
    overdue: doc.overdue === true,
    overdueLabel: String(doc.overdue_label ?? doc.overdueLabel ?? '').trim() || null,
  };
}
