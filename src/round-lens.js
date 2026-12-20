import { glassInteractionUniforms, glassMaterialFunctions, glassSamplingFunctions, navigationSurfaceFunctions } from './glass-material.js';
import { setGlassUniforms } from './glass-settings.js';
import { updateGlassShadow } from './glass-shadow.js';

const vertex = `#version 300 es
void main() {
  vec2 point = vec2(float((gl_VertexID << 1) & 2), float(gl_VertexID & 2));
  gl_Position = vec4(point * 2.0 - 1.0, 0.0, 1.0);
}`;

const fragment = `#version 300 es
precision highp float;
uniform sampler2D u_image;
uniform vec2 u_resolution;
uniform vec2 u_surface_resolution;
uniform vec4 u_crop;
uniform float u_dark;
uniform float u_corner;
uniform bool u_menu_glass;
uniform float u_menu_scene_top;
uniform vec3 u_menu_ripple;
uniform float u_formation;
uniform float u_glow;
#define CHALEGG_OPTICAL_PULSE
uniform vec4 u_optical;

out vec4 color;
${glassInteractionUniforms}
${glassSamplingFunctions}
${glassMaterialFunctions}
${navigationSurfaceFunctions}

vec3 lightMenuOnRelease(vec3 body, vec2 uv) {
  float progress = u_menu_ripple.z;
  if (progress < 1.0) {
    // Keep the feathered light centered on the release point as the menu flexes.
    vec2 size = u_surface_resolution / u_density;
    vec2 origin = u_menu_ripple.xy;
    float distance = length((uv - origin) * size);
    float farthest = length(max(abs(origin), abs(1.0 - origin)) * size);
    float spread = 1.0 - pow(1.0 - progress, 1.4);
    float reach = mix(min(size.x, size.y) * 0.48, farthest, spread);
    float feather = min(size.x, size.y) * mix(0.52, 0.82, spread);
    float coverage = 1.0 - smoothstep(max(0.0, reach - feather), reach + feather, distance);
    float fade = smoothstep(0.0, 0.075, progress) * (1.0 - smoothstep(0.20, 1.0, progress));
    float wash = coverage * fade;
    body = exposeGlass(body, wash * mix(0.22, 0.36, u_dark));
    body += (1.0 - body) * wash * u_dark * 0.075;
    float brightScene = smoothstep(0.68, 0.97, glassMaterialLuminance(body));
    body = mix(body, vec3(0.82, 0.89, 0.98), wash * brightScene * (1.0 - u_dark) * 0.24);
  }
  return clamp(body, 0.0, 1.0);
}

void main() {
  vec2 uv = gl_FragCoord.xy / u_resolution;
  uv.y = 1.0 - uv.y;
  vec2 pixel = uv * u_surface_resolution;
  vec4 face = renderNavigationSurface(pixel, uv, u_surface_resolution,
    vec4(vec2(0.0), u_surface_resolution), u_corner, 0.0, u_glow, u_formation);
  face.rgb += face.rgb * (face.a - face.rgb) * (0.14 * (1.0 - u_dark));
  vec3 material = face.rgb / max(face.a, 0.001);
  if (u_menu_glass) {
    float overArticle = smoothstep(u_menu_scene_top - 10.0 * u_density,
      u_menu_scene_top + 9.0 * u_density, pixel.y);
    vec3 paper = textureLod(u_image, vec2(0.0, 0.5), 0.0).rgb;
    if (overArticle < 1.0) {
      vec3 neutral = mix(vec3(0.95), vec3(0.32, 0.325, 0.335), u_dark);
      paper = glassMaterialTint(mix(paper, neutral, mix(0.13, 0.44, u_dark)), u_dark);
      material = mix(paper, material, overArticle);
    }
    color = vec4(lightMenuOnRelease(material, uv), face.a);
    return;
  }
  color = vec4(mix(texture(u_image, navigationSampleUV(uv)).rgb, material, face.a), 1.0);
}`;

