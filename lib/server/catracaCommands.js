/**
 * Serviço interno para enfileirar comandos para a catraca (modo Push).
 * Os comandos ficam em `catraca_comandos` com status `pendente` e são entregues no próximo GET /push.
 *
 * Endpoints e objetos da Access API da Control iD (não confirmados de novo nesta revisão: o site da
 * doc não estava acessível do ambiente; ver TODOs):
 *  - execute_actions + action "catra" (allow=clockwise|anticlockwise|both) — confirmado na catraca real
 *  - create_objects { object, values: [...] }
 *  - modify_objects { object, values: {...}, where: { <object>: {...} } }
 *  - destroy_objects { object, where: { <object>: {...} } }
 *  - users (id, registration, name, begin_time, end_time), cards (id, value, user_id),
 *    user_groups (user_id, group_id)
 */
import { CATRACA_STATUS, SENTIDOS_GIRO, safeJsonString } from '../catracaPush.js';
import { CONTROLID_PUSH_BLOQUEIO_METODOS } from '../controlidSettings.js';

/**
 * @param {ReturnType<import('./catracaStore.js').createAppwriteCatracaStore>} store
 */
export function createCatracaCommandService(store) {
  /**
   * @param {object} catraca documento de `catracas` (precisa estar `ativa` para ser entregue)
   * @param {{ endpoint: string, body?: unknown, verb?: string, contentType?: string, origem?: string,
   *           userId?: number|null, dedupe?: boolean }} cmd
   *   dedupe: não enfileira se já existe comando `pendente` com o mesmo user_id e origem.
   */
  async function enqueue(
    catraca,
    { endpoint, body, verb = 'POST', contentType = 'application/json', origem = 'sistema', userId = null, dedupe = false }
  ) {
    if (!catraca?.$id || !catraca?.academy_id) throw new Error('Catraca inválida');
    const origemStr = String(origem).slice(0, 64);
    if (dedupe && userId != null) {
      const dup = await store.findPendingCommandFor(catraca.$id, userId, origemStr);
      if (dup) return dup;
    }
    return store.createCommand({
      academy_id: String(catraca.academy_id),
      catraca_id: String(catraca.$id),
      user_id: userId,
      uuid: null,
      transaction_id: null,
      verb,
      endpoint,
      body: body === undefined ? null : safeJsonString(body),
      content_type: contentType,
      status: CATRACA_STATUS.PENDENTE,
      resposta: null,
      tentativas: 0,
      enviado_em: null,
      concluido_em: null,
      origem: origemStr,
    });
  }

  function requireUserId(userId) {
    const n = Number(userId);
    if (!Number.isSafeInteger(n) || n <= 0) throw new Error('user_id inválido');
    return n;
  }

  function requireGroupId(groupId) {
    const n = Number(groupId);
    if (!Number.isSafeInteger(n) || n <= 0) {
      throw new Error('group_id obrigatório para o método user_groups (settings.controlid.push_group_id)');
    }
    return n;
  }

  function metodoOf(opts) {
    const m = String(opts?.metodo || 'end_time');
    if (!CONTROLID_PUSH_BLOQUEIO_METODOS.includes(m)) throw new Error(`Método de bloqueio inválido: ${m}`);
    return m;
  }

  return {
    enqueue,

    /** Libera um giro no sentido informado. Confirmado na catraca real: status "allowed". */
    /**
     * Pede à catraca a lista de usuários cadastrados (a resposta volta no /result e fica em `resposta`).
     * TODO: confirmar na doc se load_objects aceita `limit`/`offset` na iDBlock (paginação).
     */
    listarUsuarios(catraca, { limit = 100, offset = 0 } = {}, opts = {}) {
      return enqueue(catraca, {
        endpoint: 'load_objects',
        body: { object: 'users', limit: Math.max(1, Math.trunc(limit)), offset: Math.max(0, Math.trunc(offset)) },
        origem: opts.origem || 'listarUsuarios',
      });
    },

    liberarGiro(catraca, sentido = 'clockwise', opts = {}) {
      if (!SENTIDOS_GIRO.includes(sentido)) {
        throw new Error(`Sentido inválido: use ${SENTIDOS_GIRO.join(', ')}`);
      }
      return enqueue(catraca, {
        endpoint: 'execute_actions',
        body: { actions: [{ action: 'catra', parameters: `allow=${sentido}` }] },
        origem: opts.origem || 'liberarGiro',
      });
    },

    /**
     * Cadastra o aluno como usuário da catraca. `registration` e `name` são obrigatórios na doc.
     * Segue o padrão do relay (controlidService.createUser): registration = id.
     * Com `groupId`, também o coloca no grupo de acesso (necessário se o bloqueio for por user_groups).
     */
    cadastrarAluno(catraca, { userId, name, registration, groupId }, opts = {}) {
      const id = requireUserId(userId);
      const nome = String(name || '').trim().slice(0, 128);
      if (!nome) throw new Error('Nome obrigatório');
      const p = enqueue(catraca, {
        endpoint: 'create_objects',
        body: {
          object: 'users',
          values: [{ id, name: nome, registration: String(registration ?? id) }],
        },
        origem: opts.origem || 'cadastrarAluno',
        userId: id,
      });
      if (groupId == null) return p;
      const gid = requireGroupId(groupId);
      return p.then((cmd) =>
        enqueue(catraca, {
          endpoint: 'create_objects',
          // TODO: confirmar na doc o corpo de create_objects para user_groups.
          body: { object: 'user_groups', values: [{ user_id: id, group_id: gid }] },
          origem: opts.origem ? `${opts.origem}:grupo` : 'cadastrarAluno:grupo',
          userId: id,
        }).then(() => cmd)
      );
    },

    /**
     * Bloqueia o aluno.
     *  - end_time (principal): encerra a validade (users.end_time, Unix timestamp, 1 min no passado).
     *    TODO: confirmar na catraca real se end_time no passado bloqueia no iDBlock (roteiro em
     *    docs/catraca-push-monitor.md, passo "Teste do end_time").
     *  - user_groups (fallback): remove o aluno do grupo de acesso.
     *    TODO: confirmar na doc o `where` de destroy_objects para user_groups.
     */
    bloquearAluno(catraca, userId, opts = {}) {
      const id = requireUserId(userId);
      const metodo = metodoOf(opts);
      if (metodo === 'user_groups') {
        const gid = requireGroupId(opts.groupId);
        return enqueue(catraca, {
          endpoint: 'destroy_objects',
          body: { object: 'user_groups', where: { user_groups: { user_id: id, group_id: gid } } },
          origem: opts.origem || 'bloquearAluno',
          userId: id,
          dedupe: opts.dedupe,
        });
      }
      const endTime = Math.floor((opts.nowMs ?? Date.now()) / 1000) - 60;
      return enqueue(catraca, {
        endpoint: 'modify_objects',
        body: { object: 'users', values: { end_time: endTime }, where: { users: { id } } },
        origem: opts.origem || 'bloquearAluno',
        userId: id,
        dedupe: opts.dedupe,
      });
    },

    /**
     * Desfaz o bloqueio.
     *  - end_time: 0 desliga a checagem de validade. TODO: confirmar na doc que 0 = sem limite.
     *  - user_groups: devolve o aluno ao grupo de acesso.
     */
    desbloquearAluno(catraca, userId, opts = {}) {
      const id = requireUserId(userId);
      const metodo = metodoOf(opts);
      if (metodo === 'user_groups') {
        const gid = requireGroupId(opts.groupId);
        return enqueue(catraca, {
          endpoint: 'create_objects',
          body: { object: 'user_groups', values: [{ user_id: id, group_id: gid }] },
          origem: opts.origem || 'desbloquearAluno',
          userId: id,
          dedupe: opts.dedupe,
        });
      }
      return enqueue(catraca, {
        endpoint: 'modify_objects',
        body: { object: 'users', values: { end_time: 0 }, where: { users: { id } } },
        origem: opts.origem || 'desbloquearAluno',
        userId: id,
        dedupe: opts.dedupe,
      });
    },

    /**
     * Vincula um cartão ao aluno. `value` é o número do cartão (unsigned int64); para
     * Mifare/ASK/PSK/FSK a doc define value = facility_code × 2^32 + card_number.
     * Passe `value` como string de dígitos para não perder precisão.
     */
    cadastrarCartao(catraca, { userId, value }, opts = {}) {
      const id = requireUserId(userId);
      const v = String(value ?? '').trim();
      if (!/^\d{1,20}$/.test(v)) throw new Error('Número do cartão inválido');
      const numeric = Number(v);
      // TODO: confirmar na doc como enviar value acima de 2^53 (JSON numérico perde precisão em JS).
      // TODO: confirmar na doc se cards.id pode ser omitido no create_objects.
      if (!Number.isSafeInteger(numeric)) throw new Error('Número do cartão acima do suportado com segurança');
      return enqueue(catraca, {
        endpoint: 'create_objects',
        body: { object: 'cards', values: [{ value: numeric, user_id: id }] },
        origem: opts.origem || 'cadastrarCartao',
        userId: id,
      });
    },

    /**
     * Remove o aluno da catraca.
     * TODO: confirmar na doc se a catraca apaga em cascata cards/user_groups do usuário.
     */
    removerAluno(catraca, userId, opts = {}) {
      const id = requireUserId(userId);
      return enqueue(catraca, {
        endpoint: 'destroy_objects',
        body: { object: 'users', where: { users: { id } } },
        origem: opts.origem || 'removerAluno',
        userId: id,
      });
    },
  };
}

/** Instância padrão (Appwrite admin). */
export async function getDefaultCatracaCommandService() {
  const [{ databases, DB_ID }, { createAppwriteCatracaStore }] = await Promise.all([
    import('./academyAccess.js'),
    import('./catracaStore.js'),
  ]);
  return createCatracaCommandService(createAppwriteCatracaStore({ databases, dbId: DB_ID }));
}
