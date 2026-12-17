// Pas de fenêtre de console derrière le jeu sous Windows (sauf en développement).
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

//! Sauvegardes de l'exe : un vrai fichier par emplacement, rangé dans
//! %APPDATA%\SlopCity\Sauvegardes (Windows). Ce dossier n'appartient ni à la vue web
//! ni à l'installateur : il reste quand on met le jeu à jour, et même quand on le
//! désinstalle (l'option « supprimer les données » de l'installateur vise un autre dossier).

use slopcity_mcp::Relais;
use std::fs;
use std::path::PathBuf;
use std::sync::Arc;
use tauri::{AppHandle, Emitter, Manager};

type Res<T> = Result<T, String>;

fn err(e: impl std::fmt::Display) -> String {
    e.to_string()
}

/// Dossier des sauvegardes, créé au besoin.
fn save_dir(app: &AppHandle) -> Res<PathBuf> {
    let dir = app
        .path()
        .data_dir()
        .map_err(err)?
        .join("SlopCity")
        .join("Sauvegardes");
    fs::create_dir_all(&dir).map_err(err)?;
    Ok(dir)
}

/// Nom d'emplacement sûr : lettres, chiffres et tirets seulement (pas de chemin).
fn checked(name: &str) -> Res<&str> {
    let ok = !name.is_empty()
        && name.len() <= 40
        && name.chars().all(|c| c.is_ascii_alphanumeric() || c == '-');
    if ok {
        Ok(name)
    } else {
        Err(format!("Nom d'emplacement refusé : {name}"))
    }
}

fn slot_path(app: &AppHandle, slot: &str) -> Res<PathBuf> {
    Ok(save_dir(app)?.join(format!("{}.slopcity", checked(slot)?)))
}

/// Écrit sans jamais laisser un fichier à moitié écrit : fichier temporaire puis
/// renommage. L'ancienne version est gardée à côté en `.bak`.
fn write_safely(path: &PathBuf, text: &str) -> Res<()> {
    let tmp = path.with_extension("slopcity.tmp");
    fs::write(&tmp, text).map_err(err)?;
    if path.exists() {
        fs::copy(path, path.with_extension("slopcity.bak")).map_err(err)?;
    }
    fs::rename(&tmp, path).map_err(err)
}

#[tauri::command]
fn lire_sauvegarde(app: AppHandle, slot: String) -> Res<Option<String>> {
    let path = slot_path(&app, &slot)?;
    if !path.exists() {
        return Ok(None);
    }
    fs::read_to_string(path).map(Some).map_err(err)
}

#[tauri::command]
fn ecrire_sauvegarde(app: AppHandle, slot: String, texte: String) -> Res<()> {
    write_safely(&slot_path(&app, &slot)?, &texte)
}

/// « Supprimer » met le fichier de côté en `.bak` plutôt que de l'effacer.
#[tauri::command]
fn supprimer_sauvegarde(app: AppHandle, slot: String) -> Res<()> {
    let path = slot_path(&app, &slot)?;
    if path.exists() {
        fs::rename(&path, path.with_extension("slopcity.bak")).map_err(err)?;
    }
    Ok(())
}

#[tauri::command]
fn dossier_sauvegardes(app: AppHandle) -> Res<String> {
    Ok(save_dir(&app)?.display().to_string())
}

/// Copie une sauvegarde dans le dossier Téléchargements et renvoie le chemin du fichier.
#[tauri::command]
fn exporter_sauvegarde(app: AppHandle, nom: String, texte: String) -> Res<String> {
    let safe: String = nom
        .chars()
        .map(|c| {
            if c.is_ascii_alphanumeric() || "-_.".contains(c) {
                c
            } else {
                '_'
            }
        })
        .collect();
    let dir = match app
        .path()
        .download_dir()
        .or_else(|_| app.path().document_dir())
    {
        Ok(dir) => dir,
        Err(_) => save_dir(&app)?,
    };
    let path = dir.join(safe);
    write_safely(&path, &texte)?;
    Ok(path.display().to_string())
}

/// Réponse de la page à un message MCP transmis par le relais.
#[tauri::command]
fn ia_reponse(relais: tauri::State<'_, Option<Arc<Relais>>>, id: u64, message: String) {
    if let Some(r) = relais.inner() {
        r.repondre(id, message);
    }
}

/// La page écoute les messages MCP. Renvoie l'adresse du relais (null s'il n'a pas pu ouvrir son port).
#[tauri::command]
fn ia_prete(relais: tauri::State<'_, Option<Arc<Relais>>>) -> Option<String> {
    relais.inner().as_ref().map(|r| {
        r.page_prete();
        format!("http://127.0.0.1:{}/mcp", r.port())
    })
}

fn main() {
    // `SlopCity.exe --mcp` : pont stdio pour les clients MCP qui lancent un programme
    // (Claude Desktop). Il relaie vers le jeu ouvert, ou l'ouvre s'il ne l'est pas.
    if std::env::args().any(|a| a == "--mcp") {
        let _ = slopcity_mcp::pont_stdio(slopcity_mcp::port(), || {
            if let Ok(exe) = std::env::current_exe() {
                let _ = std::process::Command::new(exe).spawn();
            }
        });
        return;
    }
    tauri::Builder::default()
        .setup(|app| {
            // Relais MCP sur 127.0.0.1 : chaque message est remis à la page, qui répond par ia_reponse.
            let handle = app.handle().clone();
            let relais = Relais::demarrer(
                slopcity_mcp::port(),
                Box::new(move |id, message| {
                    let _ = handle.emit(
                        "ia-message",
                        serde_json::json!({ "id": id, "message": message }),
                    );
                }),
            )
            // Port déjà pris (deuxième fenêtre du jeu…) : on joue sans relais.
            .ok();
            app.manage(relais);
            Ok(())
        })
        .plugin(tauri_plugin_updater::Builder::new().build())
        .plugin(tauri_plugin_process::init())
        .invoke_handler(tauri::generate_handler![
            lire_sauvegarde,
            ecrire_sauvegarde,
            supprimer_sauvegarde,
            dossier_sauvegardes,
            exporter_sauvegarde,
            ia_reponse,
            ia_prete
        ])
        .run(tauri::generate_context!())
        .expect("SlopCity n'a pas pu démarrer");
}
