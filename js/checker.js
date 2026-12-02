// Wiring checker.
//
// runCheck(state) looks at a diagram and returns every problem it finds, plus
// which parts actually get power and what their status lights show.
//
// It works on electrical "nets": groups of terminals joined by wires or by a
// part's insides (a connector, a WAGO, a motor's two CAN ports). From those it
// works out which devices get power, whether CAN chains reach the controller and
// are terminated, and whether the network/USB links make sense.
//
// The checks run in order, each in its own function below, sharing one `ctx`
// object (built by makeContext). Later checks use facts earlier ones found, for
// example checkWireSizes needs the battery nets from checkMainPower.
//
// ADDING A RULE
//   1. In the right check function, call
//        ctx.add('my-rule-id', 'error' | 'warn' | 'info', message, partIds, wireIds)
//   2. Add an entry for 'my-rule-id' to RULES below: what to do (fix), the reason
//      behind the rule (why), and which wiring guide section explains it (guide).
//   A test in tests/ fails if a rule id has no RULES entry.
//
// Rules follow the FRC wiring guides and game manual as of the 2026 season;
// check the current game manual before relying on them for inspection.

import { PARTS, acceptOf, displayNames } from './parts.js';

// ---------------------------------------------------------------- wire size rules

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

// A power wire with no gauge set is treated as 18 AWG.
export const DEFAULT_GAUGE = 18;

// ---------------------------------------------------------------- explanations

// The core idea behind every breaker/wire-size message. Written for students who
// may think a bigger breaker "sends more power": it doesn't.
const WHY_GAUGE = 'A device only pulls the current (amps) it needs: a radio or Limelight uses an amp or two whether its breaker is 10A or 40A. A breaker doesn’t push current into anything. It does nothing until something goes wrong, like a pinched wire letting + touch − or a part failing inside. Then the current shoots up, and the breaker cuts power once it stays above its rating. Until it trips, all of that current runs through the wire, so the wire must survive the breaker’s full rating without overheating. That’s why wire size is matched to the breaker, not to what the device normally uses. Thicker wire carries more, and in AWG a smaller number is thicker: 12 AWG for 40A, 14 for 30A, 18 for 20A, 22 for 5A.';

// Why a small device ends up on a small breaker: the wire rule above, plus the
// device's own limits.
const whyDeviceBreaker = (acc, best, amps) => `${WHY_GAUGE} This device’s terminals only clamp ${acc.min}–${acc.max} AWG wire, and ${acc.min} AWG is only safe behind ${best}A or less, so a ${amps}A breaker can’t work here. The device itself is a second reason: many devices list a maximum breaker or fuse in their manual (the game manual puts the controller and radio on 10A), because a smaller breaker cuts power sooner if the device fails inside, which limits the damage.`;

const WHY_TERMINAL = 'Every terminal has a range of wire it can clamp. Wire that is too thick won’t fit; wire that is too thin won’t be held tight and can pull out or heat up.';

