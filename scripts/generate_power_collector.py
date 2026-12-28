#!/usr/bin/env python3
"""
generate_power_collector.py
Generates the futuristic Center Power Collector 3D model placed at the center of each
of the 12 outer perimeter squares in vector.rush, exporting an embedded self-contained
glTF at assets/meshes/powerCollector.gltf using Blender.

Dimensions (Blender Z-up -> Three.js Y-up):
  - Base diameter: 18.0 units (r = 9.0, seats cleanly inside r = 10.0m / 2-grid-cell footprint)
  - Total height:  24.0 units
  - Spire impact focal crystal center: y = 18.5

Named mesh groups exported under PowerCollectorRoot:
  - Collector_Armor     : Dark obsidian octagonal plinth, 4 tapered buttress pylons, upper capture prongs & induction collar
  - Collector_Trim      : HDR neon accent rails along buttresses, octagonal base halo & prong emitter tips
  - Collector_Core      : Central plasma conduit shaft, capacitor collars & suspended octahedral focal crystal
  - Collector_RingUpper : Pivot-centered at y=18.5; tilted collector focus ring (animated in Three.js)
"""

import bpy
import bmesh
import math
import os
import json
import base64
from mathutils import Vector, Matrix

# -----------------------------------------------------------------------------
# 1. Reset Scene
# -----------------------------------------------------------------------------
bpy.ops.wm.read_factory_settings(use_empty=True)


def create_pbr_material(
    name,
    base_rgb,
    roughness=0.35,
    metallic=0.75,
    emissive_rgb=(0.0, 0.0, 0.0),
    emissive_strength=0.0,
):
    mat = bpy.data.materials.new(name)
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


mat_armor = create_pbr_material(
    "Mat_CollectorArmor",
    base_rgb=(0.04, 0.06, 0.11),
    roughness=0.32,
    metallic=0.82,
    emissive_rgb=(0.008, 0.018, 0.032),
    emissive_strength=0.35,
)
mat_trim = create_pbr_material(
    "Mat_CollectorTrim",
    base_rgb=(0.08, 0.85, 1.0),
    roughness=0.14,
    metallic=0.2,
    emissive_rgb=(0.08, 0.92, 1.0),
    emissive_strength=2.8,
)
mat_core = create_pbr_material(
    "Mat_CollectorCore",
    base_rgb=(0.82, 0.96, 1.0),
    roughness=0.06,
    metallic=0.05,
    emissive_rgb=(0.45, 0.94, 1.0),
    emissive_strength=4.2,
)
mat_ring = create_pbr_material(
    "Mat_CollectorRing",
    base_rgb=(0.14, 0.78, 1.0),
    roughness=0.18,
    metallic=0.55,
    emissive_rgb=(0.12, 0.88, 1.0),
    emissive_strength=2.4,
)


def make_empty(name, location=(0.0, 0.0, 0.0), parent=None):
    empty = bpy.data.objects.new(name, None)
    empty.empty_display_type = "PLAIN_AXES"
    empty.location = location
    bpy.context.collection.objects.link(empty)
    if parent:
        empty.parent = parent
    return empty


def finalize_mesh(name, bm, material, parent, location=(0.0, 0.0, 0.0)):
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    mesh = bpy.data.meshes.new(name)
    bm.to_mesh(mesh)
    bm.free()
    mesh.materials.append(material)
    obj = bpy.data.objects.new(name, mesh)
    obj.location = location
    bpy.context.collection.objects.link(obj)
    obj.parent = parent
    return obj


def add_frustum(bm, z0, z1, r0, r1, segs=8, angle_offset=math.pi / 8.0, cap_top=True, cap_bot=True):
    bot = []
    top = []
    for i in range(segs):
        a = angle_offset + (2.0 * math.pi * i) / segs
        ca, sa = math.cos(a), math.sin(a)
        bot.append(bm.verts.new((ca * r0, sa * r0, z0)))
        top.append(bm.verts.new((ca * r1, sa * r1, z1)))
    for i in range(segs):
        j = (i + 1) % segs
        bm.faces.new((bot[i], bot[j], top[j], top[i]))
    if cap_top and r1 > 1e-4:
        bm.faces.new(top)
    if cap_bot and r0 > 1e-4:
        bm.faces.new(list(reversed(bot)))


