import { beforeAll, afterAll, describe, it, expect } from "vitest";
import { randomBytes, randomUUID } from "node:crypto";
import { hash } from "argon2";
import { buildApp } from "../apps/api/src/app.ts";
import { Store } from "../packages/database/src/index.ts";

const password = "flows-test-password-2026";
const s = new Store(":memory:");
let app: Awaited<ReturnType<typeof buildApp>>,
  cookie = "",
  csrf = "",
  adminId = "";
const call = (method: string, url: string, payload?: unknown, c = cookie) =>
  app.inject({
    method: method as any,
    url: "/api" + url,
    payload: payload as any,
    headers: { cookie: c, "x-csrf-token": csrf },
  });
const login = async (username: string) => {
  const r = await app.inject({
    method: "POST",
    url: "/api/auth/login",
    payload: { username, password },
  });
  expect(r.statusCode).toBe(200);
  return {
    cookie: r.headers["set-cookie"]!.toString().split(";")[0],
    csrf: r.json().csrf as string,
  };
};
const stagingBatch = (deviceId: string, items: [string, string, string][]) => {
  const batch = randomUUID();
  s.run(
    "INSERT INTO staging_batches VALUES(?,?,?,?)",
    batch,
    deviceId,
    "pending",
    new Date().toISOString(),
  );
  for (const [remoteId, name, kind] of items)
    s.run(
      "INSERT INTO staging_items VALUES(?,?,?,?,?,?,?,?,?)",
      randomUUID(),
      batch,
      remoteId,
      name,
      kind,
      null,
      "fp-" + randomUUID(),
      "••••" + remoteId.slice(-2),
      "unrecoverable",
    );
  return batch;
};
beforeAll(async () => {
  adminId = randomUUID();
  const pwHash = await hash(password);
  s.run(
    "INSERT INTO admin_users(id,username,password_hash,role) VALUES(?,?,?,?)",
    adminId,
    "admin",
    pwHash,
    "admin",
  );
  s.run(
    "INSERT INTO admin_users(id,username,password_hash,role) VALUES(?,?,?,?)",
    randomUUID(),
    "operatore1",
    pwHash,
    "operatore",
  );
  app = await buildApp(
    {
      databasePath: ":memory:",
      encryptionKey: randomBytes(32).toString("hex"),
      sessionSecret: randomBytes(32).toString("hex"),
      production: false,
      origin: "http://localhost:3000",
      demo: true,
      realRead: false,
      cidrs: [],
      timeoutMs: 100,
      retentionDays: 90,
      eventCollectMinutes: 0,
    },
    s,
  );
  ({ cookie, csrf } = await login("admin"));
}, 30000);
afterAll(async () => {
  await app?.close();
  s.close();
});
const demoDevice = () =>
  s.get("SELECT * FROM devices WHERE mode='demo' ORDER BY name LIMIT 1")!;