// One entry per rule id: how to fix it, why the rule exists, and the wiring
// guide section (power | gauge | can | net) that explains it. A problem can also
// pass its own fix/why when the advice depends on the details.
export const RULES = {
  // main power path
  'short': { guide: 'power', fix: 'Find the wire joining + to − and delete it (drag its end off the terminal).', why: 'A short lets current flow straight from + to − with nothing in between. On a real robot that trips the breaker instantly or melts wires.' },
  'reversed': { guide: 'power', fix: 'Swap the two wires so red (+) goes to + and black (−) goes to −.', why: 'Most electronics are damaged or won’t turn on if + and − are swapped.' },
  'main-path': { guide: 'power', fix: 'Battery + → main breaker → power distribution input +. Battery − → power distribution input −. Use 6 AWG for all of it.', why: 'Every robot is powered through one path: battery, 120A main breaker, then the power distribution board, which feeds everything else.' },
  'breaker-on-minus': { guide: 'power', fix: 'Move the breaker to the battery + wire.', why: 'The main breaker is the robot’s on/off switch and safety cutoff. It must interrupt the + side.' },
  'breaker-bypassed': { guide: 'power', fix: 'Make sure the breaker’s two terminals go to different wires: one to battery +, one to the power distribution input +.', why: 'If both sides of the breaker are on the same wire, it can’t turn anything off.' },
  'breaker-off': { guide: 'power', fix: 'Click the main breaker and turn on “Switched on”.', why: 'The main breaker is also the robot’s power switch.' },
  'battery-extra': { guide: 'power', fix: 'Remove the extra battery.', why: 'FRC robots run on exactly one battery.' },
  // channels and devices
  'device-direct': { guide: 'power', fix: 'Move this wire to its own channel on the power distribution board.', why: 'Each device needs its own breaker or fuse so a fault on it can’t take out the whole robot.' },
  'device-unpowered': { guide: 'power', fix: 'Drag from the device’s red + lead to a channel + on the power distribution board, and from its black − lead to the same channel’s −.', why: 'Every powered device gets its own channel, so each one is protected by its own breaker.' },
  'minus-other-channel': { guide: 'power', fix: 'Move the − wire to the − terminal of the same channel as the + wire.', why: 'Keeping + and − on the same channel keeps current paths simple and makes the robot easier to troubleshoot.' },
  'no-breaker': { guide: 'gauge', fix: 'Click the power distribution board and pick a breaker for that channel under Breakers & fuses.', why: 'With no breaker or fuse in the slot, that channel has no power.' },
  'channels-joined': { guide: 'power', fix: 'Delete the wire joining the two channels.', why: 'Each channel has its own breaker. Joining channels defeats that protection.' },
  'channel-to-main': { guide: 'power', fix: 'Delete the wire running from this channel back to the battery or main breaker.', why: 'A channel’s + is the output of its own breaker. Wiring it back to the main power skips that breaker, so nothing protects the wires on that channel.' },
  'motors-share': { guide: 'power', fix: 'Give each motor its own channel and breaker.', why: 'Motors can draw up to 40A each. Sharing a channel would overload the breaker, and FRC rules require one per motor controller.' },
  'core-shares': { guide: 'power', fix: 'Give the controller and the radio their own channels.', why: 'If another device on the same channel faults, the controller or radio would lose power with it.' },
  'switchable': { guide: 'power', fix: 'Move it to an always-on low-current channel (20–22 on a REV PDH).', why: 'The switchable channel can be turned off by robot code, so the controller or radio could lose power.' },
  'motor-low': { guide: 'gauge', fix: 'Move the motor to a high-current channel with a 40A breaker.', why: 'Low-current channels are fused at 15A, far below what a motor can pull.' },
  'core-high': { guide: 'gauge', fix: 'Move it to a low-current channel with a 10A fuse.', why: 'The controller and radio only take thin 18 AWG wire, and the game manual puts them on 10A. If that thin wire shorted on a 40A breaker, up to 40A could flow through it before the breaker tripped, and the wire would overheat first. A bigger breaker never gives a device more power; it only lets more current through when something goes wrong.' },
  'core-not-10a': { guide: 'gauge', fix: 'Change that channel’s breaker to 10A (click the power distribution board, then Breakers & fuses).', why: 'The controller and the radio draw only a few amps in normal use, and the game manual puts each on its own 10A breaker or fuse. The breaker is sized for a fault, not for normal use: if something shorts, 10A is low enough that their thin 18 AWG wire stays safe and the device loses power quickly.' },
  // wire sizes (these pass their own fix, since it names the right size)
  'gauge-conflict': { guide: 'gauge', why: WHY_GAUGE },
  'gauge-terminal': { guide: 'gauge', why: WHY_TERMINAL },
  'gauge-main': { guide: 'gauge', why: 'Everything on the robot draws through the main power wires, up to the 120A main breaker. FRC rules require 6 AWG (or thicker) there.' },
  'gauge-breaker': { guide: 'gauge', why: WHY_GAUGE },
  // motors
  'motor-no-controller': { guide: 'power', fix: 'Plug the motor into a SPARK MAX or SPARK Flex.', why: 'NEO and Vortex motors have no controller inside; they need a separate one.' },
  'controller-no-motor': { guide: 'power', fix: 'Connect a NEO or Vortex to the controller’s motor port.', why: 'A motor controller on its own doesn’t move anything.' },
  // CAN
  'can-missing': { guide: 'can', fix: 'Run a CAN wire from a CAN port on the controller, through each device one after another, to the last device.', why: 'CAN is a single chain. Every device has to be on a chain that starts at the controller, or the controller can’t talk to it.' },
  'can-no-controller': { guide: 'can', fix: 'Run a CAN wire from a CAN port on the controller, through each device one after another, to the last device.', why: 'CAN is a single chain. Every device has to be on a chain that starts at the controller, or the controller can’t talk to it.' },
  'can-buses-joined': { guide: 'can', fix: 'Give each of the controller’s CAN ports its own chain.', why: 'Each CAN port is a separate bus with its own termination.' },
  'can-unterminated': { guide: 'can', fix: 'Add a CAN Terminator on the last device’s free CAN wire (or turn on a REV PDH’s termination if it is last).', why: 'A CAN bus needs a 120Ω resistor at each end. The controller is one end; without the other, signals bounce back and devices drop out.' },
  'can-extra-terms': { guide: 'can', fix: 'Keep exactly two: the controller and the device at the far end. Turn off or remove the others.', why: 'Extra terminators overload the bus and cause errors.' },
  'can-id-clash': { guide: 'can', fix: 'Click one of the devices and change its CAN ID.', why: 'The controller finds devices by type and ID. Two of the same type with the same ID clash, and neither works right.' },
  // network and USB
  'radio-no-controller': { guide: 'net', fix: 'Run an Ethernet cable from the radio’s RIO port to the controller’s Ethernet port.', why: 'The radio is how the driver station reaches the robot, and the RIO port is the one meant for the controller.' },
  'radio-ds-port': { guide: 'net', fix: 'Move the cable to AUX1 or AUX2.', why: 'The DS port is for plugging in a laptop to tether. Robot devices go on AUX ports.' },
  'eth-missing': { guide: 'net', fix: 'Run an Ethernet cable from it to a radio AUX port or the controller.', why: 'Network devices like the Limelight send their data over Ethernet.' },
  'usb-missing': { guide: 'net', fix: 'Plug the camera into a USB port on the controller.', why: 'USB cameras get their power and send video over the USB cable.' },
  // whole robot
  'robot-incomplete': { guide: 'power', fix: 'Drag the missing parts in from the left.', why: 'Every FRC robot needs a battery, main breaker, power distribution board, controller and radio.' },
};

