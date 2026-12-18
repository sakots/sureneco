use iced::window::raw_window_handle::RawWindowHandle;

#[cfg(any(target_os = "linux", target_os = "windows"))]
fn settings_path(path: std::ffi::OsString) -> Result<String, String> {
    let path = path
        .into_string()
        .map_err(|_| "実行ファイルのパスを文字列として扱えません。".to_owned())?;
    if path.trim() != path {
        return Err("末尾に空白のある実行ファイルは指定できません。".to_owned());
    }
    Ok(path)
}

#[cfg(target_os = "linux")]
pub(super) fn pick(_handle: RawWindowHandle) -> Result<Option<String>, String> {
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
    match dialog.run() {
        ResponseType::Accept => dialog
            .filename()
            .ok_or_else(|| "ローカルのファイルを選択してください。".to_owned())
            .and_then(|path| settings_path(path.into_os_string()).map(Some)),
        ResponseType::Cancel | ResponseType::DeleteEvent => Ok(None),
        response => Err(format!(
            "ファイル選択ダイアログが終了しました: {response:?}"
        )),
    }
}

#[cfg(target_os = "windows")]
pub(super) fn pick(handle: RawWindowHandle) -> Result<Option<String>, String> {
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
    let result = windows_dialog(owner);
    unsafe { CoUninitialize() };
    result
        .map_err(|error| error.to_string())?
        .map(settings_path)
        .transpose()
}

#[cfg(target_os = "windows")]
fn windows_dialog(
    owner: windows::Win32::Foundation::HWND,
) -> windows::core::Result<Option<std::ffi::OsString>> {
    use std::{ffi::OsString, os::windows::ffi::OsStringExt};
    use windows::{
        core::w,
        Win32::{
            Foundation::ERROR_CANCELLED,
            System::Com::{CoCreateInstance, CoTaskMemFree, CLSCTX_INPROC_SERVER},
            UI::Shell::{
                FileOpenDialog, IFileOpenDialog, FOS_FILEMUSTEXIST, FOS_FORCEFILESYSTEM,
                FOS_NOCHANGEDIR, FOS_PATHMUSTEXIST, SIGDN_FILESYSPATH,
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
pub(super) fn pick(_handle: RawWindowHandle) -> Result<Option<String>, String> {
    Err("このOSではファイル選択ダイアログを利用できません。".to_owned())
}

#[cfg(all(test, any(target_os = "linux", target_os = "windows")))]
mod tests {
    use super::settings_path;

    #[test]
    fn executable_picker_preserves_spaces_and_unicode_in_the_path() {
        #[cfg(target_os = "linux")]
        let full_path = "/opt/雀魂 Game/起動";
        #[cfg(target_os = "windows")]
        let full_path = r"C:\Program Files\雀魂 Game\起動.exe";
        assert_eq!(settings_path(full_path.into()).unwrap(), full_path);
        assert!(settings_path(format!("{full_path}\u{3000}").into()).is_err());
    }

    #[test]
    fn executable_picker_rejects_a_path_that_cannot_be_saved_as_unicode() {
        #[cfg(target_os = "linux")]
        let path = {
            use std::os::unix::ffi::OsStringExt;
            std::ffi::OsString::from_vec(b"/opt/game\xff".to_vec())
        };
        #[cfg(target_os = "windows")]
        let path = {
            use std::os::windows::ffi::OsStringExt;
            std::ffi::OsString::from_wide(&[0x0043, 0x003a, 0x005c, 0xd800])
        };
        assert!(settings_path(path).is_err());
    }
}
