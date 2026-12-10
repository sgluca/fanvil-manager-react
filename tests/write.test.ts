import { describe, it, expect } from "vitest";
import { randomBytes, randomUUID } from "node:crypto";
import { Store } from "../packages/database/src/index.ts";
import {
  Secrets,
  PAGE_SIZE,
  FanvilHttpClient,
  writeSpec,
  type WriteOperation,
} from "../packages/fanvil-core/src/index.ts";
import {
  insertDevice,
  preview,
  applyReal,
  type DeviceReader,
} from "../apps/api/src/services.ts";

const secrets = new Secrets(randomBytes(32).toString("hex"));
const target = {
  host: "192.168.50.10",
  port: 80,
  protocol: "http" as const,
  approved: true,
  writeApproved: true,
  username: "u",
  password: "p",
};

// Device state as the firmware would hold it: written cards/PINs appear in card_info reads.
function firmware(
  initial: { cards?: string[]; accept?: boolean; keep?: boolean } = {},
) {
  const cards = [...(initial.cards ?? [])],
    pins: string[] = [];
  const sent: WriteOperation[] = [];
  const writer = async (op: WriteOperation) => {
    sent.push(op);
    if (initial.accept === false)
      throw Object.assign(Error("rifiutata"), {
        code: "FANVIL_WRITE_REJECTED",
      });
    if (initial.keep === false) return {};
    if (op.kind === "cardAdd") cards.push(op.cardNumber);
    else pins.push(op.password);
    return {};
  };
  const reader: DeviceReader = async (operation, page) => {
    const slice = (a: any[]) =>
      a.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE);
    if (operation === "cardsRead")
      return {
        status: 200,
        body: {
          code: "200",
          card: slice(cards.map((c) => ({ name: "x", cardNumber: c }))),
          total: String(cards.length),
        },
      };
    if (operation === "pinsRead")
      return {
        status: 200,
        body: {
          code: "200",
          password: slice(
            pins.map((p, i) => ({ name: "x", password: p, refid: "r" + i })),
          ),
          total: String(pins.length),
        },
      };
    throw Error("operazione inattesa " + operation);
  };
  return { writer, reader, sent, cards };
}

function setup(model = "i62") {
  const s = new Store(":memory:");
  const deviceId = insertDevice(s, secrets, {
    name: "Ingresso reale",
    model,
    host: "x.invalid",
    port: 80,
    protocol: "http",
    mode: "real",
    approved: true,
  });
  s.run("UPDATE devices SET write_approved=1 WHERE id=?", deviceId);
  const person = randomUUID();
  s.run(
    "INSERT INTO people VALUES(?,?,?,?,?,?)",
    person,
    "Persona Test",
    "",
    1,
    1,
    new Date().toISOString(),
  );
  const relay = s.get(
    "SELECT id FROM relays WHERE device_id=? AND number=1",
    deviceId,
  )!.id;
  s.run(
    "INSERT INTO access_rules VALUES(?,?,?,?,?)",
    randomUUID(),
    person,
    null,
    deviceId,
    relay,
  );
  const credential = (kind: string, value: string) => {
    const id = randomUUID();
    s.run(
      "INSERT INTO credentials VALUES(?,?,?,?,?,?,?,?,?,?,?,?)",
      id,
      person,
      kind,
      secrets.encrypt(value),
      secrets.fingerprint(kind, value),
      "••••",
      "readable",
      null,
      0,
      "local",
      1,
      new Date().toISOString(),
    );
    return id;
  };
  return { s, deviceId, person, credential };
}

describe("Client di scrittura", () => {
  it("serializza solo aggiunte documentate di carta e PIN", () => {
    expect(
      writeSpec({ kind: "cardAdd", name: "A", cardNumber: "123", relay: "1" }),
    ).toEqual({
      method: "POST",
      path: "/api/card_info",
      body: {
        type: { cmd: "add" },
        card: [{ name: "A", cardNumber: "123", relay: "1", status: "enable" }],
      },
    });
    const pin = writeSpec({
      kind: "pinAdd",
      name: "A",
      password: "4242",
      refid: "fm1",
      relay: "all",
    });
    expect(pin.path).toBe("/api/password_info");
    expect(pin.body.type.cmd).toBe("add");
    expect(() => writeSpec({ kind: "cardDelete" } as any)).toThrow(
      "non ammessa",
    );
  });
  it("rifiuta senza rete se le scritture non sono abilitate o approvate", async () => {
    const op: WriteOperation = {
      kind: "cardAdd",
      name: "A",
      cardNumber: "1",
      relay: "1",
    };
    const off = new FanvilHttpClient({
      enabled: true,
      writeEnabled: false,
      cidrs: ["192.168.50.0/24"],
      timeoutMs: 100,
    });
    await expect(off.write(target, op)).rejects.toMatchObject({
      code: "FANVIL_WRITE_DISABLED",
    });
    const on = new FanvilHttpClient({
      enabled: true,
      writeEnabled: true,
      cidrs: ["192.168.50.0/24"],
      timeoutMs: 100,
    });
    await expect(
      on.write({ ...target, writeApproved: false }, op),
    ).rejects.toMatchObject({ code: "FANVIL_WRITE_NOT_APPROVED" });
  });
});

