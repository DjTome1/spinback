mod charts;
mod clock;
mod commands;
mod created;
mod hid;
mod keyboards;
mod library;
mod mirror;
mod mods;
mod net;
mod paths;
mod settings;
mod text;

use tauri::Manager;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    clock::init();
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .manage(hid::HidState::default())
        .manage(keyboards::KeyboardState::default())
        .manage(commands::LibraryState::default())
        .manage(mirror::MirrorState::default())
        .manage(net::NetState::default())
        .setup(|app| {
            let handle = app.handle().clone();
            let state = app.state::<hid::HidState>();
            commands::load_profile_at_startup(&handle, &state);
            commands::allow_asset_dirs_at_startup(&handle);
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            commands::now_us,
            commands::app_data_dir,
            commands::hid_list_devices,
            commands::hid_open,
            commands::hid_close,
            keyboards::keyboards_open,
            keyboards::keyboards_close,
            commands::profile_load,
            commands::profile_save,
            commands::capture_save,
            commands::settings_load,
            commands::settings_set_map_folders,
            commands::settings_set_value,
            commands::cache_read,
            commands::cache_write,
            commands::samples_list,
            charts::chart_read,
            charts::chart_write,
            charts::chart_delete,
            charts::chart_profiles,
            charts::chart_list,
            created::created_begin,
            created::created_add_file,
            created::created_remove_file,
            created::created_save,
            created::created_delete,
            mirror::mirror_download,
            mirror::mirror_cancel,
            mirror::mirror_cover,
            mirror::mirror_list,
            mirror::mirror_delete,
            net::net_host,
            net::net_join,
            net::net_send,
            net::net_drop,
            net::net_close,
            net::net_rooms,
            net::net_addresses,
            commands::library_load,
            commands::library_entry,
            commands::library_scan,
            commands::library_read_osu,
            commands::library_resolve,
            commands::library_read_osu_batch,
            commands::library_read_file,
            commands::store_read,
            commands::store_write,
            mods::mods_status,
            mods::mods_set_enabled,
            mods::mods_open_folder,
        ])
        .run(tauri::generate_context!())
        .expect("error while running Spinback");
}