// ---------------------------------------------------------------- nets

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

const portKey = (partId, portId) => `${partId}|${portId}`;

// Group every port of one kind ('pwr' or 'can') into nets: ports joined by
// wires of that kind or by a part's internal links. Returns net(partId, portId).
function buildNets(state, kind) {
  const uf = new UnionFind();
  for (const p of state.parts) for (const pt of PARTS[p.type].ports) if (pt.kind === kind) uf.find(portKey(p.id, pt.id));
  for (const w of state.wires) if (w.kind === kind) uf.union(portKey(w.a.part, w.a.port), portKey(w.b.part, w.b.port));
  for (const p of state.parts) {
    const d = PARTS[p.type];
    for (const [a, b] of d.links || []) if (d.portMap[a].kind === kind) uf.union(portKey(p.id, a), portKey(p.id, b));
  }
  return (partId, portId) => uf.find(portKey(partId, portId));
}

// ---------------------------------------------------------------- context

// Everything the check functions share: lookups, the add() function for
// problems, and the facts each step finds for the next ones.
function makeContext(state) {
  const parts = state.parts;
  const names = displayNames(state);
  const byId = new Map(parts.map((p) => [p.id, p]));
  const wireAtPort = new Map();
  for (const w of state.wires) {
    wireAtPort.set(portKey(w.a.part, w.a.port), w);
    wireAtPort.set(portKey(w.b.part, w.b.port), w);
  }
  const defOf = (p) => PARTS[p.type];
  const ctx = {
    state,
    parts,
    byId,
    issues: [],
    defOf,
    nameOf: (p) => names.get(typeof p === 'string' ? p : p.id),
    ofType: (...types) => parts.filter((p) => types.includes(p.type)),
    isController: (p) => !!(p && defOf(p).controller),
    isRadio: (p) => !!(p && defOf(p).power && defOf(p).power.role === 'radio'),
    isWired: (partId, portId) => wireAtPort.has(portKey(partId, portId)),
    // The port at the other end of the wire on this port, or null.
    otherEnd: (partId, portId) => {
      const w = wireAtPort.get(portKey(partId, portId));
      if (!w) return null;
      return w.a.part === partId && w.a.port === portId ? w.b : w.a;
    },
    // Ethernet cables on a part: [{ mine: my port id, other: { part, port } }]
    ethPeers: (partId) => state.wires.filter((w) => w.kind === 'eth' && (w.a.part === partId || w.b.part === partId))
      .map((w) => (w.a.part === partId ? { mine: w.a.port, other: w.b } : { mine: w.b.port, other: w.a })),
    // add(rule id from RULES, severity, message, part ids, wire ids, { fix, why } overrides)
    add: (rule, sev, msg, partIds = [], wireIds = [], extra = {}) => ctx.issues.push({ rule, sev, msg, parts: partIds, wires: wireIds, ...extra }),
    pdList: parts.filter((p) => defOf(p).pd),
    controllers: parts.filter((p) => defOf(p).controller),
    net: buildNets(state, 'pwr'),
    canNet: buildNets(state, 'can'),

    // Facts found along the way:
    powered: new Map(),        // part id -> true when it really has power
    canOk: new Map(),          // part id -> true when on a good CAN bus
    canController: new Map(),  // part id -> id of the controller its CAN bus leads to
    radioLinked: new Set(),    // controller ids wired to a radio
    batPlus: new Set(),        // nets on battery +
    batMinus: new Set(),       // nets on battery −
    switched: new Set(),       // nets on the far side of a closed main breaker
    behindOpenBreaker: new Set(),
    pdPowered: new Map(),      // power distribution id -> main input OK
    sources: new Map(),        // net -> [{ pdh, ch }] channel + terminals on it
    grounds: new Map(),        // net -> [{ pdh, ch }] channel − terminals on it
  };
  ctx.isGround = (n) => ctx.grounds.has(n) || ctx.batMinus.has(n);
  ctx.chName = (s) => `${ctx.pdList.length > 1 ? `${ctx.nameOf(s.pdh)} ` : `${defOf(s.pdh).short} `}channel ${s.ch}`;
  ctx.amps = (s) => (s.pdh.props.breakers || [])[s.ch] || 0;
  return ctx;
}

// ---------------------------------------------------------------- checks

