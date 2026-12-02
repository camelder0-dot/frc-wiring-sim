// Tests for the part catalog and the wiring checker. No install needed:
//
//   node tests/check.test.mjs
//
// parts.js, checker.js and example.js don't touch the browser, so they run in
// Node as-is. Add a test by calling test('what it checks', () => { ... }).

import { PARTS, PART_PROBLEMS } from '../js/parts.js';
import { runCheck, RULES } from '../js/checker.js';
import { buildExample } from '../js/example.js';

let failed = 0;
function test(name, fn) {
  try { fn(); console.log(`  ok   ${name}`); } catch (e) { failed++; console.log(`  FAIL ${name}\n       ${e.message}`); }
}
function assert(cond, msg) { if (!cond) throw new Error(msg); }

// Small helpers for building diagrams by hand.
const find = (state, type, n = 0) => state.parts.filter((p) => p.type === type)[n];
const wireOn = (state, part, port) => state.wires.find((w) => (w.a.part === part.id && w.a.port === port) || (w.b.part === part.id && w.b.port === port));
const rules = (state) => runCheck(state).issues.map((i) => i.rule);

console.log('parts');

test('every part definition passes validateParts()', () => {
  assert(PART_PROBLEMS.length === 0, PART_PROBLEMS.join('; '));
});

test('every part with lights returns one state per led, powered or not', () => {
  for (const d of Object.values(PARTS)) {
    if (!d.lights) continue;
    const part = { id: 'x', type: d.type, props: structuredClone(d.defaults || {}) };
    for (const on of [false, true]) {
      const states = d.lights({ part, on, canLive: on, canDevices: 0, radioLinked: false, rioLinked: false });
      assert(states.length === d.leds.length, `${d.type}: ${states.length} states for ${d.leds.length} leds`);
    }
  }
});

console.log('checker');

test('the example robot has no problems', () => {
  const r = runCheck(buildExample());
  assert(r.issues.length === 0, r.issues.map((i) => i.msg).join(' | '));
});

test('a Limelight on a 40A breaker says to change the breaker to 10A', () => {
  const s = buildExample();
  const ll = find(s, 'limelight');
  const pd = s.parts.find((p) => PARTS[p.type].pd);
  const w = wireOn(s, ll, 'v+');
  const chPort = w.a.part === pd.id ? w.a.port : w.b.port;
  pd.props.breakers[+chPort.match(/\d+/)[0]] = 40;
  const issue = runCheck(s).issues.find((i) => i.rule === 'gauge-conflict');
  assert(issue, 'no gauge-conflict problem');
  assert(/to 10A/.test(issue.fix), `fix was: ${issue.fix}`);
});

test('swapping a motor’s + and − is reported as reversed polarity', () => {
  const s = buildExample();
  const k = find(s, 'krakenx60');
  const wp = wireOn(s, k, 'v+');
  const wm = wireOn(s, k, 'v-');
  for (const w of [wp, wm]) for (const end of [w.a, w.b]) if (end.part === k.id) end.port = end.port === 'v+' ? 'v-' : 'v+';
  assert(rules(s).includes('reversed'), rules(s).join(', '));
});

test('two Krakens with the same CAN ID clash', () => {
  const s = buildExample();
  find(s, 'krakenx60', 1).props.canId = find(s, 'krakenx60', 0).props.canId;
  assert(rules(s).includes('can-id-clash'), rules(s).join(', '));
});

test('a NEO with no SPARK is reported', () => {
  const s = { parts: [{ id: 'n', type: 'neo', x: 0, y: 0, rot: 0, name: '', props: {} }], wires: [], groups: [] };
  assert(rules(s).includes('motor-no-controller'), rules(s).join(', '));
});

test('random diagrams never crash, and every problem has a known rule, a fix and a guide section', () => {
  const types = Object.keys(PARTS);
  let seed = 1;
  const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const pick = (a) => a[Math.floor(rnd() * a.length)];
  for (let n = 0; n < 1500; n++) {
    const parts = Array.from({ length: 2 + Math.floor(rnd() * 8) }, (_, i) => {
      const t = pick(types);
      return { id: `p${i}`, type: t, x: 0, y: 0, rot: 0, name: '', props: structuredClone(PARTS[t].defaults || {}) };
    });
    const wires = [];
    for (let k = 0; k < 12; k++) {
      const a = pick(parts), b = pick(parts);
      const pa = pick(PARTS[a.type].ports), pb = pick(PARTS[b.type].ports);
      if (pa && pb && pa.kind === pb.kind) wires.push({ id: `w${k}`, kind: pa.kind, a: { part: a.id, port: pa.id }, b: { part: b.id, port: pb.id }, gauge: pick([6, 10, 12, 18, 22]), color: 'Red' });
    }
    for (const i of runCheck({ parts, wires, groups: [] }).issues) {
      assert(RULES[i.rule], `rule '${i.rule}' has no RULES entry (${i.msg})`);
      assert(i.fix && i.why && i.guide, `missing fix/why/guide for '${i.rule}': ${i.msg}`);
      assert(!/undefined|NaN/.test(i.msg + i.fix), `odd text: ${i.msg} / ${i.fix}`);
    }
  }
});

console.log(failed ? `\n${failed} test(s) failed` : '\nall tests passed');
process.exit(failed ? 1 : 0);
