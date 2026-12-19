use serde_json::Value;
use std::{
    ffi::OsString,
    process::{Command, Stdio},
    thread,
    time::{Duration, Instant},
};

const GAME_URL: &str = "https://game.mahjongsoul.com/";

pub fn executable_start_directory(path: &str) -> Option<&std::path::Path> {
    let path = std::path::Path::new(path.trim());
    path.is_absolute()
        .then(|| path.parent())
        .flatten()
        .filter(|parent| parent.is_dir())
}

pub fn selected_executable_path(path: OsString) -> Result<String, String> {
    let path = path
        .into_string()
        .map_err(|_| "実行ファイルのパスを文字列として扱えません。".to_owned())?;
    if path.trim() != path {
        return Err("末尾に空白のある実行ファイルは指定できません。".to_owned());
    }
    Ok(path)
}

pub fn launch(settings: &Value) -> Result<(), String> {
    let mode = settings["launcher_mode"].as_str().unwrap_or("default");
    if mode == "default" {
        return open::that(GAME_URL).map_err(|e| e.to_string());
    }
    let path = settings["launcher_path"]
        .as_str()
        .ok_or("実行ファイルが不正です。")?;
    spawn_application(path, launcher_arguments(settings)?)
}

fn launcher_arguments(settings: &Value) -> Result<Vec<String>, String> {
    let mode = settings["launcher_mode"].as_str().unwrap_or("application");
    let mut args: Vec<String> = Vec::new();
    if mode == "browser" {
        for (key, flag) in [
            ("launcher_profile", "--profile-directory="),
            ("launcher_user_data_dir", "--user-data-dir="),
        ] {
            if let Some(value) = settings[key].as_str().filter(|v| !v.is_empty()) {
                args.push(format!("{flag}{value}"));
            }
        }
        args.push(GAME_URL.into());
    } else {
        args =
            serde_json::from_value(settings["launcher_args"].clone()).map_err(|e| e.to_string())?;
    }
    Ok(args)
}

fn spawn_application(path: &str, args: Vec<String>) -> Result<(), String> {
    let mut command = Command::new(path);
    command
        .args(args)
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null());
    if let Some(parent) = std::path::Path::new(path).parent() {
        command.current_dir(parent);
    }
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        command.creation_flags(0x00000008 | 0x00000200);
    }
    #[cfg(unix)]
    {
        use std::os::unix::process::CommandExt;
        command.process_group(0);
    }
    let mut child = command
        .spawn()
        .map_err(|e| format!("雀魂の起動に失敗しました: {path}（{e}）"))?;
    let deadline = Instant::now() + Duration::from_secs(1);
    while Instant::now() < deadline {
        if let Some(status) = child.try_wait().map_err(|e| e.to_string())? {
            if status.success() {
                return Ok(());
            }
            return Err(format!("雀魂の起動に失敗しました: {path}（{status}）"));
        }
        thread::sleep(Duration::from_millis(25));
    }
    thread::spawn(move || {
        let _ = child.wait();
    });
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn picker_starts_in_existing_parent_even_if_file_is_missing() {
        let dir = tempfile::tempdir().unwrap();
        let missing = dir.path().join("雀魂 Game");
        assert_eq!(
            executable_start_directory(missing.to_str().unwrap()),
            Some(dir.path())
        );
        let absent_parent = missing.join("game");
        assert_eq!(
            executable_start_directory(absent_parent.to_str().unwrap()),
            None
        );
        assert_eq!(executable_start_directory(""), None);
        assert_eq!(executable_start_directory("relative/game"), None);
    }

    #[test]
    fn selected_executable_path_preserves_spaces_and_unicode() {
        #[cfg(windows)]
        let full_path = r"C:\Program Files\雀魂 Game\起動.exe";
        #[cfg(not(windows))]
        let full_path = "/opt/雀魂 Game/起動";
        assert_eq!(
            selected_executable_path(full_path.into()).unwrap(),
            full_path
        );
        assert!(selected_executable_path(format!("{full_path}\u{3000}").into()).is_err());
    }

    #[cfg(any(unix, windows))]
    #[test]
    fn selected_executable_path_rejects_invalid_unicode() {
        #[cfg(unix)]
        let path = {
            use std::os::unix::ffi::OsStringExt;
            OsString::from_vec(b"/opt/game\xff".to_vec())
        };
        #[cfg(windows)]
        let path = {
            use std::os::windows::ffi::OsStringExt;
            OsString::from_wide(&[0x0043, 0x003a, 0x005c, 0xd800])
        };
        assert!(selected_executable_path(path).is_err());
    }

    #[test]
    fn preserves_browser_profile_and_application_arguments() {
        assert_eq!(launcher_arguments(&json!({"launcher_mode":"browser", "launcher_profile":"Profile 1", "launcher_user_data_dir":"/home/example/Browser Data"})).unwrap(), vec!["--profile-directory=Profile 1", "--user-data-dir=/home/example/Browser Data", "https://game.mahjongsoul.com/"]);
        assert_eq!(launcher_arguments(&json!({"launcher_mode":"application", "launcher_args":["-applaunch", "12345", "an argument with spaces"]})).unwrap(), vec!["-applaunch", "12345", "an argument with spaces"]);
    }
    #[cfg(unix)]
    #[test]
    fn launches_without_shell_interpretation_and_reports_early_failure() {
        use std::{fs, os::unix::fs::PermissionsExt};
        let directory = tempfile::tempdir().unwrap();
        let executable = directory.path().join("launcher with spaces");
        let output = directory.path().join("args");
        fs::write(
            &executable,
            "#!/bin/sh\nout=$1\nshift\nprintf '%s\\n' \"$@\" > \"$out\"\n",
        )
        .unwrap();
        fs::set_permissions(&executable, fs::Permissions::from_mode(0o755)).unwrap();
        spawn_application(
            executable.to_str().unwrap(),
            vec![
                output.to_string_lossy().into(),
                "an argument with spaces".into(),
                "$(do-not-run)".into(),
            ],
        )
        .unwrap();
        assert_eq!(
            fs::read_to_string(output).unwrap(),
            "an argument with spaces\n$(do-not-run)\n"
        );
        assert!(
            spawn_application("/bin/sh", vec!["-c".into(), "exit 7".into()])
                .unwrap_err()
                .contains("7")
        );
        assert!(spawn_application("/missing/sureneco-launcher", vec![]).is_err());
    }
}
