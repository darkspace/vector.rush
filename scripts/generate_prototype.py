#!/usr/bin/env python3
"""
generate_prototype.py
Generates the "Electrified Urban Prototype" autonomous futuristic superbike 3D model
for vector.rush in Blender and exports it as a self-contained embedded glTF at:
  assets/meshes/prototype.gltf

Coordinate system:
  Blender: Front = -Y, Rear = +Y, Up = +Z, Ground = Z=0.0
  glTF (Y-up export): Front = +Z, Rear = -Z, Up = +Y, Ground = Y=0.0
  Dimensions match cycle.gltf: Length ~8.1 units, Height ~3.68 units, Width ~1.96 units.

Materials:
  - Mat_ProtoNeon: Player-selected neon accent color (dorsal spine, side boomerang
    wing loops, concentric front & rear wheel neon rings). Defaults to bright yellow.
  - Mat_ProtoShell: Sculpted matte pearl-white/silver aerodynamic monocoque body.
  - Mat_ProtoShellSecondary: Satin cool titanium-grey recessed aero trim.
  - Mat_ProtoDarkFrame: Dark carbon/gunmetal structural chassis, forks, swingarm.
  - Mat_ProtoMetal: Machined alloy suspension spring, axles, stator ring.
  - Mat_ProtoTire / Mat_ProtoTireGroove: Dark rubber sports-bike tires & V-tread.
  - Mat_ProtoHeadlight: Twin squinting ice-blue/white LED projector headlights.
  - Mat_ProtoCoreCyan / Mat_ProtoCoreCenter: Glowing cyan/white central arc-reactor core.

Animated / Named Sub-Nodes (pivoted cleanly at their local rotation axes):
  - Proto_WheelFront (rotates around local X at front axle)
  - Proto_WheelRear  (rotates around local X at rear axle)
  - Proto_CoreRotor  (rotates around local X at central arc-reactor hub)
"""

import bpy
import bmesh
import math
import os
import sys
import json
import base64
from mathutils import Vector

# -----------------------------------------------------------------------------
# 1. Reset Scene
# -----------------------------------------------------------------------------
bpy.ops.wm.read_factory_settings(use_empty=True)


def create_pbr_material(
    name,
    base_rgb,
    roughness=0.35,
    metallic=0.2,
    emissive_rgb=(0.0, 0.0, 0.0),
    emissive_strength=0.0,
):
    mat = bpy.data.materials.new(name)
    if hasattr(mat, "use_nodes") and not mat.use_nodes:
        mat.use_nodes = True
    bsdf = mat.node_tree.nodes.get("Principled BSDF")
    if bsdf:
        bsdf.inputs["Base Color"].default_value = (*base_rgb, 1.0)
        bsdf.inputs["Roughness"].default_value = roughness
        bsdf.inputs["Metallic"].default_value = metallic
        if "Emission Color" in bsdf.inputs:
            bsdf.inputs["Emission Color"].default_value = (*emissive_rgb, 1.0)
        elif "Emission" in bsdf.inputs:
            bsdf.inputs["Emission"].default_value = (*emissive_rgb, 1.0)
        if "Emission Strength" in bsdf.inputs:
            bsdf.inputs["Emission Strength"].default_value = emissive_strength
    return mat


mat_shell = create_pbr_material(
    "Mat_ProtoShell",
    (0.96, 0.97, 0.99),
    roughness=0.22,
    metallic=0.06,
    emissive_rgb=(0.24, 0.25, 0.27),
    emissive_strength=0.28,
)
mat_shell_sec = create_pbr_material(
    "Mat_ProtoShellSecondary",
    (0.32, 0.36, 0.42),
    roughness=0.34,
    metallic=0.52,
    emissive_rgb=(0.03, 0.04, 0.05),
    emissive_strength=0.08,
)
mat_dark_frame = create_pbr_material(
    "Mat_ProtoDarkFrame",
    (0.085, 0.10, 0.13),
    roughness=0.42,
    metallic=0.55,
)
mat_metal = create_pbr_material(
    "Mat_ProtoMetal",
    (0.50, 0.55, 0.64),
    roughness=0.20,
    metallic=0.90,
)
mat_tire = create_pbr_material(
    "Mat_ProtoTire",
    (0.20, 0.22, 0.25),
    roughness=0.72,
    metallic=0.05,
    emissive_rgb=(0.045, 0.048, 0.055),
    emissive_strength=0.18,
)
mat_tire_groove = create_pbr_material(
    "Mat_ProtoTireGroove",
    (0.065, 0.072, 0.084),
    roughness=0.86,
    metallic=0.02,
)
# Dynamically recolored to player's color selection in Three.js
mat_neon = create_pbr_material(
    "Mat_ProtoNeon",
    (1.0, 0.92, 0.05),
    roughness=0.12,
    metallic=0.05,
    emissive_rgb=(1.0, 0.88, 0.02),
    emissive_strength=3.4,
)
mat_headlight = create_pbr_material(
    "Mat_ProtoHeadlight",
    (0.85, 0.97, 1.0),
    roughness=0.04,
    metallic=0.0,
    emissive_rgb=(0.55, 0.92, 1.0),
    emissive_strength=9.0,
)
mat_taillight = create_pbr_material(
    "Mat_ProtoTailLight",
    (0.95, 0.04, 0.03),
    roughness=0.14,
    metallic=0.04,
    emissive_rgb=(1.0, 0.02, 0.01),
    emissive_strength=5.0,
)
mat_brakelight = create_pbr_material(
    "Mat_ProtoBrakeLight",
    (0.28, 0.02, 0.02),
    roughness=0.14,
    metallic=0.12,
    emissive_rgb=(1.0, 0.03, 0.015),
    emissive_strength=0.4,
)
mat_core_cyan = create_pbr_material(
    "Mat_ProtoCoreCyan",
    (0.08, 0.82, 1.0),
    roughness=0.12,
    metallic=0.10,
    emissive_rgb=(0.02, 0.78, 1.0),
    emissive_strength=3.8,
)
mat_core_center = create_pbr_material(
    "Mat_ProtoCoreCenter",
    (0.92, 0.99, 1.0),
    roughness=0.06,
    metallic=0.0,
    emissive_rgb=(0.70, 0.96, 1.0),
    emissive_strength=5.5,
)

# -----------------------------------------------------------------------------
# 2. Core Dimensions (Front = -Y, Rear = +Y, Up = +Z)
# -----------------------------------------------------------------------------
FRONT_WHEEL_Y = -2.76
FRONT_WHEEL_R = 1.24
FRONT_WHEEL_Z = FRONT_WHEEL_R  # 1.24 -> tire bottom sits flush at Z = 0.0
FRONT_TIRE_HW = 0.528          # +20% wider front tire (total width = 1.056)

REAR_WHEEL_Y = 2.78
REAR_WHEEL_R = 1.22
REAR_WHEEL_Z = REAR_WHEEL_R    # 1.22 -> tire bottom sits flush at Z = 0.0
REAR_TIRE_HW = 0.648           # +20% wider superbike rear tire (total width = 1.296)

CORE_Y = -0.16
CORE_Z = 1.60                  # Raised cleanly inside the belly pan & upper arch!
CORE_BAY_R = 0.88              # Sleek circular bay framed tightly by carbon ring & white belly pan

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
        r_last = bm_rings[-1]
        for k in range(n_ring):
            kn = (k + 1) % n_ring
            try:
                bm.faces.new((vc, r_last[k], r_last[kn]))
            except ValueError:
                pass
    return bm


