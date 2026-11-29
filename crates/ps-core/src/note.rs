//! Notes, stored in the ProtonSearch database (index.db) next to reminders.
use std::path::Path;

use anyhow::{bail, Context};
use rusqlite::{params, Connection};
use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NoteItem {
    pub id: String,
    pub body: String,
    #[serde(default)]
    pub pinned: bool,
    pub created_at: i64,
    pub updated_at: i64,
}

pub struct NoteStore(Connection);

impl NoteStore {
    pub fn open(path: &Path) -> anyhow::Result<Self> {
        let connection = Connection::open(path).context("opening notes database")?;
        connection.busy_timeout(std::time::Duration::from_secs(5))?;
        connection.execute_batch("CREATE TABLE IF NOT EXISTS notes (id TEXT PRIMARY KEY, payload TEXT NOT NULL);")?;
        Ok(Self(connection))
    }

    /// Pinned first, then newest edits first.
    pub fn list(&self) -> anyhow::Result<Vec<NoteItem>> {
        let mut statement = self.0.prepare("SELECT payload FROM notes")?;
        let rows = statement.query_map([], |row| row.get::<_, String>(0))?;
        let mut items = Vec::new();
        for row in rows {
            items.push(serde_json::from_str::<NoteItem>(&row?)?);
        }
        items.sort_by_key(|item| (!item.pinned, -item.updated_at));
        Ok(items)
    }

    pub fn save(&mut self, item: &NoteItem) -> anyhow::Result<()> {
        if item.id.trim().is_empty() || item.id.len() > 256 {
            bail!("A note needs a valid identifier");
        }
        if item.body.trim().is_empty() || item.body.len() > 262_144 {
            bail!("A note must contain between 1 byte and 256 KB");
        }
        self.0.execute(
            "INSERT INTO notes(id, payload) VALUES (?1, ?2) ON CONFLICT(id) DO UPDATE SET payload=excluded.payload",
            params![item.id, serde_json::to_string(item)?],
        )?;
        Ok(())
    }

    pub fn delete(&mut self, id: &str) -> anyhow::Result<()> {
        self.0.execute("DELETE FROM notes WHERE id=?1", [id])?;
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn notes_persist_sort_and_validate() {
        let path = std::env::temp_dir().join(format!("ps-notes-{}.db", std::process::id()));
        let mut store = NoteStore::open(&path).unwrap();
        let old = NoteItem { id: "a".into(), body: "old".into(), pinned: false, created_at: 1, updated_at: 1 };
        let new = NoteItem { id: "b".into(), body: "new".into(), pinned: false, created_at: 2, updated_at: 2 };
        store.save(&old).unwrap();
        store.save(&new).unwrap();
        drop(store);
        let mut store = NoteStore::open(&path).unwrap();
        assert_eq!(store.list().unwrap(), vec![new.clone(), old.clone()]);
        store.save(&NoteItem { pinned: true, ..old.clone() }).unwrap();
        assert_eq!(store.list().unwrap()[0].id, "a", "pinned first");
        assert!(store.save(&NoteItem { body: " ".into(), ..new }).is_err());
        store.delete("a").unwrap();
        store.delete("b").unwrap();
        assert!(store.list().unwrap().is_empty());
        drop(store);
        std::fs::remove_file(path).unwrap();
    }
}
