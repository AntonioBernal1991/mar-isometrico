// ===================== LUCES / CIELO =====================
let tod = 0.42;
const css = document.body.style;
function lerpC(a, b, t) { return new THREE.Color(a).lerp(new THREE.Color(b), t); }
function updateSun() {
  const elevS = THREE.MathUtils.lerp(0.04, 1.15, Math.sin(tod * Math.PI));
  const az = -1.0 + tod * 2.2;
  const s = new THREE.Vector3(Math.cos(elevS) * Math.sin(az), Math.sin(elevS), Math.cos(elevS) * Math.cos(az)).normalize();
  uniforms.uSun.value.copy(s);
  const day = THREE.MathUtils.smoothstep(elevS, 0.05, 0.6);
  uniforms.uSunCol.value.copy(lerpC(0xff8a3d, 0xfff3e0, day)).multiplyScalar(0.6 + 0.6 * day);
  uniforms.uZenith.value.copy(lerpC(0x1b2a4a, 0x2f6fb5, day));
  uniforms.uHorizon.value.copy(lerpC(0xf2a86b, 0xb9d6ee, day));
  sunLight.position.copy(s).multiplyScalar(100); sunLight.color.copy(uniforms.uSunCol.value);
  sunLight.intensity = 0.6 + 1.2 * day; hemi.intensity = 0.35 + 0.4 * day;
  const top = "#" + lerpC(0x0f1a30, 0x5a8fc4, day).getHexString(), bot = "#" + lerpC(0xe59a62, 0xdbe8f2, day).getHexString();
  css.background = `linear-gradient(${top}, ${bot})`;
}
updateSun();

// ===================== BOYAS AMARRADAS (muelle al fondo) =====================
const moorings = [];
for (const [x, z, c] of [[-55, -40, 0xff5a1f], [60, 35, 0xffd21f], [35, -65, 0xff5a1f], [-40, 60, 0xffd21f]]) {
  const g = new THREE.Group();
  const b1 = new THREE.Mesh(new THREE.CylinderGeometry(1.4, 1.8, 3, 16), M(c, 0.6));
  const b2 = new THREE.Mesh(new THREE.ConeGeometry(1.0, 2, 16), M(c, 0.6)); b2.position.y = 2.4; g.add(b1, b2); scene.add(g);
  const b = new Body(g, { half: new THREE.Vector3(1.6, 1.5, 1.6), vol: 3.14 * 1.6 * 1.6 * 3, density: 0.35, radius: 2.2, pts: boxPts(1.6, 1.5, 1.6), colH: 2.2, drag: 1.5 });
  b.kind = "buoy"; b.pos.set(x, 0, z); bodies.push(b);
  const rope = new THREE.Line(new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(), new THREE.Vector3()]), new THREE.LineBasicMaterial({ color: 0x223322 }));
  scene.add(rope); moorings.push({ b, anchor: new THREE.Vector3(x, FLOOR, z), rope });
}
function mooringForces() {
  for (const m of moorings) {
    const bottom = m.b.worldPt(new THREE.Vector3(0, -1.5, 0), new THREE.Vector3());
    const d = tmpV.subVectors(m.anchor, bottom), L = d.length(), rest = DEPTH + 1;
    if (L > rest) m.b.applyAt(d.normalize().multiplyScalar((L - rest) * m.b.mass * 8), bottom);
    const pa = m.rope.geometry.attributes.position; pa.setXYZ(0, m.anchor.x, m.anchor.y, m.anchor.z); pa.setXYZ(1, bottom.x, bottom.y, bottom.z); pa.needsUpdate = true;
  }
}

// ===================== CONTROLES =====================
const keys = {};
addEventListener("keydown", e => { keys[e.key.toLowerCase()] = true; if (e.key.startsWith("Arrow") || e.key === " ") e.preventDefault(); });
addEventListener("keyup", e => { keys[e.key.toLowerCase()] = false; });
const $ = id => document.getElementById(id);
let tool = "barril";
document.querySelectorAll("[data-tool]").forEach(b => b.onclick = () => { tool = b.dataset.tool;
  document.querySelectorAll("[data-tool]").forEach(x => x.classList.toggle("on", x === b)); });
const ray = new THREE.Raycaster(), ndc = new THREE.Vector2(), plane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
function pickWater(e) {
  ndc.set(e.clientX / innerWidth * 2 - 1, -(e.clientY / innerHeight) * 2 + 1);
  ray.setFromCamera(ndc, camera); const p = new THREE.Vector3();
  return ray.ray.intersectPlane(plane, p) && Math.abs(p.x) < HALF - 3 && Math.abs(p.z) < HALF - 3 ? p : null;
}
let drag = null;
renderer.domElement.addEventListener("pointerdown", e => { drag = { x: e.clientX, y: e.clientY, az: azim, el: elev, moved: false }; });
addEventListener("pointermove", e => { if (!drag) return;
  if (Math.hypot(e.clientX - drag.x, e.clientY - drag.y) > 6) drag.moved = true;
  if (!drag.moved) return;
  azim = drag.az - (e.clientX - drag.x) * 0.006;
  elev = THREE.MathUtils.clamp(drag.el + (e.clientY - drag.y) * 0.004, 0.25, 1.25); placeCamera(); });
