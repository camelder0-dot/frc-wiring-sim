// Part catalog.
//
// Every part is plain data: a drawing, a list of ports, and a few facts the
// wiring checker uses (how it is powered, whether it is on CAN, and so on).
// To add a new part, copy a similar entry and change it. validateParts() at the
// bottom of this file logs a console error for common mistakes.
//
// IMPORTANT: `type` and port `id`s are saved in every diagram file and share
// link. Renaming one silently drops those parts/wires from old diagrams, so
// add a new part instead of renaming an old one.
//
// ---- Part fields (def({...}))
//   type         unique id, e.g. 'krakenx60' (see IMPORTANT above)
//   name         name shown in the palette and in problem messages
//   short        optional shorter name for messages ('PDH')
//   cat          palette section: one of the CATEGORIES ids below
//   desc         one or two plain-language sentences for the side panel
//   docs         optional link to the manufacturer's page
//   bbox         [x, y, width, height] of the body, around the part's center (0,0)
//   ports        list of P(...) ports, see "Port fields"
//   draw(part, lightStates)  returns the SVG for the body (no ports or leds)
//   dark         true if the body is dark, so labels drawn on it use light text
//
//   power        { plus, minus, role } if it takes 12V: the + and − port ids and
//                role 'motor' | 'core' (robot controller) | 'radio' | 'device'.
//                Optional maxBreaker: the breaker/fuse size the fix suggests
//                when the device's terminals are too small for its channel.
//   controller   true for a robot controller (roboRIO, SystemCore). Needs canBus.
//   canBus       controller only: port ids that each start their own CAN bus
//   can          { ports, family, optional } if it is a CAN device. family groups
//                devices that must have unique IDs ('CTRE Talon FX').
//                optional: true means "doesn't have to be on CAN".
//   canTerm      true for a CAN terminator; its CAN port must be named 'A'
//   links        [[portA, portB], ...] ports joined inside the part (a connector,
//                a motor's CAN in/out). Both ports must be the same kind.
//   pd           power distribution boards only, see the PDH/PDP entries.
//                PD boards must have ports 'vin+', 'vin-' and 'ch{n}+', 'ch{n}-'.
//   motorNeeds   motors without a built-in controller: part types it can plug
//                into. The motor's port and the controller's port are both 'mot'.
//   ethDevice    true if it needs Ethernet to a radio AUX port or the controller
//   usbDevice    true if it plugs into a controller USB port; its port is 'usb'
//   accept(part, port)  optional: AWG range for every power port (connectors)
//   autoName(part)      optional: default name from its settings ('Powerpole PP45')
//   defaults     starting values for props
//   props        settings shown in the side panel: { key, label, type } with
//                type 'int' (min, max) | 'bool' | 'select' (options) | 'pdhBreakers'
//
//   leds         [[x, y, r?], ...] status light positions on the body
//   lights(ctx)  returns one state per entry in `leds`, in the same order.
//                ctx: { part, on (has power), canLive (talking to a powered
//                controller over CAN), canDevices (controller: how many CAN
//                devices reach it), radioLinked (controller: wired to a radio),
//                rioLinked (radio: a powered controller is on its RIO port) }.
//                A state is { c: 'off'|'green'|'red'|..., title, blink, fast,
//                alt (out of phase), dim, scan, delay }.
//
// Fixed type names the checker looks for: 'battery' (ports '+', '-') and
// 'breaker' (ports 'bat', 'out'). The radio is any part with power.role
// 'radio'; its ports 'rio' and 'ds' are checked by name.
//
// ---- Port fields (P(id, label, kind, x, y, dir, {extra}))
//   id, label    unique id within the part, and the name shown to people
//   kind         'pwr' | 'can' | 'eth' | 'usb' | 'mot' (motor phase bundle)
//   x, y         position relative to the part's center
//   dir          which way a wire leaves the port: 'u' | 'd' | 'l' | 'r'
//   pol          '+' or '-' for power terminals with a fixed polarity
//   from         optional [x, y] on the body; a short lead is drawn from here
//   accept       optional { min, max } AWG range the terminal physically fits.
//                AWG runs backwards: min is the THICKEST wire, max the thinnest.
//   lead         default AWG for a new wire started from this port
//   tag          optional short text printed next to the port
//   ch           channel number (power distribution boards only)

export const GAUGES = [4, 6, 8, 10, 12, 14, 16, 18, 20, 22];
export const HIGH_BREAKERS = [0, 5, 10, 15, 20, 25, 30, 40];
export const LOW_FUSES = [0, 5, 10, 15];

export const WIRE_COLORS = {
  Red: '#d63a2f',
  Black: '#1b1b1b',
  White: '#f1f3f5',
  Blue: '#2f6fd6',
  Yellow: '#e8c81e',
  Green: '#2f9e44',
  Orange: '#f08c2e',
  Gray: '#868e96',
};

export const GROUP_COLORS = {
  Blue: '#2f6fd6',
  Green: '#2f9e44',
  Orange: '#e8590c',
  Purple: '#7048e8',
  Pink: '#d6336c',
  Teal: '#0c8599',
  Gray: '#495057',
};

// Standard blade-fuse colors, also used to tint breaker slots on the PDH.
export const AMP_COLORS = {
  5: '#c9a46b', 10: '#d63a2f', 15: '#2f6fd6', 20: '#e8c81e',
  25: '#e9ecef', 30: '#2f9e44', 40: '#f08c2e',
};

export const CATEGORIES = [
  { id: 'control', name: 'Control & radio' },
  { id: 'power', name: 'Power' },
  { id: 'motors', name: 'Motors' },
  { id: 'sensors', name: 'Sensors & vision' },
  { id: 'connectors', name: 'Connectors' },
  { id: 'other', name: 'Other motors (REV, Falcon)' },
];

const DIRS = { u: [0, -1], d: [0, 1], l: [-1, 0], r: [1, 0] };
export const dirVec = (d) => DIRS[d] || [0, 1];

// Rotate a point by a multiple of 90 degrees (same direction as SVG rotate()).
export function rotPt(x, y, rot) {
  switch (((rot || 0) % 360 + 360) % 360) {
    case 90: return [-y, x];
    case 180: return [-x, -y];
    case 270: return [y, -x];
    default: return [x, y];
  }
}

export const PARTS = {};
const def = (d) => { PARTS[d.type] = d; return d; };
const P = (id, label, kind, x, y, dir, extra = {}) => ({ id, label, kind, x, y, dir, ...extra });

const CAN_ID = { key: 'canId', label: 'CAN ID', type: 'int', min: 0, max: 62 };

// ---------------------------------------------------------------- status lights
// Lights show the robot as it sits on the cart: powered, code running, robot
// disabled, not on the field. Each `lights` function returns one state per `leds`
// entry; hovering a light shows its title.

const off = (title) => ({ c: 'off', title });
const allOff = (ctx, title = 'Off: no power') => PARTS[ctx.part.type].leds.map(() => off(title));

// CTRE Talon FX (Krakens, Falcon) and Pigeon 2.0: two LEDs.
function ctreLights(ctx) {
  if (!ctx.on) return allOff(ctx);
  if (!ctx.canLive) {
    const t = 'Alternating red: no CAN signal';
    return [{ c: 'red', blink: true, title: t }, { c: 'red', blink: true, alt: true, title: t }];
  }
  const t = 'Blinking orange together: CAN OK, robot disabled';
  return [{ c: 'orange', blink: true, title: t }, { c: 'orange', blink: true, title: t }];
}

// REV SPARK MAX / Flex: one LED, default brake mode.
function sparkLights(ctx) {
  if (!ctx.on) return allOff(ctx);
  if (!ctx.canLive) return [{ c: 'magenta', blink: true, title: 'Blinking magenta: brake mode, no CAN signal' }];
  return [{ c: 'magenta', title: 'Solid magenta: brake mode, CAN OK, disabled' }];
}

// ---------------------------------------------------------------- drawings

