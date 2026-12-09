/**
 * Liga a situação do aluno no Nave (matrícula, trancamento, mensalidade) ao acesso na catraca, no modo Push.
 * Enfileira bloquearAluno/desbloquearAluno em todas as catracas `ativa` da academia.
 *
 * Só atua com settings.controlid.modo = "push" e enabled. No modo relay, o caminho legado
 * (controlidOverdueAccess.js / controlidService.js) continua responsável.
 *
 * Chamado nos mesmos pontos do legado: mudança de overdue (scheduleControlIdOverdueReconcile),
 * trancamento, destrancamento e desativação do aluno.
 */
import { decideCatracaAcesso } from '../catracaAcesso.js';
import { readControlIdConfig } from '../controlidSettings.js';

function log(level, event, data) {
  const line = JSON.stringify({ scope: 'catraca', event, ...data });
  if (level === 'warn') console.warn(line);
  else console.info(line);
}

/** Datas de trancamento são civis no fuso da academia (mesmo critério do cron de plan-freeze). */
function todayYmdSaoPaulo() {
  return new Date().toLocaleDateString('en-CA', { timeZone: 'America/Sao_Paulo' });
}

/** user_id da catraca gravado no aluno. Sem ele, o aluno não foi cadastrado na catraca: nada a fazer. */
function explicitControlIdUserId(student) {
  const n = Number(student?.controlid_user_id ?? student?.controlidUserId);
  return Number.isSafeInteger(n) && n > 0 ? n : null;
}

/**
 * @param {object} p
 * @param {string} p.academyId
 * @param {object} p.academyDoc
 * @param {object} p.studentDoc
 * @param {{ store: object, commands: object }} p.deps
 * @param {string} [p.todayYmd]
 */
export async function syncCatracaAcessoAluno({ academyId, academyDoc, studentDoc, deps, todayYmd = todayYmdSaoPaulo() }) {
  const cfg = readControlIdConfig(academyDoc?.settings);
  if (cfg.modo !== 'push') return { action: 'skipped_modo' };
  if (!cfg.enabled) return { action: 'skipped_desativado' };
  if (!studentDoc?.$id) return { action: 'skipped_sem_aluno' };
  const userId = explicitControlIdUserId(studentDoc);
  if (!userId) return { action: 'skipped_sem_usuario_catraca' };

  const { bloquear, motivos } = decideCatracaAcesso({ student: studentDoc, config: cfg, todayYmd });
  const catracas = await deps.store.listCatracasAtivasByAcademy(academyId);
  if (!catracas.length) return { action: 'skipped_sem_catraca', bloquear };

  const opts = {
    metodo: cfg.push_bloqueio_metodo,
    groupId: cfg.push_group_id,
    dedupe: true,
    origem: bloquear ? 'acesso:bloquear' : 'acesso:desbloquear',
  };
  for (const catraca of catracas) {
    if (bloquear) await deps.commands.bloquearAluno(catraca, userId, opts);
    else await deps.commands.desbloquearAluno(catraca, userId, opts);
  }
  log('info', bloquear ? 'acesso_bloqueio_enfileirado' : 'acesso_desbloqueio_enfileirado', {
    academy_id: academyId,
    student_id: studentDoc.$id,
    user_id: userId,
    motivos,
    catracas: catracas.length,
    metodo: cfg.push_bloqueio_metodo,
  });
  return { action: bloquear ? 'bloquear' : 'desbloquear', motivos, catracas: catracas.length };
}

let defaultDeps = null;
async function getDefaultDeps() {
  if (defaultDeps) return defaultDeps;
  const [{ databases, DB_ID }, { createAppwriteCatracaStore }, { createCatracaCommandService }] = await Promise.all([
    import('./academyAccess.js'),
    import('./catracaStore.js'),
    import('./catracaCommands.js'),
  ]);
  const store = createAppwriteCatracaStore({ databases, dbId: DB_ID });
  defaultDeps = { store, commands: createCatracaCommandService(store) };
  return defaultDeps;
}

/**
 * Versão com dependências padrão (Appwrite admin). Não lança: erros vão para o log.
 * @param {{ academyId: string, academyDoc: object, studentDoc: object }} p
 */
export async function syncCatracaAcessoAlunoDefault(p) {
  try {
    if (readControlIdConfig(p?.academyDoc?.settings).modo !== 'push') return { action: 'skipped_modo' };
    return await syncCatracaAcessoAluno({ ...p, deps: await getDefaultDeps() });
  } catch (e) {
    log('warn', 'acesso_sync_falhou', {
      academy_id: p?.academyId,
      student_id: p?.studentDoc?.$id,
      erro: String(e?.message || e).slice(0, 200),
    });
    return { action: 'erro' };
  }
}

/**
 * Recarrega academia e aluno pelos IDs e sincroniza (para gatilhos que só têm os IDs: trancamento,
 * destrancamento, desativação). Sai cedo, com 1 leitura, se a academia não estiver no modo push.
 * @param {{ databases: object, dbId: string, academiesCol: string, studentsCol: string, academyId: string, studentId: string }} p
 */
export async function syncCatracaAcessoPorIds({ databases, dbId, academiesCol, studentsCol, academyId, studentId }) {
  try {
    if (!databases || !dbId || !academiesCol || !studentsCol || !academyId || !studentId) {
      return { action: 'skipped_config' };
    }
    const academyDoc = await databases.getDocument(dbId, academiesCol, String(academyId));
    if (readControlIdConfig(academyDoc?.settings).modo !== 'push') return { action: 'skipped_modo' };
    const studentDoc = await databases.getDocument(dbId, studentsCol, String(studentId));
    return await syncCatracaAcessoAlunoDefault({ academyId: String(academyId), academyDoc, studentDoc });
  } catch (e) {
    log('warn', 'acesso_sync_falhou', {
      academy_id: academyId,
      student_id: studentId,
      erro: String(e?.message || e).slice(0, 200),
    });
    return { action: 'erro' };
  }
}
