#!/usr/bin/env python3
"""
generate_greenery.py
Generates the neon plants that flank the wide speedpads of vector.rush in Blender 5.3, exporting
a self-contained embedded glTF at assets/meshes/greenery.gltf.

Small relatives of the centerpieces: golden stems, luminous veins and glassy leaves, but grown
irregularly. Seven species, one mesh each, all light enough to be drawn by the hundred:
  Fern, Grass, Bloom, Caps (mushrooms), Curl (fiddleheads), Tree, Rosette

A vehicle passes 2.5 units from the middle of a plant, so below y = 5 nothing reaches further
than 1.75 units from the axis.

Colors are chosen by the game. The UVs tell it what a point is made of:
  u = (kind + shade * 0.96 + 0.02) / 4   kind 0 leaf, 1 gold, 2 blossom; shade 0 dark .. 1 bright
  v = glow, 0..1 (as Three.js sees it; Blender's own v runs the other way)
"""

import base64
import json
import math
import os
import random
import sys

import bmesh
import bpy
from mathutils import Matrix, Vector as V

pi, tau, sin, cos = math.pi, 2 * math.pi, math.sin, math.cos
UP = V((0, 0, 1))
LEAF, GOLD, BLOSSOM = range(3)
MAX_RADIUS, FREE_HEIGHT = 1.75, 5.0

bpy.ops.wm.read_factory_settings(use_empty=True)


class Plant:
    def __init__(self, name, seed):
        self.name, self.bm, self.rnd = name, bmesh.new(), random.Random(seed)
        self.uv = self.bm.loops.layers.uv.new("UVMap")

    def grid(self, kind, rows, closed_v=False):
        """rows[u][v] of (point, shade, glow)."""
        vs = [[(self.bm.verts.new(p), s, g) for p, s, g in row] for row in rows]
        nv = len(rows[0])
        for a, b in zip(vs, vs[1:]):
            for v in range(nv if closed_v else nv - 1):
                w = (v + 1) % nv
                self.face(kind, (a[v], b[v], b[w], a[w]))

    def face(self, kind, corners):
        f = self.bm.faces.new([c[0] for c in corners])
        f.smooth = True
        for loop, (_, shade, glow) in zip(f.loops, corners):
            loop[self.uv].uv = ((kind + min(1, max(0, shade)) * 0.96 + 0.02) / 4, 1 - min(1, glow))

    def tube(self, kind, pts, radius, shade=0.5, glow=0.0, sides=4):
        n = len(pts)
        rows = []
        for i, p in enumerate(pts):
            u = i / (n - 1)
            t = (pts[min(n - 1, i + 1)] - pts[max(0, i - 1)]).normalized()
            side = t.cross(V((0.31, 0.95, 0.05))).normalized()
            nor = side.cross(t)
            r = radius(u) if callable(radius) else radius
            g = glow(u) if callable(glow) else glow
            rows.append([(p + side * (r * cos(a)) + nor * (r * sin(a)), shade, g) for a in (tau * k / sides for k in range(sides))])
        self.grid(kind, rows, closed_v=True)

    def ball(self, kind, at, r, shade=0.8, glow=1.0, seg=6, rings=4):
        self.grid(kind, [[(at + V((r * sin(a) * cos(tau * k / seg), r * sin(a) * sin(tau * k / seg), -r * cos(a))), shade, glow) for k in range(seg)]
                         for a in (max(0.02, min(pi - 0.02, pi * i / rings)) for i in range(rings + 1))], closed_v=True)

    def blade(self, kind, at, turn, length, width, rise, bend, n=6, vein=0.75, fold=0.35, tip=0.55, shade=(0.05, 0.9), twist=0.0):
        """A leaf with a bright vein. `rise` is its first angle over the ground, `bend` how far it droops."""
        rot = Matrix.Rotation(turn, 3, "Z")
        x = z = 0.0
        rows = []
        for i in range(n + 1):
            u = i / n
            a = rise - bend * u * u
            if i:
                x += length / n * cos(a)
                z += length / n * sin(a)
            w = width * max(0.03, sin(pi * (0.1 + 0.9 * u) ** tip) if u < 1 else 0)
            nor = V((-sin(a), 0, cos(a)))
            mid = V((x, twist * u * u, z))
            s = shade[0] + (shade[1] - shade[0]) * u
            rows.append([(at + rot @ (mid + V((0, e * w, 0)) + nor * (fold * w * abs(e))), s if e else s * 0.8, 0.12 * u if e else vein * (0.35 + 0.65 * u)) for e in (-1, 0, 1)])
        self.grid(kind, rows)
        return at + rot @ V((x, twist, z))

    def stem(self, turn, height, lean, n=7, start=0.0):
        """Points of a stem that leans outward and swings back a little."""
        d = V((cos(turn), sin(turn), 0))
        s = V((-d.y, d.x, 0)) * self.rnd.uniform(-0.25, 0.25)
        return [d * (start + lean * sin(u * pi * 0.62)) + s * sin(u * pi) + UP * (height * u) for u in (i / n for i in range(n + 1))]

    def finish(self):
        mesh = bpy.data.meshes.new(self.name)
        self.bm.normal_update()
        self.bm.to_mesh(mesh)
        self.bm.free()
        mesh.materials.append(MAT)
        obj = bpy.data.objects.new(self.name, mesh)
        bpy.context.collection.objects.link(obj)
        tris = sum(len(f.vertices) - 2 for f in mesh.polygons)
        low = max(math.hypot(v.co.x, v.co.y) for v in mesh.vertices if v.co.z < FREE_HEIGHT)
        print(f"{self.name}: {tris} triangles, height {max(v.co.z for v in mesh.vertices):.1f}, radius {low:.2f} below {FREE_HEIGHT}")
        return [f"{self.name} is in the way of vehicles"] * (low > MAX_RADIUS) + [f"{self.name} is too heavy to be drawn by the hundred"] * (tris > 950)


