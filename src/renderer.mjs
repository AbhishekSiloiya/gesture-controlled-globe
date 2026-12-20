import { latLonToScreen, TAU } from './projection.mjs';

const connections = [
  [0, 1, 2, 3, 4], [0, 5, 6, 7, 8], [5, 9, 10, 11, 12],
  [9, 13, 14, 15, 16], [13, 17, 18, 19, 20], [0, 17],
];

const VERTEX_SHADER = `
attribute vec2 a_pos;
void main() {
  gl_Position = vec4(a_pos, 0.0, 1.0);
}
`;

const FRAGMENT_SHADER = `
precision highp float;

uniform vec2 u_resolution;
uniform vec2 u_center;
uniform float u_radius;
uniform float u_yaw;
uniform float u_pitch;
uniform sampler2D u_earth;
uniform sampler2D u_mask;
uniform vec2 u_maskSize;
uniform float u_hasMask;
uniform float u_selectedCode;
uniform float u_hoveredCode;
uniform float u_zoom;

const float PI = 3.14159265359;
const float TAU = 6.28318530718;

float maskCode(vec2 uv) {
  return floor(texture2D(u_mask, vec2(fract(uv.x), clamp(uv.y, 0.0, 1.0))).r * 255.0 + 0.5);
}

void main() {
  vec2 topDown = vec2(gl_FragCoord.x, u_resolution.y - gl_FragCoord.y);
  vec2 d = (topDown - u_center) / max(1.0, u_radius);
  // Flip Y so +1 is North/top on screen.
  vec2 p = vec2(d.x, -d.y);
  float r2 = dot(p, p);
  float r = sqrt(max(r2, 0.0));

  // Soft outer atmospheric halo beyond the limb.
  if (r > 1.0) {
    float glow = exp(-max(0.0, r - 1.0) * 14.0) * 0.48;
    vec3 haloColor = vec3(0.32, 0.68, 1.0) * glow;
    gl_FragColor = vec4(haloColor, glow);
    return;
  }

  float z = sqrt(max(0.0, 1.0 - r2));
  vec3 normal = vec3(p.x, p.y, z);

  float sinP = sin(u_pitch);
  float cosP = cos(u_pitch);
  float y0 = p.y * cosP + z * sinP;
  float z0 = z * cosP - p.y * sinP;

  float lat = asin(clamp(y0, -1.0, 1.0));
  float lon = atan(p.x, z0);

  vec2 uv = vec2(fract(lon / TAU + 0.5 - u_yaw / TAU), clamp(0.5 - lat / PI, 0.0005, 0.9995));
  vec3 tex = texture2D(u_earth, uv).rgb;

  // Sun lighting + subtle ocean specular + atmospheric Fresnel rim.
  vec3 sunDir = normalize(vec3(-0.44, 0.40, 0.80));
  vec3 viewDir = vec3(0.0, 0.0, 1.0);
  float ndl = max(0.0, dot(normal, sunDir));
  float shade = 0.24 + ndl * 0.90;

  // Heuristic ocean mask from Blue Marble RGB so water catches a soft glint.
  float isOcean = smoothstep(0.02, 0.14, tex.b - max(tex.r, tex.g * 0.92));
  vec3 halfVec = normalize(sunDir + viewDir);
  float spec = pow(max(0.0, dot(normal, halfVec)), 36.0) * isOcean * 0.34;

  // Subtle brightening and crisp coastline contrast for Earth texture.
  vec3 color = tex * shade + vec3(0.88, 0.95, 1.0) * spec;

  // Region highlight + crisp border glow from the baked ID mask.
  if (u_hasMask > 0.5 && (u_selectedCode > 0.5 || u_hoveredCode > 0.5)) {
    float code = maskCode(uv);
    float eps = clamp(1.15 / max(1.0, u_zoom), 0.7, 1.4);
    vec2 stepUv = vec2(eps / u_maskSize.x, eps / u_maskSize.y);
    float n1 = maskCode(uv + vec2(stepUv.x, 0.0));
    float n2 = maskCode(uv - vec2(stepUv.x, 0.0));
    float n3 = maskCode(uv + vec2(0.0, stepUv.y));
    float n4 = maskCode(uv - vec2(0.0, stepUv.y));

    if (u_selectedCode > 0.5 && abs(code - u_selectedCode) < 0.4) {
      bool isEdge = abs(n1 - u_selectedCode) > 0.4 || abs(n2 - u_selectedCode) > 0.4 ||
                    abs(n3 - u_selectedCode) > 0.4 || abs(n4 - u_selectedCode) > 0.4;
      color = isEdge
        ? mix(color, vec3(0.62, 0.95, 0.80), 0.92)
        : mix(color, vec3(0.30, 0.92, 0.74), 0.30);
    } else if (u_hoveredCode > 0.5 && abs(code - u_hoveredCode) < 0.4) {
      bool isEdge = abs(n1 - u_hoveredCode) > 0.4 || abs(n2 - u_hoveredCode) > 0.4 ||
                    abs(n3 - u_hoveredCode) > 0.4 || abs(n4 - u_hoveredCode) > 0.4;
      color = isEdge
        ? mix(color, vec3(0.76, 0.92, 1.0), 0.82)
        : mix(color, vec3(0.34, 0.62, 0.98), 0.22);
    }
  }

  // Atmospheric Fresnel rim glow.
  float rim = pow(1.0 - z, 3.2) * (0.35 + 0.65 * ndl);
  color += vec3(0.24, 0.60, 1.0) * rim * 0.95;

  // Anti-aliased silhouette edge.
  float edge = 1.0 - smoothstep(1.0 - 2.2 / max(10.0, u_radius), 1.0, r);
  gl_FragColor = vec4(color * edge, edge);
}
`;

