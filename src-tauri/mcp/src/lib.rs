//! Relais MCP de SlopCity : laisse une IA (Claude ou tout client MCP) piloter la partie en cours.
//!
//! Le jeu entier (simulation et affichage) vit dans la vue web : ce relais ne connaît aucune
//! règle. Il écoute sur `http://127.0.0.1:47800/mcp` (transport « Streamable HTTP » de MCP,
//! réponses JSON sans flux SSE), passe chaque message JSON-RPC à la page et renvoie sa réponse.
//! Les outils eux-mêmes sont écrits en TypeScript (`src/ai/`).
//!
//! Pour les clients qui ne parlent qu'en stdio (Claude Desktop), `SlopCity.exe --mcp` lance
//! [`pont_stdio`] : une ligne JSON lue sur l'entrée standard devient une requête au relais,
//! sa réponse est écrite sur la sortie standard. Si le jeu n'est pas ouvert, le pont le lance.
//!
//! Sécurité : on n'écoute que la boucle locale et on refuse les requêtes venues d'une page web
//! d'un autre site (en-tête `Origin`), comme le demande la spécification MCP.

use serde_json::{json, Value};
use std::collections::HashMap;
use std::io::{self, BufRead, Read, Write};
use std::net::TcpStream;
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::mpsc;
use std::sync::{Arc, Mutex};
use std::thread;
use std::time::{Duration, Instant};
use tiny_http::{Header, Method, Request, Response, Server};

pub const PORT_PAR_DEFAUT: u16 = 47800;

/// Délai laissé à la page pour répondre (l'outil « attendre » fait passer jusqu'à un an de jeu).
pub const DELAI_REPONSE: Duration = Duration::from_secs(170);

/// Taille maximale d'un message reçu.
const CORPS_MAX: u64 = 1 << 20;

/// Port d'écoute : variable d'environnement `SLOPCITY_MCP_PORT`, sinon 47800.
pub fn port() -> u16 {
    std::env::var("SLOPCITY_MCP_PORT")
        .ok()
        .and_then(|p| p.parse().ok())
        .unwrap_or(PORT_PAR_DEFAUT)
}

/// Fonction qui remet un message à la page : (numéro de la requête, message JSON-RPC).
pub type Livreur = Box<dyn Fn(u64, &str) + Send + Sync>;

struct Attente {
    message: String,
    reponse: mpsc::Sender<String>,
}

pub struct Relais {
    attente: Mutex<HashMap<u64, Attente>>,
    suivant: AtomicU64,
    pret: AtomicBool,
    livrer: Livreur,
    port: u16,
}

impl Relais {
    /// Ouvre le port et sert les requêtes dans un fil à part. `port` 0 = port libre au hasard.
    pub fn demarrer(port: u16, livrer: Livreur) -> io::Result<Arc<Relais>> {
        let server = Server::http(("127.0.0.1", port)).map_err(io::Error::other)?;
        let port = server.server_addr().to_ip().map_or(port, |a| a.port());
        let relais = Arc::new(Relais {
            attente: Mutex::new(HashMap::new()),
            suivant: AtomicU64::new(1),
            pret: AtomicBool::new(false),
            livrer,
            port,
        });
        let r = relais.clone();
        thread::Builder::new()
            .name("relais-mcp".into())
            .spawn(move || {
                for req in server.incoming_requests() {
                    let r = r.clone();
                    // Un fil par requête : « attendre » ne doit pas bloquer un « ping ».
                    thread::spawn(move || r.servir(req));
                }
            })?;
        Ok(relais)
    }

    pub fn port(&self) -> u16 {
        self.port
    }

    /// La page écoute (premier chargement ou rechargement après « Charger ») : on lui
    /// renvoie les messages restés sans réponse.
    pub fn page_prete(&self) {
        self.pret.store(true, Ordering::SeqCst);
        let attente = self.attente.lock().unwrap();
        for (id, a) in attente.iter() {
            (self.livrer)(*id, &a.message);
        }
    }

    /// Réponse de la page au message `id`.
    pub fn repondre(&self, id: u64, reponse: String) {
        if let Some(a) = self.attente.lock().unwrap().remove(&id) {
            let _ = a.reponse.send(reponse);
        }
    }

    /// Passe un message à la page et attend sa réponse.
    fn transmettre(&self, message: String, delai: Duration) -> Option<String> {
        let id = self.suivant.fetch_add(1, Ordering::SeqCst);
        let (tx, rx) = mpsc::channel();
        {
            let mut attente = self.attente.lock().unwrap();
            if self.pret.load(Ordering::SeqCst) {
                (self.livrer)(id, &message);
            }
            attente.insert(
                id,
                Attente {
                    message,
                    reponse: tx,
                },
            );
        }
        let rep = rx.recv_timeout(delai).ok();
        self.attente.lock().unwrap().remove(&id);
        rep
    }

