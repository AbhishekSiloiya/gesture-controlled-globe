import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {
  buildCalibratedSettings,
  CALIBRATION_PRESETS,
  HandCalibrator,
} from '../src/calibration.mjs';
import { isMobileDevice, recommendedVideoConstraints } from '../src/camera.mjs';
import { createOneEuroFilter, inlinePacer, nextQualityGrade, renderQuality } from '../src/perf.mjs';
import { applyPinchSensitivity, DEFAULT_USER_SETTINGS, mapReachPoint, normalizeUserSettings } from '../src/settings.mjs';
import { AirExploreController, GlobeController, TabletCameraController } from '../src/gestures.mjs';
import {
  latLonToScreen,
  orientationForLatLon,
  screenToLatLon,
  wrapLonDeg,
} from '../src/projection.mjs';
import { findNearestCountryAt, findRegionAt } from '../src/regions.mjs';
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
const countryExtras = JSON.parse(
  fs.readFileSync(new URL('../data/geography/country-extras.json', import.meta.url), 'utf8'),
);
const allRegionIds = ['africa', 'asia', 'europe', 'north-america', 'south-america', 'oceania'];
const regionRecords = allRegionIds.map((id) =>
  JSON.parse(fs.readFileSync(new URL(`../data/discovery/regions/${id}.json`, import.meta.url), 'utf8')));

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
  let t = 0;
  const frame = (hands, stepMs = 100) => {
    t += stepMs;
    return c.step({ width: 1280, height: 720, hands, timestampMs: t });
  };
  const confirmPinch = (hands) => {
    frame(hands, 50);
    return frame(hands, 100);
  };

  // Point -> confirmed pinch -> release without dragging = select
  assert.equal(frame([sampleHand('right', 0.5, 0.5, 'open')]).mode, 'pointing');
  assert.equal(confirmPinch([sampleHand('right', 0.5, 0.5, 'pinch')]).mode, 'grabbing');
  const sel = frame([sampleHand('right', 0.5, 0.5, 'open')], 120);
  assert.ok(sel.select);

  // Phantom 1-frame pinch must NOT trigger grab/select
  c.reset();
  assert.equal(frame([sampleHand('right', 0.5, 0.5, 'pinch')], 40).mode, 'pointing');
  assert.equal(frame([sampleHand('right', 0.5, 0.5, 'open')], 40).select, null);

  // Pinch -> drag -> release = rotate smoothly with zero initial jump, NO select
  confirmPinch([sampleHand('right', 0.4, 0.5, 'pinch')]);
  let dragStart;
  for (let i = 0; i < 6; i += 1) {
    dragStart = frame([sampleHand('right', 0.65, 0.5, 'pinch')], 40);
    if (dragStart.mode === 'rotating') break;
  }
  assert.equal(dragStart.mode, 'rotating');
  assert.equal(dragStart.rotate.dx, 0); // zero snap on engage
  const drag = frame([sampleHand('right', 0.78, 0.5, 'pinch')], 40);
  assert.equal(drag.mode, 'rotating');
  assert.ok(drag.rotate && drag.rotate.dx > 0);
  assert.equal(frame([sampleHand('right', 0.78, 0.5, 'open')], 40).select, null);

  // Pinch -> lose hand = cancel, NO select
  confirmPinch([sampleHand('right', 0.5, 0.5, 'pinch')]);
  const lost = frame([], 40);
  assert.equal(lost.mode, 'idle');
  assert.equal(lost.select, null);

  // Two-hand pinch inside frame -> reports BOTH pinch rings, zooms smoothly, never selects
  confirmPinch([sampleHand('left', 0.35, 0.5, 'pinch'), sampleHand('right', 0.65, 0.5, 'pinch')]);
  const z1 = frame([sampleHand('left', 0.35, 0.5, 'pinch'), sampleHand('right', 0.65, 0.5, 'pinch')], 40);
  assert.equal(z1.mode, 'zooming');
  assert.equal(z1.pinches.length, 2);
  const z2 = frame([sampleHand('left', 0.25, 0.5, 'pinch'), sampleHand('right', 0.75, 0.5, 'pinch')], 40);
  assert.equal(z2.mode, 'zooming');
  assert.ok(z2.zoomDelta > 0);
  const afterZoom = frame([sampleHand('right', 0.75, 0.5, 'open')], 40);
  assert.equal(afterZoom.select, null);

  // Edge hand (x < 0.05) must NOT hijack into 2-hand zoom
  c.reset();
  const edgeRes = confirmPinch([sampleHand('left', 0.02, 0.5, 'pinch'), sampleHand('right', 0.65, 0.5, 'pinch')]);
  assert.notEqual(edgeRes.mode, 'zooming');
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

  const fra = countries.features.find((f) => f.properties.iso === 'FRA').properties;
  assert.ok(fra.center[0] > -5 && fra.center[0] < 10 && fra.center[1] > 42 && fra.center[1] < 52, `France label misplaced: ${fra.center}`);
  const usa = countries.features.find((f) => f.properties.iso === 'USA').properties;
  assert.ok(usa.center[0] > -115 && usa.center[0] < -75 && usa.center[1] > 30 && usa.center[1] < 45, `USA label misplaced: ${usa.center}`);

  assert.equal(findRegionAt(countries, 0, -140), null);
});