// Kraken: black motor seen from the back (electronics end). The leads leave as one
// bundle through a grommet: red/black 10 AWG power and the yellow/green CAN pair.
// The Talon FX inside has two status LEDs.
function krakenBody(r, model) {
  const f = r > 60 ? 11 : 9;
  let fins = '';
  for (let i = 0; i < 12; i++) {
    const a = (i * 30 * Math.PI) / 180;
    fins += `<line x1="${(Math.cos(a) * (r - 3)).toFixed(1)}" y1="${(Math.sin(a) * (r - 3)).toFixed(1)}" x2="${(Math.cos(a) * (r - 11)).toFixed(1)}" y2="${(Math.sin(a) * (r - 11)).toFixed(1)}" stroke="#2c2f33" stroke-width="3"/>`;
  }
  return `<circle r="${r}" fill="#141517" stroke="#000" stroke-width="2"/>${fins}
<circle r="${r - 13}" fill="#1d1f22" stroke="#2e3136" stroke-width="2"/>
<circle r="${(r * 0.2).toFixed(1)}" fill="#26292d" stroke="#3b3f45" stroke-width="2"/>
<text y="${(-r * 0.42).toFixed(1)}" class="pt light" font-size="${f}" font-weight="800" letter-spacing="1.5">KRAKEN</text>
<text y="${(r * 0.45).toFixed(1)}" class="pt accent" font-size="${f + 1}" font-weight="800">${model}</text>
<rect x="-12" y="${r - 6}" width="24" height="12" rx="4" fill="#2b2d31" stroke="#000"/>`;
}

// Four leads fanning out of the grommet at the bottom edge: +, −, CAN, CAN.
function motorPorts(r, y, spacing, lead = 10) {
  const xs = [-1.5, -0.5, 0.5, 1.5].map((k) => k * spacing);
  const fx = (x) => +(x * 0.22).toFixed(1);
  const fy = r + 6;
  return [
    P('v+', 'Power + (red lead)', 'pwr', xs[0], y, 'd', { pol: '+', from: [fx(xs[0]), fy], lead }),
    P('v-', 'Power − (black lead)', 'pwr', xs[1], y, 'd', { pol: '-', from: [fx(xs[1]), fy], lead }),
    P('canA', 'CAN (yellow/green pair)', 'can', xs[2], y, 'd', { from: [fx(xs[2]), fy] }),
    P('canB', 'CAN daisy-chain pair', 'can', xs[3], y, 'd', { from: [fx(xs[3]), fy] }),
  ];
}

// + / − on the left, CAN in / out on the right, motor bundle on the bottom.
function sparkPorts() {
  return [
    P('v+', 'Power +', 'pwr', -66, -12, 'l', { pol: '+', from: [-50, -12], lead: 12 }),
    P('v-', 'Power −', 'pwr', -66, 12, 'l', { pol: '-', from: [-50, 12], lead: 12 }),
    P('canA', 'CAN', 'can', 66, -12, 'r', { from: [50, -12] }),
    P('canB', 'CAN (daisy chain)', 'can', 66, 12, 'r', { from: [50, 12] }),
    P('mot', 'Motor (phase wires + sensor)', 'mot', 0, 48, 'd', { from: [0, 32] }),
  ];
}

function sparkBody(top, bottom) {
  return `<rect x="-50" y="-32" width="100" height="64" rx="8" fill="#22272e" stroke="#0b0d10" stroke-width="2"/>
<rect x="-44" y="-26" width="64" height="52" rx="5" fill="#2e3742"/>
<text x="-12" y="-7" class="pt light" font-size="11" font-weight="700">${top}</text>
<text x="-12" y="9" class="pt accent" font-size="11" font-weight="700">${bottom}</text>`;
}

// Small square devices with + / − / CAN / CAN along the bottom.
function smallDevicePorts(yPort, yBody, lead = 18) {
  const xs = [-24, -8, 8, 24];
  return [
    P('v+', 'Power +', 'pwr', xs[0], yPort, 'd', { pol: '+', from: [xs[0], yBody], lead }),
    P('v-', 'Power −', 'pwr', xs[1], yPort, 'd', { pol: '-', from: [xs[1], yBody], lead }),
    P('canA', 'CAN', 'can', xs[2], yPort, 'd', { from: [xs[2], yBody] }),
    P('canB', 'CAN (daisy chain)', 'can', xs[3], yPort, 'd', { from: [xs[3], yBody] }),
  ];
}

// ---------------------------------------------------------------- control

// Drawn from the SystemCore alpha spec (June 2025): 135.5 x 71.5 mm, aluminum
// base with a dark top housing, a 128x64 OLED, and POWER / MODE / STATUS LEDs.
// Power and the 5 CAN FD buses are 2-pin Weidmüller connectors (built-in 120Ω
// termination on every bus); 4 USB-A and 1 Gigabit Ethernet. Which edge each
// connector group sits on is approximate until final hardware ships.
def({
  type: 'systemcore',
  name: 'SystemCore',
  cat: 'control',
  controller: true,
  dark: true,
  desc: 'The FRC robot controller that replaces the roboRIO starting in 2027 (2026 robots still use the roboRIO). Power and 5 CAN FD buses use 2-pin Weidmüller plugs (18 AWG power, 22 AWG CAN); every CAN bus is terminated inside the controller. Also 4 USB-A, 1 Ethernet, an OLED screen and POWER / MODE / STATUS lights. Power it from a 10A channel. Connector edges are approximate until final hardware ships.',
  docs: 'https://downloads.limelightvision.io/documents/systemcore_specifications_june15_2025_alpha.pdf',
  bbox: [-190, -112, 400, 224],
  ports: [
    P('v+', 'Power + (Weidmüller)', 'pwr', -150, 106, 'd', { pol: '+', from: [-150, 80], accept: { min: 18, max: 18 }, lead: 18, tag: '+' }),
    P('v-', 'Power − (Weidmüller)', 'pwr', -128, 106, 'd', { pol: '-', from: [-128, 80], accept: { min: 18, max: 18 }, lead: 18, tag: '−' }),
    ...[0, 1, 2, 3, 4].map((i) => P(`can${i}`, `CAN FD bus ${i}`, 'can', -78 + i * 50, 106, 'd', { from: [-78 + i * 50, 80], tag: `CAN${i}` })),
    P('eth1', 'Ethernet (Gigabit)', 'eth', 204, -58, 'r', { from: [170, -58], tag: 'ETH' }),
    ...[0, 1, 2, 3].map((i) => P(`usb${i + 1}`, `USB-A ${i + 1}`, 'usb', 204, -22 + i * 26, 'r', { from: [170, -22 + i * 26], tag: `USB${i + 1}` })),
  ],
  power: { plus: 'v+', minus: 'v-', role: 'core', maxBreaker: 10 },
  canBus: ['can0', 'can1', 'can2', 'can3', 'can4'],
  leds: [[86, -62, 4.5], [110, -62, 4.5], [134, -62, 4.5]],
  // The OLED text rides along on the returned array as `.screen`.
  lights: (ctx) => {
    if (!ctx.on) return Object.assign([off('POWER off: no power or reversed polarity'), off('MODE'), off('STATUS')], { screen: [] });
    const n = ctx.canDevices;
    return Object.assign([
      { c: 'green', title: 'POWER solid green: normal' },
      { c: 'yellow', title: 'MODE solid yellow: robot disabled' },
      off('STATUS off: no faults'),
    ], { screen: ['TEAM ----', 'DISABLED', ctx.radioLinked ? 'RADIO  linked' : 'RADIO  none', `CAN    ${n} device${n === 1 ? '' : 's'}`] });
  },
  draw: (p, leds) => {
    const on = leds && leds[0] && leds[0].c !== 'off';
    const lines = (leds && leds.screen) || [];
    let s = `<rect x="-170" y="-90" width="340" height="180" rx="16" fill="#aab1b9" stroke="#5f666e" stroke-width="2"/>
<rect x="-162" y="-82" width="324" height="164" rx="12" fill="#202327"/>
<rect x="-166" y="56" width="332" height="30" rx="6" fill="#16181b" stroke="#33373c"/>
<rect x="148" y="-76" width="22" height="140" rx="6" fill="#16181b" stroke="#33373c"/>
<rect x="-150" y="-70" width="150" height="76" rx="4" fill="${on ? '#05070a' : '#0b0d10'}" stroke="#3a3f45" stroke-width="2"/>
<text x="20" y="-34" class="pt light" font-size="17" font-weight="800" text-anchor="start">SystemCore</text>
<text x="20" y="-14" class="pt dim" font-size="9.5" text-anchor="start">ROBOT CONTROLLER</text>
<text x="86" y="-76" class="pt dim" font-size="6.5">POWER</text><text x="110" y="-76" class="pt dim" font-size="6.5">MODE</text><text x="134" y="-76" class="pt dim" font-size="6.5">STATUS</text>
<text x="-75" y="20" class="pt dim" font-size="7.5">I/O · I2C · RSL (Molex SL)</text>`;
    lines.forEach((t, i) => { s += `<text class="oled" x="-142" y="${-58 + i * 13}">${t}</text>`; });
    for (let i = 0; i < 7; i++) s += `<rect x="${-150 + i * 21.5}" y="30" width="14" height="10" rx="1.5" fill="#f1f3f5" stroke="#868e96" stroke-width=".8"/>`;
    return s;
  },
});