    fn servir(&self, mut req: Request) {
        let json = Header::from_bytes("Content-Type", "application/json").unwrap();
        if !origine_locale(&req) {
            let _ = req.respond(Response::from_string("Origine refusée").with_status_code(403));
            return;
        }
        if req.url().split('?').next() != Some("/mcp") {
            let _ = req.respond(Response::from_string("Adresse : /mcp").with_status_code(404));
            return;
        }
        if *req.method() != Method::Post {
            // Pas de flux SSE : tout passe par des POST qui reçoivent leur réponse en JSON.
            let allow = Header::from_bytes("Allow", "POST").unwrap();
            let _ = req.respond(Response::empty(405).with_header(allow));
            return;
        }
        let mut corps = String::new();
        if req
            .as_reader()
            .take(CORPS_MAX)
            .read_to_string(&mut corps)
            .is_err()
        {
            let _ = req.respond(Response::empty(400));
            return;
        }
        let message: Value = match serde_json::from_str(&corps) {
            Ok(v) => v,
            Err(_) => {
                let e = erreur(Value::Null, -32700, "JSON illisible");
                let _ = req.respond(
                    Response::from_string(e)
                        .with_status_code(400)
                        .with_header(json),
                );
                return;
            }
        };
        let id = message.get("id").cloned();
        let est_requete = message.get("method").is_some() && id.is_some();
        if !est_requete {
            // Notification (« initialized »…) ou réponse : rien à renvoyer.
            if message.get("method").is_some() {
                self.transmettre_sans_reponse(corps);
            }
            let _ = req.respond(Response::empty(202));
            return;
        }
        let rep = self.transmettre(corps, DELAI_REPONSE).unwrap_or_else(|| {
            erreur(
                id.unwrap_or(Value::Null),
                -32001,
                "SlopCity ne répond pas : le jeu est-il ouvert sur une ville ?",
            )
        });
        let _ = req.respond(Response::from_string(rep).with_header(json));
    }

    /// Notification : remise à la page sans attendre (perdue si la page n'écoute pas).
    fn transmettre_sans_reponse(&self, message: String) {
        if self.pret.load(Ordering::SeqCst) {
            (self.livrer)(0, &message);
        }
    }
}

fn erreur(id: Value, code: i64, texte: &str) -> String {
    json!({"jsonrpc": "2.0", "id": id, "error": {"code": code, "message": texte}}).to_string()
}

/// Pas d'en-tête Origin (client en ligne de commande) ou page servie par la machine elle-même.
fn origine_locale(req: &Request) -> bool {
    req.headers()
        .iter()
        .find(|h| h.field.equiv("Origin"))
        .is_none_or(|h| {
            let o = h.value.as_str();
            [
                "http://localhost",
                "https://localhost",
                "http://127.0.0.1",
                "https://127.0.0.1",
                "http://[::1]",
                "tauri://localhost",
                "http://tauri.localhost",
                "https://tauri.localhost",
            ]
            .iter()
            .any(|p| o == *p || o.starts_with(&format!("{p}:")))
        })
}

/// Envoie un message au relais et renvoie le corps de la réponse (vide pour une notification).
pub fn poster(port: u16, message: &str, delai: Duration) -> io::Result<String> {
    let mut s = TcpStream::connect(("127.0.0.1", port))?;
    s.set_read_timeout(Some(delai))?;
    write!(
        s,
        "POST /mcp HTTP/1.1\r\nHost: 127.0.0.1:{port}\r\nContent-Type: application/json\r\n\
         Accept: application/json, text/event-stream\r\nContent-Length: {}\r\n\
         Connection: close\r\n\r\n{message}",
        message.len()
    )?;
    let mut brut = Vec::new();
    s.read_to_end(&mut brut)?;
    let texte = String::from_utf8_lossy(&brut);
    let (entete, corps) = texte
        .split_once("\r\n\r\n")
        .ok_or_else(|| io::Error::other("réponse HTTP incomplète"))?;
    if entete
        .to_ascii_lowercase()
        .contains("transfer-encoding: chunked")
    {
        return Ok(dechunker(corps));
    }
    Ok(corps.to_string())
}

fn dechunker(mut corps: &str) -> String {
    let mut out = String::new();
    while let Some((taille, reste)) = corps.split_once("\r\n") {
        let n = usize::from_str_radix(taille.trim(), 16).unwrap_or(0);
        if n == 0 || reste.len() < n {
            break;
        }
        out.push_str(&reste[..n]);
        corps = reste[n..].trim_start_matches("\r\n");
    }
    out
}

