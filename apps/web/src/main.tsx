import React, { useState, useEffect, useCallback } from "react";
import { createRoot } from "react-dom/client";
import "./style.css";
import { romeLocalToIso, isoToRomeLocal } from "./time.ts";
type Item = Record<string, any>;
type Field = {
  key: string;
  label: string;
  type?: string;
  options?: { value: string; label: string }[];
  required?: boolean;
  value?: any;
  hint?: string;
};
const sections = [
  "Dashboard",
  "Dispositivi",
  "Persone",
  "Credenziali",
  "Gruppi e Permessi",
  "Eventi",
  "Sincronizzazioni",
  "Impostazioni",
];
const paths = [
  "M3 3h7v7H3z M14 3h7v7h-7z M3 14h7v7H3z M14 14h7v7h-7z",
  "M5 3h14v18H5z M9 7h6 M9 11h6 M15 17h.01",
  "M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2 M9 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8 M17 4a4 4 0 0 1 0 8 M22 21v-2a4 4 0 0 0-3-3.87",
  "M8 15a6 6 0 1 1 4-10l9 9v4h-4v-3h-3l-3-3 M7 7h.01",
  "M3 7h7l2 3h9v10H3z M3 7V4h7l2 3",
  "M4 5h16v16H4z M8 2v6 M16 2v6 M4 11h16 M8 15h3 M8 18h7",
  "M3 11a9 9 0 0 1 15-6l3 3 M21 3v5h-5 M21 13a9 9 0 0 1-15 6l-3-3 M3 21v-5h5",
  "M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8 M12 2v3 M12 19v3 M2 12h3 M19 12h3 M5 5l2 2 M17 17l2 2 M19 5l-2 2 M7 17l-2 2",
];
function Icon({ index = 0 }: { index?: number }) {
  return (
    <svg
      width="20"
      height="20"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.6"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d={paths[index]} />
    </svg>
  );
}
const date = (v: string | null) =>
  v
    ? new Intl.DateTimeFormat("it-IT", {
        dateStyle: "short",
        timeStyle: "short",
        timeZone: "Europe/Rome",
      }).format(new Date(v))
    : "Mai contattato";
