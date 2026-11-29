// ===================== FÍSICA =====================
const G = 9.8, RHO = 1.0, FLOOR = -DEPTH, WALL = HALF - 0.8;
const tmpV = new THREE.Vector3(), tmpV2 = new THREE.Vector3(), tmpQ = new THREE.Quaternion(), tmpM = new THREE.Matrix3();

// velocidad orbital del agua (derivada temporal de las olas de Gerstner)
function waterVel(x, z, t, out) {
  let vx = 0, vy = 0, vz = 0;
  for (const w of waves) {
    const k = 2 * Math.PI / w.w, c = Math.sqrt(9.8 / k), a = w.z / k, f = k * (w.x * x + w.y * z - c * t);
    const s = Math.sin(f), co = Math.cos(f);
    vx += w.x * a * k * c * s; vz += w.y * a * k * c * s; vy += -a * k * c * co;
  }
  return out.set(vx, vy, vz);
}

class Body {
  constructor(mesh, opts) {
    this.mesh = mesh; this.half = opts.half; // semiextensiones (x,y,z)
    this.vol = opts.vol; this.mass = opts.density * opts.vol;
    this.radius = opts.radius; this.kind = opts.kind || "obj";
    const h = this.half, m = this.mass;
    this.Iinv = new THREE.Vector3(3 / (m * (h.y * h.y + h.z * h.z)), 3 / (m * (h.x * h.x + h.z * h.z)), 3 / (m * (h.x * h.x + h.y * h.y)));
    this.pos = new THREE.Vector3(); this.vel = new THREE.Vector3();
    this.q = new THREE.Quaternion(); this.w = new THREE.Vector3();
    this.pts = opts.pts; // puntos de flotación en coordenadas locales
    this.wasIn = this.pts.map(() => false);
    this.force = new THREE.Vector3(); this.torque = new THREE.Vector3();
    this.colH = opts.colH || Math.min(h.x, h.y, h.z) * 2; // altura de "columna" de cada punto
    this.drag = opts.drag || 2.0; this.angDrag = opts.angDrag || 1.5;
  }
  applyAt(F, p) { this.force.add(F); tmpV2.subVectors(p, this.pos).cross(F); this.torque.add(tmpV2); }
  worldPt(lp, out) { return out.copy(lp).applyQuaternion(this.q).add(this.pos); }
  velAt(p, out) { tmpV2.subVectors(p, this.pos); return out.copy(this.w).cross(tmpV2).add(this.vel); }
  // impulso en un punto (contactos)
  impulseAt(J, p) {
    this.vel.addScaledVector(J, 1 / this.mass);
    tmpV2.subVectors(p, this.pos).cross(J);
    this.w.add(this.worldInvI(tmpV2));
  }
  worldInvI(v) { // R * Iinv * R^T * v
    const l = v.clone().applyQuaternion(tmpQ.copy(this.q).invert());
    l.multiply(this.Iinv); return l.applyQuaternion(this.q);
  }
}
const bodies = [];
const wp = new THREE.Vector3(), pv = new THREE.Vector3(), wv = new THREE.Vector3(), Fv = new THREE.Vector3(), rel = new THREE.Vector3();
let splashQueue = [];

