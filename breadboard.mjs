import { createBench } from './breadboard-logic.mjs';

const byId = (id) => document.getElementById(id);
const layers = {
  feed: 'ป้อนไฟและกราวด์', bridge: 'จัมเปอร์ราง', power: 'ไฟเลี้ยง IC', tie: 'ผูกขา',
  clock: 'Clock', panel: 'ปุ่มและ LED', stage1: 'จับเวลา', state: 'State / LED',
  bus: 'สายบัส', d0: 'D0', d1: 'D1', d2: 'D2',
};
const palette = {
  red: '#b5232b', black: '#293440', yellow: '#a36b00', orange: '#b94c1a',
  green: '#28724f', blue: '#205d9e', purple: '#70429e', cyan: '#137388',
  grey: '#687580', gray: '#687580', white: '#5e6873',
};
const layerOrder = Object.keys(layers);
const progressKey = 'lagus3-breadboard-wires-v1';
const svgNS = 'http://www.w3.org/2000/svg';

function init(layout) {
  const { boards, ics, wires, components, profile } = layout;
  const bench = createBench(layout);
  const boardButtons = byId('board-buttons');
  const layerSelect = byId('wire-layer');
  const wireMode = byId('wire-mode');
  const boardDrawing = byId('board-drawing');
  const wireRows = byId('wire-rows');
  const storage = readProgress();
  let board = boards[0];
  let selected = null;
  let viewer;
  let viewRequest = 0;
  let latest = bench.snapshot();
  let viewMode = '2d';
  let drawingSequence = 0;
  let visibleWires = null;

  const localWires = (entry) => wires
    .filter((wire) => [wire.from?.board, wire.to?.board].includes(entry.id))
    .sort((a, b) => layerOrder.indexOf(a.layer) - layerOrder.indexOf(b.layer) || a.id - b.id);
  const filteredWires = () => localWires(board).filter((wire) => !layerSelect.value || wire.layer === layerSelect.value);

  for (const entry of boards) {
    const button = node('button', entry.id, { type: 'button' });
    button.dataset.board = entry.id;
    button.addEventListener('click', () => {
      board = entry;
      selected = null;
      render();
    });
    boardButtons.append(button);
  }
  for (const layer of layerOrder.filter((name) => wires.some((wire) => wire.layer === name))) {
    layerSelect.append(node('option', layers[layer] ?? layer, { value: layer }));
  }
  layerSelect.addEventListener('change', () => {
    selected = null;
    render();
  });
  wireMode.addEventListener('change', render);
  byId('prev-wire').addEventListener('click', () => navigate(-1));
  byId('next-wire').addEventListener('click', () => navigate(1));
  byId('done-wire').addEventListener('click', () => {
    if (!selected) return;
    if (storage.has(selected)) storage.delete(selected);
    else storage.add(selected);
    try { localStorage.setItem(progressKey, JSON.stringify([...storage])); } catch { /* tab-only progress */ }
    render();
  });
  byId('search-form').addEventListener('submit', (event) => {
    event.preventDefault();
    const query = byId('wire-search').value.trim().toUpperCase();
    if (!query) return;
    const code = /^#?W(\d+)$/.exec(query);
    const match = code
      ? wires.find((wire) => String(wire.id) === code[1])
      : wires.find((wire) => wire.net.toUpperCase() === query)
        ?? wires.find((wire) => wire.net.toUpperCase().includes(query));
    if (!match) {
      displayMessage(`ไม่พบสาย ${query}`);
      return;
    }
    jump(match);
  });
  byId('show-2d').addEventListener('click', () => activateView('2d'));
  byId('show-3d').addEventListener('click', () => activateView('3d'));
  byId('orbit-left').addEventListener('click', () => viewer?.orbit(-0.32));
  byId('orbit-right').addEventListener('click', () => viewer?.orbit(0.32));
  byId('zoom-in').addEventListener('click', () => viewer?.zoom(1.2));
  byId('zoom-out').addEventListener('click', () => viewer?.zoom(1 / 1.2));
  byId('reset-view').addEventListener('click', () => viewer?.reset());
  byId('live-wire').addEventListener('change', update3d);
  byId('copy-arduino').addEventListener('click', async () => {
    try {
      await navigator.clipboard.writeText(byId('arduino-code').textContent.trim());
      byId('copy-status').textContent = 'คัดลอกแล้ว';
    } catch {
      byId('copy-status').textContent = 'เลือกและคัดลอกจากกล่องโค้ดได้';
    }
  });
  byId('print-kit').addEventListener('click', () => {
    buildPrint();
    window.print();
  });

  byId('cut-sheet').addEventListener('click', () => downloadCutSheet(wires));
  buildBOM();
  buildPrint();
  initBenchControls(bench, (snapshot, history) => {
    latest = snapshot;
    drawScope(history);
    update3d();
  });
  render();
  byId('planner').hidden = false;
  byId('load-status').hidden = true;

  function navigate(step) {
    const list = filteredWires();
    if (!list.length) return;
    const index = list.findIndex((wire) => wire.id === selected);
    selected = list[(Math.max(index, 0) + step + list.length) % list.length].id;
    render();
  }

  function jump(wire) {
    if (!localWires(board).includes(wire)) {
      const target = wire.from?.board ?? wire.to?.board;
      board = boards.find((entry) => entry.id === target) ?? board;
    }
    layerSelect.value = '';
    selected = wire.id;
    displayMessage('');
    render();
  }

  function displayMessage(message) {
    const status = byId('view-message');
    status.textContent = message;
    status.hidden = !message;
  }

  async function activateView(mode) {
    const request = ++viewRequest;
    viewMode = mode;
    byId('show-3d').setAttribute('aria-pressed', String(mode === '3d'));
    byId('show-2d').setAttribute('aria-pressed', String(mode === '2d'));
    byId('view-3d').hidden = mode !== '3d';
    byId('view-2d').hidden = mode !== '2d';
    displayMessage('');
    if (mode === '2d') return;
    try {
      if (!viewer) {
        displayMessage('กำลังโหลดภาพรวม 3D…');
        const { createViewer } = await import('./breadboard-3d.mjs');
        if (request !== viewRequest) return;
        viewer = createViewer(byId('view-3d'), layout, jump, wireColor);
      }
      displayMessage('');
      update3d();
    } catch {
      if (request === viewRequest) {
        activateView('2d');
        displayMessage('อุปกรณ์นี้เปิดภาพรวม 3D ไม่ได้ ให้ใช้ผัง 2D และตารางสายด้านล่าง');
      }
    }
  }

  function render() {
    for (const button of boardButtons.children) {
      button.setAttribute('aria-pressed', String(button.dataset.board === board.id));
    }
    const list = filteredWires();
    if (!list.some((wire) => wire.id === selected)) selected = list[0]?.id ?? null;
    const current = list.find((wire) => wire.id === selected);
    const selectedIndex = list.indexOf(current);
    const drawingWires = wireMode.value === 'single' ? list.filter((wire) => wire === current)
      : wireMode.value === 'upto' ? list.slice(0, selectedIndex + 1) : list;
    visibleWires = wireMode.value === 'all' ? null : new Set(drawingWires.map((wire) => wire.id));
    boardDrawing.replaceChildren(drawBoard(board, drawingWires, selected));
    byId('component-positions').replaceChildren(componentTable(board));
    const table = list.map((wire) => wireRow(wire, true));
    if (!table.length) {
      const row = node('tr');
      row.append(node('td', 'ไม่มีสายกลุ่มนี้บนบอร์ดที่เลือก', { colspan: '6' }));
      table.push(row);
    }
    wireRows.replaceChildren(...table);
    byId('selected-wire').textContent = current
      ? `${board.id} · W${current.id} · ${current.net} · ${pointLabel(current.from)} → ${pointLabel(current.to)} · สูง ${current.heightMm} มม.`
      : `${board.id} · ไม่มีสายที่เลือก`;
    byId('wire-progress').textContent = `เสียบแล้ว ${wires.filter((wire) => storage.has(wire.id)).length} / ${wires.length} เส้น`;
    byId('done-wire').disabled = !current;
    byId('done-wire').setAttribute('aria-pressed', String(storage.has(selected)));
    byId('done-wire').textContent = storage.has(selected) ? 'เสียบแล้ว ✓' : 'ทำเครื่องหมายว่าเสียบแล้ว';
    update3d();
  }

  function update3d() {
    if (!viewer || viewMode !== '3d') return;
    viewer.update({
      layer: layerSelect.value,
      selected,
      visibleWires,
      nets: byId('live-wire').checked ? latest.nets : null,
    });
  }

  function drawBoard(entry, list, active) {
    const margin = 11;
    const width = profile.boardWidthMm;
    const depth = profile.boardDepthMm;
    const svg = svgNode('svg', {
      viewBox: `${-width / 2 - margin} ${-depth / 2 - 6} ${width + margin * 2} ${depth + 12}`,
      role: 'img', 'aria-label': `ผังรูเสียบของบอร์ด ${entry.id}`,
    });
    svg.append(svgNode('rect', { x: -width / 2, y: -depth / 2, width, height: depth, rx: 1.5, fill: '#fdfcf7', stroke: '#637381', 'stroke-width': .3 }));
    svg.append(svgNode('rect', { x: -width / 2 + 3, y: -1.3, width: width - 6, height: 2.6, fill: '#d6dde1', rx: .65 }));
    for (const [row, z] of Object.entries(profile.rowZ)) {
      svg.append(svgNode('text', { x: -width / 2 + 1, y: z + .5, 'font-size': 1.7, fill: '#4c5a67' }, row));
      const rail = row.endsWith('+') || row.endsWith('-');
      if (rail) {
        svg.append(svgNode('path', { d: `M${-width / 2 + 6},${z + 1.05} H-1 M1,${z + 1.05} H${width / 2 - 6}`, fill: 'none', stroke: row.endsWith('+') ? '#c04d48' : '#4974a4', 'stroke-width': .62 }));
      }
      const columns = rail ? railColumns(profile, row)
        : Array.from({ length: profile.cols }, (_, index) => index + 1);
      for (const col of columns) {
        svg.append(svgNode('circle', { cx: colX(col, profile), cy: z, r: .43, fill: '#87939d' }));
      }
    }
    for (let col = 1; col <= profile.cols; col += col === 1 ? 4 : 5) {
      svg.append(svgNode('text', { x: colX(col, profile), y: -depth / 2 + 3, 'font-size': 1.55, 'text-anchor': 'middle', fill: '#4e5d6b' }, String(col)));
    }

    const clipId = 'board-clip-' + ++drawingSequence;
    const defs = svgNode('defs', {});
    const clip = svgNode('clipPath', { id: clipId });
    clip.append(svgNode('rect', { x: -width / 2 - 3, y: -depth / 2 - 2, width: width + 6, height: depth + 4 }));
    defs.append(clip);
    const routes = svgNode('g', { 'clip-path': 'url(#' + clipId + ')' });
    svg.append(defs, routes);
    for (const wire of [...list.filter((wire) => wire.id !== active), ...list.filter((wire) => wire.id === active)]) {
      const color = wireColor(wire);
      const points = wire.points.map(([x, , z]) => `${round(x - entry.x)},${round(z - entry.z)}`).join(' ');
      const route = svgNode('polyline', {
        points, fill: 'none', stroke: color, opacity: wire.id === active ? 1 : .33,
        'stroke-width': wire.id === active ? 0.95 : 0.44,
      });
      const group = svgNode('g', {});
      const routeTitle = svgNode('title', {}, `W${wire.id} · ${wire.net}`);
      route.append(routeTitle);
      group.append(route);
      routes.append(group);
      for (const end of [wire.from, wire.to]) {
        if (end?.board === entry.id) {
          svg.append(svgNode('circle', {
            cx: colX(end.col, profile), cy: profile.rowZ[end.row],
            r: wire.id === active ? 1.02 : .53, fill: color, stroke: '#ffffff', 'stroke-width': .22,
          }));
        }
      }
    }
    for (const ic of ics.filter((chip) => chip.board === entry.id)) {
      const start = colX(ic.col, profile);
      const chipWidth = (ic.pins / 2 - 1) * profile.pitchMm + 2.25;
      svg.append(svgNode('rect', { x: start - 1.125, y: -3.4, width: chipWidth, height: 6.8, rx: .6, fill: '#263848' }));
      svg.append(svgNode('circle', { cx: start - .57, cy: 0, r: .65, fill: '#96a8b8' }));
      svg.append(svgNode('text', { x: start - 1.125 + chipWidth / 2, y: .55, fill: '#fff', 'font-size': 1.55, 'text-anchor': 'middle' }, `${ic.id} ` + partName(ic)));
    }
    for (const component of components) {
      const contacts = (component.terminals ?? []).filter((end) => end.board === entry.id);
      if (!contacts.length) continue;
      const xs = contacts.map((end) => colX(end.col, profile));
      const zs = contacts.map((end) => profile.rowZ[end.row]);
      if (contacts.length === 2) {
        svg.append(svgNode('line', { x1: xs[0], x2: xs[1], y1: zs[0], y2: zs[1], stroke: '#356b68', 'stroke-width': .48, 'stroke-dasharray': '.8 .45' }));
      }
      const x = (Math.min(...xs) + Math.max(...xs)) / 2;
      const z = (Math.min(...zs) + Math.max(...zs)) / 2;
      const marker = svgNode('circle', { cx: x, cy: z, r: .94, fill: '#237369' });
      marker.append(svgNode('title', {}, `${component.id} ${component.value ?? ''}`));
      svg.append(marker);
    }
    return svg;
  }

  function wireRow(wire, interactive, reference = false) {
    const row = node('tr');
    row.classList.toggle('is-selected', interactive && wire.id === selected);
    row.classList.toggle('is-completed', interactive && storage.has(wire.id));
    const code = node('td');
    if (interactive) {
      const button = node('button', `W${wire.id}`, {
        type: 'button', class: 'wire-code', 'aria-pressed': String(wire.id === selected),
      });
      button.addEventListener('click', () => {
        selected = wire.id;
        render();
        wireRows.querySelector('[aria-pressed="true"]')?.focus({ preventScroll: true });
      });
      code.append(button);
    } else {
      code.textContent = `W${wire.id}`;
    }
    const net = node('td');
    const swatch = node('span', '', { class: 'net-color', 'aria-hidden': 'true' });
    swatch.style.background = wireColor(wire);
    net.append(swatch, wire.net);
    row.append(
      code, net,
      node('td', terminalText(wire.from, wire.fromLabel)),
      node('td', terminalText(wire.to, wire.toLabel)),
      node('td', reference ? '—' : `${(cutLength(wire) / 10).toFixed(1)} cm`, { class: 'length' }),
      node('td', reference ? `สายร่วม · ตัดตามรายการบอร์ด ${wireOwner(wire)}` : (wire.note ?? '')),
    );
    return row;
  }

  function buildPrint() {
    const target = byId('print-boards');
    if (target.childElementCount) return;
    const pages = boards.map((entry) => {
      const section = node('section', '', { class: 'print-board' });
      const list = localWires(entry);
      const table = node('table', '', { class: 'wiring-table' });
      const header = node('thead');
      const body = node('tbody');
      const headings = node('tr');
      headings.append(...['สาย · ' + entry.id, 'เน็ต', 'ต้นทาง', 'ปลายทาง', 'ยาวตัด', 'หมายเหตุ'].map((label) => node('th', label)));
      header.append(headings);
      body.append(...list.map((wire) => wireRow(wire, false, wireOwner(wire) !== entry.id)));
      table.append(header, body);
      section.append(
        node('h2', `บอร์ด ${entry.id} · ${list.length} เส้นที่เกี่ยวข้อง`),
        drawBoard(entry, list, null),
        componentTable(entry),
        table,
      );
      return section;
    });
    byId('print-count').textContent = `${wires.length} สาย · ${boards.length} บอร์ด · 24 IC · ตรวจรางไฟและตำแหน่งรูให้ตรงกับบอร์ดจริงก่อนจ่ายไฟ`;
    const instructions = document.querySelector('.bring-up ol').cloneNode(true);
    const title = node('h2', 'ลำดับตรวจบนโต๊ะ');
    target.before(title, instructions);
    target.append(...pages);
  }

  function componentTable(entry) {
    const contacts = components.filter((item) => item.terminals?.some((end) => end.board === entry.id));
    const list = node('ul', '', { class: 'component-list' });
    for (const item of contacts) {
      const pins = item.terminals
        .map((end) => `${end.lead ? end.lead + ' ' : ''}${end.net} @ ${pointLabel(end)}`)
        .join(' · ');
      list.append(node('li', `${item.id} ${item.value ?? ''} · ${pins}`));
    }
    return list;
  }

  function buildBOM() {
    const groups = new Map();
    for (const chip of ics) {
      const part = partName(chip);
      if (!groups.has(part)) groups.set(part, { reused: 0, buy: 0, locations: [] });
      const group = groups.get(part);
      group[chip.reused ? 'reused' : 'buy']++;
      group.locations.push(chip.id);
    }
    for (const [part, entry] of [...groups].sort(([a], [b]) => a.localeCompare(b))) {
      const row = node('tr');
      row.append(...[part, entry.reused, entry.buy, entry.locations.join(', ')].map((value) => node('td', String(value))));
      byId('bom-rows').append(row);
      byId('print-bom').append(node('li', part + ' · ใช้ของเดิม ' + entry.reused + ' · ซื้อเพิ่ม ' + entry.buy));
    }
    const parts = new Map();
    for (const item of components) {
      const key = item.value || item.kind;
      parts.set(key, (parts.get(key) ?? 0) + 1);
    }
    const partsList = byId('parts-list');
    const lengths = wires.reduce((sum, wire) => sum + cutLength(wire), 0);
    partsList.append(
      node('li', `Breadboard 830 รู ${boards.length} แผ่น, Arduino Uno/Nano 5 V, แหล่งจ่าย 5 V`),
      node('li', `สาย ${wires.length} เส้น · ความยาวตัดรวมตามแบบ ${(lengths / 1000).toFixed(1)} เมตร`),
      node('li', `ผังนี้เผื่อเส้นผ่านศูนย์กลางสายพร้อมฉนวนไม่เกิน ${profile.wireOuterDiameterMm} มม. วัดสายและรางของจริงก่อนตัด`),
      ...[...parts].map(([value, count]) => node('li', `${value} × ${count}`)),
    );
  }
}

