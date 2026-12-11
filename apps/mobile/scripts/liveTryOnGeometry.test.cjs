const assert = require('node:assert/strict');
const test = require('node:test');
const { buildGarmentMesh, paintGarmentMesh } = require('../src/screens/customer/liveTryOnMesh.web.ts');
const { defaultCalibration, TorsoTracker } = require('../src/screens/customer/liveTryOnOverlay.web.ts');
const { findForearmStrip } = require('../src/screens/customer/liveTryOnOcclusion.web.ts');

const size = { x: 640, y: 480 };
const torso = {
  shoulders: [{ x: 0.35, y: 0.30 }, { x: 0.65, y: 0.32 }],
  hips: [{ x: 0.39, y: 0.65 }, { x: 0.61, y: 0.65 }],
};
const neutralSleeves = [undefined, undefined];

test('garment anchors follow camera pixels and stay attached to the torso', () => {
  const full = buildGarmentMesh(torso, neutralSleeves, size, defaultCalibration);
  const half = buildGarmentMesh(torso, neutralSleeves, { x: 320, y: 240 }, defaultCalibration);
  assert.equal(full.points.length, 14);
  assert.deepEqual(full.points.map(({ x, y }) => ({ x: x / 2, y: y / 2 })), half.points);
  assert.ok(full.points[1].y < full.points[0].y);
  assert.ok(full.points[6].y > full.points[5].y);
  const reordered = { shoulders: [...torso.shoulders].reverse(), hips: [...torso.hips].reverse() };
  assert.deepEqual(buildGarmentMesh(reordered, neutralSleeves, size, defaultCalibration), full);
});

test('arm motion moves one sleeve while preserving shoulder, armpit and hem anchors', () => {
  const rest = buildGarmentMesh(torso, neutralSleeves, size, defaultCalibration);
  const elbow = { point: { x: 0.22, y: 0.25, visibility: 1 }, weight: 1 };
  const raised = buildGarmentMesh(torso, [elbow, undefined], size, defaultCalibration);
  assert.ok(raised.points[10].y < rest.points[10].y);
  assert.deepEqual(raised.points.slice(0, 10), rest.points.slice(0, 10));
  assert.deepEqual(raised.points.slice(12), rest.points.slice(12));
});

test('visible shoulder and hip-aligned hem anchors are inset from the clip padding', () => {
  const tiltedHips = { ...torso, hips: [{ x: 0.39, y: 0.62 }, { x: 0.61, y: 0.69 }] };
  const mesh = buildGarmentMesh(tiltedHips, neutralSleeves, size, defaultCalibration);
  const [nearShoulder, farShoulder, , rightHem, leftHem] = mesh.torso;
  assert.ok(nearShoulder.x > mesh.points[0].x && farShoulder.x < mesh.points[4].x);
  assert.ok(rightHem.y < mesh.points[6].y && leftHem.y < mesh.points[7].y);
  assert.ok(rightHem.y - leftHem.y > 15);
  assert.ok(rightHem.y - leftHem.y < 45);
});

test('a cuff stays on the upper arm and moves continuously as a person raises their arm', () => {
  const straightTorso = {
    ...torso,
    shoulders: [{ x: 0.35, y: 0.30 }, { x: 0.65, y: 0.30 }],
  };
  const start = straightTorso.shoulders[0];
  let previous;
  let first;
  for (let i = 0; i <= 72; i += 1) {
    const angle = 1.25 - i * 0.025;
    const elbow = { x: start.x - Math.cos(angle) * 126 / size.x,
      y: start.y + Math.sin(angle) * 126 / size.y, visibility: 1 };
    const mesh = buildGarmentMesh(straightTorso, [{ point: elbow, weight: 1 }, undefined], size, defaultCalibration);
    assert.ok(mesh);
    const [a, b] = mesh.points.slice(10, 12);
    const cuff = { x: (a.x + b.x) * 0.5, y: (a.y + b.y) * 0.5 };
    assert.ok(Math.hypot(cuff.x - start.x * size.x, cuff.y - start.y * size.y) < 100);
    assert.ok(Math.hypot(a.x - b.x, a.y - b.y) < 68);
    if (previous) assert.ok(Math.hypot(cuff.x - previous.x, cuff.y - previous.y) < 5);
    first ??= cuff;
    previous = cuff;
  }
  assert.ok(previous.y < first.y - 30);

  const almostHidden = (distance) => buildGarmentMesh(straightTorso, [{
    point: { x: start.x - distance / size.x, y: start.y, visibility: 1 }, weight: 1,
  }, undefined], size, defaultCalibration).points[10];
  const before = almostHidden(34);
  const after = almostHidden(35);
  assert.ok(Math.hypot(before.x - after.x, before.y - after.y) < 3);
});

