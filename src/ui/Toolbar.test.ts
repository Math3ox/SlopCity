import { describe, expect, it } from 'vitest';
import { TOOL_GROUPS, groupOf } from './Toolbar';

describe('groupes de la colonne d’outils', () => {
  it('range chaque outil de volet dans une seule catégorie', () => {
    const all = Object.values(TOOL_GROUPS).flat();
    expect(new Set(all).size).toBe(all.length);
    expect(groupOf('zoneC')).toBe('zones');
    expect(groupOf('waterPump')).toBe('services');
  });

  it('laisse les outils directs hors des volets', () => {
    expect(groupOf('road')).toBeUndefined();
    expect(groupOf('bulldoze')).toBeUndefined();
  });
});
