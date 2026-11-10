import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';

const rand = (a, b) => a + Math.random() * (b - a);

function canvasTexture(w, h, draw, { srgb = true, repeat = false } = {}) {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  draw(c.getContext('2d'), w, h);
  const t = new THREE.CanvasTexture(c);
  if (srgb) t.colorSpace = THREE.SRGBColorSpace;
  if (repeat) t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.anisotropy = 4;
  return t;
}

const dotTexture = canvasTexture(64, 64, (g) => {
  const grd = g.createRadialGradient(32, 32, 0, 32, 32, 32);
  grd.addColorStop(0, 'rgba(255,255,255,1)');
  grd.addColorStop(0.25, 'rgba(255,255,255,0.8)');
  grd.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = grd;
  g.fillRect(0, 0, 64, 64);
});

function glowTexture(inner, outer) {
  return canvasTexture(256, 256, (g) => {
    const grd = g.createRadialGradient(128, 128, 0, 128, 128, 128);
    grd.addColorStop(0, inner);
    grd.addColorStop(0.35, outer);
    grd.addColorStop(1, 'rgba(0,0,0,0)');
    g.fillStyle = grd;
    g.fillRect(0, 0, 256, 256);
  });
}

function nebulaTexture(color) {
  return canvasTexture(512, 512, (g) => {
    for (let i = 0; i < 26; i++) {
      const x = rand(120, 392);
      const y = rand(120, 392);
      const r = rand(50, 170);
      const grd = g.createRadialGradient(x, y, 0, x, y, r);
      grd.addColorStop(0, color.replace('A', String(rand(0.08, 0.2).toFixed(2))));
      grd.addColorStop(1, color.replace('A', '0'));
      g.fillStyle = grd;
      g.fillRect(0, 0, 512, 512);
    }
  });
}

const planetTexture = canvasTexture(1024, 512, (g, w, h) => {
  const bands = ['#0b3b4f', '#13606f', '#1d8a8f', '#2a5c7d', '#3b3f7a', '#155a6b', '#0f4a5c', '#2f7f88'];
  for (let y = 0; y < h; y++) {
    const v = y / h;
    const n = Math.sin(v * 38) * 0.5 + Math.sin(v * 91 + 1.3) * 0.3 + Math.sin(v * 7) * 0.6;
    const idx = Math.abs(Math.floor((n + 1.4) * 2.6)) % bands.length;
    g.fillStyle = bands[idx];
    g.fillRect(0, y, w, 1);
  }
  g.globalAlpha = 0.18;
  for (let i = 0; i < 220; i++) {
    g.fillStyle = Math.random() > 0.5 ? '#bff7f0' : '#0a1f33';
    const y = rand(0, h);
    g.beginPath();
    g.ellipse(rand(0, w), y, rand(30, 160), rand(2, 8), 0, 0, Math.PI * 2);
    g.fill();
  }
  g.globalAlpha = 1;
});

const ringTexture = canvasTexture(512, 8, (g, w) => {
  for (let x = 0; x < w; x++) {
    const a = 0.15 + 0.5 * Math.abs(Math.sin(x * 0.09) * Math.sin(x * 0.023));
    g.fillStyle = `rgba(170, 220, 230, ${x < 20 || x > w - 12 ? 0 : a})`;
    g.fillRect(x, 0, 1, 8);
  }
});

