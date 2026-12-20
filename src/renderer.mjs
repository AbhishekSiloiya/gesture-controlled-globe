const tau = 2 * Math.PI;
const tilt = 0.15;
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
  constructor(canvas, texture) {
    this.canvas = canvas;
    this.context = canvas.getContext('2d');
    this.texture = texture;
    this.surface = document.createElement('canvas');
    this.surface.width = this.surface.height = 384;
    this.surfaceContext = this.surface.getContext('2d');
    const size = this.surface.width;
    this.image = this.surfaceContext.createImageData(size, size);
    this.pixels = [];

    // An orthographic projection of the visible hemisphere. Only longitude changes with yaw.
    for (let row = 0; row < size; row += 1) {
      for (let col = 0; col < size; col += 1) {
        const x = (2 * col + 1) / size - 1;
        const y = 1 - (2 * row + 1) / size;
        const r2 = x * x + y * y;
        if (r2 >= 1) continue;
        const z = Math.sqrt(1 - r2);
        const latitude = Math.asin(y * Math.cos(tilt) + z * Math.sin(tilt));
        const longitude = Math.atan2(x, z * Math.cos(tilt) - y * Math.sin(tilt));
        const light = Math.max(0, -0.47 * x + 0.44 * y + 0.77 * z);
        this.pixels.push({
          to: (row * size + col) * 4,
          u: longitude / tau + 0.5,
          v: Math.min(texture.height - 1, Math.floor((0.5 - latitude / Math.PI) * texture.height)),
          light: 0.23 + light * 0.89,
          rim: (1 - z) ** 3 * (0.3 + light),
          alpha: Math.min(1, (1 - r2) * size / 3) * 255,
        });
      }
    }
  }

  render(frame, state, showTracking) {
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
      const { data, width: textureWidth } = this.texture;
      const output = this.image.data;
      const turn = -state.yaw / tau;
      for (const { to, u, v, light, rim, alpha } of this.pixels) {
        const wrapped = u + turn - Math.floor(u + turn);
        const from = (v * textureWidth + Math.floor(wrapped * textureWidth)) * 4;
        output[to] = data[from] * light + rim * 18;
        output[to + 1] = data[from + 1] * light + rim * 88;
        output[to + 2] = data[from + 2] * light + rim * 138;
        output[to + 3] = alpha;
      }
      this.surfaceContext.putImageData(this.image, 0, 0);
      const diameter = state.diameter * height;
      context.save();
      context.shadowColor = '#5aadff80';
      context.shadowBlur = diameter * 0.07;
      context.drawImage(this.surface, state.x * width - diameter / 2,
        state.y * height - diameter / 2, diameter, diameter);
      context.restore();
    }

    if (!showTracking) return;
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
        context.arc(x * width, y * height, 2.4 * ratio, 0, tau);
        context.fill();
      }
    }
    context.strokeStyle = '#ffffff';
    for (const { x, y } of state.pinches) {
      context.beginPath();
      context.arc(x * width, y * height, 9 * ratio, 0, tau);
      context.stroke();
    }
  }
}
