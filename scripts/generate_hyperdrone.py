#!/usr/bin/env python3
"""
generate_hyperdrone.py
Generates the "HyperDrone" anti-grav hover racer 3D model for vector.rush in Blender
and exports it as a self-contained embedded glTF at:
  assets/meshes/hyperdrone.gltf

Coordinate system:
  Blender: Front = -Y, Rear = +Y, Left = +X, Right = -X, Up = +Z, Ground = Z=0.0
  glTF (Y-up export): Front = +Z, Rear = -Z, Left = +X, Right = -X, Up = +Y, Ground = Y=0.0

Materials:
  - Mat_DroneNeon: Player-selected neon accent color (defaults to vibrant yellow matching blueprint).
  - Mat_DroneShell: Satin aerospace silver-titanium monocoque body & thruster armor.
  - Mat_DroneShellSec: Secondary gunmetal-titanium recessed panels, frame & belly keel.
  - Mat_DroneDarkFrame: Matte graphite/carbon structural chassis, intake bays, struts, nozzles.
  - Mat_DroneMetal: Brushed chrome/alloy hydraulic pistons, gimbal joints, conduits, hoses.
  - Mat_DroneCanopy: Tinted reflective smoked-glass cockpit visor.
  - Mat_DroneHeadlight: High-intensity circular white-blue nose projector LED.
  - Mat_DroneNozzleGlow: Glowing cyan-white plasma core deep inside each thruster nozzle.
  - Mat_DronePlumeCore: Bright inner afterburner plasma cone (upgraded to GLSL shader in Three.js).
  - Mat_DronePlumeOuter: Translucent electric blue-violet plasma envelope (upgraded in Three.js).

Named Sub-Nodes for Articulation in Three.js:
  - HyperDrone_Chassis (parent of body + 4 thrusters for subtle hover bob, pitch & bank roll)
  - Drone_ThrusterFL / FR / RL / RR (pivoted cleanly at each nacelle gimbal joint)
  - Drone_PlumeFL / FR / RL / RR (pivoted at each nozzle exit for dynamic flame length/flicker)
"""

import bpy
import bmesh
import math
import os
import sys
import json
import base64
from mathutils import Vector, Matrix, Euler

# -----------------------------------------------------------------------------
# 1. Reset Scene
# -----------------------------------------------------------------------------
bpy.ops.wm.read_factory_settings(use_empty=True)


def create_pbr_material(
    name,
    base_rgb,
    roughness=0.30,
    metallic=0.35,
    emissive_rgb=(0.0, 0.0, 0.0),
    emissive_strength=0.0,
    alpha=1.0,
):
    mat = bpy.data.materials.new(name)
    if mat.node_tree is None and hasattr(mat, "use_nodes"):
        mat.use_nodes = True
    bsdf = mat.node_tree.nodes.get("Principled BSDF")
    if bsdf:
        bsdf.inputs["Base Color"].default_value = (*base_rgb, 1.0)
        bsdf.inputs["Roughness"].default_value = roughness
        bsdf.inputs["Metallic"].default_value = metallic
        if "Alpha" in bsdf.inputs:
            bsdf.inputs["Alpha"].default_value = alpha
        if "Emission Color" in bsdf.inputs:
            bsdf.inputs["Emission Color"].default_value = (*emissive_rgb, 1.0)
        elif "Emission" in bsdf.inputs:
            bsdf.inputs["Emission"].default_value = (*emissive_rgb, 1.0)
        if "Emission Strength" in bsdf.inputs:
            bsdf.inputs["Emission Strength"].default_value = emissive_strength
    if alpha < 0.999 and hasattr(mat, "blend_method"):
        mat.blend_method = "BLEND"
    return mat


mat_shell = create_pbr_material(
    "Mat_DroneShell",
    (0.94, 0.96, 0.99),
    roughness=0.24,
    metallic=0.26,
    emissive_rgb=(0.24, 0.26, 0.29),
    emissive_strength=0.26,
)
mat_shell_sec = create_pbr_material(
    "Mat_DroneShellSec",
    (0.36, 0.40, 0.46),
    roughness=0.34,
    metallic=0.68,
    emissive_rgb=(0.04, 0.05, 0.06),
    emissive_strength=0.08,
)
mat_dark_frame = create_pbr_material(
    "Mat_DroneDarkFrame",
    (0.08, 0.095, 0.125),
    roughness=0.44,
    metallic=0.55,
)
mat_metal = create_pbr_material(
    "Mat_DroneMetal",
    (0.62, 0.67, 0.75),
    roughness=0.20,
    metallic=0.88,
    emissive_rgb=(0.05, 0.06, 0.08),
    emissive_strength=0.08,
)
mat_canopy = create_pbr_material(
    "Mat_DroneCanopy",
    (0.14, 0.22, 0.30),
    roughness=0.08,
    metallic=0.80,
    emissive_rgb=(0.06, 0.16, 0.24),
    emissive_strength=0.22,
)
# Dynamically recolored to player's color selection in Three.js
mat_neon = create_pbr_material(
    "Mat_DroneNeon",
    (1.0, 0.92, 0.06),
    roughness=0.14,
    metallic=0.06,
    emissive_rgb=(1.0, 0.88, 0.04),
    emissive_strength=3.6,
)
mat_headlight = create_pbr_material(
    "Mat_DroneHeadlight",
    (0.92, 0.98, 1.0),
    roughness=0.04,
    metallic=0.0,
    emissive_rgb=(0.78, 0.95, 1.0),
    emissive_strength=9.5,
)
mat_taillight = create_pbr_material(
    "Mat_DroneTailLight",
    (0.95, 0.04, 0.03),
    roughness=0.14,
    metallic=0.04,
    emissive_rgb=(1.0, 0.02, 0.01),
    emissive_strength=5.0,
)
mat_brakelight = create_pbr_material(
    "Mat_DroneBrakeLight",
    (0.28, 0.02, 0.02),
    roughness=0.14,
    metallic=0.12,
    emissive_rgb=(1.0, 0.03, 0.015),
    emissive_strength=0.4,
)
mat_nozzle_glow = create_pbr_material(
    "Mat_DroneNozzleGlow",
    (0.70, 0.92, 1.0),
    roughness=0.08,
    metallic=0.0,
    emissive_rgb=(0.35, 0.68, 1.0),
    emissive_strength=6.8,
)
mat_plume_core = create_pbr_material(
    "Mat_DronePlumeCore",
    (0.88, 0.97, 1.0),
    roughness=0.05,
    metallic=0.0,
    emissive_rgb=(0.55, 0.88, 1.0),
    emissive_strength=8.0,
    alpha=0.90,
)
mat_plume_outer = create_pbr_material(
    "Mat_DronePlumeOuter",
    (0.32, 0.44, 1.0),
    roughness=0.10,
    metallic=0.0,
    emissive_rgb=(0.38, 0.42, 1.0),
    emissive_strength=5.2,
    alpha=0.45,
)

# -----------------------------------------------------------------------------
# 2. Core Dimensions & Gimbal Pivot Coordinates (Blender XYZ: Front=-Y, Up=+Z)
# -----------------------------------------------------------------------------
# Front Thruster Pivots (Lower, wider muscular hover stance matching Front & Top Views)
FRONT_POD_X = 1.98
FRONT_POD_Y = -2.22
FRONT_POD_Z = 1.04

# Rear Thruster Pivots (Higher, slightly narrower aft stance matching Back & Front Views)
REAR_POD_X = 1.82
REAR_POD_Y = 2.44
REAR_POD_Z = 1.56

# -----------------------------------------------------------------------------
# 3. Geometry Utility Helpers
# -----------------------------------------------------------------------------
def link_mesh_obj(name, bm, mat, location=(0.0, 0.0, 0.0), smooth=True, parent=None):
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    mesh = bpy.data.meshes.new(name)
    bm.to_mesh(mesh)
    bm.free()
    mesh.materials.append(mat)
    if smooth:
        for poly in mesh.polygons:
            poly.use_smooth = True
    obj = bpy.data.objects.new(name, mesh)
    obj.location = location
    bpy.context.collection.objects.link(obj)
    if parent is not None:
        obj.parent = parent
    return obj


