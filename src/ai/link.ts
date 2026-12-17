/**
 * Branche la page sur le relais MCP : dans l'exe, le relais Rust (src-tauri/mcp) passe chaque
 * message par l'évènement « ia-message » et reprend la réponse par la commande ia_reponse ;
 * avec `npm run dev`, le serveur de Vite fait la même chose sur http://localhost:5173/mcp.
 * Renvoie l'adresse MCP à donner à l'IA, ou null si aucun relais n'est là.
 */
export async function connectAi(
  handle: (message: string) => Promise<string | null>,
): Promise<string | null> {
  if ('__TAURI_INTERNALS__' in window) {
    const [{ listen }, { invoke }] = await Promise.all([
      import('@tauri-apps/api/event'),
      import('@tauri-apps/api/core'),
    ]);
    await listen<{ id: number; message: string }>('ia-message', async (e) => {
      const { id, message } = e.payload;
      const answer = await handle(message);
      if (id && answer !== null) await invoke('ia_reponse', { id, message: answer });
    });
    return invoke<string | null>('ia_prete');
  }
  const hot = import.meta.hot;
  if (hot) {
    hot.on('slopcity:ia-message', async ({ id, message }: { id: number; message: string }) => {
      const answer = await handle(message);
      if (id && answer !== null) hot.send('slopcity:ia-reponse', { id, message: answer });
    });
    return `${location.origin}/mcp`;
  }
  return null;
}