// Battery, main breaker and the power distribution board's main input.
function checkMainPower(ctx) {
  const { add, nameOf: N, net, isWired, ofType } = ctx;

  for (const b of ofType('battery')) {
    if (!isWired(b.id, '+') && !isWired(b.id, '-')) { add('main-path', 'error', `${N(b)} isn’t connected to anything.`, [b.id]); continue; }
    if (net(b.id, '+') === net(b.id, '-')) { add('short', 'error', `${N(b)}: + and − are wired together. That’s a dead short!`, [b.id]); continue; }
    ctx.batPlus.add(net(b.id, '+'));
    ctx.batMinus.add(net(b.id, '-'));
  }
  if (ofType('battery').length > 1) add('battery-extra', 'warn', 'There is more than one battery. A robot runs on exactly one.', ofType('battery').map((b) => b.id));

  // Whatever is on the far side of a closed breaker from battery + is "switched" power.
  for (const br of ofType('breaker')) {
    const n1 = net(br.id, 'bat');
    const n2 = net(br.id, 'out');
    if (!isWired(br.id, 'bat') && !isWired(br.id, 'out')) { add('main-path', 'error', `${N(br)} isn’t connected.`, [br.id]); continue; }
    if (n1 === n2) { add('breaker-bypassed', 'error', `${N(br)} is bypassed: both of its terminals are on the same wire.`, [br.id]); continue; }
    const closed = br.props.closed !== false;
    let fed = false;
    for (const [inNet, outNet] of [[n1, n2], [n2, n1]]) {
      if (ctx.batPlus.has(inNet) && !ctx.batPlus.has(outNet)) {
        fed = true;
        (closed ? ctx.switched : ctx.behindOpenBreaker).add(outNet);
      }
    }
    if (!fed) {
      if (ctx.batMinus.has(n1) || ctx.batMinus.has(n2)) add('breaker-on-minus', 'error', `${N(br)} is on battery −. The main breaker goes on the + side.`, [br.id]);
      else add('main-path', 'error', `${N(br)} isn’t connected to battery +.`, [br.id]);
    }
    if (!closed && fed) add('breaker-off', 'warn', `${N(br)} is switched off, so the robot has no power.`, [br.id]);
  }

  for (const pd of ctx.pdList) {
    const vp = net(pd.id, 'vin+');
    const vm = net(pd.id, 'vin-');
    let ok = true;
    const fail = (rule, msg) => { if (msg) add(rule, 'error', `${N(pd)}${msg}`, [pd.id]); ok = false; };
    if (!isWired(pd.id, 'vin+') && !isWired(pd.id, 'vin-')) {
      fail('main-path', ' has no main power. Wire its input to the main breaker (+) and battery (−).');
    } else {
      if (!isWired(pd.id, 'vin+')) fail('main-path', ': main input + isn’t connected. It should come from the main breaker.');
      else if (ctx.batPlus.has(vp)) fail('main-path', ': main input + goes straight to the battery. It has to go through the 120A main breaker.');
      else if (ctx.batMinus.has(vp)) fail('reversed', ': main input + is connected to battery −. Reversed polarity!');
      else if (ctx.behindOpenBreaker.has(vp)) fail(); // breaker is off: already reported
      else if (!ctx.switched.has(vp)) fail('main-path', ': main input + isn’t connected to the main breaker.');

      if (!isWired(pd.id, 'vin-')) fail('main-path', ': main input − isn’t connected. It goes straight to battery −.');
      else if (ctx.batPlus.has(vm) || ctx.switched.has(vm)) fail('reversed', ': main input − is connected to battery +. Reversed polarity!');
      else if (!ctx.batMinus.has(vm)) fail('main-path', ': main input − isn’t connected to battery −.');
    }
    ctx.pdPowered.set(pd.id, ok);
    ctx.powered.set(pd.id, ok);
  }
}

// Map each channel terminal to its net, then catch channels wired to each other,
// shorted, or wired back to the main power.
function checkChannels(ctx) {
  const { add, net, isWired } = ctx;
  const push = (m, k, v) => { if (!m.has(k)) m.set(k, []); m.get(k).push(v); };
  for (const pd of ctx.pdList) {
    for (let ch = 0; ch < ctx.defOf(pd).pd.channels; ch++) {
      push(ctx.sources, net(pd.id, `ch${ch}+`), { pdh: pd, ch });
      push(ctx.grounds, net(pd.id, `ch${ch}-`), { pdh: pd, ch });
    }
  }
  for (const [n, list] of ctx.sources) {
    if (!list.some((s) => isWired(s.pdh.id, `ch${s.ch}+`))) continue; // only report channels in use
    const pds = [...new Set(list.map((s) => s.pdh.id))];
    if (list.length > 1) add('channels-joined', 'error', `${list.map(ctx.chName).join(' and ')} are wired together. Power distribution channels must never be joined.`, pds);
    if (ctx.isGround(n)) add('short', 'error', `${ctx.chName(list[0])}: + is shorted to −.`, [list[0].pdh.id]);
    if (ctx.batPlus.has(n) || ctx.switched.has(n)) add('channel-to-main', 'error', `${ctx.chName(list[0])}: + is wired back to the main power. Remove that wire.`, [list[0].pdh.id]);
  }
}

