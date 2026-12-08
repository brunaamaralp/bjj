/**
 * Serviço interno para enfileirar comandos para a catraca (modo Push).
 * Os comandos ficam em `catraca_comandos` com status `pendente` e são entregues no próximo GET /push.
 *
 * Endpoints e objetos conferidos na documentação oficial da Control iD (Access API):
 *  - execute_actions + action "catra" (allow=clockwise|anticlockwise|both)
 *      https://www.controlid.com.br/docs/access-api-en/actions/remote-door-and-turnstile-opening/
 *  - create_objects { object, values: [...] }      .../objetos/criar-objetos/
 *  - modify_objects { object, values: {...}, where } .../objetos/modificar-objetos/
 *  - destroy_objects { object, where: { <object>: {...} } } .../objetos/destruir-objetos/
 *  - users (id, registration, name, begin_time, end_time), cards (id, value, user_id)
 *      https://www.controlid.com.br/docs/access-api-en/objects/list-of-objects/
 */
import { CATRACA_STATUS, SENTIDOS_GIRO, safeJsonString } from '../catracaPush.js';

/**
 * @param {ReturnType<import('./catracaStore.js').createAppwriteCatracaStore>} store
 */
export function createCatracaCommandService(store) {
  async function enqueue(catraca, { endpoint, body, verb = 'POST', contentType = 'application/json', origem = 'sistema' }) {
    if (!catraca?.$id || !catraca?.academy_id) throw new Error('Catraca inválida');
    return store.createCommand({
      academy_id: String(catraca.academy_id),
      catraca_id: String(catraca.$id),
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
      origem: String(origem).slice(0, 64),
    });
  }

  function requireUserId(userId) {
    const n = Number(userId);
    if (!Number.isSafeInteger(n) || n <= 0) throw new Error('user_id inválido');
    return n;
  }

  return {
    enqueue,

    /** Libera um giro no sentido informado. */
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
     * Cadastra um usuário. `registration` e `name` são obrigatórios na doc.
     * Segue o padrão já usado em controlidService.createUser (registration = id).
     */
    cadastrarUsuario(catraca, { userId, name, registration }, opts = {}) {
      const id = requireUserId(userId);
      const nome = String(name || '').trim().slice(0, 128);
      if (!nome) throw new Error('Nome obrigatório');
      return enqueue(catraca, {
        endpoint: 'create_objects',
        body: {
          object: 'users',
          values: [{ id, name: nome, registration: String(registration ?? id) }],
        },
        origem: opts.origem || 'cadastrarUsuario',
      });
    },

    /**
     * Bloqueia o usuário encerrando a validade (users.end_time, Unix timestamp; 0 = sem checagem).
     * end_time no passado faz a catraca recusar o acesso.
     * TODO: confirmar na doc / com a catraca real se end_time no passado bloqueia no iDBlock
     * (a alternativa documentada é uma access_rule com type 0 = bloqueio).
     */
    bloquearUsuario(catraca, userId, opts = {}) {
      const id = requireUserId(userId);
      const endTime = Math.floor((opts.nowMs ?? Date.now()) / 1000) - 60;
      return enqueue(catraca, {
        endpoint: 'modify_objects',
        body: { object: 'users', values: { end_time: endTime }, where: { users: { id } } },
        origem: opts.origem || 'bloquearUsuario',
      });
    },

    /** Desfaz o bloqueio (end_time = 0 desliga a checagem de validade). */
    desbloquearUsuario(catraca, userId, opts = {}) {
      const id = requireUserId(userId);
      return enqueue(catraca, {
        endpoint: 'modify_objects',
        body: { object: 'users', values: { end_time: 0 }, where: { users: { id } } },
        origem: opts.origem || 'desbloquearUsuario',
      });
    },

    /**
     * Vincula um cartão ao usuário. `value` é o número do cartão (unsigned int64); para
     * Mifare/ASK/PSK/FSK a doc define value = facility_code × 2^32 + card_number.
     * Passe `value` como string de dígitos para não perder precisão.
     */
    cadastrarCartao(catraca, { userId, value }, opts = {}) {
      const id = requireUserId(userId);
      const v = String(value ?? '').trim();
      if (!/^\d{1,20}$/.test(v)) throw new Error('Número do cartão inválido');
      const numeric = Number(v);
      // TODO: confirmar na doc como enviar value acima de 2^53 (JSON numérico perde precisão em JS).
      // TODO: confirmar na doc se cards.id pode ser omitido (a lista de objetos marca id como obrigatório;
      // o exemplo de create_objects de users omite id e a catraca devolve o id gerado).
      if (!Number.isSafeInteger(numeric)) throw new Error('Número do cartão acima do suportado com segurança');
      return enqueue(catraca, {
        endpoint: 'create_objects',
        body: { object: 'cards', values: [{ value: numeric, user_id: id }] },
        origem: opts.origem || 'cadastrarCartao',
      });
    },

    /**
     * Remove o usuário.
     * TODO: confirmar na doc se a catraca apaga em cascata cards/user_groups do usuário.
     */
    removerUsuario(catraca, userId, opts = {}) {
      const id = requireUserId(userId);
      return enqueue(catraca, {
        endpoint: 'destroy_objects',
        body: { object: 'users', where: { users: { id } } },
        origem: opts.origem || 'removerUsuario',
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
