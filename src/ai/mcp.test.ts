import { describe, expect, it } from 'vitest';
import { RoadType } from '../shared/traffic';
import { Structure, encodeStructure } from '../shared/utilities';
import { Terrain } from '../shared/world';
import { Zone } from '../shared/zones';
import { type MapLayers, renderMap } from './map';
import { type McpTool, PROTOCOL_VERSIONS, ToolError, handleMcpMessage, intArg } from './mcp';

const info = { name: 'slopcity', version: '1', instructions: 'Consignes' };

const echo: McpTool = {
  name: 'echo',
  title: 'Écho',
  description: 'Renvoie le texte',
  inputSchema: { type: 'object', properties: { texte: { type: 'string' } } },
  readOnly: true,
  run: async (args) => {
    if (!args.texte) throw new ToolError('texte manquant');
    return String(args.texte);
  },
};

async function call(msg: object): Promise<Record<string, unknown>> {
  const out = await handleMcpMessage(JSON.stringify(msg), [echo], info);
  return JSON.parse(out ?? 'null') as Record<string, unknown>;
}

describe('serveur MCP', () => {
  it('se présente et reprend la version du client si elle est connue', async () => {
    const r = await call({
      jsonrpc: '2.0',
      id: 1,
      method: 'initialize',
      params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 't' } },
    });
    const result = r.result as { protocolVersion: string; instructions: string };
    expect(result.protocolVersion).toBe('2025-06-18');
    expect(result.instructions).toBe('Consignes');
    const other = await call({
      jsonrpc: '2.0',
      id: 2,
      method: 'initialize',
      params: { protocolVersion: '1999-01-01' },
    });
    expect((other.result as { protocolVersion: string }).protocolVersion).toBe(
      PROTOCOL_VERSIONS[0],
    );
  });

  it('ne répond pas aux notifications', async () => {
    const out = await handleMcpMessage(
      JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }),
      [echo],
      info,
    );
    expect(out).toBeNull();
  });

  it('liste et appelle les outils', async () => {
    const list = await call({ jsonrpc: '2.0', id: 3, method: 'tools/list' });
    const tools = (list.result as { tools: { name: string; annotations: object }[] }).tools;
    expect(tools.map((t) => t.name)).toEqual(['echo']);
    expect(tools[0]?.annotations).toMatchObject({ readOnlyHint: true });
    const r = await call({
      jsonrpc: '2.0',
      id: 4,
      method: 'tools/call',
      params: { name: 'echo', arguments: { texte: 'bonjour' } },
    });
    expect(r.result).toEqual({ content: [{ type: 'text', text: 'bonjour' }], isError: false });
  });

  it('renvoie les refus comme résultat en erreur, et les outils inconnus comme erreur', async () => {
    const r = await call({
      jsonrpc: '2.0',
      id: 5,
      method: 'tools/call',
      params: { name: 'echo', arguments: {} },
    });
    expect(r.result).toEqual({
      content: [{ type: 'text', text: 'texte manquant' }],
      isError: true,
    });
    const unknown = await call({
      jsonrpc: '2.0',
      id: 6,
      method: 'tools/call',
      params: { name: 'voler' },
    });
    expect((unknown.error as { code: number }).code).toBe(-32602);
    const method = await call({ jsonrpc: '2.0', id: 7, method: 'resources/list' });
    expect((method.error as { code: number }).code).toBe(-32601);
  });

  it('vérifie les nombres', () => {
    expect(intArg({ x: '12' }, 'x', 0, 127)).toBe(12);
    expect(intArg({}, 'x', 0, 127, 5)).toBe(5);
    expect(() => intArg({ x: 200 }, 'x', 0, 127)).toThrow(ToolError);
    expect(() => intArg({ x: 'a' }, 'x', 0, 127)).toThrow(ToolError);
  });
});

describe('carte en texte', () => {
  it('dessine terrain, voies, zones et bâtiments avec les coordonnées', () => {
    const size = 12;
    const grid = () => new Uint8Array(size * size);
    const l: MapLayers = {
      terrain: grid(),
      roads: grid(),
      trees: grid(),
      zones: grid(),
      nets: grid(),
      structures: grid(),
      buildings: grid(),
      services: grid(),
      landValue: grid(),
      crime: grid(),
      pollution: grid(),
      traffic: grid(),
      ruins: grid(),
      fires: [],
    };
    const at = (x: number, y: number) => y * size + x;
    l.terrain[at(0, 0)] = Terrain.Water;
    l.roads[at(1, 0)] = RoadType.Street;
    l.zones[at(2, 0)] = Zone.Residential;
    l.zones[at(3, 0)] = Zone.Industrial;
    l.buildings[at(3, 0)] = 2;
    l.structures[at(4, 0)] = encodeStructure(Structure.CoalPlant, 0, 0);
    l.trees[at(5, 0)] = 3;
    l.landValue[at(1, 1)] = 255;
    const map = renderMap(l, { x: 0, y: 0, w: 12, h: 2 }, 'carte', size);
    const lines = map.split('\n');
    expect(lines[2]).toBe('    012345678901');
    expect(lines[3]).toBe('  0 ~=rIK,......');
    const value = renderMap(l, { x: 0, y: 1, w: 3, h: 1 }, 'valeur', size).split('\n');
    expect(value[3]).toBe('  1 .9.');
  });
});