def join_objects(name, objs, location=(0.0, 0.0, 0.0), parent=None):
    if not objs:
        return None
    bpy.ops.object.select_all(action="DESELECT")
    for o in objs:
        o.select_set(True)
    bpy.context.view_layer.objects.active = objs[0]
    bpy.ops.object.join()
    joined = bpy.context.active_object
    joined.name = name
    loc_vec = Vector(location)
    if (joined.location - loc_vec).length > 1e-6:
        bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)
        for v in joined.data.vertices:
            v.co -= loc_vec
        joined.data.update()
        joined.location = loc_vec
    if parent is not None:
        joined.parent = parent
    return joined


def eval_piecewise_smooth(pts, y):
    if y <= pts[0][0]:
        return pts[0][1]
    if y >= pts[-1][0]:
        return pts[-1][1]
    for i in range(len(pts) - 1):
        y0, v0 = pts[i]
        y1, v1 = pts[i + 1]
        if y0 <= y <= y1:
            t = (y - y0) / max(1e-6, (y1 - y0))
            if i == 0:
                m0 = (v1 - v0) / max(1e-6, y1 - y0)
            else:
                yp, vp = pts[i - 1]
                s0 = (v0 - vp) / max(1e-6, y0 - yp)
                s1 = (v1 - v0) / max(1e-6, y1 - y0)
                m0 = 0.5 * (s0 + s1) if s0 * s1 > 0 else 0.0
            if i + 2 >= len(pts):
                m1 = (v1 - v0) / max(1e-6, y1 - y0)
            else:
                yn, vn = pts[i + 2]
                s0 = (v1 - v0) / max(1e-6, y1 - y0)
                s1 = (vn - v1) / max(1e-6, yn - y1)
                m1 = 0.5 * (s0 + s1) if s0 * s1 > 0 else 0.0
            h = y1 - y0
            t2 = t * t
            t3 = t2 * t
            h00 = 2 * t3 - 3 * t2 + 1
            h10 = t3 - 2 * t2 + t
            h01 = -2 * t3 + 3 * t2
            h11 = t3 - t2
            return h00 * v0 + h10 * h * m0 + h01 * v1 + h11 * h * m1
    return pts[-1][1]


def build_loft_bm(rings, closed_ring=True, cap_start=True, cap_end=True):
    bm = bmesh.new()
    bm_rings = []
    for ring in rings:
        bm_rings.append([bm.verts.new(p) for p in ring])
    bm.verts.ensure_lookup_table()
    n_ring = len(rings[0])
    for r_idx in range(len(bm_rings) - 1):
        r0 = bm_rings[r_idx]
        r1 = bm_rings[r_idx + 1]
        seg_count = n_ring if closed_ring else n_ring - 1
        for k in range(seg_count):
            kn = (k + 1) % n_ring
            try:
                bm.faces.new((r0[k], r0[kn], r1[kn], r1[k]))
            except ValueError:
                pass
    if cap_start and closed_ring and n_ring >= 3:
        center = sum(rings[0], Vector((0, 0, 0))) / n_ring
        vc = bm.verts.new(center)
        r0 = bm_rings[0]
        for k in range(n_ring):
            kn = (k + 1) % n_ring
            try:
                bm.faces.new((vc, r0[kn], r0[k]))
            except ValueError:
                pass
    if cap_end and closed_ring and n_ring >= 3:
        center = sum(rings[-1], Vector((0, 0, 0))) / n_ring
        vc = bm.verts.new(center)
        rn = bm_rings[-1]
        for k in range(n_ring):
            kn = (k + 1) % n_ring
            try:
                bm.faces.new((vc, rn[k], rn[kn]))
            except ValueError:
                pass
    return bm


def add_cylinder_between(bm, p0, p1, r0, r1=None, segs=12, cap=True):
    if r1 is None:
        r1 = r0
    v0 = Vector(p0)
    v1 = Vector(p1)
    axis = v1 - v0
    length = axis.length
    if length < 1e-6:
        return
    z_dir = axis.normalized()
    ref = Vector((0, 0, 1)) if abs(z_dir.z) < 0.92 else Vector((1, 0, 0))
    x_dir = ref.cross(z_dir).normalized()
    y_dir = z_dir.cross(x_dir).normalized()

    ring0 = []
    ring1 = []
    for i in range(segs):
        ang = 2.0 * math.pi * i / segs
        ca, sa = math.cos(ang), math.sin(ang)
        rad_dir = x_dir * ca + y_dir * sa
        ring0.append(bm.verts.new(v0 + rad_dir * r0))
        ring1.append(bm.verts.new(v1 + rad_dir * r1))

    for i in range(segs):
        inext = (i + 1) % segs
        try:
            bm.faces.new((ring0[i], ring0[inext], ring1[inext], ring1[i]))
        except ValueError:
            pass

    if cap:
        c0 = bm.verts.new(v0)
        c1 = bm.verts.new(v1)
        for i in range(segs):
            inext = (i + 1) % segs
            try:
                bm.faces.new((c0, ring0[inext], ring0[i]))
                bm.faces.new((c1, ring1[i], ring1[inext]))
            except ValueError:
                pass


def add_chamfered_box(bm, center, size, bevel_frac=0.14, rot_euler=(0.0, 0.0, 0.0)):
    sx, sy, sz = size
    temp = bmesh.new()
    bmesh.ops.create_cube(temp, size=1.0)
    for v in temp.verts:
        v.co.x *= sx
        v.co.y *= sy
        v.co.z *= sz
    if bevel_frac > 0.0:
        min_dim = min(sx, sy, sz)
        bmesh.ops.bevel(
            temp,
            geom=list(temp.edges),
            offset=min_dim * bevel_frac,
            segments=2,
            affect="EDGES",
            clamp_overlap=True,
        )
    rot_mat = Euler(rot_euler, "XYZ").to_matrix().to_4x4()
    trans_mat = Matrix.Translation(Vector(center))
    xf = trans_mat @ rot_mat
    vert_map = {}
    for v in temp.verts:
        vert_map[v.index] = bm.verts.new(xf @ v.co)
    for f in temp.faces:
        try:
            bm.faces.new([vert_map[v.index] for v in f.verts])
        except ValueError:
            pass
    temp.free()


def add_swept_ribbon(bm, pts, widths, thicknesses, up_vecs=None, closed_loop=False):
    n = len(pts)
    if n < 2:
        return
    rings = []
    for i in range(n):
        p = pts[i]
        if i == 0:
            tang = (pts[1] - pts[0]).normalized()
        elif i == n - 1:
            tang = (pts[-1] - pts[-2]).normalized()
        else:
            tang = (pts[i + 1] - pts[i - 1]).normalized()
        if up_vecs is not None:
            up = up_vecs[i].normalized()
        else:
            up = Vector((0.0, 0.0, 1.0))
        if abs(tang.dot(up)) > 0.96:
            up = Vector((1.0, 0.0, 0.0))
        side = tang.cross(up).normalized()
        true_up = side.cross(tang).normalized()
        hw = widths[i] * 0.5
        ht = thicknesses[i] * 0.5
        rings.append([
            p - side * hw + true_up * ht,
            p + side * hw + true_up * ht,
            p + side * hw - true_up * ht,
            p - side * hw - true_up * ht,
        ])

    bm_rings = [[bm.verts.new(v) for v in ring] for ring in rings]
    seg_count = n if closed_loop else n - 1
    for i in range(seg_count):
        r0 = bm_rings[i]
        r1 = bm_rings[(i + 1) % n]
        for k in range(4):
            kn = (k + 1) % 4
            try:
                bm.faces.new((r0[k], r0[kn], r1[kn], r1[k]))
            except ValueError:
                pass
    if not closed_loop:
        try:
            bm.faces.new((bm_rings[0][3], bm_rings[0][2], bm_rings[0][1], bm_rings[0][0]))
            bm.faces.new((bm_rings[-1][0], bm_rings[-1][1], bm_rings[-1][2], bm_rings[-1][3]))
        except ValueError:
            pass


def add_tube_path(bm, pts, radius, segs=8):
    n = len(pts)
    if n < 2:
        return
    bm_rings = []
    for i in range(n):
        p = Vector(pts[i])
        if i == 0:
            t = (Vector(pts[1]) - p).normalized()
        elif i == n - 1:
            t = (p - Vector(pts[-2])).normalized()
        else:
            t = (Vector(pts[i + 1]) - Vector(pts[i - 1])).normalized()
        ref = Vector((0, 0, 1)) if abs(t.z) < 0.92 else Vector((1, 0, 0))
        u = ref.cross(t).normalized()
        v = t.cross(u).normalized()
        ring = []
        for s in range(segs):
            a = 2.0 * math.pi * s / segs
            ring.append(bm.verts.new(p + (u * math.cos(a) + v * math.sin(a)) * radius))
        bm_rings.append(ring)
    for i in range(n - 1):
        r0, r1 = bm_rings[i], bm_rings[i + 1]
        for s in range(segs):
            sn = (s + 1) % segs
            try:
                bm.faces.new((r0[s], r0[sn], r1[sn], r1[s]))
            except ValueError:
                pass


