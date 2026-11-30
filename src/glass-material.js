export const glassInteractionUniforms = `
uniform vec2 u_focus;
uniform vec2 u_trail;
uniform float u_focusStrength;
uniform float u_trailStrength;
`;

export const glassMaterialFunctions = `
const float GLASS_EDGE_RANGE = 0.16;
const float GLASS_BLUR_RANGE = 0.04;

float glassMaterialLuminance(vec3 value) {
  return dot(value, vec3(0.2126, 0.7152, 0.0722));
}

vec3 glassEnvironmentEdge(vec3 surface, vec3 environment, vec2 normal, float edge, float dark) {
  float facing = dot(normal, vec2(-0.24, -0.97));
  float front = pow(max(facing, 0.0), 3.0);
  float back = pow(max(-facing, 0.0), 5.0);
  float luminance = glassMaterialLuminance(environment);
  float chroma = max(environment.r, max(environment.g, environment.b))
    - min(environment.r, min(environment.g, environment.b));
  vec3 reflectedHue = mix(vec3(luminance), environment, 0.72);
  vec3 reflection = environment * 0.26 + reflectedHue * 0.34
    + vec3(front * 0.16 + back * 0.09 + chroma * front * 0.16);
  float strength = edge * (0.43 + 0.08 * dark) * smoothstep(0.015, 0.12, max(luminance, chroma));
  return mix(surface, max(surface, reflection), strength);
}

vec3 glassRailHighlight(vec3 surface, vec3 reflected, vec2 normal, float edge,
  float directionalLight, float sceneLight) {
  float edgeLift = edge * directionalLight * (0.23 + 0.47 * sceneLight);
  surface += (1.0 - surface) * mix(vec3(0.57), reflected, 0.66) * edgeLift;
  float rimReflection = edge * (0.59 * pow(abs(normal.y), 2.0) + 0.12);
  return mix(surface, max(surface, mix(reflected, vec3(0.98), 0.49)), rimReflection);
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
  return exposeGlass(surface, lift - fade);
}
`;

export const glassSamplingFunctions = `
float glassSampleLevel(sampler2D source, vec2 stepUV) {
  vec2 texels = stepUV * vec2(textureSize(source, 0));
  return log2(max(1.0, max(texels.x, texels.y)));
}

// The overlapping mip footprints fill the gaps between the weighted taps.
vec3 sampleGlassBlur(sampler2D source, vec2 uv, vec2 stepUV, float level) {
  vec2 diagonalA = stepUV * vec2(0.90, 0.43);
  vec2 diagonalB = stepUV * vec2(-0.43, 0.90);
  return textureLod(source, uv, level).rgb * 0.40
    + (textureLod(source, uv + diagonalA, level).rgb
    + textureLod(source, uv - diagonalA, level).rgb
    + textureLod(source, uv + diagonalB, level).rgb
    + textureLod(source, uv - diagonalB, level).rgb) * 0.15;
}
`;

