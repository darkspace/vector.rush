#!/usr/bin/env python3
"""
generate_creatures.py
Generates the creatures of Worm Hunt rounds 2-4 in Blender 5.3 as self-contained embedded glTFs:
centipede, moth, hunter, jelly, strider and crab (matching docs/concept-art/*.jpg).

    blender -b -noaudio --python scripts/generate_creatures.py [-- moth crab ...]

Each creature is one skinned mesh with up to five materials that the client looks up by name:
  Mat_Body  painted skin and shell (vertex colors)     Mat_Metal  polished parts (vertex colors)
  Mat_Glow  pure light (vertex colors)                 Mat_Wing   membranes (UV u: root to tip)
  Mat_Ghost see-through skin that glows at its rim (vertex colors)
All bones rest axis-aligned, so Three.js can animate them with plain local rotations. The
centipede is exported as separate parts instead, because the client draws its body instanced.
UV u of everything but wings holds a part number (the strider's legs are 1-4).

Shapes use +X forward, +Y left, +Z up; `game()` turns them so the glTFs face +Z.
"""

import base64
import json
import math
import os
import random
import sys

import bmesh
import bpy
from mathutils import Euler, Vector as V, noise

pi, tau, sin, cos = math.pi, 2 * math.pi, math.sin, math.cos
BODY, METAL, GLOW, WING, GHOST = range(5)
SLOT_NAMES = ("Body", "Metal", "Glow", "Wing", "Ghost")
OUTPUT_DIR = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "assets", "meshes")


def game(p):
    return V((p[1], -p[0], p[2]))


def linear(hex_color):
    c = [int(hex_color[i:i + 2], 16) / 255 for i in (1, 3, 5)]
    return tuple(x / 12.92 if x <= 0.04045 else ((x + 0.055) / 1.055) ** 2.4 for x in c)


def mix(a, b, t):
    return tuple(x + (y - x) * t for x, y in zip(a, b))


def smooth(a, b, x):
    t = max(0.0, min(1.0, (x - a) / (b - a)))
    return t * t * (3 - 2 * t)


# -----------------------------------------------------------------------------
# 1. Paint: a material slot plus a color or a color function of the position
# -----------------------------------------------------------------------------
def skin(dark, light, scale=1.6, low=-1.0, high=1.0):
    """Mottled skin, darker toward the underside (`low` to `high` in local z)."""
    a, b = linear(dark), linear(light)

    def color(p):
        n = noise.noise(V(p) * scale) * 0.6 + noise.noise(V(p) * scale * 2.7) * 0.4
        c = mix(a, b, smooth(-0.35, 0.4, n))
        shade = 0.5 + 0.5 * smooth(low, high, p[2])
        return tuple(x * shade for x in c)

    return BODY, color


def shell(hex_color):
    return BODY, linear(hex_color)


def metal(hex_color):
    return METAL, linear(hex_color)


def glow(hex_color, strength=1.0):
    return GLOW, tuple(x * strength for x in linear(hex_color))


def ghost(hex_color, strength=1.0):
    return GHOST, tuple(x * strength for x in linear(hex_color))


def membrane(hex_color):
    return WING, linear(hex_color)


STEEL, GRAPHITE, INK = metal("#9aa7ba"), metal("#1c2230"), metal("#06080d")


# -----------------------------------------------------------------------------
# 2. One shared mesh per model that every shape is appended to
# -----------------------------------------------------------------------------
class Mesh:
    def __init__(self):
        self.verts, self.faces, self.slots, self.uvs, self.flat = [], [], [], [], []
        self.colors, self.weights = [], []


out = Mesh()
bind = {"weights": lambda p: {"Root": 1.0}, "part": 0.0}


def on(weights, part=0.0):
    """Shapes emitted from here on follow this bone (name), or this function of the position."""
    bind["weights"] = (lambda p, name=weights: {name: 1.0}) if isinstance(weights, str) else weights
    bind["part"] = part


def emit(points, polys, paint, uvs=None, xf=None, flat=False):
    slot, color = paint
    base = len(out.verts)
    for p in points:
        q = xf(V(p)) if xf else V(p)
        out.verts.append(q)
        out.colors.append(color(q) if callable(color) else color)
        out.weights.append(bind["weights"](q))
    for poly in polys:
        out.faces.append([base + i for i in poly])
        out.slots.append(slot)
        out.uvs.append([uvs[i] for i in poly] if uvs else [(bind["part"], 0.0)] * len(poly))
        out.flat.append(flat)


def catmull(points, n):
    p = [V(x) for x in points]
    q = [p[0] * 2 - p[1]] + p + [p[-1] * 2 - p[-2]]
    path = []
    for i in range(1, len(q) - 2):
        a, b, c, d = q[i - 1:i + 3]
        for k in range(n):
            t = k / n
            path.append(0.5 * ((2 * b) + (c - a) * t + (2 * a - 5 * b + 4 * c - d) * t * t + (3 * b - a - 3 * c + d) * t ** 3))
    return path + [p[-1]]


def tube(points, radius, paint, seg=10, sub=4, w=1.0, h=1.0, warp=None):
    path = catmull(points, sub)
    if isinstance(radius, (int, float)):
        fixed = radius

        def radius(u):
            return fixed
    elif not callable(radius):
        table = radius

        def radius(u):
            x = u * (len(table) - 1)
            i = min(int(x), len(table) - 2)
            f = x - i
            return table[i] + (table[i + 1] - table[i]) * f * f * (3 - 2 * f)

    pts, polys = [], []
    up = V((0, 0, 1))
    for i, p in enumerate(path):
        t = (path[min(i + 1, len(path) - 1)] - path[max(i - 1, 0)]).normalized()
        side = up.cross(t)
        side = side.normalized() if side.length > 1e-3 else V((0, 1, 0))
        n = t.cross(side).normalized()
        if abs(t.z) > 0.8:
            up = n
        u = i / (len(path) - 1)
        r = radius(u)
        for k in range(seg):
            a = tau * k / seg
            pts.append(p + (side * cos(a) * w + n * sin(a) * h) * r * (warp(u, a) if warp else 1))
    for i in range(len(path) - 1):
        for k in range(seg):
            a, b = i * seg + k, i * seg + (k + 1) % seg
            polys.append((a, b, b + seg, a + seg))
    polys.append(tuple(reversed(range(seg))))
    polys.append(tuple(range(len(pts) - seg, len(pts))))
    emit(pts, polys, paint)


def ball(loc, scale, paint, rot=None, warp=None, keep=None, thick=0.0, seg=16, rings=10):
    scale = (scale,) * 3 if isinstance(scale, (int, float)) else scale
    bm = bmesh.new()
    bmesh.ops.create_uvsphere(bm, u_segments=seg, v_segments=rings, radius=1)
    if keep:
        bmesh.ops.delete(bm, geom=[f for f in bm.faces if not keep(f.calc_center_median())], context="FACES")
    for v in bm.verts:
        c = v.co * (warp(v.co) if warp else 1)
        v.co = V((c.x * scale[0], c.y * scale[1], c.z * scale[2]))
    if thick:
        bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
        bmesh.ops.solidify(bm, geom=list(bm.faces), thickness=-thick)
    bm.verts.index_update()
    turn = rot if hasattr(rot, "to_matrix") else Euler(rot or (0, 0, 0))
    turn = turn.to_matrix()
    emit([v.co.copy() for v in bm.verts], [tuple(v.index for v in f.verts) for f in bm.faces], paint, xf=lambda p: turn @ p + V(loc))
    bm.free()