// Does each powered device reach its own channel, the right way round, with a
// breaker in it, on a sensible kind of channel?
function checkDevicePower(ctx) {
  const { add, nameOf: N, net, isWired, defOf } = ctx;
  const channelUsers = new Map(); // "pdId|ch" -> [part]

  for (const p of ctx.parts) {
    const pw = defOf(p).power;
    if (!pw) continue;
    ctx.powered.set(p.id, false);
    if (!isWired(p.id, pw.plus) && !isWired(p.id, pw.minus)) { add('device-unpowered', 'error', `${N(p)} has no power wires.`, [p.id]); continue; }
    const np = net(p.id, pw.plus);
    const nm = net(p.id, pw.minus);
    if (np === nm) { add('short', 'error', `${N(p)}: + and − are wired together. That’s a short!`, [p.id]); continue; }

    const src = ctx.sources.get(np) || [];
    let ok = true;
    const fail = (rule, msg) => { if (msg) add(rule, 'error', `${N(p)}${msg}`, [p.id]); ok = false; };
    if (!isWired(p.id, pw.plus)) fail('device-unpowered', ': power + isn’t connected.');
    else if (ctx.batPlus.has(np) || ctx.switched.has(np)) fail('device-direct', ' is wired straight to the battery or main breaker. Power it from its own power distribution channel so it has a breaker.');
    else if (ctx.isGround(np)) fail('reversed', ': + is connected to a − terminal. Reversed polarity!');
    else if (!src.length) fail('device-unpowered', ': + doesn’t reach a power distribution channel.');
    else if (src.length > 1) fail(); // joined channels: reported by checkChannels

    const minusOnChannelPlus = (ctx.sources.get(nm) || []).some((s) => isWired(s.pdh.id, `ch${s.ch}+`));
    if (!isWired(p.id, pw.minus)) fail('device-unpowered', ': power − isn’t connected.');
    else if (minusOnChannelPlus) fail('reversed', ': − is connected to a channel + terminal. Reversed polarity!');
    else if (ctx.batPlus.has(nm) || ctx.switched.has(nm)) fail('reversed', ': − is connected to battery +. Reversed polarity!');
    else if (!ctx.isGround(nm)) fail('device-unpowered', ': − doesn’t reach a power distribution − terminal.');

    if (src.length === 1) {
      const s = src[0];
      const key = `${s.pdh.id}|${s.ch}`;
      if (!channelUsers.has(key)) channelUsers.set(key, []);
      channelUsers.get(key).push(p);

      const g = ctx.grounds.get(nm) || [];
      if (ok && g.length && !g.some((x) => x.pdh === s.pdh && x.ch === s.ch)) {
        add('minus-other-channel', 'warn', `${N(p)}: + is on ${ctx.chName(s)}, but − goes to a different channel. Use the − terminal of the same channel.`, [p.id]);
      }
      const a = ctx.amps(s);
      if (!a) { add('no-breaker', 'error', `${ctx.chName(s)} has no breaker or fuse in it, so ${N(p)} gets no power.`, [p.id, s.pdh.id]); ok = false; }
      const pd = defOf(s.pdh).pd;
      if (pw.role === 'motor' && pd.isLow(s.ch)) {
        add('motor-low', 'warn', `${N(p)} is on low-current ${ctx.chName(s)} (${pd.lowMax}A max). Motors belong on ${pd.highText} with a 40A breaker.`, [p.id]);
      }
      if (pw.role === 'core' || pw.role === 'radio') {
        const what = pw.role === 'core' ? 'the controller' : 'the radio';
        if (pd.switchable != null && s.ch === pd.switchable) add('switchable', 'error', `${N(p)} is on the switchable channel ${s.ch}, which can be turned off by code. ${what[0].toUpperCase()}${what.slice(1)} must be on a channel that is always on (${pd.lowText}).`, [p.id]);
        else if (pd.hasLow !== false && !pd.isLow(s.ch)) add('core-high', 'warn', `${N(p)} is on high-current ${ctx.chName(s)}. Wiring guides put ${what} on a fused low-current channel (${pd.lowText}).`, [p.id]);
        else if (a && a !== 10) add('core-not-10a', 'warn', `${N(p)}: a 10A ${pd.lowKind} is the usual choice for ${what}; this channel has ${a}A.`, [p.id]);
      }
      if (ok && !ctx.pdPowered.get(s.pdh.id)) ok = false; // the board's own problem is already reported
    }
    ctx.powered.set(p.id, ok);
  }

  for (const [key, users] of channelUsers) {
    const [pdId, ch] = key.split('|');
    const chan = ctx.chName({ pdh: ctx.byId.get(pdId), ch });
    const motors = users.filter((u) => defOf(u).power.role === 'motor');
    if (motors.length > 1) add('motors-share', 'error', `${motors.map(N).join(', ')} share ${chan}. Each motor controller needs its own channel and breaker.`, motors.map((m) => m.id));
    if (users.length > 1 && users.some((u) => ['core', 'radio'].includes(defOf(u).power.role))) {
      add('core-shares', 'warn', `${users.map(N).join(', ')} share ${chan}. Give the controller and radio their own fused channels.`, users.map((u) => u.id));
    }
  }
}