function Badge({
  children,
  tone = "neutral",
}: {
  children: React.ReactNode;
  tone?: string;
}) {
  return <span className={"badge " + tone}>{children}</span>;
}
function Empty({ text = "Nessun elemento presente" }: { text?: string }) {
  return (
    <div className="empty">
      <Icon index={5} />
      <p>{text}</p>
    </div>
  );
}
function App() {
  const [session, setSession] = useState<Item | null>(null),
    [boot, setBoot] = useState(true),
    [error, setError] = useState(""),
    [notice, setNotice] = useState(""),
    [busy, setBusy] = useState(false),
    [loading, setLoading] = useState(false);
  const [page, setPage] = useState("Dashboard"),
    [search, setSearch] = useState(""),
    [mobile, setMobile] = useState(false),
    [data, setData] = useState<Item>({}),
    [modal, setModal] = useState<{
      title: string;
      fields: Field[];
      submit: (v: Item) => Promise<void>;
      description?: string;
    } | null>(null),
    [detail, setDetail] = useState<{
      title: string;
      content: React.ReactNode;
    } | null>(null);
  const [accessEdit, setAccessEdit] = useState<{
    kind: "person" | "group";
    id: string;
  } | null>(null);
  const [eventFilters, setEventFilters] = useState({
    deviceId: "",
    personId: "",
    relayId: "",
    outcome: "",
    from: "",
    to: "",
    page: 1,
  });
  // Back to the login screen with nothing from the previous session left open.
  const signOut = useCallback((message = "") => {
    setSession(null);
    setData({});
    setModal(null);
    setDetail(null);
    setAccessEdit(null);
    setNotice("");
    setBusy(false);
    setError(message);
  }, []);
  const api = useCallback(
    async (path: string, method = "GET", body?: unknown) => {
      const res = await fetch("/api" + path, {
        method,
        headers: {
          ...(body ? { "content-type": "application/json" } : {}),
          ...(session?.csrf ? { "x-csrf-token": session.csrf } : {}),
        },
        ...(body ? { body: JSON.stringify(body) } : {}),
      });
      if (!res.ok) {
        let message = "Richiesta non riuscita";
        try {
          message = (await res.json()).error ?? message;
        } catch {
          /* no body */
        }
        if (res.status === 401)
          signOut("Sessione scaduta: accedi di nuovo per continuare.");
        throw Error(message);
      }
      return res.json();
    },
    [session?.csrf, signOut],
  );
  useEffect(() => {
    fetch("/api/auth/me")
      .then(async (r) => {
        if (r.ok) setSession(await r.json());
      })
      .catch(() => setError("Connessione al server non disponibile"))
      .finally(() => setBoot(false));
  }, []);
  // Success notices fade after a while; errors stay until dismissed.
  useEffect(() => {
    if (!notice) return;
    const t = setTimeout(() => setNotice(""), 8000);
    return () => clearTimeout(t);
  }, [notice]);
  const eventParams = useCallback(() => {
    const p = new URLSearchParams();
    for (const [k, v] of Object.entries(eventFilters))
      if (v)
        p.set(
          k,
          k === "from" || k === "to"
            ? romeLocalToIso(String(v), k === "to")
            : String(v),
        );
    return p;
  }, [eventFilters]);
  const reload = useCallback(async () => {
    if (!session) return;
    setLoading(true);
    try {
      const endpoints = [
        "dashboard",
        "devices",
        "people",
        "credentials",
        "groups",
        "rules",
        "sync",
        "imports",
        "device-credentials",
        "settings",
      ];
      if (session.user.role === "admin") endpoints.push("users", "audit");
      const values = await Promise.all(endpoints.map((p) => api("/" + p)));
      setData(Object.fromEntries(endpoints.map((p, i) => [p, values[i]])));
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setLoading(false);
    }
  }, [api, session]);
  useEffect(() => {
    void reload();
  }, [reload]);
  useEffect(() => {
    if (session && page === "Eventi") {
      setLoading(true);
      api("/events?" + eventParams())
        .then((r) => setData((d) => ({ ...d, events: r })))
        .catch((e) => setError(e.message))
        .finally(() => setLoading(false));
    }
  }, [api, session, page, eventParams]);
  // Events are collected automatically on the server: keep the list current.
  useEffect(() => {
    if (!session || page !== "Eventi") return;
    const timer = setInterval(() => {
      api("/events?" + eventParams())
        .then((r) => setData((d) => ({ ...d, events: r })))
        .catch(() => undefined);
    }, 60000);
    return () => clearInterval(timer);
  }, [api, session, page, eventParams]);
  const act = async (
    fn: () => Promise<unknown>,
    message = "Operazione completata",
  ) => {
    setError("");
    setBusy(true);
    try {
      const result = (await fn()) as { notice?: string } | undefined;
      setNotice(result?.notice ?? message);
      await reload();
      return true;
    } catch (e) {
      setError((e as Error).message);
      return false;
    } finally {
      setBusy(false);
    }
  };
  const write = session?.user.role !== "lettura",
    admin = session?.user.role === "admin";
  // Reads of a real device (inspector, import, events, card capture, editing it) are admin-only.
  const canRead = (d: Item) => d.mode === "demo" || admin;
  const devices: Item[] = data.devices ?? [],
    people: Item[] = data.people ?? [],
    credentials: Item[] = data.credentials ?? [],
    groups: Item[] = data.groups ?? [],
    rules: Item[] = data.rules ?? [];
  const opts = (items: Item[], label = "name") =>
    items.map((v) => ({ value: v.id, label: v[label] }));
  const nameOf = (items: Item[], key: string) =>
    items.find((i) => i.id === key)?.name ?? "—";
  // Device/relay reachable by a person through direct rules or group memberships.
  const accessOf = (personId: string) => {
    const groupIds = groups
      .filter((g) => g.members.some((m: Item) => m.id === personId))
      .map((g) => g.id);
    const seen = new Set<string>();
    return rules
      .filter(
        (r) =>
          r.person_id === personId ||
          (r.group_id && groupIds.includes(r.group_id)),
      )
      .filter((r) => !seen.has(r.relay_id) && seen.add(r.relay_id))
      .map((r) => {
        const d = devices.find((x) => x.id === r.device_id);
        const relay = d?.relays.find((l: Item) => l.id === r.relay_id);
        return {
          key: r.relay_id,
          label:
            (d?.name ?? "—") +
            (d && d.relays.length > 1 ? " / " + (relay?.name ?? "") : ""),
          via: r.group_id ? nameOf(groups, r.group_id) : null,
        };
      });
  };
  const AccessBadges = ({ personId }: { personId: string }) => {
    const list = accessOf(personId);
    return list.length ? (
      <>
        {list.map((a) => (
          <Badge key={a.key} tone="green">
            <span
              title={a.via ? "tramite gruppo " + a.via : "permesso diretto"}
            >
              {a.label}
            </span>
          </Badge>
        ))}
      </>
    ) : (
      <span className="muted">Nessun permesso</span>
    );
  };
  const filtered = (items: Item[]) =>
    items.filter((r) =>
      [r.name, r.person_name, r.masked, r.model, r.host, r.notes, r.kind]
        .filter((v) => typeof v === "string")
        .join(" ")
        .toLowerCase()
        .includes(search.trim().toLowerCase()),
    );
  const openForm = (
    title: string,
    fields: Field[],
    submit: (v: Item) => Promise<unknown>,
    description?: string,
    after?: (result: any) => void,
  ) => {
    setError("");
    setModal({
      title,
      fields,
      description,
      submit: async (v) => {
        let result: unknown;
        if (await act(async () => (result = await submit(v)))) {
          setModal(null);
          after?.(result);
        }
      },
    });
  };
  const editAccess = (kind: "person" | "group", id: string) => {
    setError("");
    setAccessEdit({ kind, id });
  };
  const confirm = (
    title: string,
    description: string,
    fn: () => Promise<unknown>,
  ) =>
    openForm(
      title,
      [
        {
          key: "confirm",
          label: "Confermo questa operazione",
          type: "checkbox",
          required: true,
        },
      ],
      fn,
      description,
    );
  const deviceForm = (d?: Item) =>
    openForm(
      d ? "Modifica dispositivo" : "Nuovo dispositivo",
      [
        { key: "name", label: "Nome", required: true, value: d?.name },
        // Model and mode are fixed at registration: not offered when editing.
        ...(d
          ? []
          : [
              {
                key: "model",
                label: "Modello",
                type: "select",
                options: ["i60K", "i60", "A10", "i62"].map((v) => ({
                  value: v,
                  label: v,
                })),
              },
              {
                key: "mode",
                label: "Modalità",
                type: "select",
                options: [
                  ...(session?.demo
                    ? [{ value: "demo", label: "Demo — simulazione locale" }]
                    : []),
                  {
                    value: "real",
                    label: "Reale — nessuna scrittura abilitata",
                  },
                ],
                value: session?.demo ? "demo" : "real",
              },
            ]),
        { key: "host", label: "IP o hostname", required: true, value: d?.host },
        { key: "port", label: "Porta", type: "number", value: d?.port ?? 80 },
        {
          key: "protocol",
          label: "Protocollo",
          type: "select",
          options: [
            { value: "http", label: "HTTP" },
            { value: "https", label: "HTTPS" },
          ],
          value: d?.protocol,
        },
        ...(admin
          ? [
              {
                key: "approved",
                label: "Approva dispositivo per letture nella LAN autorizzata",
                type: "checkbox",
                value: !!d?.approved,
              },
              ...(d?.mode === "real" && d.model !== "A10"
                ? [
                    {
                      key: "writeApproved",
                      label:
                        "Approva scritture: aggiunta di carte e PIN (mai cancellazioni)",
                      type: "checkbox",
                      value: !!d.writeApproved,
                      hint: "Richiede l’approvazione letture e FANVIL_WRITE_ENABLED=true. Si annulla se cambiano indirizzo, porta o protocollo.",
                    },
                  ]
                : []),
              {
                key: "username",
                label: "Utente API",
                hint: d
                  ? "Lascia vuoto per conservare il valore attuale"
                  : "Necessario per i dispositivi reali: senza credenziali ogni lettura fallisce",
              },
              {
                key: "password",
                label: "Password API",
                type: "password",
                hint: "Cifrata nel database; mai restituita dalla API",
              },
            ]
          : []),
      ],
      (v) => {
        if (!v.username) delete v.username;
        if (!v.password) delete v.password;
        return api("/devices" + (d ? "/" + d.id : ""), d ? "PATCH" : "POST", v);
      },
      d
        ? "Modello " +
            d.model +
            " e modalità " +
            (d.mode === "demo" ? "demo" : "reale") +
            " sono fissati alla registrazione. Nessuna chiamata automatica al dispositivo."
        : "Modello e modalità non saranno più modificabili. Nessuna chiamata automatica al dispositivo.",
    );
  const personForm = (p?: Item) =>
    openForm(
      p ? "Modifica persona" : "Nuova persona",
      [
        {
          key: "name",
          label: "Nome e cognome",
          required: true,
          value: p?.name,
        },
        { key: "notes", label: "Note", type: "textarea", value: p?.notes },
        {
          key: "active",
          label: "Persona attiva",
          type: "checkbox",
          value: p ? !!p.active : true,
        },
      ],
      (v) => api("/people" + (p ? "/" + p.id : ""), p ? "PATCH" : "POST", v),
      undefined,
      // A new person is useless without access: go straight to choosing it.
      (r) => !p && r?.id && editAccess("person", r.id),
    );
  const inspect = async (d: Item, operation = "deviceInfo") =>
    act(() => runInspect(d, operation));
  const runInspect = async (d: Item, operation: string) => {
    const r = await api("/devices/" + d.id + "/inspect", "POST", {
      operation,
    });
    setDetail({
      title: "API Inspector · " + d.name,
      content: (
        <>
          <p>Fonte: {r.source}. Stato fisico porta: sconosciuto.</p>
          <pre>{JSON.stringify(r, null, 2)}</pre>
        </>
      ),
    });
    return { notice: "Lettura completata" };
  };
  const download = async (path: string, filename: string, method = "GET") =>
    act(async () => {
      const r = await fetch("/api" + path, {
        method,
        headers:
          method === "POST"
            ? {
                "content-type": "application/json",
                "x-csrf-token": session!.csrf,
              }
            : {},
        ...(method === "POST"
          ? { body: JSON.stringify({ confirm: true }) }
          : {}),
      });
      if (!r.ok) throw Error("Esportazione non disponibile");
      const url = URL.createObjectURL(await r.blob());
      const a = document.createElement("a");
      a.href = url;
      a.download = filename;
      a.click();
      URL.revokeObjectURL(url);
    }, "Download preparato");
  if (boot)
    return (
      <div className="boot" role="status">
        Caricamento Fanvil Manager…
      </div>
    );
  if (!session)
    return (
      <main className="login">
        <div className="login-brand">
          <div className="brand-mark">
            <Icon index={1} />
          </div>
          <span>
            FANVIL <b>MANAGER</b>
          </span>
        </div>
        <div className="login-card">
          <Badge tone="green">Gestione accessi · Self-hosted</Badge>
          <h1>
            Un unico punto.
            <br />
            Tutti i tuoi accessi.
          </h1>
          <p>Accedi alla console di gestione dei citofoni.</p>
          {error && (
            <div role="alert" className="alert error">
              {error}
            </div>
          )}
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              const f = new FormData(e.currentTarget);
              setBusy(true);
              setError("");
              try {
                setSession(
                  await api("/auth/login", "POST", {
                    username: f.get("username"),
                    password: f.get("password"),
                  }),
                );
              } catch (e) {
                setError((e as Error).message);
              } finally {
                setBusy(false);
              }
            }}
          >
            <label>
              Nome utente
              <input name="username" required autoComplete="username" />
            </label>
            <label>
              Password
              <input
                name="password"
                type="password"
                required
                autoComplete="current-password"
              />
            </label>
            <button className="primary wide" disabled={busy}>
              {busy ? "Accesso in corso…" : "Accedi alla console →"}
            </button>
          </form>
          <small>
            Credenziali iniziali create dall’amministratore tramite CLI.
          </small>
        </div>
        <p className="login-foot">
          Fanvil Manager · I tuoi dati, nella tua rete.
        </p>
      </main>
    );
  const dashboard = data.dashboard ?? {};
  const eventsTable = (events: Item[]) => (
    <div className="table-scroll">
      <table>
        <thead>
          <tr>
            <th>Data e ora · Roma</th>
            <th>Dispositivo / Relay</th>
            <th>Persona</th>
            <th>Esito</th>
            <th>Provenienza</th>
          </tr>
        </thead>
        <tbody>
          {events.map((e) => (
            <tr key={e.id}>
              <td>{date(e.occurred_at)}</td>
              <td>
                <strong>{e.device_name ?? nameOf(devices, e.device_id)}</strong>
                <small>{e.relay_name ?? "Relay non identificato"}</small>
              </td>
              <td>{e.person_name ?? "Non identificata"}</td>
              <td>
                <Badge tone={e.outcome === "granted" ? "green" : "amber"}>
                  {e.outcome === "granted"
                    ? "Consentito"
                    : e.outcome === "denied"
                      ? "Negato"
                      : "Sconosciuto"}
                </Badge>
              </td>
              <td>
                <Badge>{e.source === "mock" ? "Demo" : e.source}</Badge>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      {!events.length && (
        <Empty text="Nessun evento per i filtri selezionati" />
      )}
    </div>
  );
  return (
    <div className="shell">
      <aside className={mobile ? "sidebar open" : "sidebar"}>
        <a
          className="brand"
          href="#"
          onClick={(e) => {
            e.preventDefault();
            setPage("Dashboard");
          }}
        >
          <span className="brand-mark">
            <Icon index={1} />
          </span>
          <span>
            FANVIL<b>MANAGER</b>
          </span>
        </a>
        <div className="workspace">
          <span className="workspace-icon">P</span>
          <div>
            Gestione accessi<small>Console locale</small>
          </div>
          <span className="online-dot" />
        </div>
        <small className="nav-label">WORKSPACE</small>
        <nav aria-label="Navigazione principale">
          {sections.map((s, i) => (
            <button
              key={s}
              aria-current={page === s ? "page" : undefined}
              className={page === s ? "selected" : ""}
              onClick={() => {
                setPage(s);
                setSearch("");
                setMobile(false);
                setError("");
                setNotice("");
              }}
            >
              <Icon index={i} />
              {s}
              {s === "Dispositivi" && (
                <span className="nav-count">{devices.length}</span>
              )}
            </button>
          ))}
        </nav>
        <div className="sidebar-bottom">
          <div className="safety">
            <span>◈</span>
            <div>
              Controllo nella tua rete
              <small>
                {session.realWrite
                  ? "Scritture: solo aggiunte verificate"
                  : "Scritture hardware bloccate"}
              </small>
            </div>
          </div>
          <div className="profile">
            <span className="avatar">
              {session.user.username.slice(0, 2).toUpperCase()}
            </span>
            <div>
              {session.user.username}
              <small>{session.user.role}</small>
            </div>
            <button
              aria-label="Esci"
              title="Esci"
              disabled={busy}
              onClick={() =>
                void api("/auth/logout", "POST", { confirm: true })
                  .catch(() => undefined)
                  .finally(() => signOut())
              }
            >
              ↪
            </button>
          </div>
        </div>
      </aside>
      <div className="main">
        <header className="topbar">
          <button
            className="mobile-menu"
            aria-label="Apri navigazione"
            onClick={() => setMobile(!mobile)}
          >
            ☰
          </button>
          <span>
            Workspace <span className="slash">/</span> <strong>{page}</strong>
          </span>
          <div className="top-actions">
            <Badge tone={session.demo ? "amber" : "green"}>
              {session.demo
                ? session.realRead
                  ? "DEMO + LETTURE REALI"
                  : "AMBIENTE DEMO"
                : "AMBIENTE LOCALE"}
            </Badge>
            <span className="top-date">Europe/Rome</span>
          </div>
        </header>
        <main className="content">
          <div className="page-heading">
            <div>
              <div className="eyebrow">CONTROLLO ACCESSI</div>
              <h1>{page === "Dashboard" ? "Panoramica" : page}</h1>
              <p>
                {
                  (
                    {
                      Dashboard: "La tua rete di accesso, sotto controllo.",
                      Dispositivi:
                        "Inventario, relay e compatibilità delle API.",
                      Persone: "Un’anagrafica unica per tutte le tue persone.",
                      Credenziali:
                        "RFID e PIN, protetti e sempre riconoscibili.",
                      "Gruppi e Permessi":
                        "Definisci chi può accedere e a quali ingressi.",
                      Eventi: "Consulta gli accessi e la provenienza dei dati.",
                      Sincronizzazioni:
                        "Confronta, riconcilia e applica nella demo.",
                      Impostazioni:
                        "Sicurezza, amministrazione e continuità dei dati.",
                    } as Item
                  )[page]
                }
              </p>
            </div>
            <div className="heading-actions">
              <button disabled={loading || busy} onClick={() => void reload()}>
                ↻ Aggiorna
              </button>
              {write && page === "Dispositivi" && (admin || session.demo) && (
                <button className="primary" onClick={() => deviceForm()}>
                  ＋ Nuovo dispositivo
                </button>
              )}
              {write && page === "Persone" && (
                <button className="primary" onClick={() => personForm()}>
                  ＋ Nuova persona
                </button>
              )}
              {write && page === "Credenziali" && (
                <button
                  className="primary"
                  disabled={!people.length}
                  onClick={() =>
                    openForm(
                      "Nuova credenziale",
                      [
                        {
                          key: "personId",
                          label: "Persona",
                          type: "select",
                          options: opts(people),
                          required: true,
                        },
                        {
                          key: "kind",
                          label: "Tipo",
                          type: "select",
                          options: [
                            { value: "rfid", label: "RFID" },
                            { value: "pin", label: "PIN" },
                          ],
                        },
                        {
                          key: "value",
                          label: "Valore",
                          type: "password",
                          hint: "Non verrà più mostrato in chiaro",
                        },
                        {
                          key: "readability",
                          label: "Leggibilità",
                          type: "select",
                          options: [
                            { value: "readable", label: "Disponibile" },
                            {
                              value: "unrecoverable",
                              label: "Esistente ma non recuperabile",
                            },
                          ],
                        },
                        {
                          key: "expiresAt",
                          label: "Scadenza",
                          type: "datetime-local",
                        },
                      ],
                      (v) => {
                        if (!v.value) delete v.value;
                        v.expiresAt = v.expiresAt
                          ? romeLocalToIso(v.expiresAt)
                          : null;
                        return api("/credentials", "POST", v);
                      },
                      "Salvataggio locale: l’efficacia sul dispositivo dipende dalla sincronizzazione.",
                    )
                  }
                >
                  ＋ Nuova credenziale
                </button>
              )}
            </div>
          </div>
          {session.demo && (
            <div className="demo-banner">
              <span>◉</span>
              <div>
                <strong>
                  {session.realRead ? "Dati demo abilitati" : "Modalità demo"}
                </strong>{" "}
                <span>
                  {session.realRead
                    ? "Le letture dei dispositivi reali richiedono approvazione e rete autorizzata. I dispositivi demo restano simulati."
                    : "Dati sintetici e operazioni simulate. Nessuna connessione ai citofoni."}
                </span>
              </div>
              <Badge tone="amber">
                {session.realRead ? "MODALITÀ MISTA" : "MOCK ADAPTER"}
              </Badge>
            </div>
          )}
          {error && (
            <div role="alert" className="alert error">
              {error}
              <button aria-label="Chiudi errore" onClick={() => setError("")}>
                ×
              </button>
            </div>
          )}
          {notice && (
            <div role="status" className="alert success">
              {notice}
              <button
                aria-label="Chiudi notifica"
                onClick={() => setNotice("")}
              >
                ×
              </button>
            </div>
          )}
          {loading && (
            <div role="status" className="loading">
              Aggiornamento dati…
            </div>
          )}
          {page === "Dashboard" && (
            <>
              <div className="stats">
                {[
                  [
                    devices.length,
                    "Dispositivi configurati",
                    "Inventario locale",
                    1,
                  ],
                  [
                    devices.filter((d) => d.last_contact).length,
                    "Contatti registrati",
                    "Non indica lo stato della porta",
                    6,
                  ],
                  [
                    dashboard.people ?? 0,
                    "Persone in anagrafica",
                    "Identità centralizzate",
                    2,
                  ],
                  [
                    dashboard.pending ?? 0,
                    "Sync da verificare",
                    "Anteprime e conflitti",
                    5,
                  ],
                ].map(([value, label, hint, icon]) => (
                  <article className="stat" key={String(label)}>
                    <div className="stat-top">
                      <span>{label}</span>
                      <span className="stat-icon">
                        <Icon index={Number(icon)} />
                      </span>
                    </div>
                    <strong>{value}</strong>
                    <small>{hint}</small>
                  </article>
                ))}
              </div>
              <div className="section-heading">
                <h2>
                  I tuoi dispositivi <span>{devices.length}</span>
                </h2>
                <button
                  className="text-button"
                  onClick={() => setPage("Dispositivi")}
                >
                  Vedi tutti →
                </button>
              </div>
              <div className="device-grid">
                {devices.map((d) => (
                  <article className="device-card" key={d.id}>
                    <div className="device-card-top">
                      <div className="device-illustration">
                        <Icon index={1} />
                      </div>
                      <Badge tone={d.mode === "demo" ? "amber" : "neutral"}>
                        {d.mode === "demo" ? "Demo" : "Reale"}
                      </Badge>
                    </div>
                    <h3>{d.name}</h3>
                    <p>
                      Fanvil {d.model} <span>·</span> {d.relays.length} relay
                    </p>
                    <div className="device-meta">
                      <span>Firmware</span>
                      <b>{d.firmware ?? "Non rilevato"}</b>
                    </div>
                    <div className="device-meta">
                      <span>Ultimo contatto</span>
                      <b>{date(d.last_contact)}</b>
                    </div>
                    <div className="card-foot">
                      <span className="muted">
                        <i className="status-dot" />
                        Porta: sconosciuta
                      </span>
                      <button
                        className="text-button"
                        onClick={() => {
                          setPage("Dispositivi");
                          setSearch(d.name);
                        }}
                      >
                        Dettagli ↗
                      </button>
                    </div>
                  </article>
                ))}
              </div>
              {!devices.length && (
                <Empty text="Registra il primo dispositivo per iniziare" />
              )}
              <div className="section-heading">
                <h2>Attività recente</h2>
                <button
                  className="text-button"
                  onClick={() => setPage("Eventi")}
                >
                  Tutti gli eventi →
                </button>
              </div>
              <section className="panel">
                {eventsTable(dashboard.events ?? [])}
              </section>
              {dashboard.anomalies?.length > 0 && (
                <section className="panel anomaly-panel">
                  <h2>Capacità da verificare</h2>
                  <p>
                    Questi punti richiedono verifica prima dell’utilizzo sui
                    dispositivi.
                  </p>
                  {dashboard.anomalies.slice(0, 6).map((a: Item, i: number) => (
                    <div className="anomaly" key={i}>
                      <strong>{a.name}</strong>
                      <span>
                        {(
                          {
                            deviceInfo: "Informazioni dispositivo",
                            peopleRead: "Lettura persone",
                            credentialsRead: "Lettura credenziali",
                            eventsRead: "Lettura eventi",
                            credentialWrite: "Scrittura credenziali",
                            relayOpen: "Apertura relay",
                            timeWindows: "Finestre temporali",
                          } as Item
                        )[a.key] ?? "Capacità da verificare"}
                      </span>
                      <small>{a.reason}</small>
                    </div>
                  ))}
                </section>
              )}
              <div className="info-strip">
                <Icon index={7} />
                <div>
                  <strong>
                    Le porte continuano a funzionare in autonomia.
                  </strong>
                  <p>
                    Fanvil Manager gestisce l’inventario e lo stato desiderato.
                    Lo stato HTTP non certifica lo stato fisico della porta.
                  </p>
                </div>
              </div>
            </>
          )}
          {["Dispositivi", "Persone", "Credenziali"].includes(page) && (
            <div className="toolbar">
              <label className="search">
                <span>⌕</span>
                <input
                  aria-label="Cerca"
                  type="search"
                  placeholder={
                    page === "Dispositivi"
                      ? "Cerca nome, modello o indirizzo…"
                      : page === "Persone"
                        ? "Cerca nome o note…"
                        : "Cerca persona o valore mascherato…"
                  }
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                />
              </label>
              <span className="muted">
                {(() => {
                  const all =
                    page === "Dispositivi"
                      ? devices
                      : page === "Persone"
                        ? people
                        : credentials;
                  const shown = filtered(all).length;
                  return search.trim()
                    ? `${shown} di ${all.length} elementi`
                    : `${all.length} elementi`;
                })()}
              </span>
            </div>
          )}
          {page === "Dispositivi" && (
            <div className="inventory">
              {filtered(devices).map((d) => (
                <section className="panel inventory-card" key={d.id}>
                  <div className="inventory-title">
                    <div className="device-illustration">
                      <Icon index={1} />
                    </div>
                    <div>
                      <h2>{d.name}</h2>
                      <p>
                        Fanvil {d.model} · {d.host}:{d.port} ·{" "}
                        {d.protocol.toUpperCase()}
                      </p>
                    </div>
                    <Badge tone={d.mode === "demo" ? "amber" : "neutral"}>
                      {d.mode === "demo" ? "Demo" : "Reale"}
                    </Badge>
                  </div>
                  <div className="inventory-columns">
                    <div>
                      <dl>
                        <dt>Firmware</dt>
                        <dd>{d.firmware ?? "Non rilevato"}</dd>
                        <dt>Ultimo contatto HTTP</dt>
                        <dd>{date(d.last_contact)}</dd>
                        <dt>Letture reali</dt>
                        <dd>
                          {d.approved
                            ? "Approvato; soggetto alla configurazione LAN"
                            : "Non approvato"}
                        </dd>
                        {d.mode === "real" && (
                          <>
                            <dt>Scritture</dt>
                            <dd>
                              {d.writeApproved
                                ? session.realWrite
                                  ? "Approvate: solo aggiunta carte e PIN"
                                  : "Approvate, ma disabilitate nel server"
                                : "Non approvate"}
                            </dd>
                          </>
                        )}
                      </dl>
                      <h3>Relay</h3>
                      {d.relays.map((r: Item) => (
                        <div className="relay" key={r.id}>
                          <span>
                            <strong>
                              {r.number}. {r.name}
                            </strong>
                            <small>
                              Stato fisico sconosciuto · apertura disabilitata
                            </small>
                          </span>
                          {write && (
                            <button
                              onClick={() =>
                                openForm(
                                  "Rinomina relay",
                                  [
                                    {
                                      key: "name",
                                      label: "Nome",
                                      required: true,
                                      value: r.name,
                                    },
                                  ],
                                  (v) => api("/relays/" + r.id, "PATCH", v),
                                )
                              }
                            >
                              Rinomina
                            </button>
                          )}
                        </div>
                      ))}
                    </div>
                    <div>
                      <h3>Capacità API</h3>
                      <div className="capabilities">
                        {d.capabilities.map((c: Item) => (
                          <div key={c.key} title={c.reason}>
                            <span>
                              {
                                (
                                  {
                                    deviceInfo: "Informazioni dispositivo",
                                    peopleRead: "Lettura persone",
                                    credentialsRead: "Lettura credenziali",
                                    eventsRead: "Lettura eventi",
                                    credentialWrite: "Scrittura credenziali",
                                    relayOpen: "Apertura relay",
                                    timeWindows: "Finestre temporali",
                                  } as Item
                                )[c.key]
                              }
                            </span>
                            <Badge
                              tone={
                                c.state === "supported"
                                  ? "green"
                                  : c.state === "unsupported"
                                    ? "amber"
                                    : "neutral"
                              }
                            >
                              {c.state === "supported"
                                ? "Simulata"
                                : c.state === "unsupported"
                                  ? "Non supportata"
                                  : "Da verificare"}
                            </Badge>
                          </div>
                        ))}
                      </div>
                      <small className="muted">
                        {d.mode === "demo"
                          ? "Nessuna verifica hardware."
                          : "Fonte: manuale 0.8.7 e collezione. Compatibilità firmware da verificare."}
                      </small>
                    </div>
                  </div>
                  <div className="panel-actions">
                    {write && (
                      <>
                        {canRead(d) && (
                          <button
                            disabled={busy}
                            onClick={() => void inspect(d)}
                          >
                            Test connessione / Inspector
                          </button>
                        )}
                        <button
                          hidden={!canRead(d)}
                          disabled={busy}
                          onClick={() =>
                            openForm(
                              "Lettura diagnostica",
                              [
                                {
                                  key: "operation",
                                  label: "Operazione",
                                  type: "select",
                                  options: [
                                    "deviceInfo",
                                    "peopleRead",
                                    "personsDetail",
                                    "cardsRead",
                                    "pinsRead",
                                    "eventsRead",
                                    "userlistRead",
                                  ].map((v) => ({ value: v, label: v })),
                                },
                              ],
                              (v) => runInspect(d, v.operation),
                            )
                          }
                        >
                          Altre letture
                        </button>
                        <button
                          hidden={!canRead(d)}
                          disabled={busy}
                          onClick={() =>
                            confirm(
                              "Importa in staging",
                              d.mode === "demo"
                                ? "Legge il mock della demo e prepara lo staging."
                                : "Legge da zero tutte le carte e i PIN dal dispositivo (solo lettura) e li prepara in staging per la riconciliazione. Nulla viene scritto sul citofono.",
                              async () => {
                                const r = await api(
                                  "/devices/" + d.id + "/import",
                                  "POST",
                                  { confirm: true },
                                );
                                const x = r.summary;
                                setPage("Sincronizzazioni");
                                setSearch("");
                                if (!x)
                                  return {
                                    notice:
                                      "Staging pronto: riconcilia l’importazione qui sotto.",
                                  };
                                const partial =
                                  !x.cardsComplete || !x.pinsComplete;
                                return {
                                  notice:
                                    "Staging pronto: " +
                                    x.cards +
                                    " carte, " +
                                    x.pins +
                                    " PIN" +
                                    (x.skipped
                                      ? ", " +
                                        x.skipped +
                                        " senza identificativo ignorati"
                                      : "") +
                                    (x.userlist
                                      ? " (da elenco utenti: " +
                                        x.userlist.disabled +
                                        " disattivati e " +
                                        x.userlist.empty +
                                        " senza credenziali ignorati; " +
                                        x.userlist.limited +
                                        " con limite di usi o periodo, non rappresentato localmente)"
                                      : "") +
                                    (partial
                                      ? ". ATTENZIONE: lettura forse incompleta (limite pagine o risposta ripetuta dal firmware)"
                                      : "") +
                                    ". Riconcilia l’importazione qui sotto.",
                                };
                              },
                            )
                          }
                        >
                          Importa
                        </button>
                        <button
                          onClick={() =>
                            confirm(
                              "Gruppo accessi rilevati",
                              "Crea o aggiorna il gruppo «Accesso rilevato · " +
                                d.name +
                                "» con tutte le persone le cui credenziali sono state importate da questo dispositivo, e un permesso su ogni relay. Solo locale: nulla viene scritto sul citofono. Non rimuove membri o permessi modificati a mano.",
                              async () => {
                                const r = await api(
                                  "/devices/" + d.id + "/observed-group",
                                  "POST",
                                  { confirm: true },
                                );
                                return {
                                  notice:
                                    (r.created
                                      ? "Gruppo creato"
                                      : "Gruppo aggiornato") +
                                    ": " +
                                    r.members +
                                    " persone aggiunte" +
                                    (r.rules
                                      ? ", " + r.rules + " permessi relay"
                                      : ""),
                                };
                              },
                            )
                          }
                        >
                          Gruppo accessi
                        </button>
                        {(d.mode === "demo" || admin) && (
                          <button
                            onClick={() =>
                              setDetail({
                                title: "Leggi nuova tessera · " + d.name,
                                content: (
                                  <CardCapture
                                    device={d}
                                    people={people}
                                    api={api}
                                    onSaved={(m) => {
                                      setNotice(m);
                                      void reload();
                                    }}
                                  />
                                ),
                              })
                            }
                          >
                            Leggi nuova tessera
                          </button>
                        )}
                        {canRead(d) && (
                          <button onClick={() => deviceForm(d)}>
                            Modifica
                          </button>
                        )}
                      </>
                    )}
                    {admin && (
                      <button
                        className="danger"
                        onClick={() =>
                          confirm(
                            "Rimuovi dispositivo",
                            "Elimina il dispositivo dall’inventario locale insieme ai permessi sui suoi relay, allo storico eventi e alla diagnostica. Il citofono non viene modificato.",
                            async () => {
                              const r = await api("/devices/" + d.id, "DELETE");
                              return {
                                notice:
                                  "Dispositivo rimosso: " +
                                  (r.rules ?? 0) +
                                  " permessi e " +
                                  (r.events ?? 0) +
                                  " eventi eliminati",
                              };
                            },
                          )
                        }
                      >
                        Rimuovi
                      </button>
                    )}
                    <button
                      onClick={() =>
                        void act(async () => {
                          const rows = await api(
                            "/devices/" + d.id + "/diagnostics",
                          );
                          setDetail({
                            title: "Diagnostica · " + d.name,
                            content: rows.length ? (
                              <pre>{JSON.stringify(rows, null, 2)}</pre>
                            ) : (
                              <Empty text="Nessuna diagnostica eseguita" />
                            ),
                          });
                        })
                      }
                    >
                      Storico diagnostica
                    </button>
                  </div>
                </section>
              ))}
              {!filtered(devices).length && <Empty />}
            </div>
          )}
          {page === "Persone" && (
            <section className="panel table-scroll">
              <table>
                <thead>
                  <tr>
                    <th>Persona</th>
                    <th>Note</th>
                    <th>Credenziali</th>
                    <th>Apre</th>
                    <th>Stato</th>
                    <th>Azioni</th>
                  </tr>
                </thead>
                <tbody>
                  {filtered(people).map((p) => (
                    <tr key={p.id}>
                      <td>
                        <span className="person-avatar" aria-hidden="true">
                          {p.name.slice(0, 1)}
                        </span>
                        <strong>{p.name}</strong>
                      </td>
                      <td>{p.notes || "—"}</td>
                      <td>
                        {credentials.filter((c) => c.person_id === p.id).length}
                      </td>
                      <td>
                        <AccessBadges personId={p.id} />
                      </td>
                      <td>
                        <Badge tone={p.active ? "green" : "neutral"}>
                          {p.active ? "Attiva" : "Inattiva"}
                        </Badge>
                      </td>
                      <td>
                        {write && (
                          <>
                            <button
                              className="primary"
                              onClick={() => editAccess("person", p.id)}
                            >
                              Accessi
                            </button>{" "}
                            <button onClick={() => personForm(p)}>
                              Modifica
                            </button>{" "}
                            <button
                              hidden={!p.active}
                              onClick={() =>
                                confirm(
                                  "Disattiva persona",
                                  "Le credenziali rimangono nel database. La modifica ai dispositivi richiede una sincronizzazione separata.",
                                  () => api("/people/" + p.id, "DELETE"),
                                )
                              }
                            >
                              Disattiva
                            </button>
                          </>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {!filtered(people).length && <Empty />}
            </section>
          )}
          {page === "Credenziali" && (
            <>
              <div className="info-strip compact">
                <Icon index={3} />
                <p>
                  Valori protetti. Scadenze e revoche locali non sono efficaci
                  sui citofoni finché non applicate e verificate.
                </p>
              </div>
              <section className="panel table-scroll">
                <table>
                  <thead>
                    <tr>
                      <th>Persona</th>
                      <th>Tipo / Valore</th>
                      <th>Apre</th>
                      <th>Scadenza</th>
                      <th>Stato locale</th>
                      <th>Sincronizzazione</th>
                      <th>Azioni</th>
                    </tr>
                  </thead>
                  <tbody>
                    {filtered(credentials).map((c) => (
                      <tr key={c.id}>
                        <td>
                          <strong>{c.person_name}</strong>
                          <small>Origine: {c.origin}</small>
                        </td>
                        <td>
                          <Badge>{c.kind.toUpperCase()}</Badge>{" "}
                          <code>{c.masked}</code>
                        </td>
                        <td>
                          {c.revoked ? (
                            <span className="muted">Revocata</span>
                          ) : (
                            <AccessBadges personId={c.person_id} />
                          )}
                        </td>
                        <td>{c.expires_at ? date(c.expires_at) : "Nessuna"}</td>
                        <td>
                          <Badge tone={c.revoked ? "amber" : "green"}>
                            {c.readability === "unrecoverable"
                              ? "Non recuperabile"
                              : c.revoked
                                ? "Revocata"
                                : "Attiva"}
                          </Badge>
                        </td>
                        <td>
                          {(data["device-credentials"] ?? [])
                            .filter((k: Item) => k.credential_id === c.id)
                            .map((k: Item) => (
                              <Badge key={k.id}>
                                {nameOf(devices, k.device_id)}:{" "}
                                {k.state === "observed"
                                  ? "presente sul dispositivo"
                                  : k.state === "synced"
                                    ? "sincronizzata"
                                    : k.state}
                              </Badge>
                            ))}
                          {!(data["device-credentials"] ?? []).some(
                            (k: Item) => k.credential_id === c.id,
                          ) && <span className="muted">Solo locale</span>}
                        </td>
                        <td>
                          {write && (
                            <>
                              <button
                                className="primary"
                                onClick={() =>
                                  editAccess("person", c.person_id)
                                }
                              >
                                Accessi
                              </button>{" "}
                              <button
                                onClick={() =>
                                  openForm(
                                    "Modifica credenziale",
                                    [
                                      {
                                        key: "revoked",
                                        label: "Revocata localmente",
                                        type: "checkbox",
                                        value: c.revoked,
                                      },
                                      {
                                        key: "expiresAt",
                                        label: "Scadenza",
                                        type: "datetime-local",
                                        value: isoToRomeLocal(c.expires_at),
                                        hint: "Ora di Roma. Svuota il campo per togliere la scadenza.",
                                      },
                                    ],
                                    (v) =>
                                      api("/credentials/" + c.id, "PATCH", {
                                        revoked: v.revoked,
                                        expiresAt: v.expiresAt
                                          ? romeLocalToIso(v.expiresAt)
                                          : null,
                                      }),
                                  )
                                }
                              >
                                Modifica
                              </button>{" "}
                              <button
                                hidden={!!c.revoked}
                                onClick={() =>
                                  confirm(
                                    "Revoca credenziale",
                                    "Revoca locale: prepara e verifica la sincronizzazione per applicarla nella demo.",
                                    () =>
                                      api("/credentials/" + c.id, "PATCH", {
                                        revoked: true,
                                      }),
                                  )
                                }
                              >
                                Revoca
                              </button>
                            </>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                {!filtered(credentials).length && (
                  <Empty text="Aggiungi una credenziale o importa i dati demo" />
                )}
              </section>
            </>
          )}
          {page === "Gruppi e Permessi" && (
            <>
              <div className="section-heading">
                <h2>Gruppi</h2>
                {write && (
                  <button
                    className="primary"
                    onClick={() =>
                      openForm(
                        "Nuovo gruppo",
                        [
                          { key: "name", label: "Nome", required: true },
                          { key: "notes", label: "Note", type: "textarea" },
                        ],
                        (v) => api("/groups", "POST", v),
                        undefined,
                        (r) => r?.id && editAccess("group", r.id),
                      )
                    }
                  >
                    ＋ Nuovo gruppo
                  </button>
                )}
              </div>
              <div className="group-grid">
                {groups.map((g) => (
                  <section className="panel group-card" key={g.id}>
                    <h3>
                      <Icon index={4} />
                      {g.name}
                    </h3>
                    <p>{g.notes}</p>
                    <div className="group-opens">
                      <small>Apre:</small>{" "}
                      {devices.flatMap((d) =>
                        d.relays
                          .filter((l: Item) =>
                            rules.some(
                              (r) => r.group_id === g.id && r.relay_id === l.id,
                            ),
                          )
                          .map((l: Item) => (
                            <Badge key={l.id} tone="green">
                              {d.relays.length > 1
                                ? d.name + " / " + l.name
                                : d.name}
                            </Badge>
                          )),
                      )}
                      {!rules.some((r) => r.group_id === g.id) && (
                        <span className="muted">nessun ingresso</span>
                      )}
                    </div>
                    <div className="members">
                      {g.members.map((m: Item) => (
                        <span className="member" key={m.id}>
                          {m.name}
                          {write && (
                            <button
                              aria-label={"Rimuovi " + m.name}
                              onClick={() =>
                                void act(
                                  () =>
                                    api(
                                      "/groups/" + g.id + "/members/" + m.id,
                                      "DELETE",
                                    ),
                                  m.name + " rimossa dal gruppo",
                                )
                              }
                            >
                              ×
                            </button>
                          )}
                        </span>
                      ))}
                      {!g.members.length && <small>Nessun membro</small>}
                    </div>
                    {write && (
                      <div className="panel-actions">
                        <button
                          className="primary"
                          onClick={() => editAccess("group", g.id)}
                        >
                          Ingressi e membri
                        </button>
                        <button
                          onClick={() =>
                            openForm(
                              "Modifica gruppo",
                              [
                                {
                                  key: "name",
                                  label: "Nome",
                                  required: true,
                                  value: g.name,
                                },
                                {
                                  key: "notes",
                                  label: "Note",
                                  type: "textarea",
                                  value: g.notes,
                                },
                              ],
                              (v) => api("/groups/" + g.id, "PATCH", v),
                            )
                          }
                        >
                          Modifica
                        </button>
                        <button
                          className="danger"
                          onClick={() =>
                            confirm(
                              "Elimina gruppo",
                              "Rimuove gruppo e regole locali associate; verificare poi la sincronizzazione.",
                              () => api("/groups/" + g.id, "DELETE"),
                            )
                          }
                        >
                          Elimina
                        </button>
                      </div>
                    )}
                  </section>
                ))}
              </div>
              <div className="section-heading">
                <h2>Permessi desiderati</h2>
                {write && (
                  <button
                    className="primary"
                    disabled={
                      !devices.length || (!people.length && !groups.length)
                    }
                    onClick={() =>
                      openForm(
                        "Modifica accessi",
                        [
                          {
                            key: "subject",
                            label: "Persona o gruppo",
                            type: "select",
                            options: [
                              ...people.map((p) => ({
                                value: "p:" + p.id,
                                label: "Persona · " + p.name,
                              })),
                              ...groups.map((g) => ({
                                value: "g:" + g.id,
                                label: "Gruppo · " + g.name,
                              })),
                            ],
                          },
                        ],
                        async (v) => ({ notice: "", subject: v.subject }),
                        "Scegli a chi dare accesso: nella schermata successiva spunti tutti gli ingressi in una volta.",
                        (r) => {
                          const [type, key] = String(r.subject).split(":");
                          editAccess(type === "g" ? "group" : "person", key);
                        },
                      )
                    }
                  >
                    ＋ Assegna accessi
                  </button>
                )}
              </div>
              <section className="panel table-scroll">
                <table>
                  <thead>
                    <tr>
                      <th>Destinatario</th>
                      <th>Dispositivo</th>
                      <th>Relay</th>
                      <th>Ambito</th>
                      <th>Azioni</th>
                    </tr>
                  </thead>
                  <tbody>
                    {rules.map((r) => (
                      <tr key={r.id}>
                        <td>
                          {r.person_id
                            ? nameOf(people, r.person_id)
                            : nameOf(groups, r.group_id)}
                        </td>
                        <td>{nameOf(devices, r.device_id)}</td>
                        <td>
                          {
                            devices
                              .flatMap((d) => d.relays)
                              .find((l) => l.id === r.relay_id)?.name
                          }
                        </td>
                        <td>
                          <Badge>Stato desiderato</Badge>
                        </td>
                        <td>
                          {write && (
                            <>
                              <button
                                onClick={() =>
                                  r.person_id
                                    ? editAccess("person", r.person_id)
                                    : editAccess("group", r.group_id)
                                }
                              >
                                Modifica
                              </button>{" "}
                              <button
                                onClick={() =>
                                  void act(
                                    () => api("/rules/" + r.id, "DELETE"),
                                    "Permesso rimosso",
                                  )
                                }
                              >
                                Rimuovi
                              </button>
                            </>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                {!rules.length && <Empty text="Nessun permesso configurato" />}
              </section>
            </>
          )}
          {page === "Eventi" && (
            <>
              <div className="filters">
                <label>
                  Dispositivo
                  <select
                    value={eventFilters.deviceId}
                    onChange={(e) =>
                      setEventFilters({
                        ...eventFilters,
                        deviceId: e.target.value,
                        relayId: "",
                        page: 1,
                      })
                    }
                  >
                    <option value="">Tutti</option>
                    {devices.map((d) => (
                      <option key={d.id} value={d.id}>
                        {d.name}
                      </option>
                    ))}
                  </select>
                </label>
                <label>
                  Persona
                  <select
                    value={eventFilters.personId}
                    onChange={(e) =>
                      setEventFilters({
                        ...eventFilters,
                        personId: e.target.value,
                        page: 1,
                      })
                    }
                  >
                    <option value="">Tutte</option>
                    {people.map((d) => (
                      <option key={d.id} value={d.id}>
                        {d.name}
                      </option>
                    ))}
                  </select>
                </label>
                <label>
                  Relay
                  <select
                    value={eventFilters.relayId}
                    onChange={(e) =>
                      setEventFilters({
                        ...eventFilters,
                        relayId: e.target.value,
                        page: 1,
                      })
                    }
                  >
                    <option value="">Tutti</option>
                    {devices
                      .filter(
                        (d) =>
                          !eventFilters.deviceId ||
                          d.id === eventFilters.deviceId,
                      )
                      .flatMap((d) =>
                        d.relays.map((r: Item) => (
                          <option key={r.id} value={r.id}>
                            {d.name} / {r.name}
                          </option>
                        )),
                      )}
                  </select>
                </label>
                <label>
                  Esito
                  <select
                    value={eventFilters.outcome}
                    onChange={(e) =>
                      setEventFilters({
                        ...eventFilters,
                        outcome: e.target.value,
                        page: 1,
                      })
                    }
                  >
                    <option value="">Tutti</option>
                    <option value="granted">Consentito</option>
                    <option value="denied">Negato</option>
                    <option value="unknown">Sconosciuto</option>
                  </select>
                </label>
                <label>
                  Dal
                  <input
                    type="datetime-local"
                    value={eventFilters.from}
                    onChange={(e) =>
                      setEventFilters({
                        ...eventFilters,
                        from: e.target.value,
                        page: 1,
                      })
                    }
                  />
                </label>
                <label>
                  Al
                  <input
                    type="datetime-local"
                    value={eventFilters.to}
                    onChange={(e) =>
                      setEventFilters({
                        ...eventFilters,
                        to: e.target.value,
                        page: 1,
                      })
                    }
                  />
                </label>
              </div>
              <div className="toolbar">
                <span className="muted">
                  {data.events?.total ?? 0} eventi · esportazione della pagina
                  filtrata
                </span>
                <div className="button-row">
                  <button
                    onClick={() =>
                      void download(
                        "/events?" + eventParams() + "&format=csv",
                        "eventi.csv",
                      )
                    }
                  >
                    ↓ CSV
                  </button>
                  <button
                    onClick={() =>
                      void download(
                        "/events?" + eventParams() + "&format=json",
                        "eventi.json",
                      )
                    }
                  >
                    ↓ JSON
                  </button>
                  {write && (
                    <button
                      onClick={() =>
                        openForm(
                          "Acquisisci eventi",
                          [
                            {
                              key: "deviceId",
                              label: "Dispositivo",
                              type: "select",
                              options: opts(devices.filter(canRead)),
                            },
                          ],
                          async (v) => {
                            const c = await api(
                              "/devices/" + v.deviceId + "/events/collect",
                              "POST",
                              { confirm: true },
                            );
                            const r = await api("/events?" + eventParams());
                            setData((d) => ({ ...d, events: r }));
                            if (c.read === undefined) return undefined;
                            const day = (v: string | null) =>
                              v
                                ? new Date(v).toLocaleDateString("it-IT", {
                                    timeZone: "Europe/Rome",
                                  })
                                : "–";
                            return {
                              notice:
                                c.read +
                                " eventi letti sul dispositivo (dal " +
                                day(c.oldest) +
                                " al " +
                                day(c.newest) +
                                "), " +
                                c.added +
                                " nuovi, " +
                                c.attributed +
                                " associati a una persona" +
                                (c.expired
                                  ? ", " +
                                    c.expired +
                                    " non importati perché più vecchi del periodo di conservazione"
                                  : "") +
                                (c.complete
                                  ? ""
                                  : c.datetimeUnsupported
                                    ? ". ATTENZIONE: il dispositivo restituisce sempre gli stessi eventi e non accetta il filtro per data: lettura incompleta"
                                    : ". ATTENZIONE: lettura forse incompleta"),
                            };
                          },
                        )
                      }
                    >
                      Acquisisci
                    </button>
                  )}
                </div>
              </div>
              <section className="panel">
                {eventsTable(data.events?.items ?? [])}
                <div className="pagination">
                  <button
                    disabled={eventFilters.page === 1}
                    onClick={() =>
                      setEventFilters({
                        ...eventFilters,
                        page: eventFilters.page - 1,
                      })
                    }
                  >
                    ← Precedente
                  </button>
                  <span>Pagina {eventFilters.page}</span>
                  <button
                    disabled={
                      eventFilters.page * 50 >= (data.events?.total ?? 0)
                    }
                    onClick={() =>
                      setEventFilters({
                        ...eventFilters,
                        page: eventFilters.page + 1,
                      })
                    }
                  >
                    Successiva →
                  </button>
                </div>
              </section>
            </>
          )}
          {page === "Sincronizzazioni" && (
            <>
              <div className="info-strip compact">
                <Icon index={6} />
                <p>
                  L’anteprima non modifica i dispositivi. Nella demo
                  l’applicazione simula aggiunte e rimozioni. Sui citofoni
                  reali, se abilitato, «Scrivi sul citofono» aggiunge soltanto
                  carte e PIN e li verifica rileggendo il dispositivo: nulla
                  viene cancellato e le credenziali sconosciute restano intatte.
                </p>
              </div>
              {(data.imports ?? []).some(
                (b: Item) => b.status === "pending",
              ) && (
                <div className="alert pending-imports" role="status">
                  Ci sono importazioni da riconciliare.{" "}
                  <button
                    onClick={() =>
                      document
                        .getElementById("staging")
                        ?.scrollIntoView({ behavior: "smooth" })
                    }
                  >
                    Vai alla riconciliazione ↓
                  </button>
                </div>
              )}
              <div className="section-heading">
                <h2>Anteprime e applicazioni</h2>
                {write && (
                  <button
                    className="primary"
                    disabled={!devices.length}
                    onClick={() =>
                      openForm(
                        "Prepara anteprima",
                        [
                          {
                            key: "deviceId",
                            label: "Dispositivo",
                            type: "select",
                            options: opts(devices),
                          },
                        ],
                        (v) =>
                          api(
                            "/devices/" + v.deviceId + "/sync/preview",
                            "POST",
                            { confirm: true },
                          ),
                      )
                    }
                  >
                    ＋ Nuova anteprima
                  </button>
                )}
              </div>
              {(data.sync ?? []).map((job: Item) => (
                <section className="panel sync-card" key={job.id}>
                  <div className="section-heading">
                    <div>
                      <h3>{nameOf(devices, job.device_id)}</h3>
                      <small>
                        {date(job.created_at)} · {job.id.slice(0, 8)}
                      </small>
                    </div>
                    <Badge
                      tone={
                        job.status === "applied"
                          ? "green"
                          : job.status === "conflict"
                            ? "amber"
                            : "neutral"
                      }
                    >
                      {(
                        {
                          preview: "Anteprima",
                          applying: "In corso",
                          applied: "Applicata",
                          failed: "Da completare",
                          conflict: "Superata: rigenerare",
                        } as Record<string, string>
                      )[job.status] ?? job.status}
                    </Badge>
                  </div>
                  {job.error && <p className="error-text">{job.error}</p>}
                  <ul className="operations">
                    {job.operations.map((op: Item) => (
                      <li key={op.id}>
                        <Badge
                          tone={op.action === "remove" ? "amber" : "green"}
                        >
                          {op.action === "remove"
                            ? op.status === "manual"
                              ? "Da rimuovere a mano sul citofono"
                              : "Rimozione esplicita"
                            : "Aggiunta / aggiornamento"}
                        </Badge>
                        <span>
                          {credentials.find((c) => c.id === op.credential_id)
                            ?.person_name ?? "Credenziale"}{" "}
                          ·{" "}
                          {credentials.find((c) => c.id === op.credential_id)
                            ?.masked ?? "Valore protetto"}
                        </span>
                        <small>
                          {(
                            {
                              pending: "da applicare",
                              sent: "inviata",
                              verified: "verificata sul dispositivo",
                              unverified: "inviata, non trovata in rilettura",
                              failed: "rifiutata o non inviata",
                              manual: "non eseguita dalla console",
                            } as Record<string, string>
                          )[op.status] ?? op.status}
                        </small>
                      </li>
                    ))}
                  </ul>
                  {!job.operations.length && (
                    <p className="muted">
                      Nessuna differenza applicabile rilevata.
                    </p>
                  )}
                  {(() => {
                    const dev = devices.find((x) => x.id === job.device_id);
                    const upserts = job.operations.filter(
                      (op: Item) =>
                        op.action === "upsert" &&
                        ["pending", "failed"].includes(op.status),
                    ).length;
                    return (
                      admin &&
                      dev?.mode === "real" &&
                      session.realWrite &&
                      dev.writeApproved &&
                      ["preview", "failed"].includes(job.status) &&
                      upserts > 0 && (
                        <button
                          className="primary"
                          disabled={busy}
                          onClick={() =>
                            confirm(
                              "Scrivi sul citofono " + dev.name,
                              "Verranno AGGIUNTE " +
                                upserts +
                                " credenziali sul citofono reale, una alla volta, poi il dispositivo viene riletto per verificarle. Nulla viene cancellato o modificato: le rimozioni restano da fare a mano. Il comando di aggiunta segue il manuale 0.8.7 ma non è ancora verificato su questo firmware: alla prima volta prova con una sola credenziale di test.",
                              async () => {
                                const r = await api(
                                  "/sync/" + job.id + "/apply",
                                  "POST",
                                  { confirm: true },
                                );
                                return {
                                  notice:
                                    r.status === "applied"
                                      ? "Scrittura completata e verificata sul citofono" +
                                        (r.error ? ": " + r.error : "")
                                      : "ATTENZIONE, scrittura non completata: " +
                                        (r.error ?? "vedi le operazioni"),
                                };
                              },
                            )
                          }
                        >
                          Scrivi sul citofono
                        </button>
                      )
                    );
                  })()}
                  {write &&
                    ["preview", "failed"].includes(job.status) &&
                    devices.find((x) => x.id === job.device_id)?.mode ===
                      "demo" && (
                      <button
                        className="primary"
                        onClick={() =>
                          confirm(
                            "Applica anteprima",
                            "Confermi tutte le operazioni elencate? Il server verifica che dati e stato remoto non siano cambiati. Sui dispositivi reali l’applicazione è bloccata.",
                            () =>
                              api("/sync/" + job.id + "/apply", "POST", {
                                confirm: true,
                              }),
                          )
                        }
                      >
                        Conferma applicazione demo
                      </button>
                    )}
                </section>
              ))}
              {!(data.sync ?? []).length && (
                <Empty text="Prepara un’anteprima per confrontare stato desiderato e rilevato" />
              )}
              <div className="section-heading" id="staging">
                <h2>Importazioni in staging</h2>
              </div>
              {!(data.imports ?? []).length && (
                <Empty text="Nessuna importazione: usa «Importa» su un dispositivo" />
              )}
              {[...(data.imports ?? [])]
                .sort(
                  (a: Item, b: Item) =>
                    +(b.status === "pending") - +(a.status === "pending"),
                )
                .map((b: Item) => (
                  <section className="panel sync-card" key={b.id}>
                    <div className="section-heading">
                      <h3>{nameOf(devices, b.device_id)}</h3>
                      <Badge
                        tone={b.status === "pending" ? "amber" : "neutral"}
                      >
                        {b.status === "pending"
                          ? "Da riconciliare"
                          : b.status === "applied"
                            ? "Applicata"
                            : b.status === "superseded"
                              ? "Superata da una lettura più recente"
                              : b.status}
                      </Badge>
                    </div>
                    <p>
                      {date(b.created_at)} · {b.items.length} elementi · nessuna
                      cancellazione implicita
                    </p>
                    {b.items.map((i: Item) => (
                      <div className="staging-item" key={i.id}>
                        <strong>{i.name}</strong>
                        <code>{i.masked}</code>
                        <small>
                          {i.existingPersonId
                            ? "Identità già riconciliata"
                            : i.candidates.length
                              ? "Nome presente: scelta manuale necessaria"
                              : "Nuova identità proposta"}
                        </small>
                      </div>
                    ))}
                    {write && b.status === "pending" && (
                      <button
                        className="primary"
                        onClick={() =>
                          openForm(
                            "Riconcilia importazione",
                            [
                              ...b.items
                                .filter((i: Item) => !i.existingPersonId)
                                .map((i: Item) => ({
                                  key: i.id,
                                  label:
                                    i.name +
                                    " " +
                                    i.masked +
                                    (i.candidates.length
                                      ? " — nome già presente"
                                      : "") +
                                    " → persona",
                                  type: "select",
                                  // A same-name person exists: creating is refused, so the safe
                                  // default is to skip until the operator picks someone.
                                  value: i.candidates.length ? "skip" : "",
                                  options: [
                                    ...(i.candidates.length
                                      ? []
                                      : [
                                          {
                                            value: "",
                                            label: "Crea nuova persona",
                                          },
                                        ]),
                                    { value: "skip", label: "Non importare" },
                                    // Same-name people first, never preselected: no automatic merge by name.
                                    ...i.candidates.map((c: Item) => ({
                                      value: c.id,
                                      label: c.name + " (stesso nome)",
                                    })),
                                    ...opts(
                                      people.filter(
                                        (p) =>
                                          !i.candidates.some(
                                            (c: Item) => c.id === p.id,
                                          ),
                                      ),
                                    ),
                                  ],
                                })),
                              {
                                key: "confirm",
                                label:
                                  "Confermo la riconciliazione nel database locale",
                                type: "checkbox",
                                required: true,
                              },
                            ],
                            (v) => {
                              const mappings = Object.fromEntries(
                                Object.entries(v).filter(
                                  ([k, value]) => k !== "confirm" && value,
                                ),
                              );
                              return api(
                                "/imports/" + b.id + "/reconcile",
                                "POST",
                                { confirm: true, mappings },
                              ).then((r) => ({
                                notice:
                                  "Importazione applicata: " +
                                  r.result.people +
                                  " persone nuove, " +
                                  r.result.credentials +
                                  " credenziali, " +
                                  r.result.skipped +
                                  " voci saltate. Il gruppo «Accesso rilevato · " +
                                  nameOf(devices, b.device_id) +
                                  "» è stato aggiornato.",
                              }));
                            },
                            "Per ogni voce: crea una nuova persona, associala a una persona esistente o non importarla. Le voci nuove con lo stesso nome (ad esempio carta e PIN) finiscono sulla stessa persona. Nessuna associazione automatica a persone già presenti: se il nome esiste già la voce è preimpostata su «Non importare» finché non scegli la persona. Viene modificato solo il database locale, mai il citofono.",
                          )
                        }
                      >
                        Riconcilia
                      </button>
                    )}
                  </section>
                ))}
            </>
          )}
          {page === "Impostazioni" && (
            <>
              <div className="settings-grid">
                <section className="panel settings-card">
                  <h2>Ambiente e sicurezza</h2>
                  <dl>
                    <dt>Fuso orario</dt>
                    <dd>Europe/Rome</dd>
                    <dt>Conservazione eventi</dt>
                    <dd>{data.settings?.retentionDays} giorni</dd>
                    <dt>Letture reali</dt>
                    <dd>
                      {data.settings?.realRead
                        ? "Configurate; richiedono dispositivo approvato"
                        : "Disabilitate"}
                    </dd>
                    <dt>Scritture reali</dt>
                    <dd>
                      {data.settings?.realWrite ? (
                        <Badge tone="green">
                          Solo aggiunta carte e PIN, con dispositivo approvato
                        </Badge>
                      ) : (
                        <Badge tone="amber">Bloccate</Badge>
                      )}
                    </dd>
                  </dl>
                  <p>
                    I segreti si configurano nelle variabili d’ambiente di
                    Coolify. API Basic su HTTP non cifrano il traffico LAN.
                  </p>
                  <button
                    onClick={() =>
                      void act(async () => {
                        const r = await fetch("/api/docs/json");
                        if (!r.ok)
                          throw Error("Documentazione non disponibile");
                        setDetail({
                          title: "OpenAPI",
                          content: (
                            <pre>{JSON.stringify(await r.json(), null, 2)}</pre>
                          ),
                        });
                      })
                    }
                  >
                    Consulta OpenAPI
                  </button>
                </section>
                <section className="panel settings-card">
                  <h2>Backup e ripristino</h2>
                  <p>
                    Backup consistente SQLite, schema versione 1. Conserva
                    separatamente ENCRYPTION_KEY e SESSION_SECRET.
                  </p>
                  {admin && (
                    <button
                      className="primary"
                      onClick={() =>
                        confirm(
                          "Scarica backup",
                          "Il backup contiene dati personali e segreti cifrati. Conservalo in un luogo protetto.",
                          () =>
                            download("/backup", "fanvil-backup.sqlite", "POST"),
                        )
                      }
                    >
                      ↓ Scarica backup
                    </button>
                  )}
                  <p>
                    Il ripristino si esegue offline tramite CLI, con verifica
                    integrità e copia preventiva del database corrente. I
                    dettagli sono nel README.
                  </p>
                </section>
              </div>
              {admin && (
                <>
                  <div className="section-heading">
                    <h2>Utenti della console</h2>
                    <button
                      className="primary"
                      onClick={() =>
                        openForm(
                          "Nuovo utente",
                          [
                            {
                              key: "username",
                              label: "Nome utente",
                              required: true,
                            },
                            {
                              key: "password",
                              label: "Password (minimo 12 caratteri)",
                              type: "password",
                              required: true,
                            },
                            {
                              key: "role",
                              label: "Ruolo",
                              type: "select",
                              options: [
                                { value: "lettura", label: "Lettura" },
                                { value: "operatore", label: "Operatore" },
                                { value: "admin", label: "Amministratore" },
                              ],
                            },
                          ],
                          (v) => api("/users", "POST", v),
                        )
                      }
                    >
                      ＋ Nuovo utente
                    </button>
                  </div>
                  <section className="panel table-scroll">
                    <table>
                      <thead>
                        <tr>
                          <th>Utente</th>
                          <th>Ruolo</th>
                          <th>Stato</th>
                          <th>Azioni</th>
                        </tr>
                      </thead>
                      <tbody>
                        {(data.users ?? []).map((u: Item) => (
                          <tr key={u.id}>
                            <td>{u.username}</td>
                            <td>
                              <Badge>{u.role}</Badge>
                            </td>
                            <td>{u.active ? "Attivo" : "Disabilitato"}</td>
                            <td>
                              <button
                                onClick={() =>
                                  openForm(
                                    "Modifica utente",
                                    [
                                      {
                                        key: "role",
                                        label: "Ruolo",
                                        type: "select",
                                        value: u.role,
                                        options: [
                                          {
                                            value: "lettura",
                                            label: "Lettura",
                                          },
                                          {
                                            value: "operatore",
                                            label: "Operatore",
                                          },
                                          {
                                            value: "admin",
                                            label: "Amministratore",
                                          },
                                        ],
                                      },
                                      {
                                        key: "active",
                                        label: "Utente attivo",
                                        type: "checkbox",
                                        value: !!u.active,
                                      },
                                      {
                                        key: "password",
                                        label: "Nuova password (opzionale)",
                                        type: "password",
                                      },
                                    ],
                                    (v) => {
                                      if (!v.password) delete v.password;
                                      return api("/users/" + u.id, "PATCH", v);
                                    },
                                    "Le sessioni di questo utente saranno invalidate. L’ultimo amministratore attivo non può essere disabilitato.",
                                  )
                                }
                              >
                                Modifica
                              </button>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </section>
                  <div className="section-heading">
                    <h2>Audit applicativo</h2>
                    <span className="muted">
                      Ultime 100 registrazioni · {data.audit?.total ?? 0} totali
                    </span>
                  </div>
                  <section className="panel table-scroll">
                    <table>
                      <thead>
                        <tr>
                          <th>Data</th>
                          <th>Azione</th>
                          <th>Entità</th>
                          <th>Attore</th>
                        </tr>
                      </thead>
                      <tbody>
                        {(data.audit?.items ?? []).map((a: Item) => (
                          <tr key={a.id}>
                            <td>{date(a.created_at)}</td>
                            <td>
                              <code>{a.action}</code>
                            </td>
                            <td>{a.entity_id?.slice(0, 8) ?? "—"}</td>
                            <td>
                              {data.users?.find(
                                (u: Item) => u.id === a.actor_id,
                              )?.username ?? "Sistema"}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </section>
                </>
              )}
            </>
          )}
          <footer>
            Fanvil Manager{" "}
            <span>Self-hosted · Dati nella tua rete · v0.1.0</span>
          </footer>
        </main>
      </div>
      {modal && (
        <FormModal
          {...modal}
          error={error}
          busy={busy}
          close={() => {
            setModal(null);
            setError("");
          }}
        />
      )}
      {accessEdit &&
        (() => {
          const subject = (accessEdit.kind === "person" ? people : groups).find(
            (x) => x.id === accessEdit.id,
          );
          return subject ? (
            <AccessEditor
              key={accessEdit.kind + accessEdit.id}
              kind={accessEdit.kind}
              subject={subject}
              devices={devices}
              groups={groups}
              people={people}
              rules={rules}
              busy={busy}
              error={error}
              close={() => setAccessEdit(null)}
              save={async (body) => {
                const path =
                  (accessEdit.kind === "person" ? "/people/" : "/groups/") +
                  accessEdit.id +
                  "/access";
                if (
                  await act(
                    () => api(path, "PUT", body),
                    "Accessi salvati nel database locale. Per portarli su un citofono reale: Sincronizzazioni → Nuova anteprima → Scrivi sul citofono (solo aggiunte, se le scritture sono abilitate).",
                  )
                )
                  setAccessEdit(null);
              }}
            />
          ) : null;
        })()}
      {detail && (
        <Dialog title={detail.title} close={() => setDetail(null)}>
          <div className="detail-content">{detail.content}</div>
          <button onClick={() => setDetail(null)}>Chiudi</button>
        </Dialog>
      )}
    </div>
  );
}
// Reads a new card's number from the device open-door log after the operator swipes it.
// Read only: the device is not put in any special mode and nothing is written to it.
function CardCapture({
  device,
  people,
  api,
  onSaved,
}: {
  device: Item;
  people: Item[];
  api: (path: string, method?: string, body?: unknown) => Promise<any>;
  onSaved: (message: string) => void;
}) {
  const [captureId, setCaptureId] = useState(""),
    [state, setState] = useState<"idle" | "starting" | "waiting" | "done">(
      "idle",
    ),
    [result, setResult] = useState<Item | null>(null),
    [error, setError] = useState(""),
    [attempts, setAttempts] = useState(0),
    // Person, saved message and in-flight save tracked per detected card.
    [personFor, setPersonFor] = useState<Record<string, string>>({}),
    [saved, setSaved] = useState<Record<string, string>>({}),
    [saving, setSaving] = useState("");
  const personOf = (value: string) => personFor[value] ?? people[0]?.id ?? "";
  const base = "/devices/" + device.id + "/card-capture";
  const start = async () => {
    setError("");
    setResult(null);
    setSaved({});
    setState("starting");
    try {
      const r = await api(base, "POST", { confirm: true });
      setCaptureId(r.captureId);
      setAttempts(0);
      setState("waiting");
    } catch (e) {
      setError((e as Error).message);
      setState("idle");
    }
  };
  const poll = useCallback(async () => {
    try {
      const r = await api(base + "/" + captureId, "POST", { confirm: true });
      setResult(r);
      setAttempts((a) => a + 1);
      if (r.cards.length) setState("done");
    } catch (e) {
      setError((e as Error).message);
      setState("idle");
    }
  }, [api, base, captureId]);
  useEffect(() => {
    if (state !== "waiting") return;
    if (attempts >= 24) {
      setState("done");
      return;
    }
    const t = setTimeout(() => void poll(), 5000);
    return () => clearTimeout(t);
  }, [state, attempts, poll]);
  const save = async (value: string) => {
    if (saving) return;
    const personId = personOf(value);
    setError("");
    setSaving(value);
    try {
      await api("/credentials", "POST", {
        personId,
        kind: "rfid",
        value,
        readability: "readable",
        expiresAt: null,
      });
      const m =
        "Tessera salvata per " +
        (people.find((p) => p.id === personId)?.name ?? "la persona");
      setSaved((v) => ({ ...v, [value]: m }));
      onSaved(m);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setSaving("");
    }
  };
  return (
    <div className="card-capture">
      {error && (
        <div role="alert" className="alert error">
          {error}
        </div>
      )}
      <ol>
        <li>Premi «Avvia lettura»: viene letto il log aperture attuale.</li>
        <li>
          Passa la nuova tessera sul lettore di <strong>{device.name}</strong>{" "}
          (verrà rifiutata: è normale).
        </li>
        <li>
          Il numero viene letto dal log aperture, senza scrivere nulla sul
          citofono. Controllo automatico ogni 5 secondi per 2 minuti.
        </li>
      </ol>
      {state === "idle" && (
        <button className="primary" onClick={() => void start()}>
          Avvia lettura
        </button>
      )}
      {state === "starting" && <p>Lettura del log in corso…</p>}
      {state === "waiting" && (
        <p>
          <strong>Passa ora la tessera sul lettore.</strong> In attesa…
          (controllo {attempts + 1}/24){" "}
          <button onClick={() => void poll()}>Controlla adesso</button>
        </p>
      )}
      {result && !result.cards.length && state === "done" && (
        <p>Nessuna tessera rilevata nel tempo previsto.</p>
      )}
      {result?.cards.map((c: Item, i: number) => (
        <div className="panel" key={i}>
          <p>
            Codice tessera: <code className="card-code">{c.value}</code>
            <br />
            <small>
              {c.occurredAt ? date(c.occurredAt) : "Ora non disponibile"} ·{" "}
              {c.outcome === "denied"
                ? "rifiutata"
                : c.outcome === "granted"
                  ? "accettata"
                  : "esito sconosciuto"}
            </small>
          </p>
          {c.knownPerson ? (
            <p>
              Tessera già registrata per <strong>{c.knownPerson}</strong>.
            </p>
          ) : people.length ? (
            <div className="form-fields">
              <label>
                Assegna a persona
                <select
                  aria-label="Assegna a persona"
                  value={personOf(c.value)}
                  disabled={!!saved[c.value]}
                  onChange={(e) =>
                    setPersonFor((v) => ({ ...v, [c.value]: e.target.value }))
                  }
                >
                  {people.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name}
                    </option>
                  ))}
                </select>
              </label>
              <button
                className="primary"
                disabled={!!saved[c.value] || !!saving}
                onClick={() => void save(c.value)}
              >
                {saving === c.value
                  ? "Salvataggio…"
                  : "Salva come credenziale RFID"}
              </button>
              {saved[c.value] && <small>{saved[c.value]}.</small>}
            </div>
          ) : (
            <p className="muted">Crea prima una persona per assegnarla.</p>
          )}
        </div>
      ))}
      {!!result?.unrecognized.length && (
        <div className="alert">
          {result.unrecognized.length} nuovi eventi nel log senza un numero di
          tessera riconoscibile. Formato del campo «extra»:{" "}
          {result.unrecognized
            .map((u: Item) => u.extraShape ?? "assente")
            .join(", ")}
          . Campi: {result.unrecognized[0].fields.join(", ")}. Se il firmware
          non registra il numero delle tessere sconosciute, usa la modalità
          «emissione carte» dall’interfaccia web del citofono e poi «Importa».
        </div>
      )}
      {(state === "done" || result?.cards.length) && (
        <button onClick={() => void start()}>Nuova lettura</button>
      )}
    </div>
  );
}
// One screen for everything a person (or a group) can open: tick entrances and groups, save once.
// Replaces adding/removing one rule or one membership at a time.
function AccessEditor({
  kind,
  subject,
  devices,
  groups,
  people,
  rules,
  busy,
  error,
  save,
  close,
}: {
  kind: "person" | "group";
  subject: Item;
  devices: Item[];
  groups: Item[];
  people: Item[];
  rules: Item[];
  busy: boolean;
  error: string;
  save: (body: Item) => Promise<void>;
  close: () => void;
}) {
  const column = kind === "person" ? "person_id" : "group_id";
  const [relays, setRelays] = useState<Set<string>>(
    () =>
      new Set(
        rules.filter((r) => r[column] === subject.id).map((r) => r.relay_id),
      ),
  );
  const [linked, setLinked] = useState<Set<string>>(
    () =>
      new Set(
        kind === "person"
          ? groups
              .filter((g) => g.members.some((m: Item) => m.id === subject.id))
              .map((g) => g.id)
          : subject.members.map((m: Item) => m.id),
      ),
  );
  const [query, setQuery] = useState("");
  const toggle = (
    set: Set<string>,
    update: (s: Set<string>) => void,
    ids: string[],
    on: boolean,
  ) => {
    const next = new Set(set);
    for (const i of ids) {
      if (on) next.add(i);
      else next.delete(i);
    }
    update(next);
  };
  const groupRelays = (groupId: string) =>
    rules.filter((r) => r.group_id === groupId).map((r) => r.relay_id);
  // Relays a person already gets through the groups currently ticked.
  const viaGroup = new Map<string, string>();
  if (kind === "person")
    for (const g of groups)
      if (linked.has(g.id))
        for (const r of groupRelays(g.id))
          if (!viaGroup.has(r)) viaGroup.set(r, g.name);
  const relayLabel = (d: Item, r: Item) =>
    d.relays.length > 1 ? d.name + " / " + r.name : d.name;
  const effective = devices.flatMap((d) =>
    d.relays
      .filter((r: Item) => relays.has(r.id) || viaGroup.has(r.id))
      .map((r: Item) => relayLabel(d, r)),
  );
  const shown = people.filter((p) =>
    p.name.toLowerCase().includes(query.toLowerCase()),
  );
  const allRelays = devices.flatMap((d) => d.relays.map((r: Item) => r.id));
  return (
    <Dialog
      title={(kind === "person" ? "Accessi · " : "Gruppo · ") + subject.name}
      close={close}
    >
      <form
        className="access-editor"
        onSubmit={(e) => {
          e.preventDefault();
          void save(
            kind === "person"
              ? { relayIds: [...relays], groupIds: [...linked] }
              : { relayIds: [...relays], memberIds: [...linked] },
          );
        }}
      >
        {error && (
          <div role="alert" className="alert error">
            {error}
          </div>
        )}
        <fieldset>
          <legend>
            Ingressi {kind === "person" ? "diretti" : "del gruppo"}
            <span>
              <button
                type="button"
                onClick={() => setRelays(new Set(allRelays))}
              >
                Tutti
              </button>
              <button type="button" onClick={() => setRelays(new Set())}>
                Nessuno
              </button>
            </span>
          </legend>
          {devices.map((d) => {
            const ids = d.relays.map((r: Item) => r.id);
            const all = ids.every((i: string) => relays.has(i));
            return (
              <div className="access-device" key={d.id}>
                {d.relays.length > 1 && (
                  <label className="check-label access-device-name">
                    <input
                      type="checkbox"
                      checked={all}
                      onChange={(e) =>
                        toggle(relays, setRelays, ids, e.target.checked)
                      }
                    />
                    {d.name} · tutti i relay
                  </label>
                )}
                {d.relays.map((r: Item) => (
                  <label
                    className={
                      "check-label" +
                      (d.relays.length > 1 ? " access-relay" : "")
                    }
                    key={r.id}
                  >
                    <input
                      type="checkbox"
                      aria-label={relayLabel(d, r)}
                      checked={relays.has(r.id)}
                      onChange={(e) =>
                        toggle(relays, setRelays, [r.id], e.target.checked)
                      }
                    />
                    {d.relays.length > 1 ? r.name : d.name}
                    {viaGroup.has(r.id) && (
                      <small className="muted">
                        già tramite «{viaGroup.get(r.id)}»
                      </small>
                    )}
                  </label>
                ))}
              </div>
            );
          })}
          {!devices.length && <small>Nessun dispositivo registrato</small>}
        </fieldset>
        {kind === "person" ? (
          <fieldset>
            <legend>Gruppi</legend>
            {groups.map((g) => (
              <label className="check-label" key={g.id}>
                <input
                  type="checkbox"
                  checked={linked.has(g.id)}
                  onChange={(e) =>
                    toggle(linked, setLinked, [g.id], e.target.checked)
                  }
                />
                {g.name}
                <small className="muted">
                  {groupRelays(g.id).length
                    ? "apre " +
                      devices
                        .flatMap((d) =>
                          d.relays
                            .filter((r: Item) =>
                              groupRelays(g.id).includes(r.id),
                            )
                            .map((r: Item) => relayLabel(d, r)),
                        )
                        .join(", ")
                    : "nessun ingresso"}
                </small>
              </label>
            ))}
            {!groups.length && <small>Nessun gruppo</small>}
          </fieldset>
        ) : (
          <fieldset>
            <legend>
              Membri ({linked.size})
              <span>
                <button
                  type="button"
                  onClick={() =>
                    toggle(
                      linked,
                      setLinked,
                      shown.map((p) => p.id),
                      true,
                    )
                  }
                >
                  {query ? "Aggiungi filtrati" : "Tutti"}
                </button>
                <button
                  type="button"
                  onClick={() =>
                    toggle(
                      linked,
                      setLinked,
                      shown.map((p) => p.id),
                      false,
                    )
                  }
                >
                  {query ? "Togli filtrati" : "Nessuno"}
                </button>
              </span>
            </legend>
            <input
              type="search"
              aria-label="Cerca persona"
              placeholder="Cerca persona…"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
            <div className="access-people">
              {shown.map((p) => (
                <label className="check-label" key={p.id}>
                  <input
                    type="checkbox"
                    checked={linked.has(p.id)}
                    onChange={(e) =>
                      toggle(linked, setLinked, [p.id], e.target.checked)
                    }
                  />
                  {p.name}
                  {!p.active && <small className="muted">inattiva</small>}
                </label>
              ))}
            </div>
          </fieldset>
        )}
        {kind === "person" && (
          <p className="access-summary">
            <strong>Potrà aprire:</strong>{" "}
            {effective.length ? effective.join(", ") : "nessun ingresso"}
          </p>
        )}
        <p className="dialog-description">
          Stato desiderato locale: diventa effettivo sui citofoni con la
          sincronizzazione.
        </p>
        <div className="dialog-actions">
          <button type="button" onClick={close} disabled={busy}>
            Annulla
          </button>
          <button type="submit" className="primary" disabled={busy}>
            {busy ? "Salvataggio…" : "Salva accessi"}
          </button>
        </div>
      </form>
    </Dialog>
  );
}
function Dialog({
  title,
  children,
  close,
}: {
  title: string;
  children: React.ReactNode;
  close: () => void;
}) {
  const ref = React.useRef<HTMLDialogElement>(null),
    pressedOutside = React.useRef(false);
  useEffect(() => {
    const el = ref.current!;
    el.showModal();
    return () => el.close();
  }, []);
  return (
    <dialog
      ref={ref}
      onCancel={close}
      // Close only when both press and release happen on the backdrop, outside the box:
      // clicks in the dialog padding or a text selection ending outside keep the form open.
      onMouseDown={(e) => {
        const r = ref.current!.getBoundingClientRect();
        pressedOutside.current =
          e.target === ref.current &&
          (e.clientX < r.left ||
            e.clientX > r.right ||
            e.clientY < r.top ||
            e.clientY > r.bottom);
      }}
      onClick={(e) => {
        const r = ref.current!.getBoundingClientRect();
        const outside =
          e.target === ref.current &&
          (e.clientX < r.left ||
            e.clientX > r.right ||
            e.clientY < r.top ||
            e.clientY > r.bottom);
        if (outside && pressedOutside.current) close();
        pressedOutside.current = false;
      }}
      aria-label={title}
    >
      <div className="dialog-heading">
        <h2>{title}</h2>
        <button aria-label="Chiudi finestra" onClick={close}>
          ×
        </button>
      </div>
      {children}
    </dialog>
  );
}
function FormModal({
  title,
  fields,
  submit,
  close,
  busy,
  description,
  error,
}: {
  title: string;
  fields: Field[];
  submit: (v: Item) => Promise<void>;
  close: () => void;
  busy: boolean;
  description?: string;
  error: string;
}) {
  return (
    <Dialog title={title} close={close}>
      {description && <p className="dialog-description">{description}</p>}
      <form
        onSubmit={(e) => {
          e.preventDefault();
          const f = new FormData(e.currentTarget);
          const v = Object.fromEntries(
            fields.map((field) => [
              field.key,
              field.type === "checkbox"
                ? f.has(field.key)
                : field.type === "number"
                  ? Number(f.get(field.key))
                  : f.get(field.key),
            ]),
          );
          void submit(v);
        }}
      >
        {error && (
          <div role="alert" className="alert error">
            {error}
          </div>
        )}
        <div className="form-fields">
          {fields.map((field) => (
            <label
              className={field.type === "checkbox" ? "check-label" : ""}
              key={field.key}
            >
              {field.type !== "checkbox" && field.label}
              {field.type === "select" ? (
                <select
                  aria-label={field.label}
                  name={field.key}
                  required={field.required}
                  defaultValue={field.value ?? field.options?.[0]?.value}
                >
                  {field.options?.map((o) => (
                    <option key={o.value} value={o.value}>
                      {o.label}
                    </option>
                  ))}
                </select>
              ) : field.type === "textarea" ? (
                <textarea
                  aria-label={field.label}
                  name={field.key}
                  defaultValue={field.value ?? ""}
                />
              ) : (
                <input
                  aria-label={field.label}
                  type={field.type ?? "text"}
                  name={field.key}
                  required={field.required}
                  defaultValue={
                    field.type === "checkbox" ? undefined : (field.value ?? "")
                  }
                  defaultChecked={
                    field.type === "checkbox" ? field.value : undefined
                  }
                  autoComplete={
                    field.type === "password" ? "new-password" : "off"
                  }
                />
              )}
              {field.type === "checkbox" && field.label}
              {field.hint && <small>{field.hint}</small>}
            </label>
          ))}
        </div>
        <div className="dialog-actions">
          <button type="button" onClick={close} disabled={busy}>
            Annulla
          </button>
          <button type="submit" className="primary" disabled={busy}>
            {busy ? "Salvataggio…" : "Salva e conferma"}
          </button>
        </div>
      </form>
    </Dialog>
  );
}
createRoot(document.getElementById("root")!).render(<App />);