def add_torus_x_axis(bm, center_y, center_z, center_x, major_r, minor_r, segs_major=48, segs_minor=14, squash_x=1.0):
    rings = []
    for i in range(segs_major):
        ang = (i / segs_major) * 2.0 * math.pi
        ca, sa = math.cos(ang), math.sin(ang)
        ring = []
        for j in range(segs_minor):
            phi = (j / segs_minor) * 2.0 * math.pi
            cp, sp = math.cos(phi), math.sin(phi)
            rr = major_r + cp * minor_r
            x = center_x + sp * minor_r * squash_x
            y = center_y + ca * rr
            z = center_z + sa * rr
            ring.append(bm.verts.new((x, y, z)))
        rings.append(ring)
    for i in range(segs_major):
        inext = (i + 1) % segs_major
        for j in range(segs_minor):
            jnext = (j + 1) % segs_minor
            try:
                bm.faces.new((rings[i][j], rings[inext][j], rings[inext][jnext], rings[i][jnext]))
            except ValueError:
                pass


def add_revolved_x_axis(bm, center_y, center_z, profile_xr, segs=48):
    n_p = len(profile_xr)
    rings = []
    for i in range(segs):
        ang = (i / segs) * 2.0 * math.pi
        ca, sa = math.cos(ang), math.sin(ang)
        ring = []
        for x, r in profile_xr:
            ring.append(bm.verts.new((x, center_y + ca * r, center_z + sa * r)))
        rings.append(ring)
    for i in range(segs):
        inext = (i + 1) % segs
        for j in range(n_p):
            jnext = (j + 1) % n_p
            try:
                bm.faces.new((rings[i][j], rings[inext][j], rings[inext][jnext], rings[i][jnext]))
            except ValueError:
                pass


def add_swept_ribbon(bm, points, widths, heights, up_vecs=None, closed_loop=False):
    n = len(points)
    prof = [
        (-1.00, -0.35),
        (-0.82,  0.55),
        (-0.38,  1.00),
        ( 0.38,  1.00),
        ( 0.82,  0.55),
        ( 1.00, -0.35),
        ( 0.65, -1.00),
        (-0.65, -1.00),
    ]
    rings = []
    for i in range(n):
        if closed_loop:
            p_prev = points[(i - 1) % n]
            p_next = points[(i + 1) % n]
            tangent = (p_next - p_prev).normalized()
        else:
            if i == 0:
                tangent = (points[1] - points[0]).normalized()
            elif i == n - 1:
                tangent = (points[-1] - points[-2]).normalized()
            else:
                tangent = (points[i + 1] - points[i - 1]).normalized()
        up_hint = up_vecs[i] if up_vecs is not None else Vector((0.0, 0.0, 1.0))
        if abs(tangent.dot(up_hint)) > 0.96:
            up_hint = Vector((0.0, 1.0, 0.0))
        side = tangent.cross(up_hint).normalized()
        up = side.cross(tangent).normalized()
        hw = widths[i] * 0.5
        hh = heights[i] * 0.5
        ring = []
        for sx, sz in prof:
            pt = points[i] + side * (sx * hw) + up * (sz * hh)
            ring.append(bm.verts.new(pt))
        rings.append(ring)

    n_p = len(prof)
    seg_end = n if closed_loop else n - 1
    for i in range(seg_end):
        inext = (i + 1) % n
        for j in range(n_p):
            jnext = (j + 1) % n_p
            try:
                bm.faces.new((rings[i][j], rings[inext][j], rings[inext][jnext], rings[i][jnext]))
            except ValueError:
                pass

    if not closed_loop:
        for idx, flip in ((0, True), (n - 1, False)):
            r = rings[idx]
            center = sum((v.co for v in r), Vector((0, 0, 0))) / n_p
            vc = bm.verts.new(center)
            for j in range(n_p):
                jn = (j + 1) % n_p
                try:
                    if flip:
                        bm.faces.new((vc, r[jn], r[j]))
                    else:
                        bm.faces.new((vc, r[j], r[jn]))
                except ValueError:
                    pass


def add_cylinder_between(bm, p0, p1, r0, r1=None, segs=12):
    if r1 is None:
        r1 = r0
    axis = p1 - p0
    length = axis.length
    if length < 1e-6:
        return
    z_dir = axis / length
    ref = Vector((1.0, 0.0, 0.0)) if abs(z_dir.x) < 0.85 else Vector((0.0, 1.0, 0.0))
    x_dir = ref.cross(z_dir).normalized()
    y_dir = z_dir.cross(x_dir).normalized()

    ring0, ring1 = [], []
    for k in range(segs):
        a = (k / segs) * 2.0 * math.pi
        ca, sa = math.cos(a), math.sin(a)
        v_dir = x_dir * ca + y_dir * sa
        ring0.append(bm.verts.new(p0 + v_dir * r0))
        ring1.append(bm.verts.new(p1 + v_dir * r1))
    for k in range(segs):
        kn = (k + 1) % segs
        try:
            bm.faces.new((ring0[k], ring0[kn], ring1[kn], ring1[k]))
        except ValueError:
            pass
    c0 = bm.verts.new(p0)
    c1 = bm.verts.new(p1)
    for k in range(segs):
        kn = (k + 1) % segs
        try:
            bm.faces.new((c0, ring0[kn], ring0[k]))
            bm.faces.new((c1, ring1[k], ring1[kn]))
        except ValueError:
            pass


# -----------------------------------------------------------------------------
# 4. Build Root Parent
# -----------------------------------------------------------------------------
root_empty = bpy.data.objects.new("Prototype_Root", None)
bpy.context.collection.objects.link(root_empty)

