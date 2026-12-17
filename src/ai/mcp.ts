/**
 * Serveur MCP (Model Context Protocol) de SlopCity, côté page : reçoit les messages JSON-RPC
 * que le relais (src-tauri/mcp) ou le serveur de dev (vite.config.ts) lui passent, et y répond.
 * Seuls les outils sont proposés (pas de ressources ni de prompts).
 */

/** Versions du protocole comprises, de la plus récente à la plus ancienne. */
export const PROTOCOL_VERSIONS = ['2025-11-25', '2025-06-18', '2025-03-26', '2024-11-05'];

export interface ToolImage {
  /** PNG en base64, sans préfixe data:. */
  data: string;
  mimeType: string;
}

/** Ce qu'un outil renvoie : du texte, une image ou les deux. */
export type ToolOutput = string | { text: string; image?: ToolImage };

/** Erreur à montrer telle quelle à l'IA (argument manquant, action refusée…). */
export class ToolError extends Error {}

export interface McpTool {
  name: string;
  title: string;
  description: string;
  inputSchema: { type: 'object'; properties: Record<string, unknown>; required?: string[] };
  /** L'outil ne change rien à la partie. */
  readOnly?: boolean;
  run(args: Record<string, unknown>): Promise<ToolOutput>;
}

export interface McpServerInfo {
  name: string;
  version: string;
  instructions: string;
}

interface RpcMessage {
  jsonrpc?: string;
  id?: string | number | null;
  method?: string;
  params?: Record<string, unknown>;
}

function reply(id: RpcMessage['id'], result: unknown): string {
  return JSON.stringify({ jsonrpc: '2.0', id, result });
}

function fail(id: RpcMessage['id'], code: number, message: string): string {
  return JSON.stringify({ jsonrpc: '2.0', id: id ?? null, error: { code, message } });
}

function content(out: ToolOutput): unknown[] {
  if (typeof out === 'string') return [{ type: 'text', text: out }];
  const parts: unknown[] = [{ type: 'text', text: out.text }];
  if (out.image) parts.push({ type: 'image', ...out.image });
  return parts;
}

/**
 * Traite un message reçu. Renvoie la réponse JSON à envoyer, ou null pour une notification.
 * Ne lève jamais : toute erreur devient une réponse d'erreur.
 */
export async function handleMcpMessage(
  raw: string,
  tools: readonly McpTool[],
  info: McpServerInfo,
): Promise<string | null> {
  let msg: RpcMessage;
  try {
    msg = JSON.parse(raw) as RpcMessage;
  } catch {
    return fail(null, -32700, 'JSON illisible');
  }
  if (typeof msg !== 'object' || msg === null || typeof msg.method !== 'string') {
    // Réponse à une requête que nous n'avons pas faite : rien à dire.
    return null;
  }
  const isRequest = msg.id !== undefined && msg.id !== null;
  if (!isRequest) return null;
  const { id } = msg;
  const params = msg.params ?? {};
  switch (msg.method) {
    case 'initialize': {
      const asked = typeof params.protocolVersion === 'string' ? params.protocolVersion : '';
      return reply(id, {
        protocolVersion: PROTOCOL_VERSIONS.includes(asked) ? asked : PROTOCOL_VERSIONS[0],
        capabilities: { tools: { listChanged: false } },
        serverInfo: { name: info.name, title: 'SlopCity', version: info.version },
        instructions: info.instructions,
      });
    }
    case 'ping':
      return reply(id, {});
    case 'tools/list':
      return reply(id, {
        tools: tools.map((t) => ({
          name: t.name,
          title: t.title,
          description: t.description,
          inputSchema: t.inputSchema,
          annotations: {
            title: t.title,
            readOnlyHint: Boolean(t.readOnly),
            destructiveHint: false,
            openWorldHint: false,
          },
        })),
      });
    case 'tools/call': {
      const tool = tools.find((t) => t.name === params.name);
      if (!tool) return fail(id, -32602, `Outil inconnu : ${String(params.name)}`);
      const args =
        typeof params.arguments === 'object' && params.arguments !== null
          ? (params.arguments as Record<string, unknown>)
          : {};
      try {
        const out = await tool.run(args);
        return reply(id, { content: content(out), isError: false });
      } catch (e) {
        const text = e instanceof ToolError ? e.message : `Erreur interne : ${String(e)}`;
        return reply(id, { content: [{ type: 'text', text }], isError: true });
      }
    }
    default:
      return fail(id, -32601, `Méthode non prise en charge : ${msg.method}`);
  }
}

/** Lit un entier obligatoire (ou facultatif avec `fallback`) dans les arguments d'un outil. */
export function intArg(
  args: Record<string, unknown>,
  key: string,
  min: number,
  max: number,
  fallback?: number,
): number {
  const v = args[key];
  if (v === undefined || v === null) {
    if (fallback !== undefined) return fallback;
    throw new ToolError(`Argument manquant : ${key}`);
  }
  const n = typeof v === 'string' ? Number(v) : v;
  if (typeof n !== 'number' || !Number.isFinite(n))
    throw new ToolError(`${key} doit être un nombre`);
  const r = Math.round(n);
  if (r < min || r > max) throw new ToolError(`${key} doit être entre ${min} et ${max}`);
  return r;
}

/** Lit un choix parmi une liste de mots. */
export function choiceArg<T extends string>(
  args: Record<string, unknown>,
  key: string,
  choices: readonly T[],
  fallback?: T,
): T {
  const v = args[key];
  if (v === undefined || v === null) {
    if (fallback !== undefined) return fallback;
    throw new ToolError(`Argument manquant : ${key} (${choices.join(', ')})`);
  }
  const found = choices.find((c) => c === v);
  if (!found) throw new ToolError(`${key} doit valoir : ${choices.join(', ')}`);
  return found;
}
