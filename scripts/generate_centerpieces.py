#!/usr/bin/env python3
"""
generate_centerpieces.py
Generates the sculptures in the middle of the 12 outer perimeter squares of vector.rush in
Blender 5.3, exporting a self-contained embedded glTF at assets/meshes/centerpieces.gltf.

Four designs, each standing on the same three-tiered octagonal plinth:
  - Orrery: a glowing globe in a golden cage inside three tilted rings carrying planets
  - Lotus:  a flower of glass petals with golden rims around a floating jewel
  - Helix:  three intertwined golden strands with rungs of light, opening into a crown of orbs
  - Knot:   an endless ribbon folded into a trefoil around a crystal

Each design is a root node named after it. Children whose names contain "_Spin" turn about their
own vertical axis in Three.js. Materials: Stone, Gold, Glow and Glass; the game tints the last
two. Everything below y = 10 stays within 7.3 units of the axis, inside the solid cells.
"""

import base64
import json
import math
import os
import sys

import bmesh
import bpy
from mathutils import Matrix, Vector as V

pi, tau, sin, cos = math.pi, 2 * math.pi, math.sin, math.cos
UP = V((0, 0, 1))

bpy.ops.wm.read_factory_settings(use_empty=True)


def material(name, rgb, rough, metal, glow=0.0, alpha=1.0):
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    b = m.node_tree.nodes["Principled BSDF"].inputs
    b["Base Color"].default_value = (*rgb, 1)
    b["Roughness"].default_value = rough
    b["Metallic"].default_value = metal
    b["Emission Color"].default_value = (*rgb, 1)
    b["Emission Strength"].default_value = glow
    b["Alpha"].default_value = alpha
    if alpha < 1:
        m.surface_render_method = "BLENDED"
    m.use_backface_culling = alpha == 1
    return m


MATS = {
    "Stone": material("Stone", (0.07, 0.09, 0.15), 0.3, 0.5, 0.12),
    "Gold": material("Gold", (0.95, 0.62, 0.26), 0.24, 0.75, 0.16),
    "Glow": material("Glow", (0.25, 0.9, 1.0), 0.2, 0.0, 2.2),
    "Glass": material("Glass", (0.3, 0.8, 1.0), 0.08, 0.1, 0.45, 0.42),
}


class Part:
    """One node of a design, with a mesh for each material it uses."""

    def __init__(self, name, parent, at=(0, 0, 0)):
        self.name = name
        self.node = bpy.data.objects.new(name, None)
        self.node.parent = parent
        self.node.location = at
        bpy.context.collection.objects.link(self.node)
        self.bms = {}

    def bm(self, mat):
        return self.bms.setdefault(mat, bmesh.new())

    def grid(self, mat, rows, closed_u=False, closed_v=False, smooth=True):
        """Skins a grid of points: rows[u][v]."""
        bm = self.bm(mat)
        vs = [[bm.verts.new(p) for p in row] for row in rows]
        nu, nv = len(rows), len(rows[0])
        for u in range(nu if closed_u else nu - 1):
            for v in range(nv if closed_v else nv - 1):
                a, b = vs[u], vs[(u + 1) % nu]
                f = bm.faces.new((a[v], b[v], b[(v + 1) % nv], a[(v + 1) % nv]))
                f.smooth = smooth

    def lathe(self, mat, profile, seg=8, turn=0.0, smooth=False, at=V((0, 0, 0))):
        self.grid(mat, [[at + V((r * cos(turn + tau * k / seg), r * sin(turn + tau * k / seg), z)) for k in range(seg)]
                        for r, z in profile], closed_v=True, smooth=smooth)

    def tube(self, mat, pts, radius, sides=8, closed=False, up=UP, flat=1.0, twist=0.0):
        """A pipe along pts; radius may be a function of 0..1. `flat` squashes it into a ribbon."""
        n = len(pts)
        rows = []
        for i, p in enumerate(pts):
            t = (pts[(i + 1) % n] - pts[i - 1]) if closed or 0 < i < n - 1 else (pts[1] - pts[0] if i == 0 else pts[-1] - pts[-2])
            t.normalize()
            u = up(i / n) if callable(up) else up
            side = t.cross(u).normalized()
            nor = side.cross(t)
            r = radius(i / (n - 1)) if callable(radius) else radius
            rows.append([p + side * (r * cos(a)) + nor * (r * flat * sin(a)) for a in (twist + tau * k / sides for k in range(sides))])
        self.grid(mat, rows, closed_u=closed, closed_v=True)

    def ring(self, mat, radius, thick, tilt=Matrix(), seg=72, sides=8, at=V((0, 0, 0)), flat=1.0):
        pts = [at + tilt @ V((radius * cos(tau * k / seg), radius * sin(tau * k / seg), 0)) for k in range(seg)]
        self.tube(mat, pts, thick, sides, closed=True, up=tilt.to_3x3() @ UP, flat=flat)

    def ball(self, mat, at, r, detail=2, smooth=True, stretch=1.0):
        geo = bmesh.ops.create_icosphere(self.bm(mat), subdivisions=detail, radius=r)
        for v in geo["verts"]:
            v.co = V((v.co.x, v.co.y, v.co.z * stretch)) + V(at)
            for f in v.link_faces:
                f.smooth = smooth

    def finish(self):
        for mat, bm in self.bms.items():
            bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
            mesh = bpy.data.meshes.new(f"{self.name}_{mat}")
            bm.to_mesh(mesh)
            bm.free()
            mesh.materials.append(MATS[mat])
            obj = bpy.data.objects.new(mesh.name, mesh)
            obj.parent = self.node
            bpy.context.collection.objects.link(obj)


