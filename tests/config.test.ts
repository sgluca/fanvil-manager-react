import { afterEach, describe, expect, it, vi } from "vitest";
import { configFromEnv } from "../apps/api/src/config.ts";

afterEach(() => vi.unstubAllEnvs());
function production() {
  vi.stubEnv("NODE_ENV", "production");
  vi.stubEnv("ENCRYPTION_KEY", "ab".repeat(32));
  vi.stubEnv("SESSION_SECRET", "cd".repeat(32));
  vi.stubEnv("PUBLIC_ORIGIN", "https://fanvil.test.invalid");
}
describe("Validazione runtime indipendente dalla build Compose", () => {
  it("rifiuta chiave o segreto vuoti anche quando Compose permette il parsing", () => {
    production();
    vi.stubEnv("ENCRYPTION_KEY", "");
    expect(() => configFromEnv()).toThrow("ENCRYPTION_KEY");
    vi.stubEnv("ENCRYPTION_KEY", "ab".repeat(32));
    vi.stubEnv("SESSION_SECRET", "");
    expect(() => configFromEnv()).toThrow("SESSION_SECRET");
  });
  it("rifiuta origine mancante o HTTP in produzione", () => {
    production();
    vi.stubEnv("PUBLIC_ORIGIN", "");
    expect(() => configFromEnv()).toThrow("HTTPS");
    vi.stubEnv("PUBLIC_ORIGIN", "http://fanvil.test.invalid");
    expect(() => configFromEnv()).toThrow("HTTPS");
  });
  it("normalizza gli spazi tra reti CIDR nella configurazione", () => {
    production();
    vi.stubEnv("FANVIL_ALLOWED_CIDRS", " 192.168.42.9/32, 192.168.43.0/24 , ");
    expect(configFromEnv().cidrs).toEqual([
      "192.168.42.9/32",
      "192.168.43.0/24",
    ]);
  });
  it("accetta configurazione di produzione completa senza attivare scritture reali", () => {
    production();
    vi.stubEnv("FANVIL_READ_ENABLED", "false");
    vi.stubEnv("FANVIL_WRITE_ENABLED", "true");
    const config = configFromEnv();
    expect(config.production).toBe(true);
    expect(config.realRead).toBe(false);
    expect(config.realWrite).toBe(false);
  });
  it("abilita le scritture solo insieme alle letture reali", () => {
    production();
    vi.stubEnv("FANVIL_WRITE_ENABLED", "true");
    vi.stubEnv("FANVIL_READ_ENABLED", "true");
    expect(configFromEnv().realWrite).toBe(true);
    vi.stubEnv("FANVIL_WRITE_ENABLED", "false");
    expect(configFromEnv().realWrite).toBe(false);
  });
});
describe("Proxy di Coolify", () => {
  it("per default si fida solo di proxy in reti private o loopback", () => {
    production();
    expect(configFromEnv().trustProxy).toBe("loopback,linklocal,uniquelocal");
  });
  it("accetta false o un elenco esplicito e rifiuta valori non validi", () => {
    production();
    vi.stubEnv("TRUST_PROXY", "false");
    expect(configFromEnv().trustProxy).toBe(false);
    vi.stubEnv("TRUST_PROXY", " 10.0.1.0/24 , 127.0.0.1 ");
    expect(configFromEnv().trustProxy).toBe("10.0.1.0/24,127.0.0.1");
    vi.stubEnv("TRUST_PROXY", "10.0.0.0/8;rm");
    expect(() => configFromEnv()).toThrow("TRUST_PROXY");
  });
});
