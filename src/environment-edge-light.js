// WebGL2 shader functions shared by the glass renderer and the border-only example.
export const environmentEdgeLightGLSL = `
vec3 sampleGlassEnvironment(vec2 uv, vec2 normal, float edgeDepth, vec2 resolution) {
  // Start at the silhouette, so every pixel of the same bevel sees the same outside scene.
  vec2 stepUV = u_density / resolution;
  vec2 contour = uv + normal * max(0.0, edgeDepth) * stepUV;
  vec2 outward = normal * stepUV;
  vec2 tangent = vec2(-normal.y, normal.x) * stepUV;
  float mip = glassSampleLevel(u_image, u_crop.zw * stepUV * 2.0);
  // Near taps carry sharp details. Wider taps catch color before it crosses the edge.
  return textureLod(u_image, navigationSampleUV(contour + outward * 2.0), mip).rgb * 0.22
    + textureLod(u_image, navigationSampleUV(contour + outward * 6.0 + tangent * 2.0), mip + 0.35).rgb * 0.22
    + textureLod(u_image, navigationSampleUV(contour + outward * 13.0 - tangent * 2.0), mip + 0.80).rgb * 0.22
    + textureLod(u_image, navigationSampleUV(contour + outward * 21.0 + tangent * 3.5), mip + 1.35).rgb * 0.20
    + textureLod(u_image, navigationSampleUV(contour + outward * 29.0 - tangent * 3.5), mip + 1.80).rgb * 0.14;
}

float glassRimGain() {
  float coating = smoothstep(0.0, 1.0, u_material_tint);
  return mix(0.94 + 0.10 * coating, 0.96 - 0.16 * coating, u_dark);
}

vec3 lightGlassBevel(vec3 surface, vec3 environment, vec2 normal, float depth, float width,
  vec2 contourPoint) {
  float light = glassMaterialLuminance(environment);
  vec3 hue = environment - vec3(light);
  float pole = pow(abs(normal.y), 2.8);
  float side = pow(abs(normal.x), 2.2);
  float lip = exp(-pow(abs(depth - 0.62) / 0.65, 2.0));
  float roll = exp(-pow(max(depth, 0.0) / width, 2.0));
  float innerFalloff = exp(-pow(abs(depth - width * 0.60) / (width * 0.82), 2.0));
  float brightScene = smoothstep(0.55, 0.97, light);
  surface *= 1.0 - pole * innerFalloff * 0.05 * brightScene;
  float specular = mix(0.47, 1.0, sqrt(light));
  float coating = smoothstep(0.0, 1.0, u_material_tint);
  float gain = glassRimGain();
  specular += coating * mix((1.0 - specular) * 0.33, -specular * 0.15, u_dark);
  vec3 reflected = vec3(specular) + hue * 0.90;

  // Shape the visible edge inside the glass. A narrower sidewall leaves the backdrop untouched.
  surface = mix(surface, max(surface, reflected), pole * max(lip * 0.96, roll * 0.26) * gain);
  surface += hue * max(lip, roll * 0.75) * (0.48 + pole * 0.22) * gain;
  surface *= 1.0 - lip * (0.085 - 0.038 * pole) * brightScene;
  surface *= 1.0 - side * lip * 0.25 * smoothstep(0.025, 0.83, light);
  vec2 towardTouch = u_focus - contourPoint;
  float distanceToTouch = length(towardTouch);
  float aimed = dot(normal, towardTouch / max(distanceToTouch, 0.001));
  float localLight = exp(-distanceToTouch / (45.0 * u_density)) * mix(0.55, 1.0, abs(aimed));
  vec3 glint = max(reflected, vec3(0.54 - 0.10 * coating * u_dark) + hue * 0.65);
  return mix(surface, max(surface, glint), lip * u_focusStrength * localLight * 0.58 * gain);
}

`;