def design(name):
    root = bpy.data.objects.new(name, None)
    bpy.context.collection.objects.link(root)
    base = Part(f"{name}_Base", root)
    t = pi / 8
    base.lathe("Stone", [(7.2, 0), (7.2, 0.9), (6.8, 1.3), (6.1, 1.3)], turn=t)
    base.lathe("Glow", [(6.12, 1.3), (6.12, 1.62)], turn=t)
    base.lathe("Stone", [(6.3, 1.62), (6.3, 2.5), (5.9, 2.9), (4.9, 2.9)], turn=t)
    base.lathe("Glow", [(4.92, 2.9), (4.92, 3.2)], turn=t)
    base.lathe("Stone", [(5.1, 3.2), (5.1, 3.9), (4.7, 4.3), (0.02, 4.3)], turn=t)
    base.lathe("Gold", [(6.36, 2.3), (6.46, 2.4), (6.36, 2.5)], turn=t)
    base.lathe("Gold", [(7.26, 0.7), (7.36, 0.8), (7.26, 0.9)], turn=t)
    for k in range(8):  # Lamps on the corners
        a = t + tau * k / 8
        base.lathe("Gold", [(0.36, 1.3), (0.3, 2.0), (0.42, 2.2)], 8, at=V((6.62 * cos(a), 6.62 * sin(a), 0)))
        base.ball("Glow", (6.62 * cos(a), 6.62 * sin(a), 2.5), 0.36, 1)
    return root, base


