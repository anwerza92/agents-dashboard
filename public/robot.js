import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { CSS2DObject } from 'three/addons/renderers/CSS2DRenderer.js';

export const STATUS = {
  working: { color: '#3b82f6', label: 'Working' },
  waiting: { color: '#f59e0b', label: 'Waiting on you' },
  blocked: { color: '#a855f7', label: 'Blocked' },
  error: { color: '#ef4444', label: 'Error' },
  done: { color: '#22c55e', label: 'Done' },
  idle: { color: '#94a3b8', label: 'Idle' },
};

const EYE_COLORS = {
  working: '#c9f3ff',
  waiting: '#ffe2a8',
  blocked: '#e9d5ff',
  error: '#ff8a8a',
  done: '#b6f5c9',
  idle: '#cbd5e1',
};

const G = {
  base: new THREE.CylinderGeometry(0.24, 0.28, 0.14, 28),
  wheel: new THREE.CylinderGeometry(0.085, 0.085, 0.07, 18),
  torso: new RoundedBoxGeometry(0.6, 0.5, 0.44, 4, 0.14),
  chest: new RoundedBoxGeometry(0.26, 0.12, 0.03, 2, 0.015),
  neck: new THREE.CylinderGeometry(0.07, 0.09, 0.09, 14),
  head: new RoundedBoxGeometry(0.62, 0.46, 0.5, 5, 0.16),
  face: new RoundedBoxGeometry(0.5, 0.31, 0.04, 3, 0.03),
  eye: new THREE.CapsuleGeometry(0.036, 0.06, 4, 10),
  ear: new THREE.CylinderGeometry(0.065, 0.065, 0.05, 18),
  antenna: new THREE.CylinderGeometry(0.012, 0.012, 0.2, 6),
  bulb: new THREE.SphereGeometry(0.052, 18, 14),
  arm: new THREE.CapsuleGeometry(0.052, 0.2, 4, 10),
  hand: new THREE.SphereGeometry(0.068, 14, 12),
  ring: new THREE.RingGeometry(0.46, 0.56, 48),
  hit: new THREE.CylinderGeometry(0.48, 0.48, 1.6, 10),
  droneBody: new THREE.SphereGeometry(0.075, 16, 12),
  droneRing: new THREE.TorusGeometry(0.12, 0.014, 6, 28),
  droneEye: new THREE.SphereGeometry(0.022, 8, 6),
};

const bubbleCache = new Map();
function bubbleTexture(kind) {
  if (bubbleCache.has(kind)) return bubbleCache.get(kind);
  const c = document.createElement('canvas');
  c.width = c.height = 128;
  const g = c.getContext('2d');
  const color = { waiting: STATUS.waiting.color, blocked: STATUS.blocked.color, error: STATUS.error.color, done: '#64748b', idle: '#64748b' }[kind];
  g.fillStyle = 'rgba(15,23,42,0.18)';
  g.beginPath();
  g.arc(64, 70, 50, 0, Math.PI * 2);
  g.fill();
  g.fillStyle = color;
  g.beginPath();
  g.arc(64, 62, 50, 0, Math.PI * 2);
  g.fill();
  g.fillStyle = '#fff';
  if (kind === 'blocked') {
    g.fillRect(44, 38, 14, 48);
    g.fillRect(70, 38, 14, 48);
  } else {
    g.font = `800 ${kind === 'done' || kind === 'idle' ? 52 : 70}px "Inter", system-ui, sans-serif`;
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.fillText({ waiting: '?', error: '!', done: 'z', idle: 'z' }[kind], 64, 66);
  }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  bubbleCache.set(kind, tex);
  return tex;
}

export function accentFor(id) {
  let h = 0;
  for (let i = 0; i < id.length; i++) h = (h * 31 + id.charCodeAt(i)) >>> 0;
  const hues = [8, 28, 160, 190, 205, 250, 280, 330, 345, 45];
  return new THREE.Color().setHSL(hues[h % hues.length] / 360, 0.55, 0.58);
}

const damp = (a, b, k, dt) => a + (b - a) * (1 - Math.exp(-k * dt));
function dampAngle(a, b, k, dt) {
  let d = ((b - a + Math.PI) % (Math.PI * 2)) - Math.PI;
  if (d < -Math.PI) d += Math.PI * 2;
  return a + d * (1 - Math.exp(-k * dt));
}