def add_hollow_ring(bm, z0, z1, r_in, r_out, segs=16, angle_offset=0.0):
    bi, bo, ti, to = [], [], [], []
    for i in range(segs):
        a = angle_offset + (2.0 * math.pi * i) / segs
        ca, sa = math.cos(a), math.sin(a)
        bi.append(bm.verts.new((ca * r_in, sa * r_in, z0)))
        bo.append(bm.verts.new((ca * r_out, sa * r_out, z0)))
        ti.append(bm.verts.new((ca * r_in, sa * r_in, z1)))
        to.append(bm.verts.new((ca * r_out, sa * r_out, z1)))
    for i in range(segs):
        j = (i + 1) % segs
        bm.faces.new((bo[i], bo[j], to[j], to[i]))
        bm.faces.new((bi[j], bi[i], ti[i], ti[j]))
        bm.faces.new((ti[i], to[i], to[j], ti[j]))
        bm.faces.new((bi[j], bo[j], bo[i], bi[i]))


def add_oriented_box(bm, center, size, rot_matrix=None):
    mat = Matrix.Translation(Vector(center))
    if rot_matrix is not None:
        mat = mat @ rot_matrix
    scale_mat = Matrix.Diagonal((size[0], size[1], size[2], 1.0))
    bmesh.ops.create_cube(bm, size=1.0, matrix=mat @ scale_mat)


def add_beam(bm, p0, p1, width_t, depth_r):
    v0 = Vector(p0)
    v1 = Vector(p1)
    d = v1 - v0
    length = d.length
    if length < 1e-5:
        return
    z_axis = d.normalized()
    ref = Vector((0.0, 0.0, 1.0)) if abs(z_axis.z) < 0.92 else Vector((1.0, 0.0, 0.0))
    x_axis = ref.cross(z_axis).normalized()
    y_axis = z_axis.cross(x_axis).normalized()
    rot = Matrix((
        (x_axis.x, y_axis.x, z_axis.x, 0.0),
        (x_axis.y, y_axis.y, z_axis.y, 0.0),
        (x_axis.z, y_axis.z, z_axis.z, 0.0),
        (0.0, 0.0, 0.0, 1.0),
    ))
    mid = (v0 + v1) * 0.5
    add_oriented_box(bm, mid, (width_t, depth_r, length), rot)


def add_torus(bm, major_r, minor_r, major_segs=28, minor_segs=10, rot_matrix=None):
    rings = []
    for i in range(major_segs):
        phi = (2.0 * math.pi * i) / major_segs
        cp, sp = math.cos(phi), math.sin(phi)
        ring = []
        for j in range(minor_segs):
            theta = (2.0 * math.pi * j) / minor_segs
            ct, st = math.cos(theta), math.sin(theta)
            r = major_r + minor_r * ct
            pt = Vector((r * cp, r * sp, minor_r * st))
            if rot_matrix is not None:
                pt = rot_matrix @ pt
            ring.append(bm.verts.new(pt))
        rings.append(ring)
    for i in range(major_segs):
        ni = (i + 1) % major_segs
        for j in range(minor_segs):
            nj = (j + 1) % minor_segs
            bm.faces.new((rings[i][j], rings[ni][j], rings[ni][nj], rings[i][nj]))


def add_octahedron(bm, center, rx, ry, rz):
    cx, cy, cz = center
    top = bm.verts.new((cx, cy, cz + rz))
    bot = bm.verts.new((cx, cy, cz - rz))
    eq = [
        bm.verts.new((cx + rx, cy, cz)),
        bm.verts.new((cx, cy + ry, cz)),
        bm.verts.new((cx - rx, cy, cz)),
        bm.verts.new((cx, cy - ry, cz)),
    ]
    for i in range(4):
        j = (i + 1) % 4
        bm.faces.new((eq[i], eq[j], top))
        bm.faces.new((eq[j], eq[i], bot))