// roboRIO 2.0 (NI): the controller FRC robots use through the 2026 season.
// 12V in on a 2-pin Weidmüller plug, one CAN bus (terminated inside the roboRIO),
// one Ethernet port, two USB-A host ports. Lights: POWER, STATUS, RADIO, COMM,
// MODE, RSL. Which edge each connector sits on is simplified.
def({
  type: 'roborio',
  name: 'roboRIO 2.0',
  cat: 'control',
  controller: true,
  desc: 'The FRC robot controller used through the 2026 season. 12V into its Weidmüller power plug from its own 10A breaker or fuse (18 AWG). One CAN bus, terminated inside the roboRIO, so it is one end of the chain. Ethernet goes to the radio’s RIO port. Two USB-A ports for cameras. Lights: POWER, STATUS, RADIO, COMM, MODE and RSL.',
  docs: 'https://docs.wpilib.org/en/stable/docs/controls-overviews/control-system-hardware.html',
  bbox: [-160, -92, 320, 184],
  ports: [
    P('v+', 'Power + (Weidmüller)', 'pwr', -154, -40, 'l', { pol: '+', from: [-128, -40], accept: { min: 16, max: 22 }, lead: 18, tag: 'V+' }),
    P('v-', 'Power − (Weidmüller)', 'pwr', -154, -18, 'l', { pol: '-', from: [-128, -18], accept: { min: 16, max: 22 }, lead: 18, tag: 'GND' }),
    P('can0', 'CAN bus', 'can', -154, 24, 'l', { from: [-128, 24], tag: 'CAN' }),
    P('eth1', 'Ethernet', 'eth', 154, -40, 'r', { from: [128, -40], tag: 'ETH' }),
    P('usb1', 'USB-A 1', 'usb', 154, -6, 'r', { from: [128, -6], tag: 'USB1' }),
    P('usb2', 'USB-A 2', 'usb', 154, 20, 'r', { from: [128, 20], tag: 'USB2' }),
  ],
  power: { plus: 'v+', minus: 'v-', role: 'core', maxBreaker: 10 },
  canBus: ['can0'],
  leds: [[-60, 58, 4.5], [-30, 58, 4.5], [0, 58, 4.5], [30, 58, 4.5], [60, 58, 4.5], [90, 58, 4.5]],
  lights: (ctx) => (!ctx.on ? allOff(ctx) : [
    { c: 'green', title: 'POWER solid green: powered, voltage good' },
    off('STATUS off: running normally'),
    off('RADIO: not used on the roboRIO 2.0'),
    off('COMM off: no driver station connected (normal on the cart)'),
    off('MODE off: robot disabled'),
    { c: 'orange', title: 'RSL solid: robot disabled' },
  ]),
  draw: () => `<rect x="-128" y="-80" width="256" height="160" rx="12" fill="#c4c9cf" stroke="#6b737c" stroke-width="2"/>
<rect x="-92" y="-70" width="184" height="104" rx="8" fill="#2a2e33"/>
<text x="0" y="-36" class="pt light" font-size="22" font-weight="800">roboRIO 2.0</text>
<text x="0" y="-12" class="pt dim" font-size="9" letter-spacing="1">NI · ROBOT CONTROLLER</text>
<text x="0" y="14" class="pt dim" font-size="6.5">DIO · PWM · ANALOG · I2C · SPI</text>
${['POWER', 'STATUS', 'RADIO', 'COMM', 'MODE', 'RSL'].map((t, i) => `<text x="${-60 + i * 30}" y="70" class="pt muted" font-size="6.5">${t}</text>`).join('')}`,
});

// VH-109: white enclosure, Weidmüller 12V input plus four RJ45 ports (DS gigabit,
// RIO with PoE input, AUX1/AUX2 with switchable PoE passthrough). Lights: PWR,
// SYS, 2.4G, 6G, RIO.
def({
  type: 'radio',
  name: 'VH-109 Radio',
  cat: 'control',
  dark: true,
  desc: 'The FRC robot radio from Vivid-Hosting. 12V into its Weidmüller plug from a 10A channel. Plug the robot controller (roboRIO or SystemCore) into the RIO port; AUX1/AUX2 can feed a Limelight; DS is for tethering a laptop. Lights: PWR, SYS (blinks once a second when it can’t reach the field, solid on the field), 2.4G, 6G and RIO link.',
  docs: 'https://frc-radio.vivid-hosting.net/overview/led-status-indications',
  bbox: [-122, -66, 244, 148],
  ports: [
    P('v+', 'Power + (12V, Weidmüller)', 'pwr', -116, -12, 'l', { pol: '+', from: [-98, -12], accept: { min: 16, max: 22 }, lead: 18, tag: '12V' }),
    P('v-', 'Power − (Weidmüller)', 'pwr', -116, 10, 'l', { pol: '-', from: [-98, 10], accept: { min: 16, max: 22 }, lead: 18, tag: 'GND' }),
    P('ds', 'DS port (gigabit, tether)', 'eth', -57, 76, 'd', { from: [-57, 56], tag: 'DS' }),
    P('rio', 'RIO port (PoE in)', 'eth', -19, 76, 'd', { from: [-19, 56], tag: 'RIO' }),
    P('aux1', 'AUX 1 (PoE passthrough)', 'eth', 19, 76, 'd', { from: [19, 56], tag: 'AUX1' }),
    P('aux2', 'AUX 2 (PoE passthrough)', 'eth', 57, 76, 'd', { from: [57, 56], tag: 'AUX2' }),
  ],
  power: { plus: 'v+', minus: 'v-', role: 'radio', maxBreaker: 10 },
  leds: [[-56, -38, 4.5], [-28, -38, 4.5], [0, -38, 4.5], [28, -38, 4.5], [56, -38, 4.5]],
  lights: (ctx) => (!ctx.on ? allOff(ctx) : [
    { c: 'green', title: 'PWR green: powered' },
    { c: 'green', blink: true, title: 'SYS blinking once a second: running, but can’t reach the field (normal in the pits)' },
    { c: 'green', title: '2.4G green: Wi-Fi available' },
    off('6G off: no driver station connected'),
    ctx.rioLinked ? { c: 'green', title: 'RIO green: link to the robot controller' } : off('RIO off: nothing linked on the RIO port'),
  ]),
  draw: () => `<rect x="-98" y="-60" width="196" height="116" rx="12" fill="#1e2124" stroke="#0b0c0d" stroke-width="2"/>
<rect x="-104" y="-26" width="8" height="48" rx="2" fill="#2b2b2b"/>
<text x="-56" y="-50" class="pt dim" font-size="7">PWR</text><text x="-28" y="-50" class="pt dim" font-size="7">SYS</text>
<text y="-50" class="pt dim" font-size="7">2.4G</text><text x="28" y="-50" class="pt dim" font-size="7">6G</text><text x="56" y="-50" class="pt dim" font-size="7">RIO</text>
<text y="-8" class="pt light" font-size="19" font-weight="800">VH-109</text>
<text y="12" class="pt dim" font-size="9" letter-spacing="1">VIVID-HOSTING RADIO</text>
${[-57, -19, 19, 57].map((x) => `<rect x="${x - 13}" y="30" width="26" height="22" rx="2" fill="#4a4f56"/><rect x="${x - 7}" y="44" width="14" height="6" fill="#1b1b1b"/>`).join('')}`,
});

