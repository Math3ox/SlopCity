/**
 * Shader du sol : chaque pixel du monde est calculé au pixel près, sans filtrage.
 *
 * Il reprend le style validé (scripts ville-v1) : facettes de relief ombrées par une
 * lumière en haut à gauche, rampes de couleurs posées à la main, trame de Bayer 4×4
 * entre deux teintes, grain en touffes de 1 à 3 px, berge de sable fine, eau à reflets,
 * routes avec trottoirs, pointillés et passages piétons. Les coordonnées de pixel
 * sont celles du monde (zoom 1), si bien que le motif ne glisse pas quand on se déplace.
 */

export const groundVertex = /* glsl */ `#version 300 es
in vec2 aPosition;
in vec3 aMeta; // altitude affichée, altitude du sol, type (0 sol, 1 bord est, 2 bord sud)

uniform mat3 uProjectionMatrix;
uniform mat3 uWorldTransformMatrix;
uniform mat3 uTransformMatrix;

out vec2 vWS;
out float vZ;
out float vH;
out float vKind;

void main() {
  mat3 mvp = uProjectionMatrix * uWorldTransformMatrix * uTransformMatrix;
  gl_Position = vec4((mvp * vec3(aPosition, 1.0)).xy, 0.0, 1.0);
  vWS = aPosition;
  vZ = aMeta.x;
  vH = aMeta.y;
  vKind = aMeta.z;
}
`;