describe("Applicazione reale (solo aggiunte, verificata)", () => {
  it("aggiunge carta e PIN, li verifica rileggendo e non li ripropone", async () => {
    const { s, deviceId, credential } = setup();
    credential("rfid", "0011223344");
    credential("pin", "8642");
    const fw = firmware();
    const job = preview(s, secrets, deviceId, "test");
    expect(job.operations.map((o: any) => o.action)).toEqual([
      "upsert",
      "upsert",
    ]);
    const done = await applyReal(
      s,
      secrets,
      job.id,
      "test",
      fw.writer,
      fw.reader,
    );
    expect(done.status).toBe("applied");
    expect(done.operations.every((o: any) => o.status === "verified")).toBe(
      true,
    );
    expect(fw.sent.map((o) => o.kind).sort()).toEqual(["cardAdd", "pinAdd"]);
    // Only relay 1 of the i62 is granted: never "all".
    expect(fw.sent.every((o) => o.relay === "1")).toBe(true);
    expect(
      s.get(
        "SELECT state FROM device_capabilities WHERE device_id=? AND key='credentialWrite'",
        deviceId,
      )!.state,
    ).toBe("verified");
    expect(preview(s, secrets, deviceId, "test").operations).toEqual([]);
    const audit = s.get(
      "SELECT metadata FROM audit_logs WHERE action='sync.apply.real'",
    )!.metadata;
    expect(audit).not.toContain("0011223344");
    expect(audit).not.toContain("8642");
  });
  it("una scrittura rifiutata lascia l'anteprima fallita e riprovabile", async () => {
    const { s, deviceId, credential } = setup();
    credential("rfid", "5555");
    const job = preview(s, secrets, deviceId, "test");
    const rejected = firmware({ accept: false });
    const r = await applyReal(
      s,
      secrets,
      job.id,
      "test",
      rejected.writer,
      rejected.reader,
    );
    expect(r.status).toBe("failed");
    expect(r.error).toContain("FANVIL_WRITE_REJECTED");
    const ok = firmware();
    const retry = await applyReal(
      s,
      secrets,
      job.id,
      "test",
      ok.writer,
      ok.reader,
    );
    expect(retry.status).toBe("applied");
  });
  it("una scrittura accettata ma assente in rilettura non viene reinviata alla cieca", async () => {
    const { s, deviceId, credential } = setup();
    credential("rfid", "7777");
    const job = preview(s, secrets, deviceId, "test");
    const ghost = firmware({ keep: false });
    const r = await applyReal(
      s,
      secrets,
      job.id,
      "test",
      ghost.writer,
      ghost.reader,
    );
    expect(r.status).toBe("failed");
    expect(r.operations[0].status).toBe("unverified");
    await applyReal(s, secrets, job.id, "test", ghost.writer, ghost.reader);
    expect(ghost.sent).toHaveLength(1);
  });
  it("le revoche diventano rimozioni manuali: nessun comando di cancellazione", async () => {
    const { s, deviceId, credential } = setup();
    const c = credential("rfid", "9999");
    s.run(
      "INSERT INTO device_credentials VALUES(?,?,?,?,?,?)",
      randomUUID(),
      deviceId,
      c,
      "card:imported",
      "observed",
      "{}",
    );
    s.run("UPDATE credentials SET revoked=1 WHERE id=?", c);
    const job = preview(s, secrets, deviceId, "test");
    expect(job.operations).toMatchObject([
      { action: "remove", status: "manual" },
    ]);
    const fw = firmware({ cards: ["9999"] });
    const r = await applyReal(s, secrets, job.id, "test", fw.writer, fw.reader);
    expect(fw.sent).toHaveLength(0);
    expect(r.status).toBe("applied");
    expect(r.error).toContain("a mano");
    expect(fw.cards).toEqual(["9999"]);
  });
  it("gli import esistenti non vengono riscritti", async () => {
    const { s, deviceId, credential } = setup("i60K");
    const c = credential("rfid", "1234");
    s.run(
      "INSERT INTO device_credentials VALUES(?,?,?,?,?,?)",
      randomUUID(),
      deviceId,
      c,
      "row:abc#rfid",
      "observed",
      "{}",
    );
    expect(preview(s, secrets, deviceId, "test").operations).toEqual([]);
  });
});
