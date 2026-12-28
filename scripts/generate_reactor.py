#!/usr/bin/env python3
"""
generate_reactor.py
Generates the animated Fusion Reactor 3D model for the top of the Center Power Tower
in vector.rush and exports it to meshes/reactor.gltf using Blender.

Target height: ~28.75 units (1.5x PICKUP_HEIGHT = 19.1667 * 1.5).
Base radius: ~14.6 units (seats flush onto the 15.0-radius Center Power Tower).
4 articulated N/S/E/W arms hinge at r = 11.5 and extend 18.5 units to place each
switch pad at exact r = 30.0 (6 intersections from center, within the 35.0m 2nd-tier roof).
"""

import bpy
import bmesh
import math
import os
import json
import base64
from mathutils import Vector, Matrix

# -----------------------------------------------------------------------------
# 1. Clear scene
# -----------------------------------------------------------------------------
bpy.ops.wm.read_factory_settings(use_empty=True)

PICKUP_HEIGHT = ((25.0 * 2.0) / 3.0) * 1.15  # 19.1666667
REACTOR_HEIGHT = PICKUP_HEIGHT * 1.5          # 28.75
TOWER_RADIUS = 15.0
ARM_HINGE_R = 11.5
ARM_LENGTH = 18.5  # 11.5 + 18.5 = 30.0 = 6 * GRID_SPACING


def create_pbr_material(
    name,
    base_rgb,
    roughness=0.4,
    metallic=0.7,
    emissive_rgb=(0.0, 0.0, 0.0),
    emissive_strength=0.0,
):
    mat = bpy.data.materials.new(name)
    mat.use_nodes = True
    nodes = mat.node_tree.nodes
    bsdf = nodes.get("Principled BSDF")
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


mat_metal = create_pbr_material(
    "Mat_ReactorMetal", (0.06, 0.09, 0.15), roughness=0.35, metallic=0.88
)
mat_gear_steel = create_pbr_material(
    "Mat_ReactorGearSteel", (0.14, 0.19, 0.28), roughness=0.28, metallic=0.92
)
mat_gear_brass = create_pbr_material(
    "Mat_ReactorGearBrass", (0.48, 0.34, 0.14), roughness=0.30, metallic=0.90
)
mat_neon_cyan = create_pbr_material(
    "Mat_ReactorNeonCyan",
    (0.05, 0.85, 1.0),
    roughness=0.15,
    metallic=0.1,
    emissive_rgb=(0.0, 0.92, 1.0),
    emissive_strength=3.2,
)
mat_neon_magenta = create_pbr_material(
    "Mat_ReactorNeonMagenta",
    (1.0, 0.12, 0.72),
    roughness=0.15,
    metallic=0.1,
    emissive_rgb=(1.0, 0.1, 0.68),
    emissive_strength=2.8,
)
mat_core_plasma = create_pbr_material(
    "Mat_ReactorCorePlasma",
    (0.65, 0.96, 1.0),
    roughness=0.08,
    metallic=0.0,
    emissive_rgb=(0.25, 0.95, 1.0),
    emissive_strength=4.5,
)
mat_switch_pads = {
    "North": create_pbr_material(
        "Mat_SwitchGlow_North",
        (1.0, 0.55, 0.08),
        roughness=0.15,
        metallic=0.1,
        emissive_rgb=(1.0, 0.45, 0.05),
        emissive_strength=3.0,
    ),
    "East": create_pbr_material(
        "Mat_SwitchGlow_East",
        (1.0, 0.55, 0.08),
        roughness=0.15,
        metallic=0.1,
        emissive_rgb=(1.0, 0.45, 0.05),
        emissive_strength=3.0,
    ),
    "South": create_pbr_material(
        "Mat_SwitchGlow_South",
        (1.0, 0.55, 0.08),
        roughness=0.15,
        metallic=0.1,
        emissive_rgb=(1.0, 0.45, 0.05),
        emissive_strength=3.0,
    ),
    "West": create_pbr_material(
        "Mat_SwitchGlow_West",
        (1.0, 0.55, 0.08),
        roughness=0.15,
        metallic=0.1,
        emissive_rgb=(1.0, 0.45, 0.05),
        emissive_strength=3.0,
    ),
}


def assign_mat(obj, mat):
    if len(obj.data.materials) == 0:
        obj.data.materials.append(mat)
    else:
        obj.data.materials[0] = mat


