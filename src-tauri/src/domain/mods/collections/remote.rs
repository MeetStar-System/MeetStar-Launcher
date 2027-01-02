use super::{invalid, offline, Origin, INVALID};
use crate::domain::mods::content::is_hash;
use reqwest::Url;
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::{
    collections::HashSet,
    io::{Read, Write},
    net::{IpAddr, ToSocketAddrs},
    time::Duration,
};

use std::sync::{LazyLock, Mutex};
static JOBS: LazyLock<Mutex<std::collections::HashMap<String, (u64, bool)>>> =
    LazyLock::new(Default::default);
struct Transfer(String);
impl Transfer {
    fn start(hash: &str) -> Result<Self, String> {
        if !is_hash(hash) {
            return Err(INVALID.into());
        }
        let mut jobs = JOBS.lock().map_err(|_| INVALID)?;
        if jobs.contains_key(hash) {
            return Err(INVALID.into());
        }
        jobs.insert(hash.into(), (0, false));
        Ok(Self(hash.into()))
    }
    fn progress(&self, n: u64) -> Result<(), String> {
        let mut jobs = JOBS.lock().map_err(|_| INVALID)?;
        let job = jobs.get_mut(&self.0).ok_or(INVALID)?;
        if job.1 {
            return Err("MOD_IO: 下载已取消".into());
        }
        job.0 = n;
        Ok(())
    }
}
impl Drop for Transfer {
    fn drop(&mut self) {
        if let Ok(mut jobs) = JOBS.lock() {
            jobs.remove(&self.0);
        }
    }
}
pub(crate) fn status(hash: &str, cancel: bool) -> Result<serde_json::Value, String> {
    let mut jobs = JOBS.lock().map_err(|_| INVALID)?;
    if let Some(job) = jobs.get_mut(hash) {
        job.1 |= cancel;
        return Ok(serde_json::json!(job.0));
    }
    Ok(serde_json::Value::Null)
}