# -----------------------------------------------------------------------------
# 4. Root & Chassis Hierarchy
# -----------------------------------------------------------------------------
root_empty = bpy.data.objects.new("HyperDrone_Root", None)
root_empty.location = (0.0, 0.0, 0.0)
bpy.context.collection.objects.link(root_empty)

chassis_empty = bpy.data.objects.new("HyperDrone_Chassis", None)
chassis_empty.location = (0.0, 0.0, 0.0)
bpy.context.collection.objects.link(chassis_empty)
chassis_empty.parent = root_empty

body_parts = []

# -----------------------------------------------------------------------------
# 5. Sculpted Main Fuselage (Multi-Station Aerospace Stealth Monocoque)
# -----------------------------------------------------------------------------
# Half-width at main chine (flares sharply at swept diamond hips Y=+0.72 like Top View!)
HULL_WIDTH_PTS = [
    (-4.04, 0.44),
    (-3.68, 0.64),
    (-3.00, 0.78),
    (-2.05, 0.86),
    (-1.05, 0.96),
    ( 0.00, 1.26),
    ( 0.72, 1.38),   # Widest swept stealth-diamond hip shoulders
    ( 1.50, 1.20),
    ( 2.45, 0.96),
    ( 3.25, 0.78),
    ( 3.72, 0.56),
    ( 3.96, 0.24),
]

# Sleek low-slung upper roof deck height
HULL_TOP_PTS = [
    (-4.04, 1.44),
    (-3.55, 1.56),
    (-2.55, 1.72),
    (-1.45, 1.90),
    (-0.20, 2.18),
    ( 0.72, 2.26),
    ( 1.65, 2.14),
    ( 2.60, 1.98),
    ( 3.40, 1.84),
    ( 3.82, 1.68),
    ( 3.96, 1.52),
]

# Lower keel height (anti-grav hover clearance ~0.76..0.96)
HULL_BOT_PTS = [
    (-4.04, 0.96),
    (-3.50, 0.82),
    (-2.50, 0.80),
    (-1.20, 0.80),
    ( 0.20, 0.82),
    ( 1.40, 0.86),
    ( 2.45, 0.94),
    ( 3.30, 1.06),
    ( 3.76, 1.22),
    ( 3.96, 1.38),
]


def side_recess_factor(y):
    if y < -1.85 or y > 1.35:
        return 0.0
    if y < -1.15:
        t = (y + 1.85) / 0.70
        return t * t * (3.0 - 2.0 * t)
    if y > 0.65:
        t = (1.35 - y) / 0.70
        return t * t * (3.0 - 2.0 * t)
    return 1.0


def eval_hull_cross_section(y):
    """Returns key right/left half-ring control points (X>=0) at station y."""
    hw = eval_piecewise_smooth(HULL_WIDTH_PTS, y)
    zt = eval_piecewise_smooth(HULL_TOP_PTS, y)
    zb = eval_piecewise_smooth(HULL_BOT_PTS, y)
    zm = zb + (zt - zb) * 0.44
    zh = zt - zb
    recess = side_recess_factor(y)

    crown_w = hw * 0.42
    shoulder_w = hw * 0.85
    chine_w = hw * (1.0 - 0.10 * recess)
    lower_cheek_w = hw * (0.76 - 0.24 * recess)
    keel_w = hw * 0.42

    z_crown_edge = zt - zh * 0.055
    z_shoulder = zt - zh * 0.21
    z_chine = zm + zh * 0.08
    z_lower_cheek = zb + zh * 0.20
    z_keel_edge = zb + zh * 0.04

    # 7 half-profile stations from top center (0) to bottom center (6)
    return [
        (0.0,           zt),             # 0: top center
        (crown_w,       z_crown_edge),   # 1: crown edge
        (shoulder_w,    z_shoulder),     # 2: upper shoulder
        (chine_w,       z_chine),        # 3: sharp main chine
        (lower_cheek_w, z_lower_cheek),  # 4: lower cheek
        (keel_w,        z_keel_edge),    # 5: keel edge
        (0.0,           zb),             # 6: bottom center
    ]


def hull_surface_pt_and_normal(sx, y, seg_idx, frac, outward_offset=0.0):
    """
    Evaluates a point lying EXACTLY on the lofted fuselage surface between profile
    indices seg_idx and seg_idx+1, plus its outward unit normal! Eliminates any floating ribbons.
    """
    prof = eval_hull_cross_section(y)
    x0, z0 = prof[seg_idx]
    x1, z1 = prof[seg_idx + 1]
    x = x0 + (x1 - x0) * frac
    z = z0 + (z1 - z0) * frac
    # Tangent along profile from top->bottom is (dx, dz); outward normal in (+X, +Z) plane is (-dz, +dx)
    dx = x1 - x0
    dz = z1 - z0
    nx = -dz
    nz = dx
    nlen = math.hypot(nx, nz) or 1.0
    nx /= nlen
    nz /= nlen
    normal = Vector((sx * nx, 0.0, nz)).normalized()
    pt = Vector((sx * x, y, z)) + normal * outward_offset
    return pt, normal


def build_main_fuselage():
    y_stations = [
        -4.04, -3.88, -3.60, -3.20, -2.70, -2.18, -1.70, -1.25, -0.75,
        -0.25,  0.25,  0.72,  1.20,  1.65,  2.10,  2.55,  3.00,  3.38,
         3.68,  3.86,  3.96,
    ]
    rings = []
    for y in y_stations:
        prof = eval_hull_cross_section(y)
        ring = [Vector((prof[0][0], y, prof[0][1]))]
        for idx in range(1, 6):
            ring.append(Vector((prof[idx][0], y, prof[idx][1])))
        ring.append(Vector((prof[6][0], y, prof[6][1])))
        for idx in range(5, 0, -1):
            ring.append(Vector((-prof[idx][0], y, prof[idx][1])))
        rings.append(ring)

    bm_hull = build_loft_bm(rings, closed_ring=True, cap_start=True, cap_end=True)
    body_parts.append(link_mesh_obj("Drone_MainHull", bm_hull, mat_shell, smooth=True))

    # Forward jutting chin aero lip / splitter under the nose (Side View tip!)
    chin_rings = [
        [
            Vector(( 0.0,  -4.26, 0.88)),
            Vector(( 0.42, -4.18, 0.90)),
            Vector(( 0.46, -4.14, 0.81)),
            Vector(( 0.0,  -4.22, 0.79)),
            Vector((-0.46, -4.14, 0.81)),
            Vector((-0.42, -4.18, 0.90)),
        ],
        [
            Vector(( 0.0,  -3.60, 1.00)),
            Vector(( 0.62, -3.60, 0.96)),
            Vector(( 0.56, -3.60, 0.79)),
            Vector(( 0.0,  -3.60, 0.78)),
            Vector((-0.56, -3.60, 0.79)),
            Vector((-0.62, -3.60, 0.96)),
        ],
    ]
    bm_chin = build_loft_bm(chin_rings, closed_ring=True, cap_start=True, cap_end=True)
    body_parts.append(link_mesh_obj("Drone_NoseChin", bm_chin, mat_shell, smooth=True))

    # Sculpted rounded metallic rear tail dome & side shoulder thruster-mount housings (Back View!)
    bm_tail = bmesh.new()
    bmesh.ops.create_uvsphere(bm_tail, u_segments=22, v_segments=14, radius=0.44)
    for v in bm_tail.verts:
        v.co.x *= 1.12
        v.co.y *= 1.38
        v.co.z *= 0.96
        v.co += Vector((0.0, 3.68, 1.48))
    body_parts.append(link_mesh_obj("Drone_TailDome", bm_tail, mat_shell, smooth=True))

    # Twin horizontal cylindrical mechanical pods flanking the tail dome (Back View!)
    bm_tail_pods = bmesh.new()
    for sx in (1.0, -1.0):
        add_cylinder_between(
            bm_tail_pods,
            (sx * 0.42, 3.44, 1.50),
            (sx * 0.96, 3.36, 1.52),
            0.24,
            0.20,
            segs=16,
            cap=True,
        )
        add_cylinder_between(
            bm_tail_pods,
            (sx * 0.68, 3.55, 1.50),
            (sx * 0.68, 3.74, 1.50),
            0.20,
            0.16,
            segs=14,
            cap=True,
        )
    body_parts.append(link_mesh_obj("Drone_TailShoulderPods", bm_tail_pods, mat_shell, smooth=True))