export function createRoundLens(canvas, backdrop, { radius = 0, menuGlass = false, projectedSurface = menuGlass, backdropBounds, owner, maxDpr = 2 } = {}) {
  const gl = canvas.getContext('webgl2', {
    alpha: menuGlass, premultipliedAlpha: false, antialias: false, depth: false,
  });
  if (!gl) return;

  const program = gl.createProgram();
  for (const [kind, source] of [[gl.VERTEX_SHADER, vertex], [gl.FRAGMENT_SHADER, fragment]]) {
    const shader = gl.createShader(kind);
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    gl.attachShader(program, shader);
    gl.deleteShader(shader);
  }
  gl.linkProgram(program);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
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
    ['resolution', 'surface_resolution', 'crop', 'crop_cross', 'density', 'dark', 'corner', 'menu_scene_top', 'menu_ripple',
      'glow', 'optical', 'focus', 'trail', 'focusStrength', 'trailStrength', 'material_blur', 'material_tint', 'profile', 'profile_tint', 'formation']
      .map(name => [name, gl.getUniformLocation(program, 'u_' + name)]),
  );
  gl.uniform1i(gl.getUniformLocation(program, 'u_menu_glass'), Number(menuGlass));
  let source;

  return {
    draw(dark, cornerRadius = radius, transform, interaction = {}) {
      const input = typeof backdrop === 'function' ? backdrop() : backdrop;
      const dynamic = input instanceof HTMLCanvasElement;
      const sourceWidth = dynamic ? input.width : input.naturalWidth;
      const sourceHeight = dynamic ? input.height : input.naturalHeight;
      const revision = dynamic ? input.dataset.revision : input.currentSrc;
      if (gl.isContextLost() || !revision || !sourceWidth || !sourceHeight || (!dynamic && !input.complete)) return false;
      if (source?.input !== input || source.revision !== revision) {
        try {
          if (dynamic && source?.width === sourceWidth && source.height === sourceHeight) {
            gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, gl.RGBA, gl.UNSIGNED_BYTE, input);
          } else {
            gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, input);
          }
          gl.generateMipmap(gl.TEXTURE_2D);
        } catch {
          return false;
        }
        source = { input, revision, width: sourceWidth, height: sourceHeight };
      }

      const box = canvas.getBoundingClientRect();
      const image = (dynamic ? backdropBounds?.() : undefined) ?? input.getBoundingClientRect();
      if (!box.width || !box.height || !image?.width || !image.height) return false;
      const cover = Math.max(image.width / sourceWidth, image.height / sourceHeight);
      const width = dynamic ? image.width : sourceWidth * cover;
      const height = dynamic ? image.height : sourceHeight * cover;
      const left = image.left + (image.width - width) / 2;
      const top = image.top + (image.height - height) / 2;
      const density = Math.min(devicePixelRatio || 1, maxDpr);
      const pixelWidth = Math.max(1, Math.round(canvas.clientWidth * density));
      const pixelHeight = Math.max(1, Math.round(canvas.clientHeight * density));
      if (canvas.width !== pixelWidth) canvas.width = pixelWidth;
      if (canvas.height !== pixelHeight) canvas.height = pixelHeight;

      gl.viewport(0, 0, pixelWidth, pixelHeight);
      gl.uniform2f(uniforms.resolution, pixelWidth, pixelHeight);
      const surfaceWidth = projectedSurface ? box.width * density : pixelWidth;
      const surfaceHeight = projectedSurface ? box.height * density : pixelHeight;
      gl.uniform2f(uniforms.surface_resolution, surfaceWidth, surfaceHeight);
      gl.uniform1f(uniforms.density, density);
      const host = owner ?? canvas.parentElement;
      const profile = setGlassUniforms(gl, uniforms, host);
      updateGlassShadow(host, input, [
        (box.left - left) * sourceWidth / width, (box.top - top) * sourceHeight / height,
        box.width * sourceWidth / width, box.height * sourceHeight / height,
      ], profile.shadow);
      gl.uniform1f(uniforms.formation, interaction.formation ?? 1);
      if (menuGlass) {
        gl.uniform1f(uniforms.menu_scene_top, ((image.visibleTop ?? -10000) - box.top) * density);
        const { x = 0, y = 0, progress = 1 } = interaction.ripple ?? {};
        gl.uniform3f(uniforms.menu_ripple, x, y, progress);
      }
      gl.uniform1f(uniforms.corner, Math.min(cornerRadius * density, surfaceWidth / 2, surfaceHeight / 2));
      // The bounding box gives the center, while the transform gives both axes of a tilted lens.
      const crossX = transform ? transform.c * canvas.clientHeight : 0;
      const crossY = transform ? transform.b * canvas.clientWidth : 0;
      const horizontal = transform ? transform.a * canvas.clientWidth : box.width;
      const vertical = transform ? transform.d * canvas.clientHeight : box.height;
      const scaleX = box.width / (horizontal + Math.abs(crossX));
      const scaleY = box.height / (vertical + Math.abs(crossY));
      gl.uniform4f(uniforms.crop,
        (box.left + (box.width - horizontal * scaleX) / 2 - left) / width,
        (box.top + (box.height - vertical * scaleY) / 2 - top) / height,
        horizontal * scaleX / width, vertical * scaleY / height);
      gl.uniform2f(uniforms.crop_cross, crossX * scaleX / width, crossY * scaleY / height);
      gl.uniform1f(uniforms.dark, Number(dark));
      const focus = interaction.focus
        ? [interaction.focus.x * surfaceWidth, interaction.focus.y * surfaceHeight]
        : [-10000, -10000];
      const trail = interaction.trail
        ? [interaction.trail.x * surfaceWidth, interaction.trail.y * surfaceHeight]
        : [-10000, -10000];
      gl.uniform2f(uniforms.focus, focus[0], focus[1]);
      gl.uniform2f(uniforms.trail, trail[0], trail[1]);
      gl.uniform1f(uniforms.focusStrength, interaction.focusStrength ?? 0);
      gl.uniform1f(uniforms.trailStrength, interaction.trailStrength ?? 0);
      gl.uniform1f(uniforms.glow, interaction.glow ?? 0);
      const pulse = interaction.optical;
      gl.uniform4f(uniforms.optical, pulse?.x ?? 0, pulse?.y ?? 0, pulse?.progress ?? 1, pulse?.spread ?? 1);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      return true;
    },
    destroy({ loseContext = true } = {}) {
      gl.deleteTexture(texture);
      gl.deleteProgram(program);
      if (loseContext && !gl.isContextLost()) gl.getExtension('WEBGL_lose_context')?.loseContext();
    },
  };
}