def torus(loc, major, minor, paint, axis=(0, 0, 1), seg=20, ring=6):
    turn = V(axis).to_track_quat("Z", "Y")
    pts = [
        V(((major + minor * cos(tau * j / ring)) * cos(tau * i / seg), (major + minor * cos(tau * j / ring)) * sin(tau * i / seg), minor * sin(tau * j / ring)))
        for i in range(seg) for j in range(ring)
    ]
    polys = [
        (i * ring + j, (i + 1) % seg * ring + j, (i + 1) % seg * ring + (j + 1) % ring, i * ring + (j + 1) % ring)
        for i in range(seg) for j in range(ring)
    ]
    emit(pts, polys, paint, xf=lambda p: turn @ p + V(loc))


def cyl(a, b, r1, paint, r2=None, seg=10):
    a, b = V(a), V(b)
    r2 = r1 if r2 is None else r2
    turn = (b - a).to_track_quat("Z", "Y")
    length = (b - a).length
    bevel = min(r1, r2, length * 0.5) * 0.18
    rows = [(r1 - bevel, 0), (r1, bevel), (r2, length - bevel), (r2 - bevel, length)]
    pts = [V((r * cos(tau * k / seg), r * sin(tau * k / seg), z)) for r, z in rows for k in range(seg)]
    polys = [
        (i * seg + k, i * seg + (k + 1) % seg, (i + 1) * seg + (k + 1) % seg, (i + 1) * seg + k)
        for i in range(3) for k in range(seg)
    ]
    polys += [tuple(reversed(range(seg))), tuple(range(3 * seg, 4 * seg))]
    emit(pts, polys, paint, xf=lambda p: turn @ p + a)


def hull(points, paint):
    """Convex, sharp-edged plate around the points."""
    bm = bmesh.new()
    for p in points:
        bm.verts.new(p)
    result = bmesh.ops.convex_hull(bm, input=bm.verts)
    loose = [g for g in result["geom_interior"] if isinstance(g, bmesh.types.BMVert)]
    bmesh.ops.delete(bm, geom=loose, context="VERTS")
    bmesh.ops.dissolve_limit(bm, angle_limit=0.05, verts=bm.verts, edges=bm.edges)
    bm.verts.index_update()
    emit([v.co.copy() for v in bm.verts], [tuple(v.index for v in f.verts) for f in bm.faces], paint, flat=True)
    bm.free()


def box(loc, size, paint):
    hull([V(loc) + V((x * size[0] / 2, y * size[1] / 2, z * size[2] / 2)) for x in (-1, 1) for y in (-1, 1) for z in (-1, 1)], paint)


def fin(lead, trail, paint, spar=None, spar_r=0.06, n=10, m=6, billow=0.0, scallop=0.0, ribs=3):
    """Membrane between two edges (UV u: root to tip, v: leading to trailing) with solid ribs."""
    a_path, b_path = catmull(lead, 8), catmull(trail, 8)

    def at(path, t):
        x = t * (len(path) - 1)
        i = min(int(x), len(path) - 2)
        return path[i].lerp(path[i + 1], x - i)

    def surface(t, s):
        a, b = at(a_path, t), at(b_path, t)
        nrm = (a_path[-1] - a_path[0]).cross(b - a)
        nrm = nrm.normalized() if nrm.length > 1e-5 else V((0, 0, 1))
        s *= 1 - scallop * t * abs(sin(s * pi * ribs))
        return a.lerp(b, s) + nrm * billow * sin(pi * s) * sin(pi * min(1, t * 1.1))

    cells = [(i / n, j / m) for i in range(n + 1) for j in range(m + 1)]
    polys = [
        (i * (m + 1) + j, (i + 1) * (m + 1) + j, (i + 1) * (m + 1) + j + 1, i * (m + 1) + j + 1)
        for i in range(n) for j in range(m)
    ]
    emit([surface(*c) for c in cells], polys, paint, cells)
    if spar:
        tube([at(a_path, k / 6) for k in range(7)], lambda u: spar_r * (1 - 0.75 * u), spar, 7, 2)
        for q in range(1, ribs):
            tube([surface(k / 4 * 0.96, q / ribs) for k in range(5)], lambda u: spar_r * 0.5 * (1 - 0.8 * u), spar, 5, 2)


def fur(loc, scale, paint, count, length, width, droop=(0, 0, 0), keep=None):
    rnd = random.Random(5)
    done = 0
    while done < count:
        d = V((rnd.gauss(0, 1), rnd.gauss(0, 1), rnd.gauss(0, 1))).normalized()
        if keep and not keep(d):
            continue
        done += 1
        p = V(loc) + V((d.x * scale[0], d.y * scale[1], d.z * scale[2]))
        tip = p + (d + V(droop) + V((rnd.uniform(-0.25, 0.25), rnd.uniform(-0.25, 0.25), rnd.uniform(-0.25, 0.25)))).normalized() * length * rnd.uniform(0.6, 1.2)
        s = d.orthogonal().normalized()
        t = d.cross(s)
        emit([p + (s * cos(a) + t * sin(a)) * width for a in (0, 2.1, 4.2)] + [tip], [(0, 1, 3), (1, 2, 3), (2, 0, 3)], paint)


def eye(p, direction, r, iris, white=True):
    """Glossy bionic lens eye."""
    p, d = V(p), V(direction).normalized()
    ball(p, r, INK, seg=14, rings=9)
    torus(p + d * r * 0.62, r * 0.72, r * 0.13, STEEL, d, 18, 5)
    torus(p + d * r * 0.86, r * 0.42, r * 0.10, iris, d, 18, 5)
    if white:
        ball(p + d * r * 0.80 + V((0, 0, r * 0.36)), r * 0.15, glow("#ffffff"), seg=6, rings=4)


def chain_weights(stops, axis):
    """Blends along an axis from bone to bone: stops = [(name, from, to), ...] with the first one filling the start."""

    def weights(p):
        x = p[axis] if isinstance(axis, int) else axis(p)
        w = {stops[0][0]: 1.0}
        for name, a, b in stops[1:]:
            t = smooth(min(a, b), max(a, b), x)
            t = t if b > a else 1 - t
            for k in w:
                w[k] *= 1 - t
            w[name] = t
        return w

    return weights


