#!/usr/bin/env python3
"""
generate_rover.py
Generates the "Rover" armored sci-fi tracked recon tank 3D model for vector.rush
in Blender and exports it as a self-contained embedded glTF at:
  assets/meshes/rover.gltf

Coordinate system:
  Blender: Front = -Y, Rear = +Y, Up = +Z, Ground = Z=0.0
  glTF (Y-up export): Front = +Z, Rear = -Z, Up = +Y, Ground = Y=0.0
  Dimensions: Width ~4.56 units, Length ~7.10 units, Height ~3.92 (dome) / ~4.55 (antennas).

Animated / Named Sub-Nodes (pivoted cleanly at their local axes):
  - Rover_Turret: Top armored cupola + sensor dome + radar dish + forward optic
      (rotates around local Y in glTF to point at the current objective).
  - Rover_WheelFL, Rover_WheelML, Rover_WheelRL, Rover_WheelFR, Rover_WheelMR, Rover_WheelRR:
      Six road wheels with glowing neon rim rings (rotate around local X in glTF).
  - Rover_TreadCleat: Single sculpted 3D tank tread cleat centered at origin (instanced along both
      stadium track loops in Three.js and scrolled at exact 1:1 ground speed).
"""

import base64
import json
import math
import os
import sys
import bpy
import bmesh
from mathutils import Euler, Matrix, Vector

# -----------------------------------------------------------------------------
# 1. Reset Scene
# -----------------------------------------------------------------------------
bpy.ops.wm.read_factory_settings(use_empty=True)

# -----------------------------------------------------------------------------
# 2. Shared Dimensions & Track Geometry Constants (exported to glTF extras)
# -----------------------------------------------------------------------------
TRACK_X = 1.76          # Center X of left (+X) and right (-X) tracks
TRACK_WIDTH = 0.94      # Width of rubber tread belt
WHEEL_Y_FRONT = -2.22   # Front wheel axle Y (Blender front = -Y)
WHEEL_Y_MID = 0.00      # Middle wheel axle Y
WHEEL_Y_REAR = 2.22     # Rear wheel axle Y
WHEEL_Z = 0.92          # Wheel axle Z height (cleats sit cleanly at Z = 0.0)
WHEEL_OUTER_R = 0.81    # Wheel rim outer radius
TRACK_BELT_R = 0.855    # Centerline radius of rubber track belt around front/rear wheels
CLEAT_ORBIT_R = 0.875   # Radial offset of tread cleat inner base around front/rear wheels
TURRET_PIVOT = (0.0, -0.06, 3.12)  # Turret vertical rotation axis in Blender coords


# -----------------------------------------------------------------------------
# 3. Materials
# -----------------------------------------------------------------------------
def create_pbr_material(
    name,
    base_rgb,
    roughness=0.45,
    metallic=0.15,
    emissive_rgb=(0.0, 0.0, 0.0),
    emissive_strength=0.0,
):
    mat = bpy.data.materials.new(name)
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


# Desert-tan composite armor (warm sand matching reference image, readable on dark neon grid)
mat_armor = create_pbr_material(
    "Mat_RoverArmor",
    (0.64, 0.53, 0.36),
    roughness=0.42,
    metallic=0.14,
    emissive_rgb=(0.15, 0.125, 0.085),
    emissive_strength=0.22,
)
mat_armor_dark = create_pbr_material(
    "Mat_RoverArmorDark",
    (0.36, 0.29, 0.19),
    roughness=0.52,
    metallic=0.22,
    emissive_rgb=(0.06, 0.048, 0.032),
    emissive_strength=0.14,
)
mat_dark_frame = create_pbr_material(
    "Mat_RoverDarkFrame",
    (0.09, 0.10, 0.12),
    roughness=0.46,
    metallic=0.54,
    emissive_rgb=(0.015, 0.018, 0.022),
    emissive_strength=0.08,
)
mat_metal = create_pbr_material(
    "Mat_RoverMetal",
    (0.48, 0.47, 0.45),
    roughness=0.26,
    metallic=0.86,
    emissive_rgb=(0.04, 0.04, 0.04),
    emissive_strength=0.10,
)
mat_rubber = create_pbr_material(
    "Mat_RoverRubber",
    (0.13, 0.14, 0.155),
    roughness=0.78,
    metallic=0.06,
    emissive_rgb=(0.028, 0.030, 0.035),
    emissive_strength=0.16,
)
mat_glass = create_pbr_material(
    "Mat_RoverGlass",
    (0.03, 0.05, 0.075),
    roughness=0.07,
    metallic=0.28,
    emissive_rgb=(0.02, 0.04, 0.065),
    emissive_strength=0.20,
)
# Dynamically recolored in Three.js to player's selected color (all hull neon strips + all 6 wheel rings)
mat_neon = create_pbr_material(
    "Mat_RoverNeon",
    (0.12, 0.90, 1.0),
    roughness=0.14,
    metallic=0.05,
    emissive_rgb=(0.10, 0.88, 1.0),
    emissive_strength=3.6,
)
mat_headlight = create_pbr_material(
    "Mat_RoverHeadlight",
    (0.88, 0.97, 1.0),
    roughness=0.10,
    metallic=0.05,
    emissive_rgb=(0.76, 0.94, 1.0),
    emissive_strength=4.6,
)
mat_taillight = create_pbr_material(
    "Mat_RoverTailLight",
    (0.95, 0.03, 0.035),
    roughness=0.15,
    metallic=0.05,
    emissive_rgb=(1.0, 0.02, 0.025),
    emissive_strength=3.6,
)
mat_brakelight = create_pbr_material(
    "Mat_RoverBrakeLight",
    (0.30, 0.014, 0.018),
    roughness=0.15,
    metallic=0.16,
    emissive_rgb=(1.0, 0.015, 0.02),
    emissive_strength=0.35,
)
mat_turret_optic = create_pbr_material(
    "Mat_RoverTurretOptic",
    (1.0, 0.18, 0.08),
    roughness=0.12,
    metallic=0.05,
    emissive_rgb=(1.0, 0.16, 0.06),
    emissive_strength=3.8,
)

ALL_MATERIALS = [
    mat_armor,
    mat_armor_dark,
    mat_dark_frame,
    mat_metal,
    mat_rubber,
    mat_glass,
    mat_neon,
    mat_headlight,
    mat_taillight,
    mat_brakelight,
    mat_turret_optic,
]
MAT_IDX = {m.name: i for i, m in enumerate(ALL_MATERIALS)}


# -----------------------------------------------------------------------------
# 4. BMesh Geometry Helpers
# -----------------------------------------------------------------------------
def make_object_from_bmesh(name, bm, location=(0.0, 0.0, 0.0), smooth=False):
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    mesh = bpy.data.meshes.new(name)
    bm.to_mesh(mesh)
    bm.free()
    for mat in ALL_MATERIALS:
        mesh.materials.append(mat)
    if smooth:
        for poly in mesh.polygons:
            poly.use_smooth = True
    obj = bpy.data.objects.new(name, mesh)
    obj.location = Vector(location)
    bpy.context.collection.objects.link(obj)
    return obj


