import { describe, expect, it } from 'vitest';
import { TOOL_GROUPS, groupOf } from './Toolbar';

describe('groupes de la colonne d’outils', () => {
  it('range chaque outil de volet dans une seule catégorie', () => {
    const all = Object.values(TOOL_GROUPS).flat();
    expect(new Set(all).size).toBe(all.length);
    expect(groupOf('zoneC')).toBe('zones');
    expect(groupOf('waterPump')).toBe('services');
  });

  it('range les voies dans leur volet et laisse le bulldozer à part', () => {
    expect(groupOf('road')).toBe('roads');
    expect(groupOf('highway')).toBe('roads');
    expect(groupOf('bulldoze')).toBeUndefined();
  });
});
