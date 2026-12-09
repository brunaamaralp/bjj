/**
 * Persistência Appwrite do canal Push + Monitor da catraca Control iD.
 *
 * Coleções (provisionadas por scripts/provision-catraca-schema.mjs):
 *  - catracas          (device_id, academy_id?, nome, local, status, ultimo_contato)
 *  - catraca_comandos  (academy_id, catraca_id, user_id, uuid, transaction_id, verb, endpoint, body, content_type,
 *                       query_string, status, resposta, tentativas, enviado_em, concluido_em, origem)
 *  - catraca_eventos   (academy_id, catraca_id, device_id, tipo, evento, user_id, ocorrido_em, payload)
 *
 * Os handlers dependem só da interface devolvida por createAppwriteCatracaStore(); os testes usam
 * uma implementação em memória com os mesmos métodos.
 */
import { ID, Query } from 'node-appwrite';
import { CATRACA_DEVICE_STATUS, CATRACA_STATUS } from '../catracaPush.js';
import { readControlIdConfig } from '../controlidSettings.js';

export const CATRACAS_COL = process.env.APPWRITE_CATRACAS_COLLECTION_ID || 'catracas';
export const CATRACA_COMANDOS_COL =
  process.env.APPWRITE_CATRACA_COMANDOS_COLLECTION_ID || 'catraca_comandos';
export const CATRACA_EVENTOS_COL =
  process.env.APPWRITE_CATRACA_EVENTOS_COLLECTION_ID || 'catraca_eventos';
const ACADEMIES_COL =
  process.env.VITE_APPWRITE_ACADEMIES_COLLECTION_ID || process.env.APPWRITE_ACADEMIES_COLLECTION_ID || '';

/**
 * @param {{ databases: import('node-appwrite').Databases, dbId: string }} deps
 */
export function createAppwriteCatracaStore({ databases, dbId }) {
  return {
    async findCatracaByDeviceId(deviceId) {
      const list = await databases.listDocuments(dbId, CATRACAS_COL, [
        Query.equal('device_id', [String(deviceId)]),
        Query.limit(1),
      ]);
      return list.documents?.[0] || null;
    },

    async countCatracasPendentes() {
      const list = await databases.listDocuments(dbId, CATRACAS_COL, [
        Query.equal('status', [CATRACA_DEVICE_STATUS.PENDENTE]),
        Query.limit(1),
      ]);
      return Number(list.total) || 0;
    },

    async getCatraca(catracaId) {
      try {
        return await databases.getDocument(dbId, CATRACAS_COL, catracaId);
      } catch {
        return null;
      }
    },

    async listCatracasAtivasByAcademy(academyId) {
      const list = await databases.listDocuments(dbId, CATRACAS_COL, [
        Query.equal('academy_id', [String(academyId)]),
        Query.equal('status', [CATRACA_DEVICE_STATUS.ATIVA]),
        Query.limit(100),
      ]);
      return list.documents || [];
    },

    async createCatraca(data) {
      return databases.createDocument(dbId, CATRACAS_COL, ID.unique(), data);
    },

    async updateCatraca(catracaId, patch) {
      return databases.updateDocument(dbId, CATRACAS_COL, catracaId, patch);
    },

    async touchCatraca(catracaId, iso) {
      return databases.updateDocument(dbId, CATRACAS_COL, catracaId, { ultimo_contato: iso });
    },

    /** `modo` da integração Control iD da academia (relay | push). */
    async getAcademyModo(academyId) {
      if (!ACADEMIES_COL || !academyId) return null;
      try {
        const doc = await databases.getDocument(dbId, ACADEMIES_COL, String(academyId));
        return readControlIdConfig(doc?.settings).modo;
      } catch {
        return null;
      }
    },

    async listSentCommands(catracaId, limit = 50) {
      const list = await databases.listDocuments(dbId, CATRACA_COMANDOS_COL, [
        Query.equal('catraca_id', [catracaId]),
        Query.equal('status', [CATRACA_STATUS.ENVIADO]),
        Query.orderAsc('$createdAt'),
        Query.limit(limit),
      ]);
      return list.documents || [];
    },

    async listPendingCommands(catracaId, limit = 1) {
      const list = await databases.listDocuments(dbId, CATRACA_COMANDOS_COL, [
        Query.equal('catraca_id', [catracaId]),
        Query.equal('status', [CATRACA_STATUS.PENDENTE]),
        Query.orderAsc('$createdAt'),
        Query.limit(limit),
      ]);
      return list.documents || [];
    },

    /** Comando ainda não entregue para o mesmo aluno com a mesma origem (evita duplicar na fila). */
    async findPendingCommandFor(catracaId, userId, origem) {
      const list = await databases.listDocuments(dbId, CATRACA_COMANDOS_COL, [
        Query.equal('catraca_id', [catracaId]),
        Query.equal('status', [CATRACA_STATUS.PENDENTE]),
        Query.equal('user_id', [Number(userId)]),
        Query.equal('origem', [String(origem)]),
        Query.limit(1),
      ]);
      return list.documents?.[0] || null;
    },

    async listCommandsByUuid(catracaId, uuid) {
      const list = await databases.listDocuments(dbId, CATRACA_COMANDOS_COL, [
        Query.equal('catraca_id', [catracaId]),
        Query.equal('uuid', [uuid]),
        Query.limit(25),
      ]);
      return list.documents || [];
    },

    async getCommand(commandId) {
      try {
        return await databases.getDocument(dbId, CATRACA_COMANDOS_COL, commandId);
      } catch {
        return null;
      }
    },

    async createCommand(data) {
      return databases.createDocument(dbId, CATRACA_COMANDOS_COL, ID.unique(), data);
    },

    async updateCommand(commandId, patch) {
      return databases.updateDocument(dbId, CATRACA_COMANDOS_COL, commandId, patch);
    },

    async createEvento(data) {
      return databases.createDocument(dbId, CATRACA_EVENTOS_COL, ID.unique(), data);
    },
  };
}
