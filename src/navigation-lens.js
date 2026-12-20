import { glassInteractionUniforms, glassMaterialFunctions, glassSamplingFunctions, navigationSurfaceFunctions } from './glass-material.js';
import { glassRadius, setGlassUniforms } from './glass-settings.js';
import { updateGlassShadow } from './glass-shadow.js';

const vertex = `#version 300 es
void main() {
  vec2 point = vec2(float((gl_VertexID << 1) & 2), float(gl_VertexID & 2));
  gl_Position = vec4(point * 2.0 - 1.0, 0.0, 1.0);
}`;

const fragment = `#version 300 es
precision highp float;
uniform sampler2D u_image;
uniform sampler2D u_ink;
uniform sampler2D u_rail;
uniform bool u_renderRail;
uniform bool u_hasInk;
uniform vec4 u_baseInk;
uniform vec4 u_blueInk;
uniform vec2 u_resolution;
uniform vec4 u_crop;
uniform vec4 u_bar;
uniform float u_railRadius;
uniform vec4 u_selected;
uniform float u_dark;
uniform float u_motion;
uniform float u_flex;
uniform float u_pulse;
uniform float u_glow;
uniform float u_liveNavOptics;
uniform float u_holdExposure;
out vec4 color;
${glassInteractionUniforms}

${glassSamplingFunctions}

float roundedBox(vec2 p, vec2 halfSize, float radius) {
  vec2 q = abs(p) - halfSize + radius;
  return length(max(q, 0.0)) + min(max(q.x, q.y), 0.0) - radius;
}

float luminance(vec3 color) {
  return dot(color, vec3(0.2126, 0.7152, 0.0722));
}
${glassMaterialFunctions}
${navigationSurfaceFunctions}

vec4 readRail(vec2 uv) {
  return texture(u_rail, vec2(uv.x, 1.0 - uv.y));
}

vec3 sampleUnderlay(vec2 uv, float clarity, float contour) {
  vec4 rail = readRail(uv);
  vec2 sourceUV = u_crop.xy + uv * u_crop.zw;
  vec3 backdrop = rail.a > 0.995 && clarity == 0.0 ? vec3(0.0) : textureLod(u_image, sourceUV, 0.0).rgb;
  vec3 underlay = rail.rgb + (1.0 - rail.a) * backdrop;
  float availableLight = smoothstep(0.01, 0.48, max(backdrop.r, max(backdrop.g, backdrop.b)));
  availableLight = max(availableLight, 0.78 * u_liveNavOptics * u_motion);
  vec3 transmitted = mix(underlay, backdrop, clarity * availableLight * rail.a);
  // Keep the sampled rail silhouette legible through the curved glass over a bright backdrop.
  float railContour = rail.a * (1.0 - smoothstep(0.82, 0.99, rail.a));
  return transmitted * (1.0 - contour * railContour * availableLight);
}

vec3 sampleRestingLens(vec2 uv, vec2 stepUV) {
  vec2 a = stepUV * vec2(0.92, 0.52);
  vec2 b = stepUV * vec2(-0.52, 0.92);
  return sampleUnderlay(uv, 0.0, 0.0) * 0.36
    + (sampleUnderlay(uv + a, 0.0, 0.0) + sampleUnderlay(uv - a, 0.0, 0.0)
    + sampleUnderlay(uv + b, 0.0, 0.0) + sampleUnderlay(uv - b, 0.0, 0.0)) * 0.16;
}

float scatterInk(vec2 uv, vec2 across, vec2 along) {
  return texture(u_ink, uv).a * 0.50
    + (texture(u_ink, uv + across + along).a + texture(u_ink, uv + across - along).a) * 0.18
    + texture(u_ink, uv - across * 0.60).a * 0.14;
}

void main() {
  vec2 pixel = vec2(gl_FragCoord.x, u_resolution.y - gl_FragCoord.y);
  vec2 uv = pixel / u_resolution;
  if (u_renderRail) {
    color = renderNavigationSurface(pixel, uv, u_resolution, u_bar, u_railRadius, u_pulse, u_glow, 1.0);
    return;
  }

  vec2 selectedHalf = u_selected.zw * 0.5;
  float selectedRadius = max(1.0, min(selectedHalf.x, selectedHalf.y));
  vec2 relative = pixel - (u_selected.xy + selectedHalf);
  float selectedDistance = roundedBox(relative, selectedHalf, selectedRadius);
  float selectedCoverage = 1.0 - smoothstep(-1.1, 0.8, selectedDistance);
  float glyphCoverage = clamp(0.5 - selectedDistance / max(fwidth(selectedDistance), 1.0), 0.0, 1.0);
  vec2 gradient = vec2(dFdx(selectedDistance), -dFdy(selectedDistance));
  vec2 normal = gradient / max(length(gradient), 0.001);

  vec4 rail = readRail(uv);
  // Lift the visible rail's midtones after sampling, keeping the capsule's material independent.
  rail.rgb += rail.rgb * (rail.a - rail.rgb) * (0.14 * (1.0 - u_dark));
  float baseGlyph = u_hasInk ? texture(u_ink, uv).a * u_baseInk.a : 0.0;
  if (selectedCoverage <= 0.0) {
    color = mix(rail, vec4(u_baseInk.rgb, 1.0), baseGlyph);
    return;
  }

  float depth = max(0.0, -selectedDistance) / selectedRadius;
  // The flat face samples the rail at its original scale. Only the bevel bends light.
  float bevel = 1.0 - smoothstep(0.02, GLASS_EDGE_RANGE * 2.0, depth);
  float straightEdge = 1.0 - smoothstep(0.42, 0.86, abs(relative.x) / max(selectedHalf.x, 1.0));
  float bow = pow(abs(normal.y), 4.0) * straightEdge;
  float bend = mix(-0.19 - 0.025 * abs(u_flex), 0.0, bow);
  float bowDepth = 1.0 - smoothstep(0.02, 0.53, depth);
  vec2 displacement = normal * selectedRadius * (bevel * bend + bow * bowDepth * 0.24);
  vec2 sourceUV = uv + displacement / u_resolution * (u_motion * u_profile.z);
  float shoulder = abs(normal.x * normal.y) * 2.0;
  float dispersionEdge = 1.0 - smoothstep(0.03, 0.24, depth);
  vec2 split = -normal * selectedRadius * (0.028 + 0.057 * shoulder)
    * dispersionEdge * (u_motion * u_profile.z) / u_resolution;
  // Preserve the rendered rail's contrast where the capsule refracts its edge.
  float clarity = u_glow * mix(0.065, mix(0.23, 0.04, bevel * (1.0 - u_dark)), u_motion);
  clarity = max(clarity, (0.56 + 0.19 * (1.0 - bevel)) * u_liveNavOptics * u_motion);
  float contour = 0.28 * bevel * u_motion * (1.0 - u_dark);
  vec3 transmission = vec3(0.0);
  if (u_motion > 0.0) {
    transmission = sampleUnderlay(sourceUV, clarity, contour);
    // The blur radius grows towards the bevel and spreads out of the lens center.
    vec2 spread = normal * selectedRadius * 0.066 * dispersionEdge / u_resolution;
    vec3 scattered = sampleUnderlay(sourceUV - spread * 0.60, clarity, contour) * 0.34
      + sampleUnderlay(sourceUV + spread, clarity, contour) * 0.66;
    transmission.r = sampleUnderlay(sourceUV + split, clarity, contour).r;
    transmission.b = sampleUnderlay(sourceUV - split * 0.78, clarity, contour).b;
    transmission = mix(transmission, scattered, u_motion * dispersionEdge * 0.48);

    vec2 softStep = vec2(selectedRadius * 0.092) / u_resolution;
    vec3 softened = 0.40 * transmission;
    softened += 0.15 * (sampleUnderlay(sourceUV + vec2(softStep.x, 0.0), clarity, contour)
      + sampleUnderlay(sourceUV - vec2(softStep.x, 0.0), clarity, contour)
      + sampleUnderlay(sourceUV + vec2(0.0, softStep.y), clarity, contour)
      + sampleUnderlay(sourceUV - vec2(0.0, softStep.y), clarity, contour));
    transmission = mix(transmission, softened, u_motion * smoothstep(0.22, 0.50, depth));
  }
  vec3 restingScene = transmission;
  float restingTone = mix(0.93, 0.34 + luminance(transmission) * 0.08, u_dark);
  if (u_motion < 1.0) {
    // Soften the transmitted rail under the resting capsule, before compositing the label and icon.
    vec2 blurStep = clamp(selectedRadius * 0.085, 0.85, 8.0)
      * ((1.0 + u_material_blur * 0.58) * u_profile.x) / u_resolution;
    restingScene = sampleRestingLens(uv, blurStep);
    if (u_motion == 0.0) transmission = restingScene;
    // Keep a dark capsule on dark surfaces, but let it carry color over a bright image.
    float sceneLight = smoothstep(0.24, 0.62, luminance(restingScene));
    restingTone = mix(0.93, mix(0.36, 0.74, sceneLight), u_dark);
  }
  vec3 resting = restingScene * restingTone;
  float restingChroma = max(restingScene.r, max(restingScene.g, restingScene.b))
    - min(restingScene.r, min(restingScene.g, restingScene.b));
  resting = mix(resting, clamp(mix(vec3(luminance(resting)), resting, mix(1.30, 1.58, u_dark)), 0.0, 1.0),
    smoothstep(0.06, 0.25, restingChroma));
  float illumination = u_glow * mix(0.39, 0.40, u_dark);
  vec3 surface = exposeGlass(mix(resting, transmission, u_motion), illumination);
  float opticalDepth = smoothstep(0.13, 0.44, depth);
  float transmittedChroma = max(transmission.r, max(transmission.g, transmission.b))
    - min(transmission.r, min(transmission.g, transmission.b));
  float tintStrength = smoothstep(0.035, 0.26, transmittedChroma);
  float lensLight = luminance(surface);
  vec3 denserTransmission = surface + (surface - lensLight) * mix(0.48, 0.61, u_dark);
  denserTransmission -= lensLight * u_dark * 0.135;
  surface = mix(surface, clamp(denserTransmission, 0.0, 1.0), u_motion * tintStrength * opticalDepth);
  float rimWidth = mix(1.45, clamp(selectedRadius * 0.038, 1.5, 3.0), u_motion);
  float edge = exp(-pow((selectedDistance + rimWidth * 0.64) / rimWidth, 2.0));
  vec3 blueGlyph = vec3(0.0);
  if (u_hasInk) {
    // Keep the glyphs registered to the bar and bend their contours only at the rim.
    float inkBevel = 1.0 - smoothstep(0.02, 0.50, depth);
    float inkBend = mix(0.04, 0.28, 1.0 - bow);
    vec2 inkUV = uv - normal * (selectedRadius * inkBend * inkBevel * u_motion) / u_resolution;
    float fringe = 1.0 - smoothstep(0.015, 0.27, depth);
    float spread = fringe * fringe * u_motion * selectedRadius * 0.067;
    vec3 ink;
    if (spread > 0.5) {
      vec2 across = normal * spread / u_resolution;
      vec2 along = vec2(-normal.y, normal.x) * spread * 0.48 / u_resolution;
      vec2 splitInk = normal * selectedRadius * (0.051 + shoulder * 0.061) * fringe * u_motion / u_resolution;
      ink = vec3(scatterInk(inkUV + splitInk, across, along),
        scatterInk(inkUV, across, along), scatterInk(inkUV - splitInk, across, along));
    } else {
      ink = vec3(texture(u_ink, inkUV).a);
    }
    blueGlyph = smoothstep(vec3(0.0), vec3(0.82), ink) * u_blueInk.a;
  }
  if (u_motion > 0.0 && edge > 0.01 && u_profile.w > 0.0) {
    // A curved surface sees both the rail just inside the edge and the scene outside it.
    vec2 rimStep = normal * selectedRadius * 0.24 / u_resolution;
    vec2 innerUV = uv - rimStep;
    vec3 innerLight = sampleUnderlay(innerUV, 0.0, 0.0);
    vec3 outerLight = sampleGlassEnvironment(uv, normal, -selectedDistance / u_density, u_resolution);
    innerLight.r = sampleUnderlay(innerUV + split, 0.0, 0.0).r;
    innerLight.b = sampleUnderlay(innerUV - split, 0.0, 0.0).b;
    vec2 tangent = vec2(-normal.y, normal.x) * selectedRadius * 0.043 / u_resolution;
    vec3 rimScatter = (sampleUnderlay(innerUV + tangent, 0.0, 0.0)
      + sampleUnderlay(innerUV - tangent, 0.0, 0.0)) * 0.5;
    vec3 environment = mix(mix(innerLight, rimScatter, 0.40), outerLight, 0.40);
    float outside = luminance(outerLight);
    float facing = dot(normal, vec2(-0.24, -0.971));
    float gain = glassRimGain();
    float glint = 0.19 * pow(max(facing, 0.0), 3.0) + 0.14 * pow(max(-facing, 0.0), 4.0);
    vec3 rim = environment * (0.66 + 0.22 * outside);
    rim += (glint + 0.08) * gain * (1.0 - outside) * vec3(0.92, 0.97, 1.0);
    rim += (outerLight - vec3(outside)) * 0.25;
    rim += (1.0 - clamp(rim, 0.0, 1.0)) * (glint * 0.48 * gain) * mix(vec3(0.60), outerLight, 0.66);
    surface = mix(surface, rim, clamp(edge * u_motion * u_profile.w * mix(0.64, 0.60, outside) * (1.0 + 0.48 * u_liveNavOptics), 0.0, mix(1.0, 0.94, u_liveNavOptics)));
    // Keep the contour visible against a bright scene even where the lens extends beyond the rail.
    float contact = exp(-pow((selectedDistance + 0.42) / 1.12, 2.0));
    float contactContrast = mix(rail.a * 0.38, 0.10 + rail.a * 0.04, outside);
    surface *= 1.0 - contact * u_motion * contactContrast;
    float innerSpecular = exp(-pow((selectedDistance + rimWidth * 1.32) / (rimWidth * 0.62), 2.0));
    vec3 litEdge = mix(outerLight, rim, 0.34);
    surface += (1.0 - surface) * litEdge * innerSpecular * glint * u_motion * gain;
    float edgeDepth = max(0.0, -selectedDistance) / u_density;
    vec3 sharedRim = lightGlassBevel(surface, environment, normal, edgeDepth,
      1.7 + 0.055 * min(2.0 * selectedRadius / u_density, 62.0), pixel - normal * selectedDistance);
    surface = mix(surface, sharedRim, u_motion * u_profile.w * mix(0.36, 0.53, u_liveNavOptics));
  }
  surface += edge * 0.006 * (1.0 - u_motion);

  // Lift luminance of the transmitted scene independently from saturation.
  // Do not lift the pixels behind/around the capsule or the label ink.
  float gripLight = u_liveNavOptics * u_holdExposure * smoothstep(0.06, 0.80, u_motion);
  if (gripLight > 0.001) {
    float Y = luminance(surface);
    vec2 focusDelta = (pixel - u_focus) / max(vec2(selectedHalf.x * 0.82, selectedHalf.y * 1.2), vec2(1.0));
    float local = 0.82 + 0.18 * exp(-dot(focusDelta, focusDelta));
    float lift = (0.058 + 0.21 * sqrt(clamp(Y, 0.0, 1.0))) * (1.0 - clamp(Y, 0.0, 1.0));
    float room = max(0.0, 0.998 - max(surface.r, max(surface.g, surface.b)));
    surface += vec3(min(room, gripLight * lift * local));
  }
  // Keep ink colors independent of the glass exposure.
  vec4 glass = mix(rail, vec4(clamp(surface, 0.0, 1.0), 1.0),
    selectedCoverage * mix(0.94, 1.0, u_motion));
  vec4 baseLayer = mix(glass, vec4(u_baseInk.rgb, 1.0), baseGlyph);
  float blueAlpha = max(blueGlyph.r, max(blueGlyph.g, blueGlyph.b));
  vec3 liftedInk = mix(u_blueInk.rgb, vec3(0.20, 0.70, 1.0),
    u_dark * u_motion * 0.18);
  vec4 blueLayer = mix(glass, vec4(liftedInk, 1.0), vec4(blueGlyph, blueAlpha));
  color = mix(baseLayer, blueLayer, glyphCoverage);
}`;

