#!/usr/bin/env python3
"""
generate_seeker.py
Generates the Seeker, a playful half-creature half-machine flyer for vector.rush, in Blender 5.3,
exporting a self-contained embedded glTF at assets/meshes/seeker.gltf.

Visual design (matching docs/concept-art/seeker.jpg):
  - Smooth teal seal-like body with a cream belly, snout and grin, white ceramic spine plates.
  - Black glass lens eyes with glowing iris rings, steel shoulder joints, a glowing neck collar
    and a ring thruster around the tail.
  - Translucent ribbed wings, ear-fins, rear fins and tail flukes.
  - One skinned mesh with 4 materials (Body, Metal, Glow, Wing) and named bones that all rest
    axis-aligned, so Three.js can animate them with plain local rotations:
    Seeker_Root, _Head, _EarL/R, _EyeL/R, _WingL/R, _WingTipL/R, _FinL/R, _Tail1.._Tail3.

Shapes below use +X forward, +Y left, +Z up; `game()` turns them so the glTF faces +Z.
"""

import base64
import json
import math
import os

import bmesh
import bpy
from mathutils import Euler, Vector as V, noise

pi, tau, sin, cos = math.pi, 2 * math.pi, math.sin, math.cos

bpy.ops.wm.read_factory_settings(use_empty=True)

BODY, METAL, GLOW, WING = range(4)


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


TEAL_DARK, TEAL_LIGHT = linear("#2f9fbd"), linear("#a5f0ea")
BELLY = linear("#fff3e0")
CERAMIC = linear("#eef3fa")
CHEEK = linear("#ff8fb8")
INK = linear("#05070c")
STEEL = linear("#9aa7ba")
GRAPHITE = linear("#1c2230")
WHITE = (1.0, 1.0, 1.0)


# -----------------------------------------------------------------------------
# 1. Bones: name -> (pivot, parent). All rest pointing up with zero roll.
# -----------------------------------------------------------------------------
BONES = {
    "Seeker_Root": ((0.0, 0.0, 0.0), None),
    "Seeker_Head": ((1.10, 0.0, 0.28), "Seeker_Root"),
    "Seeker_Tail1": ((-1.25, 0.0, 0.03), "Seeker_Root"),
    "Seeker_Tail2": ((-2.35, 0.0, 0.25), "Seeker_Tail1"),
    "Seeker_Tail3": ((-3.35, 0.0, 0.72), "Seeker_Tail2"),
}
for side, s in (("L", 1), ("R", -1)):
    BONES[f"Seeker_Ear{side}"] = ((1.32, s * 0.52, 1.02), "Seeker_Head")
    BONES[f"Seeker_Eye{side}"] = ((2.16, s * 0.50, 0.84), "Seeker_Head")
    BONES[f"Seeker_Wing{side}"] = ((0.35, s * 0.90, 0.27), "Seeker_Root")
    BONES[f"Seeker_WingTip{side}"] = ((0.30, s * 2.35, 1.00), f"Seeker_Wing{side}")
    BONES[f"Seeker_Fin{side}"] = ((-2.05, s * 0.36, 0.12), "Seeker_Tail1")


def spine_weights(p):
    """Smoothly blends the body along its length from the root into the three tail bones."""
    x = p[0]
    t1 = smooth(0.55, 1.75, -x)
    t2 = smooth(1.75, 2.85, -x)
    t3 = smooth(2.85, 3.75, -x)
    return {
        "Seeker_Root": 1 - t1,
        "Seeker_Tail1": t1 * (1 - t2),
        "Seeker_Tail2": t1 * t2 * (1 - t3),
        "Seeker_Tail3": t1 * t2 * t3,
    }


def rigid(name):
    return lambda p: {name: 1.0}


def wing_weights(side):
    s = 1 if side == "L" else -1

    def weights(p):
        t = smooth(1.7, 3.0, p[1] * s)
        return {f"Seeker_Wing{side}": 1 - t, f"Seeker_WingTip{side}": t}

    return weights


# -----------------------------------------------------------------------------
# 2. One shared mesh that every shape is appended to
# -----------------------------------------------------------------------------
verts, faces = [], []
face_mat, face_uv = [], []
vert_color, vert_weights = [], []


