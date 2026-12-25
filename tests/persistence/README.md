# persistence

`restart.test.ts`: worlds in the file of `src/service/persistence/world-file.ts`. A world that is saved,
forgotten and loaded has the same hashes, owner, retry record and tombstones; the file is replaced as a
whole; and one that is damaged or belongs to another planet is refused.

Durable edits, compaction, export and import arrive in sprints 21 and 22.