describe("Flussi operativi", () => {
  it("carta e PIN nuovi con lo stesso nome diventano una sola persona", async () => {
    const d = demoDevice();
    const batch = stagingBatch(d.id, [
      ["card:aa01", "Mario Nuovo", "rfid"],
      ["pin:bb02", "Mario Nuovo", "pin"],
    ]);
    const r = await call("POST", "/imports/" + batch + "/reconcile", {
      confirm: true,
      mappings: {},
    });
    expect(r.statusCode).toBe(200);
    expect(r.json().result).toMatchObject({ people: 1, credentials: 2 });
    expect(
      s.get("SELECT COUNT(*) n FROM people WHERE name='Mario Nuovo'")!.n,
    ).toBe(1);
  });
  it("una nuova importazione supera quella in attesa dello stesso dispositivo", async () => {
    const d = demoDevice();
    const old = stagingBatch(d.id, [["card:cc03", "Persona Vecchia", "rfid"]]);
    const imp = await call("POST", "/devices/" + d.id + "/import", {
      confirm: true,
    });
    expect(imp.statusCode).toBe(200);
    expect(
      s.get("SELECT status FROM staging_batches WHERE id=?", old)!.status,
    ).toBe("superseded");
    const r = await call("POST", "/imports/" + old + "/reconcile", {
      confirm: true,
      mappings: {},
    });
    expect(r.statusCode).toBe(409);
    expect(r.json().error).toContain("più recente");
  });
  it("rimuovere un dispositivo elimina anche i permessi sui suoi relay", async () => {
    const d = s.get(
      "SELECT * FROM devices WHERE mode='demo' ORDER BY name DESC LIMIT 1",
    )!;
    const relay = s.get("SELECT id FROM relays WHERE device_id=?", d.id)!;
    const person = s.get("SELECT id FROM people LIMIT 1")!;
    s.run(
      "INSERT INTO access_rules VALUES(?,?,?,?,?)",
      randomUUID(),
      person.id,
      null,
      d.id,
      relay.id,
    );
    const r = await call("DELETE", "/devices/" + d.id);
    expect(r.statusCode).toBe(200);
    expect(r.json().rules).toBeGreaterThanOrEqual(1);
    expect(
      s.get("SELECT COUNT(*) n FROM access_rules WHERE device_id=?", d.id)!.n,
    ).toBe(0);
  });
  it("modificare un utente disconnette solo se cambia l'accesso; l'admin resta collegato", async () => {
    const op = await login("operatore1");
    const opId = s.get(
      "SELECT id FROM admin_users WHERE username='operatore1'",
    )!.id;
    // Unchanged role: the operator keeps the session.
    expect(
      (await call("PATCH", "/users/" + opId, { role: "operatore" })).statusCode,
    ).toBe(200);
    expect(
      (await call("GET", "/auth/me", undefined, op.cookie)).statusCode,
    ).toBe(200);
    // Role change: the operator is signed out.
    expect(
      (await call("PATCH", "/users/" + opId, { role: "lettura" })).statusCode,
    ).toBe(200);
    expect(
      (await call("GET", "/auth/me", undefined, op.cookie)).statusCode,
    ).toBe(401);
    // An admin changing their own password stays signed in here.
    expect(
      (
        await call("PATCH", "/users/" + adminId, {
          password: "another-password-2026",
        })
      ).statusCode,
    ).toBe(200);
    expect((await call("GET", "/auth/me")).statusCode).toBe(200);
  });
  it("approvazione scritture: solo con letture approvate, annullata se cambia indirizzo; apply bloccato senza FANVIL_WRITE_ENABLED", async () => {
    const created = await call("POST", "/devices", {
      name: "Citofono scrittura",
      model: "i60K",
      host: "192.168.1.20",
      port: 80,
      protocol: "http",
      mode: "real",
      approved: false,
    });
    expect(created.statusCode).toBe(201);
    const id = created.json().id;
    expect(created.json().writeApproved).toBe(false);
    // Without read approval write approval is not granted.
    let r = await call("PATCH", "/devices/" + id, { writeApproved: true });
    expect(r.json().writeApproved).toBe(false);
    r = await call("PATCH", "/devices/" + id, {
      approved: true,
      writeApproved: true,
    });
    expect(r.json().writeApproved).toBe(true);
    r = await call("PATCH", "/devices/" + id, { host: "192.168.1.21" });
    expect(r.json().writeApproved).toBe(false);
    await call("PATCH", "/devices/" + id, { writeApproved: true });
    const job = await call("POST", "/devices/" + id + "/sync/preview", {
      confirm: true,
    });
    expect(job.statusCode).toBe(200);
    const apply = await call("POST", "/sync/" + job.json().id + "/apply", {
      confirm: true,
    });
    expect(apply.statusCode).toBe(409);
    expect(apply.json().error).toContain("FANVIL_WRITE_ENABLED");
  });
  it("il conteggio sync da verificare ignora le anteprime dei dispositivi reali", async () => {
    const real = randomUUID();
    s.run(
      "INSERT INTO devices(id,name,model,host,port,protocol,mode,approved,created_at) VALUES(?,?,?,?,?,?,?,?,?)",
      real,
      "Reale",
      "i60",
      "192.168.1.10",
      80,
      "http",
      "real",
      0,
      new Date().toISOString(),
    );
    const before = (await call("GET", "/dashboard")).json().pending;
    s.run(
      "INSERT INTO sync_jobs VALUES(?,?,?,?,?,?)",
      randomUUID(),
      real,
      "preview",
      "x",
      new Date().toISOString(),
      null,
    );
    expect((await call("GET", "/dashboard")).json().pending).toBe(before);
  });
});
