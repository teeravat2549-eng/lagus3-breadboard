const inverterPins = [[2, 1], [4, 3], [6, 5], [8, 9], [10, 11], [12, 13]];
const dualInputPins = [[3, 1, 2], [6, 4, 5], [8, 9, 10], [11, 12, 13]];
const decoderOutputs = [15, 14, 13, 12, 11, 10, 9, 7];
const idleControls = { clock: false, reset: false, key: false };

function readBits(read, pins) {
  return pins.reduce((value, pin, bit) => value | (read(pin) << bit), 0);
}

function connectPins(wires) {
  const links = new Map();
  const endpoint = (pin) => Array.isArray(pin) ? pin.join(':') : pin;

  function root(pin) {
    if (!links.has(pin)) {
      links.set(pin, pin);
    }
    const parent = links.get(pin);
    if (parent === pin) return pin;
    const group = root(parent);
    links.set(pin, group);
    return group;
  }

  for (const { from, to } of wires) {
    links.set(root(endpoint(from)), root(endpoint(to)));
  }

  const names = new Map();
  for (const { from, net } of wires) {
    const group = root(endpoint(from));
    if (names.has(net) && names.get(net) !== group) {
      throw new Error(`Disconnected segments carry the same label ${net}`);
    }
    names.set(net, group);
  }

  return { names, pins: new Map([...links.keys()].map((pin) => [pin, root(pin)])) };
}

function compileCircuit(layout) {
  const { names, pins } = connectPins(layout.logicalWires);
  const drivers = new Map();
  const memories = [];

  function drive(pin, evaluate) {
    const net = pins.get(pin);
    if (net === undefined) return;
    if (drivers.has(net)) throw new Error(`Multiple drivers connect at ${pin}`);
    drivers.set(net, evaluate);
  }

  drive('RAIL:VCC', () => 1);
  drive('RAIL:GND', () => 0);
  drive('EXT:MORSE_BTN', (_read, _values, controls) => Number(controls.key));
  drive('EXT:CLK_4HZ', (_read, _values, controls) => Number(controls.clock));
  drive('EXT:RST_BTN', (_read, _values, controls) => Number(!controls.reset));

  for (const { id, type, part } of layout.ics) {
    const chip = type ?? part;
    const wirePin = (pin) => `${id}:${pin}`;
    const gate = (output, evaluate) => drive(wirePin(output), (read) => evaluate((pin) => read(wirePin(pin))));

    function memory(clock, force, sample) {
      const index = memories.length;
      memories.push({ id, wirePin, clock, force, sample });
      return (output, evaluate) => drive(wirePin(output), (read, values) => (
        evaluate(values[index], (pin) => read(wirePin(pin)))
      ));
    }

    switch (chip) {
      case '7414':
      case '7404':
        for (const [output, input] of inverterPins) gate(output, (read) => 1 - read(input));
        break;
      case '7408':
        for (const [output, a, b] of dualInputPins) gate(output, (read) => read(a) & read(b));
        break;
      case '7432':
        for (const [output, a, b] of dualInputPins) gate(output, (read) => read(a) | read(b));
        break;
      case '74138':
        decoderOutputs.forEach((output, address) => gate(output, (read) => Number(!(
          readBits(read, [1, 2, 3]) === address && !read(4) && !read(5) && read(6)
        ))));
        break;
      case '7474':
        for (const [clear, data, clock, preset, q, inverse] of [[1, 2, 3, 4, 5, 6], [13, 12, 11, 10, 9, 8]]) {
          const output = memory(clock, (read) => {
            if (!read(clear)) return 0;
            if (!read(preset)) return 1;
            return undefined;
          }, (read) => read(data));
          output(q, (value) => value);
          output(inverse, (value) => 1 - value);
        }
        break;
      case '74161': {
        const output = memory(2, (read) => read(1) ? undefined : 0, (read, value) => {
          if (!read(9)) return readBits(read, [3, 4, 5, 6]);
          return (value + (read(7) & read(10))) & 15;
        });
        [14, 13, 12, 11].forEach((pin, bit) => output(pin, (value) => (value >> bit) & 1));
        output(15, (value, read) => Number(value === 15) & read(10));
        break;
      }
      case '74175': {
        const output = memory(9, (read) => read(1) ? undefined : 0, (read) => readBits(read, [4, 5, 12, 13]));
        [[2, 3], [7, 6], [10, 11], [15, 14]].forEach(([q, inverse], bit) => {
          output(q, (value) => (value >> bit) & 1);
          output(inverse, (value) => 1 - ((value >> bit) & 1));
        });
        break;
      }
      default:
        throw new Error(`Unsupported part ${chip} at ${id}`);
    }
  }

  function solve(controls, values, overrides = {}) {
    const memo = new Map();
    const visiting = new Set();

    function groupForName(name) {
      if (!names.has(name)) throw new Error(`Unknown net ${name}`);
      return names.get(name);
    }

    for (const [name, level] of Object.entries(overrides)) {
      memo.set(groupForName(name), Number(Boolean(level)));
    }

    function levelOf(group) {
      if (memo.has(group)) return memo.get(group);
      if (!drivers.has(group)) throw new Error(`No driver for ${group}`);
      if (visiting.has(group)) throw new Error(`Combinational loop at ${group}`);
      visiting.add(group);
      const level = drivers.get(group)(readPin, values, controls);
      visiting.delete(group);
      memo.set(group, level);
      return level;
    }

    function readPin(pin) {
      if (!pins.has(pin)) throw new Error(`Unconnected pin ${pin}`);
      return levelOf(pins.get(pin));
    }

    return {
      readPin,
      readNet: (name) => levelOf(groupForName(name)),
      netLevels: () => Object.fromEntries([...names].map(([name, group]) => [name, levelOf(group)])),
    };
  }

  return { memories, solve };
}