export class Robot {
  constructor(session, { onSelect }) {
    this.id = session.id;
    this.status = null;
    this.spots = null;
    this.trip = null;
    this.nextTrip = 8 + Math.random() * 20;
    this.nextBlink = 1 + Math.random() * 4;
    this.blinkT = 0;
    this.wavePhase = Math.random() * 10;
    this.hovered = false;
    this.selected = false;
    this.dimmed = false;
    this.drones = [];
    this.materials = [];

    const accent = accentFor(session.id);
    const shell = this.#mat({ color: '#f5f1ea', roughness: 0.42 });
    const accentMat = this.#mat({ color: accent, roughness: 0.48 });
    const dark = this.#mat({ color: '#1f2937', roughness: 0.35, metalness: 0.2 });
    const visor = this.#mat({ color: '#0f172a', roughness: 0.15, metalness: 0.3 });
    this.shell = shell;
    this.accentMat = accentMat;
    this.statusMat = this.#mat({ color: '#3b82f6', emissive: '#3b82f6', emissiveIntensity: 1.4, roughness: 0.3 });
    this.eyeMat = this.#mat({ color: '#ffffff', emissive: '#c9f3ff', emissiveIntensity: 1.6 });

    this.group = new THREE.Group();
    this.group.scale.setScalar(1.15);
    this.rig = new THREE.Group();
    this.group.add(this.rig);

    const add = (parent, geo, mat, x = 0, y = 0, z = 0) => {
      const m = new THREE.Mesh(geo, mat);
      m.position.set(x, y, z);
      m.castShadow = true;
      parent.add(m);
      return m;
    };

    add(this.rig, G.base, dark, 0, 0.09);
    this.wheels = [-0.22, 0.22].map((x) => {
      const w = add(this.rig, G.wheel, dark, x, 0.085);
      w.rotation.z = Math.PI / 2;
      return w;
    });
    add(this.rig, G.torso, accentMat, 0, 0.42);
    add(this.rig, G.chest, this.statusMat, 0, 0.44, 0.222);
    add(this.rig, G.neck, dark, 0, 0.71);

    this.arms = [-1, 1].map((side) => {
      const pivot = new THREE.Group();
      pivot.position.set(side * 0.36, 0.58, 0);
      add(pivot, G.arm, shell, 0, -0.13);
      add(pivot, G.hand, accentMat, 0, -0.3);
      this.rig.add(pivot);
      return pivot;
    });

    this.head = new THREE.Group();
    this.head.position.y = 0.97;
    this.rig.add(this.head);
    add(this.head, G.head, shell);
    add(this.head, G.face, visor, 0, -0.01, 0.235);
    this.eyes = [-0.11, 0.11].map((x) => add(this.head, G.eye, this.eyeMat, x, 0, 0.26));
    for (const x of [-0.32, 0.32]) add(this.head, G.ear, accentMat, x, 0, 0).rotation.z = Math.PI / 2;
    add(this.head, G.antenna, dark, 0, 0.32);
    this.bulb = add(this.head, G.bulb, this.statusMat, 0, 0.45);

    this.ringMat = new THREE.MeshBasicMaterial({ color: '#ffffff', transparent: true, opacity: 0, depthWrite: false });
    this.ring = new THREE.Mesh(G.ring, this.ringMat);
    this.ring.rotation.x = -Math.PI / 2;
    this.ring.position.y = 0.015;
    this.group.add(this.ring);

    this.bubbleMat = new THREE.SpriteMaterial({ map: bubbleTexture('waiting'), depthWrite: false, transparent: true });
    this.bubble = new THREE.Sprite(this.bubbleMat);
    this.bubble.scale.setScalar(0.46);
    this.bubble.position.set(0.32, 1.78, 0);
    this.bubble.visible = false;
    this.group.add(this.bubble);

    this.hit = new THREE.Mesh(G.hit, new THREE.MeshBasicMaterial({ visible: false }));
    this.hit.position.y = 0.8;
    this.hit.userData.robotId = this.id;
    this.group.add(this.hit);

    this.tagEl = document.createElement('button');
    this.tagEl.className = 'robot-tag';
    this.tagEl.type = 'button';
    this.tagEl.addEventListener('click', (e) => {
      e.stopPropagation();
      onSelect(this.id);
    });
    this.tag = new CSS2DObject(this.tagEl);
    this.tag.position.set(0, 2.2, 0);
    this.group.add(this.tag);

    this.update(session);
  }