// ---------------------------------------------------------------- power

def({
  type: 'battery',
  name: 'Battery',
  cat: 'power',
  dark: true,
  desc: '12V robot battery. + goes to the 120A main breaker, − goes straight to the power distribution board (PDP or PDH) − input. Use 6 AWG wire for the whole main power path.',
  bbox: [-110, -104, 220, 179],
  ports: [
    P('+', 'Battery +', 'pwr', -70, -98, 'u', { pol: '+', from: [-70, -86], accept: { min: 4, max: 6 }, lead: 6 }),
    P('-', 'Battery −', 'pwr', 70, -98, 'u', { pol: '-', from: [70, -86], accept: { min: 4, max: 6 }, lead: 6 }),
  ],
  draw: () => `<rect x="-110" y="-75" width="220" height="150" rx="10" fill="#2b3036" stroke="#0e1012" stroke-width="2"/>
<rect x="-86" y="-88" width="32" height="15" rx="3" fill="#c92a2a"/>
<rect x="54" y="-88" width="32" height="15" rx="3" fill="#1b1b1b" stroke="#555" stroke-width="1"/>
<text x="-70" y="-50" class="pt red" font-size="22" font-weight="700">+</text>
<text x="70" y="-50" class="pt light" font-size="22" font-weight="700">−</text>
<text y="4" class="pt light" font-size="28" font-weight="800">12V</text>
<text y="32" class="pt dim" font-size="11">Robot battery</text>`,
});

def({
  type: 'breaker',
  name: 'Main Breaker',
  cat: 'power',
  dark: true,
  desc: '120A main breaker. Battery + goes in one side, and the other side goes to the power distribution board’s + input. Every other device is protected by its own breaker or fuse on that board.',
  bbox: [-68, -35, 136, 70],
  ports: [
    P('bat', 'Terminal (battery side)', 'pwr', -62, 12, 'l', { from: [-45, 12], accept: { min: 4, max: 6 }, lead: 6 }),
    P('out', 'Terminal (power distribution side)', 'pwr', 62, 12, 'r', { from: [45, 12], accept: { min: 4, max: 6 }, lead: 6 }),
  ],
  defaults: { closed: true },
  props: [{ key: 'closed', label: 'Switched on', type: 'bool' }],
  draw: (p) => {
    const on = p.props.closed !== false;
    return `<rect x="-45" y="-35" width="90" height="70" rx="8" fill="#26282b" stroke="#0b0b0b" stroke-width="2"/>
<rect x="-30" y="-28" width="60" height="22" rx="4" fill="${on ? '#d63a2f' : '#5b5f64'}"/>
<text y="-17" class="pt light" font-size="10" font-weight="700">${on ? 'ON' : 'OFF'}</text>
<text y="9" class="pt light" font-size="14" font-weight="800">120A</text>
<text y="25" class="pt dim" font-size="7.5" letter-spacing="0.5">MAIN BREAKER</text>`;
  },
});

function pdhPorts() {
  const ports = [];
  for (let n = 0; n < 20; n++) {
    const top = n < 10;
    const cx = -232 + (top ? n : n - 10) * 48;
    const y = top ? -126 : 126;
    const fy = top ? -110 : 110;
    const extra = { ch: n, accept: { min: 8, max: 24 }, lead: 12 };
    ports.push(P(`ch${n}+`, `Channel ${n} +`, 'pwr', cx - 8, y, top ? 'u' : 'd', { pol: '+', from: [cx - 8, fy], ...extra }));
    ports.push(P(`ch${n}-`, `Channel ${n} −`, 'pwr', cx + 8, y, top ? 'u' : 'd', { pol: '-', from: [cx + 8, fy], ...extra }));
  }
  [20, 21, 22, 23].forEach((n, i) => {
    const cy = -66 + i * 44;
    const label = n === 23 ? 'Switchable channel 23' : `Channel ${n}`;
    const extra = { ch: n, accept: { min: 14, max: 26 }, lead: 18 };
    ports.push(P(`ch${n}+`, `${label} +`, 'pwr', 296, cy - 9, 'r', { pol: '+', from: [280, cy - 9], ...extra }));
    ports.push(P(`ch${n}-`, `${label} −`, 'pwr', 296, cy + 9, 'r', { pol: '-', from: [280, cy + 9], ...extra }));
  });
  ports.push(P('vin+', 'Main power input +', 'pwr', -302, -60, 'l', { pol: '+', from: [-280, -60], accept: { min: 4, max: 6 }, lead: 6 }));
  ports.push(P('vin-', 'Main power input −', 'pwr', -302, -20, 'l', { pol: '-', from: [-280, -20], accept: { min: 4, max: 6 }, lead: 6 }));
  ports.push(P('canA', 'CAN', 'can', -296, 40, 'l', { from: [-280, 40] }));
  ports.push(P('canB', 'CAN (daisy chain)', 'can', -296, 70, 'l', { from: [-280, 70] }));
  return ports;
}

function pdhChannelLeds() {
  const out = [];
  for (let n = 0; n < 20; n++) {
    const top = n < 10;
    const cx = -232 + (top ? n : n - 10) * 48;
    out.push([cx + 13, top ? -55 : 54, 3.2]);
  }
  [20, 21, 22, 23].forEach((n, i) => out.push([227, -66 + i * 44 + 10, 3.2]));
  return out;
}

export function defaultBreakers() {
  return Array.from({ length: 24 }, (_, n) => (n < 20 ? 40 : 10));
}

def({
  type: 'pdh',
  name: 'REV PDH',
  short: 'PDH',
  cat: 'power',
  dark: true,
  desc: 'REV Power Distribution Hub. Channels 0–19 take breakers up to 40A, channels 20–22 take fuses up to 15A, and channel 23 is a switchable 15A channel. Main input is 6 AWG from the main breaker and battery −. Its CAN termination switch should be on only when the PDH is the last device on the bus.',
  docs: 'https://docs.revrobotics.com/ion-control-system/pdh/specs',
  bbox: [-308, -132, 610, 264],
  ports: pdhPorts(),
  can: { ports: ['canA', 'canB'], family: 'REV PDH', optional: true },
  pd: {
    channels: 24, isLow: (n) => n >= 20, switchable: 23, lowMax: 15, lowKind: 'fuse',
    highText: 'channels 0–19', lowText: '20–22',
    note: '0–19 take breakers up to 40A. 20–22 take fuses up to 15A. 23 is switchable.',
  },
  links: [['canA', 'canB']],
  defaults: { canId: 1, term: true, breakers: defaultBreakers() },
  props: [CAN_ID, { key: 'term', label: 'CAN termination switch on', type: 'bool' }, { key: 'breakers', label: 'Breakers & fuses', type: 'pdhBreakers' }],
  // Main status LED, then one small LED per channel (lit red when a breaker/fuse is missing or tripped).
  leds: [[250, -94], ...pdhChannelLeds()],
  lights: (ctx) => {
    const { part, on, canLive } = ctx;
    const main = !on ? off('Off: no power')
      : canLive ? { c: 'green', title: 'Solid green: talking to the controller over CAN' }
        : { c: 'blue', title: 'Solid blue: powered, no CAN communication' };
    const br = part.props.breakers || [];
    const chans = Array.from({ length: 24 }, (_, n) => (on && !br[n]
      ? { c: 'red', title: `Channel ${n}: solid red, no breaker or fuse so no voltage` }
      : off(`Channel ${n}: off = OK`)));
    return [main, ...chans];
  },
  draw: (p) => {
    const br = p.props.breakers || defaultBreakers();
    let s = `<rect x="-280" y="-110" width="560" height="220" rx="12" fill="#2a2d31" stroke="#111" stroke-width="2"/>
<rect x="-210" y="-34" width="380" height="68" rx="8" fill="#33373c"/>
<text x="-20" y="-11" class="pt light" font-size="17" font-weight="800">Power Distribution Hub</text>
<text x="-20" y="12" class="pt dim" font-size="10.5">0–19: breakers ≤40A · 20–22: fuses ≤15A · 23: switchable</text>
<rect x="-280" y="-74" width="20" height="68" rx="3" fill="#3d4248"/>
<text x="-262" y="-90" class="pt dim" font-size="9" text-anchor="start">MAIN IN</text>
<text x="-262" y="88" class="pt dim" font-size="9" text-anchor="start">CAN${p.props.term ? ' · TERM ON' : ''}</text>`;
    const slot = (x, y, w, h, n) => {
      const a = br[n];
      const fill = a ? (AMP_COLORS[a] || '#adb5bd') : '#1a1c1f';
      const txt = a ? `${a}A` : '—';
      const dark = a === 15 || a === 10 || a === 30;
      return `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="3" fill="${fill}" stroke="${a ? '#0008' : '#555'}" ${a ? '' : 'stroke-dasharray="3 2"'}/>
<text x="${x + w / 2}" y="${y + h / 2}" class="pt ${a && !dark ? '' : 'light'}" font-size="9" font-weight="700">${txt}</text>`;
    };
    for (let n = 0; n < 20; n++) {
      const top = n < 10;
      const cx = -232 + (top ? n : n - 10) * 48;
      s += slot(cx - 15, top ? -98 : 62, 30, 34, n);
      s += `<text x="${cx}" y="${top ? -55 : 54}" class="pt dim" font-size="9">${n}</text>`;
    }
    [20, 21, 22, 23].forEach((n, i) => {
      const cy = -66 + i * 44;
      s += slot(234, cy - 14, 38, 28, n);
      s += `<text x="224" y="${cy}" class="pt dim" font-size="9" text-anchor="end">${n === 23 ? '23 SW' : n}</text>`;
    });
    return s;
  },
});

