use std::time::Duration;
use tauri::{AppHandle, State};
use tauri_plugin_updater::{Update, UpdaterExt};
use tokio::sync::Mutex;

#[derive(Default)]
pub struct PendingUpdate(Mutex<Option<(Update, Vec<u8>)>>);

#[tauri::command]
pub async fn prepare_desktop_update(
    app: AppHandle,
    state: State<'_, PendingUpdate>,
    version: String,
) -> Result<Option<String>, String> {
    let candidate = version
        .parse::<semver::Version>()
        .map_err(|_| "Invalid update version")?;
    if candidate <= app.package_info().version {
        return Ok(None);
    }
    let mut pending = state.0.lock().await;
    if let Some((update, _)) = pending.as_ref() {
        return Ok(Some(update.version.clone()));
    }
    let base =
        format!("https://github.com/VEZY/DraftMatter/releases/download/server-v{candidate}/");
    let endpoint = format!("{base}desktop-update.json")
        .parse()
        .map_err(|_| "Invalid release endpoint")?;
    let updater = app
        .updater_builder()
        .endpoints(vec![endpoint])
        .map_err(|e| e.to_string())?
        .timeout(Duration::from_secs(180))
        .build()
        .map_err(|e| e.to_string())?;
    let Some(update) = updater.check().await.map_err(|e| e.to_string())? else {
        return Ok(None);
    };
    if update.version != candidate.to_string() || !update.download_url.as_str().starts_with(&base) {
        return Err("Update does not match the requested release".into());
    }
    let bytes = update
        .download(|_, _| {}, || {})
        .await
        .map_err(|e| e.to_string())?;
    *pending = Some((update, bytes));
    Ok(Some(candidate.to_string()))
}

#[tauri::command]
pub async fn install_desktop_update(
    app: AppHandle,
    state: State<'_, PendingUpdate>,
) -> Result<(), String> {
    let pending = state.0.lock().await;
    let (update, bytes) = pending.as_ref().ok_or("Download an update first")?;
    update.install(bytes).map_err(|e| e.to_string())?;
    app.restart()
}