build_main_fuselage()

# -----------------------------------------------------------------------------
# 6. Nose Hexagonal Headlight Shroud + Twin Angular Chin Intakes (Front View)
# -----------------------------------------------------------------------------
def build_nose_headlight_and_intakes():
    # Sculpted silver hexagonal collar protruding cleanly ahead of Y=-4.04 hull cap (ZERO z-fighting!)
    z_center = 1.19
    hex_r_outer = 0.44
    hex_r_inner = 0.36
    ring_back = []
    ring_front_out = []
    ring_front_in = []
    ring_recess = []
    for i in range(6):
        ang = math.radians(60.0 * i)
        ca, sa = math.cos(ang), math.sin(ang)
        ring_back.append(Vector((ca * (hex_r_outer + 0.04) * 1.08, -3.96, z_center + sa * (hex_r_outer + 0.04) * 0.86)))
        ring_front_out.append(Vector((ca * hex_r_outer * 1.08,     -4.17, z_center + sa * hex_r_outer * 0.86)))
        ring_front_in.append(Vector((ca * hex_r_inner * 1.06,      -4.17, z_center + sa * hex_r_inner * 0.84)))
        ring_recess.append(Vector((ca * (hex_r_inner * 0.92) * 1.06, -4.08, z_center + sa * (hex_r_inner * 0.92) * 0.84)))

    # Outer silver hex bezel lip
    bm_hex_bezel = build_loft_bm([ring_back, ring_front_out, ring_front_in], closed_ring=True, cap_start=False, cap_end=False)
    body_parts.append(link_mesh_obj("Drone_HeadlightBezel", bm_hex_bezel, mat_shell, smooth=False))

    # Recessed dark hexagonal reflector well (front at -4.165, back wall at -4.085, well clear of -4.04 hull!)
    bm_hex_dark = build_loft_bm([ring_front_in, ring_recess], closed_ring=True, cap_start=False, cap_end=True)
    body_parts.append(link_mesh_obj("Drone_HeadlightHousing", bm_hex_dark, mat_dark_frame, smooth=False))

    # Crisp glowing convex LED projector dome protruding cleanly at Y=-4.12..-4.17 (ZERO overlap!)
    bm_led = bmesh.new()
    bmesh.ops.create_uvsphere(bm_led, u_segments=20, v_segments=12, radius=0.22)
    for v in bm_led.verts:
        v.co.y *= 0.28
        v.co += Vector((0.0, -4.125, z_center))
    body_parts.append(link_mesh_obj("Drone_HeadlightLED", bm_led, mat_headlight, smooth=True))

    # Twin angular lower chin intake scoops flanking the nose (Front View!)
    bm_intake_frame = bmesh.new()
    bm_intake_dark = bmesh.new()
    for sx in (1.0, -1.0):
        add_chamfered_box(
            bm_intake_frame,
            (sx * 0.56, -3.72, 0.91),
            (0.46, 0.56, 0.27),
            bevel_frac=0.18,
            rot_euler=(0.08, sx * -0.10, sx * 0.18),
        )
        add_chamfered_box(
            bm_intake_dark,
            (sx * 0.57, -3.84, 0.91),
            (0.36, 0.38, 0.18),
            bevel_frac=0.12,
            rot_euler=(0.08, sx * -0.10, sx * 0.18),
        )
    body_parts.append(link_mesh_obj("Drone_ChinIntakeFrames", bm_intake_frame, mat_shell, smooth=True))
    body_parts.append(link_mesh_obj("Drone_ChinIntakesDark", bm_intake_dark, mat_dark_frame, smooth=False))


build_nose_headlight_and_intakes()

# -----------------------------------------------------------------------------
# 7. Deep Side Mechanical Intake Bays & Conduits (Side View Signature!)
# -----------------------------------------------------------------------------
def build_side_intake_bays():
    bm_bay = bmesh.new()
    bm_pipes = bmesh.new()
    bm_fairing = bmesh.new()

    for sx in (1.0, -1.0):
        add_chamfered_box(
            bm_bay,
            (sx * 0.84, -0.18, 1.18),
            (0.46, 2.75, 0.52),
            bevel_frac=0.18,
            rot_euler=(0.03, sx * -0.06, sx * -0.07),
        )
        # Sleek silver upper air-scoop brow overhanging the dark side bay
        add_chamfered_box(
            bm_fairing,
            (sx * 0.96, 0.18, 1.54),
            (0.54, 2.65, 0.20),
            bevel_frac=0.22,
            rot_euler=(0.04, sx * 0.18, sx * -0.12),
        )
        # Lower silver aero rocker rail running cleanly below the dark bay
        add_chamfered_box(
            bm_fairing,
            (sx * 0.88, -0.22, 0.86),
            (0.38, 2.80, 0.14),
            bevel_frac=0.20,
            rot_euler=(0.03, sx * -0.12, sx * -0.05),
        )
        # Internal horizontal chrome conduits & vertical cooling ribs inside the bay
        add_cylinder_between(
            bm_pipes,
            (sx * 0.98, -1.45, 1.24),
            (sx * 1.02,  0.98, 1.28),
            0.052,
            0.052,
            segs=10,
        )
        add_cylinder_between(
            bm_pipes,
            (sx * 0.96, -1.35, 1.06),
            (sx * 1.00,  0.92, 1.12),
            0.042,
            0.042,
            segs=10,
        )
        for ry in (-1.05, -0.55, -0.05, 0.45):
            add_chamfered_box(
                bm_pipes,
                (sx * 1.03, ry, 1.18),
                (0.06, 0.08, 0.40),
                bevel_frac=0.15,
            )

    body_parts.append(link_mesh_obj("Drone_SideIntakeBays", bm_bay, mat_dark_frame, smooth=True))
    body_parts.append(link_mesh_obj("Drone_SideBayFairings", bm_fairing, mat_shell, smooth=True))
    body_parts.append(link_mesh_obj("Drone_SideBayConduits", bm_pipes, mat_metal, smooth=True))


build_side_intake_bays()

# -----------------------------------------------------------------------------
# 8. Sleek Flush Faceted Cockpit Canopy + Dorsal Sensor Pod + Rear Spine
# -----------------------------------------------------------------------------
def build_canopy_and_dorsal_details():
    # Low-profile sleek faceted canopy visor matching Side & Front Views!
    canopy_ys = [-1.75, -1.25, -0.65, 0.00, 0.55, 0.88]
    canopy_rings = []
    for y in canopy_ys:
        t = (y + 1.75) / (0.88 + 1.75)
        arch = math.sin(t * math.pi)
        w_base = 0.22 + 0.34 * math.sin(min(1.0, t * 1.12) * math.pi)
        w_top = w_base * 0.62
        z_base = eval_piecewise_smooth(HULL_TOP_PTS, y) - 0.10
        z_peak = z_base + 0.08 + 0.18 * (arch ** 0.78)
        canopy_rings.append([
            Vector(( 0.0,    y, z_peak)),
            Vector(( w_top,  y, z_peak - 0.035)),
            Vector(( w_base, y, z_base)),
            Vector((-w_base, y, z_base)),
            Vector((-w_top,  y, z_peak - 0.035)),
        ])
    bm_canopy = build_loft_bm(canopy_rings, closed_ring=True, cap_start=True, cap_end=True)
    body_parts.append(link_mesh_obj("Drone_CanopyGlass", bm_canopy, mat_canopy, smooth=True))

    # Crisp metallic canopy frame mullions & windshield surround
    bm_frame = bmesh.new()
    add_swept_ribbon(
        bm_frame,
        [
            Vector((0.0, -1.68, 1.83)),
            Vector((0.0, -1.05, 2.08)),
            Vector((0.0, -0.35, 2.27)),
            Vector((0.0,  0.42, 2.32)),
        ],
        [0.055, 0.065, 0.075, 0.095],
        [0.04] * 4,
    )
    for sx in (1.0, -1.0):
        add_swept_ribbon(
            bm_frame,
            [
                Vector((sx * 0.26, -1.55, 1.82)),
                Vector((sx * 0.50, -0.75, 2.06)),
                Vector((sx * 0.54,  0.18, 2.19)),
                Vector((sx * 0.40,  0.84, 2.18)),
            ],
            [0.065, 0.075, 0.085, 0.075],
            [0.05] * 4,
        )
    body_parts.append(link_mesh_obj("Drone_CanopyFrame", bm_frame, mat_shell_sec, smooth=True))

    # Signature Dorsal Camera / Telemetry Sensor Pod (Front, Side, Back, Top Views!)
    bm_pod_shell = bmesh.new()
    bm_pod_dark = bmesh.new()
    add_chamfered_box(bm_pod_dark,  (0.0, 0.88, 2.30), (0.32, 0.52, 0.14), bevel_frac=0.16)
    add_chamfered_box(bm_pod_shell, (0.0, 0.86, 2.42), (0.40, 0.58, 0.18), bevel_frac=0.20)
    add_chamfered_box(bm_pod_dark,  (0.0, 0.57, 2.42), (0.28, 0.07, 0.10), bevel_frac=0.12)

    body_parts.append(link_mesh_obj("Drone_DorsalPods", bm_pod_shell, mat_shell, smooth=True))
    body_parts.append(link_mesh_obj("Drone_DorsalDark", bm_pod_dark, mat_dark_frame, smooth=False))