// ---------------------------------------------------------------- CTRE PDP 2.0
// Layout from the CTRE PDP 2.0 User's Guide (rev 1.1) mechanical drawing:
// battery input studs (POSITIVE above NEGATIVE) at the right end, channels 0–11
// along the top edge numbered from the input end leftward, 12–23 along the bottom
// edge numbered left to right. Each channel is a pair of lever WAGOs (22–10 AWG)
// next to its ATO breaker slot. Drawn at about 64 px per inch (9.21" x 4.08").

const PDP2_PITCH = 38;
const pdp2X = (n) => (n < 12 ? 200 - (n + 0.5) * PDP2_PITCH : -256 + (n - 12 + 0.5) * PDP2_PITCH);

function pdp2Ports() {
  const ports = [];
  for (let n = 0; n < 24; n++) {
    const top = n < 12;
    const cx = pdp2X(n);
    // + lever is on the side toward the input end on top, the left lever on the bottom.
    const px = top ? cx + 9 : cx - 9;
    const mx = top ? cx - 9 : cx + 9;
    const y = top ? -150 : 150;
    const fy = top ? -126 : 126;
    const extra = { ch: n, accept: { min: 10, max: 22 }, lead: 12 };
    ports.push(P(`ch${n}+`, `Channel ${n} +`, 'pwr', px, y, top ? 'u' : 'd', { pol: '+', from: [px, fy], ...extra }));
    ports.push(P(`ch${n}-`, `Channel ${n} −`, 'pwr', mx, y, top ? 'u' : 'd', { pol: '-', from: [mx, fy], ...extra }));
  }
  ports.push(P('vin+', 'Battery input + (POSITIVE stud)', 'pwr', 318, -62, 'r', { pol: '+', from: [268, -62], accept: { min: 4, max: 6 }, lead: 6 }));
  ports.push(P('vin-', 'Battery input − (NEGATIVE stud)', 'pwr', 318, 62, 'r', { pol: '-', from: [268, 62], accept: { min: 4, max: 6 }, lead: 6 }));
  return ports;
}

export function defaultBreakersPdp2() {
  return Array.from({ length: 24 }, () => 40);
}

def({
  type: 'pdp2',
  name: 'CTRE PDP 2.0',
  short: 'PDP',
  cat: 'power',
  dark: true,
  desc: 'CTR Electronics Power Distribution Panel 2.0. 24 ATO channels, every one 40A capable, with lever WAGO outputs (22–10 AWG) and M6 input studs for 4 or 6 AWG. It has no CAN connection and no status lights: current is measured by the motor controllers instead. Put a 10A breaker on the channels for the robot controller and the radio.',
  docs: 'https://store.ctr-electronics.com/products/pdp-2',
  bbox: [-296, -154, 622, 308],
  ports: pdp2Ports(),
  pd: {
    // hasLow: false means there are no separate low-current channels.
    channels: 24, isLow: () => false, switchable: null, hasLow: false, lowKind: 'breaker',
    highText: 'any channel', lowText: 'any channel',
    note: 'All 24 channels take ATO breakers or fuses up to 40A. Use 10A for the robot controller and the radio.',
  },
  defaults: { breakers: defaultBreakersPdp2() },
  props: [{ key: 'breakers', label: 'Breakers & fuses', type: 'pdhBreakers' }],
  draw: (p) => {
    const br = p.props.breakers || defaultBreakersPdp2();
    let s = `<rect x="-296" y="-131" width="592" height="262" rx="14" fill="#1c1d1f" stroke="#050505" stroke-width="2"/>
<rect x="210" y="-118" width="76" height="236" rx="10" fill="#232427" stroke="#3a3c40"/>
<rect x="216" y="-108" width="64" height="88" rx="6" fill="#c92a2a" fill-opacity=".9"/>
<text x="248" y="-96" class="pt light" font-size="9" font-weight="800" letter-spacing="1">POSITIVE</text>
<circle cx="250" cy="-62" r="14" fill="#9aa1a9" stroke="#3a3c40" stroke-width="2"/><circle cx="250" cy="-62" r="6" fill="#2b2d30"/>
<text x="248" y="96" class="pt light" font-size="9" font-weight="800" letter-spacing="1">NEGATIVE</text>
<circle cx="250" cy="62" r="14" fill="#9aa1a9" stroke="#3a3c40" stroke-width="2"/><circle cx="250" cy="62" r="6" fill="#2b2d30"/>
<text x="-283" y="0" class="pt" font-size="10" font-weight="800" fill="#94d82d" style="fill:#94d82d" transform="rotate(-90 -283 0)" letter-spacing="1">POWER DISTRIBUTION PANEL 2.0</text>
<text x="-30" y="0" class="pt" font-size="12" font-weight="800" style="fill:#94d82d" letter-spacing="2">WWW.CTR-ELECTRONICS.COM</text>`;
    for (const [n0, top] of [[0, true], [12, false]]) {
      // WAGO lever strip: alternating red (+) and black (−) levers.
      s += `<rect x="-258" y="${top ? -131 : 75}" width="460" height="56" rx="4" fill="#111"/>`;
    }
    for (let n = 0; n < 24; n++) {
      const top = n < 12;
      const cx = pdp2X(n);
      const px = top ? cx + 9 : cx - 9;
      const mx = top ? cx - 9 : cx + 9;
      const y0 = top ? -129 : 77;
      s += `<rect x="${px - 8}" y="${y0}" width="16" height="52" rx="2" fill="#e03131"/><rect x="${mx - 8}" y="${y0}" width="16" height="52" rx="2" fill="#2b2b2b" stroke="#000"/>`;
      s += `<circle cx="${px}" cy="${top ? y0 + 6 : y0 + 46}" r="5" fill="#7a1414"/><circle cx="${mx}" cy="${top ? y0 + 6 : y0 + 46}" r="5" fill="#0b0b0b"/>`;
      const a = br[n];
      const fill = a ? (AMP_COLORS[a] || '#adb5bd') : '#0d0d0e';
      const sy = top ? -68 : 26;
      s += `<rect x="${cx - 16}" y="${sy}" width="32" height="42" rx="3" fill="${fill}" stroke="${a ? '#0008' : '#555'}" ${a ? '' : 'stroke-dasharray="3 2"'}/>`;
      s += `<text x="${cx}" y="${sy + 21}" class="pt ${a && ![10, 15, 30].includes(a) ? '' : 'light'}" font-size="9" font-weight="700">${a ? `${a}A` : '—'}</text>`;
      s += `<text x="${cx}" y="${top ? -20 : 20}" class="pt dim" font-size="9">${n}</text>`;
    }
    return s;
  },
});

