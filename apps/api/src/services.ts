import { randomUUID, createHash } from "node:crypto";
import { Store, now, type Row } from "../../../packages/database/src/index.ts";
import {
  Secrets,
  masked,
  assertRealWriteBlocked,
  readAllPages,
  deviceDateTime,
  PAGE_SIZE,
  type ReadOperation,
  type ReadOptions,
  type WriteOperation,
} from "../../../packages/fanvil-core/src/index.ts";
import {
  parseCredentialsPage,
  parseLogCardsPage,
  parseLogsPage,
  parseUserlist,
} from "../../../packages/fanvil-core/src/manual.ts";
import { FanvilReadError } from "../../../packages/fanvil-core/src/errors.ts";
export type DeviceReader = (
  operation: ReadOperation,
  page: number,
  options?: ReadOptions,
) => Promise<{ status: number; body: unknown }>;
import {
  capabilitiesForModel,
  deviceDto,
  credentialDto,
} from "../../../packages/shared/src/index.ts";
// A parser failure means the firmware answered something other than the documented schema.
// The message names the endpoint, top-level keys and failing field paths only (never values).
function parsed<T>(label: string, body: unknown, fn: () => T): T {
  try {
    return fn();
  } catch (error) {
    const keys =
      body && typeof body === "object"
        ? Object.keys(body)
            .slice(0, 12)
            .map((k) => (/^[\w.]{1,40}$/.test(k) ? k : "[campo]"))
            .join(", ")
        : typeof body;
    const issues = Array.isArray((error as any)?.issues)
      ? (error as any).issues
          .slice(0, 4)
          .map(
            (i: any) =>
              (i.path.join(".") || "(radice)") +
              ": " +
              String(i.code) +
              (i.expected ? " atteso " + i.expected : ""),
          )
          .join("; ")
      : "errore di lettura";
    throw new FanvilReadError(
      "FANVIL_RESPONSE_SCHEMA",
      "Risposta " +
        label +
        " non conforme al manuale 0.8.7, nessun dato importato. Campi ricevuti: " +
        (keys || "nessuno") +
        ". Problemi: " +
        issues,
    );
  }
}
export function fail(message: string, statusCode = 400): never {
  throw Object.assign(Error(message), { statusCode });
}
const failItem = (message: string, statusCode: number) =>
  fail(message, statusCode);
