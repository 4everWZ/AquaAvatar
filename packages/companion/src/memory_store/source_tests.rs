use super::*;

#[test]
fn turn_source_survives_cold_migration() {
    let mut store = MemoryStore::in_memory();
    assert_eq!(store.next_turn_source("ep"), "ep-t1");
    store.db.archive_index.push(("ep-t4".into(), ArchivePointer {
        archive_vol: "fixture".into(), line_offset: 0, byte_offset: 0, byte_len: 1, checksum: "fixture".into(),
    }));
    assert_eq!(store.next_turn_source("ep"), "ep-t5");
    assert_eq!(store.next_turn_source("ep2"), "ep2-t1");
}
