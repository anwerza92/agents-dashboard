import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { CSS2DRenderer, CSS2DObject } from 'three/addons/renderers/CSS2DRenderer.js';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { Robot, STATUS } from './robot.js';

const GAP = 3;
const DESK_STEP = 3;
const ROW_GAP = 2.9;
const DOCK_STEP = 1.3;

const roomCols = (n) => Math.min(3, Math.max(1, n));
const roomWidth = (n) => roomCols(n) * DESK_STEP + 4.6;
const roomDepth = (n) => Math.max(6.5, 3.6 + Math.max(1, Math.ceil(n / 3)) * ROW_GAP);

const SCREEN_INTENSITY = { working: 1.5, waiting: 0.9, blocked: 0.8, error: 1.3, done: 0.06, idle: 0.04 };

const codeTexture = (() => {
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 256;
  const g = c.getContext('2d');
  g.fillStyle = '#0b1220';
  g.fillRect(0, 0, 256, 256);
  const colors = ['#ffffff', '#9fd2ff', '#ffffff', '#c4b5fd', '#ffffff', '#86efac'];
  for (let y = 10; y < 256; y += 13) {
    let x = 12 + (Math.floor(y / 13) % 4) * 14;
    while (x < 230 && Math.random() > 0.15) {
      const w = 12 + Math.random() * 46;
      g.fillStyle = colors[Math.floor(Math.random() * colors.length)];
      g.globalAlpha = 0.55 + Math.random() * 0.45;
      g.fillRect(x, y, Math.min(w, 244 - x), 6);
      x += w + 8;
    }
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  return t;
})();

const GEO = {
  deskTop: new RoundedBoxGeometry(1.75, 0.08, 0.86, 2, 0.03),
  deskLeg: new THREE.BoxGeometry(0.06, 0.72, 0.74),
  laptopBase: new RoundedBoxGeometry(0.56, 0.025, 0.38, 2, 0.01),
  laptopLid: new RoundedBoxGeometry(0.56, 0.36, 0.02, 2, 0.008),
  laptopScreen: new THREE.PlaneGeometry(0.5, 0.31),
  mug: new THREE.CylinderGeometry(0.055, 0.05, 0.12, 16),
  pad: new THREE.CylinderGeometry(0.46, 0.5, 0.06, 32),
  padRing: new THREE.TorusGeometry(0.4, 0.025, 8, 40),
  pot: new THREE.CylinderGeometry(0.28, 0.22, 0.46, 18),
  leaf: new THREE.IcosahedronGeometry(0.42, 1),
  board: new RoundedBoxGeometry(0.08, 1.15, 2.4, 2, 0.03),
  boardFace: new THREE.PlaneGeometry(2.25, 1.0),
};

const MAT = {
  wood: new THREE.MeshStandardMaterial({ color: '#dcc19b', roughness: 0.7 }),
  leg: new THREE.MeshStandardMaterial({ color: '#64748b', roughness: 0.5, metalness: 0.3 }),
  laptop: new THREE.MeshStandardMaterial({ color: '#cfd6df', roughness: 0.35, metalness: 0.5 }),
  wall: new THREE.MeshStandardMaterial({ color: '#fbfaf7', roughness: 0.9 }),
  pad: new THREE.MeshStandardMaterial({ color: '#334155', roughness: 0.4, metalness: 0.3 }),
  padRing: new THREE.MeshStandardMaterial({ color: '#22c55e', emissive: '#22c55e', emissiveIntensity: 0.9 }),
  pot: new THREE.MeshStandardMaterial({ color: '#c2703d', roughness: 0.8 }),
  leaf: new THREE.MeshStandardMaterial({ color: '#4d9a5b', roughness: 0.8, flatShading: true }),
  leaf2: new THREE.MeshStandardMaterial({ color: '#6bb36f', roughness: 0.8, flatShading: true }),
  board: new THREE.MeshStandardMaterial({ color: '#94a3b8', roughness: 0.5 }),
  window: new THREE.MeshStandardMaterial({ color: '#cfe8ff', emissive: '#bfe0ff', emissiveIntensity: 0.35, roughness: 0.1 }),
};

const boardTexture = (() => {
  const c = document.createElement('canvas');
  c.width = 512;
  c.height = 228;
  const g = c.getContext('2d');
  g.fillStyle = '#ffffff';
  g.fillRect(0, 0, 512, 228);
  const notes = ['#fde68a', '#bfdbfe', '#fbcfe8', '#bbf7d0', '#fde68a', '#ddd6fe'];
  notes.forEach((col, i) => {
    g.fillStyle = col;
    g.fillRect(24 + (i % 3) * 80, 24 + Math.floor(i / 3) * 90, 64, 64);
  });
  g.strokeStyle = '#3b82f6';
  g.lineWidth = 5;
  g.beginPath();
  g.moveTo(290, 170);
  g.lineTo(340, 110);
  g.lineTo(390, 140);
  g.lineTo(470, 50);
  g.stroke();
  g.strokeStyle = '#94a3b8';
  g.lineWidth = 3;
  g.strokeRect(280, 30, 200, 160);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
})();

function hashHue(s) {
  let h = 7;
  for (let i = 0; i < s.length; i++) h = (h * 33 + s.charCodeAt(i)) >>> 0;
  return h % 360;
}

class Room {
  constructor(project, office) {
    this.key = project.key;
    this.office = office;
    this.group = new THREE.Group();
    this.target = new THREE.Vector3();
    this.robots = new Map();
    this.desks = [];
    this.depth = 0;
    this.width = 0;
    this.fresh = true;
    this.deskCount = -1;
    this.hue = hashHue(project.name);
    this.furniture = new THREE.Group();
    this.group.add(this.furniture);
    this.owned = [];

    this.signEl = document.createElement('button');
    this.signEl.type = 'button';
    this.signEl.className = 'room-sign';
    this.signEl.addEventListener('click', (e) => {
      e.stopPropagation();
      office.focusRoom(this.key);
    });
    this.sign = new CSS2DObject(this.signEl);
    this.group.add(this.sign);
  }

  #own(x) {
    this.owned.push(x);
    return x;
  }

  build(n) {
    if (n === this.deskCount) return;
    this.deskCount = n;
    for (const x of this.owned) x.dispose();
    this.owned = [];
    this.group.remove(this.furniture);
    this.furniture = new THREE.Group();
    this.group.add(this.furniture);
    this.desks = [];

    const W = (this.width = roomWidth(n));
    const D = (this.depth = roomDepth(n));
    const f = this.furniture;
    const mesh = (geo, mat, x, y, z, cast = true) => {
      const m = new THREE.Mesh(geo, mat);
      m.position.set(x, y, z);
      m.castShadow = cast;
      m.receiveShadow = true;
      f.add(m);
      return m;
    };

    const floorMat = this.#own(new THREE.MeshStandardMaterial({ color: new THREE.Color().setHSL(this.hue / 360, 0.32, 0.86), roughness: 0.85 }));
    const floor = mesh(this.#own(new RoundedBoxGeometry(W, 0.24, D, 3, 0.1)), floorMat, 0, -0.12, 0, false);
    floor.userData.roomKey = this.key;
    this.floor = floor;
    const rugMat = this.#own(new THREE.MeshStandardMaterial({ color: new THREE.Color().setHSL(this.hue / 360, 0.28, 0.8), roughness: 1 }));
    mesh(this.#own(new RoundedBoxGeometry(W - 3.4, 0.02, D - 2, 2, 0.01)), rugMat, -0.3, 0.01, 0.2, false);

    const wallH = 1.5;
    mesh(this.#own(new THREE.BoxGeometry(W, wallH, 0.2)), MAT.wall, 0, wallH / 2, -D / 2 + 0.1);
    mesh(this.#own(new THREE.BoxGeometry(0.2, wallH, D)), MAT.wall, -W / 2 + 0.1, wallH / 2, 0);
    const trimMat = this.#own(new THREE.MeshStandardMaterial({ color: new THREE.Color().setHSL(this.hue / 360, 0.45, 0.62), roughness: 0.6 }));
    mesh(this.#own(new THREE.BoxGeometry(W, 0.08, 0.24)), trimMat, 0, wallH, -D / 2 + 0.1);
    mesh(this.#own(new THREE.BoxGeometry(0.24, 0.08, D)), trimMat, -W / 2 + 0.1, wallH, 0);
    const panes = Math.max(1, Math.floor(W / 3.8));
    const paneGeo = this.#own(new THREE.BoxGeometry(2.4, 0.5, 0.04));
    for (let i = 0; i < panes; i++) mesh(paneGeo, MAT.window, -W / 2 + ((i + 0.5) * W) / panes, 0.95, -D / 2 + 0.22, false);

    const board = mesh(GEO.board, MAT.board, -W / 2 + 0.25, 1.0, -0.4);
    board.castShadow = false;
    const face = new THREE.Mesh(GEO.boardFace, this.#own(new THREE.MeshStandardMaterial({ map: boardTexture, roughness: 0.6 })));
    face.position.set(-W / 2 + 0.3, 1.0, -0.4);
    face.rotation.y = Math.PI / 2;
    f.add(face);

    const plant = (x, z, s = 1) => {
      mesh(GEO.pot, MAT.pot, x, 0.23 * s, z).scale.setScalar(s);
      const a = mesh(GEO.leaf, MAT.leaf, x, 0.75 * s, z);
      a.scale.setScalar(s);
      const b = mesh(GEO.leaf, MAT.leaf2, x + 0.15 * s, 1.05 * s, z - 0.1 * s);
      b.scale.setScalar(0.7 * s);
    };
    plant(-W / 2 + 0.7, D / 2 - 0.8, 1);
    plant(W / 2 - 0.6, -D / 2 + 0.7, 0.85);

    for (let i = 0; i < n; i++) {
      const s = this.deskSpot(i);
      const g = new THREE.Group();
      g.position.set(s.x, 0, s.z + 0.72);
      f.add(g);
      const add = (geo, mat, x, y, z) => {
        const m = new THREE.Mesh(geo, mat);
        m.position.set(x, y, z);
        m.castShadow = true;
        m.receiveShadow = true;
        g.add(m);
        return m;
      };
      add(GEO.deskTop, MAT.wood, 0, 0.76, 0);
      add(GEO.deskLeg, MAT.leg, -0.78, 0.36, 0);
      add(GEO.deskLeg, MAT.leg, 0.78, 0.36, 0);
      add(GEO.laptopBase, MAT.laptop, 0, 0.815, -0.05);
      const hinge = new THREE.Group();
      hinge.position.set(0, 0.83, 0.14);
      hinge.rotation.x = 0.28;
      g.add(hinge);
      const lid = new THREE.Mesh(GEO.laptopLid, MAT.laptop);
      lid.position.y = 0.18;
      lid.castShadow = true;
      hinge.add(lid);
      const screenMat = this.#own(new THREE.MeshStandardMaterial({ color: '#000000', emissive: '#ffffff', emissiveMap: codeTexture, emissiveIntensity: 1 }));
      const screen = new THREE.Mesh(GEO.laptopScreen, screenMat);
      screen.position.set(0, 0.18, -0.012);
      screen.rotation.y = Math.PI;
      hinge.add(screen);
      const logoMat = this.#own(new THREE.MeshStandardMaterial({ color: '#ffffff', emissive: '#3b82f6', emissiveIntensity: 1 }));
      const logo = new THREE.Mesh(this.#own(new THREE.CircleGeometry(0.045, 20)), logoMat);
      logo.position.set(0, 0.18, 0.012);
      hinge.add(logo);
      const mugMat = this.#own(new THREE.MeshStandardMaterial({ color: new THREE.Color().setHSL(((this.hue + i * 67) % 360) / 360, 0.5, 0.6), roughness: 0.5 }));
      add(GEO.mug, mugMat, 0.62, 0.86, -0.15);
      this.desks.push({ screenMat, logoMat });
    }

    for (let j = 0; j < n; j++) {
      const s = this.dockSpot(j);
      mesh(GEO.pad, MAT.pad, s.x, 0.03, s.z, false);
      const r = mesh(GEO.padRing, MAT.padRing, s.x, 0.065, s.z, false);
      r.rotation.x = -Math.PI / 2;
    }

    this.sign.position.set(0, 0.05, D / 2 + 0.45);
  }

  deskSpot(i) {
    const W = roomWidth(this.deskCount);
    const D = roomDepth(this.deskCount);
    return { x: -W / 2 + 3 + (i % 3) * DESK_STEP, z: -D / 2 + 2 + Math.floor(i / 3) * ROW_GAP, yaw: 0 };
  }

  dockSpot(j) {
    const W = roomWidth(this.deskCount);
    const D = roomDepth(this.deskCount);
    const cap = Math.max(1, Math.floor((D - 2) / DOCK_STEP));
    const col = Math.floor(j / cap);
    return { x: W / 2 - 1.05 - col * 1.15, z: -D / 2 + 1.75 + (j % cap) * DOCK_STEP, yaw: 0 };
  }

  boardSpot(i) {
    const W = roomWidth(this.deskCount);
    return { x: -W / 2 + 1.25, z: -1.1 + (i % 3) * 0.7, yaw: -Math.PI / 2 };
  }

  setProject(project) {
    const sessions = project.sessions;
    this.build(sessions.length);
    const c = project.counts;
    const pills = ['error', 'blocked', 'waiting', 'working', 'done']
      .filter((k) => c[k])
      .map((k) => `<span class="pill" data-status="${k}">${c[k]} ${STATUS[k].label.toLowerCase()}</span>`)
      .join('');
    this.signEl.innerHTML = `<span class="room-name"></span><span class="pills">${pills}</span>`;
    this.signEl.querySelector('.room-name').textContent = project.name;

    const seen = new Set();
    let docked = 0;
    sessions.forEach((s, i) => {
      seen.add(s.id);
      let r = this.robots.get(s.id);
      if (!r) {
        r = new Robot(s, { onSelect: (id) => this.office.select(id) });
        this.robots.set(s.id, r);
        this.office.robots.set(s.id, r);
        this.group.add(r.group);
      } else {
        r.update(s);
      }
      const resting = s.status === 'done' || s.status === 'idle';
      r.setSpots({ desk: this.deskSpot(i), dock: this.dockSpot(resting ? docked++ : i), board: this.boardSpot(i) });
      const d = this.desks[i];
      d.status = s.status;
      const col = new THREE.Color(STATUS[s.status].color);
      d.screenMat.emissive.copy(resting ? new THREE.Color('#ffffff') : col.clone().lerp(new THREE.Color('#ffffff'), 0.55));
      d.screenMat.emissiveIntensity = SCREEN_INTENSITY[s.status];
      d.logoMat.emissive.copy(col);
      d.logoMat.emissiveIntensity = resting ? 0.15 : 1.2;
    });
    for (const [id, r] of this.robots) {
      if (seen.has(id)) continue;
      this.group.remove(r.group);
      r.dispose();
      this.robots.delete(id);
      this.office.robots.delete(id);
    }
  }

  dispose() {
    for (const [id, r] of this.robots) {
      r.dispose();
      this.office.robots.delete(id);
    }
    for (const x of this.owned) x.dispose();
    this.signEl.remove();
  }
}

export class Office {
  constructor(container, { onSelect, onBackground }) {
    this.container = container;
    this.onSelect = onSelect;
    this.onBackground = onBackground;
    this.rooms = new Map();
    this.robots = new Map();
    this.filter = null;
    this.selectedId = null;
    this.hoverId = null;
    this.fitted = false;
    this.tween = null;
    this.rightInset = 416;
    this.bounds = { cx: 0, cz: 0, r: 10 };

    const renderer = (this.renderer = new THREE.WebGLRenderer({ antialias: true }));
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.05;
    container.appendChild(renderer.domElement);

    this.labels = new CSS2DRenderer();
    this.labels.domElement.className = 'labels';
    container.appendChild(this.labels.domElement);

    const scene = (this.scene = new THREE.Scene());
    scene.background = new THREE.Color('#ebe6dc');
    scene.fog = new THREE.Fog('#ebe6dc', 60, 140);

    this.camera = new THREE.PerspectiveCamera(38, 1, 0.1, 400);
    this.camera.position.set(16, 18, 22);

    const controls = (this.controls = new OrbitControls(this.camera, renderer.domElement));
    controls.enableDamping = true;
    controls.dampingFactor = 0.08;
    controls.maxPolarAngle = 1.22;
    controls.minDistance = 5;
    controls.maxDistance = 90;
    controls.screenSpacePanning = false;
    controls.addEventListener('start', () => {
      this.tween = null;
    });

    scene.add(new THREE.HemisphereLight('#ffffff', '#d8c9b0', 1.25));
    const sun = (this.sun = new THREE.DirectionalLight('#fff6e8', 2.1));
    sun.castShadow = true;
    sun.shadow.mapSize.set(2048, 2048);
    sun.shadow.bias = -0.0004;
    sun.shadow.normalBias = 0.02;
    scene.add(sun, sun.target);

    const ground = new THREE.Mesh(new THREE.PlaneGeometry(600, 600), new THREE.MeshStandardMaterial({ color: '#e4ded2', roughness: 1 }));
    ground.rotation.x = -Math.PI / 2;
    ground.position.y = -0.24;
    ground.receiveShadow = true;
    scene.add(ground);

    this.raycaster = new THREE.Raycaster();
    this.pointer = new THREE.Vector2();
    this.clock = new THREE.Clock();
    this.tmp = new THREE.Vector3();

    this.#bindPointer();
    new ResizeObserver(() => this.#resize()).observe(container);
    this.#resize();
    renderer.setAnimationLoop(() => this.#frame());
  }

  setData(snapshot) {
    const keys = new Set(snapshot.projects.map((p) => p.key));
    for (const [k, room] of this.rooms) {
      if (keys.has(k)) continue;
      this.scene.remove(room.group);
      room.dispose();
      this.rooms.delete(k);
    }
    for (const p of snapshot.projects) {
      let room = this.rooms.get(p.key);
      if (!room) {
        room = new Room(p, this);
        this.rooms.set(p.key, room);
        this.scene.add(room.group);
      }
      room.setProject(p);
    }
    this.#layout(snapshot.projects.map((p) => this.rooms.get(p.key)));
    this.setFilter(this.filter);
    if (this.selectedId && !this.robots.has(this.selectedId)) this.selectedId = null;
    for (const [id, r] of this.robots) r.setSelected(id === this.selectedId);
    if (!this.fitted && this.rooms.size) {
      this.fitted = true;
      this.resetView(true);
    }
  }

  #layout(rooms) {
    const n = rooms.length;
    if (!n) return;
    const cols = n <= 3 ? n : Math.ceil(Math.sqrt(n * 1.5));
    const rows = [];
    rooms.forEach((r, i) => {
      const ri = Math.floor(i / cols);
      (rows[ri] ||= []).push(r);
    });
    const colW = [];
    rooms.forEach((r, i) => {
      colW[i % cols] = Math.max(colW[i % cols] || 0, r.width);
    });
    const colX = [];
    let x = 0;
    for (const w of colW) {
      colX.push(x + w / 2);
      x += w + GAP;
    }
    const width = x - GAP;
    let z = 0;
    const placed = [];
    for (const row of rows) {
      const depth = Math.max(...row.map((r) => r.depth));
      row.forEach((r, ci) => placed.push({ r, x: colX[ci], z: z + depth / 2 }));
      z += depth + GAP;
    }
    const depth = z - GAP;
    for (const p of placed) {
      p.r.target.set(p.x - width / 2, 0, p.z - depth / 2);
      if (p.r.fresh) {
        p.r.group.position.copy(p.r.target);
        p.r.fresh = false;
      }
    }
    const r = Math.hypot(width, depth) / 2 + 2;
    this.bounds = { cx: 0, cz: 0, r };
    const cam = this.sun.shadow.camera;
    cam.left = cam.bottom = -r;
    cam.right = cam.top = r;
    cam.near = 1;
    cam.far = r * 4 + 40;
    cam.updateProjectionMatrix();
    this.sun.position.set(r * 0.5 + 6, r + 18, r * 0.35 + 6);
    this.scene.fog.near = r * 3;
    this.scene.fog.far = r * 7 + 40;
  }

  resetView(instant = false) {
    const { r } = this.bounds;
    const aspect = this.camera.aspect || 1.6;
    const dist = Math.max(11, (r * 1.9) / Math.min(1, aspect * 0.75));
    const dir = new THREE.Vector3(0.55, 0.78, 0.95).normalize();
    this.#flyTo(new THREE.Vector3(0, 0, 0.5), dir.multiplyScalar(dist), instant);
  }

  focusRoom(key) {
    const room = this.rooms.get(key);
    if (!room) return;
    const dir = this.camera.position.clone().sub(this.controls.target).normalize();
    this.#flyTo(room.target.clone(), dir.multiplyScalar(Math.max(11, Math.max(room.width, room.depth) * 1.35)));
  }

  focusRobot(id) {
    const r = this.robots.get(id);
    if (!r) return;
    r.group.getWorldPosition(this.tmp);
    const target = this.tmp.clone().add(new THREE.Vector3(0, 0.8, 0));
    const dir = this.camera.position.clone().sub(this.controls.target).normalize();
    const dist = 9;
    const w = this.container.clientWidth;
    if (this.rightInset && w > 760) {
      const halfW = dist * Math.tan(THREE.MathUtils.degToRad(this.camera.fov / 2)) * this.camera.aspect;
      const right = new THREE.Vector3().crossVectors(new THREE.Vector3(0, 1, 0), dir).normalize();
      target.addScaledVector(right, halfW * (this.rightInset / w));
    }
    this.#flyTo(target, dir.multiplyScalar(dist));
  }

  #flyTo(target, offset, instant = false) {
    const pos = target.clone().add(offset);
    if (instant) {
      this.controls.target.copy(target);
      this.camera.position.copy(pos);
      this.controls.update();
      return;
    }
    this.tween = { t: 0, fromT: this.controls.target.clone(), toT: target, fromP: this.camera.position.clone(), toP: pos };
  }

  select(id, { focus = true } = {}) {
    this.selectedId = id;
    for (const [rid, r] of this.robots) r.setSelected(rid === id);
    if (id && focus) this.focusRobot(id);
    this.onSelect(id);
  }

  setFilter(set) {
    this.filter = set && set.size ? set : null;
    for (const r of this.robots.values()) r.setDimmed(Boolean(this.filter && !this.filter.has(r.status)));
  }

  #bindPointer() {
    const el = this.renderer.domElement;
    let down = null;
    const pick = (e) => {
      const rect = el.getBoundingClientRect();
      this.pointer.set(((e.clientX - rect.left) / rect.width) * 2 - 1, -((e.clientY - rect.top) / rect.height) * 2 + 1);
      this.raycaster.setFromCamera(this.pointer, this.camera);
      const hits = [...this.robots.values()].map((r) => r.hit);
      const h = this.raycaster.intersectObjects(hits, false)[0];
      if (h) return { robot: h.object.userData.robotId };
      const floors = [...this.rooms.values()].map((r) => r.floor).filter(Boolean);
      const f = this.raycaster.intersectObjects(floors, false)[0];
      return f ? { room: f.object.userData.roomKey } : {};
    };
    el.addEventListener('pointerdown', (e) => {
      down = { x: e.clientX, y: e.clientY };
    });
    el.addEventListener('pointerup', (e) => {
      if (!down || Math.hypot(e.clientX - down.x, e.clientY - down.y) > 5) return;
      const p = pick(e);
      if (p.robot) this.select(p.robot);
      else this.onBackground();
    });
    el.addEventListener('dblclick', (e) => {
      const p = pick(e);
      if (p.room && !p.robot) this.focusRoom(p.room);
      else if (!p.robot) this.resetView();
    });
    el.addEventListener('pointermove', (e) => {
      if (e.buttons) return;
      const id = pick(e).robot || null;
      if (id === this.hoverId) return;
      this.robots.get(this.hoverId)?.setHover(false);
      this.hoverId = id;
      this.robots.get(id)?.setHover(true);
      el.style.cursor = id ? 'pointer' : '';
    });
  }

  #resize() {
    const w = this.container.clientWidth;
    const h = this.container.clientHeight;
    this.renderer.setSize(w, h);
    this.labels.setSize(w, h);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
  }

  #frame() {
    const dt = Math.min(this.clock.getDelta(), 0.05);
    const t = this.clock.elapsedTime;

    if (this.tween) {
      const tw = this.tween;
      tw.t = Math.min(1, tw.t + dt / 0.9);
      const e = 1 - Math.pow(1 - tw.t, 3);
      this.controls.target.lerpVectors(tw.fromT, tw.toT, e);
      this.camera.position.lerpVectors(tw.fromP, tw.toP, e);
      if (tw.t >= 1) this.tween = null;
    }
    this.controls.update();

    codeTexture.offset.y = (codeTexture.offset.y + dt * 0.12) % 1;
    for (const room of this.rooms.values()) {
      room.group.position.lerp(room.target, 1 - Math.exp(-4 * dt));
      const camLocal = this.tmp.copy(this.camera.position).sub(room.group.position);
      for (const r of room.robots.values()) r.tick(dt, t, camLocal);
    }
    this.renderer.render(this.scene, this.camera);
    this.labels.render(this.scene, this.camera);
  }
}