MAT = bpy.data.materials.new("Greenery")
MAT.use_nodes = True


def fern(p):
    r = p.rnd
    for k in range(7):
        turn = tau * k / 7 + r.uniform(-0.25, 0.25)
        length, rise = r.uniform(2.3, 3.0), r.uniform(1.25, 1.5)
        d = V((cos(turn), sin(turn), 0))
        side = UP.cross(d)
        pts, x, z, n = [V((0, 0, 0))], 0, 0, 8
        for i in range(n):
            a = rise - 2.1 * (i / n) ** 1.7
            x, z = x + length / n * cos(a), z + length / n * sin(a)
            pts.append(d * x * 0.74 + UP * z * 1.15)
        p.tube(GOLD, pts, lambda u: 0.05 * (1 - 0.8 * u), 0.6, lambda u: 0.25 + 0.6 * u, 3)
        for i in range(1, n + 1):
            u = i / n
            size = 0.62 * sin(pi * (0.12 + 0.86 * u) ** 0.75) + 0.05
            t = (pts[i] - pts[i - 1]).normalized()
            for s in (-1, 1):
                tipp = pts[i] + side * (s * size) + t * size * 0.55 - UP * size * 0.18
                a, b = pts[i] - t * 0.13, pts[i] + t * 0.13
                q = (pts[i] + tipp) / 2 + t * 0.12
                quad = [p.bm.verts.new(v) for v in (a, q, tipp, b)]
                p.face(LEAF, list(zip(quad, (0.15 + 0.3 * u, 0.5, 1.0, 0.2 + 0.3 * u), (0.1, 0.15, 0.75, 0.1))))


