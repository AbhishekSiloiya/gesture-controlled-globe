import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {
  buildCalibratedSettings,
  CALIBRATION_PRESETS,
  HandCalibrator,
} from '../src/calibration.mjs';
import { AirExploreController, GlobeController } from '../src/gestures.mjs';
import {
  latLonToScreen,
  orientationForLatLon,
  screenToLatLon,
  wrapLonDeg,
} from '../src/projection.mjs';
import { findRegionAt } from '../src/regions.mjs';
import { sampleHand } from '../src/replay.mjs';

const geojson = JSON.parse(
  fs.readFileSync(new URL('../data/geography/regions.geojson', import.meta.url), 'utf8'),
);
const oceania = JSON.parse(
  fs.readFileSync(new URL('../data/discovery/regions/oceania.json', import.meta.url), 'utf8'),
);
const countries = JSON.parse(
  fs.readFileSync(new URL('../data/geography/countries.geojson', import.meta.url), 'utf8'),
);

test('projection round-trips lat/lon across hemispheres and the antimeridian', () => {
  const cases = [
    { lat: -25.27, lon: 133.77 }, // Australia
    { lat: -41.29, lon: 174.78 }, // Wellington, NZ
    { lat: -18.14, lon: 178.44 }, // Fiji near +180
    { lat: 51.5, lon: -0.12 },    // London
    { lat: 40.7, lon: -74.0 },    // New York
  ];
  for (const pt of cases) {
    const orient = orientationForLatLon(pt.lat, pt.lon);
    const state = { visible: true, x: 0.5, y: 0.5, diameter: 0.8, ...orient };
    const screen = latLonToScreen(pt.lat, pt.lon, 1000, 625, state);
    assert.equal(screen.visible, true);
    const back = screenToLatLon(screen.x, screen.y, 1000, 625, state);
    assert.ok(back);
    assert.ok(Math.abs(back.lat - pt.lat) < 0.05);
    assert.ok(Math.abs(wrapLonDeg(back.lon - pt.lon)) < 0.05);

    // Opposite side of the planet must be culled.
    const far = latLonToScreen(-pt.lat, wrapLonDeg(pt.lon + 180), 1000, 625, state);
    assert.equal(far.visible, false);
  }
  const offGlobe = screenToLatLon(10, 10, 1000, 625, {
    visible: true, x: 0.5, y: 0.5, diameter: 0.8, yaw: 0, pitch: 0,
  });
  assert.equal(offGlobe, null);
});

test('Natural Earth regions lookup hits continents, Oceania islands, and misses ocean', () => {
  assert.equal(findRegionAt(geojson, -25.3, 134.0)?.id, 'oceania');       // Australia
  assert.equal(findRegionAt(geojson, -41.3, 174.8)?.id, 'oceania');       // NZ
  assert.equal(findRegionAt(geojson, -2, 20)?.id, 'africa');              // Central Africa
  assert.equal(findRegionAt(geojson, 35.7, 139.7)?.id, 'asia');           // Japan
  assert.equal(findRegionAt(geojson, 50.8, 4.35)?.id, 'europe');          // Belgium
  assert.equal(findRegionAt(geojson, 19.4, -99.1)?.id, 'north-america');  // Mexico
  assert.equal(findRegionAt(geojson, -3.1, -60.0)?.id, 'south-america');  // Amazon
  assert.equal(findRegionAt(geojson, -80, 0)?.id, 'antarctica');          // Antarctica
  assert.equal(findRegionAt(geojson, -80, 0)?.selectable, false);
  assert.equal(findRegionAt(geojson, 0, -140), null);                     // Pacific Ocean
});

