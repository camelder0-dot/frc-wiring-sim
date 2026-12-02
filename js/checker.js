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

// The core idea behind every breaker/wire-size message. Written for students who
// may think a bigger breaker "sends more power": it doesn't.
const WHY_GAUGE = 'A device only pulls the current (amps) it needs: a radio or Limelight uses an amp or two whether its breaker is 10A or 40A. A breaker doesn’t push current into anything. It does nothing until something goes wrong, like a pinched wire letting + touch − or a part failing inside. Then the current shoots up, and the breaker cuts power once it stays above its rating. Until it trips, all of that current runs through the wire, so the wire must survive the breaker’s full rating without overheating. That’s why wire size is matched to the breaker, not to what the device normally uses. Thicker wire carries more, and in AWG a smaller number is thicker: 12 AWG for 40A, 14 for 30A, 18 for 20A, 22 for 5A.';

// Why a small device ends up on a small breaker: the wire rule above, plus the
// device's own limits.
const whyDeviceBreaker = (acc, best, amps) => `${WHY_GAUGE} This device’s terminals only clamp ${acc.min}–${acc.max} AWG wire, and ${acc.min} AWG is only safe behind ${best}A or less, so a ${amps}A breaker can’t work here. The device itself is a second reason: many devices list a maximum breaker or fuse in their manual (the game manual puts the controller and radio on 10A), because a smaller breaker cuts power sooner if the device fails inside, which limits the damage.`;

