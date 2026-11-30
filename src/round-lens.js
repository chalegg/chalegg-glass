import { glassInteractionUniforms, glassMaterialFunctions, glassSamplingFunctions, navigationSurfaceFunctions } from './glass-material.js';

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
uniform vec2 u_crop_cross;
uniform vec2 u_texel;
uniform float u_density;
uniform float u_dark;
uniform float u_corner;
uniform float u_frost;
uniform bool u_card_glass;
uniform bool u_menu_glass;
uniform float u_menu_scene_top;
uniform vec3 u_menu_ripple;
uniform bool u_navigation_surface;
uniform bool u_live_backdrop;
uniform bool u_rail_lighting;

out vec4 color;
${glassInteractionUniforms}
${glassSamplingFunctions}

vec3 sampleRoundScene(vec2 uv, vec2 prism, vec2 footprint, float dispersion) {
  float level = glassSampleLevel(u_image, footprint);
  vec3 result = sampleGlassBlur(u_image, uv, footprint * 0.85, level);
  if (dispersion > 0.0) {
    result.r = mix(result.r, sampleGlassBlur(u_image, uv + prism, footprint * 0.85, level).r, dispersion);
    result.b = mix(result.b, sampleGlassBlur(u_image, uv - prism, footprint * 0.85, level).b, dispersion);
  }
  return result;
}

vec3 sampleSoftRim(vec2 uv) {
  vec2 stepSize = u_texel * 1.5;
  return sampleGlassBlur(u_image, uv, stepSize, glassSampleLevel(u_image, stepSize));
}
${glassMaterialFunctions}
${navigationSurfaceFunctions}

vec3 navigationGlassSurface(vec3 transmission, float dark) {
  float sceneLight = smoothstep(0.08, 0.58, glassMaterialLuminance(transmission));
  vec3 tint = mix(vec3(0.95), vec3(0.32, 0.325, 0.335), dark);
  float tintAmount = mix(0.22, 0.44, dark)
    * (1.0 - sceneLight * mix(0.30, 0.52, dark));
  vec3 surface = mix(transmission, tint, tintAmount);
  float exposure = (1.0 - dark) * sceneLight * 0.17;
  vec3 exposed = surface + surface * (1.0 - surface) * exposure;
  float luminance = glassMaterialLuminance(exposed);
  return clamp(mix(vec3(luminance), exposed, 1.0 + exposure * 0.62), 0.0, 1.0);
}

vec3 nearbyEnvironment(vec2 uv, vec2 normal, float radius) {
  vec2 stepSize = radius * u_crop.zw / u_surface_resolution;
  vec2 outward = normal * stepSize;
  vec2 tangent = vec2(-normal.y, normal.x) * stepSize;
  vec2 source = u_crop.xy + uv * u_crop.zw;
  vec3 environment = texture(u_image, source + outward * 0.52).rgb * 0.36
    + (texture(u_image, source + outward + tangent * 0.42).rgb
    + texture(u_image, source + outward - tangent * 0.42).rgb) * 0.32;
  float low = min(environment.r, min(environment.g, environment.b));
  return environment - low;
}