def emit(points, polys, mat, color, weights, uvs=None, xf=None):
    base = len(verts)
    for p in points:
        q = xf(V(p)) if xf else V(p)
        verts.append(q)
        vert_color.append(color(q) if callable(color) else color)
        vert_weights.append(weights(q))
    for poly in polys:
        faces.append([base + i for i in poly])
        face_mat.append(mat)
        face_uv.append([uvs[i] for i in poly] if uvs else [(0.0, 0.0)] * len(poly))


def catmull(points, n):
    p = [V(x) for x in points]
    q = [p[0] * 2 - p[1]] + p + [p[-1] * 2 - p[-2]]
    out = []
    for i in range(1, len(q) - 2):
        a, b, c, d = q[i - 1:i + 3]
        for k in range(n):
            t = k / n
            out.append(0.5 * ((2 * b) + (c - a) * t + (2 * a - 5 * b + 4 * c - d) * t * t + (3 * b - a - 3 * c + d) * t ** 3))
    return out + [p[-1]]


def tube(points, radius, mat, color, weights, seg=12, sub=6, w=1.0, h=1.0):
    path = catmull(points, sub)
    if not callable(radius):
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
        r = radius(i / (len(path) - 1))
        pts += [p + (side * cos(tau * k / seg) * w + n * sin(tau * k / seg) * h) * r for k in range(seg)]
    for i in range(len(path) - 1):
        for k in range(seg):
            a, b = i * seg + k, i * seg + (k + 1) % seg
            polys.append((a, b, b + seg, a + seg))
    polys.append(tuple(reversed(range(seg))))
    polys.append(tuple(range(len(pts) - seg, len(pts))))
    emit(pts, polys, mat, color, weights)


def ball(loc, scale, mat, color, weights, rot=(0, 0, 0), warp=None, keep=None, thick=0.0, seg=20, rings=12):
    scale = (scale,) * 3 if isinstance(scale, (int, float)) else scale
    bm = bmesh.new()
    bmesh.ops.create_uvsphere(bm, u_segments=seg, v_segments=rings, radius=1)
    if keep:
        bmesh.ops.delete(bm, geom=[f for f in bm.faces if not keep(f.calc_center_median())], context="FACES")
    if warp:
        for v in bm.verts:
            v.co = v.co * warp(v.co)
    for v in bm.verts:
        v.co = V((v.co.x * scale[0], v.co.y * scale[1], v.co.z * scale[2]))
    if thick:
        bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
        bmesh.ops.solidify(bm, geom=list(bm.faces), thickness=-thick)
    bm.verts.index_update()
    turn = Euler(rot).to_matrix()
    emit(
        [v.co.copy() for v in bm.verts],
        [tuple(v.index for v in f.verts) for f in bm.faces],
        mat, color, weights, xf=lambda p: turn @ p + V(loc),
    )
    bm.free()


def torus(loc, major, minor, mat, color, weights, axis, seg=22, ring=6):
    turn = V(axis).to_track_quat("Z", "Y")
    pts = [
        V(((major + minor * cos(tau * j / ring)) * cos(tau * i / seg), (major + minor * cos(tau * j / ring)) * sin(tau * i / seg), minor * sin(tau * j / ring)))
        for i in range(seg) for j in range(ring)
    ]
    polys = [
        (i * ring + j, (i + 1) % seg * ring + j, (i + 1) % seg * ring + (j + 1) % ring, i * ring + (j + 1) % ring)
        for i in range(seg) for j in range(ring)
    ]
    emit(pts, polys, mat, color, weights, xf=lambda p: turn @ p + V(loc))


def fin(lead, trail, weights, spar_mat, spar_color, spar_r, n=10, m=6, billow=0.0, ribs=3):
    """Translucent membrane between two edges (UV u: root to tip, v: leading to trailing) with solid ribs."""
    a_path, b_path = catmull(lead, 8), catmull(trail, 8)

    def at(path, t):
        x = t * (len(path) - 1)
        i = min(int(x), len(path) - 2)
        return path[i].lerp(path[i + 1], x - i)

    def surface(t, s):
        a, b = at(a_path, t), at(b_path, t)
        nrm = (a_path[-1] - a_path[0]).cross(b - a)
        nrm = nrm.normalized() if nrm.length > 1e-5 else V((0, 0, 1))
        return a.lerp(b, s) + nrm * billow * sin(pi * s) * sin(pi * min(1, t * 1.1))

    pts = [surface(i / n, j / m) for i in range(n + 1) for j in range(m + 1)]
    uvs = [(i / n, j / m) for i in range(n + 1) for j in range(m + 1)]
    polys = [
        (i * (m + 1) + j, (i + 1) * (m + 1) + j, (i + 1) * (m + 1) + j + 1, i * (m + 1) + j + 1)
        for i in range(n) for j in range(m)
    ]
    emit(pts, polys, WING, WHITE, weights, uvs)
    tube([at(a_path, k / 6) for k in range(7)], lambda u: spar_r * (1 - 0.75 * u), spar_mat, spar_color, weights, 8, 2)
    for q in range(1, ribs):
        tube([surface(k / 4 * 0.96, q / ribs) for k in range(5)], lambda u: spar_r * 0.5 * (1 - 0.8 * u), spar_mat, spar_color, weights, 5, 2)