export function createNavigationLens(canvas, backdrop, onContentReady, backdropBounds) {
  const gl = canvas.getContext('webgl2', { alpha: true, antialias: false, depth: false });
  if (!gl) return;

  const program = gl.createProgram();
  const shaders = [];
  for (const [kind, source] of [[gl.VERTEX_SHADER, vertex], [gl.FRAGMENT_SHADER, fragment]]) {
    const shader = gl.createShader(kind);
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
      console.error(gl.getShaderInfoLog(shader));
      gl.deleteShader(shader);
      shaders.forEach(item => gl.deleteShader(item));
      gl.deleteProgram(program);
      return;
    }
    shaders.push(shader);
    gl.attachShader(program, shader);
  }
  gl.linkProgram(program);
  shaders.forEach(shader => gl.deleteShader(shader));
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
    console.error(gl.getProgramInfoLog(program));
    gl.deleteProgram(program);
    return;
  }

  gl.useProgram(program);
  const texture = gl.createTexture();
  gl.bindTexture(gl.TEXTURE_2D, texture);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  const uniforms = Object.fromEntries(
    ['neutralRim', 'resolution', 'crop', 'bar', 'railRadius', 'selected', 'dark', 'density', 'motion', 'flex', 'pulse', 'glow', 'liveNavOptics', 'holdExposure', 'ink', 'hasInk', 'baseInk', 'blueInk', 'rail', 'renderRail', 'focus', 'trail', 'focusStrength', 'trailStrength', 'material_blur', 'material_tint', 'profile', 'profile_tint']
      .map(name => [name, gl.getUniformLocation(program, 'u_' + name)]),
  );
  const icons = [...canvas.parentElement.querySelectorAll('svg[data-nav-icon]')].map(element => {
    const copy = element.cloneNode(true);
    const style = getComputedStyle(element);
    copy.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
    copy.setAttribute('width', '96');
    copy.setAttribute('height', '96');
    for (const property of ['color', 'fill', 'stroke', 'stroke-width', 'stroke-linecap', 'stroke-linejoin']) {
      copy.style.setProperty(property, style.getPropertyValue(property));
    }
    const image = new Image();
    image.addEventListener('load', () => onContentReady?.(), { once: true });
    image.src = 'data:image/svg+xml,' + encodeURIComponent(copy.outerHTML);
    return { element, image };
  });
  const labels = [...canvas.parentElement.querySelectorAll('[data-nav-label]')];
  const inkCanvas = document.createElement('canvas');
  inkCanvas.width = 1;
  inkCanvas.height = 1;
  const inkContext = icons.length || labels.length ? inkCanvas.getContext('2d') : null;
  const colorContext = inkContext && document.createElement('canvas').getContext('2d', { willReadFrequently: true });
  let inkPalette;
  let inkLayout;

  function readInkColor(color) {
    colorContext.clearRect(0, 0, 1, 1);
    colorContext.fillStyle = color;
    colorContext.fillRect(0, 0, 1, 1);
    return Float32Array.from(colorContext.getImageData(0, 0, 1, 1).data, channel => channel / 255);
  }
  const inkTexture = gl.createTexture();
  gl.activeTexture(gl.TEXTURE1);
  gl.bindTexture(gl.TEXTURE_2D, inkTexture);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(4));
  gl.uniform1i(uniforms.ink, 1);
  const railTexture = gl.createTexture();
  const railFramebuffer = gl.createFramebuffer();
  gl.activeTexture(gl.TEXTURE2);
  gl.bindTexture(gl.TEXTURE_2D, railTexture);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  gl.uniform1i(uniforms.rail, 2);
  gl.activeTexture(gl.TEXTURE0);
  const canvasBackdrop = backdrop instanceof HTMLCanvasElement;
  let source;
  let railReady = false;
  let contentRendered = false;
  let scrollCrop;
  let shadow;
  let railBounds;
  let glassBounds;

  function scissor(bounds) {
    const [left, top, right, bottom] = bounds;
    gl.scissor(left, canvas.height - bottom, right - left, bottom - top);
  }

  function paint() {
    // Draw the rail once, then use those same pixels directly and through the capsule.
    gl.activeTexture(gl.TEXTURE2);
    gl.bindTexture(gl.TEXTURE_2D, null);
    gl.bindFramebuffer(gl.FRAMEBUFFER, railFramebuffer);
    gl.uniform1i(uniforms.renderRail, 1);
    gl.clear(gl.COLOR_BUFFER_BIT);
    gl.enable(gl.SCISSOR_TEST);
    scissor(railBounds);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.bindTexture(gl.TEXTURE_2D, railTexture);
    gl.uniform1i(uniforms.renderRail, 0);
    gl.disable(gl.SCISSOR_TEST);
    gl.clear(gl.COLOR_BUFFER_BIT);
    gl.enable(gl.SCISSOR_TEST);
    scissor(glassBounds);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    gl.disable(gl.SCISSOR_TEST);
    gl.activeTexture(gl.TEXTURE0);
  }

  return {
    invalidateInk() { inkLayout = undefined; },
    get contentRendered() { return contentRendered; },
    draw({ activeRect, dark, motion, flex = 0, pulse = 0, glow = 0, holdExposure = 0, scaleX = 1, scaleY = 1,
      focus, trail, focusStrength = 0, trailStrength = 0 }) {
      if (!canvas.getClientRects().length) return false;
      const imageWidth = canvasBackdrop ? backdrop.width : backdrop.naturalWidth;
      const imageHeight = canvasBackdrop ? backdrop.height : backdrop.naturalHeight;
      const revision = canvasBackdrop ? backdrop.dataset.revision : backdrop.currentSrc;
      if (gl.isContextLost() || !imageWidth || !imageHeight || !revision || (!canvasBackdrop && !backdrop.complete)) return false;
      if (source !== revision) {
        try {
          gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, backdrop);
          gl.generateMipmap(gl.TEXTURE_2D);
        } catch {
          return false;
        }
        source = revision;
      }

      const host = canvas.parentElement;
      const style = getComputedStyle(host);
      const bar = host.getBoundingClientRect();
      const image = backdropBounds ? backdropBounds() : backdrop.getBoundingClientRect();
      if (!bar.width || !bar.height || !image.width || !image.height) return false;
      const margin = Math.max(38, Math.ceil(host.offsetWidth * .06));
      // The canvas stays the same size as the bar flexes. Sample in its projected bounds.
      canvas.style.left = `${-margin - host.clientLeft}px`;
      canvas.style.top = `${-margin - host.clientTop}px`;
      canvas.style.width = `${bar.width / scaleX + 2 * margin}px`;
      canvas.style.height = `${bar.height / scaleY + 2 * margin}px`;
      const box = canvas.getBoundingClientRect();
      if (!box.width || !box.height) return false;
      const cover = Math.max(image.width / imageWidth, image.height / imageHeight);
      const width = canvasBackdrop ? image.width : imageWidth * cover;
      const height = canvasBackdrop ? image.height : imageHeight * cover;
      const density = Math.min(devicePixelRatio || 1, 2);
      const pixelWidth = Math.max(1, Math.round(canvas.clientWidth * density));
      const pixelHeight = Math.max(1, Math.round(canvas.clientHeight * density));
      const pixelsPerX = pixelWidth / box.width;
      const pixelsPerY = pixelHeight / box.height;
      const resized = !railReady || canvas.width !== pixelWidth || canvas.height !== pixelHeight;
      if (resized) {
        canvas.width = pixelWidth;
        canvas.height = pixelHeight;
        gl.activeTexture(gl.TEXTURE2);
        gl.bindTexture(gl.TEXTURE_2D, railTexture);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, pixelWidth, pixelHeight, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
        gl.bindFramebuffer(gl.FRAMEBUFFER, railFramebuffer);
        gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, railTexture, 0);
        railReady = gl.checkFramebufferStatus(gl.FRAMEBUFFER) === gl.FRAMEBUFFER_COMPLETE;
        gl.bindFramebuffer(gl.FRAMEBUFFER, null);
        gl.activeTexture(gl.TEXTURE0);
        if (!railReady) return false;
      }

      contentRendered = !!colorContext &&
        icons.every(({ image }) => image.complete && image.naturalWidth > 0);
      if (contentRendered) {
        const base = style.getPropertyValue('--cg-nav-muted').trim();
        const blue = style.getPropertyValue('--cg-nav-selected').trim();
        if (inkPalette?.base !== base || inkPalette.blue !== blue) {
          inkPalette = { base, blue };
          gl.uniform4fv(uniforms.baseInk, readInkColor(base));
          gl.uniform4fv(uniforms.blueInk, readInkColor(blue));
        }
        function measureInk(element) {
          const rect = element.getBoundingClientRect();
          return [(rect.left - box.left) * pixelsPerX, (rect.top - box.top) * pixelsPerY,
            rect.width * pixelsPerX, rect.height * pixelsPerY];
        }
        const iconRects = icons.map(({ element }) => measureInk(element));
        const labelRects = labels.map(measureInk);
        const labelStyles = labels.map(element => {
          const style = getComputedStyle(element);
          const font = [style.fontStyle, style.fontWeight, style.fontSize, style.fontFamily].join(' ');
          return { font, width: parseFloat(style.width), height: parseFloat(style.height),
            direction: style.direction, text: element.textContent.trim() };
        });
        const geometry = [...iconRects, ...labelRects].flat().map(value => Math.round(value * 8));
        const layout = JSON.stringify([pixelWidth, pixelHeight, geometry, labelStyles]);
        if (layout !== inkLayout) {
          gl.activeTexture(gl.TEXTURE1);
          if (inkCanvas.width !== pixelWidth || inkCanvas.height !== pixelHeight) {
            inkCanvas.width = pixelWidth;
            inkCanvas.height = pixelHeight;
            gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, pixelWidth, pixelHeight, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
          }
          inkContext.clearRect(0, 0, pixelWidth, pixelHeight);
          icons.forEach(({ image }, index) => {
            const rect = iconRects[index];
            if (rect[2] && rect[3]) inkContext.drawImage(image, ...rect);
          });
          labelRects.forEach(([x, y, width, height], index) => {
            if (!width || !height) return;
            const style = labelStyles[index];
            inkContext.save();
            inkContext.translate(x + width / 2, y + height / 2);
            inkContext.scale(width / (style.width || width / pixelsPerX), height / (style.height || height / pixelsPerY));
            inkContext.font = style.font;
            inkContext.direction = style.direction;
            inkContext.textAlign = 'center';
            inkContext.textBaseline = 'middle';
            inkContext.fillStyle = '#fff';
            inkContext.fillText(style.text, 0, 0);
            inkContext.restore();
          });
          gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);
          gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, gl.RGBA, gl.UNSIGNED_BYTE, inkCanvas);
          gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
          gl.activeTexture(gl.TEXTURE0);
          inkLayout = layout;
        }
      }
      gl.uniform1i(uniforms.hasInk, Number(contentRendered));
      gl.viewport(0, 0, pixelWidth, pixelHeight);
      gl.uniform2f(uniforms.resolution, pixelWidth, pixelHeight);
      gl.uniform4f(uniforms.crop, (box.left - image.left - (image.width - width) / 2) / width,
        (box.top - image.top - (image.height - height) / 2) / height,
        box.width / width, box.height / height);
      gl.uniform4f(uniforms.bar,
        (bar.left - box.left) * pixelsPerX, (bar.top - box.top) * pixelsPerY,
        bar.width * pixelsPerX, bar.height * pixelsPerY);
      const railRadius = glassRadius(host, parseFloat(style.getPropertyValue('--cg-nav-rail-radius')));
      const capsuleRadius = Math.min(bar.width * pixelsPerX, bar.height * pixelsPerY) / 2;
      gl.uniform1f(uniforms.railRadius, Number.isFinite(railRadius)
        ? Math.max(0, Math.min(railRadius * pixelsPerY, capsuleRadius))
        : bar.height * pixelsPerY / 2);
      gl.uniform4f(uniforms.selected,
        (activeRect.left - box.left) * pixelsPerX, (activeRect.top - box.top) * pixelsPerY,
        activeRect.width * pixelsPerX, activeRect.height * pixelsPerY);
      gl.uniform1f(uniforms.dark, Number(dark));
      gl.uniform1f(uniforms.neutralRim, Number(host.hasAttribute('data-neutral-rim')));
      const profile = setGlassUniforms(gl, uniforms, host);
      shadow = profile.shadow && { host, bar, imageWidth, imageHeight };
      if (shadow) updateGlassShadow(host, backdrop, [
        (bar.left - image.left - (image.width - width) / 2) * imageWidth / width,
        (bar.top - image.top - (image.height - height) / 2) * imageHeight / height,
        bar.width * imageWidth / width, bar.height * imageHeight / height,
      ], true);
      gl.uniform1f(uniforms.density, density);
      gl.uniform1f(uniforms.motion, motion);
      gl.uniform1f(uniforms.flex, flex);
      gl.uniform1f(uniforms.pulse, pulse);
      gl.uniform1f(uniforms.glow, glow);
      gl.uniform1f(uniforms.liveNavOptics, Number(holdExposure > 0));
      gl.uniform1f(uniforms.holdExposure, holdExposure);
      const focusPixel = focus ? [(focus.x - box.left) * pixelsPerX, (focus.y - box.top) * pixelsPerY] : [-10000, -10000];
      const trailPixel = trail ? [(trail.x - box.left) * pixelsPerX, (trail.y - box.top) * pixelsPerY] : [-10000, -10000];
      gl.uniform2f(uniforms.focus, focusPixel[0], focusPixel[1]);
      gl.uniform2f(uniforms.trail, trailPixel[0], trailPixel[1]);
      gl.uniform1f(uniforms.focusStrength, focusStrength);
      gl.uniform1f(uniforms.trailStrength, trailStrength);
      // The padded canvas accommodates the lifted capsule. Shade only the visible glass.
      const bounds = rect => [
        Math.max(0, Math.floor((rect.left - box.left) * pixelsPerX) - 2),
        Math.max(0, Math.floor((rect.top - box.top) * pixelsPerY) - 2),
        Math.min(pixelWidth, Math.ceil((rect.right - box.left) * pixelsPerX) + 2),
        Math.min(pixelHeight, Math.ceil((rect.bottom - box.top) * pixelsPerY) + 2),
      ];
      railBounds = bounds(bar);
      const selectedBounds = bounds(activeRect);
      glassBounds = [
        Math.min(railBounds[0], selectedBounds[0]), Math.min(railBounds[1], selectedBounds[1]),
        Math.max(railBounds[2], selectedBounds[2]), Math.max(railBounds[3], selectedBounds[3]),
      ];
      scrollCrop = backdropBounds ? { box, width, height } : undefined;
      paint();
      return true;
    },
    scroll() {
      if (!scrollCrop || source !== backdrop.dataset.revision || gl.isContextLost()) return false;
      const { box, width, height } = scrollCrop;
      const image = backdropBounds();
      if (image.width !== width || image.height !== height) return false;
      if (shadow) {
        const { host, bar, imageWidth, imageHeight } = shadow;
        updateGlassShadow(host, backdrop, [
          (bar.left - image.left) * imageWidth / width, (bar.top - image.top) * imageHeight / height,
          bar.width * imageWidth / width, bar.height * imageHeight / height,
        ], true);
      }
      gl.uniform4f(uniforms.crop, (box.left - image.left) / width, (box.top - image.top) / height,
        box.width / width, box.height / height);
      paint();
      return true;
    },
    destroy({ loseContext = true } = {}) {
      gl.deleteTexture(texture);
      gl.deleteTexture(inkTexture);
      gl.deleteTexture(railTexture);
      gl.deleteFramebuffer(railFramebuffer);
      gl.deleteProgram(program);
      if (loseContext && !gl.isContextLost()) gl.getExtension('WEBGL_lose_context')?.loseContext();
    },
  };
}
