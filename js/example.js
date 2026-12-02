// A small, correctly wired swerve robot used as the starting example.
// Power comes from a CTRE PDP 2.0. The PDP 2.0 has no CAN, so the far end of the
// CAN chain gets its own 120Ω terminator (SystemCore terminates the other end).

import { PARTS } from './parts.js';

export function buildExample() {
  let seq = 1;
  const parts = [];
  const wires = [];
  const part = (type, x, y, opts = {}) => {
    const p = { id: `p${seq++}`, type, x, y, rot: opts.rot || 0, name: opts.name || '', props: { ...structuredClone(PARTS[type].defaults || {}), ...(opts.props || {}) } };
    parts.push(p);
    return p;
  };
  const wire = (a, ap, b, bp, extra = {}) => {
    const kind = PARTS[a.type].portMap[ap].kind;
    const w = { id: `w${seq++}`, kind, a: { part: a.id, port: ap }, b: { part: b.id, port: bp }, ...extra };
    if (kind === 'can') { w.canH = 'Yellow'; w.canL = 'Green'; }
    wires.push(w);
    return w;
  };
  const red = (g) => ({ gauge: g, color: 'Red' });
  const black = (g) => ({ gauge: g, color: 'Black' });

  // Breakers: 40A for the 8 swerve motors, 10A for controller, radio and camera.
  const breakers = Array.from({ length: 24 }, (_, n) => (n < 8 ? 40 : [20, 21, 22].includes(n) ? 10 : 0));

  // Main power
  const pdp = part('pdp2', -100, 600, { props: { breakers } });
  const breaker = part('breaker', 420, 470);
  const battery = part('battery', 560, 760);
  wire(battery, '+', breaker, 'bat', red(6));
  wire(breaker, 'out', pdp, 'vin+', red(6));
  wire(battery, '-', pdp, 'vin-', black(6));

  // Swerve: drive (Kraken X60) and steer (Kraken X44) for each corner
  const corners = ['FL', 'FR', 'BL', 'BR'];
  const motors = [];
  corners.forEach((c, i) => {
    motors.push(part('krakenx60', -560 + i * 340, 110, { name: `${c} Drive`, props: { canId: i * 2 + 1 } }));
    motors.push(part('krakenx44', -400 + i * 340, 110, { name: `${c} Steer`, props: { canId: i * 2 + 2 } }));
  });

  // FL Drive goes through a Powerpole so the module can be unplugged
  const pp = part('powerpole', -560, 330, { props: { style: 'PP45' } });
  motors.forEach((m, i) => {
    if (i === 0) {
      wire(m, 'v+', pp, 'A+', red(10));
      wire(m, 'v-', pp, 'A-', black(10));
      wire(pp, 'B+', pdp, 'ch0+', red(10));
      wire(pp, 'B-', pdp, 'ch0-', black(10));
    } else {
      wire(m, 'v+', pdp, `ch${i}+`, red(10));
      wire(m, 'v-', pdp, `ch${i}-`, black(10));
    }
  });

  // Controller, radio, vision
  const core = part('systemcore', 1100, 110);
  const radio = part('radio', 1100, -250);
  const limelight = part('limelight', 1560, -250, { name: 'Front camera' });
  const cam = part('thriftycam', 1560, 110, { name: 'Driver camera' });

  wire(pdp, 'ch20+', core, 'v+', red(18));
  wire(pdp, 'ch20-', core, 'v-', black(18));
  wire(pdp, 'ch21+', radio, 'v+', red(18));
  wire(pdp, 'ch21-', radio, 'v-', black(18));
  wire(pdp, 'ch22+', limelight, 'v+', red(18));
  wire(pdp, 'ch22-', limelight, 'v-', black(18));
  wire(radio, 'rio', core, 'eth1');
  wire(limelight, 'eth', radio, 'aux1');
  wire(cam, 'usb', core, 'usb1');

  // CAN: SystemCore CAN0 -> BR Steer -> ... -> FL Drive -> CAN connector -> terminator
  const canConn = part('canconn', -700, 330, { props: { style: 'Molex SL' } });
  const term = part('canterm', -840, 330);
  wire(core, 'can0', motors[7], 'canA');
  for (let i = 7; i > 0; i--) wire(motors[i], 'canB', motors[i - 1], 'canA');
  wire(motors[0], 'canB', canConn, 'A');
  wire(canConn, 'B', term, 'A');

  const groups = [
    { id: `g${seq++}`, x: -900, y: -20, w: 1660, h: 400, name: 'Swerve drive', color: 'Blue' },
    { id: `g${seq++}`, x: -420, y: 420, w: 1120, h: 470, name: 'Main power', color: 'Orange' },
    { id: `g${seq++}`, x: 1440, y: -340, w: 240, h: 560, name: 'Vision', color: 'Green' },
  ];

  return { version: 1, name: 'Example swerve robot', parts, wires, groups, seq };
}
