import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { CSS2DRenderer, CSS2DObject } from 'three/addons/renderers/CSS2DRenderer.js';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { Robot, STATUS } from './robot.js';
import { createSky, Deck, holoBoardTexture } from './space.js';

const GAP = 2.4;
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
  boardFace: new THREE.PlaneGeometry(2.25, 1.0),
  post: new THREE.CylinderGeometry(0.04, 0.06, 1.9, 10),
  postTip: new THREE.SphereGeometry(0.06, 12, 10),
  deskGlow: new THREE.BoxGeometry(1.7, 0.025, 0.025),
  projector: new THREE.CylinderGeometry(0.34, 0.42, 0.14, 28),
  projectorRing: new THREE.TorusGeometry(0.3, 0.025, 8, 40),
  beam: new THREE.CylinderGeometry(0.06, 0.55, 2.3, 32, 1, true),
  emblem: new THREE.IcosahedronGeometry(0.5, 0),
  emblemCore: new THREE.OctahedronGeometry(0.22, 0),
  strip: new THREE.BoxGeometry(1, 0.02, 0.06),
};

const MAT = {
  desk: new THREE.MeshStandardMaterial({ color: '#3b4558', roughness: 0.35, metalness: 0.75 }),
  leg: new THREE.MeshStandardMaterial({ color: '#1e2533', roughness: 0.4, metalness: 0.8 }),
  laptop: new THREE.MeshStandardMaterial({ color: '#56627a', roughness: 0.3, metalness: 0.8 }),
  deskGlow: new THREE.MeshStandardMaterial({ color: '#0e7490', emissive: '#22d3ee', emissiveIntensity: 1.8 }),
  pad: new THREE.MeshStandardMaterial({ color: '#1e2533', roughness: 0.4, metalness: 0.7 }),
  padRing: new THREE.MeshStandardMaterial({ color: '#22c55e', emissive: '#22c55e', emissiveIntensity: 2 }),
  pot: new THREE.MeshStandardMaterial({ color: '#2b3342', roughness: 0.35, metalness: 0.8 }),
  leaf: new THREE.MeshStandardMaterial({ color: '#2f8f6b', emissive: '#0f766e', emissiveIntensity: 0.25, roughness: 0.8, flatShading: true }),
  leaf2: new THREE.MeshStandardMaterial({ color: '#4fb38a', emissive: '#14b8a6', emissiveIntensity: 0.2, roughness: 0.8, flatShading: true }),
  post: new THREE.MeshStandardMaterial({ color: '#2a3140', roughness: 0.35, metalness: 0.85 }),
  postTip: new THREE.MeshStandardMaterial({ color: '#0e7490', emissive: '#67e8f9', emissiveIntensity: 2.5 }),
  holo: new THREE.MeshBasicMaterial({ map: holoBoardTexture, transparent: true, side: THREE.DoubleSide, depthWrite: false, blending: THREE.AdditiveBlending }),
};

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
    this.minis = new Map();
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

    const hue = this.hue / 360;
    const glow = new THREE.Color().setHSL(hue, 0.85, 0.6);
    const zoneMat = this.#own(new THREE.MeshStandardMaterial({ color: new THREE.Color().setHSL(hue, 0.4, 0.2), emissive: glow, emissiveIntensity: 0.06, metalness: 0.5, roughness: 0.5 }));
    const zone = mesh(this.#own(new RoundedBoxGeometry(W - 0.6, 0.03, D - 0.6, 2, 0.015)), zoneMat, 0, 0.015, 0, false);
    zone.userData.roomKey = this.key;
    this.floor = zone;
    const edgeMat = this.#own(new THREE.MeshStandardMaterial({ color: glow, emissive: glow, emissiveIntensity: 1.6 }));
    const iw = W - 0.7;
    const id = D - 0.7;
    for (const [x, z, sx, sz] of [
      [0, id / 2, iw, 1],
      [0, -id / 2, iw, 1],
      [iw / 2, 0, 0.06, id / 0.06],
      [-iw / 2, 0, 0.06, id / 0.06],
    ]) {
      const s = mesh(GEO.strip, edgeMat, x, 0.04, z, false);
      s.scale.set(sx, 1, sz);
    }

    const bx = -W / 2 + 0.55;
    for (const dz of [-1.18, 1.18]) {
      mesh(GEO.post, MAT.post, bx, 0.95, -0.4 + dz);
      mesh(GEO.postTip, MAT.postTip, bx, 1.92, -0.4 + dz, false);
    }
    const face = new THREE.Mesh(GEO.boardFace, MAT.holo);
    face.position.set(bx, 1.25, -0.4);
    face.rotation.y = Math.PI / 2;
    f.add(face);

    const pz = -D / 2 + 0.75;
    mesh(GEO.projector, MAT.post, 0, 0.07, pz);
    const ringMat = this.#own(new THREE.MeshStandardMaterial({ color: glow, emissive: glow, emissiveIntensity: 2.4 }));
    mesh(GEO.projectorRing, ringMat, 0, 0.15, pz, false).rotation.x = -Math.PI / 2;
    const beamMat = this.#own(new THREE.MeshBasicMaterial({ color: glow, transparent: true, opacity: 0.12, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide }));
    const beam = mesh(GEO.beam, beamMat, 0, 1.3, pz, false);
    beam.receiveShadow = false;
    this.emblem = new THREE.Group();
    this.emblem.position.set(0, 2.75, pz);
    const wire = new THREE.Mesh(GEO.emblem, this.#own(new THREE.MeshBasicMaterial({ color: glow.clone().multiplyScalar(1.6), wireframe: true, transparent: true, opacity: 0.9 })));
    const core = new THREE.Mesh(GEO.emblemCore, this.#own(new THREE.MeshStandardMaterial({ color: glow, emissive: glow, emissiveIntensity: 2.2 })));
    this.emblem.add(wire, core);
    f.add(this.emblem);

    const plant = (x, z, s = 1) => {
      mesh(GEO.pot, MAT.pot, x, 0.23 * s, z).scale.setScalar(s);
      const a = mesh(GEO.leaf, MAT.leaf, x, 0.75 * s, z);
      a.scale.setScalar(s);
      const b = mesh(GEO.leaf, MAT.leaf2, x + 0.15 * s, 1.05 * s, z - 0.1 * s);
      b.scale.setScalar(0.7 * s);
    };
    plant(-W / 2 + 0.7, D / 2 - 0.9, 1);
    plant(-W / 2 + 0.7, -D / 2 + 0.7, 0.8);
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
      add(GEO.deskTop, MAT.desk, 0, 0.76, 0);
      add(GEO.deskGlow, MAT.deskGlow, 0, 0.74, 0.43).castShadow = false;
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

  tick(dt, t) {
    for (const [id, m] of this.minis) {
      if (!m.gone) continue;
      this.group.remove(m.group);
      m.dispose();
      this.minis.delete(id);
      this.office.minis.delete(id);
    }
    if (!this.emblem) return;
    this.emblem.rotation.y += dt * 0.8;
    this.emblem.rotation.x = Math.sin(t * 0.7) * 0.25;
    this.emblem.position.y = 2.75 + Math.sin(t * 1.3) * 0.08;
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

  helperSpot(desk, k) {
    const slots = [[-1.25, 0.2], [1.25, 0.2], [-0.65, -0.85], [0.65, -0.85], [-1.3, -0.75], [1.3, -0.75], [0, -1.35]];
    const [dx, dz] = slots[k] || [Math.cos(k * 1.3) * 1.5, -1 - (k % 3) * 0.35];
    return { x: desk.x + dx, z: desk.z + dz, yaw: 0 };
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
    const liveMinis = new Set();
    let docked = 0;
    sessions.forEach((s, i) => {
      const desk = this.deskSpot(i);
      s.helpers
        .filter((h) => h.active)
        .forEach((h, k) => {
          liveMinis.add(h.id);
          const hs = { id: h.id, title: h.type, status: h.status, reason: h.reason, taskProgress: h.taskProgress };
          const spot = this.helperSpot(desk, k);
          let m = this.minis.get(h.id);
          if (!m) {
            m = new Robot(hs, { onSelect: (id) => this.office.select(id), mini: true, selectId: s.id, accentId: s.id });
            this.minis.set(h.id, m);
            this.office.minis.set(h.id, m);
            this.group.add(m.group);
            m.setSpots({ desk: spot, dock: spot, board: spot }, desk);
          } else {
            m.leaving = false;
            m.update(hs);
            m.setSpots({ desk: spot, dock: spot, board: spot });
          }
          m.parentId = s.id;
        });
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
    for (const [id, m] of this.minis) if (!liveMinis.has(id)) m.leave();
  }

  dispose() {
    for (const [id, r] of this.robots) {
      r.dispose();
      this.office.robots.delete(id);
    }
    for (const [id, m] of this.minis) {
      m.dispose();
      this.office.minis.delete(id);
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
    this.minis = new Map();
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
    scene.background = new THREE.Color('#03050b');

    this.camera = new THREE.PerspectiveCamera(38, 1, 0.1, 2500);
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

    this.sky = createSky();
    scene.add(this.sky);

    scene.add(new THREE.HemisphereLight('#a5c8ff', '#120c24', 0.9));
    const sun = (this.sun = new THREE.DirectionalLight('#ffe8cc', 2.6));
    sun.castShadow = true;
    sun.shadow.mapSize.set(2048, 2048);
    sun.shadow.bias = -0.0004;
    sun.shadow.normalBias = 0.02;
    scene.add(sun, sun.target);
    const rim = new THREE.DirectionalLight('#5eead4', 0.9);
    rim.position.set(-20, 8, -25);
    scene.add(rim);

    this.deck = new Deck();
    scene.add(this.deck.group);

    this.composer = new EffectComposer(renderer);
    this.composer.addPass(new RenderPass(scene, this.camera));
    this.bloom = new UnrealBloomPass(new THREE.Vector2(1, 1), 0.75, 0.55, 0.82);
    this.composer.addPass(this.bloom);
    this.composer.addPass(new OutputPass());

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
    this.deck.resize(width + 4, depth + 4);
    const r = Math.hypot(width, depth) / 2 + 2;
    this.bounds = { cx: 0, cz: 0, r };
    const cam = this.sun.shadow.camera;
    cam.left = cam.bottom = -r;
    cam.right = cam.top = r;
    cam.near = 1;
    cam.far = r * 4 + 40;
    cam.updateProjectionMatrix();
    this.sun.position.copy(this.sky.userData.sunDir).multiplyScalar(r + 30);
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
    for (const r of [...this.robots.values(), ...this.minis.values()]) r.setDimmed(Boolean(this.filter && !this.filter.has(r.status)));
  }

  #bindPointer() {
    const el = this.renderer.domElement;
    let down = null;
    const pick = (e) => {
      const rect = el.getBoundingClientRect();
      this.pointer.set(((e.clientX - rect.left) / rect.width) * 2 - 1, -((e.clientY - rect.top) / rect.height) * 2 + 1);
      this.raycaster.setFromCamera(this.pointer, this.camera);
      const hits = [...this.robots.values(), ...this.minis.values()].map((r) => r.hit);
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
    this.composer.setSize(w, h);
    this.composer.setPixelRatio(this.renderer.getPixelRatio());
    this.labels.setSize(w, h);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
  }

  #frame() {
    const rawDt = this.clock.getDelta();
    const dt = Math.min(rawDt, 0.05);
    const t = this.clock.elapsedTime;

    if (this.tween) {
      const tw = this.tween;
      tw.t = Math.min(1, tw.t + rawDt / 0.9);
      const e = 1 - Math.pow(1 - tw.t, 3);
      this.controls.target.lerpVectors(tw.fromT, tw.toT, e);
      this.camera.position.lerpVectors(tw.fromP, tw.toP, e);
      if (tw.t >= 1) this.tween = null;
    }
    this.controls.update();

    codeTexture.offset.y = (codeTexture.offset.y + dt * 0.12) % 1;
    this.sky.position.copy(this.camera.position);
    this.sky.userData.planet.rotation.y += dt * 0.01;
    this.deck.tick(t);
    for (const room of this.rooms.values()) {
      room.group.position.lerp(room.target, 1 - Math.exp(-4 * dt));
      room.tick(dt, t);
      const camLocal = this.tmp.copy(this.camera.position).sub(room.group.position);
      for (const r of room.robots.values()) r.tick(dt, t, camLocal, rawDt);
      for (const m of room.minis.values()) m.tick(dt, t, camLocal, rawDt);
    }
    this.composer.render();
    this.labels.render(this.scene, this.camera);
  }
}