// ---------------------------------------------------------------- motors

def({
  type: 'krakenx60',
  name: 'Kraken X60',
  cat: 'motors',
  dark: true,
  desc: 'Brushless motor with a built-in Talon FX controller. Ships with 10 AWG power leads and a 22 AWG twisted CAN pair. Give it its own 40A channel (any PDP 2.0 channel, or PDH channels 0–19).',
  docs: 'https://docs.wcproducts.com/welcome/electronics/kraken-x60',
  bbox: [-75, -75, 150, 196],
  ports: motorPorts(75, 116, 20),
  links: [['canA', 'canB']],
  power: { plus: 'v+', minus: 'v-', role: 'motor' },
  can: { ports: ['canA', 'canB'], family: 'CTRE Talon FX' },
  props: [CAN_ID],
  leds: [[-8, -16, 4], [8, -16, 4]],
  lights: ctreLights,
  draw: () => krakenBody(75, 'X60'),
});

def({
  type: 'krakenx44',
  name: 'Kraken X44',
  cat: 'motors',
  dark: true,
  desc: 'Smaller brushless motor with a built-in Talon FX controller. Ships with 10 AWG power leads and a 22 AWG twisted CAN pair. Give it its own 40A channel (any PDP 2.0 channel, or PDH channels 0–19).',
  docs: 'https://docs.wcproducts.com/welcome/electronics/kraken-x44/kraken-x44-motor',
  bbox: [-58, -58, 116, 162],
  ports: motorPorts(58, 99, 18),
  links: [['canA', 'canB']],
  power: { plus: 'v+', minus: 'v-', role: 'motor' },
  can: { ports: ['canA', 'canB'], family: 'CTRE Talon FX' },
  props: [CAN_ID],
  leds: [[-7, -12, 3.5], [7, -12, 3.5]],
  lights: ctreLights,
  draw: () => krakenBody(58, 'X44'),
});

def({
  type: 'falcon500',
  name: 'Falcon 500',
  cat: 'other',
  dark: true,
  desc: 'Older brushless motor with a built-in Talon FX controller. Same wiring as a Kraken: power from its own 40A channel and a CAN daisy chain.',
  bbox: [-51, -51, 102, 141],
  ports: motorPorts(46, 84, 18, 12),
  links: [['canA', 'canB']],
  power: { plus: 'v+', minus: 'v-', role: 'motor' },
  can: { ports: ['canA', 'canB'], family: 'CTRE Talon FX' },
  props: [CAN_ID],
  leds: [[-7, 30, 3.5], [7, 30, 3.5]],
  lights: ctreLights,
  draw: () => `<circle r="46" fill="#202020" stroke="#050505" stroke-width="2"/>
<circle r="39" fill="none" stroke="#3a3a3a" stroke-width="9" stroke-dasharray="3 3.2"/>
<circle r="27" fill="#2b2b2b"/><circle r="8" fill="#a3a9b1"/>
<text y="-15" class="pt light" font-size="9" font-weight="700">FALCON</text>
<text y="16" class="pt dim" font-size="9" font-weight="700">500</text>`,
});

def({
  type: 'sparkmax',
  name: 'SPARK MAX',
  cat: 'other',
  dark: true,
  desc: 'REV motor controller for NEO and NEO 550 motors. Power from its own 40A channel, CAN in a daisy chain, and the motor plugs into the bottom.',
  bbox: [-72, -38, 144, 92],
  ports: sparkPorts(),
  links: [['canA', 'canB']],
  power: { plus: 'v+', minus: 'v-', role: 'motor' },
  can: { ports: ['canA', 'canB'], family: 'REV SPARK' },
  props: [CAN_ID],
  leds: [[34, -14]],
  lights: sparkLights,
  draw: () => sparkBody('SPARK', 'MAX'),
});

def({
  type: 'sparkflex',
  name: 'SPARK Flex',
  cat: 'other',
  dark: true,
  desc: 'REV motor controller made for the NEO Vortex. Same wiring as a SPARK MAX.',
  bbox: [-72, -38, 144, 92],
  ports: sparkPorts(),
  links: [['canA', 'canB']],
  power: { plus: 'v+', minus: 'v-', role: 'motor' },
  can: { ports: ['canA', 'canB'], family: 'REV SPARK' },
  props: [CAN_ID],
  leds: [[34, -14]],
  lights: sparkLights,
  draw: () => sparkBody('SPARK', 'FLEX'),
});

def({
  type: 'neo',
  name: 'NEO',
  cat: 'other',
  desc: 'REV brushless motor. It has no controller inside: its phase wires and sensor cable plug into a SPARK MAX.',
  bbox: [-45, -45, 90, 111],
  ports: [P('mot', 'Motor (phase wires + sensor)', 'mot', 0, 60, 'd', { from: [0, 39] })],
  motorNeeds: ['sparkmax', 'sparkflex'],
  draw: () => `<circle r="40" fill="#d3d8de" stroke="#7d858e" stroke-width="2"/>
<circle r="31" fill="none" stroke="#b5bcc5" stroke-width="4"/>
<circle r="19" fill="#c4cad2"/><circle r="7" fill="#4b5158"/>
<text y="-23" class="pt" font-size="10" font-weight="800">NEO</text>`,
});

def({
  type: 'vortex',
  name: 'NEO Vortex',
  cat: 'other',
  dark: true,
  desc: 'REV brushless motor. It has no controller inside: it docks onto a SPARK Flex.',
  bbox: [-47, -47, 94, 115],
  ports: [P('mot', 'Motor (phase wires + sensor)', 'mot', 0, 62, 'd', { from: [0, 41] })],
  motorNeeds: ['sparkflex', 'sparkmax'],
  draw: () => `<circle r="42" fill="#2b2f35" stroke="#0b0c0e" stroke-width="2"/>
<circle r="34" fill="none" stroke="#f08c2e" stroke-width="3"/>
<circle r="20" fill="#363b42"/><circle r="7" fill="#a3a9b1"/>
<text y="-25" class="pt light" font-size="9" font-weight="800" letter-spacing="1">VORTEX</text>`,
});

// ---------------------------------------------------------------- sensors & vision

// Limelight 4: 80 x 48 mm black anodized body, camera lens on the front face,
// Weidmüller power input, Gigabit RJ45 and USB-C. No green illumination LEDs.
def({
  type: 'limelight',
  name: 'Limelight 4',
  cat: 'sensors',
  dark: true,
  desc: 'Smart vision camera. 5–26V into its Weidmüller plug (18–20 AWG, on a 5A or 10A channel), and Gigabit Ethernet to a radio AUX port or the robot controller. Its status lights sweep slowly when it sees no targets and quickly when it does.',
  docs: 'https://docs.limelightvision.io/docs/docs-limelight/getting-started/limelight-4',
  bbox: [-100, -60, 200, 146],
  ports: [
    P('v+', 'Power + (Weidmüller)', 'pwr', -62, 80, 'd', { pol: '+', from: [-62, 60], accept: { min: 18, max: 20 }, lead: 18 }),
    P('v-', 'Power − (Weidmüller)', 'pwr', -42, 80, 'd', { pol: '-', from: [-42, 60], accept: { min: 18, max: 20 }, lead: 18 }),
    P('eth', 'Ethernet (Gigabit)', 'eth', 10, 80, 'd', { from: [10, 60], tag: 'ETH' }),
  ],
  power: { plus: 'v+', minus: 'v-', role: 'device', maxBreaker: 10 },
  ethDevice: true,
  leds: [[40, -44, 3], [52, -44, 3], [64, -44, 3], [76, -44, 3]],
  lights: (ctx) => (!ctx.on ? allOff(ctx)
    : [0, 1, 2, 3].map((i) => ({ c: 'green', scan: true, delay: -(1.6 - i * 0.4), title: 'Slow sweep: running, no targets in view' }))),
  draw: () => `<rect x="-100" y="-60" width="200" height="120" rx="12" fill="#1b1c1f" stroke="#000" stroke-width="2"/>
<rect x="-92" y="-52" width="184" height="104" rx="8" fill="none" stroke="#2c2e33" stroke-width="2"/>
<circle cx="-30" cy="-2" r="34" fill="#0d0e10" stroke="#3b3d42" stroke-width="5"/>
<circle cx="-30" cy="-2" r="18" fill="#16233a"/><circle cx="-36" cy="-8" r="5" fill="#4d6a94" fill-opacity=".6"/>
<text x="56" y="-4" class="pt" font-size="12" font-weight="800" style="fill:#69db7c" letter-spacing="1">LIMELIGHT</text>
<text x="56" y="14" class="pt dim" font-size="10" font-weight="700">4</text>
<rect x="-72" y="46" width="40" height="12" rx="2" fill="#f08c2e"/><rect x="-4" y="44" width="28" height="14" rx="2" fill="#3a3d42"/>
<rect x="40" y="48" width="18" height="7" rx="3" fill="#3a3d42"/><text x="49" y="40" class="pt dim" font-size="6.5">USB-C</text>`,
});

