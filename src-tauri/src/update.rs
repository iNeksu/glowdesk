//! Finds new versions in the GitHub releases of the repository that built this copy.

use serde::Serialize;
use serde_json::Value;
use std::{fs, process::Command};
use windows::{
    core::{Result, HSTRING},
    Foundation::Uri,
    Security::Cryptography::{
        Core::{HashAlgorithmNames, HashAlgorithmProvider},
        CryptographicBuffer,
    },
    Storage::Streams::{DataReader, IBuffer},
    Web::Http::HttpClient,
};

use crate::{ble::fail, setup};

/// "owner/name". GitHub Actions sets it, so copies built by hand do not look for updates.
const REPOSITORY: Option<&str> = option_env!("GITHUB_REPOSITORY");
const INSTALLER: &str = "GlowdeskSetup.exe";

#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct Release {
    pub version: String,
    pub notes: String,
    #[serde(skip)]
    url: String,
    #[serde(skip)]
    sha256: String,
}

fn download(url: &str) -> Result<IBuffer> {
    let client = HttpClient::new()?;
    // GitHub refuses requests that do not name the program.
    client
        .DefaultRequestHeaders()?
        .UserAgent()?
        .TryParseAdd(&HSTRING::from("Glowdesk"))?;
    client
        .GetBufferAsync(&Uri::CreateUri(&HSTRING::from(url))?)?
        .get()
}

fn bytes(buffer: &IBuffer) -> Result<Vec<u8>> {
    let mut bytes = vec![0; buffer.Length()? as usize];
    DataReader::FromBuffer(buffer)?.ReadBytes(&mut bytes)?;
    Ok(bytes)
}

pub fn supported() -> bool {
    REPOSITORY.is_some()
}

/// The newest release, or `None` when this copy is up to date.
pub fn check() -> Result<Option<Release>> {
    let Some(repository) = REPOSITORY else {
        return Err(fail(
            "This copy was built by hand, so it cannot update itself.",
        ));
    };
    let answer = bytes(&download(&format!(
        "https://api.github.com/repos/{repository}/releases/latest"
    ))?)?;
    let release = serde_json::from_slice(&answer)
        .map_err(|_| fail("GitHub sent an answer Glowdesk does not understand."))?;
    Ok(read(&release, repository).filter(|new| newer(&new.version, setup::version())))
}

/// `None` for a release without an installer that can be verified.
fn read(release: &Value, repository: &str) -> Option<Release> {
    let asset = release["assets"]
        .as_array()?
        .iter()
        .find(|asset| asset["name"] == INSTALLER)?;
    let url = asset["browser_download_url"].as_str()?;
    if !url.starts_with(&format!(
        "https://github.com/{repository}/releases/download/"
    )) {
        return None;
    }
    Some(Release {
        version: release["tag_name"].as_str()?.trim_start_matches('v').into(),
        notes: release["body"].as_str().unwrap_or_default().trim().into(),
        url: url.into(),
        sha256: asset["digest"].as_str()?.strip_prefix("sha256:")?.into(),
    })
}

fn newer(new: &str, current: &str) -> bool {
    let parts = |version: &str| -> Option<Vec<u32>> {
        version.split('.').map(|part| part.parse().ok()).collect()
    };
    matches!((parts(new), parts(current)), (Some(new), Some(current)) if new > current)
}

/// Downloads and starts the installer, which closes this copy, replaces it and opens the new one.
pub fn install(release: &Release) -> Result<()> {
    let file = download(&release.url)?;
    let sha256 = HashAlgorithmProvider::OpenAlgorithm(&HashAlgorithmNames::Sha256()?)?;
    let sum = CryptographicBuffer::EncodeToHexString(&sha256.HashData(&file)?)?;
    if !sum.to_string().eq_ignore_ascii_case(&release.sha256) {
        return Err(fail("The download is damaged. Try again."));
    }
    let path = std::env::temp_dir().join(INSTALLER);
    fs::write(&path, bytes(&file)?)?;
    Command::new(path).args(["--silent", "--open"]).spawn()?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn compares_versions_as_numbers() {
        assert!(newer("0.10.0", "0.9.3"));
        assert!(!newer("0.9.3", "0.9.3"));
        assert!(!newer("0.9.2", "0.9.3"));
        assert!(!newer("1.0.0-beta", "0.9.3"));
    }

    #[test]
    fn only_takes_a_verifiable_installer_from_its_own_repository() {
        let release = |url: &str, digest: Value| {
            json!({ "tag_name": "v1.2.0", "body": "Faster.\n", "assets": [
                { "name": "source.zip" },
                { "name": INSTALLER, "browser_download_url": url, "digest": digest },
            ] })
        };
        let url = "https://github.com/me/glowdesk/releases/download/v1.2.0/GlowdeskSetup.exe";
        let good = read(&release(url, json!("sha256:ab")), "me/glowdesk").unwrap();
        assert_eq!(
            (&*good.version, &*good.notes, &*good.sha256),
            ("1.2.0", "Faster.", "ab")
        );
        assert_eq!(read(&release(url, Value::Null), "me/glowdesk"), None);
        assert_eq!(
            read(&release(url, json!("sha256:ab")), "you/glowdesk"),
            None
        );
    }

    /// Asks GitHub for a file, to see that downloads work.
    #[test]
    #[ignore]
    fn reaches_github() {
        let answer = bytes(
            &download("https://api.github.com/repos/tauri-apps/tauri/releases/latest").unwrap(),
        );
        let release: Value = serde_json::from_slice(&answer.unwrap()).unwrap();
        println!("{} {}", release["tag_name"], release["assets"][0]["digest"]);
    }
}