export function required(store: Store, table: string, id: string) {
  const r = store.get(`SELECT * FROM ${table} WHERE id=?`, id);
  if (!r) fail("Elemento non trovato", 404);
  return r;
}
export function insertDevice(s: Store, secrets: Secrets, v: Row) {
  const id = randomUUID();
  s.run(
    "INSERT INTO devices(id,name,model,host,port,protocol,mode,approved,secret,created_at) VALUES(?,?,?,?,?,?,?,?,?,?)",
    id,
    v.name,
    v.model,
    v.host,
    v.port,
    v.protocol,
    v.mode,
    +v.approved,
    v.username || v.password
      ? secrets.encrypt({
          username: v.username ?? "",
          password: v.password ?? "",
        })
      : null,
    now(),
  );
  for (let i = 1; i <= (v.model === "i62" ? 2 : 1); i++)
    s.run(
      "INSERT INTO relays(id,device_id,number,name) VALUES(?,?,?,?)",
      randomUUID(),
      id,
      i,
      "Relay " + i,
    );
  for (const c of capabilitiesForModel(v.mode, v.model))
    s.run(
      "INSERT INTO device_capabilities VALUES(?,?,?,?,?)",
      id,
      c.key,
      c.state,
      c.reason,
      c.source,
    );
  if (v.mode === "demo")
    s.run(
      "INSERT INTO mock_remote(device_id,data) VALUES(?,?)",
      id,
      secrets.encrypt([
        {
          remoteId: "demo-existing-001",
          name: "Custode demo",
          kind: "rfid",
          value: "DEMO-EXISTING-001",
          relayNumbers: [1],
        },
      ]),
    );
  return id;
}
export function publicDevice(s: Store, r: Row) {
  const { secret: _secret, ...v } = r;
  return deviceDto.parse({
    ...v,
    approved: !!v.approved,
    writeApproved: !!v.write_approved,
    hasCredentials: !!r.secret,
    relays: s.all(
      "SELECT * FROM relays WHERE device_id=? ORDER BY number",
      r.id,
    ),
    capabilities: s.all(
      "SELECT * FROM device_capabilities WHERE device_id=?",
      r.id,
    ),
  });
}
export function publicCredential(r: Row) {
  const { secret: _s, fingerprint: _f, ...v } = r;
  return credentialDto.parse({ ...v, revoked: !!v.revoked });
}
export function remote(s: Store, secrets: Secrets, deviceId: string): Row[] {
  const r = s.get("SELECT data FROM mock_remote WHERE device_id=?", deviceId);
  return r ? secrets.decrypt(r.data) : [];
}
export function snapshot(s: Store, deviceId: string) {
  return createHash("sha256")
    .update(
      JSON.stringify({
        device: s.get("SELECT * FROM devices WHERE id=?", deviceId),
        credentials: s.all(
          "SELECT id,person_id,fingerprint,readability,expires_at,revoked,revision FROM credentials ORDER BY id",
        ),
        people: s.all("SELECT * FROM people ORDER BY id"),
        rules: s.all("SELECT * FROM access_rules ORDER BY id"),
        memberships: s.all(
          "SELECT * FROM group_memberships ORDER BY group_id,person_id",
        ),
        observed: s.all(
          "SELECT * FROM device_credentials WHERE device_id=? ORDER BY id",
          deviceId,
        ),
        remote: s.get("SELECT * FROM mock_remote WHERE device_id=?", deviceId),
      }),
    )
    .digest("hex");
}
export function preview(
  s: Store,
  secrets: Secrets,
  deviceId: string,
  actor: string,
) {
  const device = required(s, "devices", deviceId),
    jobId = randomUUID();
  s.transaction(() => {
    s.run(
      "INSERT INTO sync_jobs VALUES(?,?,?,?,?,?)",
      jobId,
      deviceId,
      "preview",
      snapshot(s, deviceId),
      now(),
      null,
    );
    const desired = s.all(
      `SELECT DISTINCT c.* FROM credentials c JOIN people p ON p.id=c.person_id WHERE p.active=1 AND c.revoked=0 AND c.readability='readable' AND (c.expires_at IS NULL OR c.expires_at>?) AND EXISTS (SELECT 1 FROM access_rules r WHERE r.device_id=? AND (r.person_id=p.id OR r.group_id IN (SELECT group_id FROM group_memberships WHERE person_id=p.id)))`,
      now(),
      deviceId,
    );
    const known = s.all(
      "SELECT * FROM device_credentials WHERE device_id=?",
      deviceId,
    );
    const real = device.mode === "real";
    const existing = real ? [] : remote(s, secrets, deviceId);
    // Real device: what was observed there (import or verified write) is already present.
    const present = new Set(
      known.filter((k) => k.credential_id).map((k) => k.credential_id),
    );
    for (const c of desired) {
      if (real && present.has(c.id)) continue;
      const mapping = known.find((k) => k.credential_id === c.id);
      const remoteId = mapping?.remote_id ?? "managed-" + c.id;
      const relayNumbers = s
        .all(
          `SELECT DISTINCT l.number FROM access_rules r JOIN relays l ON l.id=r.relay_id WHERE r.device_id=? AND (r.person_id=? OR r.group_id IN(SELECT group_id FROM group_memberships WHERE person_id=?)) ORDER BY l.number`,
          deviceId,
          c.person_id,
          c.person_id,
        )
        .map((r) => r.number);
      const value = secrets.decrypt<string>(c.secret);
      const old = existing.find((r) => r.remoteId === remoteId);
      if (
        old &&
        old.kind === c.kind &&
        old.value === value &&
        JSON.stringify(old.relayNumbers) === JSON.stringify(relayNumbers)
      )
        continue;
      s.run(
        "INSERT INTO sync_operations VALUES(?,?,?,?,?,?,?)",
        randomUUID(),
        jobId,
        c.id,
        remoteId,
        "upsert",
        "pending",
        secrets.encrypt({
          remoteId,
          name: required(s, "people", c.person_id).name,
          kind: c.kind,
          value,
          relayNumbers,
        }),
      );
    }
    for (const k of known) {
      if (!k.credential_id) continue;
      const c = required(s, "credentials", k.credential_id);
      if (desired.some((v) => v.id === c.id)) continue;
      if (real) {
        // Never deleted by the console (no verified delete command): listed for manual removal
        // when the credential was explicitly withdrawn locally.
        const person = required(s, "people", c.person_id);
        const withdrawn =
          !!c.revoked ||
          !person.active ||
          (!!c.expires_at && c.expires_at <= now());
        if (!withdrawn) continue;
        s.run(
          "INSERT INTO sync_operations VALUES(?,?,?,?,?,?,?)",
          randomUUID(),
          jobId,
          c.id,
          k.remote_id,
          "remove",
          "manual",
          secrets.encrypt({ remoteId: k.remote_id }),
        );
        continue;
      }
      if (k.state !== "synced" && !c.revoked) continue;
      if (!existing.some((v) => v.remoteId === k.remote_id)) continue;
      s.run(
        "INSERT INTO sync_operations VALUES(?,?,?,?,?,?,?)",
        randomUUID(),
        jobId,
        c.id,
        k.remote_id,
        "remove",
        "pending",
        secrets.encrypt({ remoteId: k.remote_id }),
      );
    }
    s.audit(actor, "sync.preview", jobId, { deviceId, mode: device.mode });
  });
  return jobView(s, jobId);
}
export function jobView(s: Store, id: string): Row {
  return {
    ...required(s, "sync_jobs", id),
    operations: s.all(
      "SELECT id,credential_id,remote_id,action,status FROM sync_operations WHERE job_id=?",
      id,
    ),
  };
}
export function apply(s: Store, secrets: Secrets, id: string, actor: string) {
  const job = required(s, "sync_jobs", id),
    device = required(s, "devices", job.device_id);
  if (device.mode !== "demo") assertRealWriteBlocked();
  if (job.status === "applied") return jobView(s, id);
  if (!["preview", "failed"].includes(job.status))
    fail("Anteprima non applicabile", 409);
  if (job.snapshot_hash !== snapshot(s, device.id)) {
    s.run(
      "UPDATE sync_jobs SET status='conflict',error=? WHERE id=?",
      "Stato cambiato: rigenerare anteprima",
      id,
    );
    s.audit(actor, "sync.conflict", id);
    fail("Stato cambiato: rigenerare anteprima", 409);
  }
  try {
    s.transaction(() => {
      let data = remote(s, secrets, device.id);
      for (const op of s.all(
        "SELECT * FROM sync_operations WHERE job_id=?",
        id,
      )) {
        data = data.filter((v) => v.remoteId !== op.remote_id);
        if (op.action === "upsert") data.push(secrets.decrypt(op.payload));
        s.run(
          "INSERT INTO device_credentials VALUES(?,?,?,?,?,?) ON CONFLICT(device_id,remote_id) DO UPDATE SET credential_id=excluded.credential_id,state=excluded.state,observed_json=excluded.observed_json",
          randomUUID(),
          device.id,
          op.credential_id,
          op.remote_id,
          "synced",
          JSON.stringify({ present: op.action === "upsert", source: "mock" }),
        );
        s.run("UPDATE sync_operations SET status='verified' WHERE id=?", op.id);
      }
      s.run(
        "UPDATE mock_remote SET data=?,revision=revision+1 WHERE device_id=?",
        secrets.encrypt(data),
        device.id,
      );
      const readback = remote(s, secrets, device.id);
      for (const op of s.all(
        "SELECT * FROM sync_operations WHERE job_id=?",
        id,
      )) {
        const actual = readback.find((v) => v.remoteId === op.remote_id);
        if (
          (op.action === "upsert" &&
            JSON.stringify(actual) !==
              JSON.stringify(secrets.decrypt(op.payload))) ||
          (op.action === "remove" && actual)
        )
          fail("Verifica mock fallita", 409);
      }
      s.run("UPDATE sync_jobs SET status='applied',error=NULL WHERE id=?", id);
      s.audit(actor, "sync.apply.demo", id, {
        operations: s.all("SELECT id FROM sync_operations WHERE job_id=?", id)
          .length,
      });
    });
  } catch {
    s.run(
      "UPDATE sync_jobs SET status='failed',error=? WHERE id=?",
      "Applicazione mock fallita; riprovare o rigenerare anteprima",
      id,
    );
    s.audit(actor, "sync.failed.demo", id);
    fail("Applicazione mock fallita", 409);
  }
  return jobView(s, id);
}
// Real-device apply: additive writes only (card_info/password_info "add"), one at a time,
// then a full re-read of the device to verify each write. Removals are never sent.
const applying = new Set<string>();
export type DeviceWriter = (op: WriteOperation) => Promise<unknown>;
const relayParam = (numbers: number[], relayCount: number) =>
  numbers.length >= relayCount ? "all" : (String(numbers[0] ?? 1) as "1" | "2");
