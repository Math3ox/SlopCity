// Pas de fenêtre de console derrière le jeu sous Windows (sauf en développement).
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

fn main() {
    tauri::Builder::default()
        .run(tauri::generate_context!())
        .expect("SlopCity n'a pas pu démarrer");
}