def make_empty(name, location=(0.0, 0.0, 0.0), parent=None):
    empty = bpy.data.objects.new(name, None)
    empty.empty_display_type = "PLAIN_AXES"
    empty.location = location
    bpy.context.collection.objects.link(empty)
    if parent:
        empty.parent = parent
    return empty


def create_cylinder(name, radius_bottom, radius_top, height, segments, mat, center_z=0.0, parent=None):
    bm = bmesh.new()
    bmesh.ops.create_cone(
        bm,
        cap_ends=True,
        cap_tris=False,
        segments=segments,
        radius1=radius_bottom,
        radius2=radius_top,
        depth=height,
        matrix=Matrix.Translation((0.0, 0.0, center_z)),
    )
    mesh = bpy.data.meshes.new(name)
    bm.to_mesh(mesh)
    bm.free()
    obj = bpy.data.objects.new(name, mesh)
    bpy.context.collection.objects.link(obj)
    assign_mat(obj, mat)
    if parent:
        obj.parent = parent
    return obj


def create_box(name, size_xyz, location, mat, parent=None):
    bm = bmesh.new()
    bmesh.ops.create_cube(bm, size=1.0)
    bmesh.ops.scale(bm, vec=size_xyz, verts=bm.verts)
    mesh = bpy.data.meshes.new(name)
    bm.to_mesh(mesh)
    bm.free()
    obj = bpy.data.objects.new(name, mesh)
    obj.location = location
    bpy.context.collection.objects.link(obj)
    assign_mat(obj, mat)
    if parent:
        obj.parent = parent
    return obj


def create_torus(name, major_r, minor_r, major_seg, minor_seg, mat, parent=None, location=(0.0, 0.0, 0.0), rotation=(0.0, 0.0, 0.0)):
    bm = bmesh.new()
    verts_grid = []
    for i in range(major_seg):
        theta = (2.0 * math.pi * i) / major_seg
        ct, st = math.cos(theta), math.sin(theta)
        ring = []
        for j in range(minor_seg):
            phi = (2.0 * math.pi * j) / minor_seg
            cp, sp = math.cos(phi), math.sin(phi)
            r = major_r + minor_r * cp
            v = bm.verts.new((r * ct, r * st, minor_r * sp))
            ring.append(v)
        verts_grid.append(ring)

    for i in range(major_seg):
        ni = (i + 1) % major_seg
        for j in range(minor_seg):
            nj = (j + 1) % minor_seg
            bm.faces.new((
                verts_grid[i][j],
                verts_grid[ni][j],
                verts_grid[ni][nj],
                verts_grid[i][nj],
            ))
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    mesh = bpy.data.meshes.new(name)
    bm.to_mesh(mesh)
    bm.free()
    obj = bpy.data.objects.new(name, mesh)
    obj.location = location
    obj.rotation_euler = rotation
    bpy.context.collection.objects.link(obj)
    assign_mat(obj, mat)
    if parent:
        obj.parent = parent
    return obj


def create_tube(name, points, radius, segments, mat, parent=None):
    bm = bmesh.new()
    rings = []
    for i, pt in enumerate(points):
        if i == 0:
            tangent = (points[1] - points[0]).normalized()
        elif i == len(points) - 1:
            tangent = (points[-1] - points[-2]).normalized()
        else:
            tangent = (points[i + 1] - points[i - 1]).normalized()

        up = Vector((0.0, 0.0, 1.0))
        if abs(tangent.dot(up)) > 0.92:
            up = Vector((1.0, 0.0, 0.0))
        normal = tangent.cross(up).normalized()
        binormal = tangent.cross(normal).normalized()

        ring = []
        for s in range(segments):
            phi = (2.0 * math.pi * s) / segments
            offset = normal * (math.cos(phi) * radius) + binormal * (math.sin(phi) * radius)
            ring.append(bm.verts.new(pt + offset))
        rings.append(ring)

    for i in range(len(rings) - 1):
        for s in range(segments):
            ns = (s + 1) % segments
            bm.faces.new((rings[i][s], rings[i][ns], rings[i + 1][ns], rings[i + 1][s]))
    bm.faces.new(list(reversed(rings[0])))
    bm.faces.new(rings[-1])
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)

    mesh = bpy.data.meshes.new(name)
    bm.to_mesh(mesh)
    bm.free()
    obj = bpy.data.objects.new(name, mesh)
    bpy.context.collection.objects.link(obj)
    assign_mat(obj, mat)
    if parent:
        obj.parent = parent
    return obj