// A wire has to fit the terminals at both ends AND be thick enough for the
// breaker feeding it. When those can't both be true (a small device terminal on
// a big breaker), the fix is the breaker, so that is reported once per channel.
function checkWireSizes(ctx) {
  const { add, nameOf: N, net, isWired, defOf } = ctx;
  const conflictChannels = new Set();
  const tip = (g) => (g ? `Click the wire and set Wire size to ${g} AWG.` : 'Click the wire to change its size.');

  for (const w of ctx.state.wires) {
    if (w.kind !== 'pwr') continue;
    const g = w.gauge || DEFAULT_GAUGE;
    const ends = [w.a, w.b].map((end) => {
      const p = ctx.byId.get(end.part);
      const pt = defOf(p).portMap[end.port];
      return { p, pt, acc: acceptOf(p, pt) };
    });
    const fits = ends.filter((e) => e.acc);
    const thickest = Math.max(0, ...fits.map((e) => e.acc.min)); // thickest wire every terminal takes
    const thinnest = Math.min(99, ...fits.map((e) => e.acc.max)); // thinnest wire every terminal takes

    // What gauge does the protection in front of this wire require?
    const n = net(w.a.part, w.a.port);
    const isMain = ctx.batPlus.has(n) || ctx.batMinus.has(n) || ctx.switched.has(n) || ctx.behindOpenBreaker.has(n);
    let req = null;
    let maxAmps = 0;
    let chan = null;
    if (isMain) req = 6;
    else {
      const chans = [...(ctx.sources.get(n) || []), ...(ctx.grounds.get(n) || [])]
        .filter((s) => isWired(s.pdh.id, `ch${s.ch}+`) || isWired(s.pdh.id, `ch${s.ch}-`));
      for (const c of chans) if (ctx.amps(c) > maxAmps) { maxAmps = ctx.amps(c); chan = c; }
      req = requiredGauge(maxAmps);
    }

    // Impossible: the breaker needs thicker wire than the device's terminal can take.
    const small = fits.filter((e) => e.acc.min > (req || 99)).sort((x, y) => y.acc.min - x.acc.min)[0];
    if (!isMain && req && small && chan) {
      const key = `${chan.pdh.id}|${chan.ch}`;
      if (!conflictChannels.has(key)) {
        conflictChannels.add(key);
        const pw = defOf(small.p).power;
        const best = maxAmpsFor(small.acc.min);
        const suggest = (pw && pw.maxBreaker) || best;
        const deviceWires = ctx.state.wires.filter((x) => x.kind === 'pwr' && (x.a.part === small.p.id || x.b.part === small.p.id)).map((x) => x.id);
        add('gauge-conflict', 'error', `${N(small.p)} is on ${ctx.chName(chan)}, which has a ${maxAmps}A breaker. A ${maxAmps}A circuit needs ${req} AWG wire, but its power terminal only fits ${small.acc.min}–${small.acc.max} AWG, so no wire size works.`,
          [small.p.id, chan.pdh.id], deviceWires,
          { fix: `Change the breaker in ${ctx.chName(chan)} to ${suggest}A (click the ${defOf(chan.pdh).short}, then Breakers & fuses). Then use ${Math.max(small.acc.min, requiredGauge(suggest))} AWG wire.`, why: whyDeviceBreaker(small.acc, best, maxAmps) });
      }
      continue;
    }

    // Best size for this wire: fits every terminal and is thick enough for the breaker.
    const top = Math.min(thinnest, req || 99);
    const bestG = top >= thickest ? top : null;
    for (const e of fits) {
      const range = `(it fits ${e.acc.min}–${e.acc.max} AWG)`;
      if (g < e.acc.min) add('gauge-terminal', 'error', `${g} AWG is too thick for ${e.pt.label} on ${N(e.p)} ${range}.`, [e.p.id], [w.id], { fix: tip(bestG) });
      else if (g > e.acc.max) add('gauge-terminal', 'error', `${g} AWG is too thin for ${e.pt.label} on ${N(e.p)} ${range}.`, [e.p.id], [w.id], { fix: tip(bestG) });
    }
    if (isMain && g > 6) {
      add('gauge-main', 'error', `Main power wiring (battery → main breaker → power distribution) must be 6 AWG or thicker. This wire is ${g} AWG.`, [], [w.id], { fix: tip(bestG || 6) });
    } else if (!isMain && req && g > req) {
      const isMotor = ends.some((e) => defOf(e.p).power && defOf(e.p).power.role === 'motor');
      add('gauge-breaker', 'error', `A ${maxAmps}A circuit needs ${req} AWG wire or thicker. This wire is ${g} AWG.`, [], [w.id],
        { fix: isMotor ? tip(bestG) : `${tip(bestG)} Or, if this device draws little current, use a smaller breaker in ${ctx.chName(chan)}.` });
    }
  }
}

// Motors without a built-in controller (NEO, Vortex) and controllers without a motor.
function checkMotors(ctx) {
  const { add, nameOf: N, defOf } = ctx;
  for (const p of ctx.parts) {
    const d = defOf(p);
    if (d.motorNeeds) {
      const o = ctx.otherEnd(p.id, 'mot');
      const ctrl = o && ctx.byId.get(o.part);
      if (!ctrl || !d.motorNeeds.includes(ctrl.type) || o.port !== 'mot') {
        add('motor-no-controller', 'error', `${N(p)} isn’t plugged into a motor controller (${d.motorNeeds.map((t) => PARTS[t].name).join(' or ')}).`, [p.id]);
      } else {
        ctx.powered.set(p.id, !!ctx.powered.get(ctrl.id));
      }
    } else if (d.portMap.mot && !ctx.isWired(p.id, 'mot')) {
      // Has a motor port but isn't a motor: a motor controller like the SPARK MAX.
      add('controller-no-motor', 'warn', `${N(p)} has no motor plugged in.`, [p.id]);
    }
  }
}

