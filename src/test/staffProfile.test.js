import { describe, expect, it } from 'vitest';
import {
  PROFILE_KIND_STAFF,
  PROFILE_KIND_STUDENT,
  excludeStaffProfiles,
  isStaffProfile,
  normalizeProfileKind,
} from '../../lib/staffProfile.js';
import { mapAppwriteDocToStudent } from '../lib/mapAppwriteStudentDoc.js';
import { countActiveStudents } from '../lib/dashboardManagerMetrics.js';

describe('staffProfile', () => {
  it('cadastro sem profile_kind é aluno', () => {
    expect(normalizeProfileKind(undefined)).toBe(PROFILE_KIND_STUDENT);
    expect(normalizeProfileKind('')).toBe(PROFILE_KIND_STUDENT);
    expect(normalizeProfileKind('qualquer')).toBe(PROFILE_KIND_STUDENT);
    expect(isStaffProfile({ $id: 'a' })).toBe(false);
    expect(isStaffProfile(null)).toBe(false);
  });

  it('reconhece professor no documento e no objeto mapeado', () => {
    expect(normalizeProfileKind(' Professor ')).toBe(PROFILE_KIND_STAFF);
    expect(normalizeProfileKind('professora')).toBe(PROFILE_KIND_STAFF);
    expect(isStaffProfile({ profile_kind: 'professor' })).toBe(true);
    expect(isStaffProfile({ profileKind: 'professor' })).toBe(true);
  });

  it('excludeStaffProfiles mantém só alunos', () => {
    const list = [{ id: 'a' }, { id: 'p', profileKind: 'professor' }, { id: 'b', profile_kind: 'aluno' }];
    expect(excludeStaffProfiles(list).map((s) => s.id)).toEqual(['a', 'b']);
    expect(excludeStaffProfiles(null)).toEqual([]);
  });

  it('mapAppwriteDocToStudent expõe profileKind e staffRole', () => {
    const aluno = mapAppwriteDocToStudent({ $id: 's1', name: 'Ana' });
    expect(aluno.profileKind).toBe('aluno');
    expect(aluno.staffRole).toBe('');
    const prof = mapAppwriteDocToStudent({
      $id: 'p1',
      name: 'Prof',
      profile_kind: 'professor',
      staff_role: 'instrutor',
    });
    expect(prof.profileKind).toBe('professor');
    expect(prof.staffRole).toBe('instructor');
    expect(isStaffProfile(prof)).toBe(true);
  });

  it('professor não conta como aluno ativo no dashboard', () => {
    const students = [
      { id: 'a', studentStatus: 'active' },
      { id: 'p', studentStatus: 'active', profileKind: 'professor' },
    ];
    expect(countActiveStudents(students)).toBe(1);
  });
});