def set_faces_mat(faces, mat_name):
    idx = MAT_IDX[mat_name]
    for f in faces:
        f.material_index = idx


def add_box(bm, center, size, mat_name, rot=(0.0, 0.0, 0.0)):
    res = bmesh.ops.create_cube(bm, size=1.0)
    verts = res["verts"]
    mat_s = Matrix.Diagonal((size[0], size[1], size[2], 1.0))
    mat_r = Euler(rot, "XYZ").to_matrix().to_4x4()
    mat_t = Matrix.Translation(Vector(center))
    bmesh.ops.transform(bm, matrix=mat_t @ mat_r @ mat_s, verts=verts)
    faces = list({f for v in verts for f in v.link_faces})
    set_faces_mat(faces, mat_name)
    return faces


def add_cylinder(bm, center, radius1, radius2, depth, segments, mat_name, rot=(0.0, 0.0, 0.0), cap_ends=True):
    res = bmesh.ops.create_cone(
        bm,
        cap_ends=cap_ends,
        cap_tris=False,
        segments=segments,
        radius1=radius1,
        radius2=radius2,
        depth=depth,
    )
    verts = res["verts"]
    mat_r = Euler(rot, "XYZ").to_matrix().to_4x4()
    mat_t = Matrix.Translation(Vector(center))
    bmesh.ops.transform(bm, matrix=mat_t @ mat_r, verts=verts)
    faces = list({f for v in verts for f in v.link_faces})
    set_faces_mat(faces, mat_name)
    return faces


def add_tube_between(bm, p0, p1, r0, r1, segments, mat_name):
    v0 = Vector(p0)
    v1 = Vector(p1)
    diff = v1 - v0
    length = diff.length
    if length < 1e-5:
        return []
    mid = (v0 + v1) * 0.5
    quat = diff.normalized().to_track_quat("Z", "Y")
    res = bmesh.ops.create_cone(
        bm,
        cap_ends=True,
        cap_tris=False,
        segments=segments,
        radius1=r0,
        radius2=r1,
        depth=length,
    )
    verts = res["verts"]
    bmesh.ops.transform(bm, matrix=Matrix.Translation(mid) @ quat.to_matrix().to_4x4(), verts=verts)
    faces = list({f for v in verts for f in v.link_faces})
    set_faces_mat(faces, mat_name)
    return faces


def add_torus(bm, center, major_r, minor_r, major_segs, minor_segs, mat_name, axis="X"):
    rings = []
    for i in range(major_segs):
        theta = (i / major_segs) * math.tau
        ct, st = math.cos(theta), math.sin(theta)
        ring = []
        for j in range(minor_segs):
            phi = (j / minor_segs) * math.tau
            cp, sp = math.cos(phi), math.sin(phi)
            rr = major_r + minor_r * cp
            zz = minor_r * sp
            if axis == "X":
                pt = Vector((center[0] + zz, center[1] + rr * ct, center[2] + rr * st))
            elif axis == "Y":
                pt = Vector((center[0] + rr * ct, center[1] + zz, center[2] + rr * st))
            else:
                pt = Vector((center[0] + rr * ct, center[1] + rr * st, center[2] + zz))
            ring.append(bm.verts.new(pt))
        rings.append(ring)

    faces = []
    for i in range(major_segs):
        r0 = rings[i]
        r1 = rings[(i + 1) % major_segs]
        for j in range(minor_segs):
            jn = (j + 1) % minor_segs
            faces.append(bm.faces.new((r0[j], r1[j], r1[jn], r0[jn])))
    set_faces_mat(faces, mat_name)
    return faces


def add_loft(bm, profiles, mat_name, cap_start=True, cap_end=True):
    rings = [[bm.verts.new(Vector(p)) for p in prof] for prof in profiles]
    faces = []
    n_pts = len(rings[0])
    for i in range(len(rings) - 1):
        r0 = rings[i]
        r1 = rings[i + 1]
        for j in range(n_pts):
            jn = (j + 1) % n_pts
            faces.append(bm.faces.new((r0[j], r0[jn], r1[jn], r1[j])))
    if cap_start:
        faces.append(bm.faces.new(list(reversed(rings[0]))))
    if cap_end:
        faces.append(bm.faces.new(rings[-1]))
    set_faces_mat(faces, mat_name)
    return faces


def add_ribbon(bm, points, width, thickness, mat_name, out_dirs=None, up_hint=Vector((0, 0, 1))):
    """Sweeps a crisp rectangular glowing neon strip along a 3D polyline."""
    if len(points) < 2:
        return []
    pts = [Vector(p) for p in points]
    profiles = []
    for i, p in enumerate(pts):
        if i == 0:
            fwd = (pts[1] - pts[0]).normalized()
        elif i == len(pts) - 1:
            fwd = (pts[-1] - pts[-2]).normalized()
        else:
            d1 = (pts[i + 1] - pts[i]).normalized()
            d0 = (pts[i] - pts[i - 1]).normalized()
            fwd = d1 + d0
            fwd = fwd.normalized() if fwd.length > 1e-5 else d1
        n_hint = Vector(out_dirs[i]).normalized() if out_dirs else up_hint
        side = fwd.cross(n_hint)
        if side.length < 1e-4:
            side = fwd.cross(Vector((0, 0, 1)))
        side.normalize()
        up = side.cross(fwd).normalized()
        hw = width * 0.5
        ht = thickness * 0.5
        profiles.append([
            p - side * hw - up * ht,
            p + side * hw - up * ht,
            p + side * hw + up * ht,
            p - side * hw + up * ht,
        ])
    return add_loft(bm, profiles, mat_name, cap_start=True, cap_end=True)


# -----------------------------------------------------------------------------
# 5. Build Main Faceted Armored Chassis (`Rover_Chassis`)
# -----------------------------------------------------------------------------
# Hull loft stations lifted cleanly above the tracks (track top Z ≈ 1.82) to expose
# the rugged undercarriage, angled shocks, and iconic lower cyan / magenta flank strips!
# Tuple: (y, x_top, z_top, x_upper_sh, z_upper_sh, x_chine, z_chine, x_lower_sh, z_lower_sh, x_belly, z_belly)
HULL_STATIONS = [
    # Front beveled nose prow (low chisel overhanging front tracks)
    (-3.48, 0.90, 2.22, 1.24, 2.14, 1.38, 1.98, 1.16, 1.80, 0.78, 1.76),
    (-3.08, 1.12, 2.42, 1.56, 2.28, 1.74, 2.08, 1.38, 1.76, 0.90, 1.62),
    # Sloped armored glacis rising to roof deck
    (-2.22, 1.30, 2.82, 1.74, 2.58, 1.90, 2.26, 1.44, 1.78, 0.96, 1.46),
    (-1.35, 1.42, 3.14, 1.80, 2.86, 1.96, 2.42, 1.48, 1.84, 0.98, 1.42),
    # Wide angular mid-hull sponsons (hexagonal flank clearly visible above tracks)
    (-0.15, 1.46, 3.16, 1.82, 2.88, 1.96, 2.44, 1.48, 1.86, 0.98, 1.42),
    ( 1.00, 1.44, 3.14, 1.80, 2.88, 1.94, 2.44, 1.46, 1.92, 0.96, 1.50),
    # Tapered rear haunches & recessed rear apron
    ( 2.25, 1.32, 3.06, 1.68, 2.86, 1.80, 2.52, 1.36, 2.08, 0.92, 1.74),
    ( 3.08, 1.14, 2.90, 1.48, 2.74, 1.60, 2.52, 1.24, 2.18, 0.84, 1.92),
    ( 3.42, 0.96, 2.76, 1.28, 2.66, 1.40, 2.48, 1.08, 2.22, 0.74, 2.00),
]