# -----------------------------------------------------------------------------
# 5. Build Front & Rear Wheels (Separate Rotatable Nodes at Axle Origins!)
# -----------------------------------------------------------------------------
def build_wheel(name, wheel_y, wheel_z, outer_r, tire_hw, is_front=True):
    parts = []
    rim_r = outer_r * 0.695
    inner_neon_r = outer_r * 0.415
    hub_r = outer_r * 0.205

    # 5a. Sculpted Sports-Bike Rubber Tire
    bm_tire = bmesh.new()
    prof = []
    crown_steps = 11
    for k in range(crown_steps):
        u = -1.0 + 2.0 * (k / (crown_steps - 1))
        x = u * tire_hw
        crown_drop = (outer_r - rim_r) * 0.42 * (abs(u) ** 2.35)
        r = outer_r - crown_drop
        prof.append((x, r))
    prof.append((tire_hw * 0.96, rim_r + (outer_r - rim_r) * 0.30))
    prof.append((tire_hw * 0.84, rim_r - 0.02))
    prof.append((tire_hw * 0.72, rim_r - 0.05))
    prof.append((-tire_hw * 0.72, rim_r - 0.05))
    prof.append((-tire_hw * 0.84, rim_r - 0.02))
    prof.append((-tire_hw * 0.96, rim_r + (outer_r - rim_r) * 0.30))
    add_revolved_x_axis(bm_tire, 0.0, 0.0, prof, segs=40)
    parts.append(link_mesh_obj(f"{name}_Tire", bm_tire, mat_tire, smooth=True))

    # 5b. Sculpted Directional V-Chevron Tread Grooves (flipped 180°: points downward 'V' on front face!)
    bm_tread = bmesh.new()
    tread_count = 16
    for i in range(tread_count):
        base_ang = (i / tread_count) * 2.0 * math.pi
        for sx in (-1.0, 1.0):
            pts, ws, hs, ups = [], [], [], []
            for s in range(4):
                f = s / 3.0
                u = sx * (0.09 + f * 0.76)
                ang = base_ang - f * 0.22
                r_surf = outer_r - (outer_r - rim_r) * 0.42 * (abs(u) ** 2.35) + 0.008
                pts.append(Vector((u * tire_hw, math.cos(ang) * r_surf, math.sin(ang) * r_surf)))
                ws.append(0.062 * (1.0 - 0.25 * f))
                hs.append(0.026)
                ups.append(Vector((0.0, math.cos(ang), math.sin(ang))))
            add_swept_ribbon(bm_tread, pts, ws, hs, up_vecs=ups, closed_loop=False)
    parts.append(link_mesh_obj(f"{name}_Tread", bm_tread, mat_tire_groove, smooth=False))

    # 5c. Deep Recessed Machined Alloy Wheel Barrel & Spokes
    bm_rim = bmesh.new()
    rim_prof = [
        (-tire_hw * 0.76, rim_r + 0.01),
        ( tire_hw * 0.76, rim_r + 0.01),
        ( tire_hw * 0.68, rim_r - 0.09),
        ( tire_hw * 0.34, rim_r - 0.14),
        ( tire_hw * 0.30, inner_neon_r + 0.02),
        ( tire_hw * 0.38, hub_r),
        (-tire_hw * 0.38, hub_r),
        (-tire_hw * 0.30, inner_neon_r + 0.02),
        (-tire_hw * 0.34, rim_r - 0.14),
        (-tire_hw * 0.68, rim_r - 0.09),
    ]
    add_revolved_x_axis(bm_rim, 0.0, 0.0, rim_prof, segs=30)
    for i in range(6):
        a0 = (i / 6.0) * 2.0 * math.pi
        a1 = a0 + 0.22
        for sx in (-1.0, 1.0):
            p0 = Vector((sx * tire_hw * 0.32, math.cos(a0) * hub_r, math.sin(a0) * hub_r))
            p1 = Vector((sx * tire_hw * 0.52, math.cos(a1) * (rim_r - 0.06), math.sin(a1) * (rim_r - 0.06)))
            add_cylinder_between(bm_rim, p0, p1, 0.055, 0.042, segs=6)
    parts.append(link_mesh_obj(f"{name}_Rim", bm_rim, mat_dark_frame, smooth=True))

    # 5d. Metallic Center Axle Hub
    bm_hub = bmesh.new()
    hub_prof = [
        (-tire_hw * 0.96, hub_r * 0.62),
        ( tire_hw * 0.96, hub_r * 0.62),
        ( tire_hw * 0.96, 0.01),
        (-tire_hw * 0.96, 0.01),
    ]
    add_revolved_x_axis(bm_hub, 0.0, 0.0, hub_prof, segs=20)
    for sx in (-1.0, 1.0):
        add_torus_x_axis(bm_hub, 0.0, 0.0, sx * (tire_hw * 0.45), inner_neon_r + 0.09, 0.028, segs_major=28, segs_minor=6)
    parts.append(link_mesh_obj(f"{name}_Hub", bm_hub, mat_metal, smooth=True))

    # 5e. Concentric Player-Colored Neon Wheel Rings (Outer Rim Ring + Inner Hub Ring)
    bm_neon = bmesh.new()
    for sx in (-1.0, 1.0):
        add_torus_x_axis(
            bm_neon, 0.0, 0.0,
            sx * (tire_hw * 0.82),
            rim_r + 0.015,
            0.064 if is_front else 0.072,
            segs_major=36,
            segs_minor=10,
            squash_x=1.20,
        )
        add_torus_x_axis(
            bm_neon, 0.0, 0.0,
            sx * (tire_hw * 0.56),
            inner_neon_r,
            0.060 if is_front else 0.068,
            segs_major=32,
            segs_minor=10,
            squash_x=1.05,
        )
        for t_i in range(6):
            ta = (t_i / 6.0) * 2.0 * math.pi + 0.12
            p0 = Vector((sx * tire_hw * 0.56, math.cos(ta) * (inner_neon_r - 0.11), math.sin(ta) * (inner_neon_r - 0.11)))
            p1 = Vector((sx * tire_hw * 0.56, math.cos(ta) * (inner_neon_r + 0.09), math.sin(ta) * (inner_neon_r + 0.09)))
            add_cylinder_between(bm_neon, p0, p1, 0.022, 0.022, segs=6)
    parts.append(link_mesh_obj(f"{name}_Neon", bm_neon, mat_neon, smooth=True))

    wheel_obj = join_objects(name, parts, location=(0.0, 0.0, 0.0), parent=root_empty)
    wheel_obj.location = (0.0, wheel_y, wheel_z)
    return wheel_obj


wheel_front = build_wheel("Proto_WheelFront", FRONT_WHEEL_Y, FRONT_WHEEL_Z, FRONT_WHEEL_R, FRONT_TIRE_HW, is_front=True)
wheel_rear = build_wheel("Proto_WheelRear", REAR_WHEEL_Y, REAR_WHEEL_Z, REAR_WHEEL_R, REAR_TIRE_HW, is_front=False)


# -----------------------------------------------------------------------------
# 6. Sculpted Monocoque Upper Canopy, Aggressive Nose Brow & Contoured Tail
# -----------------------------------------------------------------------------
SPINE_Z_TOP = [
    (-3.26, 2.38),   # Sharp aggressive forward nose brow tip!
    (-2.95, 2.86),   # Sleek upward brow slope above fierce headlights
    (-2.42, 3.30),   # Front canopy arch rise
    (-1.72, 3.58),   # Approaching peak dorsal dome
    (-1.18, 3.66),   # Peak dorsal crest
    (-0.42, 3.50),   # Smooth sweep back over reactor bay
    ( 0.38, 3.08),   # Descending into saddle shoulder
    ( 0.98, 2.52),   # Rear saddle descent
    ( 1.38, 2.26),   # Contoured autonomous saddle valley
    ( 1.86, 2.36),   # Tail upturn begins
    ( 2.38, 2.68),   # Crisp upturned ducktail crest
]

SPINE_Z_BOT = [
    (-3.26, 2.30),   # Razor-clean pointed front brow lip
    (-2.90, 2.26),   # Headlight brow cutline (clean gap above front fender!)
    (-2.35, 2.36),   # Clean clearance above front tire & fender
    (-1.60, 2.46),   # Sweeps smoothly down into side fairing cheeks with zero gap
    (-0.80, 2.54),   # Hugging closely over circular central reactor collar
    (-0.16, 2.58),   # Crown over reactor core (CORE_Z + CORE_BAY_R = 2.48 -> clean carbon rim!)
    ( 0.55, 2.44),   # Meeting rear upper frame
    ( 1.10, 2.08),   # Slimming under saddle valley
    ( 1.65, 2.00),   # Under-tail aero taper
    ( 2.12, 2.24),   # Sweeping up to crisp tail underside
    ( 2.38, 2.56),   # Tail trailing edge
]

SPINE_HALF_W = [
    (-3.26, 0.18),   # Sharp prow tip
    (-2.95, 0.62),   # Aggressive sculpted brow over twin headlights
    (-2.45, 0.88),   # Muscular front fairing cheeks
    (-1.75, 0.98),   # Widest aero shoulder (matches Top View!)
    (-1.05, 0.94),   # Sweeping back past canopy peak
    (-0.30, 0.78),   # Tapering over reactor bay
    ( 0.45, 0.60),   # Wasp-waist taper (matches Top View!)
    ( 1.05, 0.50),   # Narrowest waist at saddle dip
    ( 1.65, 0.58),   # Flaring cleanly into sculpted tail hips
    ( 2.12, 0.48),   # Tapering tail cowl
    ( 2.38, 0.24),   # Crisp upturned ducktail tip
]