function buoyancy(b, t, dt) {
  const n = b.pts.length, perPt = RHO * G * b.vol / n;
  let sub = 0;
  for (let i = 0; i < n; i++) {
    b.worldPt(b.pts[i], wp);
    const water = surfaceAt(wp.x, wp.z, t);
    const depth = water - wp.y;
    const frac = Math.min(1, Math.max(0, depth / b.colH + 0.5));
    const isIn = depth > 0;
    if (frac > 0) {
      sub += frac;
      // empuje de Arquímedes
      b.applyAt(Fv.set(0, perPt * frac, 0), wp);
      // arrastre relativo al agua (el agua en movimiento arrastra el objeto)
      b.velAt(wp, pv); waterVel(wp.x, wp.z, t, wv);
      rel.subVectors(wv, pv);
      b.applyAt(Fv.copy(rel).multiplyScalar(b.drag * RHO * b.vol / n * frac), wp);
    }
    // entrar en el agua: salpicadura y ondas
    if (isIn && !b.wasIn[i]) {
      b.velAt(wp, pv);
      if (pv.y < -2.5) splashQueue.push([wp.x, water, wp.z, -pv.y, Math.min(3, b.mass / n)]);
    }
    b.wasIn[i] = isIn;
  }
  const sf = sub / n;
  // el objeto empuja el agua al moverse: genera ondas a su alrededor
  if (sf > 0.02 && sf < 0.98 && b.kind !== "boat") {
    const sp = Math.hypot(b.vel.x, b.vel.z), push = (-b.vel.y * 0.5 + sp * 0.25) * Math.min(1, b.vol / 40) * dt;
    if (Math.abs(push) > 0.0005) for (let a = 0; a < 6; a++) {
      const ang = a / 6 * Math.PI * 2; disturb(b.pos.x + Math.cos(ang) * b.radius * 1.3, b.pos.z + Math.sin(ang) * b.radius * 1.3, 1.6, push * 0.6);
    }
  }
  b.w.multiplyScalar(Math.max(0, 1 - b.angDrag * sf * dt));
  return sf;
}

function contacts(b) {
  // fondo y paredes del acuario
  for (const lp of b.pts) {
    b.worldPt(lp, wp);
    const checks = [[wp.y - (FLOOR + 0.2), 0, 1, 0], [WALL - wp.x, -1, 0, 0], [wp.x + WALL, 1, 0, 0], [WALL - wp.z, 0, 0, -1], [wp.z + WALL, 0, 0, 1]];
    for (const [pen, nx, ny, nz] of checks) {
      if (pen >= 0) continue;
      const n = tmpV.set(nx, ny, nz);
      b.pos.addScaledVector(n, -pen * 0.8); b.worldPt(lp, wp);
      b.velAt(wp, pv); const vn = pv.dot(n);
      if (vn < 0) {
        const J = n.clone().multiplyScalar(-vn * 1.2 * b.mass * 0.5);
        // fricción
        const vt = pv.clone().addScaledVector(n, -vn);
        J.addScaledVector(vt, -0.25 * b.mass);
        b.impulseAt(J, wp);
      }
    }
  }
}

function pairCollide(a, b) {
  const d = tmpV.subVectors(b.pos, a.pos), dist = d.length(), R = a.radius + b.radius;
  if (dist >= R || dist < 1e-4) return;
  const n = d.multiplyScalar(1 / dist), pen = R - dist, ma = 1 / a.mass, mb = 1 / b.mass;
  a.pos.addScaledVector(n, -pen * ma / (ma + mb)); b.pos.addScaledVector(n, pen * mb / (ma + mb));
  const vn = tmpV2.subVectors(b.vel, a.vel).dot(n);
  if (vn < 0) { const j = -1.4 * vn / (ma + mb); a.vel.addScaledVector(n, -j * ma); b.vel.addScaledVector(n, j * mb);
    a.w.addScaledVector(tmpV2.set(n.z, 0, -n.x), j * ma * 0.05); b.w.addScaledVector(tmpV2.set(-n.z, 0, n.x), j * mb * 0.05); }
}

function integrate(b, dt) {
  b.force.y -= b.mass * G;
  b.vel.addScaledVector(b.force, dt / b.mass);
  b.w.add(b.worldInvI(b.torque).multiplyScalar(dt));
  const wl = b.w.length(); if (wl > 6) b.w.multiplyScalar(6 / wl);
  b.pos.addScaledVector(b.vel, dt);
  tmpQ.set(b.w.x * dt * 0.5, b.w.y * dt * 0.5, b.w.z * dt * 0.5, 0).multiply(b.q);
  b.q.x += tmpQ.x; b.q.y += tmpQ.y; b.q.z += tmpQ.z; b.q.w += tmpQ.w; b.q.normalize();
  b.force.set(0, 0, 0); b.torque.set(0, 0, 0);
}