def sample_hull(y):
    """Linearly interpolates the hull station parameters at longitudinal coordinate `y`."""
    if y <= HULL_STATIONS[0][0]:
        return HULL_STATIONS[0][1:]
    if y >= HULL_STATIONS[-1][0]:
        return HULL_STATIONS[-1][1:]
    for i in range(len(HULL_STATIONS) - 1):
        y0 = HULL_STATIONS[i][0]
        y1 = HULL_STATIONS[i + 1][0]
        if y0 <= y <= y1:
            t = (y - y0) / (y1 - y0)
            return tuple(HULL_STATIONS[i][k] * (1.0 - t) + HULL_STATIONS[i + 1][k] * t for k in range(1, 11))
    return HULL_STATIONS[-1][1:]


def build_chassis():
    bm = bmesh.new()

    # 5a. Main sculpted faceted desert-tan armored hull
    profiles = []
    for y, xt, zt, xus, zus, xc, zc, xls, zls, xb, zb in HULL_STATIONS:
        profiles.append([
            ( xb, y, zb),
            ( xls, y, zls),
            ( xc, y, zc),
            ( xus, y, zus),
            ( xt, y, zt),
            (-xt, y, zt),
            (-xus, y, zus),
            (-xc, y, zc),
            (-xls, y, zls),
            (-xb, y, zb),
        ])
    add_loft(bm, profiles, "Mat_RoverArmor", cap_start=True, cap_end=True)

    # 5b. Sculpted raised center hood cowl & front armor details (Front + Top views)
    hood_profiles = [
        [(-0.78, -3.15, 2.34), (0.78, -3.15, 2.34), (0.64, -3.15, 2.46), (-0.64, -3.15, 2.46)],
        [(-0.96, -2.25, 2.80), (0.96, -2.25, 2.80), (0.76, -2.25, 2.94), (-0.76, -2.25, 2.94)],
        [(-1.02, -1.35, 3.12), (1.02, -1.35, 3.12), (0.84, -1.35, 3.22), (-0.84, -1.35, 3.22)],
        [(-0.96, -0.78, 3.14), (0.96, -0.78, 3.14), (0.80, -0.78, 3.21), (-0.80, -0.78, 3.21)],
    ]
    add_loft(bm, hood_profiles, "Mat_RoverArmor", cap_start=True, cap_end=True)

    # Recessed dark front hood vent + forward nose optic notch
    add_box(bm, (0.0, -2.62, 2.74), (0.78, 0.42, 0.12), "Mat_RoverArmorDark", rot=(0.42, 0.0, 0.0))
    add_box(bm, (0.0, -2.64, 2.72), (0.62, 0.26, 0.10), "Mat_RoverDarkFrame", rot=(0.42, 0.0, 0.0))
    add_box(bm, (0.0, -3.28, 2.32), (0.84, 0.22, 0.09), "Mat_RoverArmorDark", rot=(0.38, 0.0, 0.0))

    # Front fender details, side panel seam grooves, and recessed rear side intake vents
    for sx in (-1.0, 1.0):
        # Tactical latches / tie-down lugs on front hood & upper deck (Top + Front views)
        add_box(bm, (sx * 1.12, -2.50, 2.76), (0.14, 0.30, 0.08), "Mat_RoverArmorDark", rot=(0.40, sx * -0.18, 0.0))
        add_box(bm, (sx * 1.26, -1.24, 3.16), (0.20, 0.26, 0.07), "Mat_RoverArmorDark")
        # Front cheek subtle armored rib (tucked inside neon line so zero overlap)
        add_box(bm, (sx * 1.38, -1.85, 2.78), (0.26, 0.72, 0.10), "Mat_RoverArmorDark", rot=(0.34, sx * -0.42, sx * 0.08))

        # Recessed dark side intake vent louvers behind mid-flank V-chevron (Side view!)
        add_box(bm, (sx * 1.88, 1.46, 2.36), (0.16, 0.78, 0.46), "Mat_RoverDarkFrame", rot=(0.0, sx * -0.12, sx * -0.09))
        for k in range(4):
            vz = 2.19 + k * 0.115
            add_box(bm, (sx * 1.93, 1.46, vz), (0.10, 0.68, 0.038), "Mat_RoverArmorDark", rot=(0.0, sx * 0.35, sx * -0.09))

        # Vertical armored flank panel seam lines
        add_box(bm, (sx * 1.86, -1.28, 2.40), (0.06, 0.055, 0.56), "Mat_RoverArmorDark", rot=(0.20, sx * -0.25, 0.0))
        add_box(bm, (sx * 1.93, -0.32, 2.44), (0.06, 0.055, 0.64), "Mat_RoverArmorDark", rot=(0.0, sx * -0.14, 0.0))

    # 5c. Rear engine deck armored louvers, hatches & rear bulkhead detail (Top + Back views)
    # Raised louver frame slightly proud of the sloping rear deck so every vent slat pops in Top View!
    add_box(bm, (0.0, 2.18, 3.09), (1.36, 1.04, 0.10), "Mat_RoverArmorDark", rot=(-0.09, 0.0, 0.0))
    add_box(bm, (0.0, 2.18, 3.12), (1.18, 0.88, 0.07), "Mat_RoverDarkFrame", rot=(-0.09, 0.0, 0.0))
    for k in range(7):
        vy = 1.80 + k * 0.125
        vz = 3.165 - (vy - 1.80) * 0.09
        add_box(bm, (0.0, vy, vz), (1.10, 0.052, 0.045), "Mat_RoverArmor", rot=(-0.38, 0.0, 0.0))

    # Rear side deck hatches & panel plates (Top view)
    for sx in (-1.0, 1.0):
        add_box(bm, (sx * 1.02, 1.24, 3.14), (0.48, 0.60, 0.06), "Mat_RoverArmorDark", rot=(-0.04, 0.0, 0.0))
        add_box(bm, (sx * 1.02, 1.24, 3.16), (0.36, 0.46, 0.05), "Mat_RoverArmor", rot=(-0.04, 0.0, 0.0))

    # Rear tapered armored bumper & central hexagonal exhaust/vent recess (Back view!)
    rear_bumper_profiles = [
        [(-0.96, 2.75, 1.72), (0.96, 2.75, 1.72), (1.14, 2.75, 2.16), (-1.14, 2.75, 2.16)],
        [(-0.80, 3.30, 1.84), (0.80, 3.30, 1.84), (0.96, 3.30, 2.24), (-0.96, 3.30, 2.24)],
    ]
    add_loft(bm, rear_bumper_profiles, "Mat_RoverArmor", cap_start=True, cap_end=True)
    add_box(bm, (0.0, 3.31, 2.06), (0.86, 0.10, 0.24), "Mat_RoverArmorDark", rot=(0.20, 0.0, 0.0))
    add_box(bm, (0.0, 3.34, 2.06), (0.64, 0.08, 0.14), "Mat_RoverDarkFrame", rot=(0.20, 0.0, 0.0))
    for sx in (-1.0, 1.0):
        add_box(bm, (sx * 0.54, 3.16, 1.76), (0.18, 0.22, 0.22), "Mat_RoverDarkFrame")

    # 5d. Heavy Mechanical Undercarriage, Axles & Angled Coilover Suspension (Front + Back + Side views!)
    # Central armored lower belly spine
    add_box(bm, (0.0, -0.05, 1.38), (1.44, 4.70, 0.46), "Mat_RoverArmorDark")
    add_box(bm, (0.0, -0.05, 1.04), (1.06, 4.30, 0.26), "Mat_RoverDarkFrame")
    # Front, mid, and rear heavy horizontal suspension cross-axles + central differentials
    for ay in (WHEEL_Y_FRONT, WHEEL_Y_MID, WHEEL_Y_REAR):
        add_cylinder(
            bm,
            (0.0, ay, WHEEL_Z),
            0.22 if ay != WHEEL_Y_MID else 0.17,
            0.22 if ay != WHEEL_Y_MID else 0.17,
            TRACK_X * 1.70,
            16,
            "Mat_RoverArmorDark" if ay != WHEEL_Y_MID else "Mat_RoverDarkFrame",
            rot=(0.0, math.pi * 0.5, 0.0),
        )
        add_cylinder(bm, (0.0, ay, WHEEL_Z), 0.34, 0.30, 0.62, 16, "Mat_RoverArmor", rot=(0.0, math.pi * 0.5, 0.0))
        add_cylinder(bm, (0.0, ay, WHEEL_Z), 0.37, 0.37, 0.18, 16, "Mat_RoverDarkFrame", rot=(0.0, math.pi * 0.5, 0.0))

    # Longitudinal armored track bogie frames, angled coilover struts, and 2 bogie return rollers per side
    for sx in (-1.0, 1.0):
        add_box(bm, (sx * 1.36, 0.0, WHEEL_Z + 0.05), (0.26, 4.62, 0.34), "Mat_RoverDarkFrame")
        for ay in (WHEEL_Y_FRONT, WHEEL_Y_REAR):
            # Upper armored wishbone strut
            add_tube_between(
                bm,
                (sx * 0.68, ay, 1.78),
                (sx * 1.36, ay, WHEEL_Z + 0.16),
                0.13,
                0.11,
                12,
                "Mat_RoverArmor",
            )
            # Lower heavy hydraulic link arm
            add_tube_between(
                bm,
                (sx * 0.62, ay, 1.32),
                (sx * 1.36, ay, WHEEL_Z - 0.10),
                0.12,
                0.10,
                12,
                "Mat_RoverMetal",
            )
            # Angled coilover spring strut (clearly visible above tracks in Side, Front & Back views!)
            p_top = Vector((sx * 1.02, ay + (-0.20 if ay < 0 else 0.20), 1.92))
            p_bot = Vector((sx * 1.42, ay, WHEEL_Z + 0.22))
            add_tube_between(bm, p_top, p_bot, 0.095, 0.075, 10, "Mat_RoverMetal")
            for c_i in range(4):
                u = 0.22 + c_i * 0.17
                cp = p_top.lerp(p_bot, u)
                add_torus(bm, cp, 0.125, 0.028, 12, 6, "Mat_RoverDarkFrame", axis="Z")
        # 2 smaller mechanical intermediate bogie rollers between the 3 big wheels (Side view!)
        for ry in (-1.11, 1.11):
            add_cylinder(
                bm,
                (sx * (TRACK_X + 0.02), ry, WHEEL_Z - 0.06),
                0.33,
                0.33,
                0.76,
                20,
                "Mat_RoverDarkFrame",
                rot=(0.0, math.pi * 0.5, 0.0),
            )
            add_cylinder(
                bm,
                (sx * (TRACK_X + 0.36), ry, WHEEL_Z - 0.06),
                0.20,
                0.20,
                0.12,
                16,
                "Mat_RoverMetal",
                rot=(0.0, math.pi * 0.5, 0.0),
            )
            add_cylinder(
                bm,
                (sx * (TRACK_X + 0.42), ry, WHEEL_Z - 0.06),
                0.09,
                0.09,
                0.08,
                12,
                "Mat_RoverArmorDark",
                rot=(0.0, math.pi * 0.5, 0.0),
            )
        # Upper track return support bar
        add_box(bm, (sx * TRACK_X, 0.0, WHEEL_Z + 0.56), (0.62, 4.24, 0.16), "Mat_RoverDarkFrame")

    # 5e. Sleek Wrap-Around Front Segmented LED Headlight Bar (Zero Clipping! Front + Side views)
    # Swept 5-point visor conforming smoothly around the front prow bevel
    prow_frame_pts = [
        (-1.32, -3.33, 2.00),
        (-1.08, -3.48, 1.97),
        ( 0.00, -3.53, 1.96),
        ( 1.08, -3.48, 1.97),
        ( 1.32, -3.33, 2.00),
    ]
    add_ribbon(bm, prow_frame_pts, width=0.25, thickness=0.14, mat_name="Mat_RoverDarkFrame", up_hint=Vector((0, -1, 0)))
    prow_led_pts = [
        (-1.26, -3.37, 2.00),
        (-1.04, -3.53, 1.97),
        ( 0.00, -3.58, 1.96),
        ( 1.04, -3.53, 1.97),
        ( 1.26, -3.37, 2.00),
    ]
    add_ribbon(bm, prow_led_pts, width=0.15, thickness=0.07, mat_name="Mat_RoverHeadlight", up_hint=Vector((0, -1, 0)))
    # Crisp vertical segmented LED cell dividers along center bar
    for k in range(-7, 8):
        lx = k * 0.145
        ly = -3.61 + abs(lx) * 0.045
        add_box(bm, (lx, ly, 1.96), (0.018, 0.04, 0.155), "Mat_RoverDarkFrame")

    # 5f. Sleek Multi-Tier Functional Red Rear Tail & Brake Lights (Back + Top + Side views!)
    # Conformal rear bezel swept smoothly across the tapered rear hull
    rear_bezel_pts = [
        (-1.38, 3.24, 2.48),
        (-0.84, 3.43, 2.48),
        ( 0.00, 3.45, 2.48),
        ( 0.84, 3.43, 2.48),
        ( 1.38, 3.24, 2.48),
    ]
    add_ribbon(bm, rear_bezel_pts, width=0.30, thickness=0.14, mat_name="Mat_RoverDarkFrame", up_hint=Vector((0, 1, 0)))
    # 1) Center always-on crimson horizontal tail light bar (`Mat_RoverTailLight`)
    add_box(bm, (0.0, 3.51, 2.48), (1.36, 0.07, 0.12), "Mat_RoverTailLight")
    # 2) Flanking wide trapezoid red brake light pods (`Mat_RoverBrakeLight`)
    for sx in (-1.0, 1.0):
        pod_pts = [
            (sx * 0.78, 3.49, 2.48),
            (sx * 1.08, 3.42, 2.48),
            (sx * 1.36, 3.28, 2.48),
        ]
        add_ribbon(bm, pod_pts, width=0.19, thickness=0.07, mat_name="Mat_RoverBrakeLight", up_hint=Vector((0, 1, 0)))
        # 3) Upper rear shoulder wedge brake light pods (clearly visible from BOTH Back AND Top views!)
        add_box(
            bm,
            (sx * 1.06, 3.04, 2.88),
            (0.54, 0.42, 0.14),
            "Mat_RoverDarkFrame",
            rot=(-0.34, sx * -0.18, sx * -0.16),
        )
        add_box(
            bm,
            (sx * 1.07, 3.08, 2.92),
            (0.44, 0.32, 0.10),
            "Mat_RoverBrakeLight",
            rot=(-0.34, sx * -0.18, sx * -0.16),
        )

    # 5g. Iconic Flush Hull Neon Accent Strips (100% Proud of Surface, Zero Clipping!)
    for sx in (-1.0, 1.0):
        # 1) Front lower diagonal cyan strip along lower front hull bevel (Side + Front views!)
        fl_pts = []
        for y, blend in ((-2.68, 0.85), (-2.12, 0.50), (-1.48, 0.12)):
            _, _, _, _, xc, zc, xls, zls, _, _ = sample_hull(y)
            px = (xls * (1.0 - blend) + xc * blend) + 0.045
            pz = (zls * (1.0 - blend) + zc * blend)
            fl_pts.append((sx * px, y, pz))
        add_ribbon(bm, fl_pts, width=0.075, thickness=0.055, mat_name="Mat_RoverNeon", up_hint=Vector((sx, 0, -0.35)))

        # 2) Front upper hood bevel cyan strip (Top + Front views!)
        fu_pts = []
        for y in (-2.96, -2.22, -1.36):
            xt, zt, xus, zus, _, _, _, _, _, _ = sample_hull(y)
            px = (xt * 0.55 + xus * 0.45) + 0.03
            pz = (zt * 0.55 + zus * 0.45) + 0.03
            fu_pts.append((sx * px, y, pz))
        add_ribbon(bm, fu_pts, width=0.07, thickness=0.05, mat_name="Mat_RoverNeon", up_hint=Vector((sx * 0.45, 0, 1.0)))

        # 3) Rear upper fender horizontal cyan strip (Side + Top views!)
        ru_pts = []
        for y in (1.58, 2.25, 2.98):
            _, _, xus, zus, xc, zc, _, _, _, _ = sample_hull(y)
            px = (xus * 0.65 + xc * 0.35) + 0.045
            pz = (zus * 0.65 + zc * 0.35)
            ru_pts.append((sx * px, y, pz))
        add_ribbon(bm, ru_pts, width=0.072, thickness=0.052, mat_name="Mat_RoverNeon", up_hint=Vector((sx, 0, 0.35)))

        # 4) Mid-rear V-chevron along full flank + top shoulder (same player neon color!)
        p0_xt, p0_zt = sample_hull(-0.75)[0:2]
        p1_xt, p1_zt, p1_xus, p1_zus = sample_hull(0.18)[0:4]
        p2_xc, p2_zc = sample_hull(0.84)[4:6]
        p3_xls, p3_zls = sample_hull(0.16)[6:8]
        chev_pts = [
            (sx * (p0_xt + 0.03), -0.75, p0_zt + 0.025),
            (sx * (p1_xt + 0.035), 0.18, p1_zt + 0.025),
            (sx * (p1_xus + 0.05), 0.48, p1_zus + 0.01),
            (sx * (p2_xc + 0.055), 0.84, p2_zc),
            (sx * (p3_xls + 0.055), 0.16, p3_zls + 0.02),
        ]
        add_ribbon(bm, chev_pts, width=0.078, thickness=0.058, mat_name="Mat_RoverNeon", up_hint=Vector((sx, 0, 0.25)))

    return make_object_from_bmesh("Rover_Chassis", bm, smooth=False)