def create_gear(name, outer_r, inner_r, thickness, num_teeth, spoke_count, mat, parent=None, location=(0.0, 0.0, 0.0), rotation=(0.0, 0.0, 0.0)):
    """Builds a spoked mechanical gear centered at origin in XY plane (Z-thickness)."""
    bm = bmesh.new()
    half_h = thickness * 0.5
    root_r = outer_r * 0.88
    tip_r = outer_r
    rim_inner_r = max(inner_r + 0.5, root_r * 0.72)

    # Outer toothed rim ring (4 steps per tooth)
    steps = num_teeth * 4
    top_outer = []
    bot_outer = []
    top_rim_in = []
    bot_rim_in = []

    for i in range(steps):
        ang = (2.0 * math.pi * i) / steps
        phase = i % 4
        # Tooth profile: root -> flank up -> tip -> flank down
        if phase in (1, 2):
            r_out = tip_r
        else:
            r_out = root_r
        ca, sa = math.cos(ang), math.sin(ang)
        top_outer.append(bm.verts.new((r_out * ca, r_out * sa, half_h)))
        bot_outer.append(bm.verts.new((r_out * ca, r_out * sa, -half_h)))
        top_rim_in.append(bm.verts.new((rim_inner_r * ca, rim_inner_r * sa, half_h)))
        bot_rim_in.append(bm.verts.new((rim_inner_r * ca, rim_inner_r * sa, -half_h)))

    for i in range(steps):
        ni = (i + 1) % steps
        # Outer tooth wall
        bm.faces.new((bot_outer[i], bot_outer[ni], top_outer[ni], top_outer[i]))
        # Inner rim wall
        bm.faces.new((top_rim_in[i], top_rim_in[ni], bot_rim_in[ni], bot_rim_in[i]))
        # Top cap
        bm.faces.new((top_rim_in[i], top_outer[i], top_outer[ni], top_rim_in[ni]))
        # Bottom cap
        bm.faces.new((bot_outer[i], bot_rim_in[i], bot_rim_in[ni], bot_outer[ni]))

    # Inner hub ring
    hub_seg = max(16, spoke_count * 4)
    hub_out_r = inner_r + max(0.7, (rim_inner_r - inner_r) * 0.25)
    top_hub_out, bot_hub_out, top_hub_in, bot_hub_in = [], [], [], []
    for i in range(hub_seg):
        ang = (2.0 * math.pi * i) / hub_seg
        ca, sa = math.cos(ang), math.sin(ang)
        top_hub_out.append(bm.verts.new((hub_out_r * ca, hub_out_r * sa, half_h)))
        bot_hub_out.append(bm.verts.new((hub_out_r * ca, hub_out_r * sa, -half_h)))
        top_hub_in.append(bm.verts.new((inner_r * ca, inner_r * sa, half_h)))
        bot_hub_in.append(bm.verts.new((inner_r * ca, inner_r * sa, -half_h)))

    for i in range(hub_seg):
        ni = (i + 1) % hub_seg
        bm.faces.new((bot_hub_out[i], bot_hub_out[ni], top_hub_out[ni], top_hub_out[i]))
        bm.faces.new((top_hub_in[i], top_hub_in[ni], bot_hub_in[ni], bot_hub_in[i]))
        bm.faces.new((top_hub_in[i], top_hub_out[i], top_hub_out[ni], top_hub_in[ni]))
        bm.faces.new((bot_hub_out[i], bot_hub_in[i], bot_hub_in[ni], bot_hub_out[ni]))

    # Spokes bridging hub to rim
    spoke_len = rim_inner_r - hub_out_r + 0.35
    spoke_mid = (rim_inner_r + hub_out_r) * 0.5
    spoke_w = max(0.55, outer_r * 0.11)
    spoke_h = thickness * 0.72
    for s in range(spoke_count):
        ang = (2.0 * math.pi * s) / spoke_count
        rot_z = Matrix.Rotation(ang, 4, "Z")
        trans = Matrix.Translation((spoke_mid, 0.0, 0.0))
        scale_m = Matrix.Diagonal((spoke_len, spoke_w, spoke_h, 1.0))
        bmesh.ops.create_cube(bm, size=1.0, matrix=rot_z @ trans @ scale_m)

    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    mesh = bpy.data.meshes.new(name)
    bm.to_mesh(mesh)
    bm.free()
    obj = bpy.data.objects.new(name, mesh)
    obj.location = location
    obj.rotation_euler = rotation
    bpy.context.collection.objects.link(obj)
    assign_mat(obj, mat)
    if parent:
        obj.parent = parent
    return obj


