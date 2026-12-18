import type { Remote } from 'comlink';
import { describe, expect, it, vi } from 'vitest';
import type { SimApi } from '../shared/api';
import {
  GRAND_KEYS,
  GRAND_PROJECTS,
  REGION_SIZE,
  type GrandKey,
  type GrandStatus,
} from '../shared/region';
import { ToolError } from './mcp';
import { type GameHost, type RegionAiInfo, gameTools } from './tools';

/** Remplace les espaces insécables de toLocaleString par des espaces ordinaires. */
const flat = (s: string) => s.replace(/[\u00a0\u202f]/g, ' ');

const COSTS: Record<GrandKey, number> = {
  aeroport: 80_000,
  port: 60_000,
  universite: 50_000,
  nucleaire: 120_000,
  solaire: 70_000,
};
const MIN_POP: Record<GrandKey, number> = {
  aeroport: 6_000,
  port: 4_000,
  universite: 3_000,
  nucleaire: 10_000,
  solaire: 5_000,
};

function libreStatus(kind: number, type: GrandKey): GrandStatus {
  return {
    kind,
    type,
    name: GRAND_PROJECTS[type].name,
    state: 'libre',
    slot: null,
    hostName: '',
    distance: 0,
    cost: COSTS[type],
    funded: 0,
    progress: 0,
    pledge: 0,
    paid: 0,
    note: '',
    effect: { r: 0.1, c: 0.05, i: 0, monthly: 350 },
    minPopulation: MIN_POP[type],
    regionPopulation: 10_569,
    plantPower: 0,
    power: 0,
    linked: false,
  };
}

function makeStatuses(): GrandStatus[] {
  return GRAND_KEYS.map((type, kind) => {
    if (type !== 'universite') return libreStatus(kind, type);
    return {
      ...libreStatus(kind, type),
      state: 'chantier',
      slot: 6,
      hostName: 'Fontenay',
      distance: 1,
      cost: 50_000,
      funded: 12_500,
      progress: 0.25,
      pledge: 2_000,
      paid: 12_500,
    };
  });
}

function makeInfo(): RegionAiInfo {
  const slots = Array.from({ length: REGION_SIZE * REGION_SIZE }, (_, slot) => {
    const x = slot % REGION_SIZE;
    const y = Math.floor(slot / REGION_SIZE);
    const base = {
      slot,
      x,
      y,
      name: `Case ${slot}`,
      founded: false,
      played: false,
      population: 0,
      jobs: 0,
      funds: 0,
      project: null,
      possible: [] as GrandKey[],
      resources: {
        tiles: 16_384,
        buildable: 14_000,
        water: 500,
        forest: 4_000,
        shore: 300,
        river: false,
        lake: 500,
        waterSides: 0,
      },
    };
    if (slot === 5) {
      return {
        ...base,
        name: 'Brémont',
        founded: true,
        played: true,
        population: 10_569,
        jobs: 5_912,
        funds: 17_935,
      };
    }
    if (slot === 6) {
      return {
        ...base,
        name: 'Fontenay',
        project: { type: 'universite' as const, name: 'Université', progress: 0.25, cost: 50_000 },
      };
    }
    if (slot === 7) return { ...base, possible: ['solaire' as const] };
    return base;
  });
  return {
    id: 'region-1',
    name: 'Val de Slop',
    playedSlot: 5,
    population: 10_569,
    slots,
    projects: [
      {
        id: 'universite',
        type: 'universite',
        slot: 6,
        progress: 0.25,
        contributions: { 5: 12_500 },
      },
    ],
  };
}

function setup(overrides: { info?: RegionAiInfo | null; statuses?: GrandStatus[] } = {}) {
  const info = overrides.info === undefined ? makeInfo() : overrides.info;
  const statuses = overrides.statuses ?? makeStatuses();
  const setGrandPledge = vi.fn(async (kind: number, amount: number) =>
    statuses.map((s) => (s.kind === kind ? { ...s, pledge: amount } : s)),
  );
  const sim = {
    getGrand: vi.fn(async () => statuses),
    setGrandPledge,
  } as unknown as Remote<SimApi>;
  const region = {
    info: vi.fn(async () => info),
    launch: vi.fn(async (type: GrandKey, slot: number) => `${type} lancé sur ${slot}`),
    remove: vi.fn(async (slot: number) => `projet retiré de ${slot}`),
  };
  const grandChanged = vi.fn();
  const host: GameHost = {
    sim,
    applied: vi.fn(),
    transitChanged: vi.fn(async () => undefined),
    speed: () => 0,
    setSpeed: vi.fn(),
    save: vi.fn(async () => true),
    lookAt: vi.fn(),
    screenshot: vi.fn(async () => ''),
    region,
    grandChanged,
  };
  const tools = gameTools(host);
  const tool = (name: string) => {
    const found = tools.find((t) => t.name === name);
    if (!found) throw new Error(`outil absent : ${name}`);
    return found;
  };
  return { info, statuses, setGrandPledge, region, grandChanged, tool };
}