// ThriftyCam: small machined aluminum block with an M12 lens; USB-C on the back.
def({
  type: 'thriftycam',
  name: 'ThriftyCam',
  cat: 'sensors',
  desc: 'USB 3.0 camera (UVC) with a USB-C port, powered over USB. Plug it into a USB port on the robot controller or a coprocessor. It has no status light.',
  docs: 'https://www.thethriftybot.com/products/thriftycam',
  bbox: [-40, -40, 80, 104],
  ports: [P('usb', 'USB-C', 'usb', 0, 58, 'd', { from: [0, 40] })],
  usbDevice: true,
  draw: () => `<rect x="-40" y="-40" width="80" height="80" rx="6" fill="#c3c8ce" stroke="#6c737a" stroke-width="2"/>
<circle cx="-28" cy="-28" r="3" fill="#868e96"/><circle cx="28" cy="-28" r="3" fill="#868e96"/>
<circle r="24" fill="#2b2d31" stroke="#495057" stroke-width="3"/>
<circle r="15" fill="#111" stroke="#3a3d42" stroke-width="2"/><circle r="7" fill="#1d2a3a"/><circle cx="-3" cy="-3" r="2.5" fill="#5c7cfa" fill-opacity=".6"/>
<rect x="-9" y="34" width="18" height="7" rx="3" fill="#495057"/>`,
});

def({
  type: 'cancoder',
  name: 'CANcoder',
  cat: 'sensors',
  dark: true,
  desc: 'Absolute encoder on CAN, used on every swerve module. Needs 12V power and a spot in a CAN daisy chain.',
  bbox: [-32, -32, 64, 88],
  ports: smallDevicePorts(50, 32),
  links: [['canA', 'canB']],
  power: { plus: 'v+', minus: 'v-', role: 'device' },
  can: { ports: ['canA', 'canB'], family: 'CTRE CANcoder' },
  props: [CAN_ID],
  leds: [[21, -21, 4]],
  // One LED: rapid blink color shows the magnet, brightness shows CAN.
  lights: (ctx) => {
    if (!ctx.on) return allOff(ctx);
    if (!ctx.canLive) return [{ c: 'green', blink: true, fast: true, dim: true, title: 'Dim rapid blink: no CAN since power-up (green assumes the magnet is in range)' }];
    return [{ c: 'green', blink: true, fast: true, title: 'Bright rapid green: CAN OK, magnet in range' }];
  },
  draw: () => `<rect x="-32" y="-32" width="64" height="64" rx="10" fill="#26282c" stroke="#0a0a0a" stroke-width="2"/>
<circle cy="-4" r="13" fill="#3a3d42" stroke="#55595f" stroke-width="2"/><circle cy="-4" r="5" fill="#b0b6be"/>
<text y="21" class="pt light" font-size="8" font-weight="700">CANcoder</text>`,
});

def({
  type: 'pigeon2',
  name: 'Pigeon 2.0',
  cat: 'sensors',
  dark: true,
  desc: 'Gyro / IMU on CAN. Needs 12V power and a spot in a CAN daisy chain.',
  bbox: [-42, -30, 84, 82],
  ports: smallDevicePorts(46, 30),
  links: [['canA', 'canB']],
  power: { plus: 'v+', minus: 'v-', role: 'device' },
  can: { ports: ['canA', 'canB'], family: 'CTRE Pigeon 2' },
  props: [CAN_ID],
  leds: [[24, -20, 3.5], [34, -20, 3.5]],
  lights: ctreLights,
  draw: () => `<rect x="-42" y="-30" width="84" height="60" rx="8" fill="#2c2e33" stroke="#0a0a0a" stroke-width="2"/>
<text y="-5" class="pt light" font-size="12" font-weight="700">Pigeon 2.0</text>
<text y="11" class="pt dim" font-size="9">Gyro / IMU</text>`,
});

// ---------------------------------------------------------------- connectors

const PP_SIZES = { PP15: { min: 16, max: 20 }, PP30: { min: 12, max: 16 }, PP45: { min: 10, max: 14 } };

def({
  type: 'powerpole',
  name: 'Powerpole',
  cat: 'connectors',
  desc: 'Anderson Powerpole crimp connector pair, for a disconnectable power joint. Pick the contact size that fits your wire: PP15 (16–20 AWG), PP30 (12–16 AWG) or PP45 (10–14 AWG).',
  bbox: [-52, -26, 104, 52],
  ports: [
    P('A+', 'Side A +', 'pwr', -46, -12, 'l', { from: [-30, -12] }),
    P('A-', 'Side A −', 'pwr', -46, 12, 'l', { from: [-30, 12] }),
    P('B+', 'Side B +', 'pwr', 46, -12, 'r', { from: [30, -12] }),
    P('B-', 'Side B −', 'pwr', 46, 12, 'r', { from: [30, 12] }),
  ],
  links: [['A+', 'B+'], ['A-', 'B-']],
  defaults: { style: 'PP45' },
  props: [{ key: 'style', label: 'Contact size', type: 'select', options: Object.keys(PP_SIZES) }],
  accept: (part) => PP_SIZES[part.props.style] || PP_SIZES.PP45,
  autoName: (part) => `Powerpole ${part.props.style || 'PP45'}`,
  draw: () => `<rect x="-30" y="-24" width="28" height="24" rx="3" fill="#c92a2a"/><rect x="-30" y="0" width="28" height="24" rx="3" fill="#1e1e1e"/>
<rect x="2" y="-24" width="28" height="24" rx="3" fill="#c92a2a"/><rect x="2" y="0" width="28" height="24" rx="3" fill="#1e1e1e"/>
<line x1="0" y1="-27" x2="0" y2="27" stroke="#868e96" stroke-width="1.2" stroke-dasharray="2 2"/>`,
});

def({
  type: 'sb50',
  name: 'SB50 Connector',
  cat: 'connectors',
  desc: 'Anderson SB50, the large crimp connector used to plug the battery into the robot. Takes 6–16 AWG depending on the contact; FRC main power uses 6 AWG contacts.',
  bbox: [-60, -32, 120, 64],
  ports: [
    P('A+', 'Side A +', 'pwr', -56, -14, 'l', { from: [-40, -14] }),
    P('A-', 'Side A −', 'pwr', -56, 14, 'l', { from: [-40, 14] }),
    P('B+', 'Side B +', 'pwr', 56, -14, 'r', { from: [40, -14] }),
    P('B-', 'Side B −', 'pwr', 56, 14, 'r', { from: [40, 14] }),
  ],
  links: [['A+', 'B+'], ['A-', 'B-']],
  accept: () => ({ min: 6, max: 10 }),
  draw: () => `<rect x="-40" y="-30" width="38" height="60" rx="5" fill="#c92a2a" stroke="#7a1414" stroke-width="1.5"/>
<rect x="2" y="-30" width="38" height="60" rx="5" fill="#c92a2a" stroke="#7a1414" stroke-width="1.5"/>
<rect x="-30" y="-20" width="18" height="12" rx="2" fill="#7a1414"/><rect x="-30" y="8" width="18" height="12" rx="2" fill="#7a1414"/>
<rect x="12" y="-20" width="18" height="12" rx="2" fill="#7a1414"/><rect x="12" y="8" width="18" height="12" rx="2" fill="#7a1414"/>
<text y="0" class="pt light" font-size="9" font-weight="800">SB50</text>`,
});