// ===================== OBJETOS =====================
const M = (c, r = 0.7, m = 0) => new THREE.MeshStandardMaterial({ color: c, roughness: r, metalness: m });
function boxPts(hx, hy, hz, s = 0.85) {
  const p = []; for (const x of [-1, 1]) for (const y of [-1, 1]) for (const z of [-1, 1]) p.push(new THREE.Vector3(x * hx * s, y * hy * s, z * hz * s));
  p.push(new THREE.Vector3(0, 0, 0)); return p;
}
const KINDS = {
  barril: () => {
    const g = new THREE.Group(), r = 1.5, h = 4.2;
    const c = new THREE.Mesh(new THREE.CylinderGeometry(r, r, h, 20), M(0x8a3b1e, 0.6));
    const ring = (y) => { const m = new THREE.Mesh(new THREE.TorusGeometry(r * 1.01, 0.12, 6, 24), M(0x444444, 0.4, 0.6)); m.rotation.x = Math.PI / 2; m.position.y = y; return m; };
    g.add(c, ring(h * 0.3), ring(-h * 0.3));
    g.rotation.set(0, 0, 0);
    return { mesh: g, half: new THREE.Vector3(r, h / 2, r), vol: Math.PI * r * r * h, density: 0.42, radius: 2.3, pts: boxPts(r, h / 2, r), colH: 2.4 };
  },
  caja: () => {
    const s = 3.2, g = new THREE.Mesh(new THREE.BoxGeometry(s, s, s), M(0xb07a3e, 0.85));
    const e = new THREE.LineSegments(new THREE.EdgesGeometry(new THREE.BoxGeometry(s * 1.01, s * 1.01, s * 1.01)), new THREE.LineBasicMaterial({ color: 0x5a3a18 }));
    const grp = new THREE.Group(); grp.add(g, e);
    return { mesh: grp, half: new THREE.Vector3(s / 2, s / 2, s / 2), vol: s * s * s, density: 0.6, radius: 2.2, pts: boxPts(s / 2, s / 2, s / 2), colH: 2.2 };
  },
  pelota: () => {
    const r = 1.7, cv = document.createElement("canvas"); cv.width = 128; cv.height = 64;
    const x = cv.getContext("2d"), cols = ["#e63946", "#ffffff", "#1d70b8", "#ffffff", "#f4c20d", "#ffffff"];
    cols.forEach((c, i) => { x.fillStyle = c; x.fillRect(i * 128 / 6, 0, 128 / 6 + 1, 64); });
    const tex = new THREE.CanvasTexture(cv); tex.encoding = THREE.sRGBEncoding;
    const m = new THREE.Mesh(new THREE.SphereGeometry(r, 28, 18), new THREE.MeshStandardMaterial({ map: tex, roughness: 0.35 }));
    return { mesh: m, half: new THREE.Vector3(r, r, r), vol: 4.19 * r * r * r, density: 0.08, radius: r, pts: boxPts(r, r, r, 0.6), colH: 2.0, drag: 0.8 };
  },
  piedra: () => {
    const r = 1.6, m = new THREE.Mesh(new THREE.DodecahedronGeometry(r, 0), M(0x6b6f73, 0.95));
    m.scale.set(1.2, 0.8, 1);
    return { mesh: m, half: new THREE.Vector3(r, r * 0.8, r), vol: 4.19 * r * r * r * 0.8, density: 2.6, radius: r * 1.1, pts: boxPts(r, r * 0.8, r, 0.7), colH: 1.6, drag: 0.5 };
  }
};
function spawn(kind, x, y, z) {
  const d = KINDS[kind](); scene.add(d.mesh);
  const b = new Body(d.mesh, d); b.kind = kind;
  b.pos.set(x, y, z); b.q.setFromEuler(new THREE.Euler(Math.random() * 3, Math.random() * 3, Math.random() * 3));
  b.w.set((Math.random() - .5) * 2, (Math.random() - .5) * 2, (Math.random() - .5) * 2);
  bodies.push(b);
  const objs = bodies.filter(o => o.kind !== "boat");
  if (objs.length > 30) { const old = objs[0]; scene.remove(old.mesh); bodies.splice(bodies.indexOf(old), 1); }
  return b;
}