def grass(p):
    r = p.rnd
    for k in range(15):
        a, start = r.uniform(0, tau), r.uniform(0.05, 0.55)
        at = V((start * cos(a), start * sin(a), 0))
        h = r.uniform(1.5, 4.2)
        p.blade(LEAF, at, a + r.uniform(-0.7, 0.7), h, 0.11 + 0.02 * h, r.uniform(1.32, 1.52), r.uniform(0.2, 0.85) * (1.15 - h * 0.12), 5, vein=0.55, tip=0.4)
    for k in range(4):
        pts = p.stem(tau * k / 4 + r.uniform(0, 1), r.uniform(3.4, 5.4), r.uniform(0.35, 0.75), 6, 0.15)
        p.tube(GOLD, pts, lambda u: 0.045 * (1 - 0.5 * u), 0.5, 0.15, 3)
        t = (pts[-1] - pts[-2]).normalized()
        p.tube(BLOSSOM, [pts[-1] + t * (0.75 * i / 4) for i in range(5)], lambda u: 0.03 + 0.12 * sin(pi * min(1, u + 0.06)), 0.8, 0.9, 5)


def bloom(p):
    r = p.rnd
    for k in range(6):
        p.blade(LEAF, V((0, 0, 0)), tau * k / 6 + r.uniform(-0.3, 0.3), r.uniform(1.5, 1.95), r.uniform(0.28, 0.4), r.uniform(0.7, 1.1), 1.1, 5)
    for turn, height, lean, size in ((0.4, 4.2, 0.45, 1.0), (2.6, 2.9, 0.75, 0.75), (4.5, 2.1, 0.8, 0.58)):
        pts = p.stem(turn, height, lean, 6)
        p.tube(GOLD, pts, lambda u: 0.07 * size + 0.02 * (1 - u), 0.6, 0.12, 4)
        top = pts[-1]
        for n, l, w, rise, off in ((7, 0.98, 0.25, 0.75, 0.0), (5, 0.85, 0.22, 1.2, 0.3)):
            for k in range(n):
                p.blade(BLOSSOM, top, off + tau * k / n, l * size, w * size, rise, -0.55, 3, vein=0.6, tip=0.7, shade=(0.1, 1.0))
        p.ball(BLOSSOM, top + UP * 0.42 * size, 0.2 * size, 1.0, 1.0, 5, 3)


def caps(p):
    r = p.rnd
    for turn, height, lean, size in ((0.2, 3.3, 0.4, 0.98), (1.7, 2.3, 0.8, 0.68), (3.2, 1.6, 0.95, 0.6), (4.3, 2.75, 0.65, 0.72), (5.4, 1.0, 1.15, 0.45), (2.5, 0.75, 1.2, 0.34)):
        pts = p.stem(turn, height, lean, 5, 0.1)
        p.tube(GOLD, pts, lambda u: size * (0.17 - 0.09 * u), 0.7, lambda u: 0.1 + 0.35 * u, 4)
        c = pts[-1]
        tilt = Matrix.Rotation(r.uniform(-0.25, 0.25), 3, "X") @ Matrix.Rotation(r.uniform(-0.25, 0.25), 3, "Y")
        seg = 8
        profile = ((0.02, 0.62, 0.95, 0.25), (0.6, 0.46, 0.75, 0.12), (0.88, 0.22, 0.45, 0.1), (1.0, -0.06, 0.85, 0.95), (0.86, -0.1, 0.3, 0.7), (0.12, 0.1, 1.0, 1.0))
        p.grid(BLOSSOM, [[(c + tilt @ (V((q * cos(a) * (1 + 0.05 * cos(5 * a)), q * sin(a) * (1 + 0.05 * cos(5 * a)), z)) * size), s, g) for a in (tau * k / seg for k in range(seg))]
                         for q, z, s, g in profile], closed_v=True)
        for k in range(2):  # Bright dots on top
            a = r.uniform(0, tau)
            p.ball(BLOSSOM, c + tilt @ (V((0.5 * cos(a), 0.5 * sin(a), 0.5)) * size), 0.08 * size, 1.0, 1.0, 3, 2)
    for k in range(5):
        p.blade(LEAF, V((0, 0, 0)), tau * k / 5 + 0.5, r.uniform(0.9, 1.5), 0.16, 0.9, 1.1, 4)


