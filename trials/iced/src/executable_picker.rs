use iced::window::raw_window_handle::RawWindowHandle;

#[cfg(any(target_os = "linux", target_os = "windows"))]
use sureneco::launcher::{executable_start_directory, selected_executable_path};

#[cfg(target_os = "linux")]
pub(super) fn pick(_handle: RawWindowHandle, current_path: &str) -> Result<Option<String>, String> {
    use gtk::{prelude::*, FileChooserAction, FileChooserNative, ResponseType};

    // The tray may be unavailable, so do not rely on it to initialize GTK.
    gtk::init().map_err(|error| error.to_string())?;
    let dialog = FileChooserNative::new(
        Some("実行ファイルを選択"),
        None::<&gtk::Window>,
        FileChooserAction::Open,
        Some("選択"),
        Some("キャンセル"),
    );
    dialog.set_local_only(true);
    dialog.set_modal(true);
    if let Some(directory) = executable_start_directory(current_path) {
        dialog.set_current_folder(directory);
    }
    match dialog.run() {
        ResponseType::Accept => dialog
            .filename()
            .ok_or_else(|| "ローカルのファイルを選択してください。".to_owned())
            .and_then(|path| selected_executable_path(path.into_os_string()).map(Some)),
        ResponseType::Cancel | ResponseType::DeleteEvent => Ok(None),
        response => Err(format!(
            "ファイル選択ダイアログが終了しました: {response:?}"
        )),
    }
}

#[cfg(target_os = "windows")]
pub(super) fn pick(handle: RawWindowHandle, current_path: &str) -> Result<Option<String>, String> {
    use windows::Win32::{
        Foundation::HWND,
        System::Com::{CoInitializeEx, CoUninitialize, COINIT_APARTMENTTHREADED},
    };

    let RawWindowHandle::Win32(handle) = handle else {
        return Err("ウィンドウハンドルを取得できません。".to_owned());
    };
    let owner = HWND(handle.hwnd.get() as *mut std::ffi::c_void);
    // The callback runs on Iced's window thread, so the owner stays live and
    // the native dialog can manage modality. Balance even S_FALSE from COM.
    unsafe { CoInitializeEx(None, COINIT_APARTMENTTHREADED) }
        .ok()
        .map_err(|error| error.to_string())?;
    let result = windows_dialog(owner, current_path);
    unsafe { CoUninitialize() };
    result
        .map_err(|error| error.to_string())?
        .map(selected_executable_path)
        .transpose()
}

#[cfg(target_os = "windows")]
fn windows_dialog(
    owner: windows::Win32::Foundation::HWND,
    current_path: &str,
) -> windows::core::Result<Option<std::ffi::OsString>> {
    use std::{ffi::OsString, os::windows::ffi::OsStringExt};
    use windows::{
        core::{w, HSTRING},
        Win32::{
            Foundation::ERROR_CANCELLED,
            System::Com::{CoCreateInstance, CoTaskMemFree, CLSCTX_INPROC_SERVER},
            UI::Shell::{
                FileOpenDialog, IFileOpenDialog, IShellItem, SHCreateItemFromParsingName,
                FOS_FILEMUSTEXIST, FOS_FORCEFILESYSTEM, FOS_NOCHANGEDIR, FOS_PATHMUSTEXIST,
                SIGDN_FILESYSPATH,
            },
        },
    };

    // COM is initialized by pick. The shell allocates the returned path with
    // the COM task allocator, so copy it before releasing that buffer.
    unsafe {
        let dialog: IFileOpenDialog =
            CoCreateInstance(&FileOpenDialog, None, CLSCTX_INPROC_SERVER)?;
        dialog.SetTitle(w!("実行ファイルを選択"))?;
        dialog.SetOptions(
            dialog.GetOptions()?
                | FOS_FORCEFILESYSTEM
                | FOS_FILEMUSTEXIST
                | FOS_PATHMUSTEXIST
                | FOS_NOCHANGEDIR,
        )?;
        if let Some(directory) = executable_start_directory(current_path) {
            let directory = HSTRING::from(directory.as_os_str());
            if let Ok(folder) = SHCreateItemFromParsingName::<_, _, IShellItem>(&directory, None) {
                let _ = dialog.SetFolder(&folder);
            }
        }
        match dialog.Show(Some(owner)) {
            Ok(()) => {}
            Err(error) if error.code() == ERROR_CANCELLED.to_hresult() => return Ok(None),
            Err(error) => return Err(error),
        }
        let path = dialog.GetResult()?.GetDisplayName(SIGDN_FILESYSPATH)?;
        let selected = OsString::from_wide(path.as_wide());
        CoTaskMemFree(Some(path.0.cast()));
        Ok(Some(selected))
    }
}

#[cfg(not(any(target_os = "linux", target_os = "windows")))]
pub(super) fn pick(
    _handle: RawWindowHandle,
    _current_path: &str,
) -> Result<Option<String>, String> {
    Err("このOSではファイル選択ダイアログを利用できません。".to_owned())
}