def eval_body_surface(y, angle_t):
    zt = eval_piecewise_smooth(SPINE_Z_TOP, y)
    zb = eval_piecewise_smooth(SPINE_Z_BOT, y)
    hw = eval_piecewise_smooth(SPINE_HALF_W, y)
    zc = 0.5 * (zt + zb)
    hz = max(0.04, 0.5 * (zt - zb))

    s = math.sin(angle_t)
    c = math.cos(angle_t)
    abs_s = abs(s)

    # Sculpted superbike paneling with crisp twin hood creases & sleek shoulders
    x_shape = math.copysign(abs_s ** 0.76, s)
    if c >= 0.0:
        z_shape = (c ** 0.74)
        spine_trough = 0.032 * math.exp(-((abs_s / 0.18) ** 2))
        # Crisp aero brow crease at |s| ~ 0.52 (gives angular sports-bike lines in Front View!)
        crease_boost = 0.038 * math.exp(-(((abs_s - 0.52) / 0.15) ** 2))
        z_val = zc + hz * (z_shape + crease_boost - spine_trough)
        x_val = hw * x_shape
    else:
        z_shape = -((-c) ** 0.84)
        tuck = 0.78 + 0.22 * (abs_s ** 0.6)
        z_val = zc + hz * z_shape
        x_val = hw * x_shape * tuck

    return Vector((x_val, y, z_val))


body_parts = []

# 6a. Main Upper Monocoque Body Loft
y_stations = [
    -3.26, -3.16, -3.04, -2.90, -2.72, -2.50, -2.25, -1.98, -1.72, -1.45,
    -1.18, -0.90, -0.60, -0.30,  0.00,  0.30,  0.60,  0.88,  1.14,  1.38,
     1.60,  1.82,  2.02,  2.20,  2.32,  2.38,
]
ring_segs = 26
body_rings = []
for y in y_stations:
    ring = [eval_body_surface(y, (k / ring_segs) * 2.0 * math.pi) for k in range(ring_segs)]
    body_rings.append(ring)

bm_upper = build_loft_bm(body_rings, closed_ring=True, cap_start=True, cap_end=True)
body_parts.append(link_mesh_obj("Proto_UpperFairing", bm_upper, mat_shell, smooth=True))


# -----------------------------------------------------------------------------
# 7. Seamless Lower Side Cowls, Cheek Shrouds, Belly Pan & Front Fender
# -----------------------------------------------------------------------------
def build_lower_side_fairings():
    objs = []

    # 7a. Sculpted Side Fairing Blades sweeping smoothly from inside the upper canopy cheek
    # down behind the front wheel arch and curving directly into the lower chin belly pan!
    cheek_profile = [
        # (y_front, y_back, z_center, x_outer, x_inner)
        (-2.46, -1.08, 2.74, 0.72, 0.48),  # Tucked cleanly INSIDE upper fairing shell (zero step!)
        (-2.50, -1.16, 2.44, 0.84, 0.56),  # Emerging smoothly beneath headlight cheek line (clears +20% front tire)
        (-2.22, -1.14, 2.02, 0.88, 0.57),  # Flowing smoothly behind wider front wheel arch
        (-1.86, -1.04, 1.52, 0.82, 0.54),  # Wrapping cleanly around front of circular reactor bay
        (-1.58, -0.88, 1.00, 0.74, 0.46),  # Bold forward chin blade
        (-1.44, -0.78, 0.58, 0.62, 0.36),  # Flush junction into horizontal belly pan!
    ]
    for sx in (-1.0, 1.0):
        rings = []
        for yf, yb, zc, xo, xi in cheek_profile:
            ym = 0.5 * (yf + yb)
            pts = [
                Vector((sx * (xi + 0.35 * (xo - xi)), yf, zc)),
                Vector((sx * (xo * 0.96), yf + 0.18 * (yb - yf), zc)),
                Vector((sx * xo, ym, zc)),
                Vector((sx * (xo * 0.94), yb - 0.16 * (yb - yf), zc)),
                Vector((sx * (xi + 0.30 * (xo - xi)), yb, zc)),
                Vector((sx * xi, yb - 0.18 * (yb - yf), zc)),
                Vector((sx * (xi * 0.95), ym, zc)),
                Vector((sx * xi, yf + 0.18 * (yb - yf), zc)),
            ]
            if sx < 0:
                pts.reverse()
            rings.append(pts)
        bm_cheek = build_loft_bm(rings, closed_ring=True, cap_start=True, cap_end=True)
        objs.append(link_mesh_obj(f"Proto_Cheek_{'R' if sx > 0 else 'L'}", bm_cheek, mat_shell, smooth=True))

    # 7b. Bold Sculpted Lower Belly Pan / Chin Spoiler (completely encloses bottom of reactor ring!)
    belly_stations = [
        # (y, z_bot, z_top, half_w_bot, half_w_top)
        (-1.52, 0.52, 0.92, 0.34, 0.58),   # Crisp forward chin prow behind front tire
        (-1.26, 0.44, 0.78, 0.52, 0.70),   # Broad lower fairing keel
        (-0.76, 0.42, 0.68, 0.58, 0.72),   # Running horizontally under reactor core
        (-0.16, 0.42, 0.64, 0.58, 0.72),   # Directly beneath circular reactor bay (ring bottom = 0.60!)
        ( 0.44, 0.44, 0.72, 0.54, 0.68),   # Sweeping up cleanly behind core bay
        ( 0.88, 0.52, 0.88, 0.44, 0.56),   # Meeting lower rear drive unit
        ( 1.18, 0.68, 0.98, 0.28, 0.40),
    ]
    belly_rings = []
    for y, zb, zt, hwb, hwt in belly_stations:
        zm = 0.5 * (zb + zt)
        hwm = max(hwb, hwt) * 1.03
        belly_rings.append([
            Vector(( 0.0,  y, zt)),
            Vector(( hwt,  y, zt - 0.04)),
            Vector(( hwm,  y, zm)),
            Vector(( hwb,  y, zb + 0.04)),
            Vector(( 0.0,  y, zb)),
            Vector((-hwb,  y, zb + 0.04)),
            Vector((-hwm,  y, zm)),
            Vector((-hwt,  y, zt - 0.04)),
        ])
    bm_belly = build_loft_bm(belly_rings, closed_ring=True, cap_start=True, cap_end=True)
    objs.append(link_mesh_obj("Proto_BellyPan", bm_belly, mat_shell, smooth=True))

    return objs


body_parts.extend(build_lower_side_fairings())