build_canopy_and_dorsal_details()

# -----------------------------------------------------------------------------
# 9. Four Articulated Outrigger Strut Assemblies (Front Lower + Rear Upper)
# -----------------------------------------------------------------------------
def build_outrigger_struts():
    bm_strut_dark = bmesh.new()
    bm_strut_metal = bmesh.new()
    bm_strut_shell = bmesh.new()

    for sx in (1.0, -1.0):
        # --- FRONT STRUT ASSEMBLY (Sweeps forward-outward & slightly DOWN to Front Pod!) ---
        f_hub = Vector((sx * FRONT_POD_X, FRONT_POD_Y, FRONT_POD_Z))
        f_root_fwd = Vector((sx * 0.72, -2.02, 1.24))
        f_root_aft = Vector((sx * 0.88, -1.12, 1.28))
        f_gimbal_in = Vector((sx * (FRONT_POD_X - 0.34), FRONT_POD_Y, FRONT_POD_Z + 0.04))

        add_cylinder_between(bm_strut_dark, f_root_aft, f_gimbal_in, 0.115, 0.095, segs=12)
        add_cylinder_between(bm_strut_dark, f_root_fwd, f_gimbal_in + Vector((0, -0.14, -0.02)), 0.095, 0.080, segs=12)
        add_cylinder_between(
            bm_strut_metal,
            f_root_aft + Vector((0.0, 0.08, -0.16)),
            f_gimbal_in + Vector((0.0, 0.08, -0.14)),
            0.055,
            0.048,
            segs=10,
        )
        add_chamfered_box(
            bm_strut_shell,
            (sx * 0.88, -1.62, 1.26),
            (0.32, 0.82, 0.34),
            bevel_frac=0.22,
            rot_euler=(0.0, sx * 0.22, sx * -0.18),
        )
        add_cylinder_between(
            bm_strut_metal,
            f_gimbal_in + Vector((-sx * 0.08, 0.0, -0.04)),
            f_hub,
            0.145,
            0.130,
            segs=14,
        )

        # --- REAR STRUT ASSEMBLY (Sweeps aft-outward horizontally to Rear Pod!) ---
        r_hub = Vector((sx * REAR_POD_X, REAR_POD_Y, REAR_POD_Z))
        r_root_fwd = Vector((sx * 0.96, 1.52, 1.58))
        r_root_aft = Vector((sx * 0.82, 2.66, 1.54))
        r_gimbal_in = Vector((sx * (REAR_POD_X - 0.34), REAR_POD_Y, REAR_POD_Z))

        add_cylinder_between(bm_strut_dark, r_root_fwd, r_gimbal_in + Vector((0.0, -0.16, 0.03)), 0.115, 0.095, segs=12)
        add_cylinder_between(bm_strut_dark, r_root_aft, r_gimbal_in + Vector((0.0,  0.14, 0.0)),  0.110, 0.092, segs=12)
        add_cylinder_between(
            bm_strut_metal,
            r_root_aft + Vector((0.0, 0.0, -0.16)),
            r_gimbal_in + Vector((0.0, 0.05, -0.14)),
            0.052,
            0.045,
            segs=10,
        )
        add_cylinder_between(
            bm_strut_metal,
            r_gimbal_in + Vector((-sx * 0.08, 0.0, 0.0)),
            r_hub,
            0.145,
            0.130,
            segs=14,
        )
        # Curved flexible power/fuel conduit hose visible behind rear struts in Top View!
        add_tube_path(
            bm_strut_metal,
            [
                (sx * 0.78, 2.98, 1.50),
                (sx * 1.18, 3.06, 1.48),
                (sx * 1.46, 2.86, 1.52),
                (sx * 1.58, 2.54, 1.55),
            ],
            radius=0.032,
            segs=8,
        )

    body_parts.append(link_mesh_obj("Drone_StrutsDark", bm_strut_dark, mat_dark_frame, smooth=True))
    body_parts.append(link_mesh_obj("Drone_StrutsMetal", bm_strut_metal, mat_metal, smooth=True))
    body_parts.append(link_mesh_obj("Drone_StrutCollars", bm_strut_shell, mat_shell_sec, smooth=True))


build_outrigger_struts()

# -----------------------------------------------------------------------------
# 10. Flush Surface-Conforming Player-Color Neon Accents (ZERO Floating Strips!)
# -----------------------------------------------------------------------------
def add_hull_neon_ribbon(bm_neon, sx, specs, widths, thickness=0.055):
    """
    specs: list of (y, seg_idx, frac) evaluated strictly on the lofted fuselage surface,
    embedded cleanly so inner half sits inside the hull and outer half glows flush!
    """
    pts = []
    ups = []
    for y, seg_idx, frac in specs:
        pt, nrm = hull_surface_pt_and_normal(sx, y, seg_idx, frac, outward_offset=0.004)
        pts.append(pt)
        ups.append(nrm)
    add_swept_ribbon(bm_neon, pts, widths, [thickness] * len(pts), up_vecs=ups)


def build_body_neon_accents():
    bm_neon = bmesh.new()

    for sx in (1.0, -1.0):
        # 1. Swept forward nose shoulder neon stripes flanking headlight (exact hull surface!)
        add_hull_neon_ribbon(
            bm_neon,
            sx,
            [
                (-3.92, 1, 0.62),
                (-3.55, 1, 0.58),
                (-3.00, 1, 0.55),
                (-2.45, 1, 0.54),
                (-1.90, 1, 0.52),
            ],
            [0.095, 0.135, 0.145, 0.125, 0.085],
            thickness=0.050,
        )

        # 2. Wide diagonal diamond-hip wing shoulder neon chevrons (Top, Front & Side Views!)
        add_hull_neon_ribbon(
            bm_neon,
            sx,
            [
                (-0.85, 1, 0.85),
                (-0.25, 1, 0.92),
                ( 0.35, 1, 0.95),
                ( 0.72, 1, 0.96),
                ( 1.25, 1, 0.92),
                ( 1.85, 1, 0.86),
                ( 2.40, 1, 0.80),
            ],
            [0.095, 0.155, 0.185, 0.195, 0.170, 0.135, 0.090],
            thickness=0.052,
        )

        # 3. Rear spine upper flank neon stripes (Top & Back Views!)
        add_hull_neon_ribbon(
            bm_neon,
            sx,
            [
                (0.75, 1, 0.25),
                (1.35, 1, 0.28),
                (2.05, 1, 0.30),
                (2.75, 1, 0.32),
                (3.30, 1, 0.34),
            ],
            [0.075, 0.095, 0.090, 0.075, 0.060],
            thickness=0.045,
        )

        # 4. Forward lower cheek neon accent slash (Side & Front Views!)
        add_hull_neon_ribbon(
            bm_neon,
            sx,
            [
                (-3.68, 2, 0.60),
                (-3.15, 2, 0.58),
                (-2.55, 2, 0.56),
            ],
            [0.075, 0.095, 0.075],
            thickness=0.045,
        )

    # Dorsal transverse chevron stripe flush behind canopy (Top View!)
    chev_ys = [(0.52, -0.44), (0.38, -0.20), (0.34, 0.0), (0.38, 0.20), (0.52, 0.44)]
    chev_pts = []
    for y, x in chev_ys:
        zt = eval_piecewise_smooth(HULL_TOP_PTS, y)
        drop = abs(x) * 0.14
        chev_pts.append(Vector((x, y, zt - drop + 0.005)))
    add_swept_ribbon(
        bm_neon,
        chev_pts,
        [0.085, 0.110, 0.120, 0.110, 0.085],
        [0.045] * 5,
        up_vecs=[Vector((0.0, 0.0, 1.0))] * 5,
    )

    body_parts.append(link_mesh_obj("Drone_BodyNeon", bm_neon, mat_neon, smooth=True))