const wireOwner = (wire) => wire.from?.board ?? wire.to?.board;

function cutLength(wire) {
  return wire.cutLengthMm ?? wire.lengthMm + 10;
}

function downloadCutSheet(wires) {
  const lines = [['รหัส', 'เน็ต', 'กลุ่ม', 'รูต้นทาง', 'รูปลายทาง', 'ความยาวตัด (มม.)', 'ความสูงเดินสาย (มม.)', 'หมายเหตุ']];
  for (const wire of wires) {
    lines.push([
      'W' + wire.id, wire.net, layers[wire.layer] ?? wire.layer,
      terminalText(wire.from, wire.fromLabel), terminalText(wire.to, wire.toLabel),
      cutLength(wire), wire.heightMm, wire.note ?? '',
    ]);
  }
  const quote = (cell) => '"' + String(cell).replaceAll('"', '""') + '"';
  const file = new Blob(['\uFEFF', lines.map((line) => line.map(quote).join(',')).join('\r\n')], {
    type: 'text/csv;charset=utf-8',
  });
  const link = node('a', '', { href: URL.createObjectURL(file), download: 'LAGUS3-cut-list.csv' });
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 1000);
}

function readProgress() {
  try {
    const stored = JSON.parse(localStorage.getItem(progressKey) || '[]');
    return new Set(Array.isArray(stored) ? stored : []);
  } catch { return new Set(); }
}