def skin(p):
    """Mottled teal, darker underneath and lighter along the back."""
    n = noise.noise(V(p) * 1.6) * 0.5 + 0.5
    c = mix(TEAL_DARK, TEAL_LIGHT, smooth(0.25, 0.75, n) * 0.75 + 0.12)
    shade = 0.62 + 0.38 * smooth(-0.9, 0.7, p[2])
    return tuple(x * shade for x in c)


# -----------------------------------------------------------------------------
# 3. Body, head, wings, tail
# -----------------------------------------------------------------------------
spine = [(1.15, 0, 0.25), (0.5, 0, 0.12), (-0.5, 0, 0), (-1.5, 0, 0.05), (-2.5, 0, 0.3), (-3.4, 0, 0.75), (-4.0, 0, 1.25)]
tube(spine, [0.5, 0.72, 0.80, 0.62, 0.40, 0.22, 0.12], BODY, skin, spine_weights, 18, 4, w=1.08, h=0.92)
tube([(x, y, z - 0.17) for x, y, z in spine[:5]], [0.40, 0.60, 0.68, 0.50, 0.28], BODY, BELLY, spine_weights, 16, 3, h=0.86)

head = rigid("Seeker_Head")
ball((1.75, 0, 0.55), (0.92, 0.86, 0.78), BODY, skin, head, warp=lambda c: 1 + 0.10 * max(0, c.x) - 0.10 * max(0, -c.z), seg=24, rings=16)
ball((2.42, 0, 0.34), (0.50, 0.50, 0.34), BODY, BELLY, head)
ball((2.86, 0, 0.47), (0.13, 0.17, 0.11), METAL, INK, head, seg=12, rings=8)
tube([(2.62, 0.42, 0.19), (2.84, 0.20, 0.15), (2.93, 0, 0.21), (2.84, -0.20, 0.15), (2.62, -0.42, 0.19)], lambda u: 0.045, METAL, INK, head, 6, 4)
ball((1.62, 0, 0.62), (0.80, 0.74, 0.80), BODY, CERAMIC, head, rot=(0, -0.35, 0), keep=lambda c: c.z > 0.70 and abs(c.y) < 0.55, thick=0.06, seg=18, rings=12)

