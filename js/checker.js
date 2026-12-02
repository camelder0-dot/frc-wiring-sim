// Wiring checker.
//
// Works on electrical "nets": groups of terminals joined by wires or by a
// part's insides (a connector, a WAGO, a motor's two CAN ports). From those it
// works out which devices actually get power, whether CAN chains reach the
// controller and are terminated, and whether the network/USB links make sense.
//
// Rules follow the FRC wiring guides and game manual as of the 2026 season;
// check the current game manual before relying on them for inspection.

import { PARTS, acceptOf, displayNames } from './parts.js';

class UnionFind {
  constructor() { this.parent = new Map(); }
  find(k) {
    if (!this.parent.has(k)) this.parent.set(k, k);
    let r = k;
    while (this.parent.get(r) !== r) r = this.parent.get(r);
    while (this.parent.get(k) !== r) { const n = this.parent.get(k); this.parent.set(k, r); k = n; }
    return r;
  }
  union(a, b) { const ra = this.find(a); const rb = this.find(b); if (ra !== rb) this.parent.set(ra, rb); }
}

// Smallest (thinnest) wire allowed for a breaker or fuse size.
export function requiredGauge(amps) {
  if (!amps) return null;
  if (amps <= 5) return 22;
  if (amps <= 20) return 18;
  if (amps <= 30) return 14;
  return 12;
}

const K = (part, port) => `${part}|${port}`;