function node(tag, text = '', attributes = {}) {
  const element = document.createElement(tag);
  element.textContent = text;
  for (const [key, value] of Object.entries(attributes)) element.setAttribute(key, value);
  return element;
}

function svgNode(tag, attributes, text = null) {
  const element = document.createElementNS(svgNS, tag);
  for (const [key, value] of Object.entries(attributes)) element.setAttribute(key, value);
  if (text !== null) element.textContent = text;
  return element;
}

function railColumns(profile, row) {
  return Array.isArray(profile.railCols) ? profile.railCols : profile.railCols[row];
}

const colX = (col, profile) => (col - (profile.cols + 1) / 2) * profile.pitchMm;
const round = (value) => Number(value.toFixed(2));
const partName = (chip) => chip.type ? chip.part : `${chip.fam}${chip.part.slice(2)}`;
const pointLabel = (end) => end?.board ? `${end.board} ${end.row}${end.col}` : (end?.external ?? '—');
const terminalText = (end, label) => label ? `${pointLabel(end)} · ${label}` : pointLabel(end);

function wireColor(wire) {
  return palette[wire.color] ?? (wire.color?.startsWith('#') ? wire.color : '#526678');
}

function initBenchControls(bench, onUpdate) {
  const key = byId('bench-key');
  const clockButton = byId('bench-clock');
  let high = false;
  let clock = null;
  let playback = [];
  let playbackDown = false;
  let pointerId = null;
  let spaceDown = false;
  let history = [];

  function draw(snapshot = bench.snapshot(), remember = false) {
    if (remember) {
      const time = performance.now();
      const recent = history.findIndex((point) => point.time >= time - 5000);
      history = [...history.slice(Math.max(0, recent - 1)), { time, snapshot }].slice(-256);
    }
    key.setAttribute('aria-pressed', String(Boolean(snapshot.key)));
    const stats = [
      ['CLK', high ? 1 : 0], ['PRESS', snapshot.press], ['PAUSE', snapshot.pause],
      ['X1X0', `${snapshot.x1}${snapshot.x0}`], ['STATE', `S${snapshot.state}`],
      ['LED_N', snapshot.ledN], ['LED_C', snapshot.ledC],
    ];
    byId('bench-readout').replaceChildren(...stats.map(([name, value]) =>
      node('span', `${name} ${value}`, { class: name.startsWith('LED_') && value ? 'is-on' : '' }),
    ));
    onUpdate(snapshot, history);
  }

  function clearPlayback() {
    for (const timer of playback) clearTimeout(timer);
    playback = [];
    playbackDown = false;
  }

  function updateKey() {
    draw(bench.setKey(playbackDown || spaceDown || pointerId !== null), true);
  }

  function playbackKey(down) {
    playbackDown = down;
    updateKey();
  }

  function startClock() {
    if (clock !== null) return;
    clockButton.textContent = 'หยุด Clock';
    clockButton.setAttribute('aria-pressed', 'true');
    clock = setInterval(() => {
      high = !high;
      const sample = high ? bench.tick() : bench.setClock(false);
      draw(sample, true);
    }, 125);
  }

  function stopClock() {
    clearInterval(clock);
    clock = null;
    clockButton.textContent = 'เริ่ม Clock';
    clockButton.setAttribute('aria-pressed', 'false');
    high = false;
    draw(bench.setClock(false), true);
  }

  function play(pattern) {
    clearPlayback();
    updateKey();
    startClock();
    let offset = 60;
    for (const symbol of pattern) {
      playback.push(setTimeout(() => playbackKey(true), offset));
      offset += symbol === '-' ? 1200 : 410;
      playback.push(setTimeout(() => playbackKey(false), offset));
      offset += 475;
    }
  }

  key.addEventListener('pointerdown', (event) => {
    if (event.button !== 0 || pointerId !== null) return;
    clearPlayback();
    startClock();
    pointerId = event.pointerId;
    key.setPointerCapture(pointerId);
    updateKey();
  });
  for (const name of ['pointerup', 'pointercancel', 'lostpointercapture']) {
    key.addEventListener(name, (event) => {
      if (event.pointerId !== pointerId) return;
      pointerId = null;
      updateKey();
    });
  }
  key.addEventListener('blur', () => {
    if (!spaceDown) return;
    spaceDown = false;
    updateKey();
  });
  key.addEventListener('keydown', (event) => {
    if (event.code !== 'Space') return;
    event.preventDefault();
    if (!event.repeat) {
      clearPlayback();
      startClock();
      spaceDown = true;
      updateKey();
    }
  });
  key.addEventListener('keyup', (event) => {
    if (event.code !== 'Space') return;
    event.preventDefault();
    spaceDown = false;
    updateKey();
  });
  clockButton.addEventListener('click', () => {
    if (clock === null) startClock();
    else {
      clearPlayback();
      updateKey();
      stopClock();
    }
  });
  byId('bench-reset').addEventListener('click', () => {
    clearPlayback();
    updateKey();
    draw(bench.reset(), true);
  });
  byId('play-n').addEventListener('click', () => play('-.'));
  byId('play-c').addEventListener('click', () => play('-.-.'));
  byId('play-e').addEventListener('click', () => play('.'));
  draw(bench.snapshot(), true);
}