function compileShader(gl, type, source) {
  const shader = gl.createShader(type);
  gl.shaderSource(shader, source);
  gl.compileShader(shader);
  if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
    const info = gl.getShaderInfoLog(shader);
    gl.deleteShader(shader);
    throw new Error(`Shader compile error: ${info}`);
  }
  return shader;
}

function createStarfield(count = 130) {
  // Deterministic pseudo-random stars so they never flicker between resizes.
  const stars = [];
  let seed = 4217;
  const rand = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 4294967296;
  };
  for (let i = 0; i < count; i += 1) {
    stars.push({
      x: rand(),
      y: rand(),
      size: 0.6 + rand() * 1.3,
      alpha: 0.16 + rand() * 0.42,
    });
  }
  return stars;
}

export async function loadGlobeTexture(url) {
  const image = new Image();
  image.crossOrigin = 'anonymous';
  image.src = url;
  await image.decode();
  if (image.width !== image.height * 2) {
    throw new Error('The Earth texture must have a 2:1 aspect ratio.');
  }
  const texture = document.createElement('canvas');
  texture.width = image.width;
  texture.height = image.height;
  const context = texture.getContext('2d');
  context.drawImage(image, 0, 0);
  const imageData = context.getImageData(0, 0, texture.width, texture.height);
  return { image, imageData };
}

export class GlobeRenderer {
  constructor(canvas, loadedTexture, regionMask = null) {
    this.canvas = canvas;
    this.context = canvas.getContext('2d');
    this.earthImage = loadedTexture.image ?? null;
    this.texture = loadedTexture.imageData ?? loadedTexture;
    this.regionMask = regionMask;
    this.stars = createStarfield(130);

    // Try WebGL for razor-sharp Retina hardware-filtered Earth rendering.
    this.glCanvas = document.createElement('canvas');
    this.gl = null;
    this.initWebGL();

    // Always keep a clean 2D fallback ready in case WebGL is unavailable.
    if (!this.gl) {
      this.initFallback2D();
    }
  }

  initWebGL() {
    try {
      const gl = this.glCanvas.getContext('webgl', {
        alpha: true,
        premultipliedAlpha: true,
        antialias: true,
      });
      if (!gl) return;

      const vs = compileShader(gl, gl.VERTEX_SHADER, VERTEX_SHADER);
      const fs = compileShader(gl, gl.FRAGMENT_SHADER, FRAGMENT_SHADER);
      const program = gl.createProgram();
      gl.attachShader(program, vs);
      gl.attachShader(program, fs);
      gl.linkProgram(program);
      if (!gl.getProgramParameter(program, gl.LINK_STATUS)) return;

      gl.useProgram(program);
      const buffer = gl.createBuffer();
      gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
      gl.bufferData(
        gl.ARRAY_BUFFER,
        new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]),
        gl.STATIC_DRAW,
      );
      const aPos = gl.getAttribLocation(program, 'a_pos');
      gl.enableVertexAttribArray(aPos);
      gl.vertexAttribPointer(aPos, 2, gl.FLOAT, false, 0, 0);

