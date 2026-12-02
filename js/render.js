// Turns parts, wires and labeled boxes into SVG markup.

import { PARTS, dirVec, rotPt, WIRE_COLORS, GROUP_COLORS } from './parts.js';

export const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

const LEAD_COLOR = { '+': '#d63a2f', '-': '#1b1b1b' };
const CAN_H = '#e8c81e';
const CAN_L = '#2f9e44';
const ETH = '#2f6fd6';
const USB = '#7b8794';
const MOT = '#495057';

// ---------------------------------------------------------------- geometry

// A part's own drawing coordinates → offset from its center on the canvas.
// A flipped part is mirrored left-to-right first, then rotated.
export const localPt = (part, x, y) => rotPt(part.flip ? -x : x, y, part.rot);

export function portPos(part, portId) {
  const pt = PARTS[part.type].portMap[portId];
  const [x, y] = localPt(part, pt.x, pt.y);
  const [dx, dy] = localPt(part, ...dirVec(pt.dir));
  return { x: part.x + x, y: part.y + y, dx, dy };
}

// Axis-aligned box of a part in world coordinates.
export function partBox(part) {
  const [bx, by, bw, bh] = PARTS[part.type].bbox;
  const pts = [[bx, by], [bx + bw, by], [bx, by + bh], [bx + bw, by + bh]].map(([x, y]) => localPt(part, x, y));
  const xs = pts.map((p) => p[0]);
  const ys = pts.map((p) => p[1]);
  return { x: part.x + Math.min(...xs), y: part.y + Math.min(...ys), w: Math.max(...xs) - Math.min(...xs), h: Math.max(...ys) - Math.min(...ys) };
}

export function wirePath(a, b) {
  const dist = Math.hypot(b.x - a.x, b.y - a.y);
  const k = Math.min(140, Math.max(24, dist * 0.45));
  return `M${a.x} ${a.y} C${a.x + a.dx * k} ${a.y + a.dy * k} ${b.x + b.dx * k} ${b.y + b.dy * k} ${b.x} ${b.y}`;
}

export const gaugeWidth = (g) => Math.max(2, (26 - g) * 0.4);

// ---------------------------------------------------------------- parts

function leadsSVG(d) {
  let s = '';
  for (const p of d.ports) {
    if (!p.from) continue;
    const [x1, y1] = p.from;
    const line = (stroke, w, extra = '') => `<line x1="${x1}" y1="${y1}" x2="${p.x}" y2="${p.y}" stroke="${stroke}" stroke-width="${w}" stroke-linecap="round"${extra}/>`;
    if (p.kind === 'can') s += line(CAN_H, 3.5) + line(CAN_L, 3.5, ' stroke-dasharray="4 4"');
    else if (p.kind === 'pwr') s += line(LEAD_COLOR[p.pol] || '#6c737a', p.lead && p.lead <= 10 ? 5 : 3.5);
    else if (p.kind === 'eth') s += line(ETH, 4);
    else if (p.kind === 'usb') s += line(USB, 4);
    else s += line(MOT, 6);
  }
  return s;
}

function tagsSVG(d) {
  let s = '';
  for (const p of d.ports) {
    if (!p.tag || !p.from) continue;
    const [fx, fy] = p.from;
    let x = fx, y = fy, anchor = 'middle';
    if (p.dir === 'd') y = fy - 11;
    else if (p.dir === 'u') y = fy + 11;
    else if (p.dir === 'r') { x = fx - 8; anchor = 'end'; }
    else { x = fx + 8; anchor = 'start'; }
    s += `<text class="tag${d.dark ? ' light' : ''}" x="${x}" y="${y}" text-anchor="${anchor}">${esc(p.tag)}</text>`;
  }
  return s;
}

function portSVG(part, p, attached) {
  const on = attached.has(`${part.id}|${p.id}`);
  const pol = p.pol === '+' ? ' pos' : p.pol === '-' ? ' neg' : '';
  const shape = p.kind === 'eth' || p.kind === 'usb'
    ? `<rect class="pv" x="${p.x - 6}" y="${p.y - 6}" width="12" height="12" rx="2"/>`
    : `<circle class="pv" cx="${p.x}" cy="${p.y}" r="${p.kind === 'mot' ? 7 : 6}"/>`;
  return `<g class="port k-${p.kind}${pol}${on ? ' on' : ''}" data-part="${part.id}" data-port="${esc(p.id)}">`
    + `<circle class="phit" cx="${p.x}" cy="${p.y}" r="11"/>${shape}</g>`;
}

