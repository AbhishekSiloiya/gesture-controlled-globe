import { latLonToScreen, TAU } from './projection.mjs';

const connections = [
  [0, 1, 2, 3, 4], [0, 5, 6, 7, 8], [5, 9, 10, 11, 12],
  [9, 13, 14, 15, 16], [13, 17, 18, 19, 20], [0, 17],
];

export async function loadGlobeTexture(url) {
  const image = new Image();
  image.src = url;
  await image.decode();
  if (image.width !== image.height * 2) throw new Error('The Earth texture must have a 2:1 aspect ratio.');
  const texture = document.createElement('canvas');
  texture.width = image.width;
  texture.height = image.height;
  const context = texture.getContext('2d');
  context.drawImage(image, 0, 0);
  return context.getImageData(0, 0, texture.width, texture.height);
}

export class GlobeRenderer {
  constructor(canvas, texture, regionMask = null) {
    this.canvas = canvas;
    this.context = canvas.getContext('2d');
    this.texture = texture;
    this.regionMask = regionMask;
    this.surface = document.createElement('canvas');
    this.surface.width = this.surface.height = 384;
    this.surfaceContext = this.surface.getContext('2d');
    const size = this.surface.width;
    this.image = this.surfaceContext.createImageData(size, size);
    this.pixels = [];

    // Precompute unit sphere coordinates and shading; rotate by (yaw, pitch) per frame.
    for (let row = 0; row < size; row += 1) {
      for (let col = 0; col < size; col += 1) {
        const x = (2 * col + 1) / size - 1;
        const y = 1 - (2 * row + 1) / size;
        const r2 = x * x + y * y;
        if (r2 >= 1) continue;
        const z = Math.sqrt(1 - r2);
        const light = Math.max(0, -0.47 * x + 0.44 * y + 0.77 * z);
        this.pixels.push({
          to: (row * size + col) * 4,
          x,
          y,
          z,
          light: 0.25 + light * 0.87,
          rim: (1 - z) ** 3 * (0.3 + light),
          alpha: Math.min(1, (1 - r2) * size / 3) * 255,
        });
      }
    }
  }

  setRegionMask(mask) {
    this.regionMask = mask;
  }