def curl(p):
    r = p.rnd
    for k in range(5):
        turn = tau * k / 5 + r.uniform(-0.3, 0.3)
        h, size = r.uniform(1.4, 4.4), r.uniform(0.42, 0.66)
        base = p.stem(turn, h, r.uniform(0.25, 0.6), 6, 0.1)
        d = V((cos(turn), sin(turn), 0))
        pts, pos = base[:], base[-1]
        n = 13
        for i in range(1, n + 1):  # Winds up into a spiral, like a young frond
            u = i / n
            a = pi / 2 - 8.2 * u ** 0.85
            pos = pos + (d * cos(a) + UP * sin(a)) * (size * 0.42 * (1 - 0.8 * u))
            pts.append(pos)
        p.tube(LEAF, pts, lambda u: 0.105 * (1 - 0.6 * u), 0.55, lambda u: 0.12 + 0.75 * u ** 2, 3)
        p.ball(BLOSSOM, pts[-1], 0.13, 1.0, 1.0, 5, 3)
    for k in range(5):
        p.blade(LEAF, V((0, 0, 0)), tau * k / 5 + r.uniform(0, 0.6), r.uniform(1.2, 1.75), 0.2, 0.85, 1.0, 4)


def tree(p):
    r = p.rnd
    trunk = [V((0.38 * sin(2.6 * u) * (1 - u * 0.3), 0.3 * sin(4.1 * u + 0.6) - 0.17, 7.6 * u)) for u in (i / 9 for i in range(10))]
    for off in (0.0, pi):  # Two strands wound around each other
        pts = [q + V((cos(off + 7 * i / 9), sin(off + 7 * i / 9), 0)) * (0.2 - 0.013 * i) for i, q in enumerate(trunk)]
        p.tube(GOLD, pts, lambda u: 0.17 * (1 - 0.65 * u), 0.6, 0.06, 5)
    p.tube(LEAF, trunk, 0.09, 1.0, 0.85, 3)
    tips = []
    for k in range(6):
        a, h = tau * k / 6 + r.uniform(-0.3, 0.3), 6 + k % 3
        s, d = trunk[h + 1], V((cos(a), sin(a), 0))
        l = r.uniform(1.3, 2.0)
        pts = [s + d * (l * u) + UP * (1.5 * u - 0.5 * u * u) for u in (0, 0.4, 0.75, 1)]
        p.tube(GOLD, pts, lambda u: 0.07 * (1 - 0.6 * u), 0.6, 0.2, 3)
        tips.append((pts[-1], a))
    tips.append((trunk[-1] + UP * 0.2, 0.7))
    for at, a in tips:
        for k in range(4):
            p.blade(LEAF, at, a + tau * k / 4 + r.uniform(-0.3, 0.3), r.uniform(1.0, 1.5), 0.27, r.uniform(0.35, 0.95), 1.5, 3, vein=0.8)
        p.ball(BLOSSOM, at - UP * 0.12, 0.17, 1.0, 1.0, 4, 3)
    for k in range(4):
        p.blade(LEAF, V((0, 0, 0)), tau * k / 4 + 0.4, 1.3, 0.2, 0.8, 1.0, 4)


def rosette(p):
    r = p.rnd
    for n, l, w, rise, bend in ((9, 1.5, 0.27, 0.35, 0.35), (7, 1.15, 0.25, 0.75, 0.3), (5, 0.8, 0.2, 1.15, 0.2)):
        for k in range(n):
            p.blade(LEAF, V((0, 0, 0.03)), tau * k / n + n + r.uniform(-0.1, 0.1), l * r.uniform(0.85, 1.12), w, rise, bend, 4, tip=0.75, shade=(0.0, 1.0))
    p.ball(BLOSSOM, V((0, 0, 0.55)), 0.2, 1.0, 1.0, 6, 4)
    for k in range(3):
        pts = p.stem(tau * k / 3 + 0.4, r.uniform(1.0, 1.7), 0.5, 4)
        p.tube(GOLD, pts, 0.028, 0.6, 0.2, 3)
        p.ball(BLOSSOM, pts[-1], 0.11, 1.0, 1.0, 4, 3)