# -----------------------------------------------------------------------------
# 3. Creatures (each returns its bones: name -> (pivot, parent), or None for separate parts)
# -----------------------------------------------------------------------------
def build_centipede(part):
    """One of its parts: Seg (one body ring along X), Leg and Shin (along Y), Head, Jaw, Feeler, Stump."""
    flesh = skin("#5b1f2c", "#b4483f", 2.2, -0.9, 0.5)
    plate = BODY, lambda p: mix(linear("#2a2f3f"), linear("#5b6480"), smooth(0.2, 1.0, p[2]))
    amber = glow("#ff8a1e")
    if part == "Seg":
        ball((0, 0, 0), (1.05, 1.0, 0.72), flesh, seg=16, rings=8)
        ball((0, 0, 0.05), (1.02, 1.18, 0.94), plate, rot=(0, -0.13, 0), keep=lambda c: c.z > 0.28, thick=0.09, seg=18, rings=12)
        ball((0, 0, 0.13), (0.46, 0.34, 1.03), amber, rot=(0, -0.13, 0), keep=lambda c: c.z > 0.6, seg=12, rings=8)
        torus((-0.82, 0, 0), 0.80, 0.08, GRAPHITE, (1, 0, 0), 16, 5)
        for s in (1, -1):
            ball((0, s * 1.10, 0.42), (0.30, 0.13, 0.15), amber, seg=8, rings=5)
            tube([(-0.80, s * 0.84, 0.22), (0, s * 1.13, 0.24), (0.80, s * 0.84, 0.22)], 0.055, glow("#ff6a12"), 5, 3)  # Lit hem of the shell
            ball((0, s * 0.92, -0.18), 0.27, STEEL, seg=10, rings=6)
    elif part == "Leg":
        tube([(0, 0, 0), (0, 0.55, 0.5), (0, 1.05, 0.62)], [0.23, 0.20, 0.13], flesh, 8, 3)
        ball((0, 1.05, 0.62), 0.17, STEEL, seg=8, rings=6)
    elif part == "Shin":
        cyl((0, 0, 0), (0, 0.34, -0.42), 0.11, STEEL, 0.10, 7)
        tube([(0, 0.32, -0.40), (0, 0.72, -0.85), (0, 0.98, -1.48)], [0.11, 0.08, 0.015], STEEL, 6, 3)
    elif part == "Head":
        ball((0.55, 0, 0.1), (1.25, 1.12, 0.80), flesh, seg=18, rings=10)
        ball((0.5, 0, 0.16), (1.35, 1.22, 0.92), plate, rot=(0, 0.16, 0), keep=lambda c: c.z > 0.22 and c.x > -0.75, thick=0.1, seg=20, rings=12)
        for s in (1, -1):
            for x, y, z, r in [(1.45, 0.52, 0.42, 0.24), (1.18, 0.82, 0.45, 0.19), (1.66, 0.22, 0.36, 0.15)]:
                ball((x, s * y, z), r, INK, seg=10, rings=7)
                ball((x + 0.10, s * (y + 0.03), z + 0.03), r * 0.80, amber, seg=10, rings=7)
    elif part == "Jaw":  # Left one; pivot at its hinge
        tube([(0, 0, 0), (0.75, 0.36, -0.06), (1.40, 0.04, -0.04), (1.60, -0.46, -0.02)], [0.26, 0.24, 0.15, 0.02], STEEL, 9, 4)
        ball((0, 0, 0), 0.30, GRAPHITE, seg=10, rings=7)
    elif part == "Feeler":
        tube([(0, 0, 0), (1.1, 0.6, 1.08), (2.3, 1.35, 1.13), (3.3, 1.75, 0.53)], [0.10, 0.07, 0.05, 0.025], flesh, 6, 4)
        ball((3.3, 1.75, 0.53), 0.11, amber, seg=8, rings=5)
    elif part == "Stump":  # Facing +X
        torus((0, 0, 0), 0.72, 0.13, glow("#ffd9a0"), (1, 0, 0), 18, 6)
        ball((-0.08, 0, 0), (0.28, 0.64, 0.56), glow("#ff5a1e"), seg=12, rings=8)


CENTIPEDE_PARTS = ("Seg", "Leg", "Shin", "Head", "Jaw", "Feeler", "Stump")


def build_moth():
    bones = {
        "Root": ((0, 0, 0), None),
        "Head": ((0.95, 0, 0.1), "Root"),
        "Tail1": ((-0.35, 0, -0.05), "Root"),
        "Tail2": ((-1.55, 0, -0.35), "Tail1"),
    }
    for side, s in (("L", 1), ("R", -1)):
        bones[f"Feeler{side}"] = ((1.35, s * 0.14, 0.52), "Head")
        bones[f"Eye{side}"] = ((1.42, s * 0.36, 0.20), "Head")
        bones[f"Wing{side}"] = ((0.35, s * 0.62, 0.30), "Root")
        bones[f"WingTip{side}"] = ((0.6, s * 2.5, 0.75), f"Wing{side}")
        bones[f"Hind{side}"] = ((-0.35, s * 0.52, 0.12), "Root")
        bones[f"Legs{side}"] = ((0.3, s * 0.4, -0.5), "Root")
    body = skin("#6a5a86", "#d8c7ea", 1.8, -0.8, 0.5)
    fluff, gold, pink = shell("#f3e6ff"), glow("#ffd23c"), glow("#ff5ab0")
    on("Root")
    ball((0.3, 0, 0), (0.85, 0.72, 0.72), body)
    fur((0.3, 0, 0), (0.80, 0.70, 0.70), fluff, 330, 0.46, 0.055, droop=(-0.5, 0, 0))
    on(chain_weights([("Root", 0, 0), ("Tail1", -0.2, -0.8), ("Tail2", -1.2, -2.0)], 0))
    tube([(-0.3, 0, -0.05), (-1.1, 0, -0.2), (-2.0, 0, -0.5), (-2.8, 0, -0.95)], [0.5, 0.56, 0.42, 0.08], body, 14, 7, warp=lambda u, a: 1 + 0.05 * sin(u * 42))
    for k in range(5):
        torus((-0.7 - k * 0.42, 0, -0.10 - 0.09 * k - 0.02 * k * k), 0.55 - 0.06 * k - 0.01 * k * k, 0.05, gold if k % 2 else STEEL, (1, 0, 0.28 + 0.05 * k), 18, 5)
    on("Head")
    ball((1.22, 0, 0.12), (0.50, 0.48, 0.46), body)
    fur((1.1, 0, 0.14), (0.46, 0.46, 0.46), fluff, 110, 0.26, 0.045, keep=lambda d: d.x < 0.3)
    tube([(1.6, 0, -0.05), (2.05, 0, -0.35), (2.45, 0, -0.95), (2.95, 0, -1.25)], [0.09, 0.07, 0.06, 0.11], STEEL, 7, 4)
    torus((2.98, 0, -1.27), 0.13, 0.045, gold, (0.8, 0, -0.5), 12, 5)
    for side, s in (("L", 1), ("R", -1)):
        on(f"Eye{side}")
        eye((1.42, s * 0.36, 0.20), (0.62, s * 0.75, 0.12), 0.32, pink)
        on(f"Feeler{side}")
        path = [(1.35, s * 0.14, 0.52), (1.9, s * 0.55, 1.20), (2.35, s * 1.15, 1.55), (2.5, s * 1.8, 1.5)]
        tube(path, [0.055, 0.045, 0.035, 0.015], STEEL, 5, 4)
        points = catmull(path, 4)
        for i, q in enumerate(points[2:-1]):
            size = 0.44 * sin(pi * (i + 2) / len(points))
            for e in (1, -1):
                tip = q + V((0.25 * e * size + 0.1, -0.55 * s * e * size, 0.9 * size * e * 0.6))
                emit([q + V((0, 0, 0.04)), q - V((0, 0, 0.04)), q + V((0.05, 0, 0)), tip], [(0, 1, 3), (1, 2, 3), (2, 0, 3)], gold)
        z = 0.35  # Rest pose of the wings, nearly flat
        on(chain_weights([(f"Wing{side}", 0, 0), (f"WingTip{side}", 1.8, 3.2)], lambda p, s=s: p[1] * s))
        fin([(0.65, s * 0.55, 0.35), (1.35, s * 1.7, 0.35 + z), (1.5, s * 3.0, 0.4 + z * 2.0), (0.9, s * 4.3, 0.5 + z * 3.0)],
            [(-0.05, s * 0.55, 0.25), (-0.6, s * 1.7, 0.2 + z * 0.9), (-0.95, s * 3.0, 0.2 + z * 1.8), (-0.35, s * 4.1, 0.4 + z * 2.8)],
            membrane("#ffd23c"), STEEL, 0.085, n=14, m=12, billow=0.18, scallop=0.10, ribs=6)
        spots = [((0.35, s * 2.75, 0.42 + z * 1.88), 0.46, pink)]
        for c, r, col in spots:
            torus(V(c) + V((0, 0, 0.12)), r, 0.05, glow("#ffffff"), (0, -s * z * 0.62, 1), 18, 5)
            torus(V(c) + V((0, 0, 0.12)), r * 0.55, 0.07, col, (0, -s * z * 0.62, 1), 14, 5)
        on(f"Hind{side}")
        fin([(-0.05, s * 0.5, 0.15), (-0.55, s * 1.6, 0.15 + z * 0.5), (-1.1, s * 2.6, 0.1 + z), (-2.0, s * 3.2, z * 1.3)],
            [(-0.55, s * 0.4, 0.05), (-1.3, s * 1.0, z * 0.25), (-2.2, s * 1.6, -0.1 + z * 0.55), (-2.7, s * 2.5, -0.1 + z * 0.9)],
            membrane("#ff5ab0"), STEEL, 0.065, n=12, m=10, billow=0.12, scallop=0.12, ribs=5)
        torus((-1.35, s * 1.85, 0.16 + z * 0.72), 0.32, 0.045, glow("#ffffff"), (0, -s * z * 0.62, 1), 16, 5)
        torus((-1.35, s * 1.85, 0.16 + z * 0.72), 0.17, 0.06, gold, (0, -s * z * 0.62, 1), 12, 5)
        on("Root")
        torus((0.35, s * 0.68, 0.3), 0.24, 0.07, STEEL, (0, s, 0.5), 16, 5)
        on(f"Legs{side}")
        for x in (0.7, 0.3, -0.1):
            tube([(x, s * 0.4, -0.5), (x + 0.25, s * 0.85, -0.75), (x + 0.35, s * 0.75, -1.35), (x + 0.6, s * 0.7, -1.55)], [0.07, 0.055, 0.04, 0.015], shell("#4b4460"), 5, 3)
    return bones