// Largest breaker a wire of this gauge can sit behind (inverse of requiredGauge).
export function maxAmpsFor(gauge) {
  if (gauge <= 12) return 40;
  if (gauge <= 14) return 30;
  if (gauge <= 18) return 20;
  return 5;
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

// Plain-language "how to fix" and "why" for each kind of problem. Issues that set
// their own fix/why above keep them.
const EXPLAIN = [
  [/dead short|shorted to −|\+ and − are wired together/, 'Find the wire joining + to − and delete it (drag its end off the terminal).', 'A short lets current flow straight from + to − with nothing in between. On a real robot that trips the breaker instantly or melts wires.'],
  [/Reversed polarity/, 'Swap the two wires so red (+) goes to + and black (−) goes to −.', 'Most electronics are damaged or won’t turn on if + and − are swapped.'],
  [/is on battery −/, 'Move the breaker to the battery + wire.', 'The main breaker is the robot’s on/off switch and safety cutoff. It must interrupt the + side.'],
  [/bypassed/, 'Make sure the breaker’s two terminals go to different wires: one to battery +, one to the power distribution input +.', 'If both sides of the breaker are on the same wire, it can’t turn anything off.'],
  [/switched off/, 'Click the main breaker and turn on “Switched on”.', 'The main breaker is also the robot’s power switch.'],
  [/isn’t connected to anything|isn’t connected to battery \+|isn’t connected\.$|main power|main input/, 'Battery + → main breaker → power distribution input +. Battery − → power distribution input −. Use 6 AWG for all of it.', 'Every robot is powered through one path: battery, 120A main breaker, then the power distribution board, which feeds everything else.'],
  [/straight to the battery/, 'Move this wire to its own channel on the power distribution board.', 'Each device needs its own breaker or fuse so a fault on it can’t take out the whole robot.'],
  [/has no power wires|power \+ isn’t connected|power − isn’t connected|doesn’t reach a power distribution|doesn’t reach a PDH/, 'Drag from the device’s red + lead to a channel + on the power distribution board, and from its black − lead to the same channel’s −.', 'Every powered device gets its own channel, so each one is protected by its own breaker.'],
  [/goes to a different channel/, 'Move the − wire to the − terminal of the same channel as the + wire.', 'Keeping + and − on the same channel keeps current paths simple and makes the robot easier to troubleshoot.'],
  [/has no breaker or fuse/, 'Click the power distribution board and pick a breaker for that channel under Breakers & fuses.', 'With no breaker or fuse in the slot, that channel has no power.'],
  [/channels must never be joined/, 'Delete the wire joining the two channels.', 'Each channel has its own breaker. Joining channels defeats that protection.'],
  [/Each motor controller needs its own/, 'Give each motor its own channel and breaker.', 'Motors can draw up to 40A each. Sharing a channel would overload the breaker, and FRC rules require one per motor controller.'],
  [/Give the controller and radio their own/, 'Give the controller and the radio their own channels.', 'If another device on the same channel faults, the controller or radio would lose power with it.'],
  [/switchable channel/, 'Move it to an always-on low-current channel (20–22 on a REV PDH).', 'The switchable channel can be turned off by robot code, so the controller or radio could lose power.'],
  [/is on low-current/, 'Move the motor to a high-current channel with a 40A breaker.', 'Low-current channels are fused at 15A, far below what a motor can pull.'],
  [/is on high-current/, 'Move it to a low-current channel with a 10A fuse.', 'The controller and radio only take thin 18 AWG wire, and the game manual puts them on 10A. If that thin wire shorted on a 40A breaker, up to 40A could flow through it before the breaker tripped, and the wire would overheat first. A bigger breaker never gives a device more power; it only lets more current through when something goes wrong.'],
  [/is the usual choice/, 'Change that channel’s breaker to 10A (click the power distribution board, then Breakers & fuses).', 'The controller and the radio draw only a few amps in normal use, and the game manual puts each on its own 10A breaker or fuse. The breaker is sized for a fault, not for normal use: if something shorts, 10A is low enough that their thin 18 AWG wire stays safe and the device loses power quickly.'],
  [/isn’t wired to CAN|doesn’t reach the robot controller/, 'Run a CAN wire from a CAN port on the controller, through each device one after another, to the last device.', 'CAN is a single chain. Every device has to be on a chain that starts at the controller, or the controller can’t talk to it.'],
  [/wired into one chain/, 'Give each of the controller’s CAN ports its own chain.', 'Each CAN port is a separate bus with its own termination.'],
  [/only terminated at the controller/, 'Add a CAN Terminator on the last device’s free CAN wire (or turn on a REV PDH’s termination if it is last).', 'A CAN bus needs a 120Ω resistor at each end. The controller is one end; without the other, signals bounce back and devices drop out.'],
  [/terminators|in the middle of the chain/, 'Keep exactly two: the controller and the device at the far end. Turn off or remove the others.', 'Extra terminators overload the bus and cause errors.'],
  [/use CAN ID/, 'Click one of the devices and change its CAN ID.', 'The controller finds devices by type and ID. Two of the same type with the same ID clash, and neither works right.'],
  [/with Ethernet|RIO port|isn’t connected to a radio/, 'Run an Ethernet cable from the radio’s RIO port to the controller’s Ethernet port.', 'The radio is how the driver station reaches the robot, and the RIO port is the one meant for the controller.'],
  [/DS port/, 'Move the cable to AUX1 or AUX2.', 'The DS port is for plugging in a laptop to tether. Robot devices go on AUX ports.'],
  [/Ethernet/, 'Run an Ethernet cable from the Limelight to a radio AUX port or the controller.', 'The Limelight sends its targeting data over the network.'],
  [/USB/, 'Plug the camera into a USB port on the controller.', 'USB cameras get their power and send video over the USB cable.'],
  [/into a motor controller/, 'Plug the motor into a SPARK MAX or SPARK Flex.', 'NEO and Vortex motors have no controller inside; they need a separate one.'],
  [/no motor plugged in/, 'Connect a NEO or Vortex to the controller’s motor port.', 'A motor controller on its own doesn’t move anything.'],
  [/more than one battery/, 'Remove the extra battery.', 'FRC robots run on exactly one battery.'],
  [/still needs/, 'Drag the missing parts in from the left.', 'Every FRC robot needs a battery, main breaker, power distribution board, controller and radio.'],
];
function explain(i) {
  if (i.fix) return i;
  const r = EXPLAIN.find(([re]) => re.test(i.msg));
  return r ? { ...i, fix: r[1], why: i.why || r[2] } : i;
}

export function runCheck(state) {
  const issues = [];
  const parts = state.parts;
  const names = displayNames(state);
  const N = (p) => names.get(typeof p === 'string' ? p : p.id);
  const D = (p) => PARTS[p.type];
  // extra: { fix: 'what to do', why: 'the reason behind the rule' }
  const add = (sev, msg, partIds = [], wireIds = [], extra = {}) => issues.push({ sev, msg, parts: partIds, wires: wireIds, ...extra });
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
  const canCore = new Map();   // part id -> controller id its CAN bus leads to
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

  // Wire sizes. A wire has to fit the terminals at both ends AND be thick enough
  // for the breaker feeding it. When those can't both be true (a small device
  // terminal on a big breaker), the fix is the breaker, so say that once.
  const conflictChannels = new Set();
  for (const w of state.wires) {
    if (w.kind !== 'pwr') continue;
    const g = w.gauge || 18;
    const ends = [w.a, w.b].map((end) => {
      const p = byId.get(end.part);
      const pt = D(p).portMap[end.port];
      return { p, pt, acc: acceptOf(p, pt) };
    });
    const fits = ends.filter((e) => e.acc);
    const lo = Math.max(0, ...fits.map((e) => e.acc.min)); // thickest wire every terminal takes
    const hi = Math.min(99, ...fits.map((e) => e.acc.max)); // thinnest wire every terminal takes

    const n = net(w.a.part, w.a.port);
    const isMain = batPlus.has(n) || batMinus.has(n) || switched.has(n) || behindOpenBreaker.has(n);
    let req = null;
    let maxAmps = 0;
    let chan = null;
    if (isMain) req = 6;
    else {
      const chans = [...(sources.get(n) || []), ...(grounds.get(n) || [])].filter((s) => isWired(s.pdh.id, `ch${s.ch}+`) || isWired(s.pdh.id, `ch${s.ch}-`));
      for (const c of chans) if (amps(c) > maxAmps) { maxAmps = amps(c); chan = c; }
      req = requiredGauge(maxAmps);
    }

    // Impossible: the breaker needs thicker wire than the device's terminal can take.
    const small = fits.filter((e) => e.acc.min > (req || 99)).sort((x, y) => y.acc.min - x.acc.min)[0];
    if (!isMain && req && small && chan) {
      const key = `${chan.pdh.id}|${chan.ch}`;
      if (!conflictChannels.has(key)) {
        conflictChannels.add(key);
        const role = D(small.p).power && D(small.p).power.role;
        const best = maxAmpsFor(small.acc.min);
        const suggest = ['core', 'radio'].includes(role) || small.p.type === 'limelight' ? 10 : best;
        add('error', `${N(small.p)} is on ${chName(chan)}, which has a ${maxAmps}A breaker. A ${maxAmps}A circuit needs ${req} AWG wire, but its power terminal only fits ${small.acc.min}–${small.acc.max} AWG, so no wire size works.`,
          [small.p.id, chan.pdh.id], state.wires.filter((x) => x.kind === 'pwr' && (x.a.part === small.p.id || x.b.part === small.p.id)).map((x) => x.id),
          { fix: `Change the breaker in ${chName(chan)} to ${suggest}A (click the ${D(chan.pdh).short}, then Breakers & fuses). Then use ${Math.max(small.acc.min, requiredGauge(suggest))} AWG wire.`, why: whyDeviceBreaker(small.acc, best, maxAmps) });
      }
      continue;
    }

    // Best size for this wire: fits every terminal and is thick enough for the breaker.
    const top = Math.min(hi, req || 99);
    const bestG = top >= lo ? top : null;
    const tip = (x) => (x ? `Click the wire and set Wire size to ${x} AWG.` : 'Click the wire to change its size.');
    for (const e of fits) {
      if (g < e.acc.min) add('error', `${g} AWG is too thick for ${e.pt.label} on ${N(e.p)} (it fits ${e.acc.min}–${e.acc.max} AWG).`, [e.p.id], [w.id], { fix: tip(bestG), why: 'Every terminal has a range of wire it can clamp. Wire that is too thick won’t fit; wire that is too thin won’t be held tight and can pull out or heat up.' });
      else if (g > e.acc.max) add('error', `${g} AWG is too thin for ${e.pt.label} on ${N(e.p)} (it fits ${e.acc.min}–${e.acc.max} AWG).`, [e.p.id], [w.id], { fix: tip(bestG), why: 'Every terminal has a range of wire it can clamp. Wire that is too thin won’t be held tight and can pull out or heat up.' });
    }
    if (isMain && g > 6) add('error', `Main power wiring (battery → main breaker → power distribution) must be 6 AWG or thicker. This wire is ${g} AWG.`, [], [w.id], { fix: tip(bestG || 6), why: 'Everything on the robot draws through the main power wires, up to the 120A main breaker. FRC rules require 6 AWG (or thicker) there.' });
    else if (!isMain && req && g > req) add('error', `A ${maxAmps}A circuit needs ${req} AWG wire or thicker. This wire is ${g} AWG.`, [], [w.id], { fix: ends.some((e) => D(e.p).power && D(e.p).power.role === 'motor') ? tip(bestG) : `${tip(bestG)} Or, if this device draws little current, use a smaller breaker in ${chName(chan)}.`, why: WHY_GAUGE });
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
  const controllers = parts.filter((p) => D(p).controller);
  const isCtl = (p) => !!(p && D(p).controller);
  for (const core of controllers) {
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
      if (b.devices.length) add('error', `${b.devices.map(N).join(', ')}: this CAN chain doesn’t reach the robot controller.`, b.devices.map((d) => d.id));
      continue;
    }
    if (b.roots.length > 1) {
      add('error', `${b.roots.map((r) => D(r.core).portMap[r.port].tag).join(' and ')} on ${N(b.roots[0].core)} are wired into one chain. Each CAN bus is a separate chain.`, b.roots.map((r) => r.core.id));
    }
    if (b.devices.length) {
      if (b.terms < 2) add('warn', `${label} is only terminated at the controller. Put a 120Ω terminator at the far end: add a CAN Terminator, or turn on a REV PDH’s termination switch if the PDH is last. (The CTRE PDP 2.0 has no CAN, so it can’t terminate the bus.)`, b.devices.map((d) => d.id));
      else if (b.terms > 2) add('warn', `${label} has ${b.terms} terminators. It should have exactly 2, one at each end (the controller counts as one).`, b.termParts.map((p) => p.id));
    }
    // Duplicate CAN IDs among devices of the same family.
    const byFamily = new Map();
    for (const d of b.devices) {
      if (d.props.canId == null || d.props.canId === '') continue;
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
    const toCore = peers.filter((x) => isCtl(byId.get(x.other.part)));
    if (!toCore.length) add('error', `${N(r)} isn’t connected to the robot controller with Ethernet. Plug the radio’s RIO port into the controller.`, [r.id]);
    else {
      toCore.forEach((x) => coreRadio.add(x.other.part));
      if (!toCore.some((x) => x.mine === 'rio')) add('warn', `${N(r)}: plug the controller into the radio’s RIO port.`, [r.id]);
    }
    if (peers.some((x) => x.mine === 'ds')) add('warn', `${N(r)}: the DS port is for tethering a laptop. Use an AUX port for devices on the robot.`, [r.id]);
  }
  for (const c of controllers) {
    if (ofType('radio').length && !coreRadio.has(c.id)) add('warn', `${N(c)} isn’t connected to a radio, so it can’t talk to the driver station.`, [c.id]);
  }
  for (const l of ofType('limelight')) {
    const peers = ethPeers(l.id);
    if (!peers.length) add('error', `${N(l)} has no Ethernet connection. Plug it into a radio AUX port or the controller.`, [l.id]);
    else if (!peers.some((x) => byId.get(x.other.part).type === 'radio' || isCtl(byId.get(x.other.part)))) add('error', `${N(l)}: its Ethernet should go to a radio AUX port or the controller.`, [l.id]);
  }
  for (const cam of parts.filter((p) => D(p).usbDevice)) {
    const o = otherEnd(cam.id, 'usb');
    const host = o && byId.get(o.part);
    if (!host) add('error', `${N(cam)} isn’t plugged into a USB port.`, [cam.id]);
    else if (!isCtl(host)) add('error', `${N(cam)} must plug into a USB port on the robot controller (or a coprocessor).`, [cam.id]);
    else powered.set(cam.id, !!powered.get(host.id));
  }

  // ============================================================ whole robot
  const missing = [
    ['battery', 'a battery'], ['breaker', 'a 120A main breaker'], ['pd', 'a power distribution board (CTRE PDP 2.0 or REV PDH)'],
    ['ctl', 'a robot controller (roboRIO 2.0 or SystemCore)'], ['radio', 'a radio'],
  ].filter(([t]) => !(t === 'pd' ? pdList.length : t === 'ctl' ? controllers.length : ofType(t).length)).map(([, label]) => label);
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
  // CAN traffic only exists if the controller at the end of the bus has power.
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
          : canLive(p.id) ? { c: 'green', title: 'Solid green: talking to the controller over CAN' }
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
      case 'roborio': {
        if (!on) { leds.set(p.id, d.leds.map(() => off('Off: no power'))); break; }
        leds.set(p.id, [
          { c: 'green', title: 'POWER solid green: powered, voltage good' },
          off('STATUS off: running normally'),
          off('RADIO: not used on the roboRIO 2.0'),
          off('COMM off: no driver station connected (normal on the cart)'),
          off('MODE off: robot disabled'),
          { c: 'orange', title: 'RSL solid: robot disabled' },
        ]);
        break;
      }
      case 'radio': {
        if (!on) { leds.set(p.id, d.leds.map(() => off('Off: no power'))); break; }
        const linked = ethPeers(p.id).some((x) => x.mine === 'rio' && isCtl(byId.get(x.other.part)) && powered.get(x.other.part));
        leds.set(p.id, [
          { c: 'green', title: 'PWR green: powered' },
          { c: 'green', blink: true, title: 'SYS blinking once a second: running, but can’t reach the field (normal in the pits)' },
          { c: 'green', title: '2.4G green: Wi-Fi available' },
          off('6G off: no driver station connected'),
          linked ? { c: 'green', title: 'RIO green: link to the robot controller' } : off('RIO off: nothing linked on the RIO port'),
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

  for (let k = 0; k < issues.length; k++) issues[k] = explain(issues[k]);
  issues.sort((a, b) => sevRank[b.sev] - sevRank[a.sev]);
  const counts = { error: 0, warn: 0, info: 0 };
  for (const i of issues) counts[i.sev]++;
  return { issues, status, wireStatus, leds, powered, counts };
}
