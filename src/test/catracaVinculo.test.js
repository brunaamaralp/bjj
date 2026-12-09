import { describe, expect, it } from 'vitest';
import { normalizarNome, usuariosDaResposta, vincularPorNome } from '../../lib/catracaVinculo.js';

describe('catracaVinculo', () => {
  it('normaliza acento, caixa e espaços', () => {
    expect(normalizarNome('  João  da SILVA ')).toBe('joao da silva');
    expect(normalizarNome('Ana-Maria')).toBe('ana maria');
  });

  it('lê users da resposta de load_objects', () => {
    const r = JSON.stringify({ users: [{ id: 3, name: 'A' }, { id: 0, name: 'x' }, { name: 'sem id' }] });
    expect(usuariosDaResposta(r)).toEqual([{ id: 3, name: 'A' }]);
    expect(usuariosDaResposta('não é json')).toEqual([]);
  });

  it('casa nome exato, nome abreviado e duplicado; separa ambíguos e sem aluno', () => {
    const usuarios = [
      { id: 3, name: 'João Silva' },
      { id: 22, name: 'Andreia Rezende' },
      { id: 4, name: 'Pedro' },
      { id: 5, name: 'Alfredo' },
      { id: 61, name: 'Miguel Agra' },
      { id: 62, name: 'Miguel Agra' },
      { id: 6, name: 'Visitante' },
      { id: 7, name: 'Carla' },
    ];
    const alunos = [
      { $id: 'a1', name: 'joão silva' },
      { $id: 'a2', name: 'Andreia Maria de Rezende' },
      { $id: 'a3', name: 'Pedro Lucas' },
      { $id: 'a4', name: 'Pedro Borges' },
      { $id: 'a5', name: 'Alfredo César Lopes' },
      { $id: 'a6', name: 'Miguel Agra Martins Chagas' },
      { $id: 'a7', name: 'Carla Dias', controlid_user_id: 7 },
      { $id: 'a8', name: 'Sem catraca' },
    ];
    const r = vincularPorNome(usuarios, alunos);
    expect(r.vincular.map((x) => [x.aluno.$id, x.nivel, x.patch])).toEqual([
      ['a1', 'exato', { controlid_user_id: 3 }],
      ['a2', 'provavel', { controlid_user_id: 22 }],
      ['a6', 'provavel', { controlid_user_id: 61, device_id: 62 }],
    ]);
    expect(r.confirmar.map((x) => [x.aluno.$id, x.patch])).toEqual([['a5', { controlid_user_id: 5 }]]);
    expect(r.ambiguos.map((x) => x.usuario.id)).toEqual([4]);
    expect(r.semAluno.map((u) => u.id)).toEqual([6]);
    expect(r.jaVinculados.map((x) => x.usuario.id)).toEqual([7]);
    expect(r.alunosSemUsuario.map((a) => a.$id)).toEqual(['a3', 'a4', 'a8']);
  });

  it('não sobrescreve vínculo e recusa mais de 2 usuários por aluno', () => {
    const r = vincularPorNome(
      [
        { id: 10, name: 'Bia Souza' },
        { id: 11, name: 'Bia Souza' },
      ],
      [{ $id: 'b', name: 'Bia Souza', controlid_user_id: 9 }]
    );
    expect(r.vincular).toEqual([]);
    expect(r.conflitos[0]).toMatchObject({ aluno: { $id: 'b' }, idsAtuais: [9] });
  });
});
