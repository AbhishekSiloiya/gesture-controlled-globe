import { renderQuality } from './perf.mjs';
import { latLonToScreen, TAU } from './projection.mjs';

const clampLabel = (v, min, max) => Math.min(max, Math.max(min, v));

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
uniform float u_hasMask;
uniform float u_selectedCode;
uniform float u_hoveredCode;

const float PI = 3.14159265359;
const float TAU = 6.28318530718;

float maskCode(vec2 uv) {
  return floor(texture2D(u_mask, vec2(fract(uv.x), clamp(uv.y, 0.0, 1.0))).r * 255.0 + 0.5);
}

void main() {
  vec2 topDown = vec2(gl_FragCoord.x, u_resolution.y - gl_FragCoord.y);
  vec2 d = (topDown - u_center) / max(1.0, u_radius);
  vec2 p = vec2(d.x, -d.y);
  float r2 = dot(p, p);
  float r = sqrt(max(r2, 0.0));

  // Soft outer atmospheric halo beyond the limb.
  float haloGlow = exp(-max(0.0, r - 1.0) * 11.5) * 0.58;
  vec3 haloColor = vec3(0.30, 0.68, 1.0) * haloGlow;
  if (r >= 1.0) {
    gl_FragColor = vec4(haloColor, haloGlow);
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

  // Lift very dark NASA Blue Marble oceans into rich sapphire blue so continents pop cleanly.
  float isOcean = smoothstep(0.01, 0.12, tex.b - max(tex.r, tex.g * 0.9));
  vec3 oceanLift = mix(tex, max(tex, vec3(0.05, 0.19, 0.42)) * 1.18, isOcean * 0.72);

  // Balanced studio + sunlight shading so the night side stays readable and vibrant for kids.
  vec3 sunDir = normalize(vec3(-0.36, 0.34, 0.87));
  vec3 viewDir = vec3(0.0, 0.0, 1.0);
  float ndl = max(0.0, dot(normal, sunDir));
  float shade = 0.48 + pow(ndl, 0.88) * 0.66;

  vec3 halfVec = normalize(sunDir + viewDir);
  float spec = pow(max(0.0, dot(normal, halfVec)), 32.0) * isOcean * 0.28;

  vec3 color = oceanLift * shade + vec3(0.86, 0.95, 1.0) * spec;

  // Subtle interior-only region tint (sharp coastlines are drawn as smooth Retina vectors on top).
  if (u_hasMask > 0.5 && (u_selectedCode > 0.5 || u_hoveredCode > 0.5)) {
    float code = maskCode(uv);
    if (u_selectedCode > 0.5 && abs(code - u_selectedCode) < 0.4) {
      color = mix(color, vec3(0.28, 0.94, 0.72), 0.26);
    } else if (u_hoveredCode > 0.5 && abs(code - u_hoveredCode) < 0.4) {
      color = mix(color, vec3(0.42, 0.74, 1.0), 0.20);
    }
  }

  // Atmospheric Fresnel limb glow blending seamlessly into the outer halo (zero dark seam!).
  float rim = pow(1.0 - z, 3.0) * (0.45 + 0.55 * ndl);
  color += vec3(0.26, 0.66, 1.0) * rim * 0.95;

  float edge = 1.0 - smoothstep(1.0 - 2.6 / max(10.0, u_radius), 1.0, r);
  vec3 outColor = mix(haloColor, color, edge);
  float outAlpha = mix(haloGlow, 1.0, edge);
  gl_FragColor = vec4(outColor, outAlpha);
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

function createStarfield(count = 160) {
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
      size: 0.6 + rand() * 1.4,
      alpha: 0.14 + rand() * 0.48,
    });
  }
  return stars;
}

function extractImageData(image) {
  const texture = document.createElement('canvas');
  texture.width = image.width;
  texture.height = image.height;
  const context = texture.getContext('2d');
  context.drawImage(image, 0, 0);
  return context.getImageData(0, 0, texture.width, texture.height);
}

export async function loadGlobeTexture(url) {
  const image = new Image();
  image.crossOrigin = 'anonymous';
  image.src = url;
  await image.decode();
  if (image.width !== image.height * 2) {
    throw new Error('The Earth texture must have a 2:1 aspect ratio.');
  }
  // Defer synchronous 4K getImageData() readback — WebGL uploads the Image directly.
  return { image, imageData: null };
}