export async function applyReal(
  s: Store,
  secrets: Secrets,
  id: string,
  actor: string,
  writer: DeviceWriter,
  reader: DeviceReader,
): Promise<Row> {
  const job = required(s, "sync_jobs", id),
    device = required(s, "devices", job.device_id);
  if (job.status === "applied") return jobView(s, id);
  if (!["preview", "failed"].includes(job.status))
    fail("Anteprima non applicabile", 409);
  if (job.snapshot_hash !== snapshot(s, device.id)) {
    s.run(
      "UPDATE sync_jobs SET status='conflict',error=? WHERE id=?",
      "Stato cambiato: rigenerare anteprima",
      id,
    );
    s.audit(actor, "sync.conflict", id);
    fail("Stato cambiato: rigenerare anteprima", 409);
  }
  if (applying.has(device.id))
    fail("Applicazione già in corso su questo dispositivo", 409);
  applying.add(device.id);
  try {
    s.run("UPDATE sync_jobs SET status='applying',error=NULL WHERE id=?", id);
    const relayCount = Number(
      s.get("SELECT COUNT(*) n FROM relays WHERE device_id=?", device.id)!.n,
    );
    // Retry sends only what was never accepted; "unverified" writes are not resent blindly.
    const ops = s.all(
      "SELECT * FROM sync_operations WHERE job_id=? AND action='upsert' AND status IN ('pending','failed')",
      id,
    );
    const rejected: string[] = [];
    for (const op of ops) {
      const p = secrets.decrypt(op.payload);
      const relay = relayParam(p.relayNumbers ?? [], relayCount);
      try {
        await writer(
          p.kind === "rfid"
            ? { kind: "cardAdd", name: p.name, cardNumber: p.value, relay }
            : {
                kind: "pinAdd",
                name: p.name,
                password: p.value,
                // Reference id chosen by the console, stable for this credential.
                refid:
                  "fm" +
                  String(op.credential_id).replace(/-/g, "").slice(0, 10),
                relay,
              },
        );
        s.run("UPDATE sync_operations SET status='sent' WHERE id=?", op.id);
      } catch (error) {
        rejected.push((error as any)?.code ?? "FANVIL_WRITE");
        s.run("UPDATE sync_operations SET status='failed' WHERE id=?", op.id);
      }
    }
    // Verification: re-read every card/PIN and look for each written value.
    let present: Set<string> | null = null;
    try {
      const { items } = await readDeviceCredentials(secrets, reader);
      present = new Set(
        items
          .filter((i) => i.value)
          .map((i) => secrets.fingerprint(i.kind, i.value!)),
      );
    } catch {
      present = null;
    }
    const sent = s.all(
      "SELECT * FROM sync_operations WHERE job_id=? AND action='upsert' AND status IN ('sent','unverified')",
      id,
    );
    let verified = 0,
      unverified = 0;
    s.transaction(() => {
      for (const op of sent) {
        const p = secrets.decrypt(op.payload);
        if (present?.has(secrets.fingerprint(p.kind, p.value))) {
          verified++;
          s.run(
            "UPDATE sync_operations SET status='verified' WHERE id=?",
            op.id,
          );
          s.run(
            "INSERT INTO device_credentials VALUES(?,?,?,?,?,?) ON CONFLICT(device_id,remote_id) DO UPDATE SET credential_id=excluded.credential_id,state=excluded.state,observed_json=excluded.observed_json",
            randomUUID(),
            device.id,
            op.credential_id,
            op.remote_id,
            "synced",
            JSON.stringify({ present: true, source: "real-write" }),
          );
        } else {
          unverified++;
          s.run(
            "UPDATE sync_operations SET status='unverified' WHERE id=?",
            op.id,
          );
        }
      }
      const pendingUpserts = Number(
        s.get(
          "SELECT COUNT(*) n FROM sync_operations WHERE job_id=? AND action='upsert' AND status<>'verified'",
          id,
        )!.n,
      );
      const manual = Number(
        s.get(
          "SELECT COUNT(*) n FROM sync_operations WHERE job_id=? AND status='manual'",
          id,
        )!.n,
      );
      const notes = [
        rejected.length
          ? rejected.length +
            " scritture rifiutate (" +
            [...new Set(rejected)].join(", ") +
            ")"
          : "",
        unverified
          ? unverified +
            " inviate ma non trovate nella rilettura" +
            (present ? "" : " (rilettura fallita)") +
            ": controllare sul citofono e reimportare prima di riprovare"
          : "",
        manual ? manual + " rimozioni da eseguire a mano sul citofono" : "",
      ].filter(Boolean);
      s.run(
        "UPDATE sync_jobs SET status=?,error=? WHERE id=?",
        pendingUpserts ? "failed" : "applied",
        notes.join("; ") || null,
        id,
      );
      if (verified)
        s.run(
          "UPDATE device_capabilities SET state='verified',reason=?,source='real-readback' WHERE device_id=? AND key='credentialWrite'",
          "Aggiunta verificata con rilettura il " +
            now().slice(0, 10) +
            (device.firmware ? " (firmware " + device.firmware + ")" : ""),
          device.id,
        );
      s.audit(actor, "sync.apply.real", id, {
        deviceId: device.id,
        sent: ops.length - rejected.length,
        rejected: rejected.length,
        verified,
        unverified,
        manual,
      });
    });
  } catch (error) {
    if (required(s, "sync_jobs", id).status === "applying")
      s.run(
        "UPDATE sync_jobs SET status='failed',error=? WHERE id=?",
        "Applicazione interrotta; controllare la diagnostica e riprovare",
        id,
      );
    throw error;
  } finally {
    applying.delete(device.id);
  }
  return jobView(s, id);
}
export type ReadCredential = {
  remoteId: string;
  name: string;
  kind: "rfid" | "pin";
  value: string | null;
};
// Every card and PIN the device exposes: card_info/password_info windows, or the userlist
// CSV when those are empty (i60K 2.12.55). Read-only; used by import and write verification.
export async function readDeviceCredentials(
  secrets: Secrets,
  reader: DeviceReader,
): Promise<{ items: ReadCredential[]; summary: Row }> {
  const cards = await readAllPages((page) =>
    reader("cardsRead", page).then((r) =>
      parsed("card_info", r.body, () => parseCredentialsPage(r.body, "rfid")),
    ),
  );
  const pins = await readAllPages((page) =>
    reader("pinsRead", page).then((r) =>
      parsed("password_info", r.body, () =>
        parseCredentialsPage(r.body, "pin"),
      ),
    ),
  );
  const seen = new Set<string>();
  let skipped = 0;
  const items: ReadCredential[] = [];
  let userlist: Row | undefined;
  if (!cards.items.length && !pins.items.length) {
    // This firmware keeps its credentials in the CSV export, not in card_info/password_info.
    const csv = await reader("userlistRead", 1);
    const rows = parsed("userlist", csv.body, () => parseUserlist(csv.body));
    let disabled = 0,
      empty = 0,
      limited = 0;
    for (const r of rows) {
      if (r.status.toLowerCase() === "disable") {
        disabled++;
        continue;
      }
      if (!r.card && !r.pin) {
        empty++;
        continue;
      }
      // One person key per row (card first, else PIN), so card and PIN land on the same person.
      const rowKey =
        "row:" +
        secrets
          .fingerprint(r.card ? "rfid" : "pin", r.card || r.pin)
          .slice(0, 32);
      const name =
        r.name || "Senza nome " + masked("rfid", r.card || r.pin).slice(-8);
      if (r.status.toLowerCase() === "period" || r.times > 0) limited++;
      for (const [kind, value] of [
        ["rfid", r.card],
        ["pin", r.pin],
      ] as const)
        if (value) {
          const remoteId = rowKey + "#" + kind;
          if (seen.has(remoteId)) skipped++;
          else {
            seen.add(remoteId);
            items.push({ remoteId, name, kind, value });
          }
        }
    }
    userlist = { rows: rows.length, disabled, empty, limited };
  }
  for (const c of [...cards.items, ...pins.items]) {
    // A PIN without refid has no stable remote identity: derive one from the value only.
    // Card numbers are never exposed: the remote id is a keyed fingerprint, stable per key.
    const remoteId =
      c.kind === "rfid" && c.value
        ? "card:" + secrets.fingerprint("rfid", c.value).slice(0, 32)
        : (c.remoteId ??
          (c.value
            ? "pin-value:" + secrets.fingerprint("pin", c.value).slice(0, 32)
            : null));
    if (!remoteId || seen.has(remoteId)) {
      skipped++;
      continue;
    }
    seen.add(remoteId);
    items.push({ remoteId, name: c.name, kind: c.kind, value: c.value });
  }
  const summary: Row = {
    cards: userlist
      ? items.filter((i) => i.kind === "rfid").length
      : cards.items.length,
    pins: userlist
      ? items.filter((i) => i.kind === "pin").length
      : pins.items.length,
    skipped,
    cardsComplete: cards.complete,
    pinsComplete: pins.complete,
    cardsStoppedBy: cards.stoppedBy,
    pinsStoppedBy: pins.stoppedBy,
    ...(userlist ? { userlist } : {}),
  };
  return { items, summary };
}
export async function stage(
  s: Store,
  secrets: Secrets,
  deviceId: string,
  actor: string,
  reader?: DeviceReader,
): Promise<Row> {
  const device = required(s, "devices", deviceId);
  let items: {
    remoteId: string;
    name: string;
    kind: string;
    value: string | null;
  }[];
  let summary: Row | undefined;
  if (device.mode === "demo") {
    items = remote(s, secrets, deviceId) as any;
  } else {
    if (!reader) fail("Lettura reale non disponibile", 409);
    ({ items, summary } = await readDeviceCredentials(secrets, reader));
  }
  const batchId = randomUUID();
  s.transaction(() => {
    // Only the newest read of a device can be reconciled: older pending batches are stale.
    s.run(
      "UPDATE staging_batches SET status='superseded' WHERE device_id=? AND status='pending'",
      deviceId,
    );
    s.run(
      "INSERT INTO staging_batches VALUES(?,?,?,?)",
      batchId,
      deviceId,
      "pending",
      now(),
    );
    for (const item of items)
      s.run(
        "INSERT INTO staging_items VALUES(?,?,?,?,?,?,?,?,?)",
        randomUUID(),
        batchId,
        item.remoteId,
        item.name,
        item.kind,
        item.value ? secrets.encrypt(item.value) : null,
        item.value ? secrets.fingerprint(item.kind, item.value) : null,
        masked(item.kind, item.value ?? undefined),
        item.value ? "readable" : "unrecoverable",
      );
    s.audit(
      actor,
      device.mode === "demo" ? "import.stage.demo" : "import.stage.real",
      batchId,
      { deviceId, ...summary },
    );
    if (device.mode !== "demo")
      s.run(
        "INSERT INTO diagnostics VALUES(?,?,?,?,?)",
        randomUUID(),
        deviceId,
        "import",
        JSON.stringify({ source: "real", success: true, ...summary }),
        now(),
      );
  });
  return { ...batchView(s, batchId), ...(summary ? { summary } : {}) };
}
export function batchView(s: Store, id: string) {
  const b = required(s, "staging_batches", id);
  return {
    ...b,
    items: s
      .all(
        "SELECT id,remote_id,name,credential_kind,masked,readability FROM staging_items WHERE batch_id=?",
        id,
      )
      .map((item) => ({
        ...item,
        existingPersonId:
          s.get(
            "SELECT person_id FROM imported_people WHERE device_id=? AND remote_id=?",
            b.device_id,
            String(item.remote_id).split("#")[0],
          )?.person_id ??
          s.get(
            "SELECT person_id FROM credentials WHERE fingerprint=(SELECT fingerprint FROM staging_items WHERE id=?)",
            item.id,
          )?.person_id ??
          null,
        candidates: s.all("SELECT id,name FROM people WHERE name=?", item.name),
      })),
  };
}
export function reconcile(
  s: Store,
  batchId: string,
  mappings: Record<string, string>,
  actor: string,
) {
  const b = required(s, "staging_batches", batchId);
  if (b.status === "applied")
    return {
      ...batchView(s, batchId),
      result: { people: 0, credentials: 0, skipped: 0 },
    };
  if (b.status === "superseded")
    fail(
      "Importazione superata da una lettura più recente dello stesso dispositivo: riconciliare quella",
      409,
    );
  const deviceMode = required(s, "devices", b.device_id).mode;
  const result = { people: 0, credentials: 0, skipped: 0 };
  // People created by this reconciliation, by name: a card and a PIN (or two cards) of the
  // same new person become one person instead of failing on the second item.
  const createdByName = new Map<string, string>();
  s.transaction(() => {
    for (const i of s.all(
      "SELECT * FROM staging_items WHERE batch_id=?",
      batchId,
    )) {
      if (mappings[i.id] === "skip") {
        result.skipped++;
        continue;
      }
      // Every conflict names the item (name and masked value), so the operator knows what to fix.
      const fail = (message: string, status: number) =>
        failItem("«" + i.name + "» " + i.masked + ": " + message, status);
      // Items of one device row ("row:…#card", "row:…#pin") share one person.
      const personKey = String(i.remote_id).split("#")[0];
      const imported = s.get(
        "SELECT person_id FROM imported_people WHERE device_id=? AND remote_id=?",
        b.device_id,
        personKey,
      );
      const credential = i.fingerprint
        ? s.get("SELECT * FROM credentials WHERE fingerprint=?", i.fingerprint)
        : undefined;
      if (imported && credential && imported.person_id !== credential.person_id)
        fail("identità remota e credenziale in conflitto", 409);
      const requested = mappings[i.id];
      if (requested && !s.get("SELECT id FROM people WHERE id=?", requested))
        fail("persona selezionata inesistente", 404);
      if (credential && requested && requested !== credential.person_id)
        fail(
          "credenziale già associata a un'altra persona: selezionare quella o saltare la voce",
          409,
        );
      if (imported && requested && requested !== imported.person_id)
        fail(
          "voce già riconciliata con un'altra persona: selezionare quella o saltare la voce",
          409,
        );
      let personId =
        imported?.person_id ??
        credential?.person_id ??
        requested ??
        createdByName.get(i.name);
      if (!personId) {
        if (s.get("SELECT id FROM people WHERE name=?", i.name))
          fail(
            "nome già presente: selezionare la persona esistente o saltare la voce",
            409,
          );
        personId = randomUUID();
        createdByName.set(i.name, personId);
        result.people++;
        s.run(
          "INSERT INTO people VALUES(?,?,?,?,?,?)",
          personId,
          i.name,
          deviceMode === "demo" ? "Import demo" : "Import dal dispositivo",
          1,
          1,
          now(),
        );
      }
      s.run(
        "INSERT OR IGNORE INTO imported_people VALUES(?,?,?)",
        b.device_id,
        personKey,
        personId,
      );
      let credentialId =
        credential?.id ??
        s.get(
          "SELECT credential_id FROM device_credentials WHERE device_id=? AND remote_id=?",
          b.device_id,
          i.remote_id,
        )?.credential_id;
      if (!credentialId && i.credential_kind) {
        credentialId = randomUUID();
        result.credentials++;
        s.run(
          "INSERT INTO credentials VALUES(?,?,?,?,?,?,?,?,?,?,?,?)",
          credentialId,
          personId,
          i.credential_kind,
          i.secret,
          i.fingerprint,
          i.masked,
          i.readability,
          null,
          0,
          "import",
          1,
          now(),
        );
      }
      s.run(
        "INSERT INTO device_credentials VALUES(?,?,?,?,?,?) ON CONFLICT(device_id,remote_id) DO UPDATE SET credential_id=excluded.credential_id",
        randomUUID(),
        b.device_id,
        credentialId ?? null,
        i.remote_id,
        "observed",
        JSON.stringify({
          source: deviceMode === "demo" ? "mock" : "real",
          readability: i.readability,
        }),
      );
    }
    s.run("UPDATE staging_batches SET status='applied' WHERE id=?", batchId);
    s.audit(actor, "import.reconcile", batchId, result);
    observedGroup(s, b.device_id, actor);
  });
  return { ...batchView(s, batchId), result };
}
// What the device already grants: one local group per device whose members are the people
// owning credentials observed there, with a rule on every relay of the device. The userlist and
// card_info do not state a usable relay, so all relays are assumed (exact for 1-relay models).
// Additive: never removes members or rules the operator changed afterwards.
export function observedGroup(
  s: Store,
  deviceId: string,
  actor: string | null,
) {
  const device = required(s, "devices", deviceId);
  let groupId = s.get(
    "SELECT group_id FROM device_groups WHERE device_id=?",
    deviceId,
  )?.group_id as string | undefined;
  let createdGroup = false;
  if (!groupId) {
    groupId = randomUUID();
    createdGroup = true;
    s.run(
      "INSERT INTO access_groups VALUES(?,?,?)",
      groupId,
      "Accesso rilevato · " + device.name,
      "Generato dall’import: persone le cui credenziali sono presenti sul dispositivo." +
        (device.model === "i62"
          ? " Il dispositivo non indica il relay: assegnati entrambi, correggere se necessario."
          : ""),
    );
    s.run("INSERT INTO device_groups VALUES(?,?)", deviceId, groupId);
  }
  let rules = 0;
  if (createdGroup)
    for (const relay of s.all(
      "SELECT id FROM relays WHERE device_id=?",
      deviceId,
    )) {
      s.run(
        "INSERT INTO access_rules VALUES(?,?,?,?,?)",
        randomUUID(),
        null,
        groupId,
        deviceId,
        relay.id,
      );
      rules++;
    }
  let members = 0;
  for (const p of s.all(
    "SELECT DISTINCT c.person_id FROM device_credentials k JOIN credentials c ON c.id=k.credential_id WHERE k.device_id=? AND k.state IN ('observed','synced')",
    deviceId,
  ))
    members += Number(
      s.run(
        "INSERT OR IGNORE INTO group_memberships VALUES(?,?)",
        groupId,
        p.person_id,
      ).changes,
    );
  s.audit(actor, "group.observed", groupId, { deviceId, members, rules });
  return { groupId, members, rules, created: createdGroup };
}
// Imports reconciled before the observed group existed (or with the group deleted by hand)
// have no generated group: create the missing ones at startup so nothing has to be redone.
export function backfillObservedGroups(s: Store) {
  const missing = s.all(
    "SELECT DISTINCT k.device_id FROM device_credentials k JOIN credentials c ON c.id=k.credential_id WHERE k.state IN ('observed','synced') AND NOT EXISTS (SELECT 1 FROM device_groups g WHERE g.device_id=k.device_id)",
  );
  for (const d of missing)
    s.transaction(() => observedGroup(s, d.device_id as string, null));
  return missing.length;
}
// Replaces the direct relay rules of one person or group with exactly `relayIds`.
export function setRules(
  s: Store,
  subject: { personId: string } | { groupId: string },
  relayIds: string[],
) {
  const column = "personId" in subject ? "person_id" : "group_id",
    key = "personId" in subject ? subject.personId : subject.groupId,
    wanted = new Set(relayIds);
  const relays = new Map<string, string>();
  for (const relayId of wanted) {
    const relay = s.get("SELECT id,device_id FROM relays WHERE id=?", relayId);
    if (!relay) failItem("Relay inesistente", 404);
    relays.set(relayId, relay!.device_id as string);
  }
  const current = s.all(
    `SELECT id,relay_id FROM access_rules WHERE ${column}=?`,
    key,
  );
  let removed = 0,
    added = 0;
  const kept = new Set<string>();
  for (const r of current)
    if (!wanted.has(r.relay_id as string) || kept.has(r.relay_id as string)) {
      s.run("DELETE FROM access_rules WHERE id=?", r.id);
      removed++;
    } else kept.add(r.relay_id as string);
  for (const [relayId, deviceId] of relays)
    if (!kept.has(relayId)) {
      s.run(
        "INSERT INTO access_rules VALUES(?,?,?,?,?)",
        randomUUID(),
        column === "person_id" ? key : null,
        column === "group_id" ? key : null,
        deviceId,
        relayId,
      );
      added++;
    }
  return { added, removed };
}
// Card capture: the operator swipes a new card on the reader; the device logs the attempt and
// we read the card number back from the open-door log. Read only: nothing is written on the
// device. A baseline of log entries taken at start isolates new swipes from device clock skew.
// Entries are keyed by content (time, relay, outcome, credential) and order, not by the device
// `id`, which on some firmware is only the position inside the returned window.
const captures = new Map<
  string,
  { deviceId: string; baseline: Set<string>; startedAt: number; demo: boolean }