addEventListener("pointerup", e => {
  if (drag && !drag.moved && e.target === renderer.domElement) {
    const p = pickWater(e);
    if (p) {
      if (tool === "onda") { splash(p.x, surfaceAt(p.x, p.z, uniforms.uTime.value), p.z, 14, 2); disturb(p.x, p.z, 5, -2.2);
        for (const b of bodies) { const d = tmpV.subVectors(b.pos, p); d.y = 0; const L = d.length(); if (L < 18 && L > 0.1) b.vel.addScaledVector(d.normalize(), (18 - L) * 0.6).y += (18 - L) * 0.25; } }
      else spawn(tool, p.x, 28 + Math.random() * 6, p.z);
    }
  }
  drag = null;
});
renderer.domElement.addEventListener("wheel", e => { zoom = THREE.MathUtils.clamp(zoom * (e.deltaY > 0 ? 0.9 : 1.1), 0.6, 5); fitCamera(); e.preventDefault(); }, { passive: false });
addEventListener("resize", () => { renderer.setSize(innerWidth, innerHeight); fitCamera(); });
$("wind").oninput = e => { wind = +e.target.value / 100; updateWaves(); $("windv").textContent = ["Calma", "Brisa", "Moderado", "Fuerte", "Temporal"][Math.min(4, Math.floor(wind * 5))]; };
$("tod").oninput = e => { tod = +e.target.value / 100; updateSun(); };
$("follow").onchange = e => { if (!e.target.checked) { target.set(0, 0, 0); placeCamera(); } };
$("clearb").onclick = () => { for (let i = bodies.length - 1; i >= 0; i--) if (!["boat", "buoy"].includes(bodies[i].kind)) { scene.remove(bodies[i].mesh); bodies.splice(i, 1); } };
$("wind").dispatchEvent(new Event("input"));
document.querySelectorAll("[data-k]").forEach(b => {
  const k = b.dataset.k;
  b.addEventListener("pointerdown", e => { keys[k] = true; e.stopPropagation(); });
  b.addEventListener("pointerup", () => keys[k] = false); b.addEventListener("pointerleave", () => keys[k] = false);
});
// unos objetos al empezar
for (const [k, x, z] of [["barril", 20, 15], ["caja", -18, 22], ["pelota", 12, -20], ["barril", -25, -12]]) spawn(k, x, 3, z);

// ===================== BUCLE =====================
function simulate(dt, t) {
  const SUB = 3, h = dt / SUB;
  for (let s = 0; s < SUB; s++) {
    boatControl(h, t);
    mooringForces();
    for (const b of bodies) buoyancy(b, t, h);
    for (const b of bodies) integrate(b, h);
    for (let i = 0; i < bodies.length; i++) for (let j = i + 1; j < bodies.length; j++) pairCollide(bodies[i], bodies[j]);
    for (const b of bodies) contacts(b);
  }
  for (const sp of splashQueue) splash(...sp); splashQueue = [];
}
const clock = new THREE.Clock();
let hfAcc = 0;
function animate() {
  if (window.PAUSE) { requestAnimationFrame(animate); return; }
  const dt = Math.min(clock.getDelta(), 1 / 30), t = clock.elapsedTime;
  uniforms.uTime.value = t;
  // lluvia
  if ($("rain").checked) for (let k = 0; k < 6; k++) {
    const x = (Math.random() * 2 - 1) * (HALF - 2), z = (Math.random() * 2 - 1) * (HALF - 2);
    disturb(x, z, 1.3, -0.08 - Math.random() * 0.08);
    if (Math.random() < 0.5) emit(x, surfaceAt(x, z, t) + 0.3, z, (Math.random() - .5), 2 + Math.random() * 2, (Math.random() - .5));
  }
  simulate(dt, t);
  for (const b of bodies) { b.mesh.position.copy(b.pos); b.mesh.quaternion.copy(b.q); }
  // ondas
  hfAcc += dt; let n = 0;
  while (hfAcc > 1 / 60 && n < 3) { hfStep(); hfAcc -= 1 / 60; n++; }
  hfUpload();
  updateParticles(dt, t);
  if ($("follow").checked) { target.lerp(new THREE.Vector3(boat.pos.x, 0, boat.pos.z), 0.06); placeCamera(); }
  camera.getWorldDirection(uniforms.uView.value); uniforms.uView.value.negate();
  renderer.render(scene, camera);
  requestAnimationFrame(animate);
}
animate();