def build_hunter():
    bones = {
        "Root": ((0, 0, 0), None),
        "Head": ((1.5, 0, 0.3), "Root"),
        "Jaw": ((1.5, 0, -0.35), "Head"),
        "Tail1": ((-3.0, 0, 0.2), "Root"),
        "Tail2": ((-4.9, 0, 0.35), "Tail1"),
    }
    for side, s in (("L", 1), ("R", -1)):
        bones[f"Wing{side}"] = ((0.35, s * 1.45, 0.35), "Root")
        bones[f"Arm{side}"] = ((1.0, s * 0.72, -0.35), "Root")
        bones[f"Fore{side}"] = ((1.55, s * 1.35, -1.05), f"Arm{side}")
        bones[f"Flame{side}"] = ((-3.75, s * 0.72, 0.35), "Root")
        for k in range(3):
            a = k * 2.1
            bones[f"Claw{side}{k}"] = ((2.8, s * 1.15 + 0.12 * cos(a), -1.25 + 0.12 * sin(a)), f"Fore{side}")
    black = METAL, linear("#4a5264")
    gun = metal("#8d97a8")
    red = glow("#ff1f2e")
    cable = skin("#2a0a10", "#6a1a22", 2.0, -0.7, 0.5)
    on("Head")
    hull([(4.1, 0, -0.10), (3.6, 0.35, 0.05), (3.6, -0.35, 0.05), (1.6, 0.95, 0.45), (1.6, -0.95, 0.45), (1.3, 0.55, 1.02), (1.3, -0.55, 1.02), (1.5, 0.8, -0.15), (1.5, -0.8, -0.15), (3.3, 0.25, -0.32), (3.3, -0.25, -0.32)], black)
    on("Jaw")
    hull([(3.55, 0.28, -0.42), (3.5, -0.28, -0.42), (1.5, 0.72, -0.32), (1.5, -0.72, -0.32), (1.5, 0.6, -0.85), (1.5, -0.6, -0.85), (3.0, 0.25, -0.68), (3.0, -0.25, -0.68)], gun)
    on("Root")
    tube([(1.6, 0, 0.1), (0.4, 0, 0), (-1.4, 0, 0.05), (-3.0, 0, 0.15)], [0.62, 0.66, 0.60, 0.30], cable, 18, 5, warp=lambda u, a: 1 + 0.10 * sin(a * 9))
    for x, w, h, l in [(0.75, 1.05, 0.95, 1.15), (-0.45, 1.15, 1.0, 1.1), (-1.6, 0.92, 0.82, 1.05), (-2.65, 0.62, 0.60, 1.0)]:
        hull([(x + l * 0.5, y * w * 0.75, 0.35) for y in (1, -1)] + [(x + l * 0.5, y * w * 0.35, h * 0.88) for y in (1, -1)]
             + [(x - l * 0.55, y * w * 0.95, 0.42) for y in (1, -1)] + [(x - l * 0.62, y * w * 0.30, h * 1.22) for y in (1, -1)]
             + [(x - 0.1, y * w, -0.15) for y in (1, -1)], black)
        hull([(x + 0.12, -0.07, h), (x + 0.12, 0.07, h), (x - l * 0.5, -0.07, h * 1.17), (x - l * 0.5, 0.07, h * 1.17), (x - l * 0.55, 0, h * 1.55), (x - 0.1, 0, h)], gun)
        for s in (1, -1):
            box((x - 0.05, s * w * 0.95, 0.13), (l * 0.62, 0.12, 0.11), red)
    for side, s in (("L", 1), ("R", -1)):
        on("Head")
        hull([(3.30, s * 0.42, 0.16), (3.28, s * 0.35, 0.24), (2.05, s * 0.89, 0.50), (2.05, s * 0.78, 0.66), (3.28, s * 0.42, 0.11), (2.05, s * 0.96, 0.42)], red)
        hull([(1.7, s * 0.7, 1.0), (1.5, s * 0.95, 0.6), (-0.7, s * 1.5, 2.15), (0.3, s * 0.75, 0.95), (0.4, s * 0.95, 0.75)], black)
        on("Jaw")
        for k in range(5):
            cyl((3.3 - k * 0.32, s * (0.27 + k * 0.07), -0.26), (3.3 - k * 0.32, s * (0.27 + k * 0.07), -0.56), 0.055, STEEL, 0.012, 5)
        on("Root")
        cyl((0.5, s * 0.7, 0.1), (0.35, s * 1.55, 0.35), 0.26, gun)
        torus((0.35, s * 1.55, 0.35), 0.27, 0.06, red, (0, s, 0.3), 16, 5)
        on(f"Wing{side}")
        hull([(1.35, s * 1.35, 0.42), (0, s * 1.25, 0.52), (-0.4, s * 1.3, 0.35), (0.3, s * 3.2, 1.0), (-1.7, s * 4.7, 1.55), (-1.15, s * 2.8, 0.80), (0.5, s * 2.0, 0.42)], black)
        hull([(1.42, s * 1.36, 0.48), (1.33, s * 1.36, 0.38), (0.38, s * 3.24, 1.06), (-1.72, s * 4.80, 1.60), (0.29, s * 3.18, 0.95), (-1.64, s * 4.66, 1.50)], red)
        on("Root")
        hull([(-1.2, s * 1.0, 0), (-2.0, s * 0.9, 0.1), (-1.4, s * 1.9, -0.6), (-3.0, s * 2.7, -1.25), (-2.1, s * 1.6, -0.45)], black)
        hull([(-1.15, s * 1.05, 0.03), (-1.12, s * 1.05, -0.05), (-1.34, s * 1.95, -0.57), (-3.03, s * 2.78, -1.25), (-1.38, s * 1.93, -0.68)], red)
        on(f"Arm{side}")
        cyl((1.0, s * 0.72, -0.35), (1.55, s * 1.35, -1.05), 0.17, gun)
        cyl((1.2, s * 0.55, -0.45), (1.75, s * 1.05, -0.95), 0.06, STEEL, seg=6)
        ball((1.55, s * 1.35, -1.05), 0.24, STEEL, seg=10, rings=7)
        on(f"Fore{side}")
        cyl((1.55, s * 1.35, -1.05), (2.75, s * 1.15, -1.25), 0.14, black)
        torus((2.75, s * 1.15, -1.25), 0.20, 0.055, red, (1, 0, 0), 14, 5)
        for k in range(3):
            a = k * 2.1
            c, o = V((2.8, s * 1.15, -1.25)), V((0, cos(a), sin(a)))
            on(f"Claw{side}{k}")
            tube([c + o * 0.12, c + o * 0.42 + V((0.4, 0, 0)), c + o * 0.40 + V((0.8, 0, 0)), c + o * 0.08 + V((1.12, 0, 0))], [0.10, 0.09, 0.06, 0.008], STEEL, 6, 3)
        on("Root")
        cyl((-2.2, s * 0.62, 0.25), (-3.7, s * 0.72, 0.35), 0.36, gun, 0.27, 12)
        torus((-3.72, s * 0.72, 0.35), 0.27, 0.07, STEEL, (-1, 0, 0.06), 16, 5)
        on(f"Flame{side}")
        ball((-3.72, s * 0.72, 0.35), (0.2, 0.23, 0.23), glow("#ff7a4a"), seg=10, rings=6)
        tube([(-3.75, s * 0.72, 0.35), (-4.6, s * 0.74, 0.38), (-5.6, s * 0.76, 0.42)], [0.22, 0.17, 0.01], ghost("#ff3a2e"), 9, 3)
    on(chain_weights([("Root", 0, 0), ("Tail1", -2.8, -3.4), ("Tail2", -4.6, -5.1)], 0))
    tube([(-3.0, 0, 0.2), (-4.2, 0, 0.5), (-5.2, 0, 0.3)], [0.22, 0.16, 0.10], cable, 9, 7, warp=lambda u, a: 1 + 0.12 * sin(u * 50))
    on("Tail2")
    hull([(-5.0, 0, 0.42), (-5.1, 0, 0.12), (-7.0, 0, 0.55), (-5.9, 0.38, 0.32), (-5.9, -0.38, 0.32), (-5.9, 0, 0.6)], black)
    return bones


