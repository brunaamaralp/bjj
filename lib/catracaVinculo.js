/**
 * Vínculo entre os usuários já cadastrados na catraca (id curto, cadastrados direto no aparelho)
 * e os alunos do Nave, pelo nome. Usado por scripts/catraca-vincular-alunos.mjs.
 *
 * Na catraca os nomes costumam estar abreviados ("Andreia Rezende", "Pedro"). Por isso há 3 níveis:
 *  - exato:    mesmo nome, ignorando acento/caixa;
 *  - provavel: 2+ palavras, a primeira igual ao primeiro nome do aluno e as demais contidas no nome dele;
 *  - primeiro_nome: só uma palavra, igual ao primeiro nome de um único aluno (precisa confirmação).
 * Só vincula quando há exatamente um aluno candidato. Um aluno pode ter até 2 usuários na catraca
 * (cadastro duplicado): o 1º vai em controlid_user_id e o 2º em device_id (campo legado, também
 * usado na busca da presença).
 */

const PARTICULAS = new Set(['de', 'da', 'do', 'das', 'dos', 'e']);

/** Minúsculas, sem acento, sem pontuação, espaços únicos. */
export function normalizarNome(nome) {
  return String(nome || '')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9 ]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function palavras(nome) {
  return normalizarNome(nome)
    .split(' ')
    .filter((p) => p && !PARTICULAS.has(p));
}

/** Extrai a lista de usuários da resposta de load_objects (`{ "users": [...] }`). */
export function usuariosDaResposta(resposta) {
  let r = resposta;
  if (typeof r === 'string') {
    try {
      r = JSON.parse(r);
    } catch {
      return [];
    }
  }
  const lista = Array.isArray(r?.users) ? r.users : [];
  return lista
    .map((u) => ({ id: Number(u?.id), name: String(u?.name || '').trim() }))
    .filter((u) => Number.isSafeInteger(u.id) && u.id > 0);
}

function idValido(v) {
  const n = Number(v);
  return Number.isSafeInteger(n) && n > 0 ? n : null;
}

/** Candidatos e nível para um nome da catraca. */
function candidatosPara(nomeCatraca, alunos) {
  const alvo = normalizarNome(nomeCatraca);
  if (!alvo) return { nivel: null, alunos: [] };
  const exatos = alunos.filter((a) => a._norm === alvo);
  if (exatos.length) return { nivel: 'exato', alunos: exatos };
  const ps = palavras(nomeCatraca);
  if (!ps.length) return { nivel: null, alunos: [] };
  const [primeira, ...resto] = ps;
  const cands = alunos.filter((a) => a._palavras[0] === primeira && resto.every((p) => a._palavras.includes(p)));
  return { nivel: resto.length ? 'provavel' : 'primeiro_nome', alunos: cands };
}

/**
 * @param {Array<{ id: number, name: string }>} usuarios usuários da catraca
 * @param {Array<{ $id: string, name: string, controlid_user_id?: number|null, device_id?: number|null }>} alunos
 */
export function vincularPorNome(usuarios, alunos) {
  const base = alunos.map((a) => ({ ...a, _norm: normalizarNome(a.name), _palavras: palavras(a.name) }));
  const out = { vincular: [], confirmar: [], jaVinculados: [], ambiguos: [], semAluno: [], conflitos: [] };

  const idsDoAluno = (a) => [idValido(a.controlid_user_id), idValido(a.device_id)].filter(Boolean);
  const donoDoId = new Map();
  for (const a of base) for (const id of idsDoAluno(a)) donoDoId.set(id, a);

  /** studentId → { aluno, usuarios: [], niveis: Set } */
  const porAluno = new Map();
  for (const u of usuarios) {
    const dono = donoDoId.get(u.id);
    if (dono) {
      out.jaVinculados.push({ usuario: u, aluno: { $id: dono.$id, name: dono.name } });
      continue;
    }
    const { nivel, alunos: cands } = candidatosPara(u.name, base);
    if (!cands.length) {
      out.semAluno.push(u);
      continue;
    }
    if (cands.length > 1) {
      out.ambiguos.push({ usuario: u, nivel, alunos: cands.map((a) => ({ $id: a.$id, name: a.name })) });
      continue;
    }
    const a = cands[0];
    if (!porAluno.has(a.$id)) porAluno.set(a.$id, { aluno: a, usuarios: [], niveis: new Set() });
    const g = porAluno.get(a.$id);
    g.usuarios.push(u);
    g.niveis.add(nivel);
  }

  for (const { aluno, usuarios: us, niveis } of porAluno.values()) {
    const atuais = idsDoAluno(aluno);
    const novos = us.map((u) => u.id).sort((x, y) => x - y);
    const ref = { $id: aluno.$id, name: aluno.name };
    const usuariosOrd = [...us].sort((x, y) => x.id - y.id);
    if (atuais.length + novos.length > 2) {
      out.conflitos.push({ aluno: ref, usuarios: usuariosOrd, idsAtuais: atuais, motivo: 'mais de 2 usuários para o mesmo aluno' });
      continue;
    }
    // Só preenche campos vazios: nunca sobrescreve um vínculo existente.
    const patch = {};
    const fila = [...novos];
    if (!idValido(aluno.controlid_user_id)) patch.controlid_user_id = fila.shift();
    if (fila.length && !idValido(aluno.device_id)) patch.device_id = fila.shift();
    const nivel = niveis.has('primeiro_nome') ? 'primeiro_nome' : niveis.has('provavel') ? 'provavel' : 'exato';
    const item = { aluno: ref, usuarios: usuariosOrd, nivel, patch };
    if (nivel === 'primeiro_nome') out.confirmar.push(item);
    else out.vincular.push(item);
  }

  const vistos = new Set([...porAluno.keys(), ...out.jaVinculados.map((x) => x.aluno.$id)]);
  out.alunosSemUsuario = base.filter((a) => !vistos.has(a.$id)).map((a) => ({ $id: a.$id, name: a.name }));
  return out;
}
