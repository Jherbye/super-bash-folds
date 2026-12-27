import "./tv.css";
import type { ActionName, FighterId } from "../game/contracts";
import { getFighterSkin } from "../game/content";
import { FIGHTER_IDS, getFighterDefinition } from "../game/roster";
import type { UIController, UIScreen } from "../ui/ui";

/* TV host: phone lobby, fighter select, and relaying phone buttons into the game.
   Uses PeerJS (WebRTC) so it works from static hosting with no server of your own. */

interface Deps {
  ui: UIController;
  press(slot: 0 | 1, action: ActionName, down: boolean): void;
  setPaused(paused: boolean): void;
}
interface Pad { id: string; conn: any; seen: number; ready: boolean; cursor: number; locked: boolean; held: Set<ActionName> }
type Phase = "lobby" | "select" | "versus" | "fight" | "pause" | "results" | "off";

const COLS = 7;
const roster = FIGHTER_IDS.filter((id) => getFighterSkin(id, "00").visualReady);
const script = (src: string) => new Promise<void>((ok, fail) => {
  const el = Object.assign(document.createElement("script"), { src, onload: () => ok(), onerror: () => fail(new Error(src)) });
  document.head.append(el);
});

export function createTvHost({ ui, press, setPaused }: Deps) {
  const app = document.querySelector<HTMLElement>("#app")!;
  const view = Object.assign(document.createElement("div"), { className: "tv" });
  document.body.append(view);
  const pads: [Pad | null, Pad | null] = [null, null];
  let phase: Phase = "lobby";
  let qr = "";
  let link = "";
  let status = "Creating your room…";
  let cpuPick = 0;

  const send = (slot: number) => {
    const p = pads[slot];
    if (p?.conn.open) p.conn.send({ slot, mode: phase === "off" ? "wait" : phase, ready: phase === "select" ? p.locked : p.ready });
  };

  const portrait = (id: FighterId) => getFighterSkin(id, "00").portrait;
  const side = (slot: 0 | 1) => {
    const p = pads[slot];
    const cpu = !p && slot === 1;
    const id = roster[p ? p.cursor : cpuPick]!;
    const f = getFighterDefinition(id);
    const hidden = cpu && !pads[0]?.locked;
    return `<div class="tv-side p${slot + 1}${p?.locked ? " locked" : ""}">
      ${hidden ? `<b class="tv-q">?</b>` : `<img src="${portrait(id)}" alt="">`}
      <div class="tv-name"><small>${cpu ? "CPU" : `Player ${slot + 1}`}</small><strong>${hidden ? "Random" : f.displayName}</strong><span>${hidden ? "" : f.archetype}</span></div>
    </div>`;
  };

  const render = () => {
    const hidden = phase === "off" || phase === "fight" || phase === "pause" || phase === "results";
    view.hidden = hidden;
    app.inert = !hidden;
    if (hidden) return;
    view.dataset.phase = phase;
    if (phase === "lobby") {
      const slot = (i: 0 | 1) => {
        const p = pads[i];
        return `<div class="tv-slot p${i + 1}${p?.ready ? " locked" : ""}"><strong>P${i + 1}</strong><span>${p ? (p.ready ? "Ready!" : "Press Ready on your phone") : i ? "Join, or fight the CPU" : "Scan to join"}</span></div>`;
      };
      view.innerHTML = `<h1><span>Super</span>Bash Folds</h1>
        <div class="tv-lobby">${slot(0)}
          <div class="tv-qr">${qr || `<p>${status}</p>`}<em>${qr ? "Scan with your phone camera" : ""}</em></div>
          ${slot(1)}</div>
        <p class="tv-link">${link}</p>
        <button class="tv-local">Play with keyboard or gamepad</button>`;
      view.querySelector<HTMLButtonElement>(".tv-local")!.onclick = () => { phase = "off"; render(); };
    } else {
      const cards = roster.map((id, n) => {
        const on = [0, 1].filter((s) => pads[s]?.cursor === n).map((s) => ` c${s + 1}`).join("");
        return `<div class="tv-card${on}"><img src="${portrait(id).replace(/\.png$/, ".thumb.webp")}" alt=""></div>`;
      }).join("");
      view.innerHTML = `<h2>${phase === "versus" ? "Get ready!" : "Choose your fighter"}</h2>
        ${side(0)}<div class="tv-vs">VS</div>${side(1)}
        <div class="tv-grid">${cards}</div>`;
    }
  };

  const go = (next: Phase) => { phase = next; render(); send(0); send(1); };

  const toSelect = () => {
    pads.forEach((p) => { if (p) p.locked = false; });
    cpuPick = Math.floor(Math.random() * roster.length);
    go("select");
  };

  const fight = () => {
    go("versus");
    window.setTimeout(() => {
      if (phase !== "versus") return;
      ui.launchFromPhones(
        [roster[pads[0]!.cursor]!, roster[pads[1]?.cursor ?? cpuPick]!],
        !pads[1],
      );
    }, 2200);
  };

  const click = (action: string) => app.querySelector<HTMLButtonElement>(`[data-ui-action='${action}']`)?.click();

  const onButton = (slot: 0 | 1, action: ActionName, down: boolean) => {
    const p = pads[slot]!;
    if (down) p.held.add(action); else p.held.delete(action);
    if (phase === "fight") {
      if (action === "pause") { if (down) setPaused(true); } else press(slot, action, down);
      return;
    }
    if (!down) return;
    if (phase === "pause") {
      if (action === "attack" || action === "pause") setPaused(false);
      else if (action === "grab") click("pause-restart");
      else if (action === "special") click("pause-quit");
    } else if (phase === "results") {
      click(action === "attack" ? "result-rematch" : action === "grab" ? "result-select" : action === "special" ? "result-home" : "");
    } else if (phase === "lobby") {
      if (action === "attack") p.ready = true;
      if (action === "special") p.ready = false;
      const joined = pads.filter(Boolean) as Pad[];
      if (joined.every((x) => x.ready)) toSelect(); else { render(); send(slot); }
    } else if (phase === "select") {
      const step = { left: -1, right: 1, up: -COLS, down: COLS }[action as "left"];
      if (step && !p.locked) p.cursor = (p.cursor + step + roster.length) % roster.length;
      if (action === "attack") p.locked = true;
      if (action === "special") {
        if (p.locked) p.locked = false;
        else { pads.forEach((x) => { if (x) x.ready = false; }); return go("lobby"); }
      }
      if (pads.every((x) => !x || x.locked)) fight(); else { render(); send(slot); }
    }
  };

  const drop = (slot: 0 | 1) => {
    const p = pads[slot];
    if (!p) return;
    p.held.forEach((a) => press(slot, a, false));
    p.held.clear();
    p.conn.close();
    // Mid-match the seat stays reserved so the same phone can rejoin.
    if (phase === "fight") setPaused(true);
    if (phase === "lobby" || phase === "off") pads[slot] = null;
    else if (phase === "select" || phase === "versus") { pads[slot] = null; go("lobby"); return; }
    render();
  };

  const accept = (conn: any) => {
    let slot = -1;
    conn.on("data", (msg: any) => {
      if (msg.join) {
        let n = pads.findIndex((p) => p?.id === msg.join);
        if (n < 0 && (phase === "lobby" || phase === "off")) n = pads.findIndex((p) => !p);
        if (n < 0) return conn.send({ mode: "full" });
        slot = n;
        const old = pads[slot as 0 | 1];
        pads[slot as 0 | 1] = { id: msg.join, conn, seen: Date.now(), ready: old?.ready ?? false, locked: old?.locked ?? false, cursor: old?.cursor ?? slot * (COLS - 1) % roster.length, held: new Set() };
        if (phase === "off") phase = "lobby";
        render(); send(slot);
        return;
      }
      if (slot < 0 || pads[slot as 0 | 1]?.conn !== conn) return;
      pads[slot as 0 | 1]!.seen = Date.now();
      if (msg.a) onButton(slot as 0 | 1, msg.a, Boolean(msg.d));
    });
    conn.on("close", () => { if (slot >= 0 && pads[slot as 0 | 1]?.conn === conn) drop(slot as 0 | 1); });
  };

  window.setInterval(() => {
    ([0, 1] as const).forEach((s) => { const p = pads[s]; if (p?.conn.open && Date.now() - p.seen > 7000) drop(s); });
  }, 2000);

  render();
  void (async () => {
    try {
      await Promise.all([
        script("https://cdn.jsdelivr.net/npm/peerjs@1.5.4/dist/peerjs.min.js"),
        script("https://cdn.jsdelivr.net/npm/qrcode-generator@1.4.4/qrcode.js"),
      ]);
      const room = `sbf-${Math.random().toString(36).slice(2, 8)}`;
      const { Peer, qrcode } = window as any;
      const peer = new Peer(room);
      peer.on("open", () => {
        link = new URL(`pad.html?room=${room}`, location.href).href;
        const code = qrcode(0, "M");
        code.addData(link); code.make();
        qr = code.createSvgTag({ scalable: true, margin: 2 });
        render();
      });
      peer.on("connection", accept);
      peer.on("disconnected", () => peer.reconnect());
      peer.on("error", () => { if (!qr) { status = "Could not create a room. Check the internet and reload."; render(); } });
    } catch {
      status = "Could not load the phone controller tools. Check the internet and reload.";
      render();
    }
  })();

  return {
    onScreen(screen: UIScreen) {
      if (phase === "off" || !pads.some(Boolean)) return;
      if (screen === "gameplay") go("fight");
      else if (screen === "results") go("results");
      else if (screen === "character-select") queueMicrotask(toSelect);
      else if (screen === "home" && phase !== "lobby") {
        pads.forEach((p, i) => { if (p) { p.ready = false; if (!p.conn.open) pads[i] = null; } });
        queueMicrotask(() => go("lobby"));
      }
    },
    onPause(paused: boolean) {
      if (phase === "fight" || phase === "pause") go(paused ? "pause" : "fight");
    },
  };
}