# -----------------------------------------------------------------------------
# 2. Root Hierarchy (Blender Z-up -> glTF Y-up)
# -----------------------------------------------------------------------------
reactor_root = make_empty("ReactorRoot")

# Stator Base Pedestal seated cleanly on top of 15.0m radius Power Tower
create_cylinder("ReactorBaseDeck", 14.8, 14.2, 2.2, 48, mat_metal, center_z=1.1, parent=reactor_root)
create_cylinder("ReactorBaseCoreCollar", 11.2, 10.6, 2.4, 36, mat_metal, center_z=3.0, parent=reactor_root)
create_torus("ReactorBaseNeonRing", 14.4, 0.28, 48, 12, mat_neon_cyan, parent=reactor_root, location=(0.0, 0.0, 2.2))
create_torus("ReactorUpperNeonRing", 10.7, 0.24, 48, 12, mat_neon_magenta, parent=reactor_root, location=(0.0, 0.0, 4.2))

# Central Plasma Core & Column (peaking at REACTOR_HEIGHT = 28.75)
create_cylinder("ReactorPlasmaColumn", 2.3, 1.7, 25.5, 24, mat_core_plasma, center_z=14.0, parent=reactor_root)

# Central Fusion Sphere
bm_sphere = bmesh.new()
bmesh.ops.create_uvsphere(bm_sphere, u_segments=32, v_segments=20, radius=4.6)
sphere_mesh = bpy.data.meshes.new("ReactorFusionSphere")
bm_sphere.to_mesh(sphere_mesh)
bm_sphere.free()
sphere_obj = bpy.data.objects.new("ReactorFusionSphere", sphere_mesh)
sphere_obj.location = (0.0, 0.0, 13.8)
bpy.context.collection.objects.link(sphere_obj)
assign_mat(sphere_obj, mat_core_plasma)
sphere_obj.parent = reactor_root

# Top Collector Crown Cap reaching exact REACTOR_HEIGHT (28.75)
create_cylinder("ReactorCrownHub", 7.8, 5.6, 2.2, 32, mat_metal, center_z=23.5, parent=reactor_root)
create_torus("ReactorCrownNeon", 7.7, 0.26, 40, 12, mat_neon_cyan, parent=reactor_root, location=(0.0, 0.0, 24.5))
create_cylinder("ReactorApexSpire", 1.8, 0.25, 4.25, 16, mat_gear_steel, center_z=26.625, parent=reactor_root)
create_torus("ReactorApexBeacon", 1.5, 0.22, 24, 10, mat_neon_magenta, parent=reactor_root, location=(0.0, 0.0, 26.8))

# -----------------------------------------------------------------------------
# 3. Mechanical Gears (Animated in Three.js)
# -----------------------------------------------------------------------------
create_gear(
    "Gear_LowerBull", outer_r=12.4, inner_r=6.8, thickness=1.1, num_teeth=24, spoke_count=6,
    mat=mat_gear_steel, parent=reactor_root, location=(0.0, 0.0, 4.7)
)
create_gear(
    "Gear_MidRing", outer_r=9.4, inner_r=5.8, thickness=0.95, num_teeth=18, spoke_count=5,
    mat=mat_gear_brass, parent=reactor_root, location=(0.0, 0.0, 13.8)
)
create_gear(
    "Gear_UpperCrown", outer_r=7.6, inner_r=3.6, thickness=0.9, num_teeth=16, spoke_count=4,
    mat=mat_gear_steel, parent=reactor_root, location=(0.0, 0.0, 21.8)
)