export function createSky() {
  const sky = new THREE.Group();
  sky.renderOrder = -10;

  const starLayer = (count, size, minR, maxR) => {
    const pos = new Float32Array(count * 3);
    const col = new Float32Array(count * 3);
    const palette = [new THREE.Color('#ffffff'), new THREE.Color('#cfe3ff'), new THREE.Color('#9cc4ff'), new THREE.Color('#ffe7c2'), new THREE.Color('#ffd1e8')];
    const v = new THREE.Vector3();
    for (let i = 0; i < count; i++) {
      v.randomDirection().multiplyScalar(rand(minR, maxR));
      pos.set([v.x, v.y, v.z], i * 3);
      const c = palette[Math.floor(Math.random() * palette.length)];
      const b = rand(0.5, 1);
      col.set([c.r * b, c.g * b, c.b * b], i * 3);
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
    const mat = new THREE.PointsMaterial({
      size,
      map: dotTexture,
      vertexColors: true,
      transparent: true,
      depthWrite: false,
      sizeAttenuation: false,
      blending: THREE.AdditiveBlending,
    });
    return new THREE.Points(geo, mat);
  };
  sky.add(starLayer(4000, 2.2, 700, 950), starLayer(500, 3.6, 700, 950), starLayer(60, 6, 700, 950));

  const nebulae = [
    ['rgba(139, 92, 246, A)', [-0.7, -0.3, -0.6], 900],
    ['rgba(14, 165, 233, A)', [-0.2, -0.65, -0.7], 800],
    ['rgba(219, 39, 119, A)', [0.6, -0.2, -0.75], 700],
    ['rgba(20, 184, 166, A)', [0.3, -0.8, 0.4], 900],
    ['rgba(99, 102, 241, A)', [-0.6, 0.3, 0.7], 900],
  ];
  for (const [color, dir, size] of nebulae) {
    const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: nebulaTexture(color), transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, opacity: 0.9 }));
    s.position.copy(new THREE.Vector3(...dir).normalize().multiplyScalar(820));
    s.scale.setScalar(size);
    sky.add(s);
  }

  const planetDir = new THREE.Vector3(-0.8, -0.36, -0.48).normalize();
  const planet = new THREE.Group();
  planet.position.copy(planetDir.clone().multiplyScalar(760));
  const R = 105;
  const body = new THREE.Mesh(new THREE.SphereGeometry(R, 64, 48), new THREE.MeshStandardMaterial({ map: planetTexture, color: '#9fb2c8', roughness: 0.9, metalness: 0 }));
  body.rotation.z = 0.35;
  planet.add(body);
  const atmo = new THREE.Sprite(new THREE.SpriteMaterial({ map: glowTexture('rgba(110,231,249,0.0)', 'rgba(56,189,248,0.3)'), transparent: true, depthWrite: false, blending: THREE.AdditiveBlending }));
  atmo.scale.setScalar(R * 2.9);
  planet.add(atmo);
  const ring = new THREE.Mesh(
    new THREE.RingGeometry(R * 1.3, R * 1.95, 128, 1),
    new THREE.MeshBasicMaterial({ map: ringTexture, transparent: true, side: THREE.DoubleSide, depthWrite: false, opacity: 0.45 }),
  );
  const uv = ring.geometry.attributes.uv;
  const p = ring.geometry.attributes.position;
  for (let i = 0; i < uv.count; i++) {
    const r = Math.hypot(p.getX(i), p.getY(i));
    uv.setXY(i, (r - R * 1.3) / (R * 0.65), 0.5);
  }
  ring.rotation.set(-1.25, 0.25, 0.4);
  planet.add(ring);
  sky.add(planet);
  sky.userData.planet = body;

  const sunDir = new THREE.Vector3(0.55, 0.45, 0.7).normalize();
  const sun = new THREE.Sprite(new THREE.SpriteMaterial({ map: glowTexture('rgba(255,250,235,1)', 'rgba(255,190,120,0.35)'), transparent: true, depthWrite: false, blending: THREE.AdditiveBlending }));
  sun.position.copy(sunDir.clone().multiplyScalar(800));
  sun.scale.setScalar(220);
  sky.add(sun);
  sky.userData.sunDir = sunDir;

  return sky;
}

const deckTexture = canvasTexture(
  512,
  512,
  (g) => {
    g.fillStyle = '#3a4252';
    g.fillRect(0, 0, 512, 512);
    for (let i = 0; i < 4; i++) {
      for (let j = 0; j < 4; j++) {
        const shade = 54 + Math.floor(Math.random() * 10);
        g.fillStyle = `rgb(${shade}, ${shade + 6}, ${shade + 18})`;
        g.fillRect(i * 128 + 3, j * 128 + 3, 122, 122);
        g.fillStyle = 'rgba(255,255,255,0.10)';
        for (const [x, y] of [[10, 10], [118, 10], [10, 118], [118, 118]]) {
          g.beginPath();
          g.arc(i * 128 + x, j * 128 + y, 2.4, 0, Math.PI * 2);
          g.fill();
        }
      }
    }
    g.strokeStyle = 'rgba(0,0,0,0.45)';
    g.lineWidth = 3;
    for (let k = 0; k <= 512; k += 128) {
      g.beginPath();
      g.moveTo(k, 0);
      g.lineTo(k, 512);
      g.moveTo(0, k);
      g.lineTo(512, k);
      g.stroke();
    }
  },
  { repeat: true },
);