# -----------------------------------------------------------------------------
# 2. Construct Geometry
# -----------------------------------------------------------------------------
root = make_empty("PowerCollectorRoot")

# ---- A. Collector_Armor ----
bm_armor = bmesh.new()

# Stepped octagonal foundation plinth (base r=9.0 -> 7.8)
add_frustum(bm_armor, 0.0, 1.3, 9.0, 8.5, segs=8)
add_frustum(bm_armor, 1.3, 2.5, 8.1, 7.2, segs=8)
add_frustum(bm_armor, 2.5, 4.8, 6.4, 5.2, segs=8)

# Core socket base collar
add_hollow_ring(bm_armor, 4.8, 6.0, 2.1, 4.6, segs=12)

# Upper octagonal induction collar cradling the plasma column
add_hollow_ring(bm_armor, 13.6, 15.2, 3.3, 5.3, segs=16)

# 4 Heavy diagonal architectural buttress pylons & flared upper energy capture prongs
for k in range(4):
    ang = math.pi / 4.0 + k * (math.pi / 2.0)
    ca, sa = math.cos(ang), math.sin(ang)
    # Foot pad
    p_base = (ca * 7.8, sa * 7.8, 1.2)
    p_knee = (ca * 5.8, sa * 5.8, 8.4)
    p_neck = (ca * 4.2, sa * 4.2, 14.8)
    p_prong_mid = (ca * 6.3, sa * 6.3, 19.6)
    p_prong_tip = (ca * 4.8, sa * 4.8, 23.4)

    add_beam(bm_armor, p_base, p_knee, 1.75, 1.65)
    add_beam(bm_armor, p_knee, p_neck, 1.45, 1.45)
    add_beam(bm_armor, p_neck, p_prong_mid, 1.25, 1.35)
    add_beam(bm_armor, p_prong_mid, p_prong_tip, 0.95, 1.05)

    # Strut brace tying knee into central base collar
    add_beam(bm_armor, (ca * 3.4, sa * 3.4, 5.4), p_knee, 0.72, 0.72)

# 4 Cardinal secondary fin pylons (N/S/E/W)
for k in range(4):
    ang = k * (math.pi / 2.0)
    ca, sa = math.cos(ang), math.sin(ang)
    add_beam(bm_armor, (ca * 7.6, sa * 7.6, 1.1), (ca * 5.2, sa * 5.2, 7.6), 1.05, 1.25)
    add_beam(bm_armor, (ca * 5.2, sa * 5.2, 7.6), (ca * 4.5, sa * 4.5, 13.8), 0.78, 0.95)

obj_armor = finalize_mesh("Collector_Armor", bm_armor, mat_armor, root)

# ---- B. Collector_Trim (HDR Neon Accent Rails & Crown Emitters) ----
bm_trim = bmesh.new()

# Glowing octagonal base perimeter halo + upper induction halo
add_hollow_ring(bm_trim, 0.48, 0.78, 8.58, 9.08, segs=8)
add_hollow_ring(bm_trim, 2.35, 2.62, 7.05, 7.38, segs=8)
add_hollow_ring(bm_trim, 14.25, 14.58, 5.22, 5.52, segs=16)

for k in range(4):
    ang = math.pi / 4.0 + k * (math.pi / 2.0)
    ca, sa = math.cos(ang), math.sin(ang)
    # Outer spine neon rail climbing each diagonal pylon into the capture tip
    add_beam(bm_trim, (ca * 8.45, sa * 8.45, 1.4), (ca * 6.45, sa * 6.45, 8.5), 0.28, 0.28)
    add_beam(bm_trim, (ca * 6.45, sa * 6.45, 8.5), (ca * 4.82, sa * 4.82, 14.8), 0.26, 0.26)
    add_beam(bm_trim, (ca * 4.82, sa * 4.82, 14.8), (ca * 6.95, sa * 6.95, 19.6), 0.26, 0.26)
    add_beam(bm_trim, (ca * 6.95, sa * 6.95, 19.6), (ca * 5.25, sa * 5.25, 23.6), 0.24, 0.24)
    # Glowing emitter tip crystal at each prong apex
    add_octahedron(bm_trim, (ca * 4.75, sa * 4.75, 23.7), 0.55, 0.55, 0.68)