# 4 Diagonal Structural Pylons + Meshed Vertical Bevel Gears + Coil Bands (at 45, 135, 225, 315 deg)
for idx, deg in enumerate([45.0, 135.0, 225.0, 315.0]):
    rad = math.radians(deg)
    ca, sa = math.cos(rad), math.sin(rad)

    # Pylon housing at r = 10.6
    px, py = ca * 10.6, sa * 10.6
    pylon = create_cylinder(
        f"CoilPylon_{idx}", 1.1, 0.85, 19.5, 12, mat_metal, center_z=12.0, parent=reactor_root
    )
    pylon.location = (px, py, 0.0)

    # Neon induction coil rings on pylon
    for ring_idx, rz in enumerate([6.5, 10.0, 13.5, 17.0, 20.5]):
        create_torus(
            f"CoilRing_{idx}_{ring_idx}", 1.25, 0.18, 20, 8,
            mat_neon_cyan if ring_idx % 2 == 0 else mat_neon_magenta,
            parent=reactor_root, location=(px, py, rz)
        )

    # Vertical pinion gear mounted outside pylon facing radially
    gx, gy = ca * 12.1, sa * 12.1
    create_gear(
        f"Gear_Vertical_{idx}", outer_r=3.2, inner_r=0.9, thickness=0.75, num_teeth=12, spoke_count=4,
        mat=mat_gear_brass if idx % 2 == 0 else mat_gear_steel,
        parent=reactor_root,
        location=(gx, gy, 8.6),
        rotation=(math.pi * 0.5, 0.0, rad + math.pi * 0.5),
    )

    # Upper vertical pinion gear
    ugx, ugy = ca * 8.9, sa * 8.9
    create_gear(
        f"Gear_UpperVert_{idx}", outer_r=2.3, inner_r=0.7, thickness=0.65, num_teeth=10, spoke_count=4,
        mat=mat_gear_steel if idx % 2 == 0 else mat_gear_brass,
        parent=reactor_root,
        location=(ugx, ugy, 19.4),
        rotation=(math.pi * 0.5, 0.0, rad + math.pi * 0.5),
    )

# 3 Tilted Gyroscope Containment Gimbal Rings around core
for g_idx, (r_g, rot_e) in enumerate([
    (6.2, (0.55, 0.25, 0.0)),
    (7.1, (-0.50, 0.65, 0.4)),
    (8.0, (0.20, -0.60, 0.9)),
]):
    gimbal_pivot = make_empty(f"CoreGimbal_{g_idx}", location=(0.0, 0.0, 13.8), parent=reactor_root)
    create_torus(
        f"CoreGimbalRing_{g_idx}", r_g, 0.26, 44, 10,
        mat_gear_steel if g_idx == 1 else mat_neon_cyan,
        parent=gimbal_pivot, rotation=rot_e
    )

# -----------------------------------------------------------------------------
# 4. Sweeping Curved Electrical / Neon Coolant Tubes (8 helices around reactor)
# -----------------------------------------------------------------------------
for t_idx in range(8):
    base_ang = (2.0 * math.pi * t_idx) / 8.0 + math.pi / 8.0
    pts = []
    steps = 18
    for s in range(steps + 1):
        u = s / steps
        ang = base_ang + u * (math.pi * 0.45) * (1.0 if t_idx % 2 == 0 else -1.0)
        z = 2.4 + u * 21.0
        # Bow outward gracefully around the mid-section gears
        r = 12.8 * (1.0 - u) + 7.2 * u + math.sin(u * math.pi) * 2.4
        pts.append(Vector((r * math.cos(ang), r * math.sin(ang), z)))
    tube_mat = mat_neon_cyan if t_idx % 2 == 0 else mat_neon_magenta
    create_tube(f"NeonTube_{t_idx}", pts, 0.24, 10, tube_mat, parent=reactor_root)

# -----------------------------------------------------------------------------
# 5. 4 Articulated N / E / S / W Retractable Arms + Jump-Switch Pads
# Blender axis mapping into glTF Y-up:
#   North (-Z in Three) = +Y in Blender  (yaw = +90 deg around Z from +X)
#   East  (+X in Three) = +X in Blender  (yaw =   0 deg around Z from +X)
#   South (+Z in Three) = -Y in Blender  (yaw = -90 deg around Z from +X)
#   West  (-X in Three) = -X in Blender  (yaw = 180 deg around Z from +X)
# Inside each ArmDir node (+X outward):
#   ArmHinge sits at (ARM_HINGE_R, 0, z_hinge) and rotates around local Y:
#     rotation_euler.y =  0.0      -> arm extends flat along +X out to r = 30.0 (deployed)
#     rotation_euler.y = -pi/2 * 0.96 -> arm folds upright along +Z (tucked against reactor)
# -----------------------------------------------------------------------------
CARDINAL_ARMS = [
    ("North", math.pi * 0.5),
    ("East", 0.0),
    ("South", -math.pi * 0.5),
    ("West", math.pi),
]