// WAGO 221 lever nut, drawn like the real one: a clear body with one orange
// lever per slot, and each wire entering right under its lever (the bottom
// here). Slots are spaced wide enough that wires don't bunch up.
const WAGO_PITCH = 30;
function wagoDef(type, name, count) {
  const xs = Array.from({ length: count }, (_, i) => (i - (count - 1) / 2) * WAGO_PITCH);
  const half = (count * WAGO_PITCH) / 2 + 4;
  const ports = xs.map((x, i) => P(`p${i + 1}`, `Slot ${i + 1}`, 'pwr', x, 38, 'd', { from: [x, 20] }));
  def({
    type,
    name,
    cat: 'connectors',
    desc: `WAGO 221 lever nut: ${count} slots that are all connected inside. Lift a lever, push the stripped wire in under it, close the lever. Fits 12–24 AWG. ${count === 2
      ? 'Joins two wires end to end, to extend or splice a wire.'
      : `Joins ${count} wires at one point, usually one wire in from a channel and ${count - 1} out to small devices that share it. Everything on it shares that channel’s breaker, so every wire must be thick enough for that breaker.`}`,
    bbox: [-half, -22, half * 2, 66],
    ports,
    links: ports.slice(1).map((p) => ['p1', p.id]),
    accept: () => ({ min: 12, max: 24 }),
    draw: () => `<rect x="${-half}" y="-18" width="${half * 2}" height="38" rx="4" fill="#dfe7ee" fill-opacity="0.85" stroke="#8d96a0" stroke-width="1.5"/>
${xs.map((x, i) => `<text x="${x}" y="-8" class="pt muted" font-size="8">${i + 1}</text>
<rect x="${x - 10}" y="-2" width="20" height="18" rx="3" fill="#f08c2e" stroke="#b35a00" stroke-width="1"/>
<circle cx="${x}" cy="20" r="3.2" fill="#495057"/>`).join('')}`,
  });
}
wagoDef('wago2', 'WAGO 2-way', 2);
wagoDef('wago3', 'WAGO 3-way', 3);
wagoDef('wago5', 'WAGO 5-way', 5);

const CAN_STYLES = ['Molex SL', 'JST-PH', 'Weidmüller', 'WAGO'];

def({
  type: 'canconn',
  name: 'CAN Connector',
  cat: 'connectors',
  desc: 'A 2-pin crimp connector that joins two CAN wire pairs (yellow CAN-H, green CAN-L), so a device can be unplugged from the chain. SystemCore uses 2-pin Molex SL; the roboRIO uses Weidmüller.',
  bbox: [-40, -14, 80, 28],
  ports: [
    P('A', 'Side A', 'can', -34, 0, 'l', { from: [-20, 0] }),
    P('B', 'Side B', 'can', 34, 0, 'r', { from: [20, 0] }),
  ],
  links: [['A', 'B']],
  defaults: { style: 'Molex SL' },
  props: [{ key: 'style', label: 'Connector type', type: 'select', options: CAN_STYLES }],
  autoName: (part) => `CAN ${part.props.style || 'Molex SL'}`,
  draw: () => `<rect x="-20" y="-12" width="40" height="24" rx="4" fill="#f1f3f5" stroke="#868e96" stroke-width="1.5"/>
<rect x="-14" y="-6" width="12" height="12" rx="1.5" fill="#e8c81e"/><rect x="2" y="-6" width="12" height="12" rx="1.5" fill="#2f9e44"/>`,
});

def({
  type: 'canterm',
  name: 'CAN Terminator',
  cat: 'connectors',
  dark: true,
  desc: 'A 120Ω resistor across CAN-H and CAN-L. A CAN bus needs one at each end; the robot controller already terminates its end, so put this on the far end if that device isn’t terminated.',
  bbox: [-38, -14, 58, 28],
  ports: [P('A', 'CAN', 'can', -32, 0, 'l', { from: [-18, 0] })],
  canTerm: true,
  draw: () => `<rect x="-18" y="-12" width="36" height="24" rx="4" fill="#343a40" stroke="#0b0d10" stroke-width="1.5"/>
<text y="0" class="pt light" font-size="9" font-weight="700">120Ω</text>`,
});

// ---------------------------------------------------------------- helpers

for (const d of Object.values(PARTS)) {
  d.portMap = Object.fromEntries(d.ports.map((p) => [p.id, p]));
}

// Catch common mistakes in part definitions early, with a message that says
// which part and field is wrong, instead of a confusing failure later.
function validateParts() {
  const cats = new Set(CATEGORIES.map((c) => c.id));
  const kinds = new Set(['pwr', 'can', 'eth', 'usb', 'mot']);
  const problems = [];
  for (const d of Object.values(PARTS)) {
    const bad = (msg) => problems.push(`${d.type}: ${msg}`);
    const hasPort = (id) => Object.prototype.hasOwnProperty.call(d.portMap, id);
    if (!cats.has(d.cat)) bad(`cat '${d.cat}' is not one of ${[...cats].join(', ')}`);
    if (!Array.isArray(d.bbox) || d.bbox.length !== 4) bad('bbox must be [x, y, width, height]');
    if (typeof d.draw !== 'function') bad('draw must be a function');
    const ids = new Set();
    for (const pt of d.ports) {
      if (ids.has(pt.id)) bad(`port id '${pt.id}' is used twice`);
      ids.add(pt.id);
      if (!kinds.has(pt.kind)) bad(`port '${pt.id}' has unknown kind '${pt.kind}'`);
      if (!DIRS[pt.dir]) bad(`port '${pt.id}' has unknown dir '${pt.dir}' (use u, d, l or r)`);
    }
    if (d.power) for (const k of ['plus', 'minus']) if (!hasPort(d.power[k])) bad(`power.${k} '${d.power[k]}' is not a port`);
    if (d.can) for (const id of d.can.ports) if (!hasPort(id)) bad(`can port '${id}' is not a port`);
    if (d.controller && !Array.isArray(d.canBus)) bad('controller: true needs a canBus list');
    for (const id of d.canBus || []) if (!hasPort(id)) bad(`canBus port '${id}' is not a port`);
    for (const [a, b] of d.links || []) {
      if (!hasPort(a) || !hasPort(b)) bad(`link [${a}, ${b}] names a missing port`);
      else if (d.portMap[a].kind !== d.portMap[b].kind) bad(`link [${a}, ${b}] joins different kinds`);
    }
    if (d.leds && !d.lights) bad('has leds but no lights() function, so they will always be dark');
    if (d.lights && !d.leds) bad('has lights() but no leds positions');
  }
  for (const p of problems) console.error(`[parts.js] ${p}`);
  return problems;
}
export const PART_PROBLEMS = validateParts();

export function acceptOf(part, port) {
  const d = PARTS[part.type];
  if (port.kind !== 'pwr') return null;
  if (d.accept) return d.accept(part, port);
  return port.accept || null;
}

// Short names used in the UI and in problem messages: "FL Drive" or "Kraken X60 #3".
export function displayNames(state) {
  const counts = {};
  const names = new Map();
  for (const p of state.parts) {
    const d = PARTS[p.type];
    counts[p.type] = (counts[p.type] || 0) + 1;
    const base = d.autoName ? d.autoName(p) : (d.short || d.name);
    names.set(p.id, p.name ? `“${p.name}” (${base})` : `${base} #${counts[p.type]}`);
  }
  return names;
}