JELLY_TENTACLES, JELLY_RIBBONS = 10, 4


def build_jelly():
    bones = {"Root": ((0, 0, 0), None), "Bell": ((0, 0, 1.0), "Root"), "Core": ((0, 0, 0.95), "Root")}
    r_bell, h_bell = 3.0, 2.5
    violet, cyan = "#c65cff", "#4ff0ff"
    n_seg, n_ring = 36, 12

    def bell(scale, paint, wave):
        pts = []
        for i in range(n_ring + 1):
            u = i / n_ring
            th = u * pi * 0.58
            r = sin(th) * (1 + 0.06 * smooth(0.8, 1, u))
            for k in range(n_seg):
                a = tau * k / n_seg
                f = r * r_bell * scale * (1 + wave * 0.55 * u * u * cos(a * 12))
                pts.append((f * cos(a), f * sin(a), cos(th) * h_bell * scale - 0.25 * smooth(0.75, 1, u) * (0.5 + 0.5 * cos(a * 12))))
        polys = [
            (i * n_seg + k, (i + 1) * n_seg + k, (i + 1) * n_seg + (k + 1) % n_seg, i * n_seg + (k + 1) % n_seg)
            for i in range(n_ring) for k in range(n_seg)
        ]
        emit(pts, polys, paint)

    on("Bell")
    bell(1.0, ghost(violet, 0.75), 0.10)
    bell(0.80, ghost(cyan, 0.30), 0.05)
    for k in range(12):
        a = tau * k / 12
        path = [(sin(u * pi * 0.58) * r_bell * 1.01 * cos(a) * (1 + 0.055 * u * u), sin(u * pi * 0.58) * r_bell * 1.01 * sin(a) * (1 + 0.055 * u * u), cos(u * pi * 0.58) * h_bell * 1.01) for u in (0.12, 0.3, 0.5, 0.7, 0.9)]
        tube(path, [0.05, 0.07, 0.07, 0.06, 0.05], STEEL if k % 2 else glow(violet), 5, 3)
        ball((r_bell * 1.10 * cos(a), r_bell * 1.10 * sin(a), -0.62), 0.14, glow(cyan), seg=7, rings=5)
    ball((0, 0, h_bell), (0.62, 0.62, 0.28), GRAPHITE, seg=16, rings=8)
    torus((0, 0, h_bell * 1.02), 0.60, 0.08, STEEL, seg=20, ring=5)
    torus((0, 0, h_bell * 1.09), 0.36, 0.07, glow(cyan), seg=16, ring=5)
    on("Core")
    ball((0, 0, 0.95), (0.62, 0.62, 0.72), glow("#ffb8f0"), seg=14, rings=9)
    torus((0, 0, 0.95), 0.95, 0.07, STEEL, (0.2, 0.1, 1), 22, 5)
    torus((0, 0, 0.95), 1.15, 0.05, glow(cyan), (-0.3, 0.2, 1), 22, 5)
    for k in range(5):
        a = tau * k / 5
        ball((1.2 * cos(a), 1.2 * sin(a), 0.55), (0.42, 0.42, 0.30), ghost("#ff9be8"), seg=10, rings=7)

    rnd = random.Random(1)
    for k in range(JELLY_TENTACLES):
        a = tau * k / JELLY_TENTACLES + 0.1
        x, y = r_bell * 0.95 * cos(a), r_bell * 0.95 * sin(a)
        length = rnd.uniform(3.4, 5.2)
        names = [f"T{k}_{j}" for j in range(3)]
        for j, name in enumerate(names):
            bones[name] = ((x, y, -0.4 - length * j / 3), names[j - 1] if j else "Bell")
        on(chain_weights([(names[0], 0, 0), (names[1], -0.4 - length * 0.22, -0.4 - length * 0.44), (names[2], -0.4 - length * 0.55, -0.4 - length * 0.78)], 2))
        path = [(x + 0.16 * sin(j * 1.3 + k), y + 0.16 * cos(j * 1.1 + k), -0.4 - length * j / 6) for j in range(7)]
        tube(path, [0.085, 0.075, 0.07, 0.06, 0.05, 0.035, 0.015], glow(cyan if k % 2 else violet, 0.55), 5, 2)
        for j in (2, 4, 6):
            ball(path[j], 0.11, glow(cyan if k % 2 else violet), seg=6, rings=5)
    for k in range(JELLY_RIBBONS):
        a = tau * k / JELLY_RIBBONS
        names = [f"R{k}_{j}" for j in range(2)]
        bones[names[0]] = ((0.45 * cos(a), 0.45 * sin(a), 0.3), "Root")
        bones[names[1]] = ((0.45 * cos(a), 0.45 * sin(a), -1.6), names[0])
        on(chain_weights([(names[0], 0, 0), (names[1], -1.0, -2.2)], 2))
        inner = [(0.45 * cos(a) + 0.15 * sin(j + k), 0.45 * sin(a) + 0.15 * cos(j * 1.2 + k), 0.3 - j * 0.8) for j in range(6)]
        outer = [(px + 0.6 * cos(a + 0.5 * sin(j * 2.2)) * (1 - j * 0.13), py + 0.6 * sin(a + 0.5 * sin(j * 2.2)) * (1 - j * 0.13), pz - 0.1) for j, (px, py, pz) in enumerate(inner)]
        fin(inner, outer, membrane("#ffa8ee"), n=12, m=3)
    return bones