// CAN: every device on a chain that starts at a controller port, terminated at
// both ends, with unique IDs per device family.
function checkCan(ctx) {
  const { add, nameOf: N, isWired, defOf, canNet } = ctx;
  const buses = new Map(); // net -> { roots: [{ core, port }], devices: [], terms, termParts: [] }
  const busAt = (n) => {
    if (!buses.has(n)) buses.set(n, { roots: [], devices: [], terms: 0, termParts: [] });
    return buses.get(n);
  };

  for (const core of ctx.controllers) {
    for (const port of defOf(core).canBus) {
      if (!isWired(core.id, port)) continue;
      const b = busAt(canNet(core.id, port));
      b.roots.push({ core, port });
      b.terms += 1; // controllers terminate their end inside
    }
  }
  for (const p of ctx.parts) {
    const d = defOf(p);
    if (d.can) {
      if (!d.can.ports.some((pt) => isWired(p.id, pt))) {
        if (!d.can.optional) add('can-missing', 'error', `${N(p)} isn’t wired to CAN.`, [p.id]);
        continue;
      }
      const b = busAt(canNet(p.id, d.can.ports[0]));
      b.devices.push(p);
      if (d.pd && p.props.term) {
        b.terms += 1;
        b.termParts.push(p);
        if (d.can.ports.every((pt) => isWired(p.id, pt))) {
          add('can-extra-terms', 'warn', `${N(p)}: CAN termination is on, but it is in the middle of the chain. Only the device at the far end should be terminated.`, [p.id]);
        }
      }
    }
    if (d.canTerm && isWired(p.id, 'A')) {
      const b = busAt(canNet(p.id, 'A'));
      b.terms += 1;
      b.termParts.push(p);
    }
  }

  for (const b of buses.values()) {
    const ids = (list) => list.map((x) => x.id);
    if (!b.roots.length) {
      if (b.devices.length) add('can-no-controller', 'error', `${b.devices.map(N).join(', ')}: this CAN chain doesn’t reach the robot controller.`, ids(b.devices));
      continue;
    }
    const tags = b.roots.map((r) => defOf(r.core).portMap[r.port].tag);
    if (b.roots.length > 1) add('can-buses-joined', 'error', `${tags.join(' and ')} on ${N(b.roots[0].core)} are wired into one chain. Each CAN bus is a separate chain.`, b.roots.map((r) => r.core.id));
    if (b.devices.length) {
      const label = `CAN bus ${tags.join('/')}`;
      if (b.terms < 2) add('can-unterminated', 'warn', `${label} is only terminated at the controller. Put a 120Ω terminator at the far end: add a CAN Terminator, or turn on a REV PDH’s termination switch if the PDH is last. (The CTRE PDP 2.0 has no CAN, so it can’t terminate the bus.)`, ids(b.devices));
      else if (b.terms > 2) add('can-extra-terms', 'warn', `${label} has ${b.terms} terminators. It should have exactly 2, one at each end (the controller counts as one).`, ids(b.termParts));
    }

    const byFamilyAndId = new Map();
    for (const d of b.devices) {
      if (d.props.canId == null || d.props.canId === '') continue;
      const k = `${defOf(d).can.family}#${d.props.canId}`;
      if (!byFamilyAndId.has(k)) byFamilyAndId.set(k, []);
      byFamilyAndId.get(k).push(d);
    }
    for (const [k, list] of byFamilyAndId) {
      if (list.length < 2) continue;
      const [family, id] = k.split('#');
      add('can-id-clash', 'error', `${list.map(N).join(', ')} ${list.length === 2 ? 'both' : 'all'} use CAN ID ${id} (${family}). IDs must be unique per device type on a bus.`, ids(list));
    }

    const good = b.roots.length === 1;
    for (const d of b.devices) {
      ctx.canOk.set(d.id, good);
      if (good) ctx.canController.set(d.id, b.roots[0].core.id);
    }
  }
}