vec3 navigationGlassRim(vec3 face, vec3 reflected, vec2 normal, float depth,
  float shortSide, vec2 uv, float sceneLight) {
  float wall = smoothstep(0.0, 1.6 * u_density, depth)
    * (1.0 - smoothstep(0.0, shortSide * 0.063, depth));
  vec3 surface = face * (1.0 - wall * 0.22);
  float railDepth = depth / max(shortSide, 1.0);
  float railEdge = exp(-pow((depth - 0.65) / 1.45, 2.0));
  float facing = dot(normal, vec2(-0.24, -0.971));
  float rimLight = 0.24 * pow(max(facing, 0.0), 3.0)
    + 0.19 * pow(max(-facing, 0.0), 4.0);
  float upper = pow(max(-normal.y, 0.0), 3.0);
  float lower = pow(max(normal.y, 0.0), 3.0);
  float brightScene = smoothstep(0.58, 0.98, glassMaterialLuminance(reflected));
  float bevelLight = exp(-pow(railDepth / 0.092, 2.0)) * (0.96 * upper + lower);
  float upperFalloff = exp(-pow((railDepth - 0.17) / 0.08, 2.0)) * upper;
  surface += (1.0 - u_dark) * brightScene
    * (bevelLight * max(reflected - surface, vec3(0.0)) * (1.0 - railEdge)
      - upperFalloff * reflected * 0.013);
  float reflectedChroma = max(reflected.r, max(reflected.g, reflected.b))
    - min(reflected.r, min(reflected.g, reflected.b));
  float innerRoll = exp(-pow((depth + 2.0) / max(1.0, shortSide * 0.019), 2.0));
  surface = mix(surface, vec3(1.0), (1.0 - u_dark) * innerRoll
    * smoothstep(0.06, 0.32, reflectedChroma) * (0.15 + 0.55 * rimLight));
  surface += innerRoll * rimLight * 0.23 * u_dark * (0.72 + 0.28 * reflected);
  if (innerRoll > 0.01) {
    vec3 ambient = nearbyEnvironment(uv, normal, shortSide * 0.19);
    float ambientWeight = innerRoll * 0.52 * max(ambient.r, max(ambient.g, ambient.b));
    surface = mix(surface, clamp(surface * 0.70 + ambient * 0.65, 0.0, 1.0), ambientWeight);
  }
  surface = glassEnvironmentEdge(surface, reflected, normal, railEdge, u_dark);
  if (u_rail_lighting) {
    surface = glassRailHighlight(surface, reflected, normal, railEdge, rimLight, sceneLight);
  }
  return surface;
}

vec3 transmitCard(vec2 uv, vec2 normal, float depth) {
  float shortSide = min(u_surface_resolution.x, u_surface_resolution.y);
  float bevel = 1.0 - smoothstep(0.0, shortSide * GLASS_EDGE_RANGE, depth);
  // Keep the sampling coordinates moving through the bevel to avoid repeated stripes.
  vec2 sampleUV = u_crop.xy + (uv - normal * (shortSide * 0.068 * bevel) / u_surface_resolution) * u_crop.zw;
  vec2 prism = normal * u_texel * (1.65 * bevel);
  vec2 footprint = u_texel * mix(7.0, 9.0, bevel);
  vec3 transmission = sampleRoundScene(sampleUV, prism, footprint, 0.65 * bevel);
  vec2 rimUV = u_crop.xy + (uv + normal * (shortSide * 0.035) / u_surface_resolution) * u_crop.zw;
  float sceneLight = smoothstep(0.08, 0.58, glassMaterialLuminance(transmission));
  vec3 material = navigationGlassSurface(transmission, u_dark);
  return navigationGlassRim(material, sampleSoftRim(rimUV), normal, depth, shortSide, uv, sceneLight);
}