# -----------------------------------------------------------------------------
# 6. Build Continuous Rubber Inner Track Belts (`Rover_TrackBeltL / R`)
# -----------------------------------------------------------------------------
def build_track_belts():
    objs = []
    for side_name, sx in (("L", 1.0), ("R", -1.0)):
        bm = bmesh.new()
        cx = sx * TRACK_X
        half_w = TRACK_WIDTH * 0.5
        r_out = TRACK_BELT_R + 0.02
        r_in = TRACK_BELT_R - 0.065

        loop_pts = []
        n_arc = 18
        for i in range(n_arc + 1):
            ang = math.pi * 0.5 + (i / n_arc) * math.pi
            loop_pts.append((WHEEL_Y_FRONT + math.cos(ang), math.sin(ang)))
        for i in range(n_arc + 1):
            ang = -math.pi * 0.5 + (i / n_arc) * math.pi
            loop_pts.append((WHEEL_Y_REAR + math.cos(ang), math.sin(ang)))

        rings = []
        for idx_p, (yc_base, z_unit) in enumerate(loop_pts):
            if idx_p <= n_arc:
                cy = WHEEL_Y_FRONT
                ny = yc_base - WHEEL_Y_FRONT
            else:
                cy = WHEEL_Y_REAR
                ny = yc_base - WHEEL_Y_REAR
            nz = z_unit
            y_out = cy + ny * r_out
            z_out = WHEEL_Z + nz * r_out
            y_in = cy + ny * r_in
            z_in = WHEEL_Z + nz * r_in
            rings.append([
                bm.verts.new(Vector((cx - half_w, y_out, z_out))),
                bm.verts.new(Vector((cx + half_w, y_out, z_out))),
                bm.verts.new(Vector((cx + half_w * 0.96, y_in, z_in))),
                bm.verts.new(Vector((cx - half_w * 0.96, y_in, z_in))),
            ])

        faces = []
        m = len(rings)
        for i in range(m):
            r0 = rings[i]
            r1 = rings[(i + 1) % m]
            for j in range(4):
                jn = (j + 1) % 4
                faces.append(bm.faces.new((r0[j], r0[jn], r1[jn], r1[j])))
        set_faces_mat(faces, "Mat_RoverRubber")

        objs.append(make_object_from_bmesh(f"Rover_TrackBelt{side_name}", bm, smooth=False))
    return objs


