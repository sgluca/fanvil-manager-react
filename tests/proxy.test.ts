import { describe, it, expect } from "vitest";
import { randomBytes } from "node:crypto";
import { buildApp } from "../apps/api/src/app.ts";
import { Store } from "../packages/database/src/index.ts";

const build = (trustProxy: string | false) =>
  buildApp(
    {
      databasePath: ":memory:",
      encryptionKey: randomBytes(32).toString("hex"),
      sessionSecret: randomBytes(32).toString("hex"),
      production: false,
      origin: "http://localhost:3000",
      demo: false,
      realRead: false,
      cidrs: [],
      timeoutMs: 100,
      retentionDays: 90,
      eventCollectMinutes: 0,
      trustProxy,
    },
    new Store(":memory:"),
  );
const login = (app: Awaited<ReturnType<typeof build>>, forwardedFor: string) =>
  app.inject({
    method: "POST",
    url: "/api/auth/login",
    remoteAddress: "172.18.0.2",
    headers: { "x-forwarded-for": forwardedFor },
    payload: { username: "nessuno", password: "password-sbagliata" },
  });

describe("Rate limit del login dietro proxy", () => {
  it("conta i tentativi per client reale, non per l'indirizzo del proxy", async () => {
    const app = await build("loopback,linklocal,uniquelocal");
    try {
      for (let i = 0; i < 8; i++)
        expect((await login(app, "203.0.113.10")).statusCode).toBe(401);
      expect((await login(app, "203.0.113.10")).statusCode).toBe(429);
      // Another user behind the same proxy is not locked out.
      expect((await login(app, "203.0.113.11")).statusCode).toBe(401);
    } finally {
      await app.close();
    }
  }, 30000);
  it("senza fiducia nel proxy ignora X-Forwarded-For", async () => {
    const app = await build(false);
    try {
      for (let i = 0; i < 8; i++)
        expect((await login(app, `203.0.113.${i}`)).statusCode).toBe(401);
      expect((await login(app, "203.0.113.99")).statusCode).toBe(429);
    } finally {
      await app.close();
    }
  }, 30000);
});