// Radio ↔ controller Ethernet, network devices, and USB cameras.
function checkNetwork(ctx) {
  const { add, nameOf: N, byId, defOf, isController, isRadio } = ctx;
  const radios = ctx.parts.filter(isRadio);

  for (const r of radios) {
    const peers = ctx.ethPeers(r.id);
    const toController = peers.filter((x) => isController(byId.get(x.other.part)));
    if (!toController.length) add('radio-no-controller', 'error', `${N(r)} isn’t connected to the robot controller with Ethernet. Plug the radio’s RIO port into the controller.`, [r.id]);
    else {
      toController.forEach((x) => ctx.radioLinked.add(x.other.part));
      if (!toController.some((x) => x.mine === 'rio')) add('radio-no-controller', 'warn', `${N(r)}: plug the controller into the radio’s RIO port.`, [r.id]);
    }
    if (peers.some((x) => x.mine === 'ds')) add('radio-ds-port', 'warn', `${N(r)}: the DS port is for tethering a laptop. Use an AUX port for devices on the robot.`, [r.id]);
  }
  for (const c of ctx.controllers) {
    if (radios.length && !ctx.radioLinked.has(c.id)) add('radio-no-controller', 'warn', `${N(c)} isn’t connected to a radio, so it can’t talk to the driver station.`, [c.id]);
  }

  for (const dev of ctx.parts.filter((p) => defOf(p).ethDevice)) {
    const peers = ctx.ethPeers(dev.id);
    if (!peers.length) add('eth-missing', 'error', `${N(dev)} has no Ethernet connection. Plug it into a radio AUX port or the controller.`, [dev.id]);
    else if (!peers.some((x) => isRadio(byId.get(x.other.part)) || isController(byId.get(x.other.part)))) {
      add('eth-missing', 'error', `${N(dev)}: its Ethernet should go to a radio AUX port or the controller.`, [dev.id]);
    }
  }

  for (const cam of ctx.parts.filter((p) => defOf(p).usbDevice)) {
    const o = ctx.otherEnd(cam.id, 'usb');
    const host = o && byId.get(o.part);
    if (!host) add('usb-missing', 'error', `${N(cam)} isn’t plugged into a USB port.`, [cam.id]);
    else if (!isController(host)) add('usb-missing', 'error', `${N(cam)} must plug into a USB port on the robot controller (or a coprocessor).`, [cam.id]);
    else ctx.powered.set(cam.id, !!ctx.powered.get(host.id));
  }
}

// The parts every robot needs.
function checkWholeRobot(ctx) {
  const needs = [
    [ctx.ofType('battery').length, 'a battery'],
    [ctx.ofType('breaker').length, 'a 120A main breaker'],
    [ctx.pdList.length, 'a power distribution board (CTRE PDP 2.0 or REV PDH)'],
    [ctx.controllers.length, 'a robot controller (roboRIO 2.0 or SystemCore)'],
    [ctx.parts.filter(ctx.isRadio).length, 'a radio'],
  ];
  const missing = needs.filter(([count]) => !count).map(([, label]) => label);
  if (missing.length && ctx.parts.length) ctx.add('robot-incomplete', 'info', `To run, the robot still needs ${missing.join(', ')}.`);
}

// ---------------------------------------------------------------- results

const SEV_RANK = { error: 3, warn: 2, info: 1 };

// Worst problem per part and per wire, for the outlines in "Power on" mode.
function computeStatus(ctx) {
  const status = new Map();
  const wireStatus = new Map();
  const worse = (map, id, sev) => { if ((SEV_RANK[map.get(id)] || 0) < SEV_RANK[sev]) map.set(id, sev); };
  for (const i of ctx.issues) {
    if (i.sev === 'info') continue;
    for (const id of i.parts) worse(status, id, i.sev);
    for (const id of i.wires) worse(wireStatus, id, i.sev);
  }
  for (const p of ctx.parts) if (!status.has(p.id)) status.set(p.id, 'ok');
  return { status, wireStatus };
}

// Ask each part's lights() function what its status lights show.
function computeLights(ctx) {
  const lights = new Map();
  const powered = (id) => !!ctx.powered.get(id);
  for (const p of ctx.parts) {
    const d = ctx.defOf(p);
    if (!d.lights) continue;
    lights.set(p.id, d.lights({
      part: p,
      on: powered(p.id),
      // CAN traffic only exists if the controller at the end of the bus has power.
      canLive: !!ctx.canOk.get(p.id) && powered(ctx.canController.get(p.id)),
      canDevices: ctx.parts.filter((x) => ctx.canController.get(x.id) === p.id).length,
      radioLinked: ctx.radioLinked.has(p.id),
      rioLinked: ctx.ethPeers(p.id).some((x) => x.mine === 'rio' && ctx.isController(ctx.byId.get(x.other.part)) && powered(x.other.part)),
    }));
  }
  return lights;
}

// Fill in fix/why/guide from RULES (a problem's own fix/why wins).
function explain(issue) {
  const r = RULES[issue.rule] || {};
  return { ...issue, fix: issue.fix || r.fix, why: issue.why || r.why, guide: r.guide || 'power' };
}

// ---------------------------------------------------------------- entry point

export function runCheck(state) {
  const ctx = makeContext(state);
  checkMainPower(ctx);
  checkChannels(ctx);
  checkDevicePower(ctx);
  checkWireSizes(ctx);
  checkMotors(ctx);
  checkCan(ctx);
  checkNetwork(ctx);
  checkWholeRobot(ctx);

  const { status, wireStatus } = computeStatus(ctx);
  const leds = computeLights(ctx);
  const issues = ctx.issues.map(explain).sort((a, b) => SEV_RANK[b.sev] - SEV_RANK[a.sev]);
  const counts = { error: 0, warn: 0, info: 0 };
  for (const i of issues) counts[i.sev]++;
  return { issues, status, wireStatus, leds, powered: ctx.powered, counts };
}