for side, s in (("L", 1), ("R", -1)):
    eye_dir = V((0.80, s * 0.46, 0.18)).normalized()
    eye_pos = V((2.16, s * 0.50, 0.84))
    eye_bone = rigid(f"Seeker_Eye{side}")
    ball(eye_pos, 0.43, METAL, INK, head, seg=18, rings=12)
    torus(eye_pos + eye_dir * 0.27, 0.31, 0.056, METAL, STEEL, head, eye_dir)
    torus(eye_pos + eye_dir * 0.37, 0.185, 0.042, GLOW, WHITE, eye_bone, eye_dir, 24, 6)
    ball(eye_pos + eye_dir * 0.355 + V((0, 0, 0.17)), 0.065, BODY, WHITE, eye_bone, seg=8, rings=6)
    # Brow, grin corner and cheek
    ball((2.10, s * 0.50, 0.90), (0.50, 0.48, 0.50), BODY, skin, head, rot=(s * 0.22, -0.55, s * 0.3), keep=lambda c: c.z > 0.62)
    tube([(2.62, s * 0.42, 0.19), (2.50, s * 0.51, 0.27), (2.44, s * 0.56, 0.40)], lambda u: 0.045 * (1 - 0.6 * u), METAL, INK, head, 6, 3)
    ball((2.24, s * 0.68, 0.42), (0.12, 0.07, 0.09), BODY, CHEEK, head, seg=10, rings=6)

    # Ear fins on a steel joint
    ear = rigid(f"Seeker_Ear{side}")
    fin([(1.45, s * 0.45, 1.10), (0.9, s * 0.95, 1.85), (-0.1, s * 1.45, 2.35)],
        [(1.1, s * 0.55, 0.95), (0.35, s * 0.95, 1.25), (-0.35, s * 1.40, 2.05)], ear, BODY, TEAL_LIGHT, 0.11, n=8, m=4)
    torus((1.32, s * 0.52, 1.02), 0.20, 0.06, METAL, STEEL, head, (-0.3, s * 0.6, 0.8), 18, 6)

    # Front wings on a bionic shoulder
    root = rigid("Seeker_Root")
    wing = wing_weights(side)
    ball((0.35, s * 0.72, 0.22), 0.34, METAL, GRAPHITE, root, seg=16, rings=10)
    torus((0.35, s * 0.88, 0.25), 0.30, 0.07, METAL, STEEL, root, (0, s, 0.25), 22, 6)
    torus((0.35, s * 0.98, 0.27), 0.17, 0.05, GLOW, WHITE, root, (0, s, 0.25), 18, 6)
    fin([(0.55, s * 0.9, 0.3), (0.75, s * 2.0, 0.95), (0.25, s * 3.1, 1.40), (-0.75, s * 3.9, 1.35)],
        [(-0.35, s * 0.8, 0.15), (-0.75, s * 1.7, 0.62), (-1.0, s * 2.8, 1.10), (-0.85, s * 3.8, 1.33)], wing, METAL, STEEL, 0.10, n=14, m=8, billow=0.12, ribs=5)

    # Rear fins and tail flukes
    fin([(-1.9, s * 0.4, 0.1), (-2.3, s * 1.1, 0.05), (-3.0, s * 1.6, 0.2)],
        [(-2.4, s * 0.3, 0.2), (-2.8, s * 0.8, 0.2), (-3.05, s * 1.5, 0.22)], rigid(f"Seeker_Fin{side}"), METAL, STEEL, 0.06, n=6, m=4)
    fin([(-3.7, 0, 1.0), (-4.4, s * 0.7, 1.6), (-5.2, s * 1.0, 2.2)],
        [(-4.0, 0, 1.2), (-4.5, s * 0.3, 1.6), (-5.1, s * 0.9, 2.15)], rigid("Seeker_Tail3"), METAL, STEEL, 0.07, n=6, m=4)

# Spine plates, each with a glowing dot
for x, z, r in [(0.62, 0.12, 0.80), (-0.10, 0.03, 0.88), (-0.85, 0.0, 0.80), (-1.55, 0.06, 0.66), (-2.2, 0.2, 0.52)]:
    ball((x, 0, z), (r * 0.52, r * 1.04, r * 1.02), BODY, CERAMIC, spine_weights, rot=(0, -0.16, 0), keep=lambda c: c.z > 0.45, thick=0.06, seg=16, rings=10)
    ball((x, 0, z + r * 1.08), (0.13, 0.10, 0.06), GLOW, WHITE, spine_weights, seg=10, rings=6)

# Neck collar and tail thruster ring
torus((1.02, 0, 0.26), 0.60, 0.07, METAL, GRAPHITE, rigid("Seeker_Root"), (1, 0, 0.25), 28, 6)
torus((0.92, 0, 0.24), 0.645, 0.04, GLOW, WHITE, rigid("Seeker_Root"), (1, 0, 0.25), 28, 6)
torus((-3.3, 0, 0.70), 0.34, 0.08, METAL, STEEL, rigid("Seeker_Tail3"), (-1, 0, 0.75), 24, 6)
torus((-3.42, 0, 0.79), 0.27, 0.05, GLOW, WHITE, rigid("Seeker_Tail3"), (-1, 0, 0.75), 24, 6)

# Glowing freckles pressed into the skin
for s in (1, -1):
    for loc, bone, r in [
        ((2.02, s * 0.79, 0.30), head, 0.075), ((1.45, s * 0.83, 0.62), head, 0.06), ((1.66, s * 0.82, 0.22), head, 0.05),
        ((0.05, s * 0.86, 0.10), spine_weights, 0.075), ((-0.55, s * 0.85, 0.12), spine_weights, 0.055),
        ((-1.05, s * 0.76, -0.02), spine_weights, 0.065), ((-1.75, s * 0.58, 0.14), spine_weights, 0.05),
    ]:
        ball(loc, (r * 1.3, r * 0.6, r), GLOW, WHITE, bone, seg=8, rings=5)