test('Oceania discovery content satisfies schema and resolves all reveal targets', () => {
  assert.equal(oceania.id, 'oceania');
  assert.equal(oceania.facts.length, 5);
  const topics = new Set(oceania.facts.map((f) => f.topic));
  assert.deepEqual(topics, new Set(['Language', 'Culture', 'Food', 'Wildlife', 'Climate']));
  const ids = new Set(oceania.facts.map((f) => f.id));
  for (const fact of oceania.facts) {
    assert.ok(Array.isArray(fact.coordinates) && fact.coordinates.length === 2);
    assert.ok(fact.coordinates[0] >= -180 && fact.coordinates[0] <= 180);
    assert.ok(fact.coordinates[1] >= -90 && fact.coordinates[1] <= 90);
    assert.match(fact.sourceUrl, /^https:\/\//);
  }
  for (const target of oceania.reveal.targets) {
    assert.ok(ids.has(target.factId));
  }
});

test('HandCalibrator adapts thresholds for a smaller child hand', () => {
  const cal = new HandCalibrator();
  const makeScaledHand = (id, x, y, pose, scale) => {
    const base = sampleHand(id, x, y, pose);
    const wrist = base.landmarks[0];
    return {
      id,
      landmarks: base.landmarks.map((p) => ({
        x: wrist.x + (p.x - wrist.x) * scale,
        y: wrist.y + (p.y - wrist.y) * scale,
        z: 0,
      })),
    };
  };

  let res;
  for (let i = 0; i < 30; i += 1) {
    res = cal.update({ timestampMs: i * 33, width: 1280, height: 720, hands: [makeScaledHand('right', 0.5, 0.5, 'open', 0.65)] });
  }
  assert.equal(res.step, 'pinch');

  for (let i = 0; i < 30; i += 1) {
    res = cal.update({ timestampMs: 1000 + i * 33, width: 1280, height: 720, hands: [makeScaledHand('right', 0.5, 0.5, 'pinch', 0.65)] });
  }
  assert.equal(res.step, 'span');

  for (let i = 0; i < 25; i += 1) {
    const gap = 0.06 + (i / 25) * 0.16;
    res = cal.update({
      timestampMs: 2000 + i * 33,
      width: 1280,
      height: 720,
      hands: [
        makeScaledHand('left', 0.5 - gap, 0.5, 'pinch', 0.65),
        makeScaledHand('right', 0.5 + gap, 0.5, 'pinch', 0.65),
      ],
    });
  }
  assert.equal(res.step, 'done');
  assert.ok(res.profile.palmSize < CALIBRATION_PRESETS.default.palmSize);
  const adapted = buildCalibratedSettings(res.profile);
  assert.ok(adapted.palmFloor < 0.025);
});

test('AirExploreController separates still-pinch select from drag rotate and hand loss', () => {
  const c = new AirExploreController();
  const frame = (hands) => c.step({ width: 1280, height: 720, hands });

  // Point -> pinch -> release without dragging = select
  assert.equal(frame([sampleHand('right', 0.5, 0.5, 'open')]).mode, 'pointing');
  assert.equal(frame([sampleHand('right', 0.5, 0.5, 'pinch')]).mode, 'grabbing');
  const sel = frame([sampleHand('right', 0.5, 0.5, 'open')]);
  assert.ok(sel.select);

  // Pinch -> drag -> release = rotate smoothly with zero initial jump, NO select
  frame([sampleHand('right', 0.4, 0.5, 'pinch')]);
  const dragStart = frame([sampleHand('right', 0.55, 0.5, 'pinch')]);
  assert.equal(dragStart.mode, 'rotating');
  assert.equal(dragStart.rotate.dx, 0); // zero snap on engage
  const drag = frame([sampleHand('right', 0.65, 0.5, 'pinch')]);
  assert.equal(drag.mode, 'rotating');
  assert.ok(drag.rotate && drag.rotate.dx > 0);
  assert.equal(frame([sampleHand('right', 0.65, 0.5, 'open')]).select, null);

  // Pinch -> lose hand = cancel, NO select
  frame([sampleHand('right', 0.5, 0.5, 'pinch')]);
  const lost = frame([]);
  assert.equal(lost.mode, 'idle');
  assert.equal(lost.select, null);

  // Two-hand pinch -> reports BOTH pinch rings, zooms smoothly, and never accidentally selects
  const z1 = frame([sampleHand('left', 0.35, 0.5, 'pinch'), sampleHand('right', 0.65, 0.5, 'pinch')]);
  assert.equal(z1.mode, 'zooming');
  assert.equal(z1.pinches.length, 2);
  const z2 = frame([sampleHand('left', 0.25, 0.5, 'pinch'), sampleHand('right', 0.75, 0.5, 'pinch')]);
  assert.equal(z2.mode, 'zooming');
  assert.ok(z2.zoomDelta > 0);
  const afterZoom = frame([sampleHand('right', 0.75, 0.5, 'open')]);
  assert.equal(afterZoom.select, null);
});

test('GlobeController.showGlobe displays Earth immediately without requiring summon', () => {
  const c = new GlobeController();
  assert.equal(c.state.visible, false);
  c.showGlobe({ diameter: 0.78, yaw: 0.4 });
  assert.equal(c.state.visible, true);
  assert.equal(c.state.mode, 'resting');
  assert.equal(c.state.diameter, 0.78);
  assert.equal(c.state.yaw, 0.4);
});

test('Natural Earth countries lookup resolves individual countries with metadata', () => {
  assert.equal(countries.features.length, 177);
  const aus = findRegionAt(countries, -25.3, 134.0);
  assert.equal(aus?.name, 'Australia');
  assert.equal(aus?.regionId, 'oceania');
  assert.ok(aus?.population > 10_000_000);

  const ind = findRegionAt(countries, 22.0, 78.9);
  assert.equal(ind?.name, 'India');
  assert.equal(ind?.regionId, 'asia');

  const nz = findRegionAt(countries, -41.3, 174.8);
  assert.equal(nz?.name, 'New Zealand');
  assert.equal(nz?.regionId, 'oceania');

  const ant = findRegionAt(countries, -80, 0);
  assert.equal(ant?.regionId, 'antarctica');
  assert.equal(ant?.selectable, false);

  assert.equal(findRegionAt(countries, 0, -140), null);
});
