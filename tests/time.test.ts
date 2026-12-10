import { describe, it, expect } from "vitest";
import { romeLocalToIso, isoToRomeLocal } from "../apps/web/src/time.ts";

describe("Ora di Roma nei campi data/ora", () => {
  it("converte l'ora locale di Roma in UTC, con ora solare e legale", () => {
    expect(romeLocalToIso("2026-01-15T10:30")).toBe("2026-01-15T09:30:00.000Z");
    expect(romeLocalToIso("2026-07-15T10:30")).toBe("2026-07-15T08:30:00.000Z");
    // Day of the spring change: after 03:00 the offset is +2.
    expect(romeLocalToIso("2026-03-29T12:00")).toBe("2026-03-29T10:00:00.000Z");
  });
  it("«Al» include l'intero minuto indicato", () => {
    expect(romeLocalToIso("2026-01-15T10:30", true)).toBe(
      "2026-01-15T09:30:59.999Z",
    );
  });
  it("mostra una scadenza salvata nell'ora di Roma, andata e ritorno", () => {
    expect(isoToRomeLocal("2026-07-15T08:30:00.000Z")).toBe("2026-07-15T10:30");
    expect(isoToRomeLocal(null)).toBe("");
    expect(romeLocalToIso(isoToRomeLocal("2026-12-01T17:05:00.000Z"))).toBe(
      "2026-12-01T17:05:00.000Z",
    );
  });
});
