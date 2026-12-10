import { describe, it, expect } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { DatabaseSync } from "node:sqlite";
import {
  Store,
  migration,
  SCHEMA_VERSION,
} from "../packages/database/src/index.ts";
import { restoreOffline } from "../apps/api/src/maintenance.ts";

function legacyV1(path: string) {
  // Database as created by releases that only knew schema version 1.
  const db = new DatabaseSync(path);
  db.exec(
    "CREATE TABLE migrations(version INTEGER PRIMARY KEY, applied_at TEXT NOT NULL);" +
      migration +
      "INSERT INTO migrations VALUES(1,'2026-11-01T00:00:00.000Z');" +
      "INSERT INTO people VALUES('p1','Persona esistente','',1,1,'2026-11-01T00:00:00.000Z');",
  );
  db.close();
}
const indexes = (s: Store) =>
  s.all("SELECT name FROM sqlite_master WHERE type='index'").map((r) => r.name);

describe("Migrazioni versionate", () => {
  it("aggiorna un database v1 esistente senza perdere dati, una sola volta", () => {
    const dir = mkdtempSync(join(tmpdir(), "fanvil-mig-"));
    try {
      const path = join(dir, "db.sqlite");
      legacyV1(path);
      const s = new Store(path);
      expect(s.schemaVersion()).toBe(SCHEMA_VERSION);
      expect(SCHEMA_VERSION).toBeGreaterThan(1);
      expect(indexes(s)).toContain("events_person_time");
      expect(s.get("SELECT name FROM people WHERE id='p1'")?.name).toBe(
        "Persona esistente",
      );
      s.close();
      const again = new Store(path);
      expect(again.get("SELECT COUNT(*) n FROM migrations")?.n).toBe(
        SCHEMA_VERSION,
      );
      again.close();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
  it("rifiuta un database creato da una versione più recente", () => {
    const dir = mkdtempSync(join(tmpdir(), "fanvil-mig-"));
    try {
      const path = join(dir, "db.sqlite");
      new Store(path).close();
      const db = new DatabaseSync(path);
      db.exec(
        `INSERT INTO migrations VALUES(${SCHEMA_VERSION + 1},'2027-01-01T00:00:00.000Z')`,
      );
      db.close();
      expect(() => new Store(path)).toThrow("più recente");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
  it("ripristina un backup v1 e lo porta allo schema corrente", async () => {
    const dir = mkdtempSync(join(tmpdir(), "fanvil-mig-"));
    try {
      const source = join(dir, "backup-v1.sqlite"),
        dest = join(dir, "live.sqlite");
      legacyV1(source);
      new Store(dest).close();
      await restoreOffline(dest, source);
      const s = new Store(dest);
      expect(s.schemaVersion()).toBe(SCHEMA_VERSION);
      expect(s.get("SELECT COUNT(*) n FROM people")?.n).toBe(1);
      const audit = s.get(
        "SELECT metadata FROM audit_logs WHERE action='backup.restore'",
      );
      expect(JSON.parse(audit!.metadata)).toMatchObject({
        backupSchemaVersion: 1,
        schemaVersion: SCHEMA_VERSION,
      });
      s.close();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