// ===================== BARCO (cuerpo rígido) =====================
const boatMesh = new THREE.Group();
{
  const hullShape = new THREE.Shape();
  hullShape.moveTo(-2.6, -6); hullShape.lineTo(2.6, -6); hullShape.lineTo(2.9, 2.5); hullShape.quadraticCurveTo(2.4, 6.2, 0, 8.2);
  hullShape.quadraticCurveTo(-2.4, 6.2, -2.9, 2.5); hullShape.lineTo(-2.6, -6);
  const hullGeo = new THREE.ExtrudeGeometry(hullShape, { depth: 2.4, bevelEnabled: true, bevelThickness: 0.5, bevelSize: 0.4, bevelSegments: 2 });
  hullGeo.rotateX(Math.PI / 2); hullGeo.translate(0, 0.2, -1);
  boatMesh.add(new THREE.Mesh(hullGeo, M(0xf2f2ee, 0.5)));
  const stripe = new THREE.Mesh(hullGeo.clone(), M(0xb22222, 0.6)); stripe.scale.set(1.02, 0.3, 1.02); stripe.position.y = -1.1; boatMesh.add(stripe);
  const deck = new THREE.Mesh(new THREE.BoxGeometry(4.6, 0.3, 11), M(0x9c6b3f, 0.8)); deck.position.set(0, 0.35, -0.4); boatMesh.add(deck);
  const cabin = new THREE.Mesh(new THREE.BoxGeometry(3.4, 2.4, 4), M(0xffffff, 0.4)); cabin.position.set(0, 1.7, -3); boatMesh.add(cabin);
  const glass = new THREE.Mesh(new THREE.BoxGeometry(3.5, 0.9, 4.05), M(0x223344, 0.1, 0.6)); glass.position.set(0, 2.2, -3); boatMesh.add(glass);
  const roof = new THREE.Mesh(new THREE.BoxGeometry(3.8, 0.3, 4.6), M(0x1f4e79, 0.6)); roof.position.set(0, 3.05, -3); boatMesh.add(roof);
  const mast = new THREE.Mesh(new THREE.CylinderGeometry(0.12, 0.12, 4), M(0xcccccc)); mast.position.set(0, 5, -3.5); boatMesh.add(mast);
}
scene.add(boatMesh);
const boatPts = [];
for (const z of [-6, -3, 0, 3, 5.5]) for (const x of [-2.4, 2.4]) boatPts.push(new THREE.Vector3(x * (z > 4 ? 0.6 : 1), -1.6, z));
boatPts.push(new THREE.Vector3(0, -1.6, 7.6));
const boat = new Body(boatMesh, { half: new THREE.Vector3(2.9, 1.8, 7), vol: 5.8 * 3.0 * 14 * 0.8, density: 0.38, radius: 4, pts: boatPts, colH: 3.0, drag: 0.6, angDrag: 2.5 });
boat.kind = "boat"; boat.pos.set(0, 0, 0); boat.q.setFromAxisAngle(new THREE.Vector3(0, 1, 0), 0.6);
bodies.push(boat);
const boatCtl = { throttle: 0 };
function boatControl(dt, t) {
  const fwd = keys["w"] || keys["arrowup"], back = keys["s"] || keys["arrowdown"];
  const left = keys["a"] || keys["arrowleft"], right = keys["d"] || keys["arrowright"];
  const target = fwd ? 1 : back ? -0.5 : 0;
  boatCtl.throttle += (target - boatCtl.throttle) * Math.min(1, dt * 2.5);
  const f = tmpV.set(0, 0, 1).applyQuaternion(boat.q); f.y = 0; f.normalize();
  const sternP = boat.worldPt(new THREE.Vector3(0, -1.4, -6.5), new THREE.Vector3());
  const sternIn = surfaceAt(sternP.x, sternP.z, t) > sternP.y - 0.5; // la hélice solo empuja dentro del agua
  if (sternIn) {
    boat.force.addScaledVector(f, boatCtl.throttle * boat.mass * 24);
    // timón: par de giro proporcional a la velocidad
    const spd = boat.vel.dot(f);
    const steer = ((left ? 1 : 0) - (right ? 1 : 0));
    boat.torque.y += steer * boat.mass * (6 + Math.abs(spd) * 2.2) * Math.sign(spd >= -0.5 ? 1 : -1);
    // hélice: espuma
    if (Math.abs(boatCtl.throttle) > 0.2) disturb(sternP.x, sternP.z, 2.0, -0.006 * Math.abs(boatCtl.throttle));
  }
  // quilla: el barco no derrapa de lado
  const side = tmpV2.set(1, 0, 0).applyQuaternion(boat.q); side.y = 0; side.normalize();
  const vs = boat.vel.dot(side);
  boat.force.addScaledVector(side, -vs * boat.mass * 2.2);
  // ola de proa
  const spd = Math.hypot(boat.vel.x, boat.vel.z);
  if (spd > 1) {
    const bow = boat.worldPt(new THREE.Vector3(0, -1, 7.5), new THREE.Vector3());
    disturb(bow.x, bow.z, 2.6, 0.0035 * spd * dt * 60);
    for (const sgn of [-1, 1]) { const s = boat.worldPt(new THREE.Vector3(sgn * 3, -1, 2), new THREE.Vector3()); disturb(s.x, s.z, 1.8, 0.002 * spd * dt * 60); }
  }
}