# -----------------------------------------------------------------------------
# 7. Build Sculpted 3D Tread Cleat Template (`Rover_TreadCleat`, centered at origin)
# -----------------------------------------------------------------------------
def build_tread_cleat_template():
    bm = bmesh.new()
    # Base cleat bar
    add_box(bm, (0.0, 0.0, 0.014), (TRACK_WIDTH + 0.04, 0.33, 0.042), "Mat_RoverRubber")
    # Staggered chunky left/right chevron grip lugs
    add_box(bm, ( 0.24,  0.045, 0.052), (0.42, 0.135, 0.052), "Mat_RoverRubber", rot=(0.0, 0.0,  0.18))
    add_box(bm, (-0.24, -0.045, 0.052), (0.42, 0.135, 0.052), "Mat_RoverRubber", rot=(0.0, 0.0, -0.18))
    add_box(bm, ( 0.24, -0.100, 0.046), (0.36, 0.088, 0.040), "Mat_RoverRubber", rot=(0.0, 0.0,  0.18))
    add_box(bm, (-0.24,  0.100, 0.046), (0.36, 0.088, 0.040), "Mat_RoverRubber", rot=(0.0, 0.0, -0.18))
    # Central dark link channel
    add_box(bm, (0.0, 0.0, 0.036), (0.10, 0.31, 0.024), "Mat_RoverDarkFrame")
    return make_object_from_bmesh("Rover_TreadCleat", bm, location=(0.0, 0.0, 0.0), smooth=False)


