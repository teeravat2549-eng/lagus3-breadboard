import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { createBench, createCombinationalEvaluator } from '../breadboard-logic.mjs';

const archivedLayout = process.env.BREADBOARD_TEST_LAYOUT;
const layout = JSON.parse(readFileSync(archivedLayout || new URL('../breadboard-layout.json', import.meta.url), 'utf8'));
const transitions = [
  [0, 5, 1, 0],
  [1, 2, 5, 0],
  [2, 5, 3, 6],
  [3, 4, 5, 0],
  [4, 5, 5, 7],
  [5, 5, 5, 0],
  [6, 5, 1, 6],
  [7, 5, 1, 7],
];
const morseAlphabet = '.- -... -.-. -.. . ..-. --. .... .. .--- -.- .-.. -- -. --- .--. --.- .-. ... - ..- ...- .-- -..- -.-- --..'.split(' ');

function advance(bench, count) {
  for (let i = 0; i < count; i++) bench.tick();
  return bench.snapshot();
}

function sendSymbol(bench, symbol) {
  bench.setKey(true);
  advance(bench, symbol === '.' ? 2 : 5);
  bench.setKey(false);
  return bench.tick();
}

function leds({ ledN, ledC }) {
  return [ledN, ledC];
}

function symbol({ x1, x0 }) {
  return x1 * 2 + x0;
}

test('the wired next-state and LED logic match all 32 Moore table rows', () => {
  const evaluate = createCombinationalEvaluator(layout);
  for (let state = 0; state < transitions.length; state++) {
    for (let input = 0; input < transitions[state].length; input++) {
      const { D2, D1, D0, LED_N, LED_C } = evaluate({
        Q2: (state >> 2) & 1, Q1: (state >> 1) & 1, Q0: state & 1,
        X1: (input >> 1) & 1, X0: input & 1,
      });
      assert.equal(D2 * 4 + D1 * 2 + D0, transitions[state][input], `S${state}, X=${input}`);
      assert.deepEqual([LED_N, LED_C], [Number(state === 6), Number(state === 7)], `S${state}, X=${input}`);
    }
  }
});

test('the wired stage 1 combinational signals match all 16 input combinations', () => {
  const evaluate = createCombinationalEvaluator(layout);
  for (let pattern = 0; pattern < 16; pattern++) {
    const [raw, previous, dash, pause] = [3, 2, 1, 0].map((shift) => (pattern >> shift) & 1);
    const nets = evaluate({ MORSE_RAW: raw, MORSE_PREV: previous, DASH_QC: dash, PAUSE_QD: pause });
    const expectedPulse = previous && !raw;
    const expectedSymbol = pause ? 3 : expectedPulse ? (dash ? 2 : 1) : 0;
    assert.deepEqual([
      nets.PULSE, nets.X1 * 2 + nets.X0, nets.PRESS_CLR_N,
      nets.NOT_MORSE, nets.NOT_QC, nets.NOT_QD, nets.MORSE_IN,
    ], [Number(expectedPulse), expectedSymbol, Number(raw || previous), 1 - raw, 1 - dash, 1 - pause, raw],
    `raw=${raw}, previous=${previous}, dash=${dash}, pause=${pause}`);
  }
});

test('the circuit follows DIP pin connections when decoder A and B swap', () => {
  const changed = structuredClone(layout);
  for (const wire of changed.logicalWires) {
    for (const endpoint of [wire.from, wire.to]) {
      if (Array.isArray(endpoint) && endpoint[0] === 'L4-U1' && [1, 2].includes(endpoint[1])) {
        endpoint[1] = 3 - endpoint[1];
      }
    }
  }
  const input = { Q2: 0, Q1: 0, Q0: 1, X1: 0, X0: 0 };
  const normal = createCombinationalEvaluator(layout)(input);
  const swapped = createCombinationalEvaluator(changed)(input);
  assert.equal(normal.D0_00_ST, 1);
  assert.equal(swapped.D0_00_ST, 0);
  assert.deepEqual([normal.Y1N, normal.Y2N], [0, 1]);
  assert.deepEqual([swapped.Y1N, swapped.Y2N], [1, 0]);
});

test('all 26 Morse letters have the expected LEDs through one continuous bench session', () => {
  const bench = createBench(layout);
  for (const [index, code] of morseAlphabet.entries()) {
    const letter = String.fromCharCode(65 + index);
    for (const element of code) {
      const edge = sendSymbol(bench, element);
      assert.equal(symbol(edge.sampled), element === '.' ? 1 : 2, `${letter}, emitted ${element}`);
      assert.deepEqual(leds(edge), [0, 0], `${letter}, premature LED`);
      advance(bench, 1);
    }
    const finished = advance(bench, 10);
    assert.deepEqual(leds(finished), [Number(letter === 'N'), Number(letter === 'C')], letter);
    if (!archivedLayout) {
      assert.deepEqual([finished.nets.LED_N_K, finished.nets.LED_C_K], [Number(letter !== 'N'), Number(letter !== 'C')], letter);
    }
  }
});