// ===================== SALPICADURAS =====================
const MAXP = 2500;
const pPos = new Float32Array(MAXP * 3), pVel = new Float32Array(MAXP * 3), pLife = new Float32Array(MAXP);
const pGeo = new THREE.BufferGeometry(); pGeo.setAttribute("position", new THREE.BufferAttribute(pPos, 3));
const pMat = new THREE.PointsMaterial({ color: 0xeaf6fb, size: 3.2, sizeAttenuation: false, transparent: true, opacity: 0.85, depthWrite: false });
const points = new THREE.Points(pGeo, pMat); points.frustumCulled = false; scene.add(points);
let pNext = 0;
function emit(x, y, z, vx, vy, vz) { const i = pNext++ % MAXP; pPos.set([x, y, z], i * 3); pVel.set([vx, vy, vz], i * 3); pLife[i] = 1; }
function splash(x, y, z, speed, mass) {
  const n = Math.min(160, Math.floor(speed * 6 * Math.sqrt(mass + 0.3)));
  for (let k = 0; k < n; k++) {
    const a = Math.random() * Math.PI * 2, r = Math.random();
    const hs = (1.5 + Math.random() * 4) * Math.min(2.2, speed / 8), vs = (2 + Math.random() * 9) * Math.min(2.5, speed / 7);
    emit(x + Math.cos(a) * r, y + 0.2, z + Math.sin(a) * r, Math.cos(a) * hs, vs, Math.sin(a) * hs);
  }
  disturb(x, z, 2.5 + Math.min(3, mass * 0.3), -Math.min(0.5, speed * 0.015 * Math.sqrt(mass + 0.5)));
}
function updateParticles(dt, t) {
  for (let i = 0; i < MAXP; i++) {
    if (pLife[i] <= 0) { pPos[i * 3 + 1] = -9999; continue; }
    pVel[i * 3 + 1] -= G * 1.4 * dt;
    pPos[i * 3] += pVel[i * 3] * dt; pPos[i * 3 + 1] += pVel[i * 3 + 1] * dt; pPos[i * 3 + 2] += pVel[i * 3 + 2] * dt;
    pLife[i] -= dt * 0.25;
    const x = pPos[i * 3], y = pPos[i * 3 + 1], z = pPos[i * 3 + 2];
    if (pVel[i * 3 + 1] < 0 && y < 8) {
      if (Math.abs(x) > HALF || Math.abs(z) > HALF) { if (y < -DEPTH - 10) pLife[i] = 0; continue; }
      if (y < gerstner(x, z, t, _d).y + hfAt(x, z)) { pLife[i] = 0; if ((i & 7) === 0) disturb(x, z, 1.2, -0.03); }
    }
  }
  pGeo.attributes.position.needsUpdate = true;
}