# -----------------------------------------------------------------------------
# 8. Build 6 Road Wheels with Glowing Neon Rim Rings (`Rover_WheelFL/ML/RL/FR/MR/RR`)
# -----------------------------------------------------------------------------
def build_wheels():
    wheels = []
    wheel_specs = [
        ("FL",  1.0, WHEEL_Y_FRONT, "Mat_RoverNeon"),
        ("ML",  1.0, WHEEL_Y_MID,   "Mat_RoverNeon"),
        ("RL",  1.0, WHEEL_Y_REAR,  "Mat_RoverNeon"),
        ("FR", -1.0, WHEEL_Y_FRONT, "Mat_RoverNeon"),
        ("MR", -1.0, WHEEL_Y_MID,   "Mat_RoverNeon"),
        ("RR", -1.0, WHEEL_Y_REAR,  "Mat_RoverNeon"),
    ]

    for suffix, sx, wy, neon_mat in wheel_specs:
        bm = bmesh.new()
        w_width = TRACK_WIDTH - 0.10
        outer_x = sx * (w_width * 0.5)
        inner_x = -sx * (w_width * 0.5)

        add_cylinder(
            bm,
            (0.0, 0.0, 0.0),
            WHEEL_OUTER_R,
            WHEEL_OUTER_R,
            w_width,
            28,
            "Mat_RoverDarkFrame",
            rot=(0.0, math.pi * 0.5, 0.0),
        )
        add_cylinder(
            bm,
            (outer_x - sx * 0.05, 0.0, 0.0),
            WHEEL_OUTER_R * 0.72,
            WHEEL_OUTER_R * 0.66,
            0.14,
            24,
            "Mat_RoverMetal",
            rot=(0.0, math.pi * 0.5, 0.0),
        )
        add_cylinder(
            bm,
            (outer_x + sx * 0.02, 0.0, 0.0),
            WHEEL_OUTER_R * 0.44,
            WHEEL_OUTER_R * 0.38,
            0.12,
            20,
            "Mat_RoverArmorDark",
            rot=(0.0, math.pi * 0.5, 0.0),
        )
        add_cylinder(
            bm,
            (outer_x + sx * 0.07, 0.0, 0.0),
            0.16,
            0.13,
            0.10,
            16,
            "Mat_RoverMetal",
            rot=(0.0, math.pi * 0.5, 0.0),
        )
        for k in range(6):
            a = (k / 6.0) * math.tau
            cy = math.cos(a)
            cz = math.sin(a)
            add_box(
                bm,
                (outer_x - sx * 0.01, cy * 0.42, cz * 0.42),
                (0.08, 0.32, 0.09),
                "Mat_RoverDarkFrame",
                rot=(a, 0.0, 0.0),
            )
            add_cylinder(
                bm,
                (outer_x + sx * 0.05, cy * 0.26, cz * 0.26),
                0.048,
                0.042,
                0.08,
                8,
                "Mat_RoverMetal",
                rot=(0.0, math.pi * 0.5, 0.0),
            )

        # Glowing neon rim rings on BOTH outer and inner faces
        add_torus(
            bm,
            (outer_x + sx * 0.01, 0.0, 0.0),
            WHEEL_OUTER_R * 0.85,
            0.056,
            32,
            10,
            neon_mat,
            axis="X",
        )
        add_torus(
            bm,
            (inner_x - sx * 0.01, 0.0, 0.0),
            WHEEL_OUTER_R * 0.85,
            0.048,
            28,
            8,
            neon_mat,
            axis="X",
        )

        obj = make_object_from_bmesh(
            f"Rover_Wheel{suffix}",
            bm,
            location=(sx * TRACK_X, wy, WHEEL_Z),
            smooth=False,
        )
        wheels.append(obj)
    return wheels


