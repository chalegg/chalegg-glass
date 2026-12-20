import { environmentEdgeLightGLSL } from './environment-edge-light.js';

export const glassInteractionUniforms = `
uniform float u_material_blur;
uniform float u_material_tint;
uniform vec4 u_profile;
uniform vec4 u_profile_tint;
uniform vec2 u_focus;
uniform vec2 u_trail;
uniform float u_focusStrength;
uniform float u_trailStrength;
`;

export const glassMaterialFunctions = `
const float GLASS_EDGE_RANGE = 0.16;

float glassMaterialLuminance(vec3 value) {
  return dot(value, vec3(0.2126, 0.7152, 0.0722));
}

vec3 glassMaterialTint(vec3 surface, float dark) {
  vec3 tone = mix(vec3(0.94, 0.95, 0.96), vec3(0.105, 0.11, 0.12), dark);
  float earlyLift = (1.0 - dark) * u_material_blur * 0.06 * u_profile.y;
  float density = u_material_tint * mix(0.67, 0.61, dark) * u_profile.y;
  return mix(surface, tone, earlyLift + (1.0 - earlyLift) * density);
}

vec3 tintGlassProfile(vec3 surface) {
  float light = glassMaterialLuminance(surface);
  vec3 mappedTint = u_profile_tint.rgb * (0.48 + 0.52 * light);
  return mix(surface, mappedTint, u_profile_tint.a);
}

vec3 exposeGlass(vec3 color, float amount) {
  vec3 exposed = color + color * (1.0 - color) * amount;
  return clamp(mix(vec3(glassMaterialLuminance(exposed)), exposed, 1.0 + amount * 0.62), 0.0, 1.0);
}

vec3 glassInteractionLight(vec3 surface, vec2 pixel, vec2 focus, vec2 trail,
  float focusStrength, float trailStrength, vec2 range) {
  vec2 focusDelta = (pixel - focus) / range;
  vec2 trailDelta = (pixel - trail) / range;
  float lift = exp(-dot(focusDelta, focusDelta)) * focusStrength * 0.46;
  float fade = exp(-dot(trailDelta, trailDelta)) * trailStrength * 0.14;
  vec3 lit = exposeGlass(surface, lift - fade);
  float luminance = glassMaterialLuminance(lit);
  float saturation = clamp(1.0 + lift * 0.48, 1.0, 1.22);
  return clamp(mix(vec3(luminance), lit, saturation), 0.0, 1.0);
}
`;

export const glassSamplingFunctions = `
float glassSampleLevel(sampler2D source, vec2 stepUV) {
  vec2 texels = stepUV * vec2(textureSize(source, 0));
  return log2(max(1.0, max(texels.x, texels.y)));
}

// Spread taps across two rings and use a lower mip to avoid a coarse texture grid.
vec3 sampleGlassBlur(sampler2D source, vec2 uv, vec2 stepUV, float level) {
  vec2 innerA = stepUV * vec2(0.48, 0.16);
  vec2 innerB = stepUV * vec2(-0.16, 0.48);
  vec2 outerA = stepUV * vec2(0.85, 0.61);
  vec2 outerB = stepUV * vec2(-0.61, 0.85);
  return textureLod(source, uv, level).rgb * 0.28
    + (textureLod(source, uv + innerA, level).rgb + textureLod(source, uv - innerA, level).rgb
    + textureLod(source, uv + innerB, level).rgb + textureLod(source, uv - innerB, level).rgb) * 0.12
    + (textureLod(source, uv + outerA, level).rgb + textureLod(source, uv - outerA, level).rgb
    + textureLod(source, uv + outerB, level).rgb + textureLod(source, uv - outerB, level).rgb) * 0.06;
}
`;