# -----------------------------------------------------------------------------
# 8. Aggressive Twin Squinting Ice-Blue LED Headlights (2x Larger + Intense Bloom!)
# -----------------------------------------------------------------------------
def build_headlights():
    objs = []
    for sx in (-1.0, 1.0):
        # Dark recessed headlight housing sitting flush on front cheek bevel
        bm_sock = bmesh.new()
        sock_pts = [
            Vector((sx * 0.14, -3.14, 2.38)),
            Vector((sx * 0.48, -2.94, 2.54)),
            Vector((sx * 0.84, -2.50, 2.74)),
        ]
        add_swept_ribbon(
            bm_sock,
            sock_pts,
            [0.24, 0.42, 0.26],
            [0.16, 0.28, 0.18],
            up_vecs=[Vector((sx * 0.38, -0.86, 0.34)).normalized()] * 3,
        )
        objs.append(link_mesh_obj(f"Proto_HeadlightSocket_{'R' if sx > 0 else 'L'}", bm_sock, mat_dark_frame, smooth=True))

        # 2x Larger fierce luminous ice-blue/white twin LED eye blades clearly PROUD IN FRONT of dark socket!
        bm_led = bmesh.new()
        led_pts = [
            Vector((sx * 0.16, -3.22, 2.39)),
            Vector((sx * 0.48, -3.04, 2.54)),
            Vector((sx * 0.82, -2.60, 2.73)),
        ]
        add_swept_ribbon(
            bm_led,
            led_pts,
            [0.16, 0.32, 0.18],
            [0.15, 0.25, 0.15],
            up_vecs=[Vector((sx * 0.38, -0.86, 0.34)).normalized()] * 3,
        )
        # Bold lower DRL accent whisker beneath main projector lens
        drl_pts = [
            Vector((sx * 0.18, -3.19, 2.25)),
            Vector((sx * 0.50, -3.01, 2.39)),
            Vector((sx * 0.80, -2.62, 2.57)),
        ]
        add_swept_ribbon(
            bm_led,
            drl_pts,
            [0.08, 0.12, 0.08],
            [0.07, 0.10, 0.07],
            up_vecs=[Vector((sx * 0.38, -0.86, 0.34)).normalized()] * 3,
        )
        objs.append(link_mesh_obj(f"Proto_HeadlightLED_{'R' if sx > 0 else 'L'}", bm_led, mat_headlight, smooth=True))

    # Dark sculpted front air-intake chin recess under nose brow
    bm_nose_intake = bmesh.new()
    add_cylinder_between(bm_nose_intake, Vector((-0.34, -2.92, 2.22)), Vector((0.34, -2.92, 2.22)), 0.11, 0.11, segs=10)
    objs.append(link_mesh_obj("Proto_NoseIntake", bm_nose_intake, mat_dark_frame, smooth=True))

    return objs


body_parts.extend(build_headlights())


# -----------------------------------------------------------------------------
# 9. Structural Dark Chassis Frame, Forks, Subframe, Suspension & Rear Swingarm
# -----------------------------------------------------------------------------
def build_chassis_and_running_gear():
    objs = []
    bm_frame = bmesh.new()
    bm_metal = bmesh.new()
    bm_shroud = bmesh.new()

    # 9a. Inverted Front Forks (widened to cleanly clear +20% wider front tire!)
    for sx in (-1.0, 1.0):
        top_pt = Vector((sx * 0.56, -2.14, 2.66))
        mid_pt = Vector((sx * 0.59, -2.44, 1.94))
        bot_pt = Vector((sx * 0.60, FRONT_WHEEL_Y, FRONT_WHEEL_Z))
        add_cylinder_between(bm_frame, top_pt, mid_pt, 0.115, 0.105, segs=10)
        add_cylinder_between(bm_metal, mid_pt, bot_pt, 0.084, 0.088, segs=10)
        add_cylinder_between(
            bm_frame,
            Vector((sx * 0.50, FRONT_WHEEL_Y, FRONT_WHEEL_Z)),
            Vector((sx * 0.68, FRONT_WHEEL_Y, FRONT_WHEEL_Z)),
            0.155, 0.155, segs=10,
        )
    add_cylinder_between(bm_frame, Vector((-0.60, -2.14, 2.62)), Vector((0.60, -2.14, 2.62)), 0.125, 0.125, segs=10)
    add_cylinder_between(bm_frame, Vector((-0.60, -2.28, 2.30)), Vector((0.60, -2.28, 2.30)), 0.105, 0.105, segs=10)

    # 9b. Thick Sculpted Carbon Perimeter Chassis Ring framing the Open Central Arc-Reactor Bay!
    # Outer radius = 0.88 + 0.15 = 1.03 -> bottom sits at 1.60 - 1.03 = 0.57 (cleanly INSIDE belly pan z=0.42..0.64!)
    frame_ring_prof = [
        (-0.56, CORE_BAY_R + 0.15),
        ( 0.56, CORE_BAY_R + 0.15),
        ( 0.60, CORE_BAY_R + 0.05),
        ( 0.54, CORE_BAY_R - 0.04),
        ( 0.30, CORE_BAY_R - 0.06),
        (-0.30, CORE_BAY_R - 0.06),
        (-0.54, CORE_BAY_R - 0.04),
        (-0.60, CORE_BAY_R + 0.05),
    ]
    add_revolved_x_axis(bm_frame, CORE_Y, CORE_Z, frame_ring_prof, segs=32)

    # Upper perimeter frame spars & rear angular trellis subframe
    for sx in (-1.0, 1.0):
        add_cylinder_between(
            bm_frame,
            Vector((sx * 0.38, -2.06, 2.48)),
            Vector((sx * 0.44, CORE_Y - 0.48, CORE_Z + 0.86)),
            0.125, 0.135, segs=10,
        )
        p_ring_top = Vector((sx * 0.46, CORE_Y + 0.72, CORE_Z + 0.66))
        p_tail_mid = Vector((sx * 0.42, 1.62, 2.20))
        p_ring_mid = Vector((sx * 0.46, CORE_Y + 0.90, CORE_Z + 0.02))
        p_pivot = Vector((sx * 0.48, 1.08, 1.02))
        add_cylinder_between(bm_frame, p_ring_top, p_tail_mid, 0.105, 0.09, segs=10)
        add_cylinder_between(bm_frame, p_ring_mid, p_tail_mid, 0.09, 0.08, segs=10)
        add_cylinder_between(bm_frame, p_ring_top, p_pivot, 0.105, 0.115, segs=10)
        add_cylinder_between(bm_frame, p_ring_mid, p_pivot, 0.115, 0.125, segs=10)

    # 9c. Sculpted Lower Rear Drive Unit Housing (strictly behind CORE_Y + CORE_BAY_R + 0.10 so ZERO core overlap!)
    drive_stations = [
        (0.76, 0.62, 1.24, 0.44),
        (0.98, 0.62, 1.30, 0.50),
        (1.26, 0.70, 1.26, 0.44),
        (1.48, 0.86, 1.18, 0.34),
    ]
    drive_rings = []
    for y, zb, zt, hw in drive_stations:
        zm = 0.5 * (zb + zt)
        drive_rings.append([
            Vector(( 0.0,       y, zt)),
            Vector(( hw * 0.82, y, zt - 0.07)),
            Vector(( hw,        y, zm)),
            Vector(( hw * 0.82, y, zb + 0.07)),
            Vector(( 0.0,       y, zb)),
            Vector((-hw * 0.82, y, zb + 0.07)),
            Vector((-hw,        y, zm)),
            Vector((-hw * 0.82, y, zt - 0.07)),
        ])
    bm_drive = build_loft_bm(drive_rings, closed_ring=True, cap_start=True, cap_end=True)
    objs.append(link_mesh_obj("Proto_DriveUnit", bm_drive, mat_shell_sec, smooth=True))

    # 9d. Diagonal Rear Monoshock Suspension & Helical Coil Spring
    shock_bot = Vector((0.0, 1.24, 1.22))
    shock_top = Vector((0.0, 0.88, 2.12))
    add_cylinder_between(bm_frame, shock_bot, shock_top, 0.072, 0.072, segs=10)
    coil_axis = shock_top - shock_bot
    coil_len = coil_axis.length
    z_dir = coil_axis / coil_len
    x_dir = Vector((1.0, 0.0, 0.0))
    y_dir = z_dir.cross(x_dir).normalized()
    coil_pts = []
    turns = 6.0
    coil_steps = 40
    for s in range(coil_steps):
        u = s / (coil_steps - 1)
        ang = u * turns * 2.0 * math.pi
        pos = shock_bot + z_dir * (0.12 * coil_len + u * 0.76 * coil_len) + (x_dir * math.cos(ang) + y_dir * math.sin(ang)) * 0.15
        coil_pts.append(pos)
    add_swept_ribbon(bm_metal, coil_pts, [0.05] * coil_steps, [0.05] * coil_steps)

    # 9e. Sculpted Rear Swingarm + Upswept Pearl-White Aero Shroud Fin (widened to clear +20% rear tire!)
    for sx in (-1.0, 1.0):
        p_sw0 = Vector((sx * 0.48, 1.14, 1.02))
        p_sw1 = Vector((sx * 0.73, 1.98, 1.10))
        p_sw2 = Vector((sx * 0.74, REAR_WHEEL_Y, REAR_WHEEL_Z))
        add_cylinder_between(bm_frame, p_sw0, p_sw1, 0.140, 0.130, segs=10)
        add_cylinder_between(bm_frame, p_sw1, p_sw2, 0.130, 0.120, segs=10)
        p_sw_top = Vector((sx * 0.67, 1.66, 1.54))
        add_cylinder_between(bm_frame, p_sw0, p_sw_top, 0.100, 0.088, segs=10)
        add_cylinder_between(bm_frame, p_sw_top, p_sw2, 0.088, 0.100, segs=10)
        add_cylinder_between(
            bm_metal,
            Vector((sx * 0.63, REAR_WHEEL_Y, REAR_WHEEL_Z)),
            Vector((sx * 0.81, REAR_WHEEL_Y, REAR_WHEEL_Z)),
            0.14, 0.13, segs=10,
        )

        shroud_pts = [
            Vector((sx * 0.61, 1.32, 1.02)),
            Vector((sx * 0.73, 1.76, 1.48)),
            Vector((sx * 0.76, 2.24, 1.88)),
        ]
        add_swept_ribbon(
            bm_shroud,
            shroud_pts,
            [0.24, 0.22, 0.09],
            [0.10, 0.09, 0.05],
            up_vecs=[Vector((sx, 0.0, 0.0))] * 3,
        )

    objs.append(link_mesh_obj("Proto_DarkFrame", bm_frame, mat_dark_frame, smooth=True))
    objs.append(link_mesh_obj("Proto_MetalHardware", bm_metal, mat_metal, smooth=True))
    objs.append(link_mesh_obj("Proto_SwingarmShroud", bm_shroud, mat_shell, smooth=True))
    return objs