vec4 transmitMenu(vec2 uv) {
  vec2 point = (uv - 0.5) * u_surface_resolution;
  vec2 innerHalf = u_surface_resolution * 0.5 - u_corner;
  vec2 fromInner = point - clamp(point, -innerHalf, innerHalf);
  vec2 normal = fromInner / max(length(fromInner), 0.001);
  vec2 q = abs(point) - innerHalf;
  float edge = length(max(q, 0.0)) + min(max(q.x, q.y), 0.0) - u_corner;
  float depth = max(0.0, -edge) / u_density;
  float bend = exp(-depth / 5.0);
  vec2 sampleUV = u_crop.xy + uv * u_crop.zw;
  vec2 displaced = sampleUV - normal * u_texel * 4.2 * bend;
  vec2 footprint = u_texel * mix(14.0, 7.0, bend);
  vec3 transmitted = sampleRoundScene(displaced, normal * u_texel * 0.9 * bend, footprint, 0.20 * bend);

  // The article texture continues underneath the header. Fade it to the paper at the scrollport edge.
  float overArticle = smoothstep(u_menu_scene_top - 10.0 * u_density, u_menu_scene_top + 9.0 * u_density,
    uv.y * u_surface_resolution.y);
  vec3 paper = textureLod(u_image, vec2(0.0, 0.5), 0.0).rgb;
  transmitted = mix(paper, transmitted, overArticle);
  vec3 neutral = mix(vec3(0.92, 0.93, 0.94), vec3(0.31, 0.315, 0.324), u_dark);
  vec3 body = mix(vec3(glassMaterialLuminance(transmitted)), transmitted, 0.86);
  body = mix(body, neutral, mix(0.40, 0.49, u_dark));
  body *= 1.0 - u_dark * 0.19 * smoothstep(0.27, 0.95, glassMaterialLuminance(transmitted));
  vec3 reflected = sampleSoftRim(sampleUV + normal * u_texel * 3.0);
  reflected = mix(paper, reflected, overArticle);
  float facing = dot(normal, vec2(-0.28, -0.96));
  float lip = exp(-depth / 1.15);
  float highlight = 0.012 + 0.058 * pow(max(facing, 0.0), 2.0) + 0.024 * pow(max(-facing, 0.0), 2.0);
  body = mix(body, reflected, lip * 0.12);
  body += (1.0 - body) * (lip * highlight);
  body = glassInteractionLight(body, uv * u_resolution, u_focus, u_trail,
    u_focusStrength, u_trailStrength, u_resolution * vec2(0.82, 0.28));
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
  return vec4(clamp(body, 0.0, 1.0), 0.80);
}