export class GlobeRenderer {
  constructor(canvas, loadedTexture, regionMask = null, options = {}) {
    this.canvas = canvas;
    this.context = canvas.getContext('2d');
    this.earthImage = loadedTexture.image ?? null;
    this.texture = loadedTexture.imageData ?? (loadedTexture.image ? null : loadedTexture);
    this.regionMask = regionMask;
    this.isMobile = Boolean(options.isMobile);
    this.qualityGrade = 0;
    this.geojson = null;
    this.regionGeojson = null;
    this.labelCandidates = [];
    this.textWidthCache = new Map();
    this.lastGlKey = '';
    this.renderRatio = 1;
    this.stars = createStarfield(this.isMobile ? 70 : 160);
    // When a stacked <canvas id="globe-gl"> is supplied, WebGL renders directly to the compositor
    // with ZERO glCanvas → 2D drawImage() copy (eliminates ReadPixels GPU stalls on tablets/TVs!).
    this.externalGlCanvas = options.glCanvas ?? null;
    this.glCanvas = this.externalGlCanvas ?? document.createElement('canvas');
    this.gl = null;
    this.initWebGL();
    if (!this.gl) {
      if (this.externalGlCanvas) this.externalGlCanvas.hidden = true;
      this.initFallback2D();
    } else if (this.externalGlCanvas) {
      this.externalGlCanvas.hidden = false;
    }
  }

  setQualityGrade(grade) {
    const next = Math.max(0, Math.min(2, Math.round(grade || 0)));
    if (next !== this.qualityGrade) {
      this.qualityGrade = next;
      this.lastGlKey = '';
    }
  }

  setGeoJson(geojson, regionGeojson = null) {
    this.geojson = geojson;
    if (regionGeojson) this.regionGeojson = regionGeojson;
    // Pre-filter and pre-sort label candidates once instead of every animation frame.
    this.labelCandidates = (geojson?.features ?? [])
      .filter((f) => f.properties?.center && f.properties?.regionId !== 'antarctica')
      .map((f) => f.properties)
      .sort((a, b) => (b.population || 0) - (a.population || 0));
    this.textWidthCache.clear();
  }

  setRegionMask(mask) {
    this.regionMask = mask;
    this.lastGlKey = '';
    if (this.gl) this.uploadMaskTexture(mask);
  }

