import { wrapLonDeg } from './projection.mjs';

export function pointInRing(lonDeg, latDeg, ring) {
  if (!ring || ring.length < 3) return false;
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i, i += 1) {
    const xi = ring[i][0];
    const yi = ring[i][1];
    let xj = ring[j][0];
    const yj = ring[j][1];

    if (Math.abs(xj - xi) > 180) continue;

    const intersects = ((yi > latDeg) !== (yj > latDeg)) &&
      (lonDeg < ((xj - xi) * (latDeg - yi)) / (yj - yi) + xi);
    if (intersects) inside = !inside;
  }
  return inside;
}

export function pointInPolygon(lonDeg, latDeg, polygon) {
  if (!polygon || polygon.length === 0) return false;
  if (!pointInRing(lonDeg, latDeg, polygon[0])) return false;
  for (let h = 1; h < polygon.length; h += 1) {
    if (pointInRing(lonDeg, latDeg, polygon[h])) return false;
  }
  return true;
}

export function findRegionAt(geojson, latDeg, lonDeg) {
  if (!geojson?.features) return null;
  const lon = wrapLonDeg(lonDeg);
  for (const feature of geojson.features) {
    const geom = feature.geometry;
    if (!geom) continue;
    if (geom.type === 'Polygon') {
      if (pointInPolygon(lon, latDeg, geom.coordinates)) return feature.properties;
    } else if (geom.type === 'MultiPolygon') {
      for (const poly of geom.coordinates) {
        if (pointInPolygon(lon, latDeg, poly)) return feature.properties;
      }
    }
  }
  return null;
}

export function getRegionById(geojson, id) {
  return geojson?.features?.find((f) => f.properties.id === id)?.properties ?? null;
}

/**
 * Magnetic fallback for tiny islands & narrow countries (e.g. Fiji, Iceland, Sri Lanka).
 * Only called when direct point-in-polygon returns null (ocean).
 */
export function findNearestCountryAt(geojson, latDeg, lonDeg, maxDeg = 4.5) {
  if (!geojson?.features || maxDeg <= 0) return null;
  const lon = wrapLonDeg(lonDeg);
  let best = null;
  let bestDist = maxDeg;
  for (const feature of geojson.features) {
    const p = feature.properties;
    if (!p?.selectable || !p?.center) continue;
    const [cLon, cLat] = p.center;
    let dLon = Math.abs(wrapLonDeg(lon - cLon));
    if (dLon > 180) dLon = 360 - dLon;
    const dLat = latDeg - cLat;
    // Scale longitude degrees by cos(lat) so distance is visually circular on the globe.
    const dist = Math.hypot(dLon * Math.cos((latDeg * Math.PI) / 180), dLat);
    if (dist < bestDist) {
      bestDist = dist;
      best = p;
    }
  }
  return best;
}

/**
 * Bakes GeoJSON regions into a compact equirectangular ID mask (Uint8Array)
 * so the renderer can highlight hovered/selected regions in O(1) per pixel.
 */
export function buildRegionMask(geojson, maskWidth = 1024, maskHeight = 512) {
  const canvas = document.createElement('canvas');
  canvas.width = maskWidth;
  canvas.height = maskHeight;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  ctx.imageSmoothingEnabled = false;
  ctx.clearRect(0, 0, maskWidth, maskHeight);

  const idToIndex = new Map();
  geojson.features.forEach((feature, idx) => {
    const code = idx + 1;
    idToIndex.set(feature.properties.id, code);
    const color = `rgb(${code}, 0, 0)`;
    ctx.fillStyle = color;
    const geom = feature.geometry;
    const polygons = geom.type === 'Polygon' ? [geom.coordinates] : geom.coordinates;
    for (const poly of polygons) {
      ctx.beginPath();
      for (const ring of poly) {
        ring.forEach(([lon, lat], pIndex) => {
          const x = ((lon + 180) / 360) * maskWidth;
          const y = ((90 - lat) / 180) * maskHeight;
          if (pIndex === 0) ctx.moveTo(x, y);
          else ctx.lineTo(x, y);
        });
        ctx.closePath();
      }
      ctx.fill('evenodd');
    }
  });

  const pixels = ctx.getImageData(0, 0, maskWidth, maskHeight).data;
  const codes = new Uint8Array(maskWidth * maskHeight);
  for (let i = 0; i < codes.length; i += 1) {
    codes[i] = pixels[i * 4 + 3] > 128 ? pixels[i * 4] : 0;
  }
  return { width: maskWidth, height: maskHeight, codes, idToIndex };
}
