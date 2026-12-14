/**
 * Facade shading for the building material (needs GLSL_NOISE first). Wall points come in facade
 * space: u = metres along the perimeter, v = metres above the building base, N = outward world
 * normal; the facade's tangent is T = N × up (the direction u grows, see MeshBuilder.wall).
 *
 * Every bay × floor cell holds one opening per style. The opening is recessed: the view ray goes
 * through the wall plane to the glass (`depth` behind it), so reveals show on the far sides; behind
 * the glass an interior-mapped room (back wall, side walls, floor, ceiling with its light, one piece
 * of furniture) gives each window parallax. Blinds and curtains hang just behind the glass. Fine
 * detail (brick joints, siding, room interiors, reveals) fades with the metres-per-pixel footprint
 * so distant facades do not shimmer.
 */
export const GLSL_FACADE = /* glsl */ `
// Antialiased periodic lines of a width (metres) every period; converges to the lines' coverage
// once a pixel spans a good part of a period.
float hc_lines(float x, float period, float width) {
  float d = abs(fract(x / period + 0.5) - 0.5) * period;
  float w = fwidth(x) + 1e-5;
  float c = 1.0 - smoothstep(0.5 * (width - w), 0.5 * (width + w), d);
  return mix(c, width / period, smoothstep(0.25 * period, 0.6 * period, w));
}
// 1 inside the rectangle r = (left, right, bottom, top), antialiased over aa.
float hc_rect(vec2 p, vec4 r, float aa) {
  return smoothstep(r.x - aa, r.x + aa, p.x) * (1.0 - smoothstep(r.y - aa, r.y + aa, p.x))
    * smoothstep(r.z - aa, r.z + aa, p.y) * (1.0 - smoothstep(r.w - aa, r.w + aa, p.y));
}

// Room behind a window. q = point on the glass in cell metres (x along the facade, y above the
// floor), rd = view ray (x along, y up, z into the room), size = room width/height, h = room hash.
// kind: 0 office, 1 home, 2 shop, 3 lobby. Returns the albedo; lamp = ceiling-light coverage,
// shade = how much of the room's own light reaches the surface seen (for lit rooms at night).
vec3 hc_room(vec2 q, vec3 rd, vec2 size, float depth, float h, int kind, out float lamp, out float shade) {
  float sx = abs(rd.x) < 1e-4 ? 1e-4 : rd.x;
  float sy = abs(rd.y) < 1e-4 ? 1e-4 : rd.y;
  float tx = ((rd.x > 0.0 ? size.x : 0.0) - q.x) / sx;
  float ty = ((rd.y > 0.0 ? size.y : 0.0) - q.y) / sy;
  float tz = depth / rd.z;
  float t = min(min(tx, ty), tz);
  vec3 hp = vec3(q, 0.0) + rd * t;
  float h2 = fract(h * 7.31);
  float h3 = fract(h * 13.7);
  vec3 wallC = kind == 0
    ? mix(vec3(0.72, 0.72, 0.7), vec3(0.6, 0.63, 0.66), h2)
    : (kind == 2 ? vec3(0.86, 0.85, 0.82) : mix(vec3(0.8, 0.72, 0.6), vec3(0.62, 0.66, 0.6), h2));
  wallC *= 0.85 + 0.25 * h3;
  vec3 floorC = kind == 0 ? vec3(0.2, 0.21, 0.23) : (kind == 2 ? vec3(0.62, 0.6, 0.56) : vec3(0.36, 0.25, 0.16));
  vec3 c;
  lamp = 0.0;
  // Walls are brighter toward the ceiling lights, floors darker, the ceiling brightest.
  shade = 0.45 + 0.4 * clamp(hp.y / size.y, 0.0, 1.0);
  if (t == tz) {
    c = wallC;
    // A doorway or a dark cabinet on the back wall, shelves of goods in shops.
    float dx = abs(hp.x - size.x * (0.2 + 0.6 * h2));
    float door = (1.0 - step(0.45, dx)) * (1.0 - step(2.05, hp.y)) * step(0.45, h3);
    c = mix(c, c * 0.38, door);
    if (kind == 2) {
      float shelf = step(0.5, fract(hp.y / 0.42)) * (1.0 - step(2.0, hp.y));
      vec3 goods = vec3(0.5 + 0.4 * hc_hash12(floor(hp.xy * vec2(3.0, 2.4)) + h), 0.45, 0.4 + 0.4 * h2);
      c = mix(c, goods * 0.8, shelf);
    }
  } else if (t == tx) {
    c = wallC * 0.78;
  } else if (rd.y < 0.0) {
    c = floorC;
    shade = 0.6;
    if (kind == 1) c *= 0.9 + 0.1 * step(0.5, fract(hp.x / 0.18));
  } else {
    c = vec3(0.84, 0.83, 0.8);
    shade = 0.75;
    if (kind == 0) {
      // Office ceiling: tile grid with recessed light panels.
      float tile = max(hc_lines(hp.x, 0.6, 0.03), hc_lines(hp.z, 0.6, 0.03));
      c *= 1.0 - 0.25 * tile;
      lamp = step(fract(hp.x / 1.8), 0.33) * step(fract(hp.z / 2.4), 0.25);
    } else {
      vec2 lc = abs(hp.xz - vec2(size.x * 0.5, depth * 0.42));
      lamp = (1.0 - step(kind == 2 ? 0.9 : 0.28, lc.x)) * (1.0 - step(kind == 2 ? 1.6 : 0.28, lc.y));
    }
  }
  // Furniture: a block (desk, sofa, counter) part way in.
  float zf = depth * (0.35 + 0.25 * h3);
  float tf = zf / rd.z;
  vec3 fp = vec3(q, 0.0) + rd * tf;
  float fTop = kind == 2 ? 1.0 : 0.8;
  if (tf < t && fp.y < fTop && abs(fp.x - size.x * (0.3 + 0.4 * h2)) < size.x * 0.3 && h2 > 0.25) {
    c = kind == 1 ? mix(vec3(0.3, 0.22, 0.16), vec3(0.32, 0.36, 0.42), h3) : vec3(0.18, 0.18, 0.2);
    hp = fp;
    lamp = 0.0;
    shade = 0.3;
  }
  // Daylight fades into the room.
  c *= mix(1.0, 0.42, clamp(hp.z / depth, 0.0, 1.0));
  return c;
}

// Facade colour for a wall point; also roughness, metalness, emissive light and a world-space
// normal tilt (siding, corrugation, glass panes).
vec3 hc_facade(int style, vec3 base, float seed, vec2 uv, float floorH, float bay, vec3 N,
    out float rough, out float metal, out vec3 emissiveOut, out vec3 tilt) {
  rough = 0.88;
  metal = 0.0;
  emissiveOut = vec3(0.0);
  tilt = vec3(0.0);
  vec3 up = vec3(0.0, 1.0, 0.0);
  vec3 T = cross(N, up);
  T = dot(T, T) > 1e-4 ? normalize(T) : vec3(1.0, 0.0, 0.0);
  float mpp = max(fwidth(uv.x), fwidth(uv.y)) + 1e-5;
  float near = 1.0 - smoothstep(0.012, 0.05, mpp);
  float mid = 1.0 - smoothstep(0.05, 0.22, mpp);
  vec2 size = vec2(bay, floorH);
  vec2 idx = floor(uv / size);
  vec2 p = uv - idx * size;
  bool ground = idx.y < 0.5;
  float hb = hc_hash12(vec2(seed, 1.7));
  float hb2 = hc_hash12(vec2(seed, 5.3));
  float hw = hc_hash13(vec3(idx, seed + 2.0));
  float hw2 = hc_hash13(vec3(idx, seed + 11.0));

  // ---- Wall material.
  float large = hc_fbm(vBWorld.xz * 0.2 + vBWorld.y * 0.13);
  vec3 wall = base * (0.88 + 0.16 * large);
  vec3 frameC = vec3(0.12, 0.13, 0.14);
  vec3 trimC = wall;
  float depth = 0.12;
  vec4 r = vec4(0.16, 0.84, 0.3, 0.86);
  int room = 1;
  int nx = 1;
  float transom = 0.0;
  if (style == 0) {
    r = vec4(0.0, 1.0, 0.24, 1.0);
    depth = 0.0;
    room = 0;
    frameC = mix(vec3(0.08, 0.09, 0.1), base * 0.6, 0.5);
    // Spandrels: opaque coated glass, as reflective as the vision glass.
    wall = mix(vec3(0.07, 0.08, 0.09), base * 0.5, 0.45);
    rough = 0.22;
    metal = 0.6;
    if (ground) { r = vec4(0.0, 1.0, 0.03, 0.96); room = 3; transom = 0.78; }
  } else if (style == 1) {
    // Precast concrete panels with joints at the floor lines and every bay.
    float panel = hc_hash13(vec3(floor(uv.x / (bay * 2.0)), idx.y, seed + 4.0));
    wall *= 0.94 + 0.08 * panel * mid;
    wall *= 1.0 - 0.3 * max(hc_lines(uv.y, floorH, 0.025), hc_lines(uv.x, bay * 2.0, 0.025)) * mid;
    frameC = hb < 0.5 ? vec3(0.5, 0.51, 0.52) : vec3(0.1, 0.1, 0.11);
    depth = 0.16;
    room = 0;
    nx = bay > 2.8 ? 2 : 1;
    if (ground) { r = vec4(0.05, 0.95, 0.03, 0.86); room = 3; depth = 0.1; nx = 2; transom = 0.8; }
  } else if (style == 2 || style == 3) {
    float course = 0.0762;
    float brickRow = floor(uv.y / course);
    float bu = uv.x / 0.229 + 0.5 * mod(brickRow, 2.0);
    if (style == 2) {
      // Brick: per-brick tone, lighter mortar joints.
      float tone = hc_hash12(vec2(floor(bu), brickRow) + seed);
      vec3 brick = wall * (0.82 + 0.3 * tone * near) * vec3(1.0 + 0.06 * (hc_hash12(vec2(brickRow, floor(bu) + 3.0)) - 0.5), 1.0, 1.0);
      float mortar = max(hc_lines(uv.y, course, 0.011), hc_lines(bu * 0.229, 0.229, 0.011));
      vec3 mortarC = mix(vec3(0.55, 0.53, 0.5), wall, 0.25);
      wall = mix(brick, mortarC, mortar * 0.85);
      // A soldier course at every floor line.
      wall *= 1.0 - 0.12 * (1.0 - step(0.2, p.y)) * mid;
      trimC = mix(vec3(0.72, 0.69, 0.62), vec3(0.42, 0.41, 0.4), step(0.6, hb2));
    } else {
      // Painted render (stucco) over the shops.
      wall *= 0.95 + 0.07 * hc_noise(uv * 3.0) * mid;
      trimC = wall * 1.15;
    }
    frameC = hb < 0.35 ? vec3(0.86, 0.85, 0.8) : (hb < 0.6 ? vec3(0.08, 0.1, 0.09) : (hb < 0.8 ? vec3(0.12, 0.22, 0.17) : vec3(0.42, 0.42, 0.42)));
    r = vec4(0.27, 0.73, 0.28, 0.82);
    depth = 0.2;
    transom = 0.5;
    if (style == 3 && ground) {
      r = vec4(0.04, 0.96, 0.08, 0.74);
      depth = 0.1;
      room = 2;
      nx = 2;
      transom = 0.0;
      frameC = vec3(0.07, 0.07, 0.08);
    }
  } else if (style == 4) {
    // Corrugated cladding: ribs every 0.2 m (normal tilt), rust and dirt streaks.
    float rib = sin(uv.x * 31.4159);
    tilt = T * rib * 0.32 * near;
    wall *= 1.0 + 0.06 * rib * mid;
    float rust = hc_noise(vec2(uv.x * 1.7, uv.y * 0.12) + seed) * hc_noise(uv * 0.8 + seed);
    wall = mix(wall, vec3(0.32, 0.2, 0.12), smoothstep(0.35, 0.7, rust) * 0.45 * hb);
    rough = 0.6;
    metal = 0.3;
    r = vec4(0.06, 0.94, 0.66, 0.86);
    depth = 0.05;
    room = 0;
    nx = int(max(1.0, floor(bay / 1.2)));
    frameC = vec3(0.2, 0.21, 0.22);
  } else {
    // Clapboard siding: shadow under each board's lap, boards face slightly down.
    float board = fract(uv.y / 0.19);
    wall *= 1.0 - 0.25 * hc_lines(uv.y, 0.19, 0.018) * mid;
    wall *= 0.96 + 0.06 * board * near;
    tilt = -up * 0.1 * near;
    r = vec4(0.3, 0.7, 0.32, 0.78);
    depth = 0.09;
    frameC = vec3(0.88, 0.87, 0.83);
    trimC = frameC;
    transom = 0.5;
  }

  // ---- Weathering: dirt splashed near the ground, streaks washed down the facade.
  float dirt = 0.4 + 0.6 * hb2;
  float streak = hc_noise(vec2(uv.x * 2.3, uv.y * 0.08) + seed * 3.1);
  wall *= 1.0 - dirt * 0.12 * smoothstep(0.45, 0.85, streak) * mid;
  float splash = (1.0 - smoothstep(0.0, 1.4, uv.y)) * (0.6 + 0.4 * hc_noise(uv * 4.0));
  wall *= 1.0 - 0.26 * splash * dirt;

  // ---- Openings: shop fascia, roller doors and front doors replace some ground-floor bays.
  vec4 R = r * vec4(size.x, size.x, size.y, size.y);
  float door = 0.0;
  if (style == 4 && ground && hw < 0.4) {
    R = vec4(0.1 * size.x, 0.9 * size.x, 0.0, min(0.82 * size.y, 4.6));
    door = 1.0;
  } else if (style == 5 && ground && hw < 0.3) {
    R = vec4(size.x * 0.5 - 0.48, size.x * 0.5 + 0.48, 0.0, 2.15);
    door = 2.0;
  }
  vec3 result = wall;
  float aa = mpp * 0.75;
  float inOpening = hc_rect(p, R, aa);
  // Sill under and lintel over punched windows (not curtain walls, doors or shop glass).
  if (style != 0 && door < 0.5 && room != 2 && room != 3) {
    float sill = hc_rect(p, vec4(R.x - 0.07, R.y + 0.07, R.z - 0.07, R.z), aa);
    float lintel = (style == 2) ? hc_rect(p, vec4(R.x - 0.1, R.y + 0.1, R.w, R.w + 0.2), aa) : 0.0;
    result = mix(result, trimC * 1.05, max(sill, lintel));
    // Their shadow just below.
    result *= 1.0 - 0.35 * hc_rect(p, vec4(R.x - 0.07, R.y + 0.07, R.z - 0.16, R.z - 0.07), aa) * near;
    // Water streaks below each sill.
    float below = clamp((R.z - 0.07 - p.y) / 1.4, 0.0, 1.0);
    float sx = hc_noise(vec2(p.x * 9.0 + idx.x * 17.0, idx.y));
    result *= 1.0 - 0.18 * dirt * (1.0 - below) * step(0.001, below) * step(R.x, p.x) * step(p.x, R.y) * sx * mid;
  }
  // Shopfront: fascia (sign band), pilasters, a dark tiled stall riser.
  if (room == 2) {
    vec3 fasciaC = vec3(0.06, 0.1, 0.18);
    if (hb < 0.25) fasciaC = vec3(0.28, 0.05, 0.05);
    else if (hb < 0.5) fasciaC = vec3(0.05, 0.16, 0.1);
    else if (hb < 0.75) fasciaC = vec3(0.06, 0.06, 0.07);
    result = mix(result, fasciaC, hc_rect(p, vec4(-1.0, size.x + 1.0, 0.78 * size.y, 0.95 * size.y), aa));
    result = mix(result, vec3(0.08, 0.08, 0.09), hc_rect(p, vec4(-1.0, size.x + 1.0, -1.0, R.z), aa));
  }
  if (inOpening > 0.001) {
    vec3 V = normalize(vBWorld - cameraPosition);
    vec3 rd = vec3(dot(V, T), V.y, -dot(V, N));
    rd.z = max(rd.z, 0.08);
    vec3 opening;
    if (door > 1.5) {
      // Front door: painted panels, a small glazed top, a brass handle.
      vec3 doorC = hw2 < 0.25 ? vec3(0.4, 0.06, 0.05) : (hw2 < 0.5 ? vec3(0.06, 0.1, 0.2) : (hw2 < 0.75 ? vec3(0.08, 0.2, 0.12) : vec3(0.32, 0.2, 0.12)));
      vec2 dp = p - R.xz;
      float panels = hc_rect(vec2(abs(dp.x - 0.48), dp.y), vec4(0.09, 0.38, 0.15, 0.95), aa) + hc_rect(vec2(abs(dp.x - 0.48), dp.y), vec4(0.09, 0.38, 1.1, 1.65), aa);
      opening = doorC * (1.0 - 0.18 * panels * near);
      opening = mix(opening, vec3(0.6, 0.48, 0.2), hc_rect(dp, vec4(0.8, 0.86, 1.0, 1.06), aa));
      opening = mix(opening, frameC, 1.0 - hc_rect(dp, vec4(0.06, 0.9, -1.0, 2.09), aa));
      rough = mix(rough, 0.45, inOpening);
    } else if (door > 0.5) {
      // Roller shutter: horizontal slats.
      vec3 shutterC = mix(vec3(0.46, 0.47, 0.48), vec3(0.3, 0.33, 0.36), hw2);
      float slat = fract(p.y / 0.11);
      opening = shutterC * (0.85 + 0.2 * slat * near) * (1.0 - 0.12 * smoothstep(0.5, 0.9, hc_noise(p * vec2(2.0, 0.3) + idx)));
      tilt = mix(tilt, up * (slat - 0.5) * 0.5 * near, inOpening);
      opening = mix(opening, vec3(0.12, 0.12, 0.13), 1.0 - hc_rect(p, R + vec4(0.12, -0.12, -1.0, -0.2), aa));
      rough = mix(rough, 0.5, inOpening);
      metal = mix(metal, 0.5, inOpening);
    } else {
      // Recess: the ray reaches the glass plane (depth) behind the wall, or hits a reveal.
      float dEff = depth * mid;
      vec2 q = p + rd.xy * (dEff / rd.z);
      float revealX = q.x < R.x ? -1.0 : (q.x > R.y ? 1.0 : 0.0);
      float revealY = q.y < R.z ? -1.0 : (q.y > R.w ? 1.0 : 0.0);
      vec2 wsz = R.yw - R.xz;
      vec2 wq = q - R.xz;
      // Frame, mullions, transom bar.
      float fw = style == 0 ? 0.05 : (style == 5 ? 0.09 : 0.06);
      float e = min(min(wq.x, wsz.x - wq.x), min(wq.y, wsz.y - wq.y));
      float frame = 1.0 - smoothstep(fw - aa, fw + aa, e);
      if (nx > 1) {
        float pane = wsz.x / float(nx);
        float dm = abs(fract(wq.x / pane + 0.5) - 0.5) * pane;
        frame = max(frame, 1.0 - smoothstep(0.03 - aa, 0.03 + aa, dm));
      }
      if (style == 5) {
        // Muntins: a 2 × 2 grid.
        frame = max(frame, 1.0 - smoothstep(0.02 - aa, 0.02 + aa, abs(wq.x - wsz.x * 0.5)));
      }
      if (transom > 0.0) frame = max(frame, 1.0 - smoothstep(0.035 - aa, 0.035 + aa, abs(wq.y - wsz.y * transom)));
      // Room behind the glass.
      float roomH = hc_hash13(vec3(floor(idx.x / 2.0), idx.y, seed + 7.0));
      vec3 roomAvg = room == 2 ? vec3(0.5) : vec3(0.42, 0.4, 0.37);
      float lampCover = 0.0;
      float roomShade = 0.6;
      vec3 roomC = roomAvg * 0.7;
      #ifdef HC_SURFACE_DETAIL
      if (mid > 0.0) {
        roomC = hc_room(q, rd, size, room == 0 ? 6.0 : 4.5, roomH, room, lampCover, roomShade);
        roomShade = mix(0.6, roomShade, mid);
        roomC = mix(roomAvg * 0.7, roomC, mid);
      }
      #endif
      // Blinds or curtains just behind the glass.
      float cover = 0.0;
      vec3 coverC = vec3(0.78, 0.75, 0.68);
      if (room <= 1 && hw > 0.42) {
        if (room == 1 && hw2 < 0.5) {
          float side = min(wq.x, wsz.x - wq.x);
          cover = 1.0 - smoothstep(wsz.x * (0.12 + 0.2 * hw2) - aa, wsz.x * (0.12 + 0.2 * hw2) + aa, side);
          coverC = mix(vec3(0.62, 0.52, 0.4), vec3(0.55, 0.22, 0.2), step(0.25, hw2)) * (0.85 + 0.15 * sin(wq.x * 40.0) * near);
        } else {
          float drop = (hw - 0.42) / 0.58 * 0.9;
          cover = smoothstep(wsz.y * (1.0 - drop) - aa, wsz.y * (1.0 - drop) + aa, wq.y);
          coverC *= 1.0 - 0.15 * hc_lines(wq.y, 0.06, 0.01) * near;
        }
      }
      vec3 inside = mix(roomC, coverC, cover);
      // Glass: what is seen through it (dimmed) plus reflection (roughness/metalness).
      float transmit = style == 0 ? 0.3 : 0.42;
      vec3 glassTint = style == 0
        ? (hb < 0.33 ? vec3(0.2, 0.3, 0.34) : (hb < 0.66 ? vec3(0.3, 0.27, 0.22) : vec3(0.28, 0.3, 0.32)))
        : vec3(0.06, 0.07, 0.075);
      vec3 glass = glassTint * (style == 0 ? 0.95 : 0.4) + inside * transmit;
      // Every pane sits a little differently: reflections break up pane by pane.
      vec2 paneId = vec2(idx.x * 4.0 + floor(wq.x / max(wsz.x / float(nx), 0.1)), idx.y + floor(wq.y / max(wsz.y * max(transom, 1e-3), 0.1)) * 0.0);
      float pa = hc_hash13(vec3(paneId, seed + 21.0));
      float pb = hc_hash13(vec3(paneId, seed + 23.0));
      vec3 paneTilt = (T * (pa - 0.5) + up * (pb - 0.5)) * (style == 0 ? 0.035 : 0.015);
      // Reveals (wall surfaces of the recess): the soffit is in shadow, the sill catches light.
      vec3 revealC = revealY > 0.5 ? wall * 0.5 : (revealY < -0.5 ? trimC * 0.95 : wall * 0.72);
      float isReveal = max(abs(revealX), abs(revealY));
      float glassK = (1.0 - frame) * (1.0 - isReveal);
      opening = mix(mix(frameC, glass, glassK), revealC, isReveal);
      tilt = mix(tilt, paneTilt, inOpening * glassK);
      rough = mix(rough, mix(style == 0 ? 0.35 : 0.5, 0.05, glassK), inOpening);
      metal = mix(metal, glassK * (style == 0 ? 0.78 : 0.0) + (1.0 - glassK) * (style == 0 ? 0.6 : 0.1), inOpening);
      // Lights: lit rooms at night, ceiling panels in offices and shops by day too.
      float lit = step(hw2, 0.16 + 0.22 * hc_hash13(vec3(floor(idx.y / 3.0), seed, 7.0)));
      if (room >= 2) lit = step(0.15, hw2);
      // Light colour: offices neutral or cool white, homes warm (some lit by a TV), shops bright.
      float hl = hc_hash13(vec3(idx, seed + 9.0));
      vec3 warm = room == 0
        ? mix(vec3(1.0, 0.88, 0.7), vec3(0.8, 0.9, 1.0), step(0.5, hl))
        : (room == 1 ? mix(vec3(1.0, 0.6, 0.3), vec3(0.5, 0.62, 1.0), step(0.88, hl)) : vec3(1.0, 0.9, 0.74));
      float bright = 0.5 + 0.6 * hc_hash13(vec3(idx, seed + 5.0));
      vec3 roomLight = warm * bright;
      float dayLights = room >= 2 ? 0.22 : (room == 0 ? 0.06 * step(0.35, hw2) : 0.0);
      float on = lit * uNight + dayLights * (1.0 - uNight);
      vec3 glow = inside * roomLight * on * mix(1.0, roomShade * 1.5, 1.0 - cover) * 0.55
        + roomLight * lampCover * on * 0.9 * (1.0 - cover);
      emissiveOut += glow * transmit * 2.2 * glassK * inOpening;
    }
    result = mix(result, opening, inOpening);
  }
  // Wall base: a darker plinth line at the foot of the facade.
  result *= 1.0 - 0.3 * (1.0 - smoothstep(0.0, 0.25, uv.y)) * step(0.0, uv.y);
  return result;
}
`;