void main() {
  vec2 uv = gl_FragCoord.xy / u_resolution;
  uv.y = 1.0 - uv.y;
  if (u_menu_glass) {
    color = transmitMenu(uv);
    return;
  }
  if (u_navigation_surface) {
    // Keep the same bevel thickness as the rail when the glass becomes a larger card.
    float shortSide = min(u_surface_resolution.x, u_surface_resolution.y);
    float opticalHeight = min(shortSide, 72.0 * u_density);
    float tint = mix(0.22, 0.44, u_dark);
    vec4 face = renderNavigationSurface(uv * u_surface_resolution, uv, u_surface_resolution,
      vec4(vec2(0.0), u_surface_resolution), u_corner, opticalHeight, tint, 0.0, 0.0, u_frost);
    face.rgb += face.rgb * (face.a - face.rgb) * (0.50 * (1.0 - u_dark));
    vec3 material = face.rgb / max(face.a, 0.001);
    color = vec4(mix(material, texture(u_image, u_crop.xy + uv * u_crop.zw).rgb, 1.0 - face.a), 1.0);
    return;
  }
  vec2 radial = uv * 2.0 - 1.0;
  float radius = length(radial);
  float depth = max(0.0, 1.0 - radius) * 0.5;
  float shortSide = min(u_resolution.x, u_resolution.y);
  float rimDepth = depth * shortSide;
  float shoulder = smoothstep(0.0, GLASS_EDGE_RANGE * 0.47, depth)
    * (1.0 - smoothstep(GLASS_EDGE_RANGE * 0.625, GLASS_EDGE_RANGE * 1.81, depth));
  vec2 bend = radial * (0.035 - shoulder * 0.235);
  float rim = smoothstep(0.91, 0.995, radius);
  if (u_card_glass || u_corner > 0.0) {
    vec2 halfSize = u_surface_resolution * 0.5;
    vec2 point = (uv - 0.5) * u_surface_resolution;
    vec2 q = abs(point) - halfSize + u_corner;
    vec2 outside = max(q, 0.0);
    float arc = length(outside);
    float edge = arc + min(max(q.x, q.y), 0.0) - u_corner;
    if (u_card_glass) {
      vec2 normal = vec2(dFdx(edge), -dFdy(edge)) * u_resolution / u_surface_resolution;
      normal /= max(length(normal), 0.001);
      float depth = max(0.0, -edge);
      // Let the browser transmit the full DOM scene through the body of the overlay.
      float shortSide = min(u_surface_resolution.x, u_surface_resolution.y);
      float rim = 1.0 - smoothstep(shortSide * 0.02, shortSide * GLASS_EDGE_RANGE, depth);
      float opacity = u_live_backdrop ? mix(0.06, 0.84, rim) : 1.0;
      color = vec4(transmitCard(uv, normal, depth), opacity);
      return;
    }
    vec2 normal = vec2(dFdx(edge), -dFdy(edge));
    radial = normal / max(length(normal), 0.001);
    rimDepth = max(0.0, -edge);
    if (u_frost > 0.0) {
      float depth = max(0.0, -edge) / max(u_corner, 1.0);
      shoulder = smoothstep(0.0, GLASS_EDGE_RANGE * 1.375, depth)
        * (1.0 - smoothstep(GLASS_EDGE_RANGE * 1.875, GLASS_EDGE_RANGE * 6.25, depth));
      bend = -radial * (u_corner * 0.46 * shoulder) / u_resolution;
    } else {
      bend = radial * (u_corner * 0.36 * smoothstep(-u_corner, 0.0, edge)) / u_resolution;
    }
    rim = smoothstep(-2.1, -0.25, edge);
  }
  if (u_corner == 0.0) {
    vec2 point = (uv - 0.5) * u_resolution;
    float shortSide = min(u_resolution.x, u_resolution.y);
    float radialLength = length(point);
    float depth = max(0.0, shortSide * 0.5 - radialLength);
    vec2 normal = point / max(radialLength, 0.001);
    float edgeDepth = depth / shortSide;
    float lens = 1.0 - smoothstep(0.0, GLASS_EDGE_RANGE, edgeDepth);
    vec2 bend = normal * (shortSide * 0.078 * lens) / u_resolution;
    vec2 sampleUV = u_crop.xy + (uv - bend) * u_crop.zw;
    vec2 prism = normal * u_texel * (1.5 * lens);
    vec3 scene = sampleRoundScene(sampleUV, prism, u_texel * mix(4.3, 6.0, lens), lens * 0.65);
    float sceneLight = smoothstep(0.08, 0.58, glassMaterialLuminance(scene));
    scene = navigationGlassSurface(scene, u_dark);
    vec2 rimUV = u_crop.xy + (uv + normal * (shortSide * 0.045) / u_resolution) * u_crop.zw;
    vec3 reflected = sampleSoftRim(rimUV);
    scene = navigationGlassRim(scene, reflected, normal, depth, shortSide, uv, sceneLight);
    scene = glassInteractionLight(scene, uv * u_resolution, u_focus, u_trail,
      u_focusStrength, u_trailStrength, vec2(shortSide * 0.98));
    color = vec4(scene, 1.0);
    return;
  }
  vec2 localUV = uv - bend - 0.5;
  vec2 sampleUV = u_crop.xy + 0.5 * u_crop.zw + localUV * u_crop.zw + localUV.yx * u_crop_cross;
  float dispersionEdge = u_frost > 0.0 ? shoulder : rim;
  vec2 dispersion = radial * u_texel * (1.5 * dispersionEdge);
  float blur = u_frost > 0.0 ? (u_frost / u_density) * mix(0.55, 0.38, shoulder) : 6.0;
  vec3 scene = sampleRoundScene(sampleUV, dispersion, u_texel * blur, dispersionEdge * 0.65);
  scene = navigationGlassSurface(scene, u_dark);
  vec2 normal = normalize(radial + vec2(0.00001));
  vec2 rimUV = uv - 0.5 + normal * (shortSide * 0.045) / u_resolution;
  vec3 reflected = sampleSoftRim(u_crop.xy + (0.5 + rimUV) * u_crop.zw + rimUV.yx * u_crop_cross);
  scene = navigationGlassRim(scene, reflected, normal, rimDepth, shortSide, uv, 0.0);
  scene = glassInteractionLight(scene, uv * u_resolution, u_focus, u_trail,
    u_focusStrength, u_trailStrength, vec2(shortSide * 0.95));
  color = vec4(scene, 1.0);
}`;

export function createRoundLens(canvas, backdrop, { radius = 0, frost = 0, cardGlass = false,
  menuGlass = false, navigationSurface = false, liveBackdrop = menuGlass, railLighting = menuGlass, backdropBounds } = {}) {
  const gl = canvas.getContext('webgl2', {
    alpha: liveBackdrop, premultipliedAlpha: false, antialias: false, depth: false,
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
    ['resolution', 'surface_resolution', 'crop', 'crop_cross', 'texel', 'density', 'dark', 'corner', 'frost', 'menu_scene_top', 'menu_ripple',
      'focus', 'trail', 'focusStrength', 'trailStrength']
      .map(name => [name, gl.getUniformLocation(program, 'u_' + name)]),
  );
  gl.uniform1i(gl.getUniformLocation(program, 'u_card_glass'), Number(cardGlass));
  gl.uniform1i(gl.getUniformLocation(program, 'u_menu_glass'), Number(menuGlass));
  gl.uniform1i(gl.getUniformLocation(program, 'u_navigation_surface'), Number(navigationSurface));
  gl.uniform1i(gl.getUniformLocation(program, 'u_live_backdrop'), Number(liveBackdrop));
  gl.uniform1i(gl.getUniformLocation(program, 'u_rail_lighting'), Number(railLighting));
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
          gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, input);
          gl.generateMipmap(gl.TEXTURE_2D);
        } catch {
          return false;
        }
        source = { input, revision };
      }

      const box = canvas.getBoundingClientRect();
      const image = dynamic ? backdropBounds?.() : input.getBoundingClientRect();
      if (!box.width || !box.height || !image?.width || !image.height) return false;
      const cover = Math.max(image.width / sourceWidth, image.height / sourceHeight);
      const width = dynamic ? image.width : sourceWidth * cover;
      const height = dynamic ? image.height : sourceHeight * cover;
      const left = image.left + (image.width - width) / 2;
      const top = image.top + (image.height - height) / 2;
      const density = Math.min(devicePixelRatio || 1, 2);
      const pixelWidth = Math.max(1, Math.round(canvas.clientWidth * density));
      const pixelHeight = Math.max(1, Math.round(canvas.clientHeight * density));
      if (canvas.width !== pixelWidth) canvas.width = pixelWidth;
      if (canvas.height !== pixelHeight) canvas.height = pixelHeight;

      gl.viewport(0, 0, pixelWidth, pixelHeight);
      gl.uniform2f(uniforms.resolution, pixelWidth, pixelHeight);
      const surfaceWidth = menuGlass ? box.width * density : pixelWidth;
      const surfaceHeight = menuGlass ? box.height * density : pixelHeight;
      gl.uniform2f(uniforms.surface_resolution, surfaceWidth, surfaceHeight);
      gl.uniform1f(uniforms.density, density);
      if (menuGlass) {
        gl.uniform1f(uniforms.menu_scene_top, ((image.visibleTop ?? -10000) - box.top) * density);
        const { x = 0, y = 0, progress = 1 } = interaction.ripple ?? {};
        gl.uniform3f(uniforms.menu_ripple, x, y, progress);
      }
      gl.uniform1f(uniforms.corner, Math.min(cornerRadius * density, surfaceWidth / 2, surfaceHeight / 2));
      gl.uniform1f(uniforms.frost, frost * density);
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
      gl.uniform2f(uniforms.texel, 1 / width, 1 / height);
      gl.uniform1f(uniforms.dark, Number(dark));
      const focus = interaction.focus
        ? [interaction.focus.x * pixelWidth, interaction.focus.y * pixelHeight]
        : [-10000, -10000];
      const trail = interaction.trail
        ? [interaction.trail.x * pixelWidth, interaction.trail.y * pixelHeight]
        : [-10000, -10000];
      gl.uniform2f(uniforms.focus, focus[0], focus[1]);
      gl.uniform2f(uniforms.trail, trail[0], trail[1]);
      gl.uniform1f(uniforms.focusStrength, interaction.focusStrength ?? 0);
      gl.uniform1f(uniforms.trailStrength, interaction.trailStrength ?? 0);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      return true;
    },
    destroy() {
      gl.deleteTexture(texture);
      gl.deleteProgram(program);
      gl.getExtension('WEBGL_lose_context')?.loseContext();
    },
  };
}