test('a latched LED clears on the first sampling edge through S1 or S5', () => {
  const bench = createBench(layout);
  sendSymbol(bench, '-');
  sendSymbol(bench, '.');
  assert.equal(advance(bench, 8).state, 6);

  bench.setKey(true);
  assert.deepEqual(leds(advance(bench, 5)), [1, 0]);
  bench.setKey(false);
  assert.equal(bench.snapshot().state, 6);
  assert.equal(symbol(bench.snapshot()), 2);
  const dash = bench.tick();
  assert.equal(dash.sampled.state, 6);
  assert.equal(dash.state, 1);
  assert.deepEqual(leds(dash), [0, 0]);

  for (const element of '.-.') sendSymbol(bench, element);
  assert.deepEqual(leds(advance(bench, 8)), [0, 1]);
  bench.setKey(true);
  assert.deepEqual(leds(advance(bench, 2)), [0, 1]);
  bench.setKey(false);
  assert.equal(bench.snapshot().state, 7);
  assert.equal(symbol(bench.snapshot()), 1);
  const dot = bench.tick();
  assert.equal(dot.sampled.state, 7);
  assert.equal(dot.state, 5);
  assert.deepEqual(leds(dot), [0, 0]);
});

test('press classification is held across release and the END level is sampled on the ninth released edge', () => {
  const bench = createBench(layout);
  bench.setKey(true);
  assert.equal(advance(bench, 3).nets.DASH_QC, 0);
  const threshold = bench.tick();
  assert.equal(threshold.press, 4);
  assert.equal(threshold.nets.DASH_QC, 1);
  assert.equal(advance(bench, 10).press, 4);
  bench.setKey(false);
  assert.deepEqual([bench.snapshot().press, bench.snapshot().pulse], [4, 1]);
  const dash = bench.tick();
  assert.deepEqual([symbol(dash.sampled), dash.sampled.pulse, dash.sampled.press], [2, 1, 4]);
  assert.deepEqual([dash.state, dash.press, dash.pause, dash.pulse, symbol(dash)], [1, 0, 1, 0, 0]);

  const sevenReleasedEdges = advance(bench, 6);
  assert.deepEqual([sevenReleasedEdges.state, sevenReleasedEdges.pause, symbol(sevenReleasedEdges)], [1, 7, 0]);
  const eightReleasedEdges = bench.tick();
  assert.deepEqual([symbol(eightReleasedEdges.sampled), eightReleasedEdges.state, eightReleasedEdges.pause, symbol(eightReleasedEdges)], [0, 1, 8, 3]);
  const end = bench.tick();
  assert.deepEqual([symbol(end.sampled), end.state, end.pause], [3, 0, 8]);
  bench.setKey(true);
  assert.deepEqual([bench.snapshot().pause, symbol(bench.snapshot())], [0, 0]);
});

test('a phase-sensitive short press is sampled only when it spans a rising edge', () => {
  const bench = createBench(layout);
  bench.setKey(true);
  bench.setKey(false);
  assert.deepEqual([symbol(bench.tick().sampled), bench.snapshot().state], [0, 0]);

  bench.setClock(false);
  assert.equal(bench.snapshot().nets.CLK_4HZ, 0);
  bench.setKey(true);
  assert.equal(bench.setClock(true).press, 1);
  assert.equal(bench.setClock(true).press, 1);
  assert.equal(bench.snapshot().nets.CLK_4HZ, 1);
  bench.setKey(false);
  assert.equal(bench.snapshot().pulse, 1);
  const releaseEdge = bench.tick();
  assert.deepEqual([symbol(releaseEdge.sampled), releaseEdge.state, releaseEdge.press, releaseEdge.pulse], [1, 5, 0, 0]);
});

test('hardware reset clears state without changing clock, held key or unreset counters', () => {
  const bench = createBench(layout);
  sendSymbol(bench, '-');
  sendSymbol(bench, '.');
  assert.deepEqual(leds(advance(bench, 8)), [1, 0]);
  const duringEnd = bench.reset();
  assert.deepEqual([duringEnd.state, duringEnd.pause, symbol(duringEnd), duringEnd.nets.CLK_4HZ], [0, 8, 3, 1]);
  assert.deepEqual(leds(duringEnd), [0, 0]);
  bench.setKey(true);
  assert.equal(advance(bench, 5).press, 4);
  const held = bench.reset();
  assert.deepEqual([held.key, held.state, held.press, held.pause, held.pulse], [true, 0, 4, 0, 0]);
  assert.deepEqual([held.nets.RST_N, held.nets.CLK_4HZ, held.nets.MORSE_PREV], [1, 1, 0]);
});

test('snapshots include actual binary levels for every logical wire name', () => {
  const bench = createBench(layout);
  const idle = bench.snapshot();
  assert.deepEqual(Object.keys(idle.nets).sort(), [...new Set(layout.logicalWires.map((wire) => wire.net))].sort());
  assert.ok(Object.values(idle.nets).every((value) => value === 0 || value === 1));
  assert.deepEqual([idle.nets.VCC, idle.nets.GND, idle.nets.TIE_VCC, idle.nets.TIE_GND], [1, 0, 1, 0]);
  assert.equal(idle.nets.D0_00_ST, 0);
  const dash = sendSymbol(bench, '-');
  assert.equal(dash.nets.D0_00_ST, 1);
  if (!archivedLayout) assert.deepEqual([idle.nets.LED_N_K, idle.nets.LED_C_K], [1, 1]);
});
