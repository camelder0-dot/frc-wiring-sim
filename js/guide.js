// Built-in wiring guide: a short, plain-language reference for new team members.

import { h } from './dom.js';

const SECTIONS = [
  {
    id: 'power', title: '1. Power path',
    body: () => [
      h('p', {}, 'Every FRC robot gets its power the same way:'),
      h('ol', {},
        h('li', {}, h('b', {}, 'Battery +'), ' → ', h('b', {}, '120A main breaker'), ' → ', h('b', {}, 'power distribution input +'), ' (red, 6 AWG).'),
        h('li', {}, h('b', {}, 'Battery −'), ' → ', h('b', {}, 'power distribution input −'), ' (black, 6 AWG).'),
        h('li', {}, 'Each device gets its ', h('b', {}, 'own channel'), ' on the power distribution board (CTRE PDP 2.0 or REV PDH), with a breaker or fuse sized for that device.')),
      h('p', {}, h('b', {}, 'Plug by the terminal marking, not the wire color.'), ' Every terminal is labeled + or −. In this app a new power wire stays pale and dashed until both ends are connected; then it turns red if it is on the + side or black if it is on the − side. A wire between two connectors stays uncolored until its run reaches a device.'),
      h('p', {}, 'The main breaker is both the robot’s on/off switch and its last line of protection. It always goes on the + side.'),
      h('p', { class: 'muted' }, 'Red is always +, black is always −. Swapping them can destroy a device.'),
    ],
  },
  {
    id: 'gauge', title: '2. Breakers & wire size',
    body: () => [
      h('h4', {}, 'Key words'),
      h('dl', { class: 'g-defs' },
        h('dt', {}, 'Current (amps, A)'), h('dd', {}, 'How much electricity is flowing. A device pulls only what it needs: a radio uses about 1A, a Kraken under load can pull 40A or more.'),
        h('dt', {}, 'Breaker / fuse'), h('dd', {}, 'An automatic cutoff. It does nothing in normal use, and cuts power when the current stays above its rating, which only happens when something goes wrong (a short, a failed part, a jammed motor). A breaker resets; a fuse has to be replaced.'),
        h('dt', {}, 'Wire gauge (AWG)'), h('dd', {}, 'How thick the wire is. ', h('b', {}, 'A smaller number is a thicker wire.'), ' Thicker wire can carry more current before it overheats.'),
        h('dt', {}, 'Short'), h('dd', {}, '+ connecting to − with no device in between, for example through a pinched or frayed wire. Current shoots up until the breaker trips.')),
      h('h4', {}, 'Why the wire is matched to the breaker'),
      h('p', {}, 'A bigger breaker ', h('b', {}, 'doesn’t send more power'), ' to a device. It only sets how much current can flow before it cuts power, and that only matters ', h('i', {}, 'when something goes wrong'), '. Until it trips, all of that current flows through the wire. So the wire has to survive the breaker’s full rating, even if the device normally uses much less.'),
      h('p', {}, 'The device matters too. Its terminals only clamp certain wire sizes, and many devices list a maximum breaker or fuse in their manual. A smaller breaker cuts power sooner if the device fails inside, which limits the damage.'),
      h('table', { class: 'g-table' },
        h('thead', {}, h('tr', {}, h('th', {}, 'Breaker'), h('th', {}, 'Wire needed'), h('th', {}, 'Typical use'))),
        h('tbody', {},
          h('tr', {}, h('td', {}, '120A main'), h('td', {}, '6 AWG'), h('td', {}, 'Battery to power distribution')),
          h('tr', {}, h('td', {}, '40A'), h('td', {}, '12 AWG or thicker'), h('td', {}, 'Krakens, Falcons, SPARKs (each motor gets its own)')),
          h('tr', {}, h('td', {}, '30A'), h('td', {}, '14 AWG or thicker'), h('td', {}, 'Smaller mechanisms')),
          h('tr', {}, h('td', {}, '6–20A (incl. 10A)'), h('td', {}, '18 AWG or thicker'), h('td', {}, 'Controller, radio, Limelight, small motors, LEDs')),
          h('tr', {}, h('td', {}, '5A or less'), h('td', {}, '22 AWG or thicker'), h('td', {}, 'Sensors, small electronics')))),
      h('h4', {}, 'Two rules at once'),
      h('p', {}, 'A wire has to be thick enough for the breaker, ', h('b', {}, 'and'), ' fit the terminals at both ends. A Limelight only takes 18–20 AWG. On a 40A channel the breaker wants 12 AWG, which won’t fit the Limelight. No wire size fixes that: ', h('b', {}, 'change the breaker to 10A'), ' and use 18 AWG.'),
      h('p', { class: 'muted' }, 'Sizes follow the 2026 game manual (Table 8-4). The controller and radio each need their own 10A breaker or fuse. '),
      h('p', { class: 'muted' }, 'On the CTRE PDP 2.0, all 24 channels use the same lever terminals (22–10 AWG). The breaker you put in the slot decides the channel’s current.'),
    ],
  },
  {
    id: 'can', title: '3. CAN bus',
    body: () => [
      h('p', {}, 'CAN is how the robot controller (roboRIO 2.0 or SystemCore) talks to motor controllers and sensors. It’s a twisted pair: ', h('b', {}, 'CAN-H'), ' (usually yellow) and ', h('b', {}, 'CAN-L'), ' (usually green).'),
      h('ul', {},
        h('li', {}, h('b', {}, 'One chain, no branches.'), ' Start at a CAN port on the controller, go into a device’s CAN wires, out the other side, into the next device, and so on.'),
        h('li', {}, h('b', {}, 'Terminate both ends.'), ' A 120Ω resistor goes at each end. The controller is one end (both the roboRIO and SystemCore terminate their end inside). Put a CAN terminator (or a REV PDH with termination on) at the far end. Not in the middle.'),
        h('li', {}, h('b', {}, 'Unique IDs.'), ' Two devices of the same type on one bus can’t share a CAN ID.'),
        h('li', {}, 'The CTRE PDP 2.0 has no CAN, so it isn’t part of the chain.')),
    ],
  },
  {
    id: 'net', title: '4. Network & USB',
    body: () => [
      h('ul', {},
        h('li', {}, 'Radio ', h('b', {}, 'RIO'), ' port → the controller’s ', h('b', {}, 'Ethernet'), ' port. This is how the driver station reaches the robot.'),
        h('li', {}, 'Limelight and other network devices → radio ', h('b', {}, 'AUX1/AUX2'), '.'),
        h('li', {}, 'The radio ', h('b', {}, 'DS'), ' port is only for tethering a laptop.'),
        h('li', {}, 'USB cameras (like the ThriftyCam) plug into the controller’s USB ports and get power from them.')),
    ],
  },
  {
    id: 'leds', title: '5. Status lights',
    body: () => [
      h('p', {}, 'Click ', h('b', {}, 'Power on'), ' at the top right to see what the real lights would show. Hover any light for its meaning.'),
      h('table', { class: 'g-table' },
        h('thead', {}, h('tr', {}, h('th', {}, 'Device'), h('th', {}, 'Light'), h('th', {}, 'Means'))),
        h('tbody', {},
          h('tr', {}, h('td', {}, 'Kraken / Talon FX'), h('td', {}, 'Red, alternating'), h('td', {}, 'No CAN connection')),
          h('tr', {}, h('td', {}, 'Kraken / Talon FX'), h('td', {}, 'Orange, blinking together'), h('td', {}, 'CAN OK, robot disabled')),
          h('tr', {}, h('td', {}, 'CANcoder'), h('td', {}, 'Fast green'), h('td', {}, 'CAN OK')),
          h('tr', {}, h('td', {}, 'REV PDH'), h('td', {}, 'Green / blue'), h('td', {}, 'With CAN / no CAN')),
          h('tr', {}, h('td', {}, 'REV PDH channel'), h('td', {}, 'Red'), h('td', {}, 'No fuse or breaker in that slot')),
          h('tr', {}, h('td', {}, 'VH-109 radio'), h('td', {}, 'RIO green'), h('td', {}, 'Linked to the controller')))),
    ],
  },
  {
    id: 'tidy', title: '6. Tidy diagrams',
    body: () => [
      h('ul', {},
        h('li', {}, h('kbd', {}, 'R'), ' rotates the selected part. ', h('kbd', {}, 'Shift'), '+', h('kbd', {}, 'R'), ' rotates the other way.'),
        h('li', {}, h('kbd', {}, 'M'), ' flips (mirrors) a part left-to-right, so its + and − swap sides. Use it so wires line up with the power distribution board instead of crossing.'),
        h('li', {}, 'Drag a wire end off a terminal and let go on empty space to remove it.'),
        h('li', {}, h('kbd', {}, 'G'), ' puts the selected parts in a labeled box, like “FL module”.'),
        h('li', {}, 'Click any problem in the Wiring check list to jump to it. Open “Why?” to learn the rule behind it.')),
    ],
  },
];

let dlg = null;

export function openGuide(sectionId) {
  if (!dlg) {
    const nav = h('nav', { class: 'g-nav' });
    const content = h('div', { class: 'g-content' });
    const show = (id) => {
      const s = SECTIONS.find((x) => x.id === id) || SECTIONS[0];
      content.replaceChildren(h('h3', {}, s.title), ...s.body());
      for (const b of nav.children) b.classList.toggle('on', b.dataset.id === s.id);
      content.scrollTop = 0;
    };
    for (const s of SECTIONS) nav.append(h('button', { type: 'button', 'data-id': s.id, onclick: () => show(s.id) }, s.title));
    dlg = h('dialog', { class: 'guide' },
      h('div', { class: 'g-head' }, h('span', {}, 'Wiring guide'),
        h('button', { type: 'button', class: 'g-close', 'aria-label': 'Close', onclick: () => dlg.close() }, '×')),
      h('div', { class: 'g-body' }, nav, content));
    dlg.addEventListener('click', (e) => { if (e.target === dlg) dlg.close(); });
    dlg.goTo = show;
    document.body.append(dlg);
  }
  dlg.goTo(sectionId);
  if (!dlg.open) dlg.showModal();
}
