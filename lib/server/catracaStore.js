/**
 * Persistência Appwrite do canal Push + Monitor da catraca Control iD.
 *
 * Coleções (provisionadas por scripts/provision-catraca-schema.mjs):
 *  - catracas          (academy_id, device_id, nome, local, ultimo_contato, token_hash, ativo)
 *  - catraca_comandos  (academy_id, catraca_id, uuid, transaction_id, verb, endpoint, body, content_type,
 *                       query_string, status, resposta, tentativas, enviado_em, concluido_em, origem)
 *  - catraca_eventos   (academy_id, catraca_id, device_id, tipo, evento, user_id, ocorrido_em, payload)
 *
 * Os handlers dependem só da interface devolvida por createAppwriteCatracaStore(); os testes usam
 * uma implementação em memória com os mesmos métodos.
 */
import { ID, Query } from 'node-appwrite';
import { CATRACA_STATUS } from '../catracaPush.js';

export const CATRACAS_COL = process.env.APPWRITE_CATRACAS_COLLECTION_ID || 'catracas';
export const CATRACA_COMANDOS_COL =
  process.env.APPWRITE_CATRACA_COMANDOS_COLLECTION_ID || 'catraca_comandos';
export const CATRACA_EVENTOS_COL =
  process.env.APPWRITE_CATRACA_EVENTOS_COLLECTION_ID || 'catraca_eventos';

/**
 * @param {{ databases: import('node-appwrite').Databases, dbId: string }} deps
 */
export function createAppwriteCatracaStore({ databases, dbId }) {
  return {
    async findCatracaByTokenHash(tokenHash) {
      const list = await databases.listDocuments(dbId, CATRACAS_COL, [
        Query.equal('token_hash', [tokenHash]),
        Query.limit(1),
      ]);
      return list.documents?.[0] || null;
    },

    async getCatraca(catracaId) {
      try {
        return await databases.getDocument(dbId, CATRACAS_COL, catracaId);
      } catch {
        return null;
      }
    },

    async listCatracasByAcademy(academyId) {
      const list = await databases.listDocuments(dbId, CATRACAS_COL, [
        Query.equal('academy_id', [academyId]),
        Query.limit(100),
      ]);
      return list.documents || [];
    },

    async createCatraca(data) {
      return databases.createDocument(dbId, CATRACAS_COL, ID.unique(), data);
    },

    async touchCatraca(catracaId, iso) {
      return databases.updateDocument(dbId, CATRACAS_COL, catracaId, { ultimo_contato: iso });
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