export const groundFragment = /* glsl */ `#version 300 es
precision highp float;
precision highp int;

in vec2 vWS;
in float vZ;
in float vH;
in float vKind;

uniform sampler2D uTiles;   // R terrain, G route (16 + connexions), B zone, A arbres
uniform sampler2D uCurves;  // routes courbes : 2 texels par case (P0, P1 | P2, phase, longueur)
uniform sampler2D uPreview; // R code de couleur de l'aperçu, G niveau de trafic, B crue (profondeur × 60)
uniform float uLevel;       // palier de zoom (1 = taille réelle)
uniform float uGrid;
uniform float uTime;
uniform float uMapTiles;
uniform float uTraffic;     // 1 = vue trafic
uniform vec3 uAmbient;      // lumière ambiante (blanc le jour, bleu nuit, orangé au crépuscule)
uniform float uLights;      // réverbères allumés (0 à 1)
uniform float uSnow;        // neige au sol (0 à 1)
uniform vec3 uGrassTint;    // teinte de l'herbe selon la saison

out vec4 finalColor;

const float PX = 3.5;
const float TILE = 16.0;

#define C(h) (vec3(float((h >> 16) & 255), float((h >> 8) & 255), float(h & 255)) / 255.0)

const int GRASS[7] = int[7](0x263c15, 0x2f4a1a, 0x3a5a20, 0x456b26, 0x517c2d, 0x5d8c34, 0x6a9c3c);
const int SAND[5] = int[5](0x6e6145, 0x837452, 0x988860, 0xab9b6e, 0xbcab7c);
const int ASPHALT[4] = int[4](0x2a2b2e, 0x323336, 0x3a3b3e, 0x424346);
const int WALK[4] = int[4](0x77726a, 0x868176, 0x959084, 0xa39d90);
const int EARTH[4] = int[4](0x5b4330, 0x4e3928, 0x6a4f37, 0x45332a);
const int LEAF[4] = int[4](0x1d3518, 0x2a4a1c, 0x36602a, 0x4a7a33);
const int PREVIEW[8] = int[8](0, 0xffffff, 0x46c46a, 0xf5a524, 0xe5484d, 0x3fbf5f, 0x3d8bfd, 0xf0b429);
// Vue trafic : vide, fluide, dense, chargé, saturé, bloqué.
const int TRAFFIC[6] = int[6](0x5a5d63, 0x46c46a, 0xc8d04a, 0xf5a524, 0xe5484d, 0x9c1f2e);
const int ZONE[4] = int[4](0, 0x3fbf5f, 0x3d8bfd, 0xf0b429);
const float BAYER[16] = float[16](0.0, 8.0, 2.0, 10.0, 12.0, 4.0, 14.0, 6.0,
                                  3.0, 11.0, 1.0, 9.0, 15.0, 7.0, 13.0, 5.0);

float hash(ivec2 p, uint k) {
  uint h = uint(p.x) * 374761393u + uint(p.y) * 668265263u + k * 2246822519u;
  h = (h ^ (h >> 13u)) * 1274126177u;
  h ^= h >> 16u;
  return float(h & 0xffffffu) / 16777215.0;
}

/** Bruit blanc légèrement flouté : des touffes de 1 à 3 px. */
float grain(ivec2 p) {
  return (2.0 * hash(p, 1u) + hash(p + ivec2(1, 0), 1u) + hash(p - ivec2(1, 0), 1u)
        + hash(p + ivec2(0, 1), 1u) + hash(p - ivec2(0, 1), 1u)) / 6.0;
}

/** Modulo toujours positif (le % du GLSL n'est pas défini pour les négatifs). */
int imod(int a, int b) {
  return a - b * int(floor(float(a) / float(b)));
}

float bayer(ivec2 p) {
  ivec2 m = ivec2(imod(p.x, 4), imod(p.y, 4));
  return BAYER[m.y * 4 + m.x] / 16.0;
}

/** Indice de teinte dans une rampe de n couleurs : trame entre deux voisines, puis grain. */
int rampIndex(int n, float shade, ivec2 p, float f) {
  float t = clamp(shade, 0.0, 1.0) * float(n - 1);
  int k = int(t);
  if (t - float(k) > bayer(p)) k++;
  if (f > 0.68) k++;
  else if (f < 0.3) k--;
  return clamp(k, 0, n - 1);
}

/** Bande de route de demi-largeur hw (m), avec ses bras vers les voisines. */
bool band(vec2 c, int m, float hw) {
  if (abs(c.x) < hw && abs(c.y) < hw) return true;
  if ((m & 1) != 0 && c.y < 0.0 && abs(c.x) < hw) return true;
  if ((m & 2) != 0 && c.x > 0.0 && abs(c.y) < hw) return true;
  if ((m & 4) != 0 && c.y > 0.0 && abs(c.x) < hw) return true;
  if ((m & 8) != 0 && c.x < 0.0 && abs(c.y) < hw) return true;
  return false;
}

/** Marquage au sol : 1 pointillé, 2 passage piéton, 0 rien. */
int marking(vec2 c, vec2 g, int m) {
  int arms = (m & 1) + ((m >> 1) & 1) + ((m >> 2) & 1) + ((m >> 3) & 1);
  for (int k = 0; k < 4; k++) {
    if ((m & (1 << k)) == 0) continue;
    // Distance le long du bras, position en travers, coordonnée globale le long.
    float along = k == 0 ? -c.y : k == 1 ? c.x : k == 2 ? c.y : -c.x;
    float across = (k == 0 || k == 2) ? c.x : c.y;
    float glob = (k == 0 || k == 2) ? g.y : g.x;
    if (abs(across) >= 4.0 || along < -4.0) continue;
    if (arms >= 3) {
      if (along > 4.5 && along < 6.0 && mod(floor(across * 2.0), 2.0) == 0.0) return 2;
      if (along > 6.5 && abs(across) < 0.25 && mod(floor(glob / 3.0), 2.0) == 0.0) return 1;
    } else if (along > -0.25 && abs(across) < 0.25 && mod(floor(glob / 3.0), 2.0) == 0.0) {
      return 1;
    }
  }
  return 0;
}

/** Demi-largeur de chaussée (m) : rue, avenue, autoroute, bretelle. */
float roadHalf(int t) {
  return t == 2 ? 6.5 : t == 3 ? 7.2 : t == 4 ? 3.5 : t == 5 ? 7.8 : 4.0;
}

/**
 * Marquage des grandes voies : 1 pointillé, 3 ligne de rive, 4 terre-plein planté,
 * 5 glissière centrale, 6 bordure du terre-plein, 7 bande d'arrêt d'urgence, 0 rien. Pas de terre-plein ni de
 * glissière dans un carrefour (trois branches ou plus).
 */
int bigMarking(vec2 c, vec2 g, int m, int t) {
  int arms = (m & 1) + ((m >> 1) & 1) + ((m >> 2) & 1) + ((m >> 3) & 1);
  float hw = roadHalf(t);
  for (int k = 0; k < 4; k++) {
    if ((m & (1 << k)) == 0) continue;
    float along = k == 0 ? -c.y : k == 1 ? c.x : k == 2 ? c.y : -c.x;
    float across = (k == 0 || k == 2) ? c.x : c.y;
    float glob = (k == 0 || k == 2) ? g.y : g.x;
    float a = abs(across);
    if (a >= hw || along < -0.8) continue;
    bool box = arms >= 3 && along < hw + 0.2;
    if (t == 2) {
      if (!box && a < 0.75) return a > 0.45 ? 6 : 4;
      if (!box && abs(a - 3.25) < 0.25 && mod(floor(glob / 3.0), 2.0) == 0.0) return 1;
    } else if (t == 3) {
      if (!box && a < 0.45) return 5;
      if (!box && abs(a - 6.75) < 0.2) return 3;
      if (!box && abs(a - 3.6) < 0.2 && mod(floor(glob / 4.0), 2.0) == 0.0) return 1;
    } else if (t == 4) {
      if (abs(a - 3.05) < 0.2) return 3;
    } else if (t == 5) {
      // Autoroute régionale : double glissière béton, 2 voies + bande d'arrêt d'urgence par sens.
      if (!box && a < 0.7) return a > 0.35 ? 6 : 5;
      if (!box && abs(a - 6.45) < 0.2) return 3;
      if (!box && a > 6.45) return 7;
      if (!box && abs(a - 3.6) < 0.18 && mod(floor(glob / 4.0), 2.0) == 0.0) return 1;
    }
  }
  return 0;
}

/**
 * Distance (m) d'un point à une courbe de Bézier quadratique, et paramètre t du point le plus
 * proche (méthode analytique d'Inigo Quilez). Repli sur le segment si la courbe est droite.
 */
vec2 bezierDist(vec2 pos, vec2 A, vec2 B, vec2 Cc) {
  vec2 a = B - A;
  vec2 b = A - 2.0 * B + Cc;
  vec2 d = A - pos;
  float bb = dot(b, b);
  if (bb < 1e-3) {
    vec2 e = Cc - A;
    float t = clamp(dot(pos - A, e) / max(dot(e, e), 1e-6), 0.0, 1.0);
    return vec2(length(pos - A - e * t), t);
  }
  vec2 c = a * 2.0;
  float kk = 1.0 / bb;
  float kx = kk * dot(a, b);
  float ky = kk * (2.0 * dot(a, a) + dot(d, b)) / 3.0;
  float kz = kk * dot(d, a);
  float p = ky - kx * kx;
  float p3 = p * p * p;
  float q = kx * (2.0 * kx * kx - 3.0 * ky) + kz;
  float h = q * q + 4.0 * p3;
  float res;
  float t;
  if (h >= 0.0) {
    h = sqrt(h);
    vec2 x = (vec2(h, -h) - q) / 2.0;
    vec2 uv = sign(x) * pow(abs(x), vec2(1.0 / 3.0));
    t = clamp(uv.x + uv.y - kx, 0.0, 1.0);
    vec2 r = d + (c + b * t) * t;
    res = dot(r, r);
  } else {
    float z = sqrt(-p);
    float v = acos(q / (p * z * 2.0)) / 3.0;
    float m = cos(v);
    float n = sin(v) * 1.732050808;
    vec3 tt = clamp(vec3(m + m, -n - m, n - m) * z - kx, 0.0, 1.0);
    vec2 r1 = d + (c + b * tt.x) * tt.x;
    vec2 r2 = d + (c + b * tt.y) * tt.y;
    float d1 = dot(r1, r1);
    float d2 = dot(r2, r2);
    if (d1 < d2) { res = d1; t = tt.x; } else { res = d2; t = tt.y; }
  }
  return vec2(sqrt(res), t);
}

/** Demi-largeur totale (m) d'une voie, trottoirs ou accotements compris. */
float roadExtent(int t) {
  return t == 1 ? 6.0 : t == 2 ? 7.9 : roadHalf(t) + 0.5;
}

/**
 * Marquage d'une voie en courbe, à la distance a de l'axe et à l'abscisse s le long de la voie :
 * mêmes codes que bigMarking, plus 8 trottoir, 9 accotement, 10 chaussée, 0 hors voie.
 */
int curveMarking(int t, float a, float s) {
  float hw = roadHalf(t);
  if (t == 1) {
    if (a < 0.25 && mod(floor(s / 3.0), 2.0) == 0.0) return 1;
    return a < 4.0 ? 10 : a < 6.0 ? 8 : 0;
  }
  if (a >= hw) {
    if (t == 2) return a < 7.9 ? 8 : 0;
    return a < hw + 0.5 ? 9 : 0;
  }
  if (t == 2) {
    if (a < 0.75) return a > 0.45 ? 6 : 4;
    if (abs(a - 3.25) < 0.25 && mod(floor(s / 3.0), 2.0) == 0.0) return 1;
  } else if (t == 3) {
    if (a < 0.45) return 5;
    if (abs(a - 6.75) < 0.2) return 3;
    if (abs(a - 3.6) < 0.2 && mod(floor(s / 4.0), 2.0) == 0.0) return 1;
  } else if (t == 4) {
    if (abs(a - 3.05) < 0.2) return 3;
  } else if (t == 5) {
    if (a < 0.7) return a > 0.35 ? 6 : 5;
    if (abs(a - 6.45) < 0.2) return 3;
    if (a > 6.45) return 7;
    if (abs(a - 3.6) < 0.18 && mod(floor(s / 4.0), 2.0) == 0.0) return 1;
  }
  return 10;
}

const int SNOW[4] = int[4](0xa9b8c8, 0xc6d2de, 0xdfe7ee, 0xf2f5f8);
const int FLOOD[3] = int[3](0x34566a, 0x416577, 0x557a84);

/** Profondeur de crue (0 à 4) d'une tuile, 0 hors carte. */
float floodAt(ivec2 t) {
  if (t.x < 0 || t.y < 0 || t.x >= int(uMapTiles) || t.y >= int(uMapTiles)) return 0.0;
  return texelFetch(uPreview, t, 0).b * 255.0 / 60.0;
}

/** Profondeur de crue lissée entre les centres des tuiles, pour un bord de crue irrégulier. */
float floodField(vec2 g) {
  vec2 q = g / TILE - 0.5;
  ivec2 t0 = ivec2(floor(q));
  vec2 f = q - floor(q);
  float a = floodAt(t0);
  float b = floodAt(t0 + ivec2(1, 0));
  float c = floodAt(t0 + ivec2(0, 1));
  float d = floodAt(t0 + ivec2(1, 1));
  return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
}

/** Zone d'une tuile (0 hors carte ou sur une route). */
int zoneAt(ivec2 t) {
  if (t.x < 0 || t.y < 0 || t.x >= int(uMapTiles) || t.y >= int(uMapTiles)) return 0;
  vec4 d = texelFetch(uTiles, t, 0) * 255.0 + 0.5;
  return int(d.g) >= 16 ? 0 : int(d.b);
}

void main() {
  vec2 ws = vWS;
  vec2 cell = floor(ws);
  ivec2 ip = ivec2(cell);
  // Tout est évalué au centre du pixel du monde : au zoom 2, un pixel du monde = 2×2 pixels nets.
  vec2 dws = vec2(dFdx(ws.x), dFdy(ws.y));
  vec2 dz = vec2(dFdx(vZ), dFdy(vZ)) / dws;
  vec2 dh = vec2(dFdx(vH), dFdy(vH)) / dws;
  vec2 off = cell + 0.5 - ws;
  float z = vZ + dot(dz, off);
  float h = vH + dot(dh, off);
  float f = grain(ip);

  // Bords de la carte, en coupe.
  if (vKind > 0.5) {
    vec3 col;
    if (z > h + 0.05) {
      col = (imod(ip.y, 4) != 0) ? C(0x244e66) : C(0x2d5d78);
    } else if (z < -7.0) {
      col = C(0x3a3530);
    } else {
      int b = int((z + 40.0) / 2.2) % 4;
      col = C(EARTH[(imod(ip.x + ip.y, 9) != 0) ? b : (b + 1) % 4]);
    }
    if (vKind < 1.5) col *= 0.82; // face est, à l'ombre
    finalColor = vec4(col, 1.0);
    return;
  }

  // Point du sol (m) sous le pixel, et normale de la facette.
  float a = (cell.x + 0.5) / PX;
  float b = (cell.y + 0.5 + z * PX) / (PX * 0.5);
  vec2 g = vec2(a + b, b - a) * 0.5;
  float am = ws.x / PX;
  float bm = (ws.y + vZ * PX) / (PX * 0.5);
  vec3 P = vec3((am + bm) * 0.5, (bm - am) * 0.5, vZ);
  vec3 n = normalize(cross(dFdx(P), dFdy(P)));
  if (n.z < 0.0) n = -n;
  vec3 L = normalize(vec3(-0.45, 0.6, 0.62));
  float shade = (dot(n, L) - 0.35) * 1.7;

  ivec2 tile = clamp(ivec2(floor(g / TILE)), ivec2(0), ivec2(int(uMapTiles) - 1));
  vec4 td = texelFetch(uTiles, tile, 0) * 255.0 + 0.5;
  int roadCode = int(td.g);
  int zone = int(td.b);
  int trees = int(td.a) & 127;
  bool nearCurve = int(td.a) >= 128;
  vec2 uv = g - vec2(tile) * TILE;
  vec2 c = uv - 8.0;
  float edge = min(min(uv.x, TILE - uv.x), min(uv.y, TILE - uv.y));

  bool water = h < 0.0;
  vec3 col;
  if (water) {
    // Écume claire d'un pixel le long des berges.
    float step1 = max(abs(dh.x), abs(dh.y));
    int k = imod(ip.x + 2 * ip.y + int(uTime * 2.0), 19);
    if (h + step1 * 1.2 >= 0.0) col = C(0x7fb0c4);
    else if (k < 3 && imod(ip.y * 7 + int(floor(float(ip.x) / 6.0)), 5) == 0) col = C(0x5f93ad);
    else col = C(0x2d5d78);
  } else if (h < 0.12 + 0.3 * f) {
    col = C(SAND[rampIndex(5, shade, ip, f)]);
  } else {
    col = C(GRASS[rampIndex(7, shade, ip, f)]) * uGrassTint;
  }

  bool maskRoad = roadCode >= 16;
  int mask = roadCode & 15;
  int rtype = roadCode >> 4; // 1 rue, 2 avenue, 3 autoroute, 4 bretelle
  float rhw = roadHalf(rtype);

  // Routes courbes : on cherche, dans les cases autour, la courbe la plus proche.
  float cBest = 1e9;
  float cA = 0.0;
  float cS = 0.0;
  int cType = 0;
  ivec2 cTile = tile;
  if (nearCurve) {
    if (maskRoad && texelFetch(uCurves, ivec2(tile.x * 2 + 1, tile.y), 0).a > 0.0) maskRoad = false;
    for (int dy = -1; dy <= 1; dy++) {
      for (int dx = -1; dx <= 1; dx++) {
        ivec2 t2 = tile + ivec2(dx, dy);
        if (t2.x < 0 || t2.y < 0 || t2.x >= int(uMapTiles) || t2.y >= int(uMapTiles)) continue;
        vec4 k1 = texelFetch(uCurves, ivec2(t2.x * 2 + 1, t2.y), 0) * 255.0;
        if (k1.a < 0.5) continue;
        vec4 k0 = texelFetch(uCurves, ivec2(t2.x * 2, t2.y), 0) * 255.0;
        vec2 o = vec2(t2) * TILE - 24.0;
        vec2 bd = bezierDist(g, k0.xy / 4.0 + o, k0.zw / 4.0 + o, k1.xy / 4.0 + o);
        int ty = int(texelFetch(uTiles, t2, 0).g * 255.0 + 0.5) >> 4;
        float e = bd.x - roadExtent(ty);
        if (e < cBest) {
          cBest = e;
          cA = bd.x;
          cS = k1.z / 10.0 + bd.y * k1.w / 8.0;
          cType = ty;
          cTile = t2;
        }
      }
    }
  }
  // La chaussée d'une case droite ou d'un carrefour passe avant une courbe voisine.
  bool inMask = maskRoad && (water || band(c, mask, roadExtent(rtype)));
  bool onCurve = !water && !inMask && cBest < 0.0;
  bool road = inMask || onCurve;

  // Neige : elle tient d'abord sur l'herbe, par touffes tramées, et laisse les routes dégagées.
  // Plaques de 4 m (la maille du relief) au bord tramé : la neige gagne plaque par plaque.
  vec2 sq = g / 8.0;
  ivec2 s0 = ivec2(floor(sq));
  vec2 sf = smoothstep(0.0, 1.0, fract(sq));
  float sn = mix(mix(hash(s0, 13u), hash(s0 + ivec2(1, 0), 13u), sf.x),
                 mix(hash(s0 + ivec2(0, 1), 13u), hash(s0 + ivec2(1, 1), 13u), sf.x), sf.y);
  sn = sn * 0.8 + bayer(ip) * 0.2;
  bool snowy = !water && !road && uSnow > 0.0 && sn < uSnow * 1.2 - 0.1;
  if (snowy) col = C(SNOW[rampIndex(4, shade + 0.15, ip, f)]);

  // Forêts vues de loin : taches de feuillage tramées à la place des arbres.
  if (!water && !road && trees > 0 && uLevel < 0.5) {
    if (hash(ip, 7u) < float(trees) * 0.3) col = C(LEAF[int(hash(ip, 9u) * 3.99)]);
  }

  // Zones : liseré d'un pixel et trame claire de la couleur de la zone.
  if (!water && !road && zone > 0) {
    vec3 zc = C(ZONE[zone]);
    // Liseré seulement au bord de la zone, pas entre deux cases de la même zone.
    float zedge = 99.0;
    if (zoneAt(tile + ivec2(-1, 0)) != zone) zedge = min(zedge, uv.x);
    if (zoneAt(tile + ivec2(1, 0)) != zone) zedge = min(zedge, TILE - uv.x);
    if (zoneAt(tile + ivec2(0, -1)) != zone) zedge = min(zedge, uv.y);
    if (zoneAt(tile + ivec2(0, 1)) != zone) zedge = min(zedge, TILE - uv.y);
    if (zedge > 0.7 && zedge < 1.15) col = mix(col, zc, 0.85);
    else if (uLevel < 1.0) col = mix(col, zc, 0.3); // de loin, la trame scintillerait
    else if (edge >= 1.15 && imod(ip.x + ip.y, 4) == 0 && imod(ip.y, 2) == 0) col = mix(col, zc, 0.55);
  }

  if (onCurve) {
    float rs = 0.45 + (shade - 0.45) * 0.5;
    vec3 asphalt = C(ASPHALT[rampIndex(4, rs, ip, f)]);
    int mk = curveMarking(cType, cA, cS);
    if (mk == 1 || mk == 3) col = C(0xd8d2b8);
    else if (mk == 4) col = C(GRASS[rampIndex(7, shade, ip, f)]);
    else if (mk == 5) col = imod(ip.x, 8) == 0 ? C(0x77736c) : C(0xb3ad9f);
    else if (mk == 6) col = C(0xb3ad9f);
    else if (mk == 7) col = asphalt * 1.12;
    else if (mk == 8) col = C(WALK[rampIndex(4, rs, ip, f)]);
    else if (mk == 9) col = C(SAND[rampIndex(5, rs, ip, f)]) * 0.8;
    else col = asphalt;
  } else if (inMask) {
    float rs = 0.45 + (shade - 0.45) * 0.5;
    vec3 asphalt = C(ASPHALT[rampIndex(4, rs, ip, f)]);
    if (water) {
      // Pont : le tablier en arc est un sprite (BridgeRenderer) ; ici, son ombre sur l'eau.
      // En vue trafic, le pont est caché et la chaussée est peinte à plat plus bas.
      if (band(c - vec2(1.5, 0.0), mask, rhw + 0.6)) col *= 0.62;
    } else if (rtype == 1) {
      if (band(c, mask, 4.0)) {
        int mk = marking(c, g, mask);
        col = mk == 1 ? C(0xd8d2b8) : mk == 2 ? C(0xcfcab9) : asphalt;
      } else if (band(c, mask, 6.0)) {
        col = C(WALK[rampIndex(4, rs, ip, f)]);
      }
    } else if (band(c, mask, rhw)) {
      int mk = bigMarking(c, g, mask, rtype);
      if (mk == 1 || mk == 3) col = C(0xd8d2b8);
      else if (mk == 4) col = C(GRASS[rampIndex(7, shade, ip, f)]);
      else if (mk == 5) col = imod(ip.x, 8) == 0 ? C(0x77736c) : C(0xb3ad9f); // glissière et ses poteaux
      else if (mk == 6) col = C(0xb3ad9f);
      else if (mk == 7) col = asphalt * 1.12; // bande d'arrêt d'urgence, enrobé plus clair
      else col = asphalt;
    } else if (rtype == 2 && band(c, mask, 7.9)) {
      // Avenue : larges trottoirs jusqu'au bord de la case.
      col = C(WALK[rampIndex(4, rs, ip, f)]);
    } else if (rtype != 2 && band(c, mask, rhw + 0.5)) {
      // Autoroute et bretelle : accotement gravillonné.
      col = C(SAND[rampIndex(5, rs, ip, f)]) * 0.8;
    }
  }

  // Crue : eau boueuse sur les terres basses, bord irrégulier, rides qui avancent avec l'eau.
  float fl = floodField(g);
  if (!water && fl > 0.05) {
    float rim = 0.3 + 0.45 * grain(ip / 3) + 0.3 * max(h, 0.0);
    if (fl > rim) {
      int fi = fl - rim < 0.3 ? 2 : 1;
      int k = imod(ip.x + 2 * ip.y + int(uTime * 2.0), 23);
      if (k < 2 && imod(ip.y * 5 + int(floor(float(ip.x) / 5.0)), 7) == 0) fi = 2;
      else if (fl > 2.0 && fi == 1 && bayer(ip) < 0.25) fi = 0;
      col = C(FLOOD[fi]);
      if (fl - rim < 0.07) col = C(0x9fb8bc); // écume au bord de l'eau
    }
  }

  // Lumière du moment, puis réverbères sur les trottoirs la nuit.
  col *= uAmbient;
  if (uLights > 0.0 && onCurve && cType <= 2) {
    // Réverbères le long des courbes : un tous les 16 m de chaque côté.
    float L = cType == 1 ? 5.0 : 7.0;
    float d = length(vec2(mod(cS, 16.0) - 8.0, cA - L));
    float glow = clamp(1.0 - d / 7.5, 0.0, 1.0);
    float lv = floor(glow * glow * 3.0 + bayer(ip)) / 3.0;
    col += vec3(1.0, 0.76, 0.4) * lv * 0.32 * uLights;
    if (d < 0.7) col = mix(col, vec3(1.0, 0.94, 0.72), uLights);
  }
  if (uLights > 0.0 && inMask && !water && band(c, mask, rhw + 2.5)) {
    float L = rtype == 1 ? 5.0 : rtype == 2 ? 7.0 : 0.0;
    float d = length(c - vec2(L, L));
    float glow = clamp(1.0 - d / 7.5, 0.0, 1.0);
    float lv = floor(glow * glow * 3.0 + bayer(ip)) / 3.0;
    col += vec3(1.0, 0.76, 0.4) * lv * 0.32 * uLights;
    if (d < 0.7) col = mix(col, vec3(1.0, 0.94, 0.72), uLights);
  }

  if (uTraffic > 0.5) {
    // Tout est assombri et désaturé, sauf les routes colorées selon leur charge.
    vec3 grey = vec3(dot(col, vec3(0.3, 0.59, 0.11)));
    col = mix(col, grey, 0.7) * 0.6;
    if (onCurve && cA < roadHalf(cType) + 0.6) {
      int lv = int(texelFetch(uPreview, cTile, 0).g * 255.0 + 0.5);
      int k = lv == 0 ? 0 : lv < 48 ? 1 : lv < 96 ? 2 : lv < 128 ? 3 : lv < 192 ? 4 : 5;
      col = C(TRAFFIC[k]);
      if (cA > roadHalf(cType) - 0.4) col *= 0.55;
    } else if (inMask && band(c, mask, rhw + 0.6)) {
      int lv = int(texelFetch(uPreview, tile, 0).g * 255.0 + 0.5);
      int k = lv == 0 ? 0 : lv < 48 ? 1 : lv < 96 ? 2 : lv < 128 ? 3 : lv < 192 ? 4 : 5;
      col = C(TRAFFIC[k]);
      // Contour sombre d'un pixel au bord de la chaussée, comme le reste du style.
      if (!band(c, mask, rhw - 0.4)) col *= 0.55;
    }
  }

  if (uGrid > 0.5 && edge < 0.2) col = min(col * 1.18 + 0.02, vec3(1.0));

  int pv = int(texelFetch(uPreview, tile, 0).r * 255.0 + 0.5);
  if (pv > 0) {
    vec3 pc = C(PREVIEW[pv & 7]);
    col = edge < 0.45 ? pc : mix(col, pc, 0.3);
  }

  finalColor = vec4(col, 1.0);
}
`;