const MAX: u64 = 4 * 1024 * 1024 * 1024 + 64 * 1024 * 1024;
const INDEX: u64 = 256 * 1024;
#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Feed {
    format_version: u8,
    game_id: String,
    id: String,
    releases: Vec<Release>,
}
#[derive(Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Release {
    version: String,
    url: String,
    sha256: String,
    size: u64,
    #[serde(default)]
    notes: String,
}
pub(super) fn endpoint(raw: &str) -> Result<Url, String> {
    let url = Url::parse(raw).map_err(|_| INVALID)?;
    if raw.len() > 2048
        || raw.trim() != raw
        || url.scheme() != "https"
        || url.port().is_some()
        || url.domain().is_none()
        || url.password().is_some()
        || !url.username().is_empty()
        || url.fragment().is_some()
        || url.query().is_some()
    {
        return Err(INVALID.into());
    }
    Ok(url)
}
fn public(ip: IpAddr) -> bool {
    match ip {
        IpAddr::V4(ip) => {
            let [a, b, c, _] = ip.octets();
            !(a == 0
                || a >= 224
                || ip.is_loopback()
                || ip.is_private()
                || ip.is_link_local()
                || ip.is_documentation()
                || (a == 100 && (64..=127).contains(&b))
                || (a == 198 && (18..=19).contains(&b))
                || (a == 192 && b == 0 && c == 0))
        }
        IpAddr::V6(ip) => {
            let s = ip.segments();
            s[0] & 0xe000 == 0x2000
                && !(s[0] == 0x2001 && (s[1] == 0xdb8 || s[1] < 0x200))
                && s[0] != 0x2002
        }
    }
}
fn fetch(url: &Url, limit: u64, timeout: u64) -> Result<reqwest::blocking::Response, String> {
    let host = url.domain().ok_or(INVALID)?;
    let addresses: Vec<_> = (host, 443)
        .to_socket_addrs()
        .map_err(|_| "MOD_IO: DNS")?
        .collect();
    if addresses.is_empty() || !addresses.iter().all(|addr| public(addr.ip())) {
        return Err(INVALID.into());
    }
    let response = reqwest::blocking::Client::builder()
        .no_proxy()
        .https_only(true)
        .resolve_to_addrs(host, &addresses)
        .redirect(reqwest::redirect::Policy::none())
        .connect_timeout(Duration::from_secs(10))
        .timeout(Duration::from_secs(timeout))
        .user_agent("MeetStar-Launcher")
        .build()
        .map_err(|_| "MOD_IO: HTTPS")?
        .get(url.clone())
        .send()
        .map_err(|_| "MOD_IO: HTTPS")?;
    if response.status() != reqwest::StatusCode::OK
        || response.content_length().is_some_and(|n| n > limit)
    {
        return Err("MOD_IO: 无法获取整合包更新".into());
    }
    Ok(response)
}
fn version(raw: &str) -> Option<semver::Version> {
    let raw = raw.strip_prefix('v').unwrap_or(raw);
    let n = raw.split('.').count();
    let value = if n < 3
        && raw
            .split('.')
            .all(|s| !s.is_empty() && s.bytes().all(|c| c.is_ascii_digit()))
    {
        format!("{raw}{}", ".0".repeat(3 - n))
    } else {
        raw.into()
    };
    semver::Version::parse(&value).ok()
}
fn parse(bytes: &[u8], source: &Url, game: &str, id: &str) -> Result<Vec<Release>, String> {
    if bytes.len() as u64 > INDEX {
        return Err(INVALID.into());
    }
    let mut feed: Feed = serde_json::from_slice(bytes).map_err(invalid)?;
    if feed.format_version != 1 || feed.game_id != game || feed.id != id || feed.releases.len() > 64
    {
        return Err(INVALID.into());
    }
    let mut seen = HashSet::new();
    let mut hashes = HashSet::new();
    for r in &mut feed.releases {
        let url = source.join(&r.url).map_err(invalid)?;
        if endpoint(url.as_str())?.origin() != source.origin()
            || r.url.is_empty()
            || !is_hash(&r.sha256)
            || !hashes.insert(r.sha256.clone())
            || !(1..=MAX).contains(&r.size)
            || r.notes.len() > 4096
            || r.version.len() > 64
            || !seen.insert(version(&r.version).ok_or(INVALID)?)
        {
            return Err(INVALID.into());
        }
        r.url = url.into();
    }
    feed.releases.sort_by(|a, b| {
        version(&b.version)
            .unwrap()
            .cmp_precedence(&version(&a.version).unwrap())
    });
    Ok(feed.releases)
}
fn receive(
    input: impl Read,
    release: &Release,
    transfer: &Transfer,
) -> Result<tempfile::NamedTempFile, String> {
    let mut file = tempfile::NamedTempFile::new().map_err(invalid)?;
    let mut input = input.take(release.size + 1);
    let mut sha = Sha256::new();
    let mut size = 0;
    let mut last = None::<std::time::Instant>;
    let mut buf = vec![0; 128 * 1024];
    loop {
        let n = input.read(&mut buf).map_err(invalid)?;
        if n == 0 {
            break;
        }
        size += n as u64;
        transfer.progress(size)?;
        if size <= release.size
            && (size == release.size
                || last.is_none_or(|t| t.elapsed() >= Duration::from_millis(250)))
        {
            use crate::bus::event::{Event, COLLECTIONS_PROGRESS};
            crate::bus::publish(Event::host(
                COLLECTIONS_PROGRESS,
                &serde_json::json!({
                    "hash": transfer.0, "received": size
                }),
            ));
            last = Some(std::time::Instant::now());
        }
        sha.update(&buf[..n]);
        file.write_all(&buf[..n]).map_err(invalid)?;
    }
    if size != release.size || format!("{:x}", sha.finalize()) != release.sha256 {
        return Err("MOD_INVALID: 更新文件校验失败".into());
    }
    Ok(file)
}
pub(super) fn check(
    origin: &Origin,
    game: &str,
    download: Option<&str>,
) -> Result<serde_json::Value, String> {
    check_with(origin, game, download, fetch)
}
fn check_with<R: Read>(
    origin: &Origin,
    game: &str,
    download: Option<&str>,
    fetch: impl Fn(&Url, u64, u64) -> Result<R, String>,
) -> Result<serde_json::Value, String> {
    let transfer = download.map(Transfer::start).transpose()?;
    let source = endpoint(&origin.versions.source)?;
    let mut bytes = vec![];
    fetch(&source, INDEX, 20)?
        .take(INDEX + 1)
        .read_to_end(&mut bytes)
        .map_err(invalid)?;
    let releases = parse(&bytes, &source, game, &origin.info.id)?;
    if let (Some(hash), Some(transfer)) = (download, transfer) {
        transfer.progress(0)?;
        let r = releases.iter().find(|r| r.sha256 == hash).ok_or(INVALID)?;
        let file = receive(fetch(&endpoint(&r.url)?, r.size, 900)?, r, &transfer)?;
        transfer.progress(r.size)?;
        let path = file.path().to_owned();
        let result = offline::preview_owned(&path, game, Some(file.into_temp_path()))?;
        if result["info"]["id"] != origin.info.id || result["info"]["version"] != r.version {
            if let Some(token) = result["offline"]["token"].as_str() {
                offline::discard(token)
            }
            return Err(INVALID.into());
        }
        return Ok(result);
    }
    let current = version(&origin.info.version);
    let list: Vec<_> = releases
        .iter()
        .map(|r| {
            let newer = current
                .as_ref()
                .map(|c| version(&r.version).unwrap().cmp_precedence(c).is_gt());
            serde_json::json!({
                "version": r.version, "size": r.size, "notes": r.notes,
                "sha256": r.sha256, "newer": newer
            })
        })
        .collect();
    Ok(serde_json::json!({"releases":list}))
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn feed_is_scoped_and_sorted() {
        let url = endpoint("https://example.org/demo/index.json").unwrap();
        let release = |v: &str| serde_json::json!({"version":v,"url":"demo.mslpack","size":42,"sha256":"a".repeat(64)});
        let mut feed = serde_json::json!({"formatVersion":1,"gameId":"hoi4","id":"demo","releases":[release("1.9"),release("1.10.0")]});
        let read =
            |f: &serde_json::Value| parse(&serde_json::to_vec(f).unwrap(), &url, "hoi4", "demo");
        assert!(read(&feed).is_err());
        feed["releases"][0]["sha256"] = "b".repeat(64).into();
        let releases = read(&feed).unwrap();
        assert_eq!(releases[0].version, "1.10.0");
        assert_eq!(releases[0].url, "https://example.org/demo/demo.mslpack");
        feed["id"] = "other".into();
        assert!(read(&feed).is_err());
        feed["id"] = "demo".into();
        feed["releases"][0]["url"] = "https://other.example/x".into();
        assert!(read(&feed).is_err());
        for value in [
            "http://example.org",
            "https://127.0.0.1",
            "https://example.org/?secret=1",
            "https://user@example.org",
        ] {
            assert!(endpoint(value).is_err())
        }
        for ip in [
            "127.0.0.1",
            "192.168.0.2",
            "169.254.169.254",
            "::1",
            "::ffff:10.0.0.1",
            "fd00::1",
        ] {
            assert!(!public(ip.parse().unwrap()))
        }
    }
    #[test]
    fn checks_size_and_digest_before_preview() {
        let release = Release {
            size: 3,
            sha256: format!("{:x}", Sha256::digest(b"abc")),
            version: "1".into(),
            notes: String::new(),
            url: String::new(),
        };
        let job = Transfer::start(&release.sha256).unwrap();
        assert!(receive(&b"abc"[..], &release, &job).is_ok());
        for input in ["a", "abcd", "bad"] {
            assert!(receive(input.as_bytes(), &release, &job).is_err())
        }
        status(&release.sha256, true).unwrap();
        assert!(receive(&b"abc"[..], &release, &job).is_err());
        drop(job);
        assert!(status(&release.sha256, false).unwrap().is_null());
    }

    #[test]
    fn index_preview_is_bound_to_the_selected_file() {
        use super::super::{encode, replace, Bundle};
        let bundle = |version: &str| -> Bundle {
            serde_json::from_value(serde_json::json!({
                "formatVersion":1,"gameId":"eu4",
                "info":{"id":"demo","name":"Demo","version":version,"defaultPackId":"a"},
                "packs":[{"id":"a","name":"A","mods":["steam:1"]}]
            }))
            .unwrap()
        };
        let mut records = vec![];
        replace(&mut records, "demo", Some(bundle("1.0")));
        let origin = records[0].origin.as_mut().unwrap();
        origin.versions.source = "https://example.org/feed.json".into();
        let archive = encode(&bundle("2.0")).unwrap();
        let sha = format!("{:x}", Sha256::digest(&archive));
        let fetch = |version: &str, url: &Url| {
            let feed = serde_json::json!({"formatVersion":1,"gameId":"eu4","id":"demo","releases":[{
                "version":version,"url":"release.mslpack","size":archive.len(),"sha256":sha
            }]});
            Ok(std::io::Cursor::new(if url.path() == "/feed.json" {
                feed.to_string().into_bytes()
            } else {
                archive.clone()
            }))
        };
        let list = check_with(origin, "eu4", None, |url, _, _| fetch("2.0", url)).unwrap();
        assert_eq!(list["releases"][0]["newer"], true);
        let result = check_with(origin, "eu4", Some(&sha), |url, _, _| fetch("2.0", url)).unwrap();
        assert_eq!(result["info"]["version"], "2.0");
        assert!(check_with(origin, "eu4", Some(&sha), |url, _, _| fetch("3.0", url)).is_err());
        assert_eq!(origin.info.version, "1.0");
    }
}