>();
const CAPTURE_TTL = 10 * 60_000;
async function readLogCards(
  secrets: Secrets,
  reader: DeviceReader,
  since: number,
) {
  const fetchPage = (page: number, datetime?: string) =>
    reader("eventsRead", page, datetime ? { datetime } : undefined).then((r) =>
      parsed("device_log", r.body, () => parseLogCardsPage(r.body)),
    );
  const log = await readAllPages((page) => fetchPage(page), 200, true);
  type Entry = (typeof log.items)[number];
  const keyed = (items: Entry[]) => {
    const seen = new Map<string, number>();
    return items.map((e) => {
      const base = [
        e.occurredAt,
        e.relayNumber ?? 0,
        e.outcome,
        e.card
          ? secrets.fingerprint("rfid", e.card).slice(0, 32)
          : (e.extraShape ?? ""),
      ].join("|");
      const n = (seen.get(base) ?? 0) + 1;
      seen.set(base, n);
      return { e, key: base + "#" + n };
    });
  };
  const byKey = new Map(keyed(log.items).map((x) => [x.key, x.e]));
  let complete = log.complete;
  // Firmware that ignores the index answers with the oldest page only: read the recent part
  // of the log with the documented datetime range, from a fixed point before the capture
  // started (same start for baseline and polls, so keys stay comparable).
  if (log.items.length && log.items.length % PAGE_SIZE === 0) {
    const end = deviceDateTime(new Date(Date.now() + 86400000));
    let cursor = deviceDateTime(new Date(since - 2 * 3600000));
    const recent: Entry[] = [];
    complete = false;
    for (let w = 0; w < 50; w++) {
      let page: Awaited<ReturnType<typeof fetchPage>>;
      try {
        page = await fetchPage(1, cursor + "-" + end);
      } catch (error) {
        if (w === 0) break;
        throw error;
      }
      if (
        w === 0 &&
        page.items.length >= PAGE_SIZE &&
        JSON.stringify(page.items[0]) === JSON.stringify(log.items[0])
      )
        break; // datetime ignored
      const last = recent.at(-1)?.occurredAt ?? "";
      const fresh = page.items.filter(
        (e) => !recent.length || (e.occurredAt ?? "") > last,
      );
      recent.push(...fresh);
      const newest = recent.at(-1)?.occurredAt;
      if (page.items.length < PAGE_SIZE || !fresh.length || !newest) {
        complete = true;
        break;
      }
      cursor = deviceDateTime(new Date(newest));
    }
    for (const x of keyed(recent)) byKey.set(x.key, x.e);
  }
  return {
    items: [...byKey.values()],
    keys: [...byKey.keys()],
    complete,
  };
}
export async function startCardCapture(
  s: Store,
  secrets: Secrets,
  deviceId: string,
  actor: string,
  reader?: DeviceReader,
) {
  const d = required(s, "devices", deviceId);
  for (const [k, v] of captures)
    if (Date.now() - v.startedAt > CAPTURE_TTL) captures.delete(k);
  const startedAt = Date.now();
  let baseline = new Set<string>(),
    complete = true;
  if (d.mode !== "demo") {
    if (!reader) fail("Lettura reale non disponibile", 409);
    const log = await readLogCards(secrets, reader, startedAt);
    baseline = new Set(log.keys);
    complete = log.complete;
  }
  const captureId = randomUUID();
  captures.set(captureId, {
    deviceId,
    baseline,
    startedAt,
    demo: d.mode === "demo",
  });
  s.audit(actor, "card.capture.start", deviceId, { logEntries: baseline.size });
  return { captureId, logEntries: baseline.size, complete };
}
export async function pollCardCapture(
  s: Store,
  secrets: Secrets,
  captureId: string,
  actor: string,
  reader?: DeviceReader,
) {
  const c = captures.get(captureId);
  if (!c || Date.now() - c.startedAt > CAPTURE_TTL)
    fail("Lettura scaduta o inesistente: riavviarla", 404);
  let entries: ReturnType<typeof parseLogCardsPage>["items"];
  let complete = true;
  if (c.demo) {
    entries =
      Date.now() - c.startedAt > 3000
        ? [
            {
              remoteId: "demo-capture",
              occurredAt: now(),
              outcome: "denied",
              relayNumber: 1,
              card: "DE40" + String(c.startedAt % 10000).padStart(4, "0"),
              extraShape: null,
              fields: [],
            },
          ]
        : [];
  } else {
    if (!reader) fail("Lettura reale non disponibile", 409);
    const log = await readLogCards(secrets, reader, c.startedAt);
    entries = log.items.filter((_, i) => !c.baseline.has(log.keys[i]));
    complete = log.complete;
  }
  const cards = entries
    .filter((e) => e.card)
    .map((e) => {
      const fp = secrets.fingerprint("rfid", e.card!);
      const known = s.get(
        "SELECT c.id,p.name FROM credentials c JOIN people p ON p.id=c.person_id WHERE c.fingerprint=?",
        fp,
      );
      return {
        value: e.card!,
        masked: masked("rfid", e.card!),
        occurredAt: e.occurredAt,
        outcome: e.outcome,
        knownPerson: known?.name ?? null,
      };
    });
  const unrecognized = entries
    .filter((e) => !e.card)
    .map((e) => ({
      occurredAt: e.occurredAt,
      outcome: e.outcome,
      extraShape: e.extraShape,
      fields: e.fields,
    }));
  if (cards.length)
    s.audit(actor, "card.capture.found", c.deviceId, { cards: cards.length });
  return { newEntries: entries.length, cards, unrecognized, complete };
}
function collectDemoEvents(s: Store, deviceId: string, actor: string) {
  const relays = s.all(
    "SELECT id,number FROM relays WHERE device_id=? ORDER BY number",
    deviceId,
  );
  for (let i = 0; i < 6; i++)
    s.run(
      "INSERT OR IGNORE INTO access_events VALUES(?,?,?,?,?,?,?,?,?)",
      randomUUID(),
      deviceId,
      null,
      relays[0].id,
      "demo-event-" + i,
      new Date(Date.UTC(2026, 10, 12, 8, i * 5)).toISOString(),
      i === 4 ? "denied" : "granted",
      "mock",
      "mock:" + deviceId + ":" + i,
    );
  s.audit(actor, "events.collect.demo", deviceId);
  return {
    count: s.get(
      "SELECT COUNT(*) n FROM access_events WHERE device_id=?",
      deviceId,
    )!.n,
  };
}
export type CollectOptions = {
  // Events older than this are not stored: the retention purge would delete them anyway.
  retentionDays?: number;
  secrets?: Secrets;
  maxPages?: number;
  maxWindows?: number;
};
// Stable key from the event content, not from the device's `id` (which on some firmware is
// only the position inside the returned window). Identical events in the same second are
// told apart by their order of appearance.
function eventKeys<T>(
  deviceId: string,
  rows: T[],
  parts: (r: T) => [string, number | null, string],
) {
  const seen = new Map<string, number>();
  return rows.map((r) => {
    const [at, relay, outcome] = parts(r);
    const base =
      "real2:" + deviceId + ":" + at + ":" + (relay ?? 0) + ":" + outcome;
    const n = (seen.get(base) ?? 0) + 1;
    seen.set(base, n);
    return base + ":" + n;
  });
}
// Events collected before the content-based key used the device id: rewrite those keys once
// so a new collection does not duplicate them.
function migrateEventKeys(s: Store, deviceId: string) {
  const old = s.all(
    "SELECT e.id,e.occurred_at,e.outcome,r.number relay FROM access_events e LEFT JOIN relays r ON r.id=e.relay_id WHERE e.device_id=? AND e.source='real' AND e.dedup_key NOT LIKE 'real2:%' ORDER BY e.occurred_at,e.remote_id",
    deviceId,
  );
  if (!old.length) return;
  const keys = eventKeys(deviceId, old, (r) => [
    r.occurred_at,
    r.relay ?? null,
    r.outcome,
  ]);
  old.forEach((r, i) => {
    if (
      !s.run(
        "UPDATE OR IGNORE access_events SET dedup_key=? WHERE id=?",
        keys[i],
        r.id,
      ).changes
    )
      s.run("DELETE FROM access_events WHERE id=?", r.id);
  });
}
// A person is attributed only from data the device reports: the credential used (matched by
// fingerprint against known credentials) or a user name equal to exactly one local person.
function personMatcher(s: Store) {
  const byName = new Map<string, string | null>();
  for (const p of s.all("SELECT id,name FROM people")) {
    const k = String(p.name).trim().toLowerCase();
    byName.set(k, byName.has(k) ? null : p.id);
  }
  return (e: {
    userName: string | null;
    credentialFingerprint: string | null;
  }) => {
    if (e.credentialFingerprint) {
      const c = s.get(
        "SELECT person_id FROM credentials WHERE fingerprint=?",
        e.credentialFingerprint,
      );
      if (c) return c.person_id as string;
    }
    return e.userName
      ? (byName.get(e.userName.trim().toLowerCase()) ?? null)
      : null;
  };
}
export async function collectEvents(
  s: Store,
  deviceId: string,
  actor: string | null,
  reader?: DeviceReader,
  options: CollectOptions = {},
) {
  const d = required(s, "devices", deviceId);
  if (d.mode === "demo")
    return collectDemoEvents(s, deviceId, actor ?? "system");
  if (!reader) fail("Lettura reale non disponibile", 409);
  const relays = s.all(
    "SELECT id,number FROM relays WHERE device_id=? ORDER BY number",
    deviceId,
  );
  const fingerprint = options.secrets
    ? (kind: "rfid" | "pin", value: string) =>
        options.secrets!.fingerprint(kind, value)
    : undefined;
  const fetchLog = (page: number, datetime?: string) =>
    reader("eventsRead", page, datetime ? { datetime } : undefined).then((r) =>
      parsed("device_log", r.body, () => parseLogsPage(r.body, fingerprint)),
    );
  const read = await readAllPages(
    (page) => fetchLog(page),
    options.maxPages ?? 200,
    true,
  );
  type LogEntry = (typeof read.items)[number];
  // Merge of overlapping answers: every answer holds at most the real number of identical
  // events (same second, relay, outcome), so the largest count seen is the right one.
  const groups = new Map<string, LogEntry[]>();
  const merge = (items: LogEntry[]) => {
    const byKey = new Map<string, LogEntry[]>();
    for (const e of items) {
      const k = e.occurredAt + "|" + (e.relayNumber ?? 0) + "|" + e.outcome;
      byKey.set(k, [...(byKey.get(k) ?? []), e]);
    }
    for (const [k, list] of byKey) {
      const held = groups.get(k) ?? [];
      if (list.length > held.length)
        groups.set(k, [...held, ...list.slice(held.length)]);
    }
  };
  merge(read.items);
  // Firmware that ignores the index window always answers with the first page: walk the
  // log forward with the documented datetime range, starting after the newest event held
  // (or the newest already stored), until the device has nothing newer.
  let windows = 0,
    timeWalk = false,
    walkRefused = false,
    walkIgnored = false,
    walkExhausted = true;
  const newestOf = (items: LogEntry[]) =>
    items.reduce<string | null>(
      (m, e) => (m === null || e.occurredAt > m ? e.occurredAt : m),
      null,
    );
  if (read.items.length && read.items.length % PAGE_SIZE === 0) {
    timeWalk = true;
    const stored = s.get(
      "SELECT MAX(occurred_at) at FROM access_events WHERE device_id=? AND source='real'",
      deviceId,
    )?.at as string | null;
    let cursor = [newestOf(read.items)!, stored ?? ""].sort().at(-1)!;
    const end = deviceDateTime(new Date(Date.now() + 86400000));
    const maxWindows = options.maxWindows ?? 500;
    // Two hours of margin cover a device clock kept in UTC instead of Europe/Rome; without
    // margin as a second try when more than a page of events falls inside the margin.
    const margins = [2 * 3600000, 0];
    for (;;) {
      if (windows >= maxWindows) {
        walkExhausted = false;
        break;
      }
      let progressed = false,
        full = false;
      for (const margin of margins) {
        const from = deviceDateTime(new Date(Date.parse(cursor) - margin));
        let page: Awaited<ReturnType<typeof fetchLog>>;
        try {
          windows++;
          page = await fetchLog(1, from + "-" + end);
        } catch (error) {
          // The range is documented but not verified on firmware: if the very first
          // request is refused, keep what the index read returned.
          if (windows === 1) {
            walkRefused = true;
            break;
          }
          throw error;
        }
        merge(page.items);
        // Same first page as without a range: the firmware ignores the datetime filter.
        if (
          windows === 1 &&
          page.items.length >= PAGE_SIZE &&
          JSON.stringify(page.items[0]) === JSON.stringify(read.items[0])
        )
          walkIgnored = true;
        const newest = newestOf(page.items);
        if (newest && newest > cursor) {
          cursor = newest;
          progressed = true;
          full = page.items.length >= PAGE_SIZE;
          break;
        }
      }
      if (!progressed || !full) break;
    }
  }
  const items = [...groups.values()]
    .flat()
    .sort((a, b) =>
      a.occurredAt < b.occurredAt ? -1 : a.occurredAt > b.occurredAt ? 1 : 0,
    );
  const complete = timeWalk
    ? !walkRefused && !walkIgnored && walkExhausted
    : read.complete;
  const cutoff = options.retentionDays
    ? new Date(Date.now() - options.retentionDays * 86400000).toISOString()
    : null;
  let added = 0,
    attributed = 0,
    expired = 0;
  const result = s.transaction(() => {
    migrateEventKeys(s, deviceId);
    const match = personMatcher(s);
    const keys = eventKeys(deviceId, items, (e) => [
      e.occurredAt,
      e.relayNumber,
      e.outcome,
    ]);
    items.forEach((e, i) => {
      if (cutoff && e.occurredAt < cutoff) {
        expired++;
        return;
      }
      // Relay 0/unknown stays unattributed.
      const relay = relays.find((r) => r.number === e.relayNumber);
      const personId = match(e);
      const existing = s.get(
        "SELECT id,person_id FROM access_events WHERE dedup_key=?",
        keys[i],
      );
      if (existing) {
        if (!existing.person_id && personId) {
          s.run(
            "UPDATE access_events SET person_id=? WHERE id=?",
            personId,
            existing.id,
          );
          attributed++;
        }
        return;
      }
      s.run(
        "INSERT INTO access_events VALUES(?,?,?,?,?,?,?,?,?)",
        randomUUID(),
        deviceId,
        personId,
        relay?.id ?? null,
        e.remoteId,
        e.occurredAt,
        e.outcome,
        "real",
        keys[i],
      );
      added++;
      if (personId) attributed++;
    });
    const summary = {
      read: items.length,
      added,
      attributed,
      expired,
      pages: read.pages,
      windows,
      datetimeRefused: walkRefused,
      datetimeIgnored: walkIgnored,
      complete,
      stoppedBy: read.stoppedBy,
      automatic: actor === null,
    };
    // Automatic runs without news are not worth an immutable audit row every few minutes.
    if (actor !== null || added || attributed)
      s.audit(actor, "events.collect.real", deviceId, summary);
    s.run("UPDATE devices SET last_contact=? WHERE id=?", now(), deviceId);
    s.run(
      "INSERT INTO diagnostics VALUES(?,?,?,?,?)",
      randomUUID(),
      deviceId,
      "eventsCollect",
      JSON.stringify({ source: "real", success: true, ...summary }),
      now(),
    );
    return summary;
  });
  return {
    count: s.get(
      "SELECT COUNT(*) n FROM access_events WHERE device_id=?",
      deviceId,
    )!.n,
    read: result.read,
    added,
    attributed,
    expired,
    complete: result.complete,
    windows,
    datetimeUnsupported: walkRefused || walkIgnored,
    oldest: items.reduce<string | null>(
      (m, e) => (m === null || e.occurredAt < m ? e.occurredAt : m),
      null,
    ),
    newest: items.reduce<string | null>(
      (m, e) => (m === null || e.occurredAt > m ? e.occurredAt : m),
      null,
    ),
  };
}
export function seedDemo(s: Store, secrets: Secrets) {
  if (s.get("SELECT id FROM devices WHERE mode='demo'")) return;
  s.transaction(() => {
    for (const [model, name] of [
      ["i60K", "Ingresso principale"],
      ["i60", "Sala incontri"],
      ["A10", "Segreteria"],
      ["i62", "Cortile e salone"],
    ]) {
      const id = insertDevice(s, secrets, {
        name,
        model,
        host: model.toLowerCase() + ".demo.invalid",
        port: 80,
        protocol: "http",
        mode: "demo",
        approved: false,
      });
      collectEvents(s, id, "system");
    }
    for (const name of ["Anna Demo", "Marco Demo"])
      s.run(
        "INSERT INTO people VALUES(?,?,?,?,?,?)",
        randomUUID(),
        name,
        "Dati sintetici",
        1,
        1,
        now(),
      );
    s.run(
      "INSERT INTO access_groups VALUES(?,?,?)",
      randomUUID(),
      "Volontari",
      "Gruppo demo",
    );
    s.audit(null, "demo.seed");
  });
}