export function createCombinationalEvaluator(layout) {
  const { memories, solve } = compileCircuit(layout);
  const values = memories.map(() => 0);
  return (inputLevels) => solve(idleControls, values, inputLevels).netLevels();
}

export function createBench(layout) {
  const { memories, solve } = compileCircuit(layout);
  const pressCounter = memories.findIndex(({ id }) => id === 'L1-U3');
  const pauseCounter = memories.findIndex(({ id }) => id === 'L2-U1');
  if (pressCounter < 0 || pauseCounter < 0) throw new Error('Missing press or pause counter');

  let controls = idleControls;
  let values = memories.map(() => 0);
  let levels;

  function settle() {
    // A sampled flip-flop can change a counter's asynchronous clear on the same edge.
    for (let pass = 0; pass <= memories.length; pass++) {
      levels = solve(controls, values);
      const settled = memories.map(({ wirePin, force }, index) => (
        force((pin) => levels.readPin(wirePin(pin))) ?? values[index]
      ));
      if (settled.every((value, index) => value === values[index])) return;
      values = settled;
    }
    throw new Error('Asynchronous circuit did not settle');
  }

  function sample() {
    const { readNet } = levels;
    return {
      state: (readNet('Q2') << 2) | (readNet('Q1') << 1) | readNet('Q0'),
      press: values[pressCounter],
      pause: values[pauseCounter],
      pulse: readNet('PULSE'),
      x1: readNet('X1'),
      x0: readNet('X0'),
    };
  }

  function snapshot() {
    const nets = levels.netLevels();
    return { key: controls.key, ...sample(), ledN: nets.LED_N, ledC: nets.LED_C, nets };
  }

  function reset() {
    controls = { ...controls, reset: true };
    settle();
    controls = { ...controls, reset: false };
    settle();
    return snapshot();
  }

  function setKey(down) {
    controls = { ...controls, key: Boolean(down) };
    settle();
    return snapshot();
  }

  function setClock(high) {
    const clock = Boolean(high);
    if (clock === controls.clock) return snapshot();
    if (!clock) {
      controls = { ...controls, clock };
      settle();
      return snapshot();
    }

    const sampled = sample();
    const before = levels;
    controls = { ...controls, clock };
    const edge = solve(controls, values);
    values = memories.map(({ wirePin, clock, force, sample: capture }, index) => {
      const clockPin = wirePin(clock);
      if (before.readPin(clockPin) || !edge.readPin(clockPin)) return values[index];
      const read = (pin) => edge.readPin(wirePin(pin));
      return force(read) ?? capture(read, values[index]);
    });
    settle();
    return { ...snapshot(), sampled };
  }

  function tick() {
    if (controls.clock) {
      controls = { ...controls, clock: false };
      settle();
    }
    return setClock(true);
  }

  reset();
  return { setKey, setClock, reset, tick, snapshot };
}