function ledsSVG(d, states) {
  if (!d.leds) return '';
  // A state is { c: color, blink, fast, alt (out of phase), dim, delay (s), title }.
  return d.leds.map(([x, y, r], i) => {
    const st = (states && states[i]) || { c: 'off' };
    const cls = ['led', `led-${st.c}`];
    if (st.blink) cls.push(st.fast ? 'blink-fast' : 'blink');
    if (st.alt) cls.push('alt');
    if (st.dim) cls.push('dim');
    if (st.scan) cls.push('scan');
    const style = st.delay ? ` style="animation-delay:${st.delay}s"` : '';
    const title = st.title ? `<title>${esc(st.title)}</title>` : '';
    return `<circle class="${cls.join(' ')}" cx="${x}" cy="${y}" r="${r || 5.5}"${style}>${title}</circle>`;
  }).join('');
}

// In a mirrored part, mirror each label back around its own anchor so it still
// reads left-to-right, and swap start/end alignment so it fills the mirrored spot.
const ANCHOR_SWAP = { start: 'end', end: 'start' };
function unmirrorText(svg) {
  return svg.replace(/<text\b([^>]*)>/g, (m, attrs) => {
    const x = +((attrs.match(/\sx="([-\d.]+)"/) || [])[1] || 0);
    const mx = `matrix(-1 0 0 1 ${2 * x} 0)`;
    let a = attrs.replace(/text-anchor="(start|end)"/, (_, v) => `text-anchor="${ANCHOR_SWAP[v]}"`);
    a = /\stransform="/.test(a) ? a.replace(/\stransform="([^"]*)"/, (_, t) => ` transform="${t} ${mx}"`) : `${a} transform="${mx}"`;
    return `<text${a}>`;
  });
}

export function partInnerSVG(part, { attached = new Set(), leds = null, ports = true } = {}) {
  const d = PARTS[part.type];
  const art = leadsSVG(d) + d.draw(part, leds) + tagsSVG(d) + ledsSVG(d, leds)
    + (ports ? d.ports.map((p) => portSVG(part, p, attached)).join('') : '');
  return part.flip ? unmirrorText(art) : art;
}

export function partSVG(part, ctx) {
  const d = PARTS[part.type];
  const [bx, by, bw, bh] = d.bbox;
  const status = ctx.showStatus ? ctx.status.get(part.id) : null;
  const cls = `part${ctx.selected.has(part.id) ? ' selected' : ''}${status ? ` st-${status}` : ''}`;
  const box = partBox(part);
  // Put the label on the side wires don't leave from, so wires don't run through it.
  const dirs = d.ports.map((p) => localPt(part, ...dirVec(p.dir))[1]);
  const above = dirs.some((dy) => dy > 0) && !dirs.some((dy) => dy < 0);
  const labelY = above ? box.y - part.y - (part.name ? 26 : 12) : box.y + box.h - part.y + 18;
  const title = part.name || (d.autoName ? d.autoName(part) : d.name);
  let s = `<g class="${cls}" data-id="${part.id}" transform="translate(${part.x} ${part.y})">`;
  s += `<g transform="rotate(${part.rot || 0})${part.flip ? ' scale(-1 1)' : ''}">`;
  s += `<rect class="outline" x="${bx - 9}" y="${by - 9}" width="${bw + 18}" height="${bh + 18}" rx="12"/>`;
  s += `<rect class="body-hit" x="${bx}" y="${by}" width="${bw}" height="${bh}"/>`;
  s += partInnerSVG(part, { attached: ctx.attached, leds: ctx.showStatus ? ctx.leds.get(part.id) : null });
  s += '</g>';
  s += `<text class="part-label${part.name ? ' named' : ''}" x="${box.x + box.w / 2 - part.x}" y="${labelY}">${esc(title)}</text>`;
  if (part.name) s += `<text class="part-sub" x="${box.x + box.w / 2 - part.x}" y="${labelY + 14}">${esc(d.autoName ? d.autoName(part) : d.name)}</text>`;
  s += '</g>';
  return s;
}

// Small preview used in the parts palette.
export function partIconSVG(type) {
  const d = PARTS[type];
  const [bx, by, bw, bh] = d.bbox;
  const part = { id: 'icon', type, x: 0, y: 0, rot: 0, props: structuredClone(d.defaults || {}) };
  const pad = 6;
  return `<svg viewBox="${bx - pad} ${by - pad} ${bw + pad * 2} ${bh + pad * 2}" aria-hidden="true">${partInnerSVG(part, { ports: true })}</svg>`;
}

// ---------------------------------------------------------------- wires

// For CAN wires `color` is [CAN-H color name, CAN-L color name].
export function wireStrokeSVG(kind, d, color, gauge) {
  if (kind === 'can') {
    const [hn, ln] = Array.isArray(color) ? color : [];
    const hc = WIRE_COLORS[hn] || CAN_H;
    const lc = WIRE_COLORS[ln] || CAN_L;
    const light = (n) => n === 'White' || n === 'Yellow';
    const edge = light(hn) && light(ln) ? `<path d="${d}" stroke="#495057" stroke-width="6.5"/>` : '';
    return `${edge}<path class="w-main" d="${d}" stroke="${hc}" stroke-width="4.5"/>`
      + `<path d="${d}" stroke="${lc}" stroke-width="4.5" stroke-dasharray="7 7"/>`;
  }
  if (kind === 'eth') return `<path class="w-main" d="${d}" stroke="${ETH}" stroke-width="5"/>`;
  if (kind === 'usb') return `<path class="w-main" d="${d}" stroke="${USB}" stroke-width="4.5"/>`;
  if (kind === 'mot') {
    return `<path class="w-main" d="${d}" stroke="${MOT}" stroke-width="8"/>`
      + `<path d="${d}" stroke="#adb5bd" stroke-width="2" stroke-dasharray="3 6"/>`;
  }
  const w = gaugeWidth(gauge || 18);
  // Not yet known to be + or −: a pale dashed wire, so nobody matches a terminal to a guessed color.
  if (color === 'None') {
    return `<path d="${d}" stroke="#868e96" stroke-width="${w + 2}"/>`
      + `<path class="w-main" d="${d}" stroke="#e9ecef" stroke-width="${w}" stroke-dasharray="6 5"/>`;
  }
  const c = WIRE_COLORS[color] || WIRE_COLORS.Red;
  const edge = color === 'White' || color === 'Yellow' ? `<path d="${d}" stroke="#495057" stroke-width="${w + 2}"/>` : '';
  return `${edge}<path class="w-main" d="${d}" stroke="${c}" stroke-width="${w}"/>`;
}

export function wireSVG(w, a, b, ctx) {
  const d = wirePath(a, b);
  const status = ctx.showStatus ? ctx.wireStatus.get(w.id) : null;
  const cls = `wire k-${w.kind}${ctx.selectedWires.has(w.id) ? ' selected' : ''}${status ? ` st-${status}` : ''}`;
  return `<g class="${cls}" data-wid="${w.id}"><path class="w-sel" d="${d}"/>${wireStrokeSVG(w.kind, d, w.kind === 'can' ? [w.canH, w.canL] : w.color, w.gauge)}<path class="w-hit" d="${d}"/></g>`;
}

// ---------------------------------------------------------------- labeled boxes

export function groupSVG(g, selected) {
  const c = GROUP_COLORS[g.color] || GROUP_COLORS.Blue;
  const name = g.name || 'Untitled';
  const tw = Math.min(Math.max(60, name.length * 8 + 24), Math.max(60, g.w));
  return `<g class="group${selected ? ' selected' : ''}" data-gid="${g.id}">`
    + `<rect class="g-box" x="${g.x}" y="${g.y}" width="${g.w}" height="${g.h}" rx="12" fill="${c}" stroke="${c}"/>`
    + `<rect class="g-edge" x="${g.x}" y="${g.y}" width="${g.w}" height="${g.h}" rx="12" style="stroke:${c}"/>`
    + `<g class="g-title"><rect x="${g.x}" y="${g.y - 30}" width="${tw}" height="26" rx="7" fill="${c}"/>`
    + `<text x="${g.x + 12}" y="${g.y - 17}">${esc(name)}</text></g>`
    + `<rect class="g-resize" x="${g.x + g.w - 9}" y="${g.y + g.h - 9}" width="18" height="18" rx="4" fill="${c}"/>`
    + '</g>';
}

// ---------------------------------------------------------------- canvas styles
// Kept inside the SVG so exported images look the same as the editor.

export const CANVAS_CSS = `
.pt:not([text-anchor]){text-anchor:middle}
.pt{font-family:system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;dominant-baseline:central;fill:#1f2328;pointer-events:none}
.pt.light{fill:#eef1f4}.pt.dim{fill:#9aa1aa}.pt.muted{fill:#5c6670}.pt.accent{fill:#f59f00}.pt.red{fill:#ff6b6b}
.tag{font:600 9px system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;dominant-baseline:central;fill:#343a40;pointer-events:none}
.tag.light{fill:#ced4da}
.part-label{font:600 13px system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;text-anchor:middle;dominant-baseline:central;fill:#343a40;pointer-events:none;stroke:#fff;stroke-width:4px;stroke-linejoin:round;paint-order:stroke}
.part-label.named{font-weight:700;fill:#1c7ed6}
.part-sub{font:11px system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;text-anchor:middle;dominant-baseline:central;fill:#868e96;pointer-events:none;stroke:#fff;stroke-width:3.5px;stroke-linejoin:round;paint-order:stroke}
.part{cursor:move}
.part .body-hit{fill:transparent}
.part .outline{fill:none;stroke:none}
.part.selected .outline{stroke:#339af0;stroke-width:3;fill:#339af014}
.part.st-error .outline{stroke:#e03131;stroke-width:3;stroke-dasharray:8 5}
.part.st-warn .outline{stroke:#f59f00;stroke-width:3;stroke-dasharray:8 5}
.part.st-ok .outline{stroke:#2f9e44;stroke-width:2.5}
.part.selected.st-error .outline,.part.selected.st-warn .outline,.part.selected.st-ok .outline{fill:#339af014}
.port{cursor:crosshair}
.port .phit{fill:transparent}
.port .pv{stroke-width:2;fill:#fff}
.port.k-pwr .pv{stroke:#6c737a}.port.k-pwr.pos .pv{stroke:#d63a2f}.port.k-pwr.neg .pv{stroke:#1b1b1b}
.port.k-can .pv{stroke:#2f9e44}.port.k-eth .pv{stroke:#2f6fd6}.port.k-usb .pv{stroke:#7b8794}.port.k-mot .pv{stroke:#495057}
.port.on.k-pwr .pv{fill:#6c737a}.port.on.k-pwr.pos .pv{fill:#d63a2f}.port.on.k-pwr.neg .pv{fill:#1b1b1b}
.port.on.k-can .pv{fill:#e8c81e}.port.on.k-eth .pv{fill:#2f6fd6}.port.on.k-usb .pv{fill:#7b8794}.port.on.k-mot .pv{fill:#495057}
.port:hover .pv,.port.hot .pv{stroke:#1c7ed6;stroke-width:3.5}
.port.bad .pv{stroke:#e03131;stroke-width:3.5}
.wire path{fill:none;stroke-linecap:round;pointer-events:none}
.wire .w-hit{stroke:transparent;stroke-width:16;pointer-events:stroke;cursor:pointer}
.wire .w-sel{stroke:transparent;stroke-width:14}
.wire:hover .w-sel{stroke:#339af033}
.wire.selected .w-sel{stroke:#339af066}
.wire.st-error .w-sel{stroke:#e0313155}
.wire.st-warn .w-sel{stroke:#f59f0055}
.draft path{fill:none;stroke-linecap:round;opacity:.85;pointer-events:none}
.group .g-box{fill-opacity:.06;stroke:none;pointer-events:none}
.group .g-edge{fill:none;stroke-width:2;stroke-dasharray:9 6;pointer-events:stroke;cursor:move}
.group .g-title{cursor:move}
.group .g-title text{font:700 13px system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;fill:#fff;dominant-baseline:central;pointer-events:none}
.group .g-resize{cursor:nwse-resize;opacity:0}
.group:hover .g-resize,.group.selected .g-resize{opacity:.9}
.group.selected .g-edge{stroke-width:3.5;stroke-dasharray:none}
.rot-btn{cursor:pointer}
.rot-btn circle{fill:#fff;stroke:#339af0;stroke-width:2;filter:drop-shadow(0 1px 2px #0003)}
.rot-btn path{pointer-events:none}
.rot-btn .arc{fill:none;stroke:#1c7ed6;stroke-width:2.4;stroke-linecap:round}
.rot-btn .head{fill:#1c7ed6;stroke:#1c7ed6;stroke-width:1;stroke-linejoin:round}
.rot-btn:hover circle{fill:#1c7ed6}.rot-btn:hover .arc{stroke:#fff}.rot-btn:hover .head{fill:#fff;stroke:#fff}
.draft.removing{opacity:.35}
.marquee{fill:#339af01a;stroke:#339af0;stroke-width:1.5;stroke-dasharray:5 4;pointer-events:none}
.led{stroke:#000;stroke-width:1}
.led-off{fill:#3a3d42}
.led-green{fill:#40c057;color:#40c057}.led-orange{fill:#fd7e14;color:#fd7e14}.led-red{fill:#fa5252;color:#fa5252}
.led-blue{fill:#4dabf7;color:#4dabf7}.led-yellow{fill:#fcc419;color:#fcc419}.led-magenta{fill:#e64980;color:#e64980}
.led:not(.led-off){filter:drop-shadow(0 0 4px currentColor)}
.led.dim{opacity:.45;filter:none}
.led.blink{animation:blink 1s step-end infinite}
.led.blink-fast{animation:blink .25s step-end infinite}
.led.alt{animation-delay:-.5s}
.led.blink-fast.alt{animation-delay:-.125s}
@keyframes blink{50%,100%{fill:#3a3d42;filter:none}}
.led.scan{animation:scan 1.6s step-end infinite}
@keyframes scan{25%,100%{fill:#3a3d42;filter:none}}
.oled{font:700 9px ui-monospace,Consolas,monospace;fill:#e9ecef;dominant-baseline:central;pointer-events:none}
`;