export const navigationSurfaceFunctions = `
vec3 nearbyColor(vec2 uv, vec2 normal, float radius, vec2 resolution) {
  vec2 step = radius * u_crop.zw / resolution;
  vec2 outward = normal * step;
  vec2 tangent = vec2(-normal.y, normal.x) * step;
  vec2 source = u_crop.xy + uv * u_crop.zw;
  vec3 environment = texture(u_image, source + outward * 0.52).rgb * 0.36
    + (texture(u_image, source + outward + tangent * 0.42).rgb
    + texture(u_image, source + outward - tangent * 0.42).rgb) * 0.32;
  // Contribute the ambient hue while leaving the edge's existing luminance in control.
  float low = min(environment.r, min(environment.g, environment.b));
  return environment - low;
}

vec4 renderNavigationSurface(vec2 pixel, vec2 uv, vec2 resolution, vec4 shape, float radius,
  float opticalHeight, float railTint, float pulse, float glow, float frost) {
  vec2 barCenter = shape.xy + shape.zw * 0.5;
  vec2 barHalf = shape.zw * 0.5;
  vec2 corner = abs(pixel - barCenter) - barHalf + radius;
  float barDistance = length(max(corner, 0.0)) + min(max(corner.x, corner.y), 0.0) - radius;
  float barCoverage = 1.0 - smoothstep(-1.2, 0.8, barDistance);
  if (barCoverage <= 0.0) return vec4(0.0);

  // Use the capsule's straight edges and curved ends to aim the refraction.
  vec2 barRelative = pixel - barCenter;
  vec2 innerHalf = max(vec2(0.0), barHalf - radius);
  vec2 fromInner = barRelative - clamp(barRelative, -innerHalf, innerHalf);
  vec2 barNormal = fromInner / max(length(fromInner), 0.001);
  float railDepth = max(0.0, -barDistance) / opticalHeight;
  // Refraction drops rapidly with depth, leaving the middle of the rail in place.
  float railLens = exp(-14.0 * railDepth) * (1.0 - smoothstep(0.16, 0.24, railDepth));
  vec2 bend = barNormal * (opticalHeight * (0.38 + 0.012 * pulse) * railLens) / resolution;
  vec2 railPrism = barNormal * (opticalHeight * (0.014 + 0.018 * railLens) * railLens)
    / resolution * u_crop.zw;
  vec2 sampleUV = u_crop.xy + (uv - bend) * u_crop.zw;

  float barEdge = exp(-pow((barDistance + 0.65) / 1.45, 2.0));
  // Blur the transmitted image while keeping more detail in the refracting rim.
  float blurRadius = max(clamp(opticalHeight * GLASS_BLUR_RANGE, 0.85, 4.0), frost * mix(1.0, 0.5, railLens));
  vec2 railBlur = blurRadius * u_crop.zw / resolution;
  float blurLevel = glassSampleLevel(u_image, railBlur);
  float fineLevel = max(0.0, blurLevel - 1.25);
  vec3 scene = mix(sampleGlassBlur(u_image, sampleUV, railBlur, blurLevel),
    textureLod(u_image, sampleUV, fineLevel).rgb, 0.18 + 0.36 * railLens);
  if (railLens > 0.0) {
    scene.r = mix(scene.r, textureLod(u_image, sampleUV + railPrism, fineLevel).r, railLens * 0.82);
    scene.b = mix(scene.b, textureLod(u_image, sampleUV - railPrism, fineLevel).b, railLens * 0.82);
  }

  vec3 tint = mix(vec3(0.95), vec3(0.32, 0.325, 0.335), u_dark);
  vec2 rimStep = barNormal * (opticalHeight * 0.045) / resolution * u_crop.zw;
  vec2 reflectionUV = u_crop.xy + uv * u_crop.zw + rimStep;
  vec2 tangentStep = vec2(-barNormal.y, barNormal.x) * (opticalHeight * 0.026) / resolution * u_crop.zw;
  vec3 reflected = texture(u_image, reflectionUV).rgb * 0.54
    + (texture(u_image, reflectionUV + tangentStep).rgb + texture(u_image, reflectionUV - tangentStep).rgb) * 0.23;
  float facing = dot(barNormal, vec2(-0.24, -0.971));
  float rimLight = 0.24 * pow(max(facing, 0.0), 3.0)
    + 0.19 * pow(max(-facing, 0.0), 4.0);
  // Expose the transmitted scene across the entire rail before compositing the ink.
  float sceneLight = smoothstep(0.08, 0.58, glassMaterialLuminance(scene));
  vec3 surface = mix(scene, tint, railTint * (1.0 - sceneLight * mix(0.30, 0.52, u_dark)));
  float chroma = max(scene.r, max(scene.g, scene.b)) - min(scene.r, min(scene.g, scene.b));
  float colorful = smoothstep(0.06, 0.44, chroma);
  float transmittedLight = smoothstep(0.12, 0.50, glassMaterialLuminance(scene));
  vec3 transmittedColor = surface + (surface - glassMaterialLuminance(surface)) * (0.23 * u_dark * transmittedLight);
  surface = mix(surface, clamp(transmittedColor, 0.0, 1.0), colorful);
  float brightNeutral = (1.0 - colorful) * smoothstep(0.40, 0.82, glassMaterialLuminance(surface));
  surface = mix(surface, vec3(0.55), 0.31 * brightNeutral * u_dark);
  surface = exposeGlass(surface, u_dark * glow * (0.13 + 0.77 * colorful) * transmittedLight);
  surface = exposeGlass(surface, (1.0 - u_dark) * sceneLight * 0.29);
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
  vec2 lightRange = vec2(max(opticalHeight * 1.15, shape.z * 0.28), opticalHeight * 1.2);
  surface = glassInteractionLight(surface, pixel, u_focus, u_trail,
    u_focusStrength, u_trailStrength, lightRange);
  float innerRoll = exp(-pow((barDistance + 2.0) / max(1.0, opticalHeight * 0.019), 2.0));
  surface += innerRoll * rimLight * 0.23 * u_dark * (0.72 + 0.28 * reflected);
  surface = glassEnvironmentEdge(surface, reflected, barNormal, barEdge, u_dark);
  surface = glassRailHighlight(surface, reflected, barNormal, barEdge, rimLight, sceneLight);
  // The upper and lower bevels reflect the sampled scene just outside the rail.
  float upper = pow(max(-barNormal.y, 0.0), 3.0);
  float lower = pow(max(barNormal.y, 0.0), 3.0);
  float brightScene = smoothstep(0.58, 0.98, glassMaterialLuminance(reflected));
  float bevelLight = exp(-pow(railDepth / 0.092, 2.0)) * (0.96 * upper + lower);
  float upperFalloff = exp(-pow((railDepth - 0.17) / 0.08, 2.0)) * upper;
  surface = mix(surface, max(surface, mix(reflected, surface, 0.54)),
    (1.0 - u_dark) * bevelLight * 0.21);
  surface += (1.0 - u_dark) * brightScene *
    (bevelLight * max(reflected - surface, vec3(0.0)) * (1.0 - barEdge)
      - upperFalloff * reflected * 0.013);
  float reflectedChroma = max(reflected.r, max(reflected.g, reflected.b))
    - min(reflected.r, min(reflected.g, reflected.b));
  surface = mix(surface, vec3(1.0), (1.0 - u_dark) * innerRoll
    * smoothstep(0.06, 0.32, reflectedChroma) * (0.15 + 0.55 * rimLight));
  if (innerRoll > 0.01) {
    vec3 ambient = nearbyColor(uv, barNormal, opticalHeight * 0.19, resolution);
    surface = mix(surface, clamp(surface * 0.70 + ambient * 0.65, 0.0, 1.0),
      innerRoll * 0.52 * max(ambient.r, max(ambient.g, ambient.b)));
  }
  return vec4(clamp(surface, 0.0, 1.0), 1.0) * barCoverage * 0.99;
}
`;