# -----------------------------------------------------------------------------
# 9. Build Rotating Top Sensor/Radar Turret (`Rover_Turret`)
#    Origin at TURRET_PIVOT; front faces -Y (Blender) = +Z (glTF)!
# -----------------------------------------------------------------------------
def build_turret():
    bm = bmesh.new()

    # 9a. Armored low-profile circular turret cupola & stepped collar
    add_cylinder(bm, (0.0, 0.0, 0.06), 0.98, 0.94, 0.14, 30, "Mat_RoverArmorDark")
    add_cylinder(bm, (0.0, 0.0, 0.22), 0.88, 0.72, 0.24, 30, "Mat_RoverArmor")
    add_torus(bm, (0.0, 0.0, 0.13), 0.93, 0.036, 30, 8, "Mat_RoverArmor", axis="Z")
    add_torus(bm, (0.0, 0.0, 0.34), 0.72, 0.030, 28, 8, "Mat_RoverArmorDark", axis="Z")

    for k in range(6):
        a = (k / 6.0) * math.tau + math.pi / 6.0
        bx = math.cos(a) * 0.81
        by = math.sin(a) * 0.81
        add_box(bm, (bx, by, 0.20), (0.14, 0.14, 0.10), "Mat_RoverArmorDark", rot=(0.0, 0.0, a))

    # 9b. Front-Facing Optical Targeting Housing & Glowing Directional Brow (-Y = front!)
    add_box(bm, (0.0, -0.82, 0.21), (0.46, 0.36, 0.25), "Mat_RoverArmor")
    add_box(bm, (0.0, -0.96, 0.21), (0.36, 0.10, 0.19), "Mat_RoverDarkFrame")
    add_cylinder(bm, (0.0, -0.99, 0.21), 0.11, 0.10, 0.14, 18, "Mat_RoverMetal", rot=(math.pi * 0.5, 0.0, 0.0))
    add_cylinder(bm, (0.0, -1.05, 0.21), 0.078, 0.078, 0.05, 16, "Mat_RoverTurretOptic", rot=(math.pi * 0.5, 0.0, 0.0))
    # Crisp glowing directional pointer chevron on the turret's front brow (super clear from overhead!)
    add_ribbon(
        bm,
        [
            (-0.32, -0.76, 0.35),
            (-0.16, -0.91, 0.35),
            ( 0.00, -0.99, 0.35),
            ( 0.16, -0.91, 0.35),
            ( 0.32, -0.76, 0.35),
        ],
        width=0.062,
        thickness=0.048,
        mat_name="Mat_RoverTurretOptic",
        up_hint=Vector((0, 0, 1)),
    )

    # 9c. Central Hemispherical Electro-Optical Sensor Dome
    add_cylinder(bm, (0.0, 0.0, 0.40), 0.45, 0.43, 0.12, 24, "Mat_RoverDarkFrame")
    add_torus(bm, (0.0, 0.0, 0.45), 0.42, 0.030, 24, 8, "Mat_RoverMetal", axis="Z")
    res_dome = bmesh.ops.create_uvsphere(bm, u_segments=24, v_segments=14, radius=0.38)
    dome_verts = res_dome["verts"]
    bmesh.ops.transform(bm, matrix=Matrix.Translation(Vector((0.0, 0.0, 0.46))), verts=dome_verts)
    set_faces_mat(list({f for v in dome_verts for f in v.link_faces}), "Mat_RoverGlass")
    # Armored visor hood on rear half of dome
    add_cylinder(bm, (0.0, 0.09, 0.54), 0.39, 0.34, 0.14, 20, "Mat_RoverDarkFrame", rot=(-0.38, 0.0, 0.0))
    # Bright glowing forward sensor eye embedded in front of dome (-Y)
    add_cylinder(bm, (0.0, -0.34, 0.58), 0.105, 0.088, 0.12, 16, "Mat_RoverDarkFrame", rot=(math.pi * 0.5 - 0.18, 0.0, 0.0))
    add_cylinder(bm, (0.0, -0.39, 0.59), 0.065, 0.065, 0.05, 16, "Mat_RoverTurretOptic", rot=(math.pi * 0.5 - 0.18, 0.0, 0.0))

    # 9d. Offset Sleek Parabolic Radar Dish (clean clearance from dome, aimed squarely forward -Y!)
    dish_base = Vector((0.60, 0.28, 0.32))
    dish_pivot = Vector((0.66, 0.32, 0.62))
    add_cylinder(bm, dish_base, 0.09, 0.075, 0.12, 12, "Mat_RoverDarkFrame")
    add_tube_between(bm, dish_base, dish_pivot, 0.044, 0.038, 10, "Mat_RoverMetal")
    aim_dir = Vector((0.0, -0.94, 0.34)).normalized()
    dish_quat = aim_dir.to_track_quat("Z", "Y")
    dish_mat = Matrix.Translation(dish_pivot) @ dish_quat.to_matrix().to_4x4()
    dish_segs = 20
    dish_radii = [(0.0, 0.0), (0.10, 0.018), (0.20, 0.068), (0.27, 0.13)]
    dish_thick = 0.026
    front_rings = []
    back_rings = []
    for rr, zz in dish_radii[1:]:
        fr = []
        br = []
        for k in range(dish_segs):
            a = (k / dish_segs) * math.tau
            ca, sa = math.cos(a), math.sin(a)
            fr.append(bm.verts.new(dish_mat @ Vector((ca * rr, sa * rr, zz))))
            br.append(bm.verts.new(dish_mat @ Vector((ca * rr, sa * rr, zz - dish_thick))))
        front_rings.append(fr)
        back_rings.append(br)
    v_fc = bm.verts.new(dish_mat @ Vector((0.0, 0.0, 0.0)))
    v_bc = bm.verts.new(dish_mat @ Vector((0.0, 0.0, -dish_thick)))
    dish_faces = []
    for k in range(dish_segs):
        kn = (k + 1) % dish_segs
        dish_faces.append(bm.faces.new((v_fc, front_rings[0][k], front_rings[0][kn])))
        dish_faces.append(bm.faces.new((v_bc, back_rings[0][kn], back_rings[0][k])))
        for ri in range(len(front_rings) - 1):
            dish_faces.append(bm.faces.new((front_rings[ri][k], front_rings[ri + 1][k], front_rings[ri + 1][kn], front_rings[ri][kn])))
            dish_faces.append(bm.faces.new((back_rings[ri][k], back_rings[ri][kn], back_rings[ri + 1][kn], back_rings[ri + 1][k])))
        dish_faces.append(bm.faces.new((front_rings[-1][k], back_rings[-1][k], back_rings[-1][kn], front_rings[-1][kn])))
    set_faces_mat(dish_faces, "Mat_RoverArmorDark")
    add_tube_between(bm, dish_pivot, dish_pivot + aim_dir * 0.22, 0.026, 0.015, 10, "Mat_RoverMetal")
    add_cylinder(
        bm,
        dish_pivot + aim_dir * 0.23,
        0.030,
        0.022,
        0.035,
        10,
        "Mat_RoverTurretOptic",
        rot=dish_quat.to_euler(),
    )

    # 9e. Rear Turret Comms Block (no whip antenna)
    add_box(bm, (-0.38, 0.44, 0.36), (0.24, 0.24, 0.15), "Mat_RoverArmor")

    return make_object_from_bmesh("Rover_Turret", bm, location=TURRET_PIVOT, smooth=False)


# -----------------------------------------------------------------------------
# 10. Assemble Scene & Verify Bounds
# -----------------------------------------------------------------------------
chassis_obj = build_chassis()
belt_objs = build_track_belts()
cleat_obj = build_tread_cleat_template()
wheel_objs = build_wheels()
turret_obj = build_turret()

bpy.context.view_layer.update()

measure_objs = [chassis_obj, *belt_objs, *wheel_objs, turret_obj]
min_co = [float("inf")] * 3
max_co = [float("-inf")] * 3
total_tris = 0
for o in measure_objs:
    mw = o.matrix_world
    for v in o.data.vertices:
        w = mw @ v.co
        for k in range(3):
            if w[k] < min_co[k]:
                min_co[k] = w[k]
            if w[k] > max_co[k]:
                max_co[k] = w[k]
    total_tris += sum(len(p.vertices) - 2 for p in o.data.polygons)
cleat_tris = sum(len(p.vertices) - 2 for p in cleat_obj.data.polygons)