      // Upload Earth texture with hardware linear filtering & horizontal repeat.
      const earthTex = gl.createTexture();
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, earthTex);
      gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.REPEAT);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      const source = this.earthImage ?? this.texture;
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, source);

      this.gl = gl;
      this.program = program;
      this.earthTex = earthTex;
      this.maskTex = null;
      this.uniforms = {
        resolution: gl.getUniformLocation(program, 'u_resolution'),
        center: gl.getUniformLocation(program, 'u_center'),
        radius: gl.getUniformLocation(program, 'u_radius'),
        yaw: gl.getUniformLocation(program, 'u_yaw'),
        pitch: gl.getUniformLocation(program, 'u_pitch'),
        earth: gl.getUniformLocation(program, 'u_earth'),
        mask: gl.getUniformLocation(program, 'u_mask'),
        maskSize: gl.getUniformLocation(program, 'u_maskSize'),
        hasMask: gl.getUniformLocation(program, 'u_hasMask'),
        selectedCode: gl.getUniformLocation(program, 'u_selectedCode'),
        hoveredCode: gl.getUniformLocation(program, 'u_hoveredCode'),
        zoom: gl.getUniformLocation(program, 'u_zoom'),
      };
      gl.uniform1i(this.uniforms.earth, 0);
      gl.uniform1i(this.uniforms.mask, 1);

      if (this.regionMask) this.uploadMaskTexture(this.regionMask);
    } catch {
      this.gl = null;
    }
  }

  uploadMaskTexture(mask) {
    const gl = this.gl;
    if (!gl || !mask) return;
    if (!this.maskTex) this.maskTex = gl.createTexture();
    const rgba = new Uint8Array(mask.width * mask.height * 4);
    for (let i = 0; i < mask.codes.length; i += 1) {
      rgba[i * 4] = mask.codes[i];
      rgba[i * 4 + 3] = 255;
    }
    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, this.maskTex);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.REPEAT);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, mask.width, mask.height, 0, gl.RGBA, gl.UNSIGNED_BYTE, rgba);
  }

  initFallback2D() {
    this.surface = document.createElement('canvas');
    this.surface.width = this.surface.height = 512;
    this.surfaceContext = this.surface.getContext('2d');
    const size = this.surface.width;
    this.image = this.surfaceContext.createImageData(size, size);
    this.pixels = [];
    for (let row = 0; row < size; row += 1) {
      for (let col = 0; col < size; col += 1) {
        const x = (2 * col + 1) / size - 1;
        const y = 1 - (2 * row + 1) / size;
        const r2 = x * x + y * y;
        if (r2 >= 1) continue;
        const z = Math.sqrt(1 - r2);
        const light = Math.max(0, -0.44 * x + 0.40 * y + 0.80 * z);
        this.pixels.push({
          to: (row * size + col) * 4,
          x, y, z,
          light: 0.24 + light * 0.90,
          rim: (1 - z) ** 3 * (0.35 + light * 0.65),
          alpha: Math.min(1, (1 - r2) * size / 3) * 255,
        });
      }
    }
  }

  setRegionMask(mask) {
    this.regionMask = mask;
    if (this.gl) this.uploadMaskTexture(mask);
  }

  drawWebGLGlobe(width, height, state, selectedCode, hoveredCode) {
    const gl = this.gl;
    if (this.glCanvas.width !== width || this.glCanvas.height !== height) {
      this.glCanvas.width = width;
      this.glCanvas.height = height;
    }
    gl.viewport(0, 0, width, height);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT);
    gl.useProgram(this.program);
    gl.uniform2f(this.uniforms.resolution, width, height);
    gl.uniform2f(this.uniforms.center, state.x * width, state.y * height);
    gl.uniform1f(this.uniforms.radius, state.diameter * height * 0.5);
    gl.uniform1f(this.uniforms.yaw, state.yaw);
    gl.uniform1f(this.uniforms.pitch, state.pitch ?? 0.15);
    gl.uniform1f(this.uniforms.hasMask, this.maskTex && this.regionMask ? 1 : 0);
    if (this.regionMask) {
      gl.uniform2f(this.uniforms.maskSize, this.regionMask.width, this.regionMask.height);
    }
    gl.uniform1f(this.uniforms.selectedCode, selectedCode);
    gl.uniform1f(this.uniforms.hoveredCode, hoveredCode);
    gl.uniform1f(this.uniforms.zoom, state.diameter);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    this.context.drawImage(this.glCanvas, 0, 0, width, height);
  }

  drawFallback2DGlobe(width, height, state, selectedCode, hoveredCode) {
    const { data, width: textureWidth, height: textureHeight } = this.texture;
    const mask = this.regionMask;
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

      let r = data[from] * px.light + px.rim * 22;
      let g = data[from + 1] * px.light + px.rim * 96;
      let b = data[from + 2] * px.light + px.rim * 165;

      if (mask && (selectedCode || hoveredCode)) {
        const mv = Math.min(maskMaxRow, Math.max(0, Math.floor(vNorm * mask.height)));
        const mu = Math.floor(u * mask.width);
        const code = mask.codes[mv * mask.width + mu];
        if (code === selectedCode && selectedCode) {
          r = r * 0.65 + 76; g = g * 0.65 + 235; b = b * 0.65 + 188;
        } else if (code === hoveredCode && hoveredCode) {
          r = r * 0.78 + 56; g = g * 0.78 + 112; b = b * 0.78 + 180;
        }
      }
      const to = px.to;
      output[to] = r; output[to + 1] = g; output[to + 2] = b; output[to + 3] = px.alpha;
    }
    this.surfaceContext.putImageData(this.image, 0, 0);
    const diameter = state.diameter * height;
    this.context.save();
    this.context.shadowColor = '#5aadff88';
    this.context.shadowBlur = Math.min(60, diameter * 0.08);
    this.context.drawImage(
      this.surface,
      state.x * width - diameter / 2,
      state.y * height - diameter / 2,
      diameter,
      diameter,
    );
    this.context.restore();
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
      showStars = false,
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

    if (showStars) {
      context.save();
      context.fillStyle = '#dce8ff';
      for (const s of this.stars) {
        context.globalAlpha = s.alpha;
        context.beginPath();
        context.arc(s.x * width, s.y * height, s.size * ratio, 0, TAU);
        context.fill();
      }
      context.restore();
    }

    if (state.visible) {
      const mask = this.regionMask;
      const selectedCode = mask && selectedRegionId ? mask.idToIndex.get(selectedRegionId) ?? 0 : 0;
      const hoveredCode = mask && hoveredRegionId && hoveredRegionId !== selectedRegionId
        ? mask.idToIndex.get(hoveredRegionId) ?? 0
        : 0;

      if (this.gl) {
        this.drawWebGLGlobe(width, height, state, selectedCode, hoveredCode);
      } else {
        this.drawFallback2DGlobe(width, height, state, selectedCode, hoveredCode);
      }

      // Draw subtle continent labels (e.g., Antarctica).
      context.save();
      context.font = `${Math.round(12 * ratio)}px system-ui, sans-serif`;
      context.textAlign = 'center';
      context.textBaseline = 'middle';
      for (const label of labels) {
        const pt = latLonToScreen(label.lat, label.lon, width, height, state);
        if (!pt.visible) continue;
        context.fillStyle = 'rgba(225, 236, 255, 0.85)';
        context.strokeStyle = 'rgba(8, 14, 28, 0.85)';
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
          context.strokeStyle = 'rgba(159, 242, 203, 0.8)';
          context.lineWidth = 2.2 * ratio;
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
          context.font = `600 ${Math.round(12.5 * ratio)}px system-ui, sans-serif`;
          const textW = context.measureText(marker.label).width;
          const padX = 8 * ratio;
          const boxH = 24 * ratio;
          const bx = pt.x - textW / 2 - padX;
          const by = pt.y - baseR - boxH - 8 * ratio;
          context.fillStyle = 'rgba(8, 14, 28, 0.92)';
          context.strokeStyle = 'rgba(159, 242, 203, 0.78)';
          context.lineWidth = 1.4 * ratio;
          context.beginPath();
          context.roundRect(bx, by, textW + padX * 2, boxH, 7 * ratio);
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
        context.strokeStyle = 'rgba(159, 242, 203, 0.78)';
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
    context.lineWidth = 2.2 * ratio;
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
        context.arc(x * width, y * height, 2.5 * ratio, 0, TAU);
        context.fill();
      }
    }
    // Crisp glowing pinch rings for ALL pinching hands.
    for (const { x, y } of state.pinches || []) {
      context.save();
      context.beginPath();
      context.arc(x * width, y * height, 12 * ratio, 0, TAU);
      context.strokeStyle = '#9ff2cb';
      context.lineWidth = 3 * ratio;
      context.stroke();
      context.beginPath();
      context.arc(x * width, y * height, 4 * ratio, 0, TAU);
      context.fillStyle = '#ffffff';
      context.fill();
      context.restore();
    }
  }
}
