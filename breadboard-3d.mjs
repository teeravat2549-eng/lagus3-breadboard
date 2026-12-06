import * as THREE from 'https://cdn.jsdelivr.net/npm/three@0.160.0/build/three.module.js';

export function createViewer(container, layout, onWire, colorFor) {
  const scene = new THREE.Scene();
  scene.background = new THREE.Color('#153048');
  scene.add(new THREE.HemisphereLight(0xffffff, 0x547188, 2.6));
  const lamp = new THREE.DirectionalLight(0xffffff, 2);
  lamp.position.set(-200, 400, 100);
  scene.add(lamp);
  const renderer = new THREE.WebGLRenderer({ antialias: true });
  renderer.setPixelRatio(Math.min(devicePixelRatio, 1.75));
  renderer.domElement.setAttribute('aria-label', 'ผัง Breadboard 3D ลากเพื่อหมุนและแตะสายเพื่อเลือก');
  container.append(renderer.domElement);

  const camera = new THREE.OrthographicCamera();
  const target = new THREE.Vector3(-9, 0, 0);
  let azimuth = -.38;
  let elevation = .95;
  let scale = 1;
  const wires = new Map();
  const body = new THREE.MeshStandardMaterial({ color: '#f6f2dd' });
  const hole = new THREE.MeshBasicMaterial({ color: '#60737b' });
  const chipBody = new THREE.MeshStandardMaterial({ color: '#192737' });
  const selectedMaterial = new THREE.MeshStandardMaterial({ color: '#ffd45b', emissive: '#6a4320' });
  const highMaterial = new THREE.MeshStandardMaterial({ color: '#52e497', emissive: '#205c3e' });
  const lowMaterial = new THREE.MeshStandardMaterial({ color: '#8191a4', transparent: true, opacity: .26 });
  const materialCache = new Map();

  const { profile, boards, ics, components } = layout;
  const boardMap = new Map(boards.map((board) => [board.id, board]));
  const columnX = (col) => (col - (profile.cols + 1) / 2) * profile.pitchMm;

  function box(x, y, z, width, height, depth, material) {
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(width, height, depth), material);
    mesh.position.set(x, y, z);
    scene.add(mesh);
    return mesh;
  }

  function tag(label, x, y, z, fontSize = 34) {
    const canvas = document.createElement('canvas');
    canvas.width = 256;
    canvas.height = 64;
    const context = canvas.getContext('2d');
    context.fillStyle = '#1a303f';
    context.fillRect(0, 0, 256, 64);
    context.fillStyle = '#e8f0f7';
    context.textAlign = 'center';
    context.textBaseline = 'middle';
    context.font = '600 ' + fontSize + 'px monospace';
    context.fillText(label, 128, 32);
    const texture = new THREE.CanvasTexture(canvas);
    texture.colorSpace = THREE.SRGBColorSpace;
    const mesh = new THREE.Mesh(new THREE.PlaneGeometry(20, 5), new THREE.MeshBasicMaterial({ map: texture, side: THREE.DoubleSide }));
    mesh.rotation.x = -Math.PI / 2;
    mesh.position.set(x, y, z);
    scene.add(mesh);
  }

  for (const entry of boards) {
    box(entry.x, -3.5, entry.z, profile.boardWidthMm, 7, profile.boardDepthMm, body);
    box(entry.x, .08, entry.z, profile.boardWidthMm - 5, .14, 2.45,
      new THREE.MeshBasicMaterial({ color: '#b3c0bd' }));
    const holes = [];
    for (const [row, z] of Object.entries(profile.rowZ)) {
      const rail = row.endsWith('+') || row.endsWith('-');
      const columns = rail
        ? (Array.isArray(profile.railCols) ? profile.railCols : profile.railCols[row])
        : Array.from({ length: profile.cols }, (_, index) => index + 1);
      if (rail) {
        const stripe = new THREE.MeshBasicMaterial({ color: row.endsWith('+') ? '#b5232b' : '#205d9e' });
        box(entry.x - 41, .065, entry.z + z + .9, 78, .13, .62, stripe);
        box(entry.x + 41, .065, entry.z + z + .9, 78, .13, .62, stripe);
      }
      for (const col of columns) holes.push([entry.x + columnX(col), entry.z + z]);
    }
    const dots = new THREE.InstancedMesh(new THREE.CircleGeometry(.48, 5).rotateX(-Math.PI / 2), hole, holes.length);
    const marker = new THREE.Matrix4();
    for (const [index, [x, z]] of holes.entries()) dots.setMatrixAt(index, marker.makeTranslation(x, .16, z));
    scene.add(dots);
    tag(entry.id, entry.x - profile.boardWidthMm / 2 + 12, .22, entry.z - 17, 42);
  }

  for (const chip of ics) {
    const board = boardMap.get(chip.board);
    const width = ((chip.pins / 2) - 1) * profile.pitchMm + 2.1;
    const x = board.x + columnX(chip.col) - 1.05 + width / 2;
    box(x, 2.4, board.z, width, 4.6, 7.15, chipBody);
    tag(chip.id, x, 4.75, board.z);
  }
  const leadMaterial = new THREE.MeshStandardMaterial({ color: '#a9bac6', metalness: .4 });
  const leadCylinder = new THREE.CylinderGeometry(.25, .25, 1, 5);
  const leadUp = new THREE.Vector3(0, 1, 0);
  for (const component of components) {
    if (!component.body) continue;
    const { center, size } = component.body;
    const color = component.kind === 'led' ? '#38a968'
      : component.kind === 'resistor' ? '#aa7e50' : '#46798d';
    box(...center, ...size, new THREE.MeshStandardMaterial({ color }));
    for (const terminal of component.terminals) {
      const points = terminal.points?.map((point) => new THREE.Vector3(...point)) ?? [];
      for (let index = 1; index < points.length; index++) {
        const start = points[index - 1];
        const end = points[index];
        const delta = end.clone().sub(start);
        if (delta.lengthSq() < .0001) continue;
        const lead = new THREE.Mesh(leadCylinder, leadMaterial);
        lead.position.copy(start).add(end).multiplyScalar(.5);
        lead.scale.y = delta.length();
        lead.quaternion.setFromUnitVectors(leadUp, delta.normalize());
        scene.add(lead);
      }
    }
  }
  for (const terminal of layout.externalTerminals ?? []) {
    box(terminal.x, -.4, terminal.z, 2.1, .8, 2.1, leadMaterial);
    tag(terminal.id.replace('UNO_', ''), terminal.x - 11, .25, terminal.z, 30);
  }

  const cylinder = new THREE.CylinderGeometry(profile.wireOuterDiameterMm / 2, profile.wireOuterDiameterMm / 2, 1, 7);
  const elbow = new THREE.SphereGeometry(profile.wireOuterDiameterMm / 2, 6, 4);
  const up = new THREE.Vector3(0, 1, 0);
  for (const wire of layout.wires) {
    const color = colorFor(wire);
    if (!materialCache.has(color)) materialCache.set(color, new THREE.MeshStandardMaterial({ color }));
    const material = materialCache.get(color);
    const group = new THREE.Group();
    const points = wire.points.map((point) => new THREE.Vector3(...point));
    for (let index = 1; index < points.length; index++) {
      const start = points[index - 1];
      const end = points[index];
      const delta = end.clone().sub(start);
      if (delta.lengthSq() < .0001) continue;
      const segment = new THREE.Mesh(cylinder, material);
      segment.position.copy(start).add(end).multiplyScalar(.5);
      segment.scale.y = delta.length();
      segment.quaternion.setFromUnitVectors(up, delta.normalize());
      segment.userData.wire = wire;
      group.add(segment);
      if (index < points.length - 1) {
        const corner = new THREE.Mesh(elbow, material);
        corner.position.copy(end);
        corner.userData.wire = wire;
        group.add(corner);
      }
    }
    scene.add(group);
    wires.set(wire.id, { group, material, wire });
  }

  function draw() {
    const canvas = renderer.domElement;
    if (!container.clientWidth || !canvas.clientHeight) return;
    const width = container.clientWidth;
    const height = canvas.clientHeight;
    const targetWidth = Math.floor(width * renderer.getPixelRatio());
    const targetHeight = Math.floor(height * renderer.getPixelRatio());
    if (canvas.width !== targetWidth || canvas.height !== targetHeight) renderer.setSize(width, height, false);
    const aspect = width / height;
    const visibleWidth = Math.max(430, 310 * aspect) / scale;
    camera.left = -visibleWidth / 2;
    camera.right = visibleWidth / 2;
    camera.top = visibleWidth / aspect / 2;
    camera.bottom = -camera.top;
    camera.near = .5;
    camera.far = 1500;
    camera.position.set(
      target.x + 480 * Math.cos(elevation) * Math.sin(azimuth),
      480 * Math.sin(elevation),
      target.z + 480 * Math.cos(elevation) * Math.cos(azimuth),
    );
    camera.lookAt(target);
    camera.updateProjectionMatrix();
    renderer.render(scene, camera);
  }

  const raycaster = new THREE.Raycaster();
  let pointer = null;
  renderer.domElement.addEventListener('pointerdown', (event) => {
    if (event.button !== 0) return;
    pointer = { x: event.clientX, y: event.clientY, travel: 0 };
    renderer.domElement.setPointerCapture(event.pointerId);
  });
  renderer.domElement.addEventListener('pointermove', (event) => {
    if (!pointer) return;
    const dx = event.clientX - pointer.x;
    const dy = event.clientY - pointer.y;
    pointer = { x: event.clientX, y: event.clientY, travel: pointer.travel + Math.abs(dx) + Math.abs(dy) };
    azimuth -= dx * .009;
    elevation = THREE.MathUtils.clamp(elevation + dy * .007, .23, 1.53);
    draw();
  });
  renderer.domElement.addEventListener('pointerup', (event) => {
    if (pointer && pointer.travel < 5) {
      const rect = renderer.domElement.getBoundingClientRect();
      const position = new THREE.Vector2(
        (event.clientX - rect.left) / rect.width * 2 - 1,
        -(event.clientY - rect.top) / rect.height * 2 + 1,
      );
      raycaster.setFromCamera(position, camera);
      const candidates = [...wires.values()].filter(({ group }) => group.visible).map(({ group }) => group);
      const first = raycaster.intersectObjects(candidates, true)[0];
      if (first) onWire(first.object.userData.wire);
    }
    pointer = null;
  });
  renderer.domElement.addEventListener('pointercancel', () => { pointer = null; });
  renderer.domElement.addEventListener('wheel', (event) => {
    event.preventDefault();
    zoom(event.deltaY < 0 ? 1.12 : 1 / 1.12);
  }, { passive: false });
  new ResizeObserver(draw).observe(container);

  function zoom(factor) {
    scale = THREE.MathUtils.clamp(scale * factor, .65, 4);
    draw();
  }

  return {
    orbit(delta) { azimuth += delta; draw(); },
    zoom,
    reset() { azimuth = -.38; elevation = .95; scale = 1; draw(); },
    update({ layer, selected, nets, visibleWires }) {
      for (const { group, material, wire } of wires.values()) {
        group.visible = (!layer || wire.layer === layer) && (!visibleWires || visibleWires.has(wire.id));
        const live = nets?.[wire.net];
        const appearance = selected === wire.id ? selectedMaterial
          : live === 1 ? highMaterial : live === 0 ? lowMaterial : material;
        for (const mesh of group.children) mesh.material = appearance;
      }
      draw();
    },
  };
}