function drawScope(history) {
  const canvas = byId('scope');
  const ctx = canvas.getContext('2d');
  const channels = [
    ['CLK', (snap) => snap.nets.CLK_4HZ], ['Morse', (snap) => snap.key],
    ['PULSE', (snap) => snap.pulse], ['X1', (snap) => snap.x1], ['X0', (snap) => snap.x0],
    ['LED_N', (snap) => snap.ledN], ['LED_C', (snap) => snap.ledC],
  ];
  const end = history.at(-1)?.time ?? 0;
  const start = end - 5000;
  const left = 92;
  const right = canvas.width - 10;
  ctx.fillStyle = '#102a43';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.font = '15px monospace';
  ctx.lineWidth = 2;
  for (const [index, [label, get]] of channels.entries()) {
    const low = 32 + index * 34;
    ctx.fillStyle = '#d5e4f1';
    ctx.fillText(label, 12, low - 4);
    ctx.strokeStyle = '#355675';
    ctx.beginPath();
    ctx.moveTo(92, low);
    ctx.lineTo(canvas.width - 10, low);
    ctx.stroke();
    ctx.strokeStyle = ['#f9ca5c', '#8cd8ff', '#f0a572', '#b9d6ff', '#b9d6ff', '#8fe3af', '#8edbfa'][index];
    ctx.beginPath();
    for (const [index, point] of history.entries()) {
      const x = left + Math.max(0, (point.time - start) / 5000) * (right - left);
      const y = low - (get(point.snapshot) ? 19 : 0);
      if (index === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
      const nextTime = history[index + 1]?.time ?? end;
      const nextX = left + Math.max(0, (nextTime - start) / 5000) * (right - left);
      ctx.lineTo(nextX, y);
    }
    ctx.stroke();
  }
}

const layoutResponse = await fetch('./breadboard-layout.json').catch(() => null);
if (!layoutResponse?.ok) {
  byId('load-status').textContent = 'เปิดข้อมูลผังไม่ได้ ให้รีโหลดหน้าหรือเปิดผ่านเว็บไซต์ LAGUS3';
} else {
  try {
    init(await layoutResponse.json());
  } catch (error) {
    console.error(error);
    byId('load-status').textContent = 'ข้อมูลผังเปิดไม่สำเร็จ ให้รีโหลดหน้าอีกครั้ง';
  }
}