build_body_neon_accents()


def build_rear_tail_and_brake_lights():
    bm_bezel = bmesh.new()
    bm_tail = bmesh.new()
    bm_brake_housing = bmesh.new()
    bm_brake_led = bmesh.new()

    # 1. Always-On Red Tail Lights:
    #    1a. Twin circular tail projectors capped onto the rear shoulder pods (|x| = 0.68 > 0.60 trail width)
    for sx in (1.0, -1.0):
        cx, cy, cz = sx * 0.68, 3.74, 1.50
        ring_defs = [
            (3.71, 0.162),
            (3.79, 0.155),
            (3.79, 0.124),
            (3.75, 0.118),
        ]
        segs = 18

        # Circular collar bezel directly via lofted rings around the pod endcap
        v_rings = []
        for ry, rr in ring_defs:
            v_ring = []
            for i in range(segs):
                ang = (i / segs) * 2.0 * math.pi
                v_ring.append(bm_bezel.verts.new((cx + math.cos(ang) * rr, ry, cz + math.sin(ang) * rr)))
            v_rings.append(v_ring)
        for r_idx in range(len(v_rings) - 1):
            r0, r1 = v_rings[r_idx], v_rings[r_idx + 1]
            for i in range(segs):
                ni = (i + 1) % segs
                try:
                    bm_bezel.faces.new((r0[i], r0[ni], r1[ni], r1[i]))
                except ValueError:
                    pass
        try:
            bm_bezel.faces.new(v_rings[-1])
        except ValueError:
            pass

        # Convex glowing ruby-red lens dome protruding at y = 3.775..3.816
        bm_dome = bmesh.new()
        bmesh.ops.create_uvsphere(bm_dome, u_segments=16, v_segments=10, radius=0.122)
        for v in bm_dome.verts:
            v.co.y *= 0.34
            v.co += Vector((cx, 3.775, cz))
        vert_map = {}
        for v in bm_dome.verts:
            vert_map[v] = bm_tail.verts.new(v.co)
        for f in bm_dome.faces:
            try:
                bm_tail.faces.new([vert_map[v] for v in f.verts])
            except ValueError:
                pass
        bm_dome.free()

        # 1b. Twin upper rear-deck swept crimson running-light blades (highly visible from Close Follow)
        add_hull_neon_ribbon(
            bm_bezel,
            sx,
            [
                (3.08, 1, 0.72),
                (3.34, 1, 0.72),
                (3.58, 1, 0.72),
                (3.74, 1, 0.72),
            ],
            [0.12, 0.14, 0.13, 0.10],
            thickness=0.055,
        )
        pts_slit = []
        ups_slit = []
        for yy in (3.08, 3.34, 3.58, 3.74):
            pt, nrm = hull_surface_pt_and_normal(sx, yy, 1, 0.72, outward_offset=0.024)
            pts_slit.append(pt)
            ups_slit.append(nrm)
        add_swept_ribbon(bm_tail, pts_slit, [0.068, 0.082, 0.076, 0.058], [0.048] * 4, up_vecs=ups_slit)

    # 2. Geometric Brake Lights (Dark smoked lens when cruising -> blazing red on brake):
    #    2a. High-mount arched center aero brake lightbar crowning Drone_TailDome (above 1.75m trail!)
    add_swept_ribbon(
        bm_brake_housing,
        [
            Vector((-0.46, 3.84, 1.78)),
            Vector((-0.24, 3.96, 1.88)),
            Vector(( 0.00, 4.02, 1.92)),
            Vector(( 0.24, 3.96, 1.88)),
            Vector(( 0.46, 3.84, 1.78)),
        ],
        [0.16, 0.20, 0.22, 0.20, 0.16],
        [0.14, 0.16, 0.16, 0.16, 0.14],
        up_vecs=[Vector((0.0, 0.72, 0.69)).normalized()] * 5,
    )
    add_swept_ribbon(
        bm_brake_led,
        [
            Vector((-0.41, 3.91, 1.80)),
            Vector((-0.21, 4.04, 1.90)),
            Vector(( 0.00, 4.11, 1.94)),
            Vector(( 0.21, 4.04, 1.90)),
            Vector(( 0.41, 3.91, 1.80)),
        ],
        [0.085, 0.11, 0.12, 0.11, 0.085],
        [0.075, 0.09, 0.095, 0.09, 0.075],
        up_vecs=[Vector((0.0, 0.78, 0.62)).normalized()] * 5,
    )

    #    2b. Twin outer rear shoulder brake light pods flanking the tail dome
    for sx in (1.0, -1.0):
        add_chamfered_box(
            bm_brake_housing,
            (sx * 0.92, 3.52, 1.56),
            (0.26, 0.18, 0.14),
            bevel_frac=0.14,
            rot_euler=(0.0, sx * -0.15, sx * 0.22),
        )
        add_chamfered_box(
            bm_brake_led,
            (sx * 0.94, 3.58, 1.57),
            (0.20, 0.10, 0.09),
            bevel_frac=0.12,
            rot_euler=(0.0, sx * -0.15, sx * 0.22),
        )

    body_parts.append(link_mesh_obj("Drone_RearLightBezels", bm_bezel, mat_dark_frame, smooth=True))
    body_parts.append(link_mesh_obj("Drone_TailLights", bm_tail, mat_taillight, smooth=True))
    body_parts.append(link_mesh_obj("Drone_BrakeLightHousings", bm_brake_housing, mat_dark_frame, smooth=True))
    body_parts.append(link_mesh_obj("Drone_BrakeLights", bm_brake_led, mat_brakelight, smooth=True))


build_rear_tail_and_brake_lights()

# Join all static fuselage/strut/canopy/neon parts into `HyperDrone_Body` under `HyperDrone_Chassis`
body_obj = join_objects("HyperDrone_Body", body_parts, location=(0.0, 0.0, 0.0), parent=chassis_empty)