body_parts.extend(build_chassis_and_running_gear())


# -----------------------------------------------------------------------------
# 10. Central Open Arc-Reactor Core: Deep Dark Turbine Bay + Rotatable Cyan Core
# -----------------------------------------------------------------------------
def build_arc_reactor_core():
    # 10a. Static dark stator housing & recessed backing drum (original sleek width)
    bm_stator = bmesh.new()
    stator_prof = [
        (-0.44, CORE_BAY_R - 0.02),
        ( 0.44, CORE_BAY_R - 0.02),
        ( 0.42, CORE_BAY_R - 0.13),
        (-0.42, CORE_BAY_R - 0.13),
    ]
    add_revolved_x_axis(bm_stator, CORE_Y, CORE_Z, stator_prof, segs=28)
    drum_prof = [
        (-0.36, CORE_BAY_R - 0.10),
        ( 0.36, CORE_BAY_R - 0.10),
        ( 0.36, 0.01),
        (-0.36, 0.01),
    ]
    add_revolved_x_axis(bm_stator, CORE_Y, CORE_Z, drum_prof, segs=24)
    body_parts.append(link_mesh_obj("Proto_CoreStator", bm_stator, mat_dark_frame, smooth=True))

    # 10b. Rotatable Arc-Reactor Rotor (centered at (0, CORE_Y, CORE_Z), slightly wider than TRAIL_HALF_WIDTH=0.60!)
    rotor_parts = []
    bm_cyan = bmesh.new()
    bm_white = bmesh.new()
    bm_rotor_metal = bmesh.new()

    for sx in (-1.0, 1.0):
        # Outer luminous cyan plasma ring (outer surface ~0.70 > 0.60 trail half-width!)
        add_torus_x_axis(bm_cyan, 0.0, 0.0, sx * 0.64, 0.72, 0.048, segs_major=32, segs_minor=8, squash_x=1.25)
        # Mid luminous cyan turbine ring (outer surface ~0.725 > 0.60 trail half-width!)
        add_torus_x_axis(bm_cyan, 0.0, 0.0, sx * 0.67, 0.50, 0.044, segs_major=28, segs_minor=8, squash_x=1.25)
        # Inner radiant white-cyan fusion collar (outer surface ~0.75 > 0.60 trail half-width!)
        add_torus_x_axis(bm_white, 0.0, 0.0, sx * 0.70, 0.30, 0.038, segs_major=24, segs_minor=8, squash_x=1.30)

        # 10 crisp radial cyan electromagnetic coils + dark metallic stator wedges for rich contrast!
        for i in range(10):
            ang = (i / 10.0) * 2.0 * math.pi
            ca, sa = math.cos(ang), math.sin(ang)
            p_in = Vector((sx * 0.66, ca * 0.31, sa * 0.31))
            p_out = Vector((sx * 0.63, ca * 0.72, sa * 0.72))
            add_cylinder_between(bm_cyan, p_in, p_out, 0.028, 0.036, segs=6)

            ang_m = ang + math.pi / 10.0
            cm, sm = math.cos(ang_m), math.sin(ang_m)
            pm_in = Vector((sx * 0.56, cm * 0.42, sm * 0.42))
            pm_out = Vector((sx * 0.56, cm * 0.80, sm * 0.80))
            add_cylinder_between(bm_rotor_metal, pm_in, pm_out, 0.034, 0.048, segs=6)

    # Radiant white-hot central fusion core sphere/lens (extends to +/-0.76, clearly proud of 0.60 trail!)
    bmesh.ops.create_uvsphere(bm_white, u_segments=16, v_segments=10, radius=0.22)
    for v in bm_white.verts:
        if v.co.length <= 0.23:
            v.co.x *= 3.45

    rotor_parts.append(link_mesh_obj("Proto_CoreCyan", bm_cyan, mat_core_cyan, smooth=True))
    rotor_parts.append(link_mesh_obj("Proto_CoreCenter", bm_white, mat_core_center, smooth=True))
    rotor_parts.append(link_mesh_obj("Proto_CoreMetal", bm_rotor_metal, mat_metal, smooth=True))

    rotor_obj = join_objects("Proto_CoreRotor", rotor_parts, location=(0.0, 0.0, 0.0), parent=root_empty)
    rotor_obj.location = (0.0, CORE_Y, CORE_Z)
    return rotor_obj


core_rotor = build_arc_reactor_core()