test('the mesh paints 13 finite, non-flipped triangles and preserves torso texture when either sleeve moves', () => {
  const noop = () => {};
  const paintTransforms = (mesh) => {
    const transforms = [];
    let draws = 0;
    paintGarmentMesh({
      save: noop, restore: noop, beginPath: noop, closePath: noop, clip: noop,
      moveTo: noop, lineTo: noop, transform: (...matrix) => transforms.push(matrix),
      drawImage: () => { draws += 1; },
    }, { naturalWidth: 1254, naturalHeight: 1254 }, mesh);
    assert.equal(draws, 13);
    assert.ok(transforms.every(([a, b, c, d, x, y]) => [a, b, c, d, x, y].every(Number.isFinite) && a * d - b * c > 0));
    return transforms;
  };
  const rest = paintTransforms(buildGarmentMesh(torso, neutralSleeves, size, defaultCalibration));
  const arms = [
    { point: { x: 0.20, y: 0.19, visibility: 1 }, weight: 1 },
    { point: { x: 0.84, y: 0.32, visibility: 1 }, weight: 1 },
  ];
  const up = paintTransforms(buildGarmentMesh(torso, arms, size, defaultCalibration));
  assert.deepEqual(up.slice(0, 9), rest.slice(0, 9));
  assert.notDeepEqual(up.slice(9), rest.slice(9));
});

test('invalid pose geometry requests the affine fallback before painting', () => {
  assert.equal(buildGarmentMesh({ ...torso, shoulders: [torso.shoulders[0], torso.shoulders[0]] },
    neutralSleeves, size, defaultCalibration), undefined);
  assert.equal(buildGarmentMesh({ ...torso, hips: [...torso.hips].reverse() },
    neutralSleeves, size, defaultCalibration), undefined);
});

test('a narrow shoulder pose from MediaPipe video keeps both sleeve panels valid', () => {
  const videoTorso = {
    shoulders: [{ x: 0.53966, y: 0.42590 }, { x: 0.45437, y: 0.43728 }],
    hips: [{ x: 0.51655, y: 0.63299 }, { x: 0.46777, y: 0.63046 }],
  };
  const elbows = [
    { point: { x: 0.62433, y: 0.43009, visibility: 0.998 }, weight: 1 },
    { point: { x: 0.37452, y: 0.42151, visibility: 0.983 }, weight: 1 },
  ];
  const mesh = buildGarmentMesh(videoTorso, elbows, size, defaultCalibration);
  assert.ok(mesh);
  const rest = buildGarmentMesh(videoTorso, neutralSleeves, size, defaultCalibration);
  assert.ok(rest);
  assert.deepEqual(mesh.points.slice(0, 10), rest.points.slice(0, 10));
  assert.notDeepEqual(mesh.points.slice(10, 12), rest.points.slice(10, 12));
  assert.notDeepEqual(mesh.points.slice(12), rest.points.slice(12));
});

test('elbow EMA decays on missing joints and resets after losing the torso', () => {
  const tracker = new TorsoTracker();
  const pose = Array.from({ length: 25 }, () => ({ x: 0.3, y: 0.4, visibility: 1 }));
  tracker.update(pose, 1, 0, defaultCalibration, true);
  pose[13] = { x: 0.4, y: 0.4, visibility: 1 };
  tracker.update(pose, 1, 25, defaultCalibration, true);
  const moved = tracker.sleeve(0, 25);
  assert.ok(moved.point.x > 0.3 && moved.point.x < 0.4);
  pose[13] = { ...pose[13], visibility: 0 };
  tracker.update(pose, 1, 100, defaultCalibration, true);
  assert.ok(tracker.sleeve(0, 100).weight < 1);
  assert.equal(tracker.sleeve(0, 205), undefined);
  tracker.update([], 0, 210, defaultCalibration, true);
  pose[13] = { x: 0.6, y: 0.4, visibility: 1 };
  tracker.update(pose, 1, 220, defaultCalibration, true);
  assert.equal(tracker.sleeve(0, 220).point.x, 0.6);
});

test('forearm strips require overlap, consistent pixels and an exposed reference', () => {
  const mesh = buildGarmentMesh(torso, neutralSleeves, size, defaultCalibration);
  const arm = { elbow: { x: 150, y: 255 }, dx: 185, dy: 0, length: 185, radius: 7 };
  const samples = Uint8ClampedArray.from(Array.from({ length: 42 }, () => [184, 137, 112, 255]).flat());
  const [start, end] = findForearmStrip(mesh, arm, samples);
  assert.ok(start > 3 && end <= 10);
  assert.equal(findForearmStrip(mesh, { ...arm, elbow: { x: 150, y: 340 } }, samples), undefined);
  assert.equal(findForearmStrip(mesh, { ...arm, elbow: { x: 260, y: 255 }, dx: 90, length: 90 }, samples), undefined);
  for (let row = 0; row < 3; row++) {
    for (let column = 3; column <= 10; column++) {
      samples.set([20, 34, 42, 255], (row * 14 + column) * 4);
    }
  }
  assert.equal(findForearmStrip(mesh, arm, samples), undefined);
});