for dir_name, yaw_z in CARDINAL_ARMS:
    arm_mount = make_empty(f"ArmMount_{dir_name}", location=(0.0, 0.0, 0.0), parent=reactor_root)
    arm_mount.rotation_euler = (0.0, 0.0, yaw_z)

    # Hinge bracket on stator perimeter
    create_box(
        f"ArmBracket_{dir_name}",
        (1.8, 2.2, 2.0),
        (ARM_HINGE_R - 0.5, 0.0, 1.4),
        mat_metal,
        parent=arm_mount,
    )

    arm_hinge = make_empty(
        f"ArmHinge_{dir_name}",
        location=(ARM_HINGE_R, 0.0, 1.35),
        parent=arm_mount,
    )
    # Initial resting pose in glTF: folded upright (-86 deg around local Y raises +X into +Z!)
    arm_hinge.rotation_euler = (0.0, -math.radians(86.0), 0.0)

    # Dual structural rails + central neon power conduit extending from x=0 to x=ARM_LENGTH
    create_box(
        f"ArmStrutL_{dir_name}",
        (ARM_LENGTH - 1.4, 0.45, 0.55),
        ((ARM_LENGTH - 1.4) * 0.5, 0.72, 0.0),
        mat_gear_steel,
        parent=arm_hinge,
    )
    create_box(
        f"ArmStrutR_{dir_name}",
        (ARM_LENGTH - 1.4, 0.45, 0.55),
        ((ARM_LENGTH - 1.4) * 0.5, -0.72, 0.0),
        mat_gear_steel,
        parent=arm_hinge,
    )
    create_box(
        f"ArmConduit_{dir_name}",
        (ARM_LENGTH - 1.8, 0.32, 0.32),
        ((ARM_LENGTH - 1.8) * 0.5, 0.0, 0.05),
        mat_neon_cyan,
        parent=arm_hinge,
    )

    # Switch Assembly centered at x = ARM_LENGTH (r = 11.5 + 18.5 = 30.0m!)
    switch_group = make_empty(
        f"SwitchPad_{dir_name}",
        location=(ARM_LENGTH, 0.0, 0.0),
        parent=arm_hinge,
    )
    # Base housing (50% larger footprint)
    create_cylinder(
        f"SwitchBase_{dir_name}", 3.15, 2.625, 1.0, 20, mat_metal, center_z=-0.35, parent=switch_group
    )
    # Glowing switch actuator pad & jump target pylon (kept low so vehicle jump clears it)
    sw_mat = mat_switch_pads[dir_name]
    create_torus(
        f"SwitchRing_{dir_name}", 2.625, 0.30, 28, 8, sw_mat, parent=switch_group, location=(0.0, 0.0, 0.10)
    )
    create_cylinder(
        f"SwitchCore_{dir_name}", 1.35, 0.75, 1.25, 16, sw_mat, center_z=0.35, parent=switch_group
    )

# -----------------------------------------------------------------------------
# 6. Export to glTF (Separate + Embedded Data URI)
# -----------------------------------------------------------------------------
script_dir = os.path.dirname(os.path.abspath(__file__)) if "__file__" in globals() else os.path.join(os.getcwd(), "scripts")
output_dir = os.path.join(os.path.dirname(script_dir), "assets", "meshes")
os.makedirs(output_dir, exist_ok=True)
gltf_path = os.path.join(output_dir, "reactor.gltf")
bin_path = os.path.join(output_dir, "reactor.bin")

bpy.ops.export_scene.gltf(
    filepath=gltf_path,
    export_format="GLTF_SEPARATE",
    export_animations=False,
    export_apply=True,
)
print(f"Exported reactor gltf: {gltf_path}")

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
        "name": "Fusion Reactor",
        "height": REACTOR_HEIGHT,
        "towerRadius": TOWER_RADIUS,
        "armHingeR": ARM_HINGE_R,
        "armLength": ARM_LENGTH,
    }

    with open(gltf_path, "w", encoding="utf-8") as f_gltf:
        json.dump(gltf_json, f_gltf, indent=2)
    os.remove(bin_path)
    print(f"Embedded binary buffer into {gltf_path} (size: {os.path.getsize(gltf_path)} bytes)")

print("Reactor generation completed successfully!")