STRIDER_LEGS = [(1, 1), (1, -1), (-1, 1), (-1, -1)]  # Front left, front right, rear left, rear right


def build_strider():
    hb = 14.0
    bones = {
        "Root": ((0, 0, 0), None),
        "Body": ((0, 0, hb), "Root"),
        "Head": ((5.6, 0, hb + 0.3), "Body"),
        "Jaw": ((6.4, 0, hb - 0.75), "Head"),
        "Tail1": ((-3.8, 0, hb), "Body"),
        "Tail2": ((-6.4, 0.1, hb - 0.8), "Tail1"),
        "Tail3": ((-8.2, 0.6, hb - 2.5), "Tail2"),
    }
    hide = skin("#4d6670", "#a9bdb4", 0.55, hb - 2.6, hb + 1.5)
    sinew = skin("#7a4450", "#c98278", 0.9, 2, 14)
    armor, plate, green = metal("#2a303c"), shell("#a9b5c0"), glow("#35ffb0")
    on("Body")
    ball((0, 0, hb), (4.7, 3.5, 2.7), hide, warp=lambda c: 1 + 0.05 * sin(c.x * 7) * max(0, -c.z) + 0.06 * noise.noise(c * 2.2), seg=36, rings=22)
    for i in range(5):
        x, r = 2.6 - i * 1.45, [2.85, 3.35, 3.55, 3.3, 2.55][i]
        ball((x, 0, hb + 0.05), (1.15, r * 1.08, r * 0.86), plate if i % 2 == 0 else armor, rot=(0, -0.18, 0), keep=lambda c: c.z > 0.38, thick=0.16, seg=24, rings=14)
        ball((x - 0.3, 0, hb + r * 0.93), (0.46, 0.26, 0.18), green, seg=10, rings=6)
    # Glowing veins over the belly and flanks
    for s in (1, -1):
        for x0, bend in [(2.6, 0.5), (0.9, -0.4), (-0.9, 0.5), (-2.6, -0.3)]:
            path = []
            for j in range(6):
                a = 0.15 - j * 0.33
                x = x0 + bend * sin(j * 1.3)
                k = math.sqrt(max(0.05, 1 - (x / 4.7) ** 2))
                path.append((x, s * 3.5 * 1.015 * k * cos(a), hb + 2.7 * 1.015 * k * sin(a)))
            tube(path, [0.10, 0.09, 0.08, 0.06, 0.05, 0.02], green, 5, 3)
    on(chain_weights([("Body", 0, 0), ("Head", 4.2, 6.2)], 0))
    tube([(3.4, 0, hb - 0.1), (5.0, 0, hb + 0.5), (6.3, 0, hb + 0.1)], [1.8, 1.25, 1.2], sinew, 18, 7, warp=lambda u, a: 1 + 0.05 * sin(u * 45))
    on("Head")
    ball((7.2, 0, hb - 0.1), (1.9, 1.45, 1.25), hide, seg=24, rings=14)
    ball((7.25, 0, hb), (2.0, 1.58, 1.38), plate, rot=(0, 0.12, 0), keep=lambda c: c.z > 0.12 and c.x > -0.8, thick=0.12, seg=24, rings=16)
    eye((8.45, 0, hb + 0.05), (1, 0, -0.12), 0.74, green)
    for s in (1, -1):
        eye((8.0, s * 0.98, hb + 0.12), (0.7, s * 0.8, 0), 0.34, green)
        tube([(6.4, s * 0.8, hb + 0.9), (5.6, s * 1.6, hb + 2.3), (4.4, s * 2.2, hb + 3.1)], [0.28, 0.18, 0.02], plate, 8, 5)
    on("Jaw")
    hull([(8.9, 0.45, hb - 0.75), (8.9, -0.45, hb - 0.75), (6.4, 0.95, hb - 0.7), (6.4, -0.95, hb - 0.7), (6.4, 0.7, hb - 1.45), (6.4, -0.7, hb - 1.45), (8.3, 0.3, hb - 1.25), (8.3, -0.3, hb - 1.25)], armor)
    on(chain_weights([("Body", 0, 0), ("Tail1", -3.4, -4.6), ("Tail2", -5.6, -7.0), ("Tail3", -7.6, -8.6)], 0))
    tube([(-3.8, 0, hb), (-6.0, 0, hb - 0.4), (-8.0, 0.6, hb - 2.2), (-9.4, 1.4, hb - 4.6)], [1.0, 0.6, 0.36, 0.05], sinew, 12, 8, warp=lambda u, a: 1 + 0.08 * sin(u * 60))
    for i, (sx, sy) in enumerate(STRIDER_LEGS):
        hip = V((sx * 2.5, sy * 2.2, hb - 0.4))
        knee = V((sx * 6.6, sy * 6.0, hb + 4.6))
        ankle = V((sx * 5.0, sy * 5.0, 3.2))
        foot = V((sx * 5.0, sy * 5.0, 0))
        bones[f"Hip{i}"] = (tuple(hip), "Root")
        bones[f"Knee{i}"] = (tuple(knee), "Root")
        bones[f"Foot{i}"] = (tuple(foot), "Root")
        on("Body")
        ball(hip, 1.15, armor, seg=16, rings=10)
        on(f"Hip{i}", i + 1)
        torus(hip + V((sx * 0.5, sy * 0.5, 0.35)), 0.95, 0.16, STEEL, (sx, sy, 0.9), 22, 6)
        torus(hip + V((sx * 0.75, sy * 0.75, 0.55)), 0.72, 0.12, green, (sx, sy, 0.9), 20, 6)
        tube([hip, hip.lerp(knee, 0.45) + V((0, 0, 0.7)), knee], [1.15, 1.30, 0.70], sinew, 16, 6, warp=lambda u, a: 1 + 0.07 * sin(a * 8))
        along = (knee - hip).normalized()
        ball(hip.lerp(knee, 0.5) + V((0, 0, 0.55)), (2.5, 1.35, 1.3), plate, rot=along.to_track_quat("X", "Z"), keep=lambda c: c.z > 0.15, thick=0.12, seg=20, rings=12)
        ball(knee, 1.05, armor, seg=16, rings=10)
        on(f"Knee{i}", i + 1)
        torus(knee, 1.0, 0.18, STEEL, (-sx, sy, 0), 22, 6)
        torus(knee + V((-sx * 0.35, sy * 0.35, 0)), 0.5, 0.10, green, (-sx, sy, 0), 18, 5)
        hull([knee + V(p) for p in [(sx * 0.5, sy * 0.5, -0.5), (sx * 0.2, sy * 0.2, 0.9), (sx * 1.1, sy * 1.1, 1.9), (sx * 0.9, sy * 0.4, 0.1), (sx * 0.4, sy * 0.9, 0.1)]], plate)
        cyl(knee, knee.lerp(ankle, 0.5), 0.72, plate, 0.58, 14)
        cyl(knee.lerp(ankle, 0.42), ankle, 0.42, STEEL, seg=12)
        tube([knee + V((-sx * 0.5, -sy * 0.5, -0.2)), knee.lerp(ankle, 0.4) + V((-sx * 0.75, -sy * 0.75, 0)), ankle + V((-sx * 0.2, -sy * 0.2, 0.4))], [0.26, 0.38, 0.2], sinew, 9, 5)
        for q in (0.12, 0.3):
            torus(knee.lerp(ankle, q), 0.76, 0.10, green, ankle - knee, 20, 5)
        ball(ankle, 0.55, armor, seg=12, rings=8)
        on(f"Foot{i}", i + 1)
        cyl(ankle, foot + V((0, 0, 0.55)), 0.36, armor, 0.52, 12)
        cyl(foot, foot + V((0, 0, 0.5)), 1.25, armor, 0.85, 18)
        torus(foot + V((0, 0, 0.28)), 1.18, 0.14, green, seg=24, ring=6)
        for a in range(4):
            q = a * pi / 2 + pi / 4
            hull([foot + V((cos(q + e) * r, sin(q + e) * r, z)) for e, r, z in ((0.35, 0.9, 0.05), (-0.35, 0.9, 0.05), (0, 2.0, 0.02), (0, 1.0, 0.55))], plate)
    return bones