# -----------------------------------------------------------------------------
# 4. Materials
# -----------------------------------------------------------------------------
def material(name, metallic, roughness, vertex_color, emission=None, strength=0.0, base=(1, 1, 1), alpha=1.0):
    mat = bpy.data.materials.new(name)
    mat.use_nodes = True
    nt = mat.node_tree
    bsdf = nt.nodes["Principled BSDF"]
    bsdf.inputs["Base Color"].default_value = (*base, 1)
    if vertex_color:
        node = nt.nodes.new("ShaderNodeVertexColor")
        node.layer_name = "Col"
        nt.links.new(node.outputs["Color"], bsdf.inputs["Base Color"])
    bsdf.inputs["Metallic"].default_value = metallic
    bsdf.inputs["Roughness"].default_value = roughness
    if emission:
        bsdf.inputs["Emission Color"].default_value = (*emission, 1)
        bsdf.inputs["Emission Strength"].default_value = strength
    if alpha < 1:
        bsdf.inputs["Alpha"].default_value = alpha
        mat.surface_render_method = "BLENDED"
    mat.use_backface_culling = alpha == 1
    return mat


GLOW_COLOR = linear("#7dffe9")
MATERIALS = [
    material("Mat_SeekerBody", 0.0, 0.32, True, linear("#1d5f6c"), 0.35),
    material("Mat_SeekerMetal", 0.85, 0.26, True),
    material("Mat_SeekerGlow", 0.0, 0.3, False, GLOW_COLOR, 3.0, GLOW_COLOR),
    material("Mat_SeekerWing", 0.0, 0.4, False, GLOW_COLOR, 1.0, GLOW_COLOR, 0.6),
]

# -----------------------------------------------------------------------------
# 5. Build the skinned mesh
# -----------------------------------------------------------------------------
arm_data = bpy.data.armatures.new("SeekerArmatureData")
arm = bpy.data.objects.new("SeekerArmature", arm_data)
bpy.context.collection.objects.link(arm)
bpy.context.view_layer.objects.active = arm
arm.select_set(True)
bpy.ops.object.mode_set(mode="EDIT")
for name, (pivot, parent) in BONES.items():
    bone = arm_data.edit_bones.new(name)
    bone.head = game(pivot)
    bone.tail = bone.head + V((0, 0, 0.4))
    bone.roll = 0.0
    bone.parent = arm_data.edit_bones[parent] if parent else None
bpy.ops.object.mode_set(mode="OBJECT")

mesh = bpy.data.meshes.new("Seeker_Mesh")
mesh.from_pydata([game(v) for v in verts], [], faces)
bm = bmesh.new()
bm.from_mesh(mesh)
bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
bm.to_mesh(mesh)
bm.free()
uv_layer = mesh.uv_layers.new(name="UVMap")
colors = mesh.color_attributes.new(name="Col", type="BYTE_COLOR", domain="CORNER")
for poly, mat, uvs in zip(mesh.polygons, face_mat, face_uv):
    poly.material_index = mat
    poly.use_smooth = True
    for loop, uv in zip(poly.loop_indices, uvs):
        uv_layer.data[loop].uv = uv
        colors.data[loop].color = (*vert_color[mesh.loops[loop].vertex_index], 1.0)
for mat in MATERIALS:
    mesh.materials.append(mat)

obj = bpy.data.objects.new("Seeker_Body", mesh)
bpy.context.collection.objects.link(obj)
obj.parent = arm
for name in BONES:
    obj.vertex_groups.new(name=name)
for index, weights in enumerate(vert_weights):
    for name, weight in weights.items():
        if weight > 1e-4:
            obj.vertex_groups[name].add([index], weight, "REPLACE")
obj.modifiers.new(name="Armature", type="ARMATURE").object = arm

# -----------------------------------------------------------------------------
# 6. Export self-contained embedded glTF
# -----------------------------------------------------------------------------
output_dir = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "assets", "meshes")
gltf_path = os.path.join(output_dir, "seeker.gltf")
bin_path = os.path.join(output_dir, "seeker.bin")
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
print(f"Exported {gltf_path}: {os.path.getsize(gltf_path)} bytes, {sum(len(p) - 2 for p in faces)} triangles, "
      f"{len(verts)} vertices, {len(gltf['meshes'][0]['primitives'])} primitives")
