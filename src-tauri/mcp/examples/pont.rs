//! Pont stdio seul, pour tester sans l'exe : `SLOPCITY_MCP_PORT=5173 cargo run --example pont`
//! relie un client MCP en stdio au serveur de dev (`npm run dev`).
fn main() {
    let _ = slopcity_mcp::pont_stdio(slopcity_mcp::port(), || {
        eprintln!("Le jeu n'est pas ouvert.");
    });
}