def orrery():
    root, base = design("Orrery")
    c = V((0, 0, 29))
    base.lathe("Gold", [(3.4, 4.3), (3.2, 4.9), (1.6, 6.0), (0.95, 8.5), (0.75, 12), (1.0, 14.0), (2.2, 15.6), (2.4, 16.1), (0.02, 16.1)], 24, smooth=True)
    for k in range(4):  # Vines of light around the column
        a0 = tau * k / 4
        pts = [V(((1.25 + 1.6 * (1 - u) ** 5) * cos(a0 + 5 * u), (1.25 + 1.6 * (1 - u) ** 5) * sin(a0 + 5 * u), 4.6 + 10.6 * u)) for u in (i / 28 for i in range(29))]
        base.tube("Glow", pts, 0.13, 6)
    # A crescent cradle holds the outermost ring
    for s in (0, pi / 2):
        pts = [c + 15.4 * V((cos(s) * sin(a), sin(s) * sin(a), -cos(a))) for a in (-1.15 + 2.3 * i / 36 for i in range(37))]
        base.tube("Gold", pts, lambda u: 0.16 + 0.5 * sin(pi * u) ** 0.7, 8)
        for p in (pts[0], pts[-1]):
            base.ball("Glow", p, 0.55, 1)
    base.lathe("Gold", [(1.5, 13.2), (1.7, 13.6), (1.5, 14.0)], 24, smooth=True)
    globe = Part("Orrery_Globe_Spin", root, c)
    globe.ball("Glow", (0, 0, 0), 3.5, 3)
    for k in range(6):
        globe.ring("Gold", 4.7, 0.13, Matrix.Rotation(pi * k / 6, 3, "Z") @ Matrix.Rotation(pi / 2, 3, "X"), 40, 6)
    for lat in (-0.7, 0, 0.7):
        globe.ring("Gold", 4.7 * cos(lat), 0.13, at=V((0, 0, 4.7 * sin(lat))), seg=40, sides=6)
    globe.lathe("Gold", [(0.02, 4.5), (0.5, 4.7), (0.3, 5.4), (0.02, 6.6)], 10, smooth=True)
    for i, (r, tilt, planets) in enumerate(((7.6, 0.45, 1), (10.4, -0.62, 2), (13.4, 0.3, 3))):
        part = Part(f"Orrery_Ring{i}_Spin", root, c)
        m = Matrix.Rotation(tilt, 3, "X" if i != 1 else "Y")
        part.ring("Gold", r, 0.42, m, 88, 8, flat=0.35)
        part.ring("Glow", r - 0.46, 0.09, m, 88, 5)
        for k in range(planets):
            a = tau * k / planets + i
            p = m @ V((r * cos(a), r * sin(a), 0))
            part.ball("Glass" if k % 2 else "Glow", p, 0.95 + 0.25 * k, 2)
            part.ring("Gold", 1.55 + 0.3 * k, 0.09, m, 28, 5, p)