export function runCheck(state) {
  const issues = [];
  const parts = state.parts;
  const names = displayNames(state);
  const N = (p) => names.get(typeof p === 'string' ? p : p.id);
  const D = (p) => PARTS[p.type];
  const add = (sev, msg, partIds = [], wireIds = []) => issues.push({ sev, msg, parts: partIds, wires: wireIds });
  const ofType = (...types) => parts.filter((p) => types.includes(p.type));
  const pdList = parts.filter((p) => D(p).pd);
  const PD = (p) => D(p).pd;

  const wireAtKey = new Map();
  for (const w of state.wires) { wireAtKey.set(K(w.a.part, w.a.port), w); wireAtKey.set(K(w.b.part, w.b.port), w); }
  const isWired = (pid, port) => wireAtKey.has(K(pid, port));
  const otherEnd = (pid, port) => {
    const w = wireAtKey.get(K(pid, port));
    if (!w) return null;
    return w.a.part === pid && w.a.port === port ? w.b : w.a;
  };
  const byId = new Map(parts.map((p) => [p.id, p]));

  const powered = new Map();   // part id -> true when it really has power
  const canOk = new Map();     // part id -> true when on a good CAN bus
  const canCore = new Map();   // part id -> SystemCore id its CAN bus leads to
  const canIdClash = new Set();

  // ============================================================ power nets
  const uf = new UnionFind();
  for (const p of parts) for (const pt of D(p).ports) if (pt.kind === 'pwr') uf.find(K(p.id, pt.id));
  for (const w of state.wires) if (w.kind === 'pwr') uf.union(K(w.a.part, w.a.port), K(w.b.part, w.b.port));
  for (const p of parts) {
    for (const [a, b] of D(p).links || []) {
      if (D(p).portMap[a].kind === 'pwr') uf.union(K(p.id, a), K(p.id, b));
    }
  }
  const net = (pid, port) => uf.find(K(pid, port));

  // Battery terminals.
  const batPlus = new Set();
  const batMinus = new Set();
  for (const b of ofType('battery')) {
    if (!isWired(b.id, '+') && !isWired(b.id, '-')) { add('error', `${N(b)} isn’t connected to anything.`, [b.id]); continue; }
    if (net(b.id, '+') === net(b.id, '-')) {
      add('error', `${N(b)}: + and − are wired together. That’s a dead short!`, [b.id]);
      continue;
    }
    batPlus.add(net(b.id, '+'));
    batMinus.add(net(b.id, '-'));
  }
  if (ofType('battery').length > 1) add('warn', 'There is more than one battery. A robot runs on exactly one.', ofType('battery').map((b) => b.id));

  // Main breaker: whatever is on the far side of a closed breaker from battery + is "switched" power.
  const switched = new Set();
  const behindOpenBreaker = new Set();
  for (const br of ofType('breaker')) {
    const n1 = net(br.id, 'bat');
    const n2 = net(br.id, 'out');
    if (!isWired(br.id, 'bat') && !isWired(br.id, 'out')) { add('error', `${N(br)} isn’t connected.`, [br.id]); continue; }
    if (n1 === n2) { add('error', `${N(br)} is bypassed: both of its terminals are on the same wire.`, [br.id]); continue; }
    const closed = br.props.closed !== false;
    let fed = false;
    for (const [inNet, outNet] of [[n1, n2], [n2, n1]]) {
      if (batPlus.has(inNet) && !batPlus.has(outNet)) {
        fed = true;
        if (closed) switched.add(outNet); else behindOpenBreaker.add(outNet);
      }
    }
    if (!fed) {
      if (batMinus.has(n1) || batMinus.has(n2)) add('error', `${N(br)} is on battery −. The main breaker goes on the + side.`, [br.id]);
      else add('error', `${N(br)} isn’t connected to battery +.`, [br.id]);
    }
    if (!closed && fed) add('warn', `${N(br)} is switched off, so the robot has no power.`, [br.id]);
  }

  // Power distribution main input.
  const pdhPowered = new Map();
  for (const pdh of pdList) {
    const vp = net(pdh.id, 'vin+');
    const vm = net(pdh.id, 'vin-');
    let ok = true;
    if (!isWired(pdh.id, 'vin+') && !isWired(pdh.id, 'vin-')) {
      add('error', `${N(pdh)} has no main power. Wire its input to the main breaker (+) and battery (−).`, [pdh.id]);
      ok = false;
    } else {
      if (!isWired(pdh.id, 'vin+')) { add('error', `${N(pdh)}: main input + isn’t connected. It should come from the main breaker.`, [pdh.id]); ok = false; }
      else if (batPlus.has(vp)) { add('error', `${N(pdh)}: main input + goes straight to the battery. It has to go through the 120A main breaker.`, [pdh.id]); ok = false; }
      else if (batMinus.has(vp)) { add('error', `${N(pdh)}: main input + is connected to battery −. Reversed polarity!`, [pdh.id]); ok = false; }
      else if (behindOpenBreaker.has(vp)) { ok = false; }
      else if (!switched.has(vp)) { add('error', `${N(pdh)}: main input + isn’t connected to the main breaker.`, [pdh.id]); ok = false; }

      if (!isWired(pdh.id, 'vin-')) { add('error', `${N(pdh)}: main input − isn’t connected. It goes straight to battery −.`, [pdh.id]); ok = false; }
      else if (batPlus.has(vm) || switched.has(vm)) { add('error', `${N(pdh)}: main input − is connected to battery +. Reversed polarity!`, [pdh.id]); ok = false; }
      else if (!batMinus.has(vm)) { add('error', `${N(pdh)}: main input − isn’t connected to battery −.`, [pdh.id]); ok = false; }
    }
    pdhPowered.set(pdh.id, ok);
    powered.set(pdh.id, ok);
  }

  // PDH channel terminals, by net.
  const sources = new Map(); // net -> [{pdh, ch}]
  const grounds = new Map(); // net -> [{pdh, ch}]
  const push = (m, k, v) => { if (!m.has(k)) m.set(k, []); m.get(k).push(v); };
  for (const pdh of pdList) {
    for (let ch = 0; ch < PD(pdh).channels; ch++) {
      push(sources, net(pdh.id, `ch${ch}+`), { pdh, ch });
      push(grounds, net(pdh.id, `ch${ch}-`), { pdh, ch });
    }
  }
  const isGround = (n) => grounds.has(n) || batMinus.has(n);
  const chName = (s) => `${pdList.length > 1 ? `${N(s.pdh)} ` : `${D(s.pdh).short} `}channel ${s.ch}`;
  const amps = (s) => (s.pdh.props.breakers || [])[s.ch] || 0;

  // Channel-level shorts and ties (only report channels that have something wired).
  for (const [n, list] of sources) {
    const wired = list.filter((s) => isWired(s.pdh.id, `ch${s.ch}+`));
    if (!wired.length) continue;
    if (list.length > 1) add('error', `${list.map(chName).join(' and ')} are wired together. Power distribution channels must never be joined.`, [...new Set(list.map((s) => s.pdh.id))]);
    if (isGround(n)) add('error', `${chName(list[0])}: + is shorted to −.`, [list[0].pdh.id]);
    if (batPlus.has(n) || switched.has(n)) add('error', `${chName(list[0])}: + is wired back to the main power. Remove that wire.`, [list[0].pdh.id]);
  }

  // Devices.
  const channelUsers = new Map(); // "pdhId|ch" -> [part]
  for (const p of parts) {
    const pw = D(p).power;
    if (!pw) continue;
    powered.set(p.id, false);
    const kp = K(p.id, pw.plus);
    const km = K(p.id, pw.minus);
    if (!wireAtKey.has(kp) && !wireAtKey.has(km)) { add('error', `${N(p)} has no power wires.`, [p.id]); continue; }
    const np = net(p.id, pw.plus);
    const nm = net(p.id, pw.minus);
    if (np === nm) { add('error', `${N(p)}: + and − are wired together. That’s a short!`, [p.id]); continue; }

    const src = sources.get(np) || [];
    let ok = true;
    if (!wireAtKey.has(kp)) { add('error', `${N(p)}: power + isn’t connected.`, [p.id]); ok = false; }
    else if (batPlus.has(np) || switched.has(np)) { add('error', `${N(p)} is wired straight to the battery or main breaker. Power it from its own power distribution channel so it has a breaker.`, [p.id]); ok = false; }
    else if (isGround(np)) { add('error', `${N(p)}: + is connected to a − terminal. Reversed polarity!`, [p.id]); ok = false; }
    else if (!src.length) { add('error', `${N(p)}: + doesn’t reach a power distribution channel.`, [p.id]); ok = false; }
    else if (src.length > 1) { ok = false; } // reported above as joined channels

    if (!wireAtKey.has(km)) { add('error', `${N(p)}: power − isn’t connected.`, [p.id]); ok = false; }
    else if (sources.has(nm) && (sources.get(nm) || []).some((s) => isWired(s.pdh.id, `ch${s.ch}+`))) { add('error', `${N(p)}: − is connected to a channel + terminal. Reversed polarity!`, [p.id]); ok = false; }
    else if (batPlus.has(nm) || switched.has(nm)) { add('error', `${N(p)}: − is connected to battery +. Reversed polarity!`, [p.id]); ok = false; }
    else if (!isGround(nm)) { add('error', `${N(p)}: − doesn’t reach a power distribution − terminal.`, [p.id]); ok = false; }

    if (src.length === 1) {
      const s = src[0];
      const key = `${s.pdh.id}|${s.ch}`;
      if (!channelUsers.has(key)) channelUsers.set(key, []);
      channelUsers.get(key).push(p);
      const g = grounds.get(nm) || [];
      if (ok && g.length && !g.some((x) => x.pdh === s.pdh && x.ch === s.ch)) {
        add('warn', `${N(p)}: + is on ${chName(s)}, but − goes to a different channel. Use the − terminal of the same channel.`, [p.id]);
      }
      const a = amps(s);
      if (!a) { add('error', `${chName(s)} has no breaker or fuse in it, so ${N(p)} gets no power.`, [p.id, s.pdh.id]); ok = false; }
      const pd = PD(s.pdh);
      if (pw.role === 'motor' && pd.isLow(s.ch)) {
        add('warn', `${N(p)} is on low-current ${chName(s)} (${pd.lowMax}A max). Motors belong on ${pd.highText} with a 40A breaker.`, [p.id]);
      }
      if (pw.role === 'core' || pw.role === 'radio') {
        const what = pw.role === 'core' ? 'The controller' : 'The radio';
        if (pd.switchable != null && s.ch === pd.switchable) { add('error', `${N(p)} is on the switchable channel ${s.ch}, which can be turned off by code. ${what} must be on a channel that is always on (${pd.lowText}).`, [p.id]); }
        else if (pd.hasLow !== false && !pd.isLow(s.ch)) add('warn', `${N(p)} is on high-current ${chName(s)}. Wiring guides put ${what.toLowerCase()} on a fused low-current channel (${pd.lowText}).`, [p.id]);
        else if (a && a !== 10) add('warn', `${N(p)}: a 10A ${pd.lowKind} is the usual choice for ${what.toLowerCase()}; this channel has ${a}A.`, [p.id]);
      }
      if (ok && !pdhPowered.get(s.pdh.id)) ok = false; // the PDH problem is already reported
    }
    powered.set(p.id, ok);
  }

  // Each motor controller needs its own channel.
  for (const [key, users] of channelUsers) {
    const motors = users.filter((u) => D(u).power.role === 'motor');
    if (motors.length > 1) {
      const [pdhId, ch] = key.split('|');
      add('error', `${motors.map(N).join(', ')} share ${chName({ pdh: byId.get(pdhId), ch })}. Each motor controller needs its own channel and breaker.`, motors.map((m) => m.id));
    }
    if (users.length > 1 && users.some((u) => ['core', 'radio'].includes(D(u).power.role))) {
      const [pdhId, ch] = key.split('|');
      add('warn', `${users.map(N).join(', ')} share ${chName({ pdh: byId.get(pdhId), ch })}. Give the controller and radio their own fused channels.`, users.map((u) => u.id));
    }
  }

  // Wire sizes.
  for (const w of state.wires) {
    if (w.kind !== 'pwr') continue;
    const g = w.gauge || 18;
    for (const end of [w.a, w.b]) {
      const p = byId.get(end.part);
      const pt = D(p).portMap[end.port];
      const acc = acceptOf(p, pt);
      if (!acc) continue;
      if (g < acc.min) add('error', `${g} AWG is too thick for ${pt.label} on ${N(p)} (fits ${acc.min}–${acc.max} AWG).`, [p.id], [w.id]);
      else if (g > acc.max) add('error', `${g} AWG is too thin for ${pt.label} on ${N(p)} (fits ${acc.min}–${acc.max} AWG).`, [p.id], [w.id]);
    }
    const n = net(w.a.part, w.a.port);
    if (batPlus.has(n) || batMinus.has(n) || switched.has(n) || behindOpenBreaker.has(n)) {
      if (g > 6) add('error', `Main power wiring (battery → main breaker → power distribution) must be 6 AWG or thicker. This wire is ${g} AWG.`, [], [w.id]);
      continue;
    }
    const chans = [...(sources.get(n) || []), ...(grounds.get(n) || [])].filter((s) => isWired(s.pdh.id, `ch${s.ch}+`) || isWired(s.pdh.id, `ch${s.ch}-`));
    const maxAmps = Math.max(0, ...chans.map(amps));
    const req = requiredGauge(maxAmps);
    if (req && g > req) add('error', `A ${maxAmps}A circuit needs ${req} AWG wire or thicker. This wire is ${g} AWG.`, [], [w.id]);
  }

  // ============================================================ motors without controllers
  for (const p of parts) {
    const need = D(p).motorNeeds;
    if (need) {
      const o = otherEnd(p.id, 'mot');
      const ctrl = o && byId.get(o.part);
      if (!ctrl || !need.includes(ctrl.type) || o.port !== 'mot') {
        add('error', `${N(p)} isn’t plugged into a motor controller (${need.map((t) => PARTS[t].name).join(' or ')}).`, [p.id]);
      } else {
        powered.set(p.id, !!powered.get(ctrl.id));
      }
    }
    if ((p.type === 'sparkmax' || p.type === 'sparkflex') && !isWired(p.id, 'mot')) {
      add('warn', `${N(p)} has no motor plugged in.`, [p.id]);
    }
  }

  // ============================================================ CAN
  const cuf = new UnionFind();
  for (const p of parts) for (const pt of D(p).ports) if (pt.kind === 'can') cuf.find(K(p.id, pt.id));
  for (const w of state.wires) if (w.kind === 'can') cuf.union(K(w.a.part, w.a.port), K(w.b.part, w.b.port));
  for (const p of parts) {
    for (const [a, b] of D(p).links || []) if (D(p).portMap[a].kind === 'can') cuf.union(K(p.id, a), K(p.id, b));
  }
  const cnet = (pid, port) => cuf.find(K(pid, port));

  const buses = new Map(); // net -> { roots: [{core, port}], devices: [], terms: n, termParts: [] }
  const bus = (n) => { if (!buses.has(n)) buses.set(n, { roots: [], devices: [], terms: 0, termParts: [] }); return buses.get(n); };
  for (const core of ofType('systemcore')) {
    for (const port of D(core).canBus) {
      if (!isWired(core.id, port)) continue;
      const b = bus(cnet(core.id, port));
      b.roots.push({ core, port });
      b.terms += 1;
    }
  }
  for (const p of parts) {
    const c = D(p).can;
    if (c) {
      const anyWired = c.ports.some((pt) => isWired(p.id, pt));
      if (!anyWired) {
        if (!c.optional) add('error', `${N(p)} isn’t wired to CAN.`, [p.id]);
        continue;
      }
      const b = bus(cnet(p.id, c.ports[0]));
      b.devices.push(p);
      if (D(p).pd && p.props.term) {
        b.terms += 1;
        b.termParts.push(p);
        if (c.ports.every((pt) => isWired(p.id, pt))) {
          add('warn', `${N(p)}: CAN termination is on, but it is in the middle of the chain. Only the device at the far end should be terminated.`, [p.id]);
        }
      }
    }
    if (D(p).canTerm && isWired(p.id, 'A')) {
      const b = bus(cnet(p.id, 'A'));
      b.terms += 1;
      b.termParts.push(p);
    }
  }
  for (const b of buses.values()) {
    const label = b.roots.length ? `CAN bus ${b.roots.map((r) => D(r.core).portMap[r.port].tag).join('/')}` : 'This CAN chain';
    if (!b.roots.length) {
      if (b.devices.length) add('error', `${b.devices.map(N).join(', ')}: this CAN chain doesn’t reach SystemCore.`, b.devices.map((d) => d.id));
      continue;
    }
    if (b.roots.length > 1) {
      add('error', `${b.roots.map((r) => D(r.core).portMap[r.port].tag).join(' and ')} on SystemCore are wired into one chain. Each CAN bus is a separate chain.`, b.roots.map((r) => r.core.id));
    }
    if (b.devices.length) {
      if (b.terms < 2) add('warn', `${label} is only terminated at SystemCore. Put a 120Ω terminator at the far end: add a CAN Terminator, or turn on a REV PDH’s termination switch if the PDH is last. (The CTRE PDP 2.0 has no CAN, so it can’t terminate the bus.)`, b.devices.map((d) => d.id));
      else if (b.terms > 2) add('warn', `${label} has ${b.terms} terminators. It should have exactly 2, one at each end (SystemCore counts as one).`, b.termParts.map((p) => p.id));
    }
    // Duplicate CAN IDs among devices of the same family.
    const byFamily = new Map();
    for (const d of b.devices) {
      const k = `${D(d).can.family}#${d.props.canId}`;
      if (!byFamily.has(k)) byFamily.set(k, []);
      byFamily.get(k).push(d);
    }
    for (const [k, list] of byFamily) {
      if (list.length < 2) continue;
      const [fam, id] = k.split('#');
      add('error', `${list.map(N).join(', ')} ${list.length === 2 ? 'both' : 'all'} use CAN ID ${id} (${fam}). IDs must be unique per device type on a bus.`, list.map((d) => d.id));
      list.forEach((d) => canIdClash.add(d.id));
    }
    const good = b.roots.length === 1;
    for (const d of b.devices) { canOk.set(d.id, good); if (good) canCore.set(d.id, b.roots[0].core.id); }
  }

  // ============================================================ Ethernet & USB
  const ethPeers = (pid) => state.wires.filter((w) => w.kind === 'eth' && (w.a.part === pid || w.b.part === pid))
    .map((w) => (w.a.part === pid ? { mine: w.a.port, other: w.b } : { mine: w.b.port, other: w.a }));

  const coreRadio = new Set();
  for (const r of ofType('radio')) {
    const peers = ethPeers(r.id);
    const toCore = peers.filter((x) => byId.get(x.other.part).type === 'systemcore');
    if (!toCore.length) add('error', `${N(r)} isn’t connected to SystemCore with Ethernet. Plug the radio’s RIO port into the controller.`, [r.id]);
    else {
      toCore.forEach((x) => coreRadio.add(x.other.part));
      if (!toCore.some((x) => x.mine === 'rio')) add('warn', `${N(r)}: plug SystemCore into the radio’s RIO port.`, [r.id]);
    }
    if (peers.some((x) => x.mine === 'ds')) add('warn', `${N(r)}: the DS port is for tethering a laptop. Use an AUX port for devices on the robot.`, [r.id]);
  }
  for (const c of ofType('systemcore')) {
    if (ofType('radio').length && !coreRadio.has(c.id)) add('warn', `${N(c)} isn’t connected to a radio, so it can’t talk to the driver station.`, [c.id]);
  }
  for (const l of ofType('limelight')) {
    const peers = ethPeers(l.id);
    if (!peers.length) add('error', `${N(l)} has no Ethernet connection. Plug it into a radio AUX port or SystemCore.`, [l.id]);
    else if (!peers.some((x) => ['radio', 'systemcore'].includes(byId.get(x.other.part).type))) add('error', `${N(l)}: its Ethernet should go to a radio AUX port or SystemCore.`, [l.id]);
  }
  for (const cam of parts.filter((p) => D(p).usbDevice)) {
    const o = otherEnd(cam.id, 'usb');
    const host = o && byId.get(o.part);
    if (!host) add('error', `${N(cam)} isn’t plugged into a USB port.`, [cam.id]);
    else if (host.type !== 'systemcore') add('error', `${N(cam)} must plug into a USB port on SystemCore (or a coprocessor).`, [cam.id]);
    else powered.set(cam.id, !!powered.get(host.id));
  }

  // ============================================================ whole robot
  const missing = [
    ['battery', 'a battery'], ['breaker', 'a 120A main breaker'], ['pd', 'a power distribution board (CTRE PDP 2.0 or REV PDH)'],
    ['systemcore', 'a SystemCore controller'], ['radio', 'a radio'],
  ].filter(([t]) => !(t === 'pd' ? pdList.length : ofType(t).length)).map(([, label]) => label);
  if (missing.length && parts.length) add('info', `To run, the robot still needs ${missing.join(', ')}.`);

  // ============================================================ status & LEDs
  const sevRank = { error: 3, warn: 2, info: 1 };
  const status = new Map();
  const wireStatus = new Map();
  for (const i of issues) {
    if (i.sev === 'info') continue;
    for (const id of i.parts) if ((sevRank[status.get(id)] || 0) < sevRank[i.sev]) status.set(id, i.sev);
    for (const id of i.wires) if ((sevRank[wireStatus.get(id)] || 0) < sevRank[i.sev]) wireStatus.set(id, i.sev);
  }
  for (const p of parts) if (!status.has(p.id)) status.set(p.id, 'ok');

  // Lights show the robot as it sits on the cart: powered, robot code running,
  // disabled, not connected to the field. Hover a light to see what it means.
  const leds = new Map();
  const off = (title) => ({ c: 'off', title });
  // CAN traffic only exists if the SystemCore at the end of the bus has power.
  const canLive = (id) => !!canOk.get(id) && !!powered.get(canCore.get(id));
  for (const p of parts) {
    const on = !!powered.get(p.id);
    const d = D(p);
    switch (p.type) {
      case 'krakenx60': case 'krakenx44': case 'falcon500': case 'pigeon2': {
        // CTRE Talon FX / Pigeon 2.0: two LEDs.
        if (!on) leds.set(p.id, [off('Off: no power'), off('Off: no power')]);
        else if (!canLive(p.id)) {
          const t = 'Alternating red: no CAN signal';
          leds.set(p.id, [{ c: 'red', blink: true, title: t }, { c: 'red', blink: true, alt: true, title: t }]);
        } else {
          const t = 'Blinking orange together: CAN OK, robot disabled';
          leds.set(p.id, [{ c: 'orange', blink: true, title: t }, { c: 'orange', blink: true, title: t }]);
        }
        break;
      }
      case 'cancoder': {
        // One LED; rapid blink color shows the magnet, brightness shows CAN.
        if (!on) leds.set(p.id, [off('Off: no power')]);
        else if (!canLive(p.id)) leds.set(p.id, [{ c: 'green', blink: true, fast: true, dim: true, title: 'Dim rapid blink: no CAN since power-up (green assumes the magnet is in range)' }]);
        else leds.set(p.id, [{ c: 'green', blink: true, fast: true, title: 'Bright rapid green: CAN OK, magnet in range' }]);
        break;
      }
      case 'sparkmax': case 'sparkflex':
        if (!on) leds.set(p.id, [off('Off: no power')]);
        else if (!canLive(p.id)) leds.set(p.id, [{ c: 'magenta', blink: true, title: 'Blinking magenta: brake mode, no CAN signal' }]);
        else leds.set(p.id, [{ c: 'magenta', title: 'Solid magenta: brake mode, CAN OK, disabled' }]);
        break;
      case 'pdh': {
        const main = !on ? off('Off: no power')
          : canLive(p.id) ? { c: 'green', title: 'Solid green: talking to SystemCore over CAN' }
            : { c: 'blue', title: 'Solid blue: powered, no CAN communication' };
        const br = p.props.breakers || [];
        const chans = Array.from({ length: d.pd.channels }, (_, n) => (on && !br[n]
          ? { c: 'red', title: `Channel ${n}: solid red, no breaker or fuse so no voltage` }
          : off(`Channel ${n}: off = OK`)));
        leds.set(p.id, [main, ...chans]);
        break;
      }
      case 'systemcore': {
        if (!on) { leds.set(p.id, Object.assign([off('POWER off: no power or reversed polarity'), off('MODE'), off('STATUS')], { screen: [] })); break; }
        const nCan = parts.filter((x) => canCore.get(x.id) === p.id).length;
        const arr = [
          { c: 'green', title: 'POWER solid green: normal' },
          { c: 'yellow', title: 'MODE solid yellow: robot disabled' },
          off('STATUS off: no faults'),
        ];
        arr.screen = ['TEAM ----', 'DISABLED', coreRadio.has(p.id) ? 'RADIO  linked' : 'RADIO  none', `CAN    ${nCan} device${nCan === 1 ? '' : 's'}`];
        leds.set(p.id, arr);
        break;
      }
      case 'radio': {
        if (!on) { leds.set(p.id, d.leds.map(() => off('Off: no power'))); break; }
        const linked = ethPeers(p.id).some((x) => x.mine === 'rio' && byId.get(x.other.part).type === 'systemcore' && powered.get(x.other.part));
        leds.set(p.id, [
          { c: 'green', title: 'PWR green: powered' },
          { c: 'green', blink: true, title: 'SYS blinking once a second: running, but can’t reach the field (normal in the pits)' },
          { c: 'green', title: '2.4G green: Wi-Fi available' },
          off('6G off: no driver station connected'),
          linked ? { c: 'green', title: 'RIO green: link to SystemCore' } : off('RIO off: nothing linked on the RIO port'),
        ]);
        break;
      }
      case 'limelight':
        if (!on) leds.set(p.id, d.leds.map(() => off('Off: no power')));
        else leds.set(p.id, d.leds.map((_, i) => ({ c: 'green', scan: true, delay: -(1.6 - i * 0.4), title: 'Slow sweep: running, no targets in view' })));
        break;
      default:
        break;
    }
  }

  issues.sort((a, b) => sevRank[b.sev] - sevRank[a.sev]);
  const counts = { error: 0, warn: 0, info: 0 };
  for (const i of issues) counts[i.sev]++;
  return { issues, status, wireStatus, leds, powered, counts };
}