# -----------------------------------------------------------------------------
# 11. Signature Player-Colored Neon Body Accent Strips (`Mat_ProtoNeon`)
# -----------------------------------------------------------------------------
def build_body_neon_strips():
    bm_neon = bmesh.new()

    # 11a. Full-Length Dorsal Spine Neon Ribbon (ONLY top-view neon stripe — clean & bold!)
    # Widens into the sharp spearhead down the brow between the headlights (Front View!)
    spine_width_ctrl = [
        (-3.26, 0.04),   # Sharp spearhead tip right between the squinting headlights!
        (-3.12, 0.20),   # Flaring diamond spearhead on nose brow
        (-2.85, 0.24),   # Forehead crown
        (-2.20, 0.28),   # Bold luminous dorsal spine over front canopy (Top View!)
        (-1.20, 0.30),   # Peak dorsal crest
        (-0.15, 0.26),   # Flowing over center bay
        ( 0.70, 0.20),   # Tapering cleanly into saddle waist
        ( 1.38, 0.18),   # Saddle valley
        ( 1.95, 0.21),   # Flaring onto upturned tail
        ( 2.38, 0.24),   # Crisp glowing tail lip!
    ]
    spine_pts, spine_ws, spine_hs, spine_ups = [], [], [], []
    n_spine = 38
    for i in range(n_spine):
        u = i / (n_spine - 1)
        y = -3.26 + u * (2.38 - (-3.26))
        surf_pt = eval_body_surface(y, 0.0)
        dy = 0.04
        p_prev = eval_body_surface(max(-3.26, y - dy), 0.0)
        p_next = eval_body_surface(min( 2.38, y + dy), 0.0)
        tang = (p_next - p_prev).normalized()
        normal_yz = Vector((0.0, -tang.z, tang.y)).normalized()
        if normal_yz.z < 0:
            normal_yz = -normal_yz
        spine_pts.append(surf_pt + normal_yz * 0.042)
        spine_ws.append(eval_piecewise_smooth(spine_width_ctrl, y))
        spine_hs.append(0.080)
        spine_ups.append(normal_yz)

    add_swept_ribbon(bm_neon, spine_pts, spine_ws, spine_hs, up_vecs=spine_ups, closed_loop=False)

    # 11b. Left & Right LATERAL FLANK Boomerang / Wing Neon Accent Loops!
    # Positioned strictly along the curved lateral side flanks (angle_t in 1.24..1.84 rad) so:
    #  - In Side View & Hero View: bold sweeping glowing boomerang wing framing the canopy flank above the reactor bay!
    #  - In Front View & Top View: cleanly tucked along the sides below the shoulder crest (zero top horns or extra top stripes)!
    for sx in (-1.0, 1.0):
        side_loop_ya = [
            # Upper sweeping arch running along mid-upper lateral flank
            (-2.26, 1.62),   # Sleek aerodynamic front nose point of side wing loop
            (-1.90, 1.38),   # Rising along forward side flank
            (-1.32, 1.24),   # Peak of side boomerang arch (cleanly below dorsal crest!)
            (-0.58, 1.26),   # Flowing gracefully back over reactor bay
            ( 0.14, 1.32),   # Sweeping down toward saddle waist
            ( 0.78, 1.40),   # Crisp trailing tip near saddle dip
            # Lower return arm dipping lower on the vertical flank to open the bold boomerang window!
            ( 0.24, 1.62),
            (-0.55, 1.68),
            (-1.35, 1.74),
            (-1.90, 1.80),
            (-2.20, 1.74),
        ]
        pts, ws, hs, ups = [], [], [], []
        m = len(side_loop_ya)
        for i in range(m):
            y0, a0 = side_loop_ya[i]
            y1, a1 = side_loop_ya[(i + 1) % m]
            sub = 2
            for s in range(sub):
                f = s / sub
                yy = y0 + (y1 - y0) * f
                aa = a0 + (a1 - a0) * f
                ang = aa if sx > 0 else (2.0 * math.pi - aa)
                p = eval_body_surface(yy, ang)
                n_out = Vector((sx * math.sin(aa), 0.0, math.cos(aa))).normalized()
                pts.append(p + n_out * 0.016)
                ws.append(0.072)
                hs.append(0.050)
                ups.append(n_out)
        add_swept_ribbon(bm_neon, pts, ws, hs, up_vecs=ups, closed_loop=True)

        # Recessed dark-titanium side gill tucked neatly inside the glowing side boomerang wing!
        bm_gill = bmesh.new()
        gill_ya = [(-1.92, 1.58), (-1.28, 1.49), (-0.52, 1.47), (0.28, 1.47)]
        g_pts, g_ups = [], []
        for yy, aa in gill_ya:
            ang = aa if sx > 0 else (2.0 * math.pi - aa)
            p = eval_body_surface(yy, ang)
            n_out = Vector((sx * math.sin(aa), 0.0, math.cos(aa))).normalized()
            g_pts.append(p + n_out * 0.008)
            g_ups.append(n_out)
        add_swept_ribbon(bm_gill, g_pts, [0.09, 0.14, 0.13, 0.07], [0.032, 0.042, 0.042, 0.028], up_vecs=g_ups)
        body_parts.append(link_mesh_obj(f"Proto_SideGill_{'R' if sx > 0 else 'L'}", bm_gill, mat_shell_sec, smooth=True))

    # 11c. Sleek Tail Trailing-Edge Neon Lip (radiant from chase camera behind!)
    tail_pts = [
        Vector((-0.26, 2.34, 2.60)),
        Vector((-0.14, 2.41, 2.65)),
        Vector(( 0.00, 2.43, 2.67)),
        Vector(( 0.14, 2.41, 2.65)),
        Vector(( 0.26, 2.34, 2.60)),
    ]
    add_swept_ribbon(
        bm_neon,
        tail_pts,
        [0.075, 0.090, 0.100, 0.090, 0.075],
        [0.065] * 5,
        up_vecs=[Vector((0.0, 0.85, 0.52)).normalized()] * 5,
        closed_loop=False,
    )

    body_parts.append(link_mesh_obj("Proto_BodyNeon", bm_neon, mat_neon, smooth=True))


build_body_neon_strips()


def build_rear_tail_and_brake_lights():
    bm_housing = bmesh.new()
    bm_tail = bmesh.new()
    bm_brake = bmesh.new()

    # 1. Dark recessed superbike tail-lamp shroud strictly beneath z=2.67 top neon lip & clear of rear tire
    add_swept_ribbon(
        bm_housing,
        [
            Vector((-0.44, 2.24, 2.45)),
            Vector((-0.24, 2.39, 2.52)),
            Vector(( 0.00, 2.44, 2.55)),
            Vector(( 0.24, 2.39, 2.52)),
            Vector(( 0.44, 2.24, 2.45)),
        ],
        [0.18, 0.20, 0.22, 0.20, 0.18],
        [0.14, 0.16, 0.17, 0.16, 0.14],
        up_vecs=[Vector((0.0, 0.90, 0.43)).normalized()] * 5,
        closed_loop=False,
    )

    for sx in (-1.0, 1.0):
        # Twin side-flank & rear-facing outer tail bezel housings wrapping along the sculpted tail hips
        add_swept_ribbon(
            bm_housing,
            [
                Vector((sx * 0.52, 2.00, 2.40)),
                Vector((sx * 0.48, 2.20, 2.46)),
                Vector((sx * 0.36, 2.37, 2.53)),
            ],
            [0.13, 0.15, 0.15],
            [0.11, 0.13, 0.13],
            up_vecs=[Vector((sx * 0.42, 0.86, 0.28)).normalized()] * 3,
            closed_loop=False,
        )

        # 2. Always-on Panigale-style swept crimson running tail-light blades curving boldly across
        #    both the side hips AND the rear trailing face (clearly visible from Close Follow!)
        add_swept_ribbon(
            bm_tail,
            [
                Vector((sx * 0.53, 2.02, 2.41)),
                Vector((sx * 0.48, 2.22, 2.47)),
                Vector((sx * 0.35, 2.40, 2.54)),
                Vector((sx * 0.24, 2.46, 2.56)),
            ],
            [0.070, 0.095, 0.110, 0.095],
            [0.065, 0.080, 0.090, 0.080],
            up_vecs=[Vector((sx * 0.38, 0.88, 0.29)).normalized()] * 4,
            closed_loop=False,
        )

        # Outer rear-facing brake pod flanking the central ducktail brake bar
        add_swept_ribbon(
            bm_brake,
            [
                Vector((sx * 0.44, 2.28, 2.45)),
                Vector((sx * 0.36, 2.38, 2.49)),
                Vector((sx * 0.27, 2.44, 2.51)),
            ],
            [0.075, 0.095, 0.085],
            [0.065, 0.080, 0.075],
            up_vecs=[Vector((sx * 0.35, 0.90, 0.25)).normalized()] * 3,
            closed_loop=False,
        )

    # 3. Bold central rear brake-light LED bar proud inside the rear tail-lamp shroud
    add_swept_ribbon(
        bm_brake,
        [
            Vector((-0.22, 2.44, 2.53)),
            Vector((-0.11, 2.49, 2.57)),
            Vector(( 0.00, 2.51, 2.59)),
            Vector(( 0.11, 2.49, 2.57)),
            Vector(( 0.22, 2.44, 2.53)),
        ],
        [0.105, 0.145, 0.165, 0.145, 0.105],
        [0.080, 0.105, 0.115, 0.105, 0.080],
        up_vecs=[Vector((0.0, 0.92, 0.39)).normalized()] * 5,
        closed_loop=False,
    )

    body_parts.append(link_mesh_obj("Proto_TailLightHousing", bm_housing, mat_dark_frame, smooth=True))
    body_parts.append(link_mesh_obj("Proto_TailLightLED", bm_tail, mat_taillight, smooth=True))
    body_parts.append(link_mesh_obj("Proto_BrakeLightLED", bm_brake, mat_brakelight, smooth=True))


