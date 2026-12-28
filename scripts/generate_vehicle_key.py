#!/usr/bin/env python3
"""
generate_vehicle_key.py
Generates the 15-unit-wide high-tech futuristic Vehicle Key 3D model for vector.rush
and exports it as an embedded self-contained glTF at meshes/vehicleKey.gltf using Blender.

Dimensions:
  - Total X span: exact 15.0 units (x = -7.5 to +7.5)
  - Centered vertically/depth-wise around origin so Three.js rotation/hover spins cleanly
Named mesh groups exported under VehicleKeyRoot:
  - Key_HoloBody  : Main faceted cyber-key frame, collar, twin-rail blade & stepped teeth
  - Key_HoloCore  : High-energy suspended bow crystal, central optical data spine & tooth pins
  - Key_HoloFrame : Outer holographic trim ribs & emitter brackets for sharp silhouette readability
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


def create_pbr_material(name, base_rgb, emissive_rgb, emissive_strength, roughness=0.2, metallic=0.1):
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


mat_holo_body = create_pbr_material(
    "Mat_KeyHoloBody", (0.85, 0.96, 1.0), (0.85, 0.96, 1.0), 2.0, roughness=0.22, metallic=0.1
)
mat_holo_core = create_pbr_material(
    "Mat_KeyHoloCore", (1.0, 1.0, 1.0), (1.0, 1.0, 1.0), 4.0, roughness=0.05, metallic=0.0
)
mat_holo_frame = create_pbr_material(
    "Mat_KeyHoloFrame", (0.92, 0.98, 1.0), (0.92, 0.98, 1.0), 2.8, roughness=0.15, metallic=0.3
)


def make_empty(name, location=(0.0, 0.0, 0.0), parent=None):
    empty = bpy.data.objects.new(name, None)
    empty.empty_display_type = "PLAIN_AXES"
    empty.location = location
    bpy.context.collection.objects.link(empty)
    if parent:
        empty.parent = parent
    return empty


def add_prism_from_profile(bm, pts_2d, z_half, bevel_inset=0.0, matrix=None):
    """Creates a clean closed prism from a counter-clockwise 2D polygon in XY extruded along +-Z."""
    n = len(pts_2d)
    if bevel_inset > 0.0:
        cx = sum(p[0] for p in pts_2d) / n
        cy = sum(p[1] for p in pts_2d) / n
        top_inner = []
        bot_inner = []
        mid_top = []
        mid_bot = []
        z_bevel = z_half * 0.72
        for x, y in pts_2d:
            dx = x - cx
            dy = y - cy
            d = math.hypot(dx, dy)
            scale = max(0.25, (d - bevel_inset) / d) if d > 1e-5 else 1.0
            ix = cx + dx * scale
            iy = cy + dy * scale
            bot_inner.append(bm.verts.new((ix, iy, -z_half)))
            mid_bot.append(bm.verts.new((x, y, -z_bevel)))
            mid_top.append(bm.verts.new((x, y, z_bevel)))
            top_inner.append(bm.verts.new((ix, iy, z_half)))

        bm.faces.new(list(reversed(bot_inner)))
        bm.faces.new(top_inner)
        for i in range(n):
            j = (i + 1) % n
            bm.faces.new([bot_inner[i], bot_inner[j], mid_bot[j], mid_bot[i]])
            bm.faces.new([mid_bot[i], mid_bot[j], mid_top[j], mid_top[i]])
            bm.faces.new([mid_top[i], mid_top[j], top_inner[j], top_inner[i]])
        verts = bot_inner + mid_bot + mid_top + top_inner
    else:
        bot = [bm.verts.new((x, y, -z_half)) for x, y in pts_2d]
        top = [bm.verts.new((x, y, z_half)) for x, y in pts_2d]
        bm.faces.new(list(reversed(bot)))
        bm.faces.new(top)
        for i in range(n):
            j = (i + 1) % n
            bm.faces.new([bot[i], bot[j], top[j], top[i]])
        verts = bot + top

    if matrix is not None:
        bmesh.ops.transform(bm, matrix=matrix, verts=verts)


def add_ring_oct(bm, cx, cy, outer_rx, outer_ry, inner_rx, inner_ry, z_half, sides=8, bevel_z=0.14):
    """Creates a faceted octagonal ring with clean quads and beveled rims."""
    outer_pts = []
    inner_pts = []
    # Rotate half-step so flat top/bottom/left/right faces align cleanly with axes (X min hits exact cx - outer_rx * cos(pi/8))
    # Instead use vertex on cardinal? Wait: for octagon, cos(22.5 deg) = 0.92388. Scale rx so extreme X hits desired!
    angle_step = 2.0 * math.pi / sides
    start_ang = angle_step * 0.5
    max_cos = max(abs(math.cos(start_ang + i * angle_step)) for i in range(sides))
    max_sin = max(abs(math.sin(start_ang + i * angle_step)) for i in range(sides))
    rx_o = outer_rx / max_cos
    ry_o = outer_ry / max_sin
    rx_i = inner_rx / max_cos
    ry_i = inner_ry / max_sin

    z_mid = max(0.05, z_half - bevel_z)
    b_out, m_b_out, m_t_out, t_out = [], [], [], []
    b_in, m_b_in, m_t_in, t_in = [], [], [], []
    shrink = 0.94
    grow_in = 1.07

    for i in range(sides):
        a = start_ang + i * angle_step
        ca = math.cos(a)
        sa = math.sin(a)
        ox, oy = cx + rx_o * ca, cy + ry_o * sa
        ix, iy = cx + rx_i * ca, cy + ry_i * sa
        ox_s, oy_s = cx + rx_o * shrink * ca, cy + ry_o * shrink * sa
        ix_g, iy_g = cx + rx_i * grow_in * ca, cy + ry_i * grow_in * sa

        b_out.append(bm.verts.new((ox_s, oy_s, -z_half)))
        m_b_out.append(bm.verts.new((ox, oy, -z_mid)))
        m_t_out.append(bm.verts.new((ox, oy, z_mid)))
        t_out.append(bm.verts.new((ox_s, oy_s, z_half)))

        b_in.append(bm.verts.new((ix_g, iy_g, -z_half)))
        m_b_in.append(bm.verts.new((ix, iy, -z_mid)))
        m_t_in.append(bm.verts.new((ix, iy, z_mid)))
        t_in.append(bm.verts.new((ix_g, iy_g, z_half)))

    for i in range(sides):
        j = (i + 1) % sides
        # Outer wall
        bm.faces.new([b_out[i], b_out[j], m_b_out[j], m_b_out[i]])
        bm.faces.new([m_b_out[i], m_b_out[j], m_t_out[j], m_t_out[i]])
        bm.faces.new([m_t_out[i], m_t_out[j], t_out[j], t_out[i]])
        # Inner wall (facing inward)
        bm.faces.new([b_in[j], b_in[i], m_b_in[i], m_b_in[j]])
        bm.faces.new([m_b_in[j], m_b_in[i], m_t_in[i], m_t_in[j]])
        bm.faces.new([m_t_in[j], m_t_in[i], t_in[i], t_in[j]])
        # Top & Bottom caps
        bm.faces.new([t_out[i], t_out[j], t_in[j], t_in[i]])
        bm.faces.new([b_in[i], b_in[j], b_out[j], b_out[i]])


def add_box(bm, min_x, max_x, min_y, max_y, z_half, bevel_inset=0.0):
    add_prism_from_profile(
        bm,
        [(min_x, min_y), (max_x, min_y), (max_x, max_y), (min_x, max_y)],
        z_half,
        bevel_inset=bevel_inset,
    )


def finalize_mesh(name, bm, mat, parent):
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    mesh = bpy.data.meshes.new(name)
    bm.to_mesh(mesh)
    bm.free()
    obj = bpy.data.objects.new(name, mesh)
    bpy.context.collection.objects.link(obj)
    obj.data.materials.append(mat)
    obj.parent = parent
    return obj


# -----------------------------------------------------------------------------
# 2. Build Root & Layered Cyber-Key Parts (Total X span: [-7.5, +7.5] = 15.0u)
# -----------------------------------------------------------------------------
root = make_empty("VehicleKeyRoot")

# Shift key subtly in Y so visual mass stays centered around y=0 despite downward teeth
BOW_CX = -4.55
BOW_CY = 0.35

# ---- A. Key_HoloBody: Heavy Architectural Silhouette ----
bm_body = bmesh.new()

# 1. Chamfered Octagonal Cyber-Bow: outer X spans [-7.50, -1.60], radius Y = 2.65
add_ring_oct(
    bm_body,
    cx=BOW_CX,
    cy=BOW_CY,
    outer_rx=2.95,
    outer_ry=2.65,
    inner_rx=1.68,
    inner_ry=1.42,
    z_half=0.44,
    sides=8,
    bevel_z=0.11,
)

# Bow outer precision grip lugs (top, bottom, rear X = -7.50 flush)
add_box(bm_body, -7.50, -7.10, BOW_CY - 0.55, BOW_CY + 0.55, 0.52, bevel_inset=0.08)
add_box(bm_body, BOW_CX - 0.85, BOW_CX + 0.85, BOW_CY + 2.38, BOW_CY + 2.88, 0.48, bevel_inset=0.08)
add_box(bm_body, BOW_CX - 0.85, BOW_CX + 0.85, BOW_CY - 2.88, BOW_CY - 2.38, 0.48, bevel_inset=0.08)

# 2. Heavy Ribbed Guard Collar connecting Bow to Blade (x in [-1.85, -0.65])
add_prism_from_profile(
    bm_body,
    [(-1.85, BOW_CY - 1.55), (-0.75, BOW_CY - 1.30), (-0.65, BOW_CY + 1.30), (-1.85, BOW_CY + 1.55)],
    z_half=0.52,
    bevel_inset=0.10,
)
# Collar wing shoulder notches
add_box(bm_body, -1.55, -0.35, BOW_CY + 1.15, BOW_CY + 1.72, 0.34, bevel_inset=0.06)
add_box(bm_body, -1.55, -0.35, BOW_CY - 1.72, BOW_CY - 1.15, 0.34, bevel_inset=0.06)

# 3. Split Twin-Rail Key Shaft (x in [-0.70, +6.65]) framing hollow optical channel
BLADE_CY = BOW_CY + 0.05
add_box(bm_body, -0.70, 6.65, BLADE_CY + 0.34, BLADE_CY + 0.96, 0.36, bevel_inset=0.07)
add_box(bm_body, -0.70, 6.65, BLADE_CY - 0.94, BLADE_CY - 0.32, 0.36, bevel_inset=0.07)

# Twin vertical bridge struts spanning across the split shaft
add_box(bm_body, 0.70, 1.20, BLADE_CY - 0.42, BLADE_CY + 0.44, 0.28, bevel_inset=0.04)
add_box(bm_body, 3.85, 4.30, BLADE_CY - 0.42, BLADE_CY + 0.44, 0.28, bevel_inset=0.04)

# 4. Faceted Chisel Spear Tip (reaches exact x = +7.50)
add_prism_from_profile(
    bm_body,
    [
        (6.45, BLADE_CY - 0.94),
        (7.15, BLADE_CY - 0.45),
        (7.50, BLADE_CY + 0.0),
        (7.15, BLADE_CY + 0.55),
        (6.45, BLADE_CY + 0.96),
    ],
    z_half=0.38,
    bevel_inset=0.08,
)

# 5. Stepped High-Tech Cyber Key Teeth / Bit (downward on -Y side)
# Tooth 1: Tall L-notched decoder block
add_prism_from_profile(
    bm_body,
    [
        (1.65, BLADE_CY - 0.86),
        (1.65, BLADE_CY - 3.15),
        (2.85, BLADE_CY - 3.15),
        (3.15, BLADE_CY - 2.65),
        (2.55, BLADE_CY - 2.65),
        (2.55, BLADE_CY - 0.86),
    ],
    z_half=0.34,
    bevel_inset=0.06,
)
# Tooth 2: Mid precision data tooth
add_prism_from_profile(
    bm_body,
    [
        (3.45, BLADE_CY - 0.86),
        (3.45, BLADE_CY - 2.25),
        (4.30, BLADE_CY - 2.25),
        (4.30, BLADE_CY - 0.86),
    ],
    z_half=0.32,
    bevel_inset=0.05,
)
# Tooth 3: Deep hooked key bit extending down cleanly
add_prism_from_profile(
    bm_body,
    [
        (4.65, BLADE_CY - 0.86),
        (4.65, BLADE_CY - 1.65),
        (5.20, BLADE_CY - 1.65),
        (5.20, BLADE_CY - 3.30),
        (6.25, BLADE_CY - 3.30),
        (6.45, BLADE_CY - 2.35),
        (6.10, BLADE_CY - 0.86),
    ],
    z_half=0.34,
    bevel_inset=0.06,
)
# Lower bit stabilizer bridge bar connecting Tooth 1 -> Tooth 3
add_box(bm_body, 2.35, 5.45, BLADE_CY - 2.02, BLADE_CY - 1.56, 0.22, bevel_inset=0.04)

obj_body = finalize_mesh("Key_HoloBody", bm_body, mat_holo_body, root)

# ---- B. Key_HoloCore: Inner High-Intensity Crystal & Optical Spine ----
bm_core = bmesh.new()

# Faceted energy diamond suspended inside the key bow
bmesh.ops.create_icosphere(
    bm_core,
    subdivisions=1,
    radius=1.0,
    matrix=Matrix.Translation((BOW_CX, BOW_CY, 0.0)) @ Matrix.Diagonal((1.05, 0.95, 0.72, 1.0)),
)
# Central optical waveguide running down open shaft channel
add_box(bm_core, -1.20, 6.95, BLADE_CY - 0.16, BLADE_CY + 0.18, 0.18, bevel_inset=0.03)
# Micro core bars recessed inside bow spokes & tooth decoder channels
add_box(bm_core, -6.20, -5.45, BOW_CY - 0.14, BOW_CY + 0.14, 0.24)
add_box(bm_core, -3.55, -2.95, BOW_CY - 0.14, BOW_CY + 0.14, 0.24)
add_box(bm_core, 2.05, 2.35, BLADE_CY - 2.95, BLADE_CY - 1.05, 0.20)
add_box(bm_core, 3.72, 4.02, BLADE_CY - 2.10, BLADE_CY - 1.05, 0.20)
add_box(bm_core, 5.55, 5.90, BLADE_CY - 3.05, BLADE_CY - 1.05, 0.20)

obj_core = finalize_mesh("Key_HoloCore", bm_core, mat_holo_core, root)

# ---- C. Key_HoloFrame: Outer Holo Circuit Ribs & Flanking Gimbal Rings ----
bm_frame = bmesh.new()

# Raised twin holo frame halos above & below bow (creating hollow hologram parallax depth!)
for z_sign in (-1.0, 1.0):
    add_ring_oct(
        bm_frame,
        cx=BOW_CX,
        cy=BOW_CY,
        outer_rx=2.55,
        outer_ry=2.28,
        inner_rx=2.20,
        inner_ry=1.95,
        z_half=0.07,
        sides=8,
        bevel_z=0.02,
    )
    # Transform only the last ring's verts out to +-0.62 along Z
    for v in bm_frame.verts[-64:]:
        v.co.z += z_sign * 0.62

# Outer precision rib strips hugging collar & blade rails
for z_sign in (-1.0, 1.0):
    z_off = z_sign * 0.45
    pts_top = [(-0.40, BLADE_CY + 1.02), (6.45, BLADE_CY + 1.02), (6.45, BLADE_CY + 1.15), (-0.40, BLADE_CY + 1.15)]
    add_prism_from_profile(bm_frame, pts_top, 0.06, matrix=Matrix.Translation((0.0, 0.0, z_off)))

obj_frame = finalize_mesh("Key_HoloFrame", bm_frame, mat_holo_frame, root)

# -----------------------------------------------------------------------------
# 3. Verify Bounds & Export to Embedded glTF
# -----------------------------------------------------------------------------
all_min_x = min(v.co.x for obj in (obj_body, obj_core, obj_frame) for v in obj.data.vertices)
all_max_x = max(v.co.x for obj in (obj_body, obj_core, obj_frame) for v in obj.data.vertices)
print(f"Key X bounds: min={all_min_x:.4f}, max={all_max_x:.4f}, totalWidth={all_max_x - all_min_x:.4f}")

script_dir = os.path.dirname(os.path.abspath(__file__)) if "__file__" in globals() else os.path.join(os.getcwd(), "scripts")
output_dir = os.path.join(os.path.dirname(script_dir), "assets", "meshes")
os.makedirs(output_dir, exist_ok=True)
gltf_path = os.path.join(output_dir, "vehicleKey.gltf")
bin_path = os.path.join(output_dir, "vehicleKey.bin")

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
        "name": "Holographic Vehicle Key",
        "width": round(all_max_x - all_min_x, 4),
    }

    with open(gltf_path, "w", encoding="utf-8") as f_gltf:
        json.dump(gltf_json, f_gltf, indent=2)
    os.remove(bin_path)
    print(f"Exported self-contained glTF: {gltf_path} ({os.path.getsize(gltf_path)} bytes)")