# -----------------------------------------------------------------------------
# 11. Four Articulating Outrigger Thruster Pods (Beveled Recessed Intakes + Flushed Neon!)
# -----------------------------------------------------------------------------
def build_thruster_pod(name, plume_name, pivot_pos, side_sign, is_front):
    """
    Creates an articulated thruster nacelle pivoted cleanly at `pivot_pos`.
    Local coords inside nacelle:
      Front intake = -Y, Rear exhaust nozzle = +Y, Outer cheek = side_sign * +X, Up = +Z.
    """
    pod_len = 2.04 if is_front else 2.12
    half_l = pod_len * 0.5
    max_w = 0.39 if is_front else 0.36
    max_h = 0.43 if is_front else 0.40

    pod_parts = []

    # 1. Sculpted armored octagonal cowling shell WITH REAL RECESSED FRONT INTAKE CAVITY!
    # Outer ring walks from front intake inner lip -> outer front shroud rim -> mid-body -> rear taper
    def oct_ring(y, w, h, bevel=0.66):
        cw = w * bevel
        ch = h * bevel
        return [
            Vector(( 0.0, y,  h)),
            Vector(( cw,  y,  h * 0.94)),
            Vector(( w,   y,  ch)),
            Vector(( w,   y, -ch)),
            Vector(( cw,  y, -h * 0.94)),
            Vector(( 0.0, y, -h)),
            Vector((-cw,  y, -h * 0.94)),
            Vector((-w,   y, -ch)),
            Vector((-w,   y,  ch)),
            Vector((-cw,  y,  h * 0.94)),
        ]

    # Silver outer cowling shell with sharp front intake bezel lip folding inward!
    shell_rings = [
        oct_ring(-half_l + 0.14, max_w * 0.66, max_h * 0.68, 0.72),  # inner intake recess
        oct_ring(-half_l - 0.02, max_w * 0.78, max_h * 0.80, 0.72),  # crisp front intake bezel inner edge
        oct_ring(-half_l,        max_w * 0.88, max_h * 0.90, 0.68),  # crisp front intake outer rim
        oct_ring(-half_l + 0.28, max_w * 0.98, max_h * 1.00, 0.64),
        oct_ring( 0.00,          max_w * 1.02, max_h * 1.00, 0.62),
        oct_ring( half_l - 0.48, max_w * 0.94, max_h * 0.92, 0.64),
        oct_ring( half_l - 0.14, max_w * 0.78, max_h * 0.78, 0.68),
        oct_ring( half_l - 0.02, max_w * 0.68, max_h * 0.68, 0.70),
    ]
    bm_shell = build_loft_bm(shell_rings, closed_ring=True, cap_start=False, cap_end=True)
    pod_parts.append(link_mesh_obj(f"{name}_Shell", bm_shell, mat_shell, smooth=True))

    # Recessed dark intake backplate & side liner tucked cleanly INSIDE the silver bezel!
    intake_rings = [
        oct_ring(-half_l + 0.05, max_w * 0.68, max_h * 0.70, 0.72),
        oct_ring(-half_l + 0.24, max_w * 0.62, max_h * 0.64, 0.72),
    ]
    bm_intake = build_loft_bm(intake_rings, closed_ring=True, cap_start=False, cap_end=True)
    pod_parts.append(link_mesh_obj(f"{name}_IntakeWell", bm_intake, mat_dark_frame, smooth=False))

    # Crisp horizontal metallic intake vanes recessed cleanly inside the intake mouth!
    bm_vanes = bmesh.new()
    for vz in (-0.13, 0.0, 0.13):
        add_chamfered_box(bm_vanes, (0.0, -half_l + 0.06, vz), (max_w * 1.24, 0.14, 0.032), bevel_frac=0.14)
    # Chrome gimbal hub spindle on inner flank
    add_cylinder_between(
        bm_vanes,
        (-side_sign * (max_w * 0.80), 0.0, 0.0),
        (-side_sign * (max_w * 1.14), 0.0, 0.0),
        0.155,
        0.135,
        segs=14,
    )
    pod_parts.append(link_mesh_obj(f"{name}_Hardware", bm_vanes, mat_metal, smooth=True))

    # 2. Secondary gunmetal armored top dorsal plate & inner gimbal collar
    bm_sec = bmesh.new()
    add_chamfered_box(bm_sec, (0.0, -0.02, max_h * 0.90), (max_w * 0.84, pod_len * 0.66, 0.12), bevel_frac=0.22)
    add_chamfered_box(bm_sec, (-side_sign * max_w * 0.84, 0.0, 0.0), (0.18, 0.54, 0.42), bevel_frac=0.22)
    pod_parts.append(link_mesh_obj(f"{name}_SecArmor", bm_sec, mat_shell_sec, smooth=True))

    # 3. Rear multi-ring vectored thrust nozzle bell + blazing cyan-blue plasma throat (Back View!)
    bm_nozzle = bmesh.new()
    nozzle_r_outer = max_w * 0.78
    nozzle_r_exit = max_w * 0.68
    nozzle_y0 = half_l - 0.10
    nozzle_y1 = half_l + 0.24
    # Outer metallic nozzle collar (stepped aerospace nozzle petals!)
    add_cylinder_between(bm_nozzle, (0.0, nozzle_y0, 0.0), (0.0, nozzle_y0 + 0.14, 0.0), nozzle_r_outer, nozzle_r_outer * 0.96, segs=20, cap=True)
    add_cylinder_between(bm_nozzle, (0.0, nozzle_y0 + 0.12, 0.0), (0.0, nozzle_y1, 0.0), nozzle_r_outer * 0.94, nozzle_r_exit, segs=20, cap=True)
    pod_parts.append(link_mesh_obj(f"{name}_NozzleBell", bm_nozzle, mat_dark_frame, smooth=True))

    # Glowing circular plasma thruster throat disk recessed slightly inside nozzle exit
    bm_glow = bmesh.new()
    add_cylinder_between(
        bm_glow,
        (0.0, nozzle_y1 - 0.04, 0.0),
        (0.0, nozzle_y1 + 0.015, 0.0),
        nozzle_r_exit * 0.80,
        nozzle_r_exit * 0.76,
        segs=20,
        cap=True,
    )
    pod_parts.append(link_mesh_obj(f"{name}_NozzleGlow", bm_glow, mat_nozzle_glow, smooth=True))

    # 4. Flush player-color neon accent stripes on outer cheek & top casing of each thruster pod!
    bm_pod_neon = bmesh.new()
    # Evaluate exact outer pod half-width at each Y station so neon ribbons sit 100% flush!
    def pod_w_at(y):
        if y < -half_l + 0.28:
            t = max(0.0, (y + half_l) / 0.28)
            return max_w * (0.88 + 0.10 * t)
        if y < 0.0:
            t = (y + half_l - 0.28) / (half_l - 0.28)
            return max_w * (0.98 + 0.04 * t)
        if y < half_l - 0.48:
            t = y / (half_l - 0.48)
            return max_w * (1.02 - 0.08 * t)
        t = min(1.0, (y - (half_l - 0.48)) / 0.34)
        return max_w * (0.94 - 0.16 * t)

    # Outer flank straight horizontal main neon stripe (parallel to top ridge neon stripe!)
    flank_ys = [-half_l + 0.30, 0.00, half_l - 0.48, half_l - 0.36]
    flank_pts = [Vector((side_sign * (pod_w_at(y) + 0.002), y, 0.0)) for y in flank_ys]
    add_swept_ribbon(
        bm_pod_neon,
        flank_pts,
        [0.085, 0.105, 0.095, 0.080],
        [0.045] * 4,
        up_vecs=[Vector((side_sign, 0.0, 0.0))] * 4,
    )
    # Top outer ridge neon trim stripe (visible in Top View & Front View!)
    top_ys = [-half_l + 0.30, 0.00, half_l - 0.36]
    top_pts = [Vector((side_sign * pod_w_at(y) * 0.56, y, max_h * (0.93 if i != 1 else 0.96))) for i, y in enumerate(top_ys)]
    add_swept_ribbon(
        bm_pod_neon,
        top_pts,
        [0.072, 0.090, 0.072],
        [0.042] * 3,
        up_vecs=[Vector((0.0, 0.0, 1.0))] * 3,
    )
    pod_parts.append(link_mesh_obj(f"{name}_Neon", bm_pod_neon, mat_neon, smooth=True))

    # Join nacelle solid parts cleanly at origin (0,0,0), then position at gimbal pivot!
    pod_obj = join_objects(name, pod_parts, location=(0.0, 0.0, 0.0), parent=chassis_empty)
    pod_obj.location = pivot_pos

    # 5. Child Volumetric Plasma Jet Plume pivoted at nozzle exit (0, nozzle_y1, 0) for live scaling!
    plume_parts = []
    plume_len = 1.75 if not is_front else 1.38
    plume_r = nozzle_r_exit * 0.78

    def make_plume_cone(length, radius, segs=18):
        # Soft volumetric afterburner jet profile with subtle Mach-diamond waist
        stations = [
            (0.00, 0.72),
            (0.10, 0.98),
            (0.28, 0.90),
            (0.50, 0.66),
            (0.72, 0.38),
            (0.90, 0.16),
            (1.00, 0.02),
        ]
        rings = []
        for frac, rs in stations:
            y = frac * length
            r = radius * rs
            ring = []
            for s in range(segs):
                a = 2.0 * math.pi * s / segs
                ring.append(Vector((math.cos(a) * r, y, math.sin(a) * r)))
            rings.append(ring)
        return build_loft_bm(rings, closed_ring=True, cap_start=False, cap_end=True)

    bm_core = make_plume_cone(plume_len * 0.66, plume_r * 0.58, segs=16)
    plume_parts.append(link_mesh_obj(f"{plume_name}_Core", bm_core, mat_plume_core, smooth=True))

    bm_outer = make_plume_cone(plume_len, plume_r * 1.12, segs=18)
    plume_parts.append(link_mesh_obj(f"{plume_name}_Outer", bm_outer, mat_plume_outer, smooth=True))

    plume_obj = join_objects(plume_name, plume_parts, location=(0.0, 0.0, 0.0), parent=pod_obj)
    plume_obj.location = (0.0, nozzle_y1 - 0.02, 0.0)
    return pod_obj, plume_obj


