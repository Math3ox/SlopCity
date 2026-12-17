import { type Plugin, defineConfig } from 'vite';

/** Ce qu'on lit de la requête Node (le projet n'embarque pas les types de Node). */
interface NodeRequest {
  method?: string;
  headers: Record<string, string | string[] | undefined>;
  on(event: 'data', cb: (chunk: Uint8Array) => void): void;
  on(event: 'end', cb: () => void): void;
}

/**
 * Relais MCP du serveur de dev (même rôle que src-tauri/mcp dans l'exe) : un client MCP
 * envoie ses messages JSON-RPC en POST sur http://localhost:5173/mcp, la page ouverte du jeu
 * y répond (src/ai/). Sert à tester l'IA sans fabriquer l'exe.
 */
function mcpRelay(): Plugin {
  return {
    name: 'slopcity-mcp',
    apply: 'serve',
    configureServer(server) {
      const waiting = new Map<number, (answer: string) => void>();
      let next = 1;
      server.ws.on('slopcity:ia-reponse', (d: { id: number; message: string }) => {
        waiting.get(d.id)?.(d.message);
        waiting.delete(d.id);
      });
      server.middlewares.use('/mcp', (incoming, res) => {
        const req = incoming as unknown as NodeRequest;
        const origin = String(req.headers.origin ?? '');
        if (origin && !/^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin)) {
          res.statusCode = 403;
          res.end('Origine refusée');
          return;
        }
        if (req.method !== 'POST') {
          res.statusCode = 405;
          res.setHeader('Allow', 'POST');
          res.end();
          return;
        }
        const chunks: Uint8Array[] = [];
        req.on('data', (c) => chunks.push(c));
        req.on('end', () => {
          const bytes = new Uint8Array(chunks.reduce((n, c) => n + c.length, 0));
          let at = 0;
          for (const c of chunks) {
            bytes.set(c, at);
            at += c.length;
          }
          const body = new TextDecoder().decode(bytes);
          let msg: { id?: unknown; method?: unknown };
          try {
            msg = JSON.parse(body) as typeof msg;
          } catch {
            res.statusCode = 400;
            res.end();
            return;
          }
          if (msg.id === undefined || msg.id === null || typeof msg.method !== 'string') {
            server.ws.send('slopcity:ia-message', { id: 0, message: body });
            res.statusCode = 202;
            res.end();
            return;
          }
          const id = next++;
          const timer = setTimeout(() => {
            waiting.delete(id);
            res.setHeader('Content-Type', 'application/json');
            res.end(
              JSON.stringify({
                jsonrpc: '2.0',
                id: msg.id,
                error: { code: -32001, message: 'Aucune page du jeu ouverte ne répond.' },
              }),
            );
          }, 170_000);
          waiting.set(id, (answer) => {
            clearTimeout(timer);
            res.setHeader('Content-Type', 'application/json');
            res.end(answer);
          });
          server.ws.send('slopcity:ia-message', { id, message: body });
        });
      });
    },
  };
}

export default defineConfig({
  plugins: [mcpRelay()],
  worker: {
    format: 'es',
  },
  build: {
    target: 'es2022',
  },
});