  #mat(opts) {
    const m = new THREE.MeshStandardMaterial({ metalness: 0.05, ...opts });
    this.materials.push(m);
    return m;
  }

  update(session) {
    this.session = session;
    const title = session.title.length > 30 ? session.title.slice(0, 29) + '…' : session.title;
    const helpers = session.helpers.filter((h) => h.active);
    this.tagEl.dataset.status = session.status;
    this.tagEl.innerHTML = '';
    const dot = document.createElement('span');
    dot.className = 'dot';
    const name = document.createElement('span');
    name.className = 'name';
    name.textContent = title;
    this.tagEl.append(dot, name);
    if (session.taskProgress.total) {
      const prog = document.createElement('span');
      prog.className = 'prog';
      prog.textContent = `${session.taskProgress.done}/${session.taskProgress.total}`;
      this.tagEl.append(prog);
    }
    this.tagEl.title = `${STATUS[session.status].label}: ${session.reason}`;
    this.setStatus(session.status);
    this.setHelpers(helpers);
  }

  setStatus(status) {
    if (status === this.status) return;
    this.status = status;
    const c = new THREE.Color(STATUS[status].color);
    this.statusMat.color.copy(c);
    this.statusMat.emissive.copy(c);
    this.eyeMat.emissive.set(EYE_COLORS[status]);
    this.bubble.visible = status !== 'working';
    if (this.bubble.visible) this.bubbleMat.map = bubbleTexture(status);
    this.bubbleMat.needsUpdate = true;
    this.trip = null;
  }

  setSpots(spots) {
    const first = !this.spots;
    this.spots = spots;
    if (first) {
      const s = this.#goal();
      this.group.position.set(s.x, 0, s.z);
      this.group.rotation.y = s.yaw;
    }
  }

  setHelpers(list) {
    const ids = new Set(list.map((h) => h.id));
    this.drones = this.drones.filter((d) => {
      if (ids.has(d.userData.id)) return true;
      this.group.remove(d);
      for (const m of d.userData.mats) {
        m.dispose();
        this.materials.splice(this.materials.indexOf(m), 1);
      }
      return false;
    });
    for (const h of list) {
      let d = this.drones.find((x) => x.userData.id === h.id);
      if (!d) {
        d = new THREE.Group();
        const lightMat = this.#mat({ color: '#ffffff', emissive: '#ffffff', emissiveIntensity: 1.4 });
        const body = new THREE.Mesh(G.droneBody, this.shell);
        body.castShadow = true;
        const ring = new THREE.Mesh(G.droneRing, lightMat);
        ring.rotation.x = Math.PI / 2;
        const eye = new THREE.Mesh(G.droneEye, lightMat);
        eye.position.z = 0.068;
        d.add(body, ring, eye);
        d.userData = { id: h.id, phase: Math.random() * Math.PI * 2, mats: [lightMat], lightMat };
        if (this.dimmed) this.#dim(lightMat, true);
        this.group.add(d);
        this.drones.push(d);
      }
      d.userData.status = h.status;
      d.userData.lightMat.color.set(STATUS[h.status].color);
      d.userData.lightMat.emissive.set(STATUS[h.status].color);
    }
  }

  setHover(v) {
    this.hovered = v;
    this.tagEl.classList.toggle('hover', v);
  }

  setSelected(v) {
    this.selected = v;
    this.tagEl.classList.toggle('selected', v);
  }

  setDimmed(v) {
    if (v === this.dimmed) return;
    this.dimmed = v;
    for (const m of this.materials) this.#dim(m, v);
    this.bubbleMat.opacity = v ? 0.15 : 1;
    this.tagEl.classList.toggle('dim', v);
  }

  #dim(m, v) {
    m.transparent = v;
    m.opacity = v ? 0.16 : 1;
    m.depthWrite = !v;
    m.needsUpdate = true;
  }

  #goal() {
    const s = this.spots;
    if (!s) return { x: 0, z: 0, yaw: 0 };
    if (this.status === 'done' || this.status === 'idle') return s.dock;
    if (this.trip) return this.trip.spot;
    if (this.status === 'waiting') return { ...s.desk, z: s.desk.z - 0.15 };
    return s.desk;
  }

  tick(dt, t, camLocal) {
    const st = this.status;
    if (st === 'working' && this.spots) {
      this.nextTrip -= dt;
      if (!this.trip && this.nextTrip <= 0) {
        this.trip = { spot: this.spots.board, stay: 4 + Math.random() * 3, arrived: false };
      }
    }

    const goal = this.#goal();
    const p = this.group.position;
    const dx = goal.x - p.x;
    const dz = goal.z - p.z;
    const dist = Math.hypot(dx, dz);
    const moving = dist > 0.05;
    const A = this.arms;
    let armL = 0, armR = 0, armZL = 0, armZR = 0, headX = 0, headZ = 0, headY = 0, rigY = 0, rigX = 0, rigRotZ = 0;

    if (moving) {
      const want = Math.atan2(dx, dz);
      this.group.rotation.y = dampAngle(this.group.rotation.y, want, 9, dt);
      let diff = Math.abs(((want - this.group.rotation.y + Math.PI) % (Math.PI * 2)) - Math.PI);
      if (diff > Math.PI) diff = Math.PI * 2 - diff;
      if (diff < 0.9) {
        const step = Math.min(dist, 1.7 * dt * (1 - diff / 0.9 * 0.6));
        p.x += (dx / dist) * step;
        p.z += (dz / dist) * step;
        for (const w of this.wheels) w.rotation.x += step / 0.085;
      }
      rigY = Math.abs(Math.sin(t * 11)) * 0.025;
      armL = Math.sin(t * 9) * 0.5;
      armR = -Math.sin(t * 9) * 0.5;
    } else {
      let yaw = goal.yaw;
      if (st === 'waiting' && !this.trip) yaw = Math.atan2(camLocal.x - p.x, camLocal.z - p.z);
      this.group.rotation.y = dampAngle(this.group.rotation.y, yaw, 6, dt);

      if (this.trip) {
        if (!this.trip.arrived) this.trip.arrived = true;
        this.trip.stay -= dt;
        armR = -2.5 + Math.sin(t * 7) * 0.18;
        armZR = -0.2;
        headX = -0.15;
        if (this.trip.stay <= 0) {
          this.trip = null;
          this.nextTrip = 18 + Math.random() * 30;
        }
      } else if (st === 'working') {
        armL = -1.2 + Math.sin(t * 17) * 0.13;
        armR = -1.2 + Math.sin(t * 17 + 2.2) * 0.13;
        headX = 0.16 + Math.sin(t * 1.7) * 0.03;
        headY = Math.sin(t * 0.6) * 0.12;
        rigY = Math.abs(Math.sin(t * 2.4)) * 0.008;
      } else if (st === 'waiting') {
        const cycle = (t + this.wavePhase) % 4;
        if (cycle < 1.3) {
          armZR = 2.5 + Math.sin(t * 12) * 0.3;
          armR = -0.2;
        }
        headZ = Math.sin(t * 1.4) * 0.12;
        rigY = Math.abs(Math.sin(t * 3)) * 0.02;
      } else if (st === 'blocked') {
        headZ = 0.28;
        headX = 0.1;
        armZL = 0.35;
        armZR = 0.35;
        rigRotZ = Math.sin(t * 1.4) * 0.05;
      } else if (st === 'error') {
        const burst = (t % 2.2) < 0.55;
        rigX = burst ? Math.sin(t * 48) * 0.03 : 0;
        headX = 0.32;
        armL = burst ? -0.6 : -0.1;
        armR = burst ? -0.6 : -0.1;
      } else {
        rigY = -0.05;
        headX = 0.3;
        armL = armR = 0.05;
        const breathe = 1 + Math.sin(t * 1.6) * 0.012;
        this.rig.scale.set(breathe, 1 / breathe, breathe);
      }
    }
    if (st !== 'done' && st !== 'idle') this.rig.scale.set(1, 1, 1);

    const k = 10;
    A[0].rotation.x = damp(A[0].rotation.x, armL, k, dt);
    A[1].rotation.x = damp(A[1].rotation.x, armR, k, dt);
    A[0].rotation.z = damp(A[0].rotation.z, -armZL, k, dt);
    A[1].rotation.z = damp(A[1].rotation.z, armZR, k, dt);
    this.head.rotation.x = damp(this.head.rotation.x, headX, 6, dt);
    this.head.rotation.z = damp(this.head.rotation.z, headZ, 6, dt);
    this.head.rotation.y = damp(this.head.rotation.y, headY, 4, dt);
    this.rig.position.y = damp(this.rig.position.y, rigY, 14, dt);
    this.rig.position.x = rigX;
    this.rig.rotation.z = damp(this.rig.rotation.z, rigRotZ, 6, dt);

    const sleeping = st === 'done' || st === 'idle';
    this.nextBlink -= dt;
    if (this.nextBlink <= 0) {
      this.blinkT = 0.13;
      this.nextBlink = 2.5 + Math.random() * 4;
    }
    this.blinkT -= dt;
    const eyeY = sleeping ? 0.18 : this.blinkT > 0 ? 0.12 : st === 'blocked' ? 0.6 : 1;
    for (const e of this.eyes) e.scale.y = damp(e.scale.y, eyeY, 20, dt);

    const pulse = {
      working: 1.2 + Math.sin(t * 3) * 0.4,
      waiting: 1 + (Math.sin(t * 5) > 0 ? 1 : 0.2),
      blocked: 0.8 + Math.abs(Math.sin(t * 2)) * 1.2,
      error: Math.sin(t * 14) > 0 ? 2.4 : 0.3,
      done: 0.5 + Math.sin(t * 1.2) * 0.3,
      idle: 0.3,
    }[st];
    this.statusMat.emissiveIntensity = pulse;
    this.eyeMat.emissiveIntensity = sleeping ? 0.5 : 1.6;

    if (this.bubble.visible) {
      const bob = sleeping ? Math.sin(t * 1.5) * 0.05 : Math.abs(Math.sin(t * 3.2)) * 0.12;
      this.bubble.position.y = 1.78 + bob + this.rig.position.y;
      const s = sleeping ? 0.32 : 0.46 + (st === 'error' ? Math.abs(Math.sin(t * 6)) * 0.06 : 0);
      this.bubble.scale.setScalar(s);
    }

    const alert = st === 'waiting' || st === 'blocked' || st === 'error';
    let ringOpacity = 0;
    if (this.selected) {
      this.ringMat.color.set('#ffffff');
      ringOpacity = 0.95;
    } else if (alert) {
      this.ringMat.color.set(STATUS[st].color);
      ringOpacity = 0.35 + Math.abs(Math.sin(t * (st === 'error' ? 5 : 2.5))) * 0.5;
    } else if (this.hovered) {
      this.ringMat.color.set('#ffffff');
      ringOpacity = 0.6;
    }
    this.ringMat.opacity = this.dimmed ? ringOpacity * 0.2 : ringOpacity;
    const rs = this.selected ? 1.15 + Math.sin(t * 4) * 0.04 : 1;
    this.ring.scale.set(rs, rs, rs);

    const glow = this.hovered || this.selected ? 0.12 : 0;
    this.shell.emissive.setScalar(glow);

    this.drones.forEach((d, i) => {
      const a = t * 1.3 + d.userData.phase + (i * Math.PI * 2) / this.drones.length;
      d.position.set(Math.cos(a) * 0.75, 1.45 + Math.sin(t * 2.4 + i) * 0.1, Math.sin(a) * 0.75);
      d.rotation.y = -a;
      d.children[1].rotation.z = t * 20;
      const st = d.userData.status;
      d.userData.lightMat.emissiveIntensity = st === 'error' ? (Math.sin(t * 14) > 0 ? 2.4 : 0.3) : st === 'blocked' || st === 'waiting' ? 0.6 + Math.abs(Math.sin(t * 3)) * 1.4 : 1.4;
    });
  }

  dispose() {
    for (const m of this.materials) m.dispose();
    this.ringMat.dispose();
    this.bubbleMat.dispose();
    this.tagEl.remove();
  }
}