thruster_fl, plume_fl = build_thruster_pod(
    "Drone_ThrusterFL", "Drone_PlumeFL", ( FRONT_POD_X, FRONT_POD_Y, FRONT_POD_Z),  1.0, True
)
thruster_fr, plume_fr = build_thruster_pod(
    "Drone_ThrusterFR", "Drone_PlumeFR", (-FRONT_POD_X, FRONT_POD_Y, FRONT_POD_Z), -1.0, True
)
thruster_rl, plume_rl = build_thruster_pod(
    "Drone_ThrusterRL", "Drone_PlumeRL", ( REAR_POD_X,  REAR_POD_Y,  REAR_POD_Z),   1.0, False
)
thruster_rr, plume_rr = build_thruster_pod(
    "Drone_ThrusterRR", "Drone_PlumeRR", (-REAR_POD_X,  REAR_POD_Y,  REAR_POD_Z),  -1.0, False
)

# -----------------------------------------------------------------------------
# 12. Verify Exact Bounding Box (in Neutral Zero-Pitch Export Pose)
# -----------------------------------------------------------------------------
bpy.context.view_layer.update()
min_co = [float("inf")] * 3
max_co = [float("-inf")] * 3
total_tris = 0
for o in bpy.data.objects:
    if o.type != "MESH":
        continue
    total_tris += sum(len(p.vertices) - 2 for p in o.data.polygons)
    if "Plume" in o.name:
        continue
    mw = o.matrix_world
    for v in o.data.vertices:
        w = mw @ v.co
        for k in range(3):
            if w[k] < min_co[k]:
                min_co[k] = w[k]
            if w[k] > max_co[k]:
                max_co[k] = w[k]

print(
    f"HyperDrone solid bounds (Blender XYZ): "
    f"X=[{min_co[0]:.3f}, {max_co[0]:.3f}] (W={max_co[0]-min_co[0]:.3f}), "
    f"Y=[{min_co[1]:.3f}, {max_co[1]:.3f}] (L={max_co[1]-min_co[1]:.3f}), "
    f"Z=[{min_co[2]:.3f}, {max_co[2]:.3f}] (H={max_co[2]-min_co[2]:.3f}), "
    f"total_tris={total_tris}"
)

# -----------------------------------------------------------------------------
# 13. Export Self-Contained Embedded glTF (`assets/meshes/hyperdrone.gltf`)
# -----------------------------------------------------------------------------
script_dir = os.path.dirname(os.path.abspath(__file__)) if "__file__" in globals() else os.path.join(os.getcwd(), "scripts")
output_dir = os.path.join(os.path.dirname(script_dir), "assets", "meshes")
os.makedirs(output_dir, exist_ok=True)
gltf_path = os.path.join(output_dir, "hyperdrone.gltf")
bin_path = os.path.join(output_dir, "hyperdrone.bin")

bpy.ops.object.select_all(action="DESELECT")
for o in bpy.data.objects:
    o.select_set(True)

bpy.ops.export_scene.gltf(
    filepath=gltf_path,
    export_format="GLTF_SEPARATE",
    export_animations=False,
    export_apply=True,
    export_yup=True,
)

if os.path.exists(bin_path):
    with open(bin_path, "rb") as f_bin:
        bin_data = f_bin.read()
    b64_data = base64.b64encode(bin_data).decode("utf-8")
    data_uri = f"data:application/octet-stream;base64,{b64_data}"

    with open(gltf_path, "r", encoding="utf-8") as f_gltf:
        gltf_json = json.load(f_gltf)

    if "buffers" in gltf_json and len(gltf_json["buffers"]) > 0:
        gltf_json["buffers"][0]["uri"] = data_uri

    gltf_json["extras"] = {
        "name": "HyperDrone Anti-Grav Hover Racer",
        "dimensions": {
            "width": round(max_co[0] - min_co[0], 3),
            "height": round(max_co[2] - min_co[2], 3),
            "length": round(max_co[1] - min_co[1], 3),
        },
        "thrusterPivotsGltf": {
            "FL": [ FRONT_POD_X, FRONT_POD_Z, -FRONT_POD_Y],
            "FR": [-FRONT_POD_X, FRONT_POD_Z, -FRONT_POD_Y],
            "RL": [ REAR_POD_X,  REAR_POD_Z,  -REAR_POD_Y],
            "RR": [-REAR_POD_X,  REAR_POD_Z,  -REAR_POD_Y],
        },
    }

    with open(gltf_path, "w", encoding="utf-8") as f_gltf:
        json.dump(gltf_json, f_gltf, indent=2)
    os.remove(bin_path)
    print(f"Exported self-contained glTF: {gltf_path} ({os.path.getsize(gltf_path)} bytes)")

# -----------------------------------------------------------------------------
# 14. Optional Multi-Angle Preview Renders (when --render-preview <dir> is passed)
# -----------------------------------------------------------------------------
if "--render-preview" in sys.argv:
    idx = sys.argv.index("--render-preview")
    preview_dir = sys.argv[idx + 1] if idx + 1 < len(sys.argv) else "/tmp"
    os.makedirs(preview_dir, exist_ok=True)

    # Pose thrusters in sleek hover-cruise angle (slight outward muscular cant on front pods)
    thruster_fl.rotation_euler = (-math.radians(14.0), 0.0,  math.radians(6.0))
    thruster_fr.rotation_euler = (-math.radians(14.0), 0.0, -math.radians(6.0))
    thruster_rl.rotation_euler = (-math.radians(16.0), 0.0,  math.radians(3.0))
    thruster_rr.rotation_euler = (-math.radians(16.0), 0.0, -math.radians(3.0))
    bpy.context.view_layer.update()

    scene = bpy.context.scene
    scene.render.engine = "CYCLES"
    scene.cycles.device = "CPU"
    scene.cycles.samples = 18
    scene.cycles.max_bounces = 4
    scene.cycles.use_denoising = False
    scene.render.resolution_x = 640
    scene.render.resolution_y = 400
    scene.render.image_settings.file_format = "PNG"

    world = bpy.data.worlds.new("PreviewWorld")
    scene.world = world
    if world.node_tree is None and hasattr(world, "use_nodes"):
        world.use_nodes = True
    bg = world.node_tree.nodes.get("Background")
    if bg:
        bg.inputs["Color"].default_value = (0.02, 0.04, 0.08, 1.0)
        bg.inputs["Strength"].default_value = 0.85

    def add_light(name, loc, energy, color=(1, 1, 1), size=6.0):
        ldata = bpy.data.lights.new(name, type="AREA")
        ldata.energy = energy
        ldata.color = color
        ldata.size = size
        lobj = bpy.data.objects.new(name, ldata)
        lobj.location = loc
        direction = Vector((0, 0, 1.5)) - Vector(loc)
        lobj.rotation_euler = direction.to_track_quat("-Z", "Y").to_euler()
        bpy.context.collection.objects.link(lobj)

    add_light("KeyLight", (-6.0, -5.5, 8.0), 900.0, (0.96, 0.98, 1.0), 6.0)
    add_light("FillLight", (7.0, 3.5, 5.5), 450.0, (0.72, 0.86, 1.0), 6.0)
    add_light("RimLight", (0.0, 7.5, 6.0), 550.0, (0.80, 0.94, 1.0), 5.0)
    add_light("UnderFill", (0.0, 0.0, -3.5), 180.0, (0.35, 0.55, 0.85), 5.0)

    cam_data = bpy.data.cameras.new("PreviewCam")
    cam_obj = bpy.data.objects.new("PreviewCam", cam_data)
    bpy.context.collection.objects.link(cam_obj)
    scene.camera = cam_obj

    views = [
        ("top",   Vector(( 0.0,  0.3, 17.5)), Vector((0.0,  0.3, 1.40)), 38.0),
        ("front", Vector(( 0.0, -10.5, 1.55)), Vector((0.0, -0.8, 1.40)), 48.0),
        ("side",  Vector((-11.2,  0.0, 1.55)), Vector((0.0,  0.0, 1.42)), 44.0),
        ("back",  Vector(( 0.0,  11.0, 1.75)), Vector((0.0,  0.5, 1.42)), 48.0),
        ("hero",  Vector((-7.8, -6.6, 3.80)), Vector((0.0,  0.0, 1.40)), 40.0),
    ]
    for vname, loc, target, lens in views:
        cam_data.lens = lens
        cam_obj.location = loc
        direction = target - loc
        up_axis = "X" if vname == "top" else "Y"
        cam_obj.rotation_euler = direction.to_track_quat("-Z", up_axis).to_euler()
        scene.render.filepath = os.path.join(preview_dir, f"hyperdrone_blender_{vname}.png")
        bpy.ops.render.render(write_still=True)
        print(f"Rendered preview: {scene.render.filepath}")

print("HyperDrone vehicle generation completed successfully!")