def petal(part, turn, length, width, z0, r0, open_, curl):
    """A cupped leaf from the axis outward; open_ 0 = upright, 1 = flat."""
    nu, nv = 14, 8
    rows, rim_l, rim_r = [], [], []
    rot = Matrix.Rotation(turn, 3, "Z")
    x, z = r0, z0
    for i in range(nu + 1):
        u = i / nu
        a = (1 - open_) * pi / 2 + curl * (u - 0.35)
        if i:
            x += length / nu * cos(a)
            z += length / nu * sin(a)
        w = width * (sin(pi * min(1, u * 0.93 + 0.07) ** 0.8) ** 0.85)
        nor = V((-sin(a), 0, cos(a)))
        row = [rot @ (V((x, 0, z)) + V((0, w * v, 0)) + nor * (0.42 * w * v * v)) for v in (-1 + 2 * j / nv for j in range(nv + 1))]
        rows.append(row)
        rim_l.append(row[0])
        rim_r.append(row[-1])
    part.grid("Glass", rows)
    part.tube("Gold", rim_l + rim_r[::-1][1:], 0.11, 5)
    mid = [r[nv // 2] for r in rows]
    part.tube("Glow", mid[:-2], lambda u: 0.13 * (1 - 0.7 * u), 5)


def lotus():
    root, base = design("Lotus")
    base.lathe("Gold", [(3.6, 4.3), (3.0, 4.8), (1.5, 6.2), (1.0, 9), (1.05, 12), (1.9, 15), (3.0, 16.6), (2.4, 17.6), (0.02, 17.8)], 24, smooth=True)
    for k in range(5):  # Leaves at the foot
        petal(base, tau * k / 5 + 0.3, 6.0, 1.3, 4.3, 1.7, 0.3, -0.9)
    for n, length, width, z0, r0, open_, curl, off in (
        (8, 15.5, 3.9, 15.6, 1.8, 0.72, 0.75, 0.0),
        (8, 14.5, 3.4, 16.4, 1.7, 0.45, 0.55, pi / 8),
        (6, 12.0, 2.8, 17.0, 1.3, 0.2, 0.3, 0.2),
    ):
        for k in range(n):
            petal(base, off + tau * k / n, length, width, z0, r0, open_, curl)
    jewel = Part("Lotus_Jewel_Spin", root, (0, 0, 28))
    jewel.ball("Glow", (0, 0, 0), 2.2, 1, smooth=False, stretch=1.7)
    jewel.ring("Gold", 3.6, 0.16, Matrix.Rotation(0.35, 3, "X"), 48, 6)
    sparks = Part("Lotus_Sparks_Spin", root, (0, 0, 33))
    for k in range(18):  # Pollen of light drifting up in a spiral
        u = k / 17
        a = 2.4 * k
        r = 1.6 + 5.5 * sin(pi * u) ** 0.8
        sparks.ball("Glow", (r * cos(a), r * sin(a), -4 + 17 * u), 0.42 * (1 - 0.6 * u), 1)


def helix():
    root, base = design("Helix")
    top = 40.0

    def strand(k, u):
        r = 3.3 - 1.7 * sin(pi * min(1, u * 1.35)) + 9.5 * max(0, u - 0.5) ** 1.9 * 2.2
        a = tau * k / 3 + 2.1 * tau * u * (1 - 0.18 * u)
        return V((r * cos(a), r * sin(a), 4.2 + (top - 4.2) * u))

    n = 72
    for k in range(3):
        pts = [strand(k, i / n) for i in range(n + 1)]
        base.tube("Gold", pts, lambda u: 0.95 * (1 - 0.72 * u) + 0.04, 10, flat=0.6)
        base.tube("Glow", [p + V((p.x, p.y, 0)).normalized() * (0.95 * (1 - 0.72 * i / n)) for i, p in enumerate(pts)], 0.12, 5)
        base.ball("Glow", pts[-1], 1.25, 2)
        # A tendril curling outward
        for u0, l in ((0.62, 5.0), (0.8, 4.0)):
            p0 = strand(k, u0)
            out = V((p0.x, p0.y, 0)).normalized()
            side = UP.cross(out)
            cur = []
            for i in range(25):
                s = i / 24
                a = 4.6 * s ** 1.4
                q = p0 if i == 0 else cur[-1] + (out * cos(a) + UP * sin(a) + side * 0.35) * (l * 1.7 * (1 - 0.72 * s) / 24)
                cur.append(q)
            base.tube("Gold", cur, lambda s: 0.3 * (1 - 0.75 * s), 6)
            base.ball("Glass", cur[-1], 0.85, 2)
            base.ball("Glow", cur[-1], 0.4, 1)
    for i in range(15):  # Rungs of light between the strands
        u = 0.07 + 0.55 * i / 14
        c = [strand(k, u) for k in range(3)]
        mid = (c[0] + c[1] + c[2]) / 3
        for p in c:
            base.tube("Glow", [p, mid], 0.11, 5)
        base.ball("Glass", mid, 0.42, 1)
    crown = Part("Helix_Crown_Spin", root, (0, 0, 37.5))
    crown.ball("Glow", (0, 0, 0), 2.1, 3)
    crown.ball("Glass", (0, 0, 0), 3.1, 2, smooth=False)
    for i in range(12):
        a = tau * i / 12
        crown.ball("Glow" if i % 2 else "Glass", (5.1 * cos(a), 5.1 * sin(a), 1.1 * sin(3 * a)), 0.45, 1)
    crown.tube("Gold", [V((5.1 * cos(a), 5.1 * sin(a), 1.1 * sin(3 * a))) for a in (tau * i / 72 for i in range(72))], 0.12, 6, closed=True)


def knot():
    root, base = design("Knot")
    base.lathe("Gold", [(3.4, 4.3), (3.2, 4.9), (1.9, 6.2), (1.3, 9), (1.7, 11.2), (0.9, 12.4), (0.02, 12.6)], 6, smooth=False)
    for k in range(6):
        a = tau * k / 6
        d = V((cos(a), sin(a), 0))
        base.tube("Glow", [d * r + V((0, 0, z)) for r, z in ((3.3, 4.95), (2.0, 6.25), (1.4, 9), (1.8, 11.2))], 0.11, 5)
        # Flames of glass around the stand
        petal(base, a + pi / 6, 7.5, 1.0, 4.3, 2.4, 0.08, 0.35)
    ribbon = Part("Knot_Ribbon_Spin", root, (0, 0, 28))
    n = 200

    def at(t):
        # A trefoil standing upright
        return V(((sin(t) + 2 * sin(2 * t)) * 4.2, sin(3 * t) * -3.4, (cos(t) - 2 * cos(2 * t)) * 4.2))

    pts = [at(tau * i / n) for i in range(n)]
    face = lambda u: Matrix.Rotation(1.5 * tau * u * 2, 3, (at(tau * u + 0.01) - at(tau * u)).normalized()) @ V((0, 1, 0))
    ribbon.tube("Gold", pts, 1.75, 12, closed=True, up=face, flat=0.22)
    for s in (-1, 1):
        edge = []
        for i, p in enumerate(pts):
            t = (at(tau * i / n + 0.01) - p).normalized()
            edge.append(p + t.cross(face(i / n)).normalized() * 1.78 * s)
        ribbon.tube("Glow", edge, 0.17, 5, closed=True)
    core = Part("Knot_Core_Spin", root, (0, 0, 28))
    core.ball("Glow", (0, 0, 0), 1.5, 1, smooth=False, stretch=1.8)
    core.ball("Glass", (0, 0, 0), 2.5, 1, smooth=False, stretch=1.6)


# Parts register themselves so that they can be finished in one go
parts = []
_init = Part.__init__


def _tracked(self, *args, **kw):
    _init(self, *args, **kw)
    parts.append(self)


Part.__init__ = _tracked
for make in (orrery, lotus, helix, knot):
    make()
for p in parts:
    p.finish()

bpy.context.view_layer.update()
for root in [o for o in bpy.data.objects if o.parent is None]:
    tris, low, wide, high = 0, 0.0, 0.0, 0.0
    for o in root.children_recursive:
        if o.type != "MESH":
            continue
        tris += sum(len(f.vertices) - 2 for f in o.data.polygons)
        for v in o.data.vertices:
            w = o.matrix_world @ v.co
            r = math.hypot(w.x, w.y)
            high, wide = max(high, w.z), max(wide, r)
            if w.z < 10:
                low = max(low, r)
    print(f"{root.name}: {tris} triangles, height {high:.1f}, radius {wide:.1f}, {low:.1f} below y=10")
    assert low <= 7.5, f"{root.name} sticks out of its solid cells"

here = os.path.dirname(os.path.abspath(__file__))
out = os.path.join(os.path.dirname(here), "assets", "meshes", "centerpieces.gltf")
bpy.ops.export_scene.gltf(filepath=out, export_format="GLTF_SEPARATE", export_animations=False, export_texcoords=False)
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
    for i, name in enumerate(("Orrery", "Lotus", "Helix", "Knot")):
        bpy.data.objects[name].location.x = (i - 1.5) * 34
    sc = bpy.context.scene
    sc.world = bpy.data.worlds.new("W")
    sc.world.use_nodes = True
    sc.world.node_tree.nodes["Background"].inputs[0].default_value = (0.03, 0.03, 0.09, 1)
    for loc, e, col in (((-60, -90, 90), 90000, (1, 0.95, 0.9)), ((90, -40, 50), 60000, (0.6, 0.7, 1)), ((0, 80, 60), 60000, (1, 0.5, 0.9))):
        l = bpy.data.lights.new("L", "AREA")
        l.energy, l.size, l.color = e, 40, col
        lo = bpy.data.objects.new("L", l)
        lo.location = loc
        lo.rotation_euler = (V((0, 0, 20)) - V(loc)).to_track_quat("-Z", "Y").to_euler()
        sc.collection.objects.link(lo)
    cam = bpy.data.objects.new("C", bpy.data.cameras.new("C"))
    cam.data.type, cam.data.ortho_scale = "ORTHO", 140
    cam.location = (0, -200, 40)
    cam.rotation_euler = (V((0, 0, 24)) - cam.location).to_track_quat("-Z", "Y").to_euler()
    sc.collection.objects.link(cam)
    sc.camera = cam
    sc.render.engine = "CYCLES"
    sc.cycles.samples = 24
    sc.render.resolution_x, sc.render.resolution_y = 1800, 700
    sc.render.filepath = sys.argv[sys.argv.index("--") + 1]
    bpy.ops.render.render(write_still=True)
