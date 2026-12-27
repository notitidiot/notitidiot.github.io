//! データのファイル。
//!
//! - `data.json` … 今のデータ。書くときは、別の名前で書き終えてから入れ替える（途中で電源が切れても、前のデータが残る）
//! - `backup/` … 控え。その日の最初に書く前の物（30 日分）と、iPhone・iPad から受け取る直前の物（20 個）

use std::fs::{self, File};
use std::io::{self, Write};
use std::path::{Path, PathBuf};
use std::sync::Mutex;

const DAILY: &str = "data-";
const BEFORE: &str = "before-receive-";

pub struct Store {
    dir: PathBuf,
    busy: Mutex<()>,
}

fn is_data(b: &[u8]) -> bool {
    serde_json::from_slice::<serde::de::IgnoredAny>(b).is_ok()
}

/// 書き終えてから入れ替える
fn put(path: &Path, data: &[u8]) -> io::Result<()> {
    let tmp = path.with_extension("tmp");
    let mut f = File::create(&tmp)?;
    f.write_all(data)?;
    f.sync_all()?;
    drop(f);
    // Windows では、ウイルス対策などがファイルを見ているあいだ入れ替えられないことがある。少し待って繰り返す
    let mut last = Ok(());
    for i in 0..20 {
        last = fs::rename(&tmp, path);
        if last.is_ok() {
            break;
        }
        std::thread::sleep(std::time::Duration::from_millis(20 + i * 10));
    }
    last
}

impl Store {
    pub fn new(dir: PathBuf) -> Store {
        Store { dir, busy: Mutex::new(()) }
    }

    fn file(&self) -> PathBuf {
        self.dir.join("data.json")
    }
    fn backup(&self) -> PathBuf {
        self.dir.join("backup")
    }

    /// 今のデータ。まだ無ければ空。壊れていたら、いちばん新しい控えを使う（壊れた物は別の名前で残す）
    pub fn read(&self) -> io::Result<Vec<u8>> {
        let _g = self.busy.lock();
        let b = match fs::read(self.file()) {
            Ok(b) => b,
            Err(e) if e.kind() == io::ErrorKind::NotFound => return Ok(Vec::new()),
            Err(e) => return Err(e),
        };
        if is_data(&b) {
            return Ok(b);
        }
        let mut l: Vec<_> = fs::read_dir(self.backup()).into_iter().flatten().flatten().map(|e| e.path()).filter(|p| p.extension().is_some_and(|x| x == "json")).collect();
        l.sort_by_key(|p| std::cmp::Reverse(fs::metadata(p).and_then(|m| m.modified()).ok()));
        for p in l {
            if let Ok(old) = fs::read(&p) {
                if is_data(&old) {
                    let _ = fs::copy(self.file(), self.dir.join("data-broken.json"));
                    return Ok(old);
                }
            }
        }
        Err(io::Error::new(io::ErrorKind::InvalidData, "data.json"))
    }

    /// today: その日の日付（YYYYMMDD）
    pub fn write(&self, data: &[u8], today: &str) -> io::Result<()> {
        if !is_data(data) {
            return Err(io::Error::new(io::ErrorKind::InvalidData, "not json"));
        }
        let _g = self.busy.lock();
        fs::create_dir_all(self.backup())?;
        let day = self.backup().join(format!("{DAILY}{today}.json"));
        if !day.exists() && self.file().exists() {
            fs::copy(self.file(), &day)?;
            self.trim(DAILY, 30);
        }
        put(&self.file(), data)
    }

    /// 受け取る直前の控え。now: 日付と時刻（YYYYMMDD-HHMMSS）
    pub fn keep(&self, now: &str) -> io::Result<()> {
        let _g = self.busy.lock();
        if !self.file().exists() {
            return Ok(());
        }
        fs::create_dir_all(self.backup())?;
        fs::copy(self.file(), self.backup().join(format!("{BEFORE}{now}.json")))?;
        self.trim(BEFORE, 20);
        Ok(())
    }

    /// 古い控えを片付ける（名前の順＝日付の順）
    fn trim(&self, head: &str, keep: usize) {
        let mut l: Vec<_> = fs::read_dir(self.backup()).into_iter().flatten().flatten().filter(|e| e.file_name().to_string_lossy().starts_with(head)).map(|e| e.path()).collect();
        l.sort();
        let n = l.len().saturating_sub(keep);
        for p in l.into_iter().take(n) {
            let _ = fs::remove_file(p);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn dir(name: &str) -> PathBuf {
        let d = std::env::temp_dir().join(format!("hanpu-store-{name}-{}", std::process::id()));
        let _ = fs::remove_dir_all(&d);
        d
    }

    #[test]
    fn first_time_is_empty_then_reads_back() {
        let d = dir("first");
        let s = Store::new(d.clone());
        assert_eq!(s.read().unwrap(), b"");
        s.write(br#"{"a":1}"#, "20261230").unwrap();
        assert_eq!(s.read().unwrap(), br#"{"a":1}"#);
        s.write(br#"{"a":2}"#, "20261230").unwrap();
        assert_eq!(Store::new(d.clone()).read().unwrap(), br#"{"a":2}"#);
        assert!(!d.join("data.tmp").exists());
        fs::remove_dir_all(d).unwrap();
    }

    #[test]
    fn keeps_one_copy_a_day_and_drops_old_ones() {
        let d = dir("daily");
        let s = Store::new(d.clone());
        for i in 0..40 {
            s.write(format!("{{\"a\":{i}}}").as_bytes(), &format!("2026{:02}{:02}", 1 + i / 28, 1 + i % 28)).unwrap();
            s.write(format!("{{\"a\":{i},\"b\":1}}").as_bytes(), &format!("2026{:02}{:02}", 1 + i / 28, 1 + i % 28)).unwrap();
        }
        let mut l: Vec<_> = fs::read_dir(d.join("backup")).unwrap().flatten().map(|e| e.file_name().into_string().unwrap()).collect();
        l.sort();
        assert_eq!(l.len(), 30);
        // その日の控えは、前の日の終わりの物
        assert_eq!(fs::read_to_string(d.join("backup").join(l.last().unwrap())).unwrap(), "{\"a\":38,\"b\":1}");
        fs::remove_dir_all(d).unwrap();
    }

    #[test]
    fn broken_file_falls_back_to_the_newest_copy() {
        let d = dir("broken");
        let s = Store::new(d.clone());
        s.write(br#"{"a":1}"#, "20261229").unwrap();
        s.write(br#"{"a":2}"#, "20261230").unwrap();
        s.keep("20261230-100000").unwrap();
        s.write(br#"{"a":3}"#, "20261230").unwrap();
        fs::write(d.join("data.json"), b"{\"a\":").unwrap();
        assert_eq!(s.read().unwrap(), br#"{"a":2}"#);
        assert_eq!(fs::read(d.join("data-broken.json")).unwrap(), b"{\"a\":");
        assert!(s.write(b"{oops", "20261230").is_err());
        fs::remove_dir_all(d).unwrap();
    }

    #[test]
    fn broken_and_no_copy_is_an_error_not_an_empty_start() {
        let d = dir("nocopy");
        fs::create_dir_all(&d).unwrap();
        fs::write(d.join("data.json"), b"").unwrap();
        assert!(Store::new(d.clone()).read().is_err());
        fs::remove_dir_all(d).unwrap();
    }
}