/// Pont stdio ↔ relais pour les clients MCP qui lancent un programme (Claude Desktop…).
/// `lancer_jeu` est appelé une fois si le jeu n'est pas ouvert.
pub fn pont_stdio(port: u16, lancer_jeu: impl Fn() + Send + Sync + 'static) -> io::Result<()> {
    let lancer_jeu = Arc::new(lancer_jeu);
    let lance = Arc::new(AtomicBool::new(false));
    let sortie = Arc::new(Mutex::new(io::stdout()));
    let mut fils = Vec::new();
    for ligne in io::stdin().lock().lines() {
        let ligne = ligne?;
        if ligne.trim().is_empty() {
            continue;
        }
        let (lancer_jeu, lance, sortie) = (lancer_jeu.clone(), lance.clone(), sortie.clone());
        fils.push(thread::spawn(move || {
            let rep = envoyer_en_relancant(port, &ligne, &lance, &*lancer_jeu);
            let rep = match rep {
                Ok(r) => r,
                Err(e) => match serde_json::from_str::<Value>(&ligne)
                    .ok()
                    .and_then(|v| v.get("id").cloned())
                {
                    Some(id) => erreur(id, -32001, &format!("SlopCity injoignable : {e}")),
                    None => String::new(),
                },
            };
            let rep = rep.trim();
            if !rep.is_empty() {
                let mut out = sortie.lock().unwrap();
                let _ = writeln!(out, "{rep}");
                let _ = out.flush();
            }
        }));
        fils.retain(|f| !f.is_finished());
    }
    for f in fils {
        let _ = f.join();
    }
    Ok(())
}

fn envoyer_en_relancant(
    port: u16,
    message: &str,
    lance: &AtomicBool,
    lancer_jeu: &(dyn Fn() + Send + Sync),
) -> io::Result<String> {
    let debut = Instant::now();
    loop {
        match poster(port, message, DELAI_REPONSE + Duration::from_secs(5)) {
            Err(e) if e.kind() == io::ErrorKind::ConnectionRefused => {
                if !lance.swap(true, Ordering::SeqCst) {
                    lancer_jeu();
                }
                if debut.elapsed() > Duration::from_secs(90) {
                    return Err(e);
                }
                thread::sleep(Duration::from_millis(500));
            }
            r => return r,
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Relais sur un port libre, avec une fausse page qui répond par `repondre`.
    fn relais_avec_page(
        repondre: impl Fn(&str) -> String + Send + 'static,
        prete: bool,
    ) -> Arc<Relais> {
        let (tx, rx) = mpsc::channel::<(u64, String)>();
        let tx = Mutex::new(tx);
        let relais = Relais::demarrer(
            0,
            Box::new(move |id, m| {
                let _ = tx.lock().unwrap().send((id, m.to_string()));
            }),
        )
        .unwrap();
        let r = relais.clone();
        thread::spawn(move || {
            for (id, m) in rx {
                if id != 0 {
                    r.repondre(id, repondre(&m));
                }
            }
        });
        if prete {
            relais.page_prete();
        }
        relais
    }

    fn echo(m: &str) -> String {
        let v: Value = serde_json::from_str(m).unwrap();
        json!({"jsonrpc": "2.0", "id": v["id"], "result": {"vu": v["method"]}}).to_string()
    }

    #[test]
    fn passe_la_requete_a_la_page_et_renvoie_sa_reponse() {
        let r = relais_avec_page(echo, true);
        let rep = poster(
            r.port(),
            r#"{"jsonrpc":"2.0","id":7,"method":"tools/list"}"#,
            Duration::from_secs(5),
        )
        .unwrap();
        let v: Value = serde_json::from_str(&rep).unwrap();
        assert_eq!(v["id"], 7);
        assert_eq!(v["result"]["vu"], "tools/list");
    }

    #[test]
    fn notification_sans_reponse() {
        let r = relais_avec_page(echo, true);
        let rep = poster(
            r.port(),
            r#"{"jsonrpc":"2.0","method":"notifications/initialized"}"#,
            Duration::from_secs(5),
        )
        .unwrap();
        assert_eq!(rep, "");
    }

    #[test]
    fn attend_que_la_page_soit_prete() {
        let r = relais_avec_page(echo, false);
        let port = r.port();
        let envoi = thread::spawn(move || {
            poster(
                port,
                r#"{"jsonrpc":"2.0","id":"a","method":"ping"}"#,
                Duration::from_secs(5),
            )
        });
        thread::sleep(Duration::from_millis(200));
        r.page_prete();
        let v: Value = serde_json::from_str(&envoi.join().unwrap().unwrap()).unwrap();
        assert_eq!(v["id"], "a");
    }

    #[test]
    fn json_illisible() {
        let r = relais_avec_page(echo, true);
        let rep = poster(r.port(), "{pas du json", Duration::from_secs(5)).unwrap();
        let v: Value = serde_json::from_str(&rep).unwrap();
        assert_eq!(v["error"]["code"], -32700);
    }

    #[test]
    fn refuse_une_page_web_d_un_autre_site() {
        let r = relais_avec_page(echo, true);
        let mut s = TcpStream::connect(("127.0.0.1", r.port())).unwrap();
        let corps = r#"{"jsonrpc":"2.0","id":1,"method":"ping"}"#;
        write!(
            s,
            "POST /mcp HTTP/1.1\r\nHost: x\r\nOrigin: https://mechant.example\r\n\
             Content-Length: {}\r\nConnection: close\r\n\r\n{corps}",
            corps.len()
        )
        .unwrap();
        let mut rep = String::new();
        s.read_to_string(&mut rep).unwrap();
        assert!(rep.starts_with("HTTP/1.1 403"), "{rep}");
    }

    #[test]
    fn dechunke() {
        assert_eq!(dechunker("3\r\nabc\r\n2\r\nde\r\n0\r\n\r\n"), "abcde");
    }
}