def build_crab():
    bones = {
        "Root": ((0, 0, 0), None),
        "Body": ((0, 0, 1.7), "Root"),
        "Shield": ((0, 0, 1.6), "Root"),
    }
    blue, hot = glow("#3fb4ff"), glow("#ff6a2a")
    hide = skin("#1d4a52", "#4f9a8c", 1.4, 0.6, 2.6)
    belly, plate = skin("#8a5a4e", "#d79a78", 1.4, 0.4, 2.0), shell("#b4bdca")
    on("Body")
    ball((0, 0, 2.0), (2.2, 3.0, 1.1), hide, warp=lambda c: 1 + 0.07 * noise.noise(c * 3) + 0.05 * abs(sin(c.y * 6)) * max(0, c.x), seg=28, rings=16)
    ball((0.1, 0, 1.7), (2.0, 2.7, 0.95), belly, seg=22, rings=12)
    for y in (-1.75, 0, 1.75):
        ball((-0.15, y, 2.08), (2.05 - 0.25 * abs(y), 1.02, 1.22 - 0.12 * abs(y)), plate if y else GRAPHITE, rot=(-0.13 * y, -0.08, 0), keep=lambda c: c.z > 0.42 and c.x > -0.82, thick=0.11, seg=20, rings=14)
    for y in (-0.88, 0.88):
        tube([(1.4, y, 2.75), (0.2, y, 3.15), (-1.2, y, 2.85)], [0.06, 0.08, 0.06], blue, 6, 5)
    for i in range(7):
        a = -1.05 + i * 0.35
        hull([(1.95 * cos(a) + 0.05, 2.85 * sin(a) - 0.18, 2.1), (1.95 * cos(a) + 0.05, 2.85 * sin(a) + 0.18, 2.1), (2.75 * cos(a), 3.6 * sin(a), 2.42), (1.95 * cos(a), 2.85 * sin(a), 2.4)], plate)
    # The weak spot
    cyl((-1.7, 0, 1.95), (-2.36, 0, 2.03), 0.86, GRAPHITE, 0.78, 20)
    torus((-2.36, 0, 2.03), 0.72, 0.15, STEEL, (-1, 0, 0.12), 22, 6)
    ball((-2.32, 0, 2.02), (0.30, 0.62, 0.62), hot, seg=16, rings=10)
    for side, s in (("L", 1), ("R", -1)):
        on("Body")
        cyl((-1.5, s * 1.25, 1.9), (-2.16, s * 1.42, 1.97), 0.42, GRAPHITE, 0.38, 14)
        torus((-2.16, s * 1.42, 1.97), 0.34, 0.08, STEEL, (-1, s * 0.25, 0.12), 16, 5)
        ball((-2.13, s * 1.41, 1.97), (0.17, 0.30, 0.30), hot, seg=10, rings=7)
        bones[f"Eye{side}"] = ((1.6, s * 0.5, 2.4), "Body")
        on(f"Eye{side}")
        tube([(1.6, s * 0.5, 2.4), (2.0, s * 0.6, 3.0), (2.25, s * 0.65, 3.45)], [0.16, 0.12, 0.13], hide, 8, 4)
        eye((2.3, s * 0.66, 3.62), (1, s * 0.15, -0.05), 0.32, blue)
        for j, (x0, ang, rr) in enumerate([(0.75, 0.35, 1), (-0.15, 0, 1.06), (-1.0, -0.42, 1)]):
            hip = V((x0, s * 2.3, 1.65))
            d = V((sin(ang), s * cos(ang), 0))
            knee = hip + d * 2.0 * rr + V((0, 0, 1.55))
            foot = V((*(hip + d * 3.75 * rr).xy, 0))
            ankle = knee.lerp(foot, 0.62) + d * 0.12
            bones[f"Hip{side}{j}"] = (tuple(hip), "Root")
            bones[f"Knee{side}{j}"] = (tuple(knee), "Root")
            on(f"Hip{side}{j}")
            tube([hip, hip.lerp(knee, 0.5) + V((0, 0, 0.28)), knee], [0.42, 0.40, 0.26], hide, 9, 4)
            tube([hip + V((0, 0, 0.36)), hip.lerp(knee, 0.5) + V((0, 0, 0.66)), knee + V((0, 0, 0.24))], [0.03, 0.06, 0.03], blue, 5, 4)
            ball(knee, 0.32, GRAPHITE, seg=10, rings=7)
            on(f"Knee{side}{j}")
            torus(knee, 0.30, 0.07, blue, (d.y, -d.x, 0), 14, 5)
            cyl(knee, ankle, 0.24, plate, 0.19, 8)
            cyl(knee.lerp(ankle, 0.05) - d * 0.28, ankle - d * 0.16, 0.07, STEEL, seg=5)
            ball(ankle, 0.21, GRAPHITE, seg=8, rings=6)
            cyl(ankle, foot, 0.17, STEEL, 0.02, 7)
        a0, a1, a2 = V((1.4, s * 2.2, 1.8)), V((2.7, s * 3.5, 2.6)), V((4.0, s * 2.9, 2.1))
        bones[f"Arm{side}"] = (tuple(a0), "Body")
        bones[f"Claw{side}"] = (tuple(a1), f"Arm{side}")
        bones[f"Finger{side}"] = (tuple(a2 + V((1.0, -s * 0.3, -0.1))), f"Claw{side}")
        on(f"Arm{side}")
        tube([a0, a0.lerp(a1, 0.5) + V((0, 0, 0.25)), a1], [0.44, 0.46, 0.36], hide, 10, 4)
        ball(a1, 0.42, GRAPHITE, seg=12, rings=8)
        torus(a1, 0.40, 0.08, blue, seg=16, ring=5)
        on(f"Claw{side}")
        tube([a1, a1.lerp(a2, 0.5), a2], [0.32, 0.42, 0.46], hide, 10, 4)
        ball(a2 + V((0.35, 0, 0)), (1.05, 0.68, 0.78), hide, rot=(0, 0, -s * 0.25), seg=14, rings=10)
        ball(a2 + V((0.35, 0, 0.05)), (1.12, 0.76, 0.86), plate, rot=(0, 0, -s * 0.25), keep=lambda c: c.z > 0.2, thick=0.09, seg=16, rings=10)
        tube([a2 + V((1.0, s * 0.35, 0.1)), a2 + V((1.9, s * 0.55, 0.2)), a2 + V((2.6, s * 0.15, 0.1)), a2 + V((2.9, -s * 0.25, 0))], [0.36, 0.34, 0.2, 0.02], plate, 8, 4)
        on(f"Finger{side}")
        tube([a2 + V((1.0, -s * 0.3, -0.1)), a2 + V((1.7, -s * 0.55, -0.1)), a2 + V((2.3, -s * 0.5, 0)), a2 + V((2.7, -s * 0.3, 0))], [0.28, 0.24, 0.14, 0.02], STEEL, 8, 4)
    # Shield of hexagonal light panes in front
    on("Shield")
    radius, r, z0, rows, span, center = 5.6, 0.72, 0.2, 4, 1.0, 1.2
    row_height, step = r * 1.5, r * math.sqrt(3) / radius
    for i in range(rows):
        n = int(span / step)
        for j in range(-n, n + 1):
            a = (j + (0.5 if i % 2 else 0)) * step
            z = z0 + r + i * row_height
            if (abs(a) / span) ** 2 + (((z - z0) / (rows * row_height)) - 0.35) ** 2 * 1.6 > 1.0:
                continue
            c = V((center + radius * cos(a), radius * sin(a), z))
            normal, side_dir = V((cos(a), sin(a), 0)), V((-sin(a), cos(a), 0))
            ring = [(side_dir * sin(tau * k / 6) + V((0, 0, 1)) * cos(tau * k / 6)) for k in range(6)]
            emit([c + p * r * 0.86 for p in ring], [tuple(range(6))], ghost("#3fb4ff", 0.45), flat=True)
            rim = [c + p * r * q + normal * e for q, e in ((0.95, 0.04), (0.87, 0.04)) for p in ring]
            emit(rim, [(k, (k + 1) % 6, 6 + (k + 1) % 6, 6 + k) for k in range(6)], glow("#3fb4ff"), flat=True)
    return bones