export const navigationSurfaceFunctions = `
uniform vec2 u_crop_cross;
uniform float u_density;

vec2 navigationSampleUV(vec2 uv) {
  return u_crop.xy + uv * u_crop.zw + (uv.yx - 0.5) * u_crop_cross;
}

${environmentEdgeLightGLSL}

uniform float u_neutralRim;
vec4 renderNavigationSurface(vec2 pixel, vec2 uv, vec2 resolution, vec4 shape, float radius,
  float pulse, float glow, float formation) {
  // Cap bevel depth at the standard rail thickness. Smaller controls scale it down with their short side.
  float opticalHeight = min(min(shape.z, shape.w), 62.0 * u_density);
  vec2 barCenter = shape.xy + shape.zw * 0.5;
  vec2 barHalf = shape.zw * 0.5;
  vec2 corner = abs(pixel - barCenter) - barHalf + radius;
  float barDistance = length(max(corner, 0.0)) + min(max(corner.x, corner.y), 0.0) - radius;
  float barCoverage = 1.0 - smoothstep(-1.0, 0.0, barDistance);
  if (barCoverage <= 0.0) return vec4(0.0);

  // Use the capsule's straight edges and curved ends to aim the refraction.
  vec2 barRelative = pixel - barCenter;
  vec2 innerHalf = max(vec2(0.0), barHalf - radius);
  vec2 fromInner = barRelative - clamp(barRelative, -innerHalf, innerHalf);
  float lengthFromInner = length(fromInner);
  vec2 barNormal = lengthFromInner > 0.001 ? fromInner / lengthFromInner
    : (corner.x > corner.y ? vec2(sign(barRelative.x), 0.0) : vec2(0.0, sign(barRelative.y)));
  float railDepth = max(0.0, -barDistance) / opticalHeight;
  // Refraction drops rapidly with depth, leaving the middle of the rail in place.
  float railLens = exp(-14.0 * railDepth) * (1.0 - smoothstep(0.16, 0.24, railDepth));
  railLens *= u_profile.z * formation;
  vec2 bend = barNormal * (opticalHeight * (0.38 + 0.012 * pulse) * railLens) / resolution;
  vec2 railPrism = barNormal * (opticalHeight * (0.014 + 0.018 * railLens) * railLens)
    / resolution * u_crop.zw;
  vec2 sampleUV = navigationSampleUV(uv - bend);
  railLens = min(1.0, railLens);

  float edgeDepth = -barDistance / u_density;
  // Blur the transmitted image while keeping more detail in the refracting rim.
  float blurRadius = (2.0 + 6.5 * u_material_blur) * u_density * u_profile.x;
  vec2 railBlur = blurRadius * u_crop.zw / resolution;
  float blurLevel = max(0.0, glassSampleLevel(u_image, railBlur) - 1.65);
  float fineLevel = max(0.0, blurLevel - 0.5);
  vec3 scene = mix(sampleGlassBlur(u_image, sampleUV, railBlur, blurLevel),
    textureLod(u_image, sampleUV, fineLevel).rgb, mix(0.18, 0.09, u_material_blur) + 0.36 * railLens);
  if (railLens > 0.0) {
    scene.r = mix(scene.r, textureLod(u_image, sampleUV + railPrism, fineLevel).r, railLens * 0.82);
    scene.b = mix(scene.b, textureLod(u_image, sampleUV - railPrism, fineLevel).b, railLens * 0.82);
  }

  vec3 tint = mix(vec3(0.95), vec3(0.32, 0.325, 0.335), u_dark);
  // Expose the transmitted scene across the entire rail before compositing the ink.
  float sceneLight = smoothstep(0.08, 0.58, glassMaterialLuminance(scene));
  float baseTint = mix(0.13, 0.44, u_dark) * u_profile.y;
  vec3 surface = mix(scene, tint, baseTint * (1.0 - sceneLight * mix(0.30, 0.52, u_dark)));
  float chroma = max(scene.r, max(scene.g, scene.b)) - min(scene.r, min(scene.g, scene.b));
  float colorful = smoothstep(0.06, 0.44, chroma);
  float transmittedLight = smoothstep(0.12, 0.50, glassMaterialLuminance(scene));
  vec3 transmittedColor = surface + (surface - glassMaterialLuminance(surface)) * (0.23 * u_dark * transmittedLight);
  surface = mix(surface, clamp(transmittedColor, 0.0, 1.0), colorful);
  float brightNeutral = (1.0 - colorful) * smoothstep(0.40, 0.82, glassMaterialLuminance(surface));
  surface = mix(surface, vec3(0.55), 0.15 * brightNeutral * u_dark * u_profile.y);
  surface = exposeGlass(surface, u_dark * glow * (0.13 + 0.77 * colorful) * transmittedLight);
  surface = exposeGlass(surface, (1.0 - u_dark) * sceneLight * 0.12 * u_profile.y);
  surface = exposeGlass(surface, glow * (mix(0.52, 0.13, u_dark)));
  if (glow > 0.005) {
    // Spread nearby color through the pressed rail while retaining fine, local contrast.
    vec2 spread = opticalHeight * vec2(0.20, 0.09) * u_crop.zw / resolution;
    vec3 ambientColor = scene * 0.44;
    ambientColor += (texture(u_image, sampleUV + spread).rgb
      + texture(u_image, sampleUV - spread).rgb
      + texture(u_image, sampleUV + vec2(-spread.x, spread.y)).rgb
      + texture(u_image, sampleUV + vec2(spread.x, -spread.y)).rgb) * 0.14;
    float ambientLight = glassMaterialLuminance(ambientColor);
    vec3 ambientHue = ambientColor - ambientLight;
    surface += glow * mix(0.23, 0.32, u_dark) * ambientHue * smoothstep(0.20, 0.70, ambientLight);
    float lightScatter = (ambientLight - glassMaterialLuminance(surface)) * 0.25;
    surface += u_dark * glow * transmittedLight * lightScatter;
  }
  surface = tintGlassProfile(glassMaterialTint(surface, u_dark));
  vec2 lightRange = vec2(max(opticalHeight * 1.15, shape.z * 0.28), opticalHeight * 1.2);
  surface = glassInteractionLight(surface, pixel, u_focus, u_trail,
    u_focusStrength, u_trailStrength, lightRange);
#ifdef CHALEGG_OPTICAL_PULSE
  float t = u_optical.z;
  if (t < 1.0) {
    vec2 center = shape.xy + u_optical.xy * shape.zw;
    float expand = 1.0 - pow(1.0 - t, 2.15);
    vec2 reach = mix(lightRange * 0.32, max(lightRange * 1.20, shape.zw * 0.79), expand * u_optical.w);
    float energy = smoothstep(0.0, 0.14, t) * (1.0 - smoothstep(0.20, 1.0, t));
    vec3 original = surface;
    vec3 exposed = glassInteractionLight(original, pixel, center, center, energy * 1.55, 0.0, reach);
    // Keep the scene's hue and enough headroom for chroma on very pale glass.
    // Using a white wash here would remove the violet/pink chroma on the toolbar.
    vec2 distance = (pixel - center) / reach;
    float strength = energy * exp(-dot(distance, distance));
    float luminance = glassMaterialLuminance(original);
    vec3 chroma = (original - luminance) * (1.0 + 0.34 * strength);
    float maxChroma = max(chroma.r, max(chroma.g, chroma.b));
    float exposedLuminance = glassMaterialLuminance(exposed);
    float keptLuminance = max(luminance, min(exposedLuminance, 0.998 - maxChroma));
    surface = clamp(keptLuminance + chroma, 0.0, 1.0);
  }
#endif
  // A small amount of transmission loss leaves headroom for the white specular lobe in SDR.
  float brightTransmission = smoothstep(0.67, 0.98, glassMaterialLuminance(surface));
  surface *= 1.0 - 0.026 * brightTransmission * (1.0 - colorful);
  if (edgeDepth < 14.0 && u_profile.w > 0.0) {
    vec3 environment = sampleGlassEnvironment(uv, barNormal, edgeDepth, resolution);
    float bevelWidth = 1.7 + 0.055 * opticalHeight / u_density;
    vec2 contourPoint = pixel + barNormal * edgeDepth * u_density;
    vec3 lit = lightGlassBevel(surface, environment, barNormal, edgeDepth, bevelWidth, contourPoint);
    if (u_neutralRim > 0.0) {
      float chroma = max(environment.r, max(environment.g, environment.b)) - min(environment.r, min(environment.g, environment.b));
      float white = smoothstep(0.87, 0.97, glassMaterialLuminance(environment)) * (1.0 - smoothstep(0.025, 0.08, chroma));
      float outline = exp(-pow((edgeDepth - 0.45) / 0.42, 2.0));
      float highlight = exp(-pow((edgeDepth - 1.75) / 0.9, 2.0)) * abs(barNormal.y);
      vec3 neutral = mix(surface, vec3(1.0), highlight * 0.94) * (1.0 - outline * 0.18);
      lit = mix(lit, neutral, white);
    }
    surface = mix(surface, lit, u_profile.w * formation);
  }
  return vec4(clamp(surface, 0.0, 1.0), 1.0) * barCoverage * 0.99;
}
`;