print(
    f"Rover bounds (Blender XYZ): "
    f"X=[{min_co[0]:.3f}, {max_co[0]:.3f}] (W={max_co[0]-min_co[0]:.3f}), "
    f"Y=[{min_co[1]:.3f}, {max_co[1]:.3f}] (L={max_co[1]-min_co[1]:.3f}), "
    f"Z=[{min_co[2]:.3f}, {max_co[2]:.3f}] (H={max_co[2]-min_co[2]:.3f}), "
    f"base_tris={total_tris}, cleat_tris={cleat_tris}"
)

# -----------------------------------------------------------------------------
# 11. Export Self-Contained Embedded glTF (`assets/meshes/rover.gltf`)
# -----------------------------------------------------------------------------
script_dir = os.path.dirname(os.path.abspath(__file__)) if "__file__" in globals() else os.path.join(os.getcwd(), "scripts")
output_dir = os.path.join(os.path.dirname(script_dir), "assets", "meshes")
os.makedirs(output_dir, exist_ok=True)
gltf_path = os.path.join(output_dir, "rover.gltf")
bin_path = os.path.join(output_dir, "rover.bin")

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
        "name": "Armored Recon Rover",
        "trackX": TRACK_X,
        "wheelFrontZ": -WHEEL_Y_FRONT,
        "wheelMidZ": -WHEEL_Y_MID,
        "wheelRearZ": -WHEEL_Y_REAR,
        "wheelY": WHEEL_Z,
        "wheelRadius": WHEEL_OUTER_R,
        "cleatOrbitRadius": CLEAT_ORBIT_R,
        "turretPivotGltf": [TURRET_PIVOT[0], TURRET_PIVOT[2], -TURRET_PIVOT[1]],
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
# 12. Optional Preview Renders (when --render-preview <dir> is passed)
# -----------------------------------------------------------------------------
if "--render-preview" in sys.argv:
    idx = sys.argv.index("--render-preview")
    preview_dir = sys.argv[idx + 1] if idx + 1 < len(sys.argv) else "/tmp"
    os.makedirs(preview_dir, exist_ok=True)

    cleat_obj.hide_render = True
    straight_len = WHEEL_Y_REAR - WHEEL_Y_FRONT
    arc_len = math.pi * CLEAT_ORBIT_R
    perim = 2.0 * straight_len + 2.0 * arc_len
    n_cleats = 36
    for sx in (-1.0, 1.0):
        for ci in range(n_cleats):
            s = (ci / n_cleats) * perim
            if s < straight_len:
                py = WHEEL_Y_REAR - s
                pz = WHEEL_Z + CLEAT_ORBIT_R
                rot_x = 0.0
            elif s < straight_len + arc_len:
                a = (s - straight_len) / CLEAT_ORBIT_R
                py = WHEEL_Y_FRONT - math.sin(a) * CLEAT_ORBIT_R
                pz = WHEEL_Z + math.cos(a) * CLEAT_ORBIT_R
                rot_x = a
            elif s < 2.0 * straight_len + arc_len:
                py = WHEEL_Y_FRONT + (s - straight_len - arc_len)
                pz = WHEEL_Z - CLEAT_ORBIT_R
                rot_x = math.pi
            else:
                a = (s - 2.0 * straight_len - arc_len) / CLEAT_ORBIT_R
                py = WHEEL_Y_REAR + math.sin(a) * CLEAT_ORBIT_R
                pz = WHEEL_Z - math.cos(a) * CLEAT_ORBIT_R
                rot_x = math.pi + a
            inst = bpy.data.objects.new(f"PreviewCleat_{sx}_{ci}", cleat_obj.data)
            inst.location = Vector((sx * TRACK_X, py, pz))
            inst.rotation_euler = Euler((rot_x, 0.0, 0.0), "XYZ")
            bpy.context.collection.objects.link(inst)

    # Light up brake lights in preview to visually confirm back & top appearance
    bsdf_brake = mat_brakelight.node_tree.nodes.get("Principled BSDF")
    if bsdf_brake:
        bsdf_brake.inputs["Base Color"].default_value = (1.0, 0.03, 0.03, 1.0)
        bsdf_brake.inputs["Emission Strength"].default_value = 4.0

    scene = bpy.context.scene
    scene.render.engine = "CYCLES"
    scene.cycles.device = "CPU"
    scene.cycles.samples = 16
    scene.cycles.max_bounces = 4
    scene.cycles.use_denoising = False
    scene.render.resolution_x = 640
    scene.render.resolution_y = 420
    scene.render.image_settings.file_format = "PNG"

    world = bpy.data.worlds.new("PreviewWorld")
    scene.world = world
    bg = world.node_tree.nodes.get("Background")
    if bg:
        bg.inputs["Color"].default_value = (0.04, 0.06, 0.09, 1.0)
        bg.inputs["Strength"].default_value = 0.85

    def add_light(name, loc, energy, color=(1, 1, 1), size=6.0):
        ldata = bpy.data.lights.new(name, type="AREA")
        ldata.energy = energy
        ldata.color = color
        ldata.size = size
        lobj = bpy.data.objects.new(name, ldata)
        lobj.location = loc
        direction = Vector((0, 0, 2.0)) - Vector(loc)
        lobj.rotation_euler = direction.to_track_quat("-Z", "Y").to_euler()
        bpy.context.collection.objects.link(lobj)

    add_light("KeyLight", (-7.0, -6.5, 9.5), 1150.0, (1.0, 0.98, 0.94), 6.5)
    add_light("FillLight", (7.5, 4.5, 6.5), 550.0, (0.78, 0.88, 1.0), 6.5)
    add_light("RimLight", (0.0, 8.5, 6.5), 750.0, (0.95, 0.90, 0.85), 5.5)

    cam_data = bpy.data.cameras.new("PreviewCam")
    cam_obj = bpy.data.objects.new("PreviewCam", cam_data)
    bpy.context.collection.objects.link(cam_obj)
    scene.camera = cam_obj

    views = [
        ("side",  Vector((-10.8,  0.0, 2.10)), Vector((0.0,  0.0, 2.00)), 40.0),
        ("front", Vector((  0.0, -10.8, 2.15)), Vector((0.0,  0.0, 2.00)), 42.0),
        ("back",  Vector((  0.0,  10.8, 2.20)), Vector((0.0,  0.0, 2.05)), 42.0),
        ("top",   Vector((  0.0,  0.0, 15.20)), Vector((0.0,  0.0, 1.60)), 38.0),
        ("hero",  Vector((-7.6, -7.0,  4.40)), Vector((0.0, -0.1, 1.95)), 38.0),
    ]
    for vname, loc, target, lens in views:
        cam_data.lens = lens
        cam_obj.location = loc
        direction = target - loc
        up_axis = "X" if vname == "top" else "Y"
        cam_obj.rotation_euler = direction.to_track_quat("-Z", up_axis).to_euler()
        scene.render.filepath = os.path.join(preview_dir, f"rover_{vname}.png")
        bpy.ops.render.render(write_still=True)
        print(f"Rendered preview: {scene.render.filepath}")

print("Rover vehicle generation completed successfully!")