SPECIES = (fern, grass, bloom, caps, curl, tree, rosette)
problems = []
for i, make in enumerate(SPECIES):
    plant = Plant(make.__name__.capitalize(), 11 + i)
    make(plant)
    problems += plant.finish()
assert not problems, problems

here = os.path.dirname(os.path.abspath(__file__))
out = os.path.join(os.path.dirname(here), "assets", "meshes", "greenery.gltf")
bpy.ops.export_scene.gltf(filepath=out, export_format="GLTF_SEPARATE", export_animations=False)
bin_path = out[:-5] + ".bin"
with open(bin_path, "rb") as f:
    data = f.read()
with open(out, encoding="utf-8") as f:
    gltf = json.load(f)
gltf["buffers"][0]["uri"] = "data:application/octet-stream;base64," + base64.b64encode(data).decode()
with open(out, "w", encoding="utf-8") as f:
    json.dump(gltf, f, separators=(",", ":"))
os.remove(bin_path)
print(f"Exported {out} ({os.path.getsize(out)} bytes)")

# A preview when a picture path follows "--"
if "--" in sys.argv:
    nodes, links = MAT.node_tree.nodes, MAT.node_tree.links
    uv, sep = nodes.new("ShaderNodeUVMap"), nodes.new("ShaderNodeSeparateXYZ")
    ramp, inv = nodes.new("ShaderNodeValToRGB"), nodes.new("ShaderNodeMath")
    e = ramp.color_ramp.elements
    e[0].color, e[1].position, e[1].color = (0, 0.05, 0.05, 1), 0.245, (0.1, 1, 0.5, 1)
    for pos, col in ((0.251, (0.35, 0.18, 0.05, 1)), (0.495, (1, 0.7, 0.3, 1)), (0.501, (0.2, 0.0, 0.2, 1)), (0.745, (1, 0.35, 0.9, 1))):
        e.new(pos).color = col
    inv.operation = "SUBTRACT"
    inv.inputs[0].default_value = 1
    links.new(uv.outputs[0], sep.inputs[0])
    links.new(sep.outputs[0], ramp.inputs[0])
    links.new(sep.outputs[1], inv.inputs[1])
    b = nodes["Principled BSDF"].inputs
    links.new(ramp.outputs[0], b["Base Color"])
    links.new(ramp.outputs[0], b["Emission Color"])
    links.new(inv.outputs[0], b["Emission Strength"])
    for i, make in enumerate(SPECIES):
        bpy.data.objects[make.__name__.capitalize()].location.x = (i - 3) * 4.4
    sc = bpy.context.scene
    sc.world = bpy.data.worlds.new("W")
    sc.world.color = (0.02, 0.02, 0.05)
    l = bpy.data.lights.new("L", "SUN")
    l.energy = 2.5
    lo = bpy.data.objects.new("L", l)
    lo.rotation_euler = (0.8, 0.3, 0.4)
    sc.collection.objects.link(lo)
    cam = bpy.data.objects.new("C", bpy.data.cameras.new("C"))
    cam.data.type, cam.data.ortho_scale = "ORTHO", 32
    cam.location = (0, -40, 13)
    cam.rotation_euler = (V((0, 0, 3.6)) - cam.location).to_track_quat("-Z", "Y").to_euler()
    sc.collection.objects.link(cam)
    sc.camera = cam
    sc.render.engine = "CYCLES"
    sc.cycles.samples = 24
    sc.render.resolution_x, sc.render.resolution_y = 1800, 560
    sc.render.filepath = sys.argv[sys.argv.index("--") + 1]
    bpy.ops.render.render(write_still=True)