# -----------------------------------------------------------------------------
# 4. Export
# -----------------------------------------------------------------------------
def make_material(slot):
    mat = bpy.data.materials.new("Mat_" + SLOT_NAMES[slot])
    mat.use_nodes = True
    nt = mat.node_tree
    bsdf = nt.nodes["Principled BSDF"]
    node = nt.nodes.new("ShaderNodeVertexColor")
    node.layer_name = "Col"
    nt.links.new(node.outputs["Color"], bsdf.inputs["Base Color"])
    bsdf.inputs["Metallic"].default_value = 0.85 if slot == METAL else 0.0
    bsdf.inputs["Roughness"].default_value = {BODY: 0.36, METAL: 0.28}.get(slot, 0.4)
    if slot in (WING, GHOST):
        bsdf.inputs["Alpha"].default_value = 0.6
        mat.surface_render_method = "BLENDED"
    mat.use_backface_culling = slot not in (WING, GHOST)
    return mat


def make_object(name, materials, bones):
    mesh = bpy.data.meshes.new(name)
    mesh.from_pydata([game(v) for v in out.verts], [], out.faces)
    bm = bmesh.new()
    bm.from_mesh(mesh)
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    bm.to_mesh(mesh)
    bm.free()
    uv_layer = mesh.uv_layers.new(name="UVMap")
    colors = mesh.color_attributes.new(name="Col", type="BYTE_COLOR", domain="CORNER")
    for poly, slot, uvs, flat in zip(mesh.polygons, out.slots, out.uvs, out.flat):
        poly.material_index = slot
        poly.use_smooth = not flat
        for loop, uv in zip(poly.loop_indices, uvs):
            uv_layer.data[loop].uv = uv
            colors.data[loop].color = (*out.colors[mesh.loops[loop].vertex_index], 1.0)
    for mat in materials:
        mesh.materials.append(mat)
    obj = bpy.data.objects.new(name, mesh)
    bpy.context.collection.objects.link(obj)
    if bones:
        for bone in bones:
            obj.vertex_groups.new(name=bone)
        for index, weights in enumerate(out.weights):
            for bone, weight in weights.items():
                if weight > 1e-4:
                    obj.vertex_groups[bone].add([index], weight, "REPLACE")
    return obj


def export(name, bones):
    """`bones` is a dict for a skinned model or None when the parts were already made into objects."""
    if bones:
        arm_data = bpy.data.armatures.new(name + "Armature")
        arm = bpy.data.objects.new(name + "Armature", arm_data)
        bpy.context.collection.objects.link(arm)
        bpy.context.view_layer.objects.active = arm
        arm.select_set(True)
        bpy.ops.object.mode_set(mode="EDIT")
        for bone_name, (pivot, parent) in bones.items():
            bone = arm_data.edit_bones.new(bone_name)
            bone.head = game(pivot)
            bone.tail = bone.head + V((0, 0, 0.4))
            bone.roll = 0.0
            bone.parent = arm_data.edit_bones[parent] if parent else None
        bpy.ops.object.mode_set(mode="OBJECT")
        obj = make_object(name + "Mesh", [make_material(i) for i in range(5)], bones)
        obj.parent = arm
        obj.modifiers.new(name="Armature", type="ARMATURE").object = arm
    gltf_path = os.path.join(OUTPUT_DIR, name + ".gltf")
    bin_path = os.path.join(OUTPUT_DIR, name + ".bin")
    bpy.ops.export_scene.gltf(
        filepath=gltf_path,
        export_format="GLTF_SEPARATE",
        export_animations=False,
        export_skins=True,
        export_def_bones=True,
        export_apply=False,
    )
    with open(bin_path, "rb") as f:
        data_uri = "data:application/octet-stream;base64," + base64.b64encode(f.read()).decode("ascii")
    with open(gltf_path, encoding="utf-8") as f:
        gltf = json.load(f)
    gltf["buffers"][0]["uri"] = data_uri
    with open(gltf_path, "w", encoding="utf-8") as f:
        json.dump(gltf, f, indent=2)
    os.remove(bin_path)
    triangles = sum(sum(len(p.vertices) - 2 for p in o.data.polygons) for o in bpy.data.objects if o.type == "MESH")
    print(f"Exported {gltf_path}: {os.path.getsize(gltf_path)} bytes, {triangles} triangles")


BUILDERS = {"moth": build_moth, "hunter": build_hunter, "jelly": build_jelly, "strider": build_strider, "crab": build_crab}

wanted = sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else ["centipede", *BUILDERS]
for creature in wanted:
    bpy.ops.wm.read_factory_settings(use_empty=True)
    if creature == "centipede":
        mats = [make_material(i) for i in range(3)]
        for part_name in CENTIPEDE_PARTS:
            out = Mesh()
            on("Root")
            build_centipede(part_name)
            make_object(part_name, mats, None)
        export(creature, None)
    else:
        out = Mesh()
        on("Root")
        export(creature, BUILDERS[creature]())