describe('outils MCP de la région', () => {
  it('les expose avec les outils de la ville', () => {
    const { tool } = setup();
    expect(tool('etat_region').readOnly).toBe(true);
    expect(tool('voir_region').readOnly).toBe(true);
    expect(tool('lancer_grand_projet').inputSchema.required).toEqual(['type', 'slot']);
    expect(tool('financer_grand_projet').inputSchema.required).toEqual(['type', 'montant']);
    expect(tool('retirer_grand_projet').inputSchema.required).toEqual(['slot']);
  });

  it('etat_region décrit les cases, les ressources et les grands projets', async () => {
    const { tool } = setup();
    const text = flat(String(await tool('etat_region').run({})));
    expect(text).toContain('Région « Val de Slop »');
    expect(text).toContain('10 569 habitants');
    expect(text).toContain('VILLE EN COURS : 10 569 hab.');
    expect(text).toContain(
      'case 6 (x=2, y=1) Fontenay — grand projet : Université (chantier 25 %)',
    );
    expect(text).toContain('à bâtir 85 %, eau 3 % (500 cases) ; lancements possibles : solaire');
    expect(text).toContain('universite — Université : CHANTIER 25 %');
    expect(text).toContain('12 500 § sur 50 000 §');
    expect(text).toContain('Ta contribution : 2 000 §/mois');
    expect(text).toContain('aeroport — Grand aéroport : LIBRE');
    expect(text).toContain('6 000 habitants dans la région requis (10 569 actuellement)');
  });

  it('voir_region dessine la grille 4×4 avec les symboles', async () => {
    const { tool } = setup();
    const text = String(await tool('voir_region').run({}));
    expect(text).toContain('x=0  x=1  x=2  x=3');
    expect(text).toContain('y=0     .    .    .    .');
    expect(text).toContain('y=1     .    *    U    .');
    expect(text).toContain('Légende : * ville en cours');
    expect(text).toContain('- U case 6 (x=2, y=1) Fontenay : Université (chantier 25 %).');
    expect(text).toContain('terrain libre : cases 0, 1, 2, 3, 4, 7');
  });

  it('refuse proprement sans région ou sans contrôle régional', async () => {
    const none = setup({ info: null });
    await expect(none.tool('etat_region').run({})).rejects.toThrow(ToolError);
    await expect(none.tool('voir_region').run({})).rejects.toThrow(/aucune région/i);
  });

  it('lancer_grand_projet transmet le type et la case, et relaie les refus', async () => {
    const { tool, region } = setup();
    const out = String(await tool('lancer_grand_projet').run({ type: 'universite', slot: 6 }));
    expect(out).toBe('universite lancé sur 6');
    expect(region.launch).toHaveBeenCalledWith('universite', 6);
    await expect(tool('lancer_grand_projet').run({ type: 'aeroport', slot: 16 })).rejects.toThrow(
      ToolError,
    );
    await expect(tool('lancer_grand_projet').run({ type: 'stade', slot: 6 })).rejects.toThrow(
      ToolError,
    );
    region.launch.mockRejectedValueOnce(new Error('Il faut 10 000 habitants dans la région'));
    await expect(tool('lancer_grand_projet').run({ type: 'nucleaire', slot: 6 })).rejects.toThrow(
      /10 000 habitants/,
    );
  });

  it('financer_grand_projet règle la contribution mensuelle et rafraîchit le panneau', async () => {
    const { tool, setGrandPledge, grandChanged } = setup();
    const out = flat(
      String(await tool('financer_grand_projet').run({ type: 'universite', montant: 4000 })),
    );
    expect(setGrandPledge).toHaveBeenCalledWith(2, 4000);
    expect(grandChanged).toHaveBeenCalledTimes(1);
    expect(out).toContain('contribution mensuelle de ta ville fixée à 4 000 §/mois');
    expect(out).toContain('Chantier 25 %');
    expect(out).toContain('10 mois');
    await expect(
      tool('financer_grand_projet').run({ type: 'universite', montant: 3000 }),
    ).rejects.toThrow(/montant doit valoir/);
    await expect(
      tool('financer_grand_projet').run({ type: 'aeroport', montant: 4000 }),
    ).rejects.toThrow(/n’est pas lancé/);
  });

  it('retirer_grand_projet transmet la case et relaie les refus', async () => {
    const { tool, region } = setup();
    const out = String(await tool('retirer_grand_projet').run({ slot: 6 }));
    expect(out).toBe('projet retiré de 6');
    expect(region.remove).toHaveBeenCalledWith(6);
    region.remove.mockRejectedValueOnce(new Error('a déjà reçu des versements'));
    await expect(tool('retirer_grand_projet').run({ slot: 6 })).rejects.toThrow(/versements/);
    await expect(tool('retirer_grand_projet').run({ slot: 16 })).rejects.toThrow(ToolError);
  });
});
