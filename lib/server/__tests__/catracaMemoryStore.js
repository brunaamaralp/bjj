/** Store em memória com a mesma interface de createAppwriteCatracaStore (só para testes). */
export function memoryStore({ modos = {} } = {}) {
  const catracas = [];
  const comandos = [];
  const eventos = [];
  let seq = 0;
  const id = (p) => `${p}_${++seq}`;
  return {
    catracas,
    comandos,
    eventos,
    modos,
    async findCatracaByDeviceId(d) {
      return catracas.find((c) => c.device_id === String(d)) || null;
    },
    async countCatracasPendentes() {
      return catracas.filter((c) => c.status === 'pendente').length;
    },
    async getCatraca(cid) {
      return catracas.find((c) => c.$id === cid) || null;
    },
    async listCatracasAtivasByAcademy(aid) {
      return catracas.filter((c) => c.academy_id === aid && c.status === 'ativa');
    },
    async createCatraca(data) {
      if (catracas.some((c) => c.device_id === data.device_id)) throw new Error('duplicado');
      const doc = { $id: id('cat'), ...data };
      catracas.push(doc);
      return doc;
    },
    async updateCatraca(cid, patch) {
      return Object.assign(catracas.find((c) => c.$id === cid), patch);
    },
    async touchCatraca(cid, iso) {
      catracas.find((x) => x.$id === cid).ultimo_contato = iso;
    },
    async getAcademyModo(aid) {
      return modos[aid] ?? null;
    },
    async listSentCommands(cid) {
      return comandos.filter((c) => c.catraca_id === cid && c.status === 'enviado');
    },
    async listPendingCommands(cid, limit = 1) {
      return comandos.filter((c) => c.catraca_id === cid && c.status === 'pendente').slice(0, limit);
    },
    async findPendingCommandFor(cid, userId, origem) {
      return (
        comandos.find(
          (c) => c.catraca_id === cid && c.status === 'pendente' && c.user_id === Number(userId) && c.origem === origem
        ) || null
      );
    },
    async listCommandsByUuid(cid, uuid) {
      return comandos.filter((c) => c.catraca_id === cid && c.uuid === uuid);
    },
    async getCommand(cid) {
      return comandos.find((c) => c.$id === cid) || null;
    },
    async createCommand(data) {
      const doc = { $id: id('cmd'), ...data };
      comandos.push(doc);
      return doc;
    },
    async updateCommand(cid, patch) {
      Object.assign(comandos.find((c) => c.$id === cid), patch);
    },
    async createEvento(data) {
      const doc = { $id: id('evt'), ...data };
      eventos.push(doc);
      return doc;
    },
  };
}