export const holoBoardTexture = canvasTexture(512, 228, (g) => {
  g.strokeStyle = 'rgba(103, 232, 249, 0.9)';
  g.lineWidth = 4;
  g.strokeRect(6, 6, 500, 216);
  g.fillStyle = 'rgba(34, 211, 238, 0.08)';
  g.fillRect(6, 6, 500, 216);
  const notes = ['#fcd34d', '#67e8f9', '#f0abfc', '#86efac', '#fcd34d', '#c4b5fd'];
  notes.forEach((col, i) => {
    g.strokeStyle = col;
    g.lineWidth = 3;
    const x = 28 + (i % 3) * 78;
    const y = 30 + Math.floor(i / 3) * 90;
    g.strokeRect(x, y, 60, 60);
    g.fillStyle = col;
    g.globalAlpha = 0.25;
    g.fillRect(x, y, 60, 60);
    g.globalAlpha = 1;
    g.fillRect(x + 8, y + 14, 40, 4);
    g.fillRect(x + 8, y + 26, 30, 4);
  });
  g.strokeStyle = '#67e8f9';
  g.lineWidth = 4;
  g.beginPath();
  g.moveTo(285, 180);
  g.lineTo(335, 120);
  g.lineTo(385, 148);
  g.lineTo(475, 52);
  g.stroke();
  g.strokeStyle = 'rgba(103, 232, 249, 0.35)';
  g.lineWidth = 1;
  for (let x = 280; x <= 480; x += 25) {
    g.beginPath();
    g.moveTo(x, 36);
    g.lineTo(x, 190);
    g.stroke();
  }
});

const TRIM = new THREE.MeshStandardMaterial({ color: '#0e7490', emissive: '#22d3ee', emissiveIntensity: 2.2 });
const HULL = new THREE.MeshStandardMaterial({ color: '#141a24', metalness: 0.7, roughness: 0.5 });
const PYLON = new THREE.MeshStandardMaterial({ color: '#2a3140', metalness: 0.8, roughness: 0.35 });

export class Deck {
  constructor() {
    this.group = new THREE.Group();
    this.size = '';
    this.lights = [];
    this.owned = [];
    this.floorMat = new THREE.MeshStandardMaterial({ map: deckTexture.clone(), metalness: 0.65, roughness: 0.42, color: '#c9d3e6' });
  }

  resize(w, d) {
    const key = `${w.toFixed(2)}x${d.toFixed(2)}`;
    if (key === this.size) return;
    this.size = key;
    for (const x of this.owned) x.dispose();
    this.owned = [];
    this.lights = [];
    this.group.clear();
    const own = (x) => (this.owned.push(x), x);
    const add = (geo, mat, x, y, z, { cast = false, receive = true } = {}) => {
      const m = new THREE.Mesh(geo, mat);
      m.position.set(x, y, z);
      m.castShadow = cast;
      m.receiveShadow = receive;
      this.group.add(m);
      return m;
    };

    this.floorMat.map.repeat.set(w / 4, d / 4);
    this.floorMat.map.needsUpdate = true;
    add(own(new RoundedBoxGeometry(w, 0.5, d, 3, 0.18)), this.floorMat, 0, -0.25, 0);
    add(own(new RoundedBoxGeometry(w - 1.2, 1.2, d - 1.2, 3, 0.4)), HULL, 0, -1.0, 0, { receive: false });
    add(own(new RoundedBoxGeometry(w * 0.6, 1.6, d * 0.6, 3, 0.5)), HULL, 0, -1.9, 0, { receive: false });

    const t = 0.07;
    add(own(new THREE.BoxGeometry(w - 0.5, 0.04, t)), TRIM, 0, 0.02, d / 2 - 0.25);
    add(own(new THREE.BoxGeometry(w - 0.5, 0.04, t)), TRIM, 0, 0.02, -d / 2 + 0.25);
    add(own(new THREE.BoxGeometry(t, 0.04, d - 0.5)), TRIM, w / 2 - 0.25, 0.02, 0);
    add(own(new THREE.BoxGeometry(t, 0.04, d - 0.5)), TRIM, -w / 2 + 0.25, 0.02, 0);
    add(own(new THREE.BoxGeometry(w - 1.4, 0.06, 0.05)), TRIM, 0, -0.75, d / 2 - 0.58, { receive: false });
    add(own(new THREE.BoxGeometry(0.05, 0.06, d - 1.4)), TRIM, w / 2 - 0.58, -0.75, 0, { receive: false });

    const pylonGeo = own(new THREE.CylinderGeometry(0.1, 0.16, 2.4, 12));
    const tipGeo = own(new THREE.SphereGeometry(0.11, 16, 12));
    const corners = [[-1, -1], [1, -1], [-1, 1], [1, 1]];
    corners.forEach(([sx, sz], i) => {
      const x = sx * (w / 2 - 0.55);
      const z = sz * (d / 2 - 0.55);
      add(pylonGeo, PYLON, x, 1.2, z, { cast: true });
      const mat = own(new THREE.MeshStandardMaterial({ color: '#111', emissive: i % 2 ? '#f43f5e' : '#22d3ee', emissiveIntensity: 3 }));
      add(tipGeo, mat, x, 2.45, z, { receive: false });
      this.lights.push({ mat, phase: i * 0.7 });
    });
  }

  tick(t) {
    for (const l of this.lights) l.mat.emissiveIntensity = Math.sin(t * 2.2 + l.phase) > 0.6 ? 4 : 0.4;
  }
}