test('findNearestCountryAt snaps gently to small islands like Fiji without grabbing mid-ocean', () => {
  const fijiNearOcean = findNearestCountryAt(countries, -19.2, 179.0, 4.5);
  assert.equal(fijiNearOcean?.name, 'Fiji');
  assert.equal(findNearestCountryAt(countries, 0, -140, 4.5), null);
});

test('all 6 regional discovery JSONs satisfy schema with 30 sourced facts', () => {
  const requiredTopics = new Set(['Language', 'Culture', 'Food', 'Wildlife', 'Climate']);
  const geoRegionIds = new Set(geojson.features.map((f) => f.properties.id));
  const seenFactIds = new Set();

  assert.equal(regionRecords.length, 6);
  for (const record of regionRecords) {
    assert.ok(geoRegionIds.has(record.id), `Missing region in regions.geojson: ${record.id}`);
    assert.equal(record.status, 'ready');
    assert.ok(record.title && record.hook && record.viewpoint);
    assert.equal(record.facts.length, 5, `${record.id} should have 5 facts`);

    const topics = new Set(record.facts.map((f) => f.topic));
    assert.deepEqual(topics, requiredTopics, `${record.id} topics mismatch`);

    const factIds = new Set();
    for (const fact of record.facts) {
      assert.ok(!seenFactIds.has(fact.id), `Duplicate fact ID: ${fact.id}`);
      seenFactIds.add(fact.id);
      factIds.add(fact.id);
      assert.ok(fact.placeName && fact.text && fact.sourceLabel);
      assert.match(fact.sourceUrl, /^https:\/\//);
      assert.match(fact.reviewedOn, /^\d{4}-\d{2}-\d{2}$/);
      const [lon, lat] = fact.coordinates;
      assert.ok(lon >= -180 && lon <= 180 && lat >= -90 && lat <= 90);
    }

    assert.ok(record.reveal?.prompt && record.reveal.targets.length >= 2);
    for (const target of record.reveal.targets) {
      assert.ok(factIds.has(target.factId), `Broken reveal target ${target.factId} in ${record.id}`);
    }
  }
  assert.equal(seenFactIds.size, 30);
});

test('country-extras.json and countries.geojson integrity checks', () => {
  const ids = new Set();
  const validRegions = new Set([...allRegionIds, 'antarctica', 'other']);
  for (const feat of countries.features) {
    const p = feat.properties;
    assert.ok(p.id && !ids.has(p.id), `Duplicate or missing country id: ${p.id}`);
    ids.add(p.id);
    assert.ok(p.name && p.iso);
    assert.ok(validRegions.has(p.regionId), `Invalid regionId ${p.regionId} on ${p.name}`);
    assert.ok(Array.isArray(p.center) && p.center.length === 2);
  }
  assert.ok(Object.keys(countryExtras).length >= 170);
  for (const code of ['IND', 'AUS', 'NZL', 'JPN', 'GBR', 'FRA', 'BRA', 'KEN', 'USA', 'CAN', 'MEX', 'PER']) {
    assert.ok(countryExtras[code]?.flag, `Missing flag for ${code}`);
    assert.ok(countryExtras[code]?.capital, `Missing capital for ${code}`);
    assert.ok(countryExtras[code]?.greeting, `Missing greeting for ${code}`);
    assert.ok(countryExtras[code]?.tz, `Missing timezone for ${code}`);
    assert.ok(Array.isArray(countryExtras[code]?.phrases) && countryExtras[code].phrases.length >= 3);
  }
});

test('AirExploreController supports lockGlobe, grabStart anchoring, deadzone, and double-pinch', () => {
  const c = new AirExploreController();
  const step = (hands, timestampMs, opts) => c.step({ width: 1280, height: 720, hands, timestampMs }, opts);

  // Deadzone ignores tiny sensor tremor (< 0.0045)
  const p0 = step([sampleHand('right', 0.5, 0.5, 'open')], 0).cursor;
  const p1 = step([sampleHand('right', 0.501, 0.501, 'open')], 33).cursor;
  assert.equal(p1.x, p0.x);
  assert.equal(p1.y, p0.y);

  // lockGlobe freezes rotation AND 2-hand zoom while inside the panel
  step([sampleHand('right', 0.8, 0.5, 'pinch')], 100, { lockGlobe: true });
  const lockedDrag = step([sampleHand('right', 0.95, 0.5, 'pinch')], 200, { lockGlobe: true });
  assert.equal(lockedDrag.rotate, null);
  const lockedZoom = step([sampleHand('left', 0.7, 0.5, 'pinch'), sampleHand('right', 0.9, 0.5, 'pinch')], 250, { lockGlobe: true });
  assert.equal(lockedZoom.zoomDelta, 0);

  // grabStart anchoring & double-pinch detection within 700ms (with confirmFrames=2 debounce)
  c.reset();
  step([sampleHand('right', 0.5, 0.5, 'pinch')], 1000);
  const g1 = step([sampleHand('right', 0.5, 0.5, 'pinch')], 1050).cursor;
  // Tiny wobble while releasing should still select at grabStart and NOT trigger drag
  const s1 = step([sampleHand('right', 0.515, 0.505, 'open')], 1180);
  assert.ok(s1.select);
  assert.equal(s1.select.x, g1.x);
  assert.equal(s1.select.y, g1.y);
  assert.equal(s1.doubleSelect, false);

  step([sampleHand('right', 0.5, 0.5, 'pinch')], 1350);
  step([sampleHand('right', 0.5, 0.5, 'pinch')], 1400);
  const s2 = step([sampleHand('right', 0.5, 0.5, 'open')], 1500);
  assert.ok(s2.select);
  assert.equal(s2.doubleSelect, true);

  // Fast brisk 2-frame thumb-index tap (~66ms) MUST trigger select reliably!
  c.reset();
  step([sampleHand('right', 0.5, 0.5, 'pinch')], 2000);
  step([sampleHand('right', 0.5, 0.5, 'pinch')], 2033);
  const briskTap = step([sampleHand('right', 0.5, 0.5, 'open')], 2066);
  assert.ok(briskTap.select, 'Brisk 2-frame thumb-index tap should open the country/button');

  // Verify native-script + BCP-47 language tags on key countries
  for (const code of ['JPN', 'CHN', 'IND', 'TUR', 'FRA', 'BRA']) {
    const first = countryExtras[code].phrases[0];
    assert.equal(first.length, 4, `Expected [romanized, english, native, bcp47] for ${code}`);
    assert.match(first[3], /^[a-z]{2,3}-[A-Z]{2}$/);
  }
});

test('tablet air pointer reaches screen corners from inside the camera frame and responds at 20 Hz', () => {
  const controller = new TabletCameraController();
  const point = (x, y, timestampMs) => controller.step({
    width: 640, height: 480, timestampMs, hands: [sampleHand('right', x - 0.008, y, 'open')],
  }, () => false).cursor;

  assert.deepEqual(point(0.18, 0.16, 0), { visible: true, x: 0, y: 0, pinching: false });
  const next = point(0.82, 0.84, 50);
  assert.ok(next.x > 0.65 && next.y > 0.65, 'most of the movement lands on the first update');
  let settled = next;
  for (let t = 100; t <= 250; t += 50) settled = point(0.82, 0.84, t);
  assert.ok(settled.x > 0.99 && settled.x < 1 && settled.y > 0.99 && settled.y < 1);

  // Micro-jitter inside the deadzone keeps the cursor locked steady while hovering
  const steady = point(0.818, 0.838, 300);
  assert.equal(steady.x, settled.x);
  assert.equal(steady.y, settled.y);
});

test('tablet turning captures one pinch, continues across controls, and stops at neutral or release', () => {
  const controller = new TabletCameraController();
  let canGrab = true;
  let time = 0;
  const step = (x, pose = 'pinch', id = 'right', elapsed = 50) => controller.step({
    width: 640, height: 480, timestampMs: time += elapsed,
    hands: x === null ? [] : [sampleHand(id, x, 0.5, pose)],
  }, () => canGrab);

  assert.equal(step(0.5).turn, null, 'requires an open hand before grabbing');
  assert.equal(step(0.5).turn, null);
  step(0.5, 'open');
  assert.equal(step(0.5).turn, null, 'ignores one-frame pinches');
  assert.ok(step(0.5).turn, 'the second frame captures the turn');
  assert.equal(Math.abs(step(0.51).turn.yaw), 0, 'ignores movement inside the neutral zone');

  canGrab = false;
  const slow = step(0.55).turn.yaw;
  const fast = step(0.7).turn.yaw;
  assert.ok(slow > 0 && fast > slow);
  assert.equal(step(0.7).turn.yaw, fast, 'holding an offset keeps turning');
  assert.equal(step(0.5).turn.yaw, 0);
  assert.ok(step(0.42).turn.yaw < 0);
  assert.equal(step(0.42, 'open').turn, null);
  step(0.5);
  assert.equal(step(0.5).turn, null, 'a pinch over controls cannot start a turn');
  canGrab = true;
  assert.equal(step(0.5).turn, null, 'that same pinch cannot turn by moving onto the globe');

  step(0.5, 'open');
  step(0.5);
  step(0.5);
  assert.equal(step(0.7, 'pinch', 'right', 180).turn, null, 'stale tracking cancels a grab');
  assert.equal(step(0.7, 'pinch', 'left').turn, null, 'a different hand cannot inherit the grab');
  assert.deepEqual(step(null), { cursor: null, turn: null });
});

test('centralized infographic artwork, topic SVGs, and metadata resolve on disk', () => {
  const info = JSON.parse(
    fs.readFileSync(new URL('../data/discovery/infographics.json', import.meta.url), 'utf8'),
  );
  for (const topic of ['Language', 'Culture', 'Food', 'Wildlife', 'Climate']) {
    const meta = info.topics[topic];
    assert.ok(meta?.icon && meta?.color, `Missing topic meta for ${topic}`);
    assert.ok(fs.existsSync(new URL(`../${meta.icon}`, import.meta.url)), `Missing SVG: ${meta.icon}`);
  }
  for (const regionId of allRegionIds) {
    const meta = info.regions[regionId];
    assert.ok(meta?.image && meta?.accent, `Missing region infographic meta for ${regionId}`);
    assert.ok(fs.existsSync(new URL(`../${meta.image}`, import.meta.url)), `Missing artwork: ${meta.image}`);
    assert.ok(Array.isArray(meta.tempRange) && meta.tempRange.length === 2);
    assert.ok(Array.isArray(meta.phrases) && meta.phrases.length >= 3);
  }
});

test('country-specific discovery packs and Pixar-style artwork resolve on disk', () => {
  const index = JSON.parse(
    fs.readFileSync(new URL('../data/discovery/countries/index.json', import.meta.url), 'utf8'),
  );
  const requiredTopics = new Set(['Language', 'Culture', 'Food', 'Wildlife', 'Climate']);
  assert.ok(index.countries.length >= 6);
  for (const iso of index.countries) {
    const pack = JSON.parse(
      fs.readFileSync(new URL(`../data/discovery/countries/${iso.toLowerCase()}.json`, import.meta.url), 'utf8'),
    );
    assert.equal(pack.iso, iso);
    assert.ok(pack.name && pack.regionId && pack.climate?.tempRange?.length === 2);
    assert.equal(pack.facts.length, 5);
    assert.deepEqual(new Set(pack.facts.map((f) => f.topic)), requiredTopics);
    for (const fact of pack.facts) {
      assert.match(fact.sourceUrl, /^https:\/\//);
      if (fact.image) {
        assert.ok(fs.existsSync(new URL(`../${fact.image}`, import.meta.url)), `Missing country image: ${fact.image}`);
      }
    }
  }
});

test('QE audit: all 177 countries have country-specific content across all 5 tabs (885 records)', () => {
  const index = JSON.parse(
    fs.readFileSync(new URL('../data/discovery/countries/index.json', import.meta.url), 'utf8'),
  );
  const allCountries = JSON.parse(
    fs.readFileSync(new URL('../data/discovery/all-countries.json', import.meta.url), 'utf8'),
  );
  const combined = new Map(Object.entries(allCountries));
  for (const iso of index.countries) {
    combined.set(iso, JSON.parse(
      fs.readFileSync(new URL(`../data/discovery/countries/${iso.toLowerCase()}.json`, import.meta.url), 'utf8'),
    ));
  }

  const requiredTopics = new Set(['Language', 'Culture', 'Food', 'Wildlife', 'Climate']);
  let totalTabs = 0;
  for (const feat of countries.features) {
    const { iso, name } = feat.properties;
    const pack = combined.get(iso);
    assert.ok(pack, `Missing country pack for ${name} (${iso})`);
    assert.equal(pack.facts.length, 5, `${name} (${iso}) should have exactly 5 facts`);
    assert.deepEqual(new Set(pack.facts.map((f) => f.topic)), requiredTopics, `${name} topics mismatch`);
    assert.ok(pack.climate?.tempRange?.length === 2, `${name} missing climate range`);
    for (const fact of pack.facts) {
      assert.ok(fact.text && fact.text.length >= 25, `Short/empty text in ${name} · ${fact.topic}`);
      assert.match(fact.sourceUrl, /^https:\/\//, `Invalid sourceUrl in ${name} · ${fact.topic}`);
      assert.ok(Array.isArray(fact.highlights) && fact.highlights.length >= 3,
        `Missing structured highlights in ${name} · ${fact.topic}`);
      const seenLabels = new Set();
      for (const hl of fact.highlights) {
        assert.ok(hl.label && hl.detail && hl.detail.length >= 18,
          `Malformed highlight in ${name} · ${fact.topic}: ${JSON.stringify(hl)}`);
        assert.ok(!seenLabels.has(hl.label), `Duplicate highlight label "${hl.label}" in ${name} · ${fact.topic}`);
        seenLabels.add(hl.label);
      }
      totalTabs += 1;
    }
  }
  assert.equal(totalTabs, 177 * 5);

  // Spot-check India covers multiple regions/aspects (not just one item per tab)
  const ind = combined.get('IND');
  const indFoodText = JSON.stringify(ind.facts.find((f) => f.topic === 'Food'));
  assert.match(indFoodText, /North India/i);
  assert.match(indFoodText, /South India/i);
  assert.match(indFoodText, /East & West/i);
  const indWildText = JSON.stringify(ind.facts.find((f) => f.topic === 'Wildlife'));
  assert.match(indWildText, /Bengal tigers/i);
  assert.match(indWildText, /elephants/i);
  assert.match(indWildText, /rhinos/i);
  assert.match(indWildText, /Asiatic lions/i);
  assert.match(indWildText, /peacocks/i);
  const indLangText = JSON.stringify(ind.facts.find((f) => f.topic === 'Language'));
  assert.match(indLangText, /Hindi/i);
  assert.match(indLangText, /Tamil/i);
  assert.match(indLangText, /Bengali/i);

  // Spot-check Fiji specifically (user example)
  const fji = combined.get('FJI');
  assert.match(JSON.stringify(fji.facts.find((f) => f.topic === 'Food')), /Kokoda/i);
  assert.match(JSON.stringify(fji.facts.find((f) => f.topic === 'Language')), /Bula/i);
  assert.match(JSON.stringify(fji.facts.find((f) => f.topic === 'Culture')), /meke/i);
  assert.match(JSON.stringify(fji.facts.find((f) => f.topic === 'Wildlife')), /Fiji/i);

  // All 6 regional discovery packs must also carry structured highlights
  for (const regionId of allRegionIds) {
    const rec = JSON.parse(
      fs.readFileSync(new URL(`../data/discovery/regions/${regionId}.json`, import.meta.url), 'utf8'),
    );
    for (const fact of rec.facts) {
      assert.ok(Array.isArray(fact.highlights) && fact.highlights.length >= 3,
        `Missing highlights in region ${regionId} · ${fact.topic}`);
    }
  }
});

test('strict QE: zero missing capitals, zero subregion leaks, zero cross-country wrong phrases', () => {
  const badSubregionWords = /south-eastern|southern asia|northern africa|eastern europe|western asia|middle africa/i;
  for (const feat of countries.features) {
    const { iso, name } = feat.properties;
    if (iso === 'ATA') continue;
    const extra = countryExtras[iso];
    assert.ok(extra?.capital, `Missing real capital for ${name} (${iso})`);
    assert.ok(!badSubregionWords.test(extra.capital), `Subregion leaked as capital on ${name}: ${extra.capital}`);
    if (extra.phrases) {
      assert.ok(extra.phrases.length >= 2, `Too few phrases for ${name}`);
      for (const p of extra.phrases) {
        assert.equal(p.length, 4, `Expected 4-tuple phrase on ${name}`);
        assert.ok(p[0] && p[1] && p[2] && /^[a-z]{2,3}-[A-Z0-9]{2,3}$/.test(p[3]),
          `Malformed phrase on ${name}: ${JSON.stringify(p)}`);
      }
    }
  }

  // Countries around India MUST have their own real language phrases — never JP/CN/TH leak!
  const forbiddenLeak = /konnichiwa|nǐ hǎo|sawatdee/i;
  const neighbours = [
    ['LKA', /ayubowan/i, 'Sri Jayawardenepura Kotte'],
    ['MMR', /mingalaba/i, 'Naypyidaw'],
    ['AFG', /salam/i, 'Kabul'],
    ['PAK', /assalam/i, 'Islamabad'],
    ['IRN', /salam/i, 'Tehran'],
    ['SAU', /marhaba/i, 'Riyadh'],
    ['BGD', /nomoshkar/i, 'Dhaka'],
    ['NPL', /namaste/i, 'Kathmandu'],
  ];
  for (const [iso, expectedPhrase, expectedCap] of neighbours) {
    const extra = countryExtras[iso];
    assert.equal(extra.capital, expectedCap, `${iso} capital mismatch`);
    const joined = extra.phrases.map((p) => p[0]).join(' ');
    assert.match(joined, expectedPhrase, `${iso} missing expected greeting in: ${joined}`);
    assert.ok(!forbiddenLeak.test(joined), `${iso} leaked wrong Asian language phrases: ${joined}`);
  }
});

test('mobile/tablet camera helpers select lightweight constraints and detect devices safely', () => {
  assert.equal(isMobileDevice(null), false);
  assert.equal(isMobileDevice({ navigator: { userAgent: 'Mozilla/5.0 (iPad; CPU OS 17_0 like Mac OS X)' } }), true);
  assert.equal(isMobileDevice({ navigator: { userAgent: 'Mozilla/5.0 (Linux; Android 14; Pixel 8)' } }), true);
  assert.equal(isMobileDevice({
    navigator: { userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 14_0)', maxTouchPoints: 0 },
    matchMedia: () => ({ matches: false }),
    innerWidth: 1440,
    innerHeight: 900,
  }), false);
  assert.equal(isMobileDevice({
    navigator: { userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 14_0)', maxTouchPoints: 5 },
    matchMedia: () => ({ matches: false }),
    innerWidth: 1376,
    innerHeight: 1032,
  }), true);
  assert.equal(isMobileDevice({
    navigator: { userAgent: 'Mozilla/5.0', maxTouchPoints: 5 },
    matchMedia: () => ({ matches: true }),
    innerWidth: 1194,
    innerHeight: 834,
  }), true);

  const mobile = recommendedVideoConstraints(true);
  const desktop = recommendedVideoConstraints(false);
  assert.equal(mobile.width.ideal, 640);
  assert.equal(mobile.height.ideal, 480);
  assert.equal(mobile.frameRate.ideal, 60);
  assert.equal(desktop.width.ideal, 1280);
  assert.equal(desktop.height.ideal, 720);
});

test('AR-Games-style perf helpers cap pixels, pace inference, and smooth with One-Euro filter', () => {
  // Pixel cap on large 2x tablets keeps total shader work lean
  const tablet = renderQuality(true, 1, 1366, 1024, 2);
  assert.equal(tablet.lean, true);
  assert.ok(1366 * 1024 * tablet.ratio ** 2 <= 921_601);
  const low = renderQuality(true, 2, 1366, 1024, 2);
  assert.ok(low.ratio < tablet.ratio);
  assert.ok(1366 * 1024 * low.ratio ** 2 <= 576_001);
  const desktop = renderQuality(false, 2, 1440, 900, 2);
  assert.equal(desktop.ratio, 2, 'desktop stays untouched');

  assert.equal(nextQualityGrade(0, 2.1), 1);
  assert.equal(nextQualityGrade(1, 4.1), 2);
  assert.equal(nextQualityGrade(2, 100), 2);

  // Half-duty inline pacer leaves 50% breathing room after slow inference
  const pacer = inlinePacer(15);
  assert.equal(pacer.due(0), true);
  pacer.finish(0, 100);
  assert.equal(pacer.due(150), false);
  assert.equal(pacer.due(200), true);

  // One-Euro filter: calm on tiny step, responsive on big sweep
  const f = createOneEuroFilter({ minCutoff: 1.6, beta: 6.5, dCutoff: 2.5 });
  assert.deepEqual(f.filter(0, 0, 0), { x: 0, y: 0 });
  const big = f.filter(1, 1, 50);
  assert.ok(big.x > 0.65 && big.y > 0.65);
  const settled = f.filter(1, 1, 100);
  assert.ok(settled.x > 0.9 && settled.y > 0.9);
});

test('user settings normalize, scale pinch ease, and map inner camera reach box cleanly', () => {
  const clean = normalizeUserSettings({ rotateSensitivity: 9, zoomSensitivity: 0.1, pinchSensitivity: 1.4, reachMargin: 0.24 });
  assert.equal(clean.rotateSensitivity, 2.5);
  assert.equal(clean.zoomSensitivity, 0.4);
  assert.equal(clean.pinchSensitivity, 1.4);
  assert.equal(clean.reachMargin, 0.24);
  assert.deepEqual(normalizeUserSettings({}), DEFAULT_USER_SETTINGS);

  const easy = applyPinchSensitivity({ pinchEnter: 0.28, pinchExit: 0.42 }, 1.5);
  const firm = applyPinchSensitivity({ pinchEnter: 0.28, pinchExit: 0.42 }, 0.7);
  assert.ok(easy.pinchEnter > 0.28 && easy.pinchExit > 0.42);
  assert.ok(firm.pinchEnter < 0.28 && firm.pinchExit < 0.42);

  // Inner box (0.20..0.80) maps full-screen so hands never touch camera edges
  assert.deepEqual(mapReachPoint({ x: 0.2, y: 0.2 }, 0.2, 0.2), { x: 0, y: 0 });
  const far = mapReachPoint({ x: 0.8, y: 0.8 }, 0.2, 0.2);
  assert.ok(far.x > 0.99 && far.y > 0.99);

  // Two-hand zoom stays active near edges once engaged (does not drop abruptly)
  const c = new AirExploreController();
  const step = (hands, timestampMs) => c.step({ width: 1280, height: 720, hands, timestampMs });
  step([sampleHand('left', 0.3, 0.5, 'pinch'), sampleHand('right', 0.7, 0.5, 'pinch')], 0);
  step([sampleHand('left', 0.3, 0.5, 'pinch'), sampleHand('right', 0.7, 0.5, 'pinch')], 40);
  const edgeZoom = step([sampleHand('left', 0.03, 0.5, 'pinch'), sampleHand('right', 0.97, 0.5, 'pinch')], 80);
  assert.equal(edgeZoom.mode, 'zooming');
  assert.ok(edgeZoom.zoomDelta > 0, 'engaged zoom continues smoothly near camera edge');
});