for k in range(4):
    ang = k * (math.pi / 2.0)
    ca, sa = math.cos(ang), math.sin(ang)
    add_beam(bm_trim, (ca * 8.05, sa * 8.05, 1.3), (ca * 5.65, sa * 5.65, 7.6), 0.22, 0.22)

obj_trim = finalize_mesh("Collector_Trim", bm_trim, mat_trim, root)

# ---- C. Collector_Core (Central Plasma Conduit + Suspended Focal Crystal) ----
bm_core = bmesh.new()

# Central glowing energy column
add_frustum(bm_core, 2.4, 16.0, 1.55, 1.15, segs=12, angle_offset=0.0)
# 3 Capacitor glow bands along column
for band_z in (6.6, 9.6, 12.6):
    add_hollow_ring(bm_core, band_z - 0.35, band_z + 0.35, 1.25, 2.05, segs=12)
# Suspended octahedral focal crystal at y=18.5 (exact spire arc impact target)
add_octahedron(bm_core, (0.0, 0.0, 18.5), 2.35, 2.35, 2.85)
# Fine energy spire tip above crystal reaching y=23.9
add_frustum(bm_core, 21.1, 23.9, 0.42, 0.08, segs=8, angle_offset=0.0)

obj_core = finalize_mesh("Collector_Core", bm_core, mat_core, root)

# ---- D. Collector_RingUpper (Pivot at z=18.5) ----
bm_ring_hi = bmesh.new()
tilt_hi = Matrix.Rotation(math.radians(-22.0), 4, "X")
add_torus(bm_ring_hi, major_r=5.25, minor_r=0.26, major_segs=28, minor_segs=10, rot_matrix=tilt_hi)
for k in range(4):
    ang = math.pi / 4.0 + k * (math.pi / 2.0)
    pt = tilt_hi @ Vector((math.cos(ang) * 5.25, math.sin(ang) * 5.25, 0.0))
    add_octahedron(bm_ring_hi, pt, 0.45, 0.45, 0.45)
obj_ring_hi = finalize_mesh("Collector_RingUpper", bm_ring_hi, mat_ring, root, location=(0.0, 0.0, 18.5))

# -----------------------------------------------------------------------------
# 3. Verify Bounds & Export Self-Contained Embedded glTF
# -----------------------------------------------------------------------------
all_objs = (obj_armor, obj_trim, obj_core, obj_ring_hi)
max_r = 0.0
max_z = 0.0
for obj in all_objs:
    loc = obj.location
    for v in obj.data.vertices:
        wx = v.co.x + loc.x
        wy = v.co.y + loc.y
        wz = v.co.z + loc.z
        max_r = max(max_r, math.hypot(wx, wy))
        max_z = max(max_z, wz)
print(f"PowerCollector bounds: maxRadius={max_r:.3f}, maxHeight={max_z:.3f}")

script_dir = os.path.dirname(os.path.abspath(__file__)) if "__file__" in globals() else os.path.join(os.getcwd(), "scripts")
output_dir = os.path.join(os.path.dirname(script_dir), "assets", "meshes")
os.makedirs(output_dir, exist_ok=True)
gltf_path = os.path.join(output_dir, "powerCollector.gltf")
bin_path = os.path.join(output_dir, "powerCollector.bin")

bpy.ops.export_scene.gltf(
    filepath=gltf_path,
    export_format="GLTF_SEPARATE",
    export_animations=False,
    export_apply=True,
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
        "name": "Outer Square Center Power Collector",
        "maxRadius": round(max_r, 3),
        "height": round(max_z, 3),
    }

    with open(gltf_path, "w", encoding="utf-8") as f_gltf:
        json.dump(gltf_json, f_gltf, indent=2)
    os.remove(bin_path)
    print(f"Exported self-contained glTF: {gltf_path} ({os.path.getsize(gltf_path)} bytes)")