  getTargetRatio(interacting = false) {
    const cw = this.canvas.clientWidth || 1280;
    const ch = this.canvas.clientHeight || 720;
    const effectiveGrade = this.isMobile && interacting ? Math.max(1, this.qualityGrade) : this.qualityGrade;
    return renderQuality(this.isMobile, effectiveGrade, cw, ch, window.devicePixelRatio || 1).ratio;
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

      const earthTex = gl.createTexture();
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, earthTex);
      gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.REPEAT);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, this.earthImage ?? this.texture);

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
        hasMask: gl.getUniformLocation(program, 'u_hasMask'),
        selectedCode: gl.getUniformLocation(program, 'u_selectedCode'),
        hoveredCode: gl.getUniformLocation(program, 'u_hoveredCode'),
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
    if (!this.texture && this.earthImage) {
      this.texture = extractImageData(this.earthImage);
    }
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
        const light = Math.max(0, -0.36 * x + 0.34 * y + 0.87 * z);
        this.pixels.push({
          to: (row * size + col) * 4,
          x, y, z,
          light: 0.48 + light * 0.66,
          rim: (1 - z) ** 3 * (0.45 + light * 0.55),
          alpha: Math.min(1, (1 - r2) * size / 3) * 255,
        });
      }
    }
  }

  drawWebGLGlobe(width, height, state, selectedCode, hoveredCode) {
    const gl = this.gl;
    const hasMask = this.maskTex && this.regionMask ? 1 : 0;
    const glKey = [
      width,
      height,
      state.x.toFixed(4),
      state.y.toFixed(4),
      state.diameter.toFixed(4),
      state.yaw.toFixed(5),
      (state.pitch ?? 0.15).toFixed(5),
      selectedCode,
      hoveredCode,
      hasMask,
    ].join('|');

    if (this.glCanvas.width !== width || this.glCanvas.height !== height || glKey !== this.lastGlKey) {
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
      gl.uniform1f(this.uniforms.hasMask, hasMask);
      gl.uniform1f(this.uniforms.selectedCode, selectedCode);
      gl.uniform1f(this.uniforms.hoveredCode, hoveredCode);
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
      this.lastGlKey = glKey;
    }
    // Zero-copy path: external <canvas id="globe-gl"> is already composited directly underneath!
    if (!this.externalGlCanvas) {
      this.context.drawImage(this.glCanvas, 0, 0, width, height);
    }
  }

  drawFallback2DGlobe(width, height, state) {
    const { data, width: textureWidth, height: textureHeight } = this.texture;
    const output = this.image.data;
    const pitch = state.pitch ?? 0.15;
    const sinP = Math.sin(pitch);
    const cosP = Math.cos(pitch);
    const turn = -state.yaw / TAU;
    const invTau = 1 / TAU;
    const invPi = 1 / Math.PI;
    const texMaxRow = textureHeight - 1;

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

      const to = px.to;
      output[to] = Math.min(255, data[from] * px.light + px.rim * 22);
      output[to + 1] = Math.min(255, data[from + 1] * px.light + px.rim * 102);
      output[to + 2] = Math.min(255, data[from + 2] * px.light + px.rim * 170);
      output[to + 3] = px.alpha;
    }
    this.surfaceContext.putImageData(this.image, 0, 0);
    const diameter = state.diameter * height;
    this.context.drawImage(
      this.surface,
      state.x * width - diameter / 2,
      state.y * height - diameter / 2,
      diameter,
      diameter,
    );
  }

  /** Draws crisp, infinitely sharp anti-aliased vector borders for one feature from a GeoJSON collection. */
  drawFeatureVectorOutline(collection, featureId, width, height, state, ratio, strokeStyle, lineWidth) {
    if (!collection || !featureId) return;
    const feature = collection.features.find((f) => f.properties.id === featureId);
    if (!feature) return;

    const { context } = this;
    const cx = state.x * width;
    const cy = state.y * height;
    const radius = state.diameter * height * 0.5;

    context.save();
    context.beginPath();
    context.arc(cx, cy, radius, 0, TAU);
    context.clip();

    context.beginPath();
    const geom = feature.geometry;
    const polygons = geom.type === 'Polygon' ? [geom.coordinates] : geom.coordinates;
    for (const poly of polygons) {
      for (const ring of poly) {
        let drawing = false;
        let prevLon = null;
        for (let i = 0; i < ring.length; i += 1) {
          const [lon, lat] = ring[i];
          const pt = latLonToScreen(lat, lon, width, height, state);
          if (!pt.visible || (prevLon !== null && Math.abs(lon - prevLon) > 120)) {
            drawing = false;
          } else if (!drawing) {
            context.moveTo(pt.x, pt.y);
            drawing = true;
          } else {
            context.lineTo(pt.x, pt.y);
          }
          prevLon = lon;
        }
      }
    }
    context.lineJoin = 'round';
    context.lineCap = 'round';
    // Soft glowing bloom pass underneath the razor-sharp vector border.
    context.save();
    context.strokeStyle = strokeStyle;
    context.globalAlpha = 0.36;
    context.lineWidth = (lineWidth * 3.4) * ratio;
    context.stroke();
    context.restore();
    context.strokeStyle = strokeStyle;
    context.lineWidth = lineWidth * ratio;
    context.stroke();
    context.restore();
  }

  /** Draws collision-free country labels when zoomed in. */
  drawDynamicCountryLabels(width, height, state, ratio, alpha, selectedId) {
    if (!this.geojson?.features || alpha <= 0.04) return;
    const { context } = this;
    const cx = state.x * width;
    const cy = state.y * height;
    const radius = state.diameter * height * 0.5;

    context.save();
    context.beginPath();
    context.arc(cx, cy, radius * 0.96, 0, TAU);
    context.clip();

    const fontPx = Math.round(clampLabel(10.5 + (state.diameter - 0.9) * 2.2, 10.5, 13.5) * ratio);
    context.font = `600 ${fontPx}px system-ui, -apple-system, sans-serif`;
    context.textAlign = 'center';
    context.textBaseline = 'middle';

    // Reuse pre-sorted candidates and cached text widths so zero allocations/sorts happen per frame.
    const candidates = this.labelCandidates;
    const placed = [];
    const padX = 8 * ratio;
    const padY = 6 * ratio;

    for (const country of candidates) {
      const [lon, lat] = country.center;
      const pt = latLonToScreen(lat, lon, width, height, state);
      if (!pt.visible || pt.z < 0.24) continue;

      const cacheKey = `${fontPx}:${country.name}`;
      let textW = this.textWidthCache.get(cacheKey);
      if (textW === undefined) {
        textW = context.measureText(country.name).width;
        this.textWidthCache.set(cacheKey, textW);
      }
      const box = {
        x1: pt.x - textW / 2 - padX,
        x2: pt.x + textW / 2 + padX,
        y1: pt.y - fontPx * 0.65 - padY,
        y2: pt.y + fontPx * 0.65 + padY,
      };
      if (placed.some((b) => !(box.x2 < b.x1 || box.x1 > b.x2 || box.y2 < b.y1 || box.y1 > b.y2))) {
        continue;
      }
      placed.push(box);

      const isSelected = country.id === selectedId;
      context.globalAlpha = isSelected ? 1 : alpha * Math.min(1, (pt.z - 0.22) * 2.4);
      context.strokeStyle = 'rgba(5, 10, 22, 0.88)';
      context.lineWidth = 3.2 * ratio;
      context.strokeText(country.name, pt.x, pt.y);
      context.fillStyle = isSelected ? '#9ff2cb' : 'rgba(238, 245, 255, 0.94)';
      context.fillText(country.name, pt.x, pt.y);

      if (placed.length >= 28) break;
    }
    context.restore();
  }

  /** Draws subtle anti-aliased country border hairlines across the visible hemisphere. */
  drawSubtleCountryGrid(width, height, state, ratio) {
    if (!this.geojson?.features) return;
    const { context } = this;
    const cx = state.x * width;
    const cy = state.y * height;
    const radius = state.diameter * height * 0.5;

    context.save();
    context.beginPath();
    context.arc(cx, cy, radius, 0, TAU);
    context.clip();

    context.beginPath();
    for (const feature of this.geojson.features) {
      const geom = feature.geometry;
      const polygons = geom.type === 'Polygon' ? [geom.coordinates] : geom.coordinates;
      for (const poly of polygons) {
        const ring = poly[0];
        let drawing = false;
        let prevLon = null;
        for (let i = 0; i < ring.length; i += 1) {
          const [lon, lat] = ring[i];
          const pt = latLonToScreen(lat, lon, width, height, state);
          if (!pt.visible || (prevLon !== null && Math.abs(lon - prevLon) > 120)) {
            drawing = false;
          } else if (!drawing) {
            context.moveTo(pt.x, pt.y);
            drawing = true;
          } else {
            context.lineTo(pt.x, pt.y);
          }
          prevLon = lon;
        }
      }
    }
    context.strokeStyle = 'rgba(255, 255, 255, 0.16)';
    context.lineWidth = 0.75 * ratio;
    context.lineJoin = 'round';
    context.stroke();
    context.restore();
  }

  render(frame, state, showTracking, options = {}) {
    const {
      selectedRegionId = null,
      hoveredRegionId = null,
      selectedIsRegion = false,
      markers = [],
      activeMarkerId = null,
      labels = [],
      pulse = 0,
      showStars = false,
      interacting = false,
    } = options;

    const { canvas, context } = this;
    const ratio = this.getTargetRatio(interacting);
    this.renderRatio = ratio;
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
      const cx = state.x * width;
      const cy = state.y * height;
      const minStarR = (this.externalGlCanvas && state.visible) ? state.diameter * height * 0.51 : 0;
      const minStarR2 = minStarR * minStarR;
      for (const s of this.stars) {
        const sx = s.x * width;
        const sy = s.y * height;
        if (minStarR2 > 0) {
          const dx = sx - cx;
          const dy = sy - cy;
          if (dx * dx + dy * dy < minStarR2) continue;
        }
        context.globalAlpha = s.alpha;
        context.beginPath();
        context.arc(sx, sy, s.size * ratio, 0, TAU);
        context.fill();
      }
      context.restore();
    }

    if (!state.visible && this.externalGlCanvas && this.gl) {
      this.gl.clearColor(0, 0, 0, 0);
      this.gl.clear(this.gl.COLOR_BUFFER_BIT);
      this.lastGlKey = '';
    }

    if (state.visible) {
      const mask = this.regionMask;
      const selectedCode = mask && selectedRegionId && !selectedIsRegion
        ? mask.idToIndex.get(selectedRegionId) ?? 0
        : 0;
      const hoveredCode = mask && hoveredRegionId && hoveredRegionId !== selectedRegionId
        ? mask.idToIndex.get(hoveredRegionId) ?? 0
        : 0;

      if (this.gl) {
        this.drawWebGLGlobe(width, height, state, selectedCode, hoveredCode);
      } else {
        this.drawFallback2DGlobe(width, height, state);
      }

      // Smooth anti-aliased country borders (skip while actively moving on mobile to stay silky).
      const gridThreshold = this.isMobile ? 1.15 : 0.85;
      if (state.diameter >= gridThreshold && !(this.isMobile && interacting)) {
        this.drawSubtleCountryGrid(width, height, state, ratio);
      }

      // Razor-sharp Retina vector borders for hovered/selected country (or region dock selection).
      if (hoveredRegionId && hoveredRegionId !== selectedRegionId) {
        this.drawFeatureVectorOutline(this.geojson, hoveredRegionId, width, height, state, ratio, 'rgba(185, 226, 255, 0.82)', 1.7);
      }
      if (selectedRegionId) {
        const col = selectedIsRegion ? (this.regionGeojson ?? this.geojson) : this.geojson;
        this.drawFeatureVectorOutline(col, selectedRegionId, width, height, state, ratio, 'rgba(159, 242, 203, 0.96)', 2.4);
      }

      // Smooth cross-fade between continent labels (zoomed out) and collision-free country labels (zoomed in).
      const countryAlpha = Math.min(1, Math.max(0, (state.diameter - 0.90) / 0.28));
      const continentAlpha = 1 - countryAlpha * 0.72;

      context.save();
      context.font = `600 ${Math.round(12.5 * ratio)}px system-ui, -apple-system, sans-serif`;
      context.textAlign = 'center';
      context.textBaseline = 'middle';
      for (const label of labels) {
        const pt = latLonToScreen(label.lat, label.lon, width, height, state);
        if (!pt.visible || pt.z < 0.22) continue;
        context.globalAlpha = label.always ? 0.92 : continentAlpha * 0.88;
        context.fillStyle = 'rgba(232, 240, 255, 0.95)';
        context.strokeStyle = 'rgba(8, 14, 28, 0.88)';
        context.lineWidth = 3.2 * ratio;
        context.strokeText(label.text, pt.x, pt.y);
        context.fillText(label.text, pt.x, pt.y);
      }
      context.restore();

      if (countryAlpha > 0.04) {
        this.drawDynamicCountryLabels(width, height, state, ratio, countryAlpha, selectedIsRegion ? null : selectedRegionId);
      }

      // Place markers for the selected region.
      for (const marker of markers) {
        const pt = latLonToScreen(marker.lat, marker.lon, width, height, state);
        if (!pt.visible) continue;
        const isActive = marker.id === activeMarkerId;
        const baseR = (isActive ? 7.5 : 5.5) * ratio;
        context.save();
        if (isActive) {
          const ringR = baseR + (6 + 5 * Math.sin(pulse * 5)) * ratio;
          context.beginPath();
          context.arc(pt.x, pt.y, ringR, 0, TAU);
          context.strokeStyle = 'rgba(159, 242, 203, 0.85)';
          context.lineWidth = 2.4 * ratio;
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
          context.font = `600 ${Math.round(13 * ratio)}px system-ui, sans-serif`;
          const textW = context.measureText(marker.label).width;
          const padX = 9 * ratio;
          const boxH = 26 * ratio;
          const bx = pt.x - textW / 2 - padX;
          const by = pt.y - baseR - boxH - 8 * ratio;
          context.fillStyle = 'rgba(8, 14, 28, 0.9)';
          context.strokeStyle = 'rgba(159, 242, 203, 0.8)';
          context.lineWidth = 1.4 * ratio;
          context.beginPath();
          context.roundRect(bx, by, textW + padX * 2, boxH, 8 * ratio);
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

    if (!showTracking || !frame?.hands?.length) return;
    context.lineWidth = 2.2 * ratio;
    context.lineCap = 'round';
    for (const { id, landmarks } of frame.hands) {
      const color = id === 'left' ? 'rgba(136, 224, 188, 0.85)' : 'rgba(163, 190, 255, 0.85)';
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
      context.arc(x * width, y * height, 13 * ratio, 0, TAU);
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