build_rear_tail_and_brake_lights()

# Join all static body/frame/neon/headlight parts into `Proto_Body`
body_obj = join_objects("Proto_Body", body_parts, location=(0.0, 0.0, 0.0), parent=root_empty)

# -----------------------------------------------------------------------------
# 12. Verify Exact Bounding Box
# -----------------------------------------------------------------------------
bpy.context.view_layer.update()
all_meshes = [o for o in bpy.data.objects if o.type == "MESH"]
min_co = [float("inf")] * 3
max_co = [float("-inf")] * 3
total_tris = 0
for o in all_meshes:
    mw = o.matrix_world
    for v in o.data.vertices:
        w = mw @ v.co
        for k in range(3):
            if w[k] < min_co[k]:
                min_co[k] = w[k]
            if w[k] > max_co[k]:
                max_co[k] = w[k]
    total_tris += sum(len(p.vertices) - 2 for p in o.data.polygons)

print(
    f"Prototype bounds (Blender XYZ): "
    f"X=[{min_co[0]:.3f}, {max_co[0]:.3f}] (W={max_co[0]-min_co[0]:.3f}), "
    f"Y=[{min_co[1]:.3f}, {max_co[1]:.3f}] (L={max_co[1]-min_co[1]:.3f}), "
    f"Z=[{min_co[2]:.3f}, {max_co[2]:.3f}] (H={max_co[2]-min_co[2]:.3f}), "
    f"tris={total_tris}"
)

# -----------------------------------------------------------------------------
# 13. Export Self-Contained Embedded glTF (`assets/meshes/prototype.gltf`)
# -----------------------------------------------------------------------------
script_dir = os.path.dirname(os.path.abspath(__file__)) if "__file__" in globals() else os.path.join(os.getcwd(), "scripts")
output_dir = os.path.join(os.path.dirname(script_dir), "assets", "meshes")
os.makedirs(output_dir, exist_ok=True)
gltf_path = os.path.join(output_dir, "prototype.gltf")
bin_path = os.path.join(output_dir, "prototype.bin")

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
        "name": "Electrified Urban Prototype",
        "frontWheelRadius": FRONT_WHEEL_R,
        "rearWheelRadius": REAR_WHEEL_R,
        "dimensions": {
            "width": round(max_co[0] - min_co[0], 3),
            "height": round(max_co[2] - min_co[2], 3),
            "length": round(max_co[1] - min_co[1], 3),
        },
    }

    with open(gltf_path, "w", encoding="utf-8") as f_gltf:
        json.dump(gltf_json, f_gltf, indent=2)
    os.remove(bin_path)
    print(f"Exported self-contained glTF: {gltf_path} ({os.path.getsize(gltf_path)} bytes)")

# -----------------------------------------------------------------------------
# 14. Optional Preview Renders (when --render-preview <dir> is passed)
# -----------------------------------------------------------------------------
if "--render-preview" in sys.argv:
    idx = sys.argv.index("--render-preview")
    preview_dir = sys.argv[idx + 1] if idx + 1 < len(sys.argv) else "/tmp"
    os.makedirs(preview_dir, exist_ok=True)

    scene = bpy.context.scene
    scene.render.engine = "CYCLES"
    scene.cycles.device = "CPU"
    scene.cycles.samples = 12
    scene.cycles.max_bounces = 4
    scene.cycles.use_denoising = False
    scene.render.resolution_x = 640
    scene.render.resolution_y = 400
    scene.render.image_settings.file_format = "PNG"

    world = bpy.data.worlds.new("PreviewWorld")
    scene.world = world
    if hasattr(world, "use_nodes") and not world.use_nodes:
        world.use_nodes = True
    bg = world.node_tree.nodes.get("Background")
    if bg:
        bg.inputs["Color"].default_value = (0.015, 0.028, 0.055, 1.0)
        bg.inputs["Strength"].default_value = 0.7

    def add_light(name, loc, energy, color=(1, 1, 1), size=6.0):
        ldata = bpy.data.lights.new(name, type="AREA")
        ldata.energy = energy
        ldata.color = color
        ldata.size = size
        lobj = bpy.data.objects.new(name, ldata)
        lobj.location = loc
        direction = Vector((0, 0, 1.8)) - Vector(loc)
        lobj.rotation_euler = direction.to_track_quat("-Z", "Y").to_euler()
        bpy.context.collection.objects.link(lobj)

    add_light("KeyLight", (-6.0, -5.0, 8.0), 800.0, (0.95, 0.98, 1.0), 6.0)
    add_light("FillLight", (7.0, 4.0, 5.0), 400.0, (0.70, 0.85, 1.0), 6.0)
    add_light("RimLight", (0.0, 7.0, 6.0), 500.0, (0.80, 0.95, 1.0), 5.0)

    cam_data = bpy.data.cameras.new("PreviewCam")
    cam_obj = bpy.data.objects.new("PreviewCam", cam_data)
    bpy.context.collection.objects.link(cam_obj)
    scene.camera = cam_obj

    views = [
        ("side",  Vector((-9.6,  0.0, 1.85)), Vector((0.0,  0.0, 1.80)), 38.0),
        ("front", Vector(( 0.0, -10.4, 2.00)), Vector((0.0, -1.5, 1.85)), 42.0),
        ("top",   Vector(( 0.0,  0.0, 12.2)), Vector((0.0,  0.0, 1.50)), 36.0),
        ("hero",  Vector((-7.4, -6.2, 3.40)), Vector((0.0, -0.1, 1.65)), 38.0),
        ("rear",  Vector(( 5.8,  6.8, 3.40)), Vector((0.0,  0.2, 1.65)), 38.0),
    ]
    for vname, loc, target, lens in views:
        cam_data.lens = lens
        cam_obj.location = loc
        direction = target - loc
        up_axis = "X" if vname == "top" else "Y"
        cam_obj.rotation_euler = direction.to_track_quat("-Z", up_axis).to_euler()
        scene.render.filepath = os.path.join(preview_dir, f"proto_{vname}.png")
        bpy.ops.render.render(write_still=True)
        print(f"Rendered preview: {scene.render.filepath}")

print("Prototype vehicle generation completed successfully!")