  render(frame, state, showTracking, options = {}) {
    const {
      selectedRegionId = null,
      hoveredRegionId = null,
      markers = [],
      activeMarkerId = null,
      labels = [],
      cursor = null,
      pulse = 0,
    } = options;

    const { canvas, context } = this;
    const ratio = Math.min(2, window.devicePixelRatio || 1);
    const width = Math.round(canvas.clientWidth * ratio);
    const height = Math.round(canvas.clientHeight * ratio);
    if (!width || !height) return;
    if (width !== canvas.width || height !== canvas.height) {
      canvas.width = width;
      canvas.height = height;
    }
    context.clearRect(0, 0, width, height);

    if (state.visible) {
      const { data, width: textureWidth, height: textureHeight } = this.texture;
      const mask = this.regionMask;
      const selectedCode = mask && selectedRegionId ? mask.idToIndex.get(selectedRegionId) ?? 0 : 0;
      const hoveredCode = mask && hoveredRegionId && hoveredRegionId !== selectedRegionId
        ? mask.idToIndex.get(hoveredRegionId) ?? 0
        : 0;

      const output = this.image.data;
      const pitch = state.pitch ?? 0.15;
      const sinP = Math.sin(pitch);
      const cosP = Math.cos(pitch);
      const turn = -state.yaw / TAU;
      const invTau = 1 / TAU;
      const invPi = 1 / Math.PI;
      const texMaxRow = textureHeight - 1;
      const maskMaxRow = mask ? mask.height - 1 : 0;

      for (let i = 0; i < this.pixels.length; i += 1) {
        const px = this.pixels[i];
        const y0 = px.y * cosP + px.z * sinP;
        const z0 = px.z * cosP - px.y * sinP;
        const lat = Math.asin(y0 > 1 ? 1 : y0 < -1 ? -1 : y0);
        const lon = Math.atan2(px.x, z0);

        const uRaw = lon * invTau + 0.5 + turn;
        const u = uRaw - Math.floor(uRaw);
        const vNorm = 0.5 - lat * invPi;
        const v = Math.min(texMaxRow, Math.max(0, Math.floor(vNorm * textureHeight)));
        const from = (v * textureWidth + Math.floor(u * textureWidth)) * 4;

        let r = data[from] * px.light + px.rim * 18;
        let g = data[from + 1] * px.light + px.rim * 88;
        let b = data[from + 2] * px.light + px.rim * 138;

        if (mask && (selectedCode || hoveredCode)) {
          const mv = Math.min(maskMaxRow, Math.max(0, Math.floor(vNorm * mask.height)));
          const mu = Math.floor(u * mask.width);
          const code = mask.codes[mv * mask.width + mu];
          if (code === selectedCode && selectedCode) {
            r = r * 0.62 + 88;
            g = g * 0.62 + 235;
            b = b * 0.62 + 190;
          } else if (code === hoveredCode && hoveredCode) {
            r = r * 0.78 + 46;
            g = g * 0.78 + 100;
            b = b * 0.78 + 145;
          }
        }

        const to = px.to;
        output[to] = r;
        output[to + 1] = g;
        output[to + 2] = b;
        output[to + 3] = px.alpha;
      }

      this.surfaceContext.putImageData(this.image, 0, 0);
      const diameter = state.diameter * height;
      context.save();
      context.shadowColor = '#5aadff80';
      context.shadowBlur = diameter * 0.07;
      context.drawImage(
        this.surface,
        state.x * width - diameter / 2,
        state.y * height - diameter / 2,
        diameter,
        diameter,
      );
      context.restore();

      // Draw subtle continent labels (e.g., Antarctica).
      context.save();
      context.font = `${Math.round(11.5 * ratio)}px system-ui, sans-serif`;
      context.textAlign = 'center';
      context.textBaseline = 'middle';
      for (const label of labels) {
        const pt = latLonToScreen(label.lat, label.lon, width, height, state);
        if (!pt.visible) continue;
        context.fillStyle = 'rgba(220, 232, 255, 0.78)';
        context.strokeStyle = 'rgba(9, 15, 27, 0.8)';
        context.lineWidth = 3 * ratio;
        context.strokeText(label.text, pt.x, pt.y);
        context.fillText(label.text, pt.x, pt.y);
      }
      context.restore();

      // Draw place markers for the selected region.
      for (const marker of markers) {
        const pt = latLonToScreen(marker.lat, marker.lon, width, height, state);
        if (!pt.visible) continue;
        const isActive = marker.id === activeMarkerId;
        const baseR = (isActive ? 7 : 5) * ratio;
        context.save();
        if (isActive) {
          const ringR = baseR + (6 + 5 * Math.sin(pulse * 5)) * ratio;
          context.beginPath();
          context.arc(pt.x, pt.y, ringR, 0, TAU);
          context.strokeStyle = 'rgba(159, 242, 203, 0.75)';
          context.lineWidth = 2 * ratio;
          context.stroke();
        }
        context.beginPath();
        context.arc(pt.x, pt.y, baseR, 0, TAU);
        context.fillStyle = isActive ? '#9ff2cb' : '#ffe082';
        context.fill();
        context.strokeStyle = '#091120';
        context.lineWidth = 2 * ratio;
        context.stroke();

        if (isActive && marker.label) {
          context.font = `600 ${Math.round(12 * ratio)}px system-ui, sans-serif`;
          const textW = context.measureText(marker.label).width;
          const padX = 7 * ratio;
          const boxH = 22 * ratio;
          const bx = pt.x - textW / 2 - padX;
          const by = pt.y - baseR - boxH - 8 * ratio;
          context.fillStyle = 'rgba(9, 16, 32, 0.9)';
          context.strokeStyle = 'rgba(159, 242, 203, 0.7)';
          context.lineWidth = 1.2 * ratio;
          context.beginPath();
          context.roundRect(bx, by, textW + padX * 2, boxH, 6 * ratio);
          context.fill();
          context.stroke();
          context.fillStyle = '#ecf1fd';
          context.textAlign = 'center';
          context.textBaseline = 'middle';
          context.fillText(marker.label, pt.x, by + boxH / 2);
        }
        context.restore();
      }
    }

    // Draw air cursor (when in Point & Select camera mode).
    if (cursor && cursor.visible) {
      const cx = cursor.x * width;
      const cy = cursor.y * height;
      const r = (cursor.pinching ? 12 : 16) * ratio;
      context.save();
      context.beginPath();
      context.arc(cx, cy, r, 0, TAU);
      context.fillStyle = cursor.pinching ? 'rgba(159, 242, 203, 0.35)' : 'rgba(163, 190, 255, 0.22)';
      context.fill();
      context.strokeStyle = cursor.pinching ? '#9ff2cb' : '#ffffff';
      context.lineWidth = 2.6 * ratio;
      context.stroke();
      context.beginPath();
      context.arc(cx, cy, 3 * ratio, 0, TAU);
      context.fillStyle = '#ffffff';
      context.fill();

      if (cursor.hint) {
        context.font = `600 ${Math.round(12.5 * ratio)}px system-ui, sans-serif`;
        const textW = context.measureText(cursor.hint).width;
        const padX = 9 * ratio;
        const boxH = 24 * ratio;
        const bx = Math.min(width - textW - padX * 2 - 8 * ratio, Math.max(8 * ratio, cx + r + 10 * ratio));
        const by = Math.max(8 * ratio, cy - boxH / 2);
        context.fillStyle = 'rgba(8, 14, 28, 0.92)';
        context.strokeStyle = 'rgba(159, 242, 203, 0.75)';
        context.lineWidth = 1.4 * ratio;
        context.beginPath();
        context.roundRect(bx, by, textW + padX * 2, boxH, 7 * ratio);
        context.fill();
        context.stroke();
        context.fillStyle = '#eef3ff';
        context.textAlign = 'left';
        context.textBaseline = 'middle';
        context.fillText(cursor.hint, bx + padX, by + boxH / 2);
      }
      context.restore();
    }

    if (!showTracking || !frame?.hands?.length) return;
    context.lineWidth = 2 * ratio;
    context.lineCap = 'round';
    for (const { id, landmarks } of frame.hands) {
      const color = id === 'left' ? '#88e0bc' : '#a3beff';
      context.strokeStyle = color;
      context.fillStyle = color;
      for (const chain of connections) {
        context.beginPath();
        chain.forEach((index, position) => {
          const { x, y } = landmarks[index];
          if (position === 0) context.moveTo(x * width, y * height);
          else context.lineTo(x * width, y * height);
        });
        context.stroke();
      }
      for (const { x, y } of landmarks) {
        context.beginPath();
        context.arc(x * width, y * height, 2.4 * ratio, 0, TAU);
        context.fill();
      }
    }
    context.strokeStyle = '#ffffff';
    for (const { x, y } of state.pinches) {
      context.beginPath();
      context.arc(x * width, y * height, 9 * ratio, 0, TAU);
      context.stroke();
    }
  }
}
