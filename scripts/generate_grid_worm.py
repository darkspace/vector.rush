#!/usr/bin/env python3
"""
generate_grid_worm.py
Generates the biological Grid Worm creature for vector.rush in Blender 5.3,
exporting a self-contained embedded glTF at assets/meshes/gridWorm.gltf.

Visual design (matching reference):
  - Thick, organically wrinkled fleshy off-white / pale-ivory tubular body
    with subtle moist sheen, crevice shading, and warm orange glow bounce
    near both ends.
  - Two smooth, intensely glowing orange-amber neon suction rings (torus collar
    + glowing suction disc) capping both ends of the worm.
  - Skinned to a flat 13-bone armature (WormBone_00 .. WormBone_12) aligned
    along the vertical rest spine (Blender Z in [0, 8.0] -> Three.js Y in [0, 8.0])
    so Three.js can deform the worm smoothly into any 3D arch, end-over-end
    Slinky flip, sky-drop descent, or vertical stand-up spire transformation.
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

WORM_LENGTH = 8.0
BONE_COUNT = 13  # WormBone_00 .. WormBone_12
RINGS_ALONG = 72
SEGS_AROUND = 24
BASE_RADIUS = 0.72


# -----------------------------------------------------------------------------
# 2. Materials
# -----------------------------------------------------------------------------
def create_worm_skin_material():
    mat = bpy.data.materials.new("Mat_WormSkin")
    mat.use_nodes = True
    nt = mat.node_tree
    nodes = nt.nodes
    links = nt.links
    bsdf = nodes.get("Principled BSDF")

    # Multiply vertex color (organic wrinkle AO + warm orange end bounce) into Base Color
    vcol_node = nodes.new("ShaderNodeVertexColor")
    vcol_node.layer_name = "Col"
    links.new(vcol_node.outputs["Color"], bsdf.inputs["Base Color"])

    bsdf.inputs["Roughness"].default_value = 0.34
    bsdf.inputs["Metallic"].default_value = 0.0
    if "Specular IOR Level" in bsdf.inputs:
        bsdf.inputs["Specular IOR Level"].default_value = 0.62
    if "Coat Weight" in bsdf.inputs:
        bsdf.inputs["Coat Weight"].default_value = 0.25
        bsdf.inputs["Coat Roughness"].default_value = 0.24
    # Subtle warm organic self-illumination so body stays clearly readable on the dark grid
    if "Emission Color" in bsdf.inputs:
        bsdf.inputs["Emission Color"].default_value = (0.36, 0.29, 0.24, 1.0)
    if "Emission Strength" in bsdf.inputs:
        bsdf.inputs["Emission Strength"].default_value = 0.26
    return mat


def create_worm_ring_material():
    mat = bpy.data.materials.new("Mat_WormRing")
    mat.use_nodes = True
    bsdf = mat.node_tree.nodes.get("Principled BSDF")
    bsdf.inputs["Base Color"].default_value = (1.0, 0.56, 0.14, 1.0)
    bsdf.inputs["Roughness"].default_value = 0.16
    bsdf.inputs["Metallic"].default_value = 0.05
    if "Emission Color" in bsdf.inputs:
        bsdf.inputs["Emission Color"].default_value = (1.0, 0.44, 0.06, 1.0)
    if "Emission Strength" in bsdf.inputs:
        bsdf.inputs["Emission Strength"].default_value = 4.2
    return mat


def create_worm_suction_inner_material():
    mat = bpy.data.materials.new("Mat_WormSuctionDisc")
    mat.use_nodes = True
    bsdf = mat.node_tree.nodes.get("Principled BSDF")
    bsdf.inputs["Base Color"].default_value = (0.95, 0.42, 0.08, 1.0)
    bsdf.inputs["Roughness"].default_value = 0.28
    bsdf.inputs["Metallic"].default_value = 0.05
    if "Emission Color" in bsdf.inputs:
        bsdf.inputs["Emission Color"].default_value = (0.95, 0.34, 0.04, 1.0)
    if "Emission Strength" in bsdf.inputs:
        bsdf.inputs["Emission Strength"].default_value = 2.0
    return mat


mat_skin = create_worm_skin_material()
mat_ring = create_worm_ring_material()
mat_disc = create_worm_suction_inner_material()


# -----------------------------------------------------------------------------
# 3. Create Flat 13-Bone Armature along Blender +Z (0 .. WORM_LENGTH)
# -----------------------------------------------------------------------------
arm_data = bpy.data.armatures.new("WormArmatureData")
arm_obj = bpy.data.objects.new("WormArmature", arm_data)
bpy.context.collection.objects.link(arm_obj)
bpy.context.view_layer.objects.active = arm_obj
arm_obj.select_set(True)

bpy.ops.object.mode_set(mode="EDIT")
bone_names = []
bone_zs = []
for i in range(BONE_COUNT):
    u = i / float(BONE_COUNT - 1)
    bz = u * WORM_LENGTH
    bname = f"WormBone_{i:02d}"
    bone_names.append(bname)
    bone_zs.append(bz)
    eb = arm_data.edit_bones.new(bname)
    eb.head = Vector((0.0, 0.0, bz))
    eb.tail = Vector((0.0, 0.0, bz + 0.55))
    eb.roll = 0.0
    eb.parent = None  # Flat hierarchy so Three.js drives every spine node directly in local space
bpy.ops.object.mode_set(mode="OBJECT")


# -----------------------------------------------------------------------------
# 4. Build Organically Wrinkled Biological Body Mesh (Worm_Body)
# -----------------------------------------------------------------------------
def organic_wrinkle(u, theta):
    """Multi-frequency organic annular folds and subtle fleshy irregularities."""
    # Taper wrinkles smoothly down to zero right where skin seats into the orange rings
    end_fade = min(1.0, u / 0.06) * min(1.0, (1.0 - u) / 0.06)
    end_fade = end_fade * end_fade * (3.0 - 2.0 * end_fade)

    # Organic phase warp around circumference so folds slant & undulate naturally
    warp1 = 0.55 * math.sin(theta * 1.0 + 0.8 * math.sin(u * 14.0)) + 0.30 * math.cos(theta * 2.0 - u * 9.0)
    warp2 = 0.45 * math.cos(theta * 3.0 + u * 11.0)

    # Primary fleshy annuli (classic earthworm/grub skin creases)
    w_primary = math.sin(u * 2.0 * math.pi * 17.5 + warp1)
    # Sharpen valleys (creases) while keeping ridges puffy and fleshy
    w_primary = 0.35 + 0.65 * (1.0 - abs(w_primary) ** 0.72) * (1.0 if w_primary >= 0.0 else -1.0)

    # Secondary micro-wrinkles & diagonal skin folds
    w_secondary = math.sin(u * 2.0 * math.pi * 31.0 + warp2) * 0.45
    w_micro = (
        math.sin(u * 48.0 + theta * 2.0) * 0.20
        + math.cos(u * 37.0 - theta * 3.0 + 1.1) * 0.16
        + math.sin(u * 19.0 + theta * 4.0 + 2.3) * 0.14
    )
    # Subtle bulbous mid-body undulation
    w_bulk = 0.045 * math.sin(u * math.pi) + 0.018 * math.sin(u * 2.0 * math.pi * 3.5 + theta)

    disp = end_fade * (0.044 * w_primary + 0.018 * w_secondary + 0.011 * w_micro) + w_bulk
    # Crease depth factor in [-1, +1] for vertex color shading
    crease = end_fade * (0.65 * w_primary + 0.35 * w_secondary)
    return disp, crease


bm_body = bmesh.new()
rings_verts = []
vert_meta = []  # (u, theta, crease)

for ri in range(RINGS_ALONG + 1):
    u = ri / float(RINGS_ALONG)
    # Body runs slightly inside the two suction rings (z in [0.10, WORM_LENGTH - 0.10])
    z = 0.10 + u * (WORM_LENGTH - 0.20)
    # Slight flare toward mid-body, slightly tucked into the orange collar at ends
    profile_r = BASE_RADIUS * (0.90 + 0.14 * math.sin(u * math.pi) ** 0.65)
    ring = []
    for si in range(SEGS_AROUND):
        theta = (2.0 * math.pi * si) / float(SEGS_AROUND)
        disp, crease = organic_wrinkle(u, theta)
        r = max(0.35, profile_r + disp)
        # Subtle organic cross-section non-circularity
        oval_x = 1.0 + 0.03 * math.sin(u * 13.0)
        oval_y = 1.0 - 0.03 * math.sin(u * 13.0)
        vx = math.cos(theta) * r * oval_x
        vy = math.sin(theta) * r * oval_y
        v = bm_body.verts.new((vx, vy, z))
        ring.append(v)
        vert_meta.append((u, theta, crease))
    rings_verts.append(ring)

for ri in range(RINGS_ALONG):
    r0 = rings_verts[ri]
    r1 = rings_verts[ri + 1]
    for si in range(SEGS_AROUND):
        sj = (si + 1) % SEGS_AROUND
        bm_body.faces.new((r0[si], r0[sj], r1[sj], r1[si]))

# Cap both ends inside the suction discs so mesh is watertight
bm_body.faces.new(list(reversed(rings_verts[0])))
bm_body.faces.new(rings_verts[-1])

bmesh.ops.recalc_face_normals(bm_body, faces=bm_body.faces)
mesh_body = bpy.data.meshes.new("Worm_Body")
bm_body.to_mesh(mesh_body)
bm_body.free()

# Smooth shading for organic fleshy highlights
for poly in mesh_body.polygons:
    poly.use_smooth = True

# Paint organic pale ivory/flesh vertex colors with wrinkle AO + warm orange end glow
col_attr = mesh_body.color_attributes.new(name="Col", type="FLOAT_COLOR", domain="CORNER")
for poly in mesh_body.polygons:
    for loop_idx in poly.loop_indices:
        v_idx = mesh_body.loops[loop_idx].vertex_index
        u, theta, crease = vert_meta[v_idx]

        # Base fleshy pale off-white / warm ivory (linear RGB matching reference image)
        # Creases darken subtly to warm taupe-beige; ridges highlight pale cream
        ao = max(0.68, min(1.06, 0.89 + 0.14 * crease))
        # Subtle warm organic mottling
        mottle = 0.03 * math.sin(u * 23.0 + theta * 2.0) * math.cos(u * 11.0 - theta * 3.0)
        r_c = (0.84 + mottle) * ao
        g_c = (0.74 + mottle * 0.7) * ao
        b_c = (0.65 + mottle * 0.5) * ao

        # Warm orange-amber bounce light creeping up from both glowing suction rings!
        end_dist = min(u, 1.0 - u)
        glow_t = max(0.0, 1.0 - end_dist / 0.22)
        glow_t = glow_t * glow_t * 0.52
        r_c = r_c * (1.0 - glow_t) + 1.00 * glow_t
        g_c = g_c * (1.0 - glow_t) + 0.48 * glow_t
        b_c = b_c * (1.0 - glow_t) + 0.14 * glow_t

        col_attr.data[loop_idx].color = (
            max(0.0, min(1.0, r_c)),
            max(0.0, min(1.0, g_c)),
            max(0.0, min(1.0, b_c)),
            1.0,
        )

mesh_body.materials.append(mat_skin)
obj_body = bpy.data.objects.new("Worm_Body", mesh_body)
bpy.context.collection.objects.link(obj_body)
obj_body.parent = arm_obj

# Skin Worm_Body smoothly across adjacent spine bones (exact linear/cubic partition of unity)
for bname in bone_names:
    obj_body.vertex_groups.new(name=bname)

span = WORM_LENGTH / float(BONE_COUNT - 1)
for v_idx, v in enumerate(mesh_body.vertices):
    # Normalized continuous bone parameter s in [0, BONE_COUNT - 1]
    s = max(0.0, min(float(BONE_COUNT - 1), v.co.z / span))
    i0 = int(math.floor(s))
    i1 = min(BONE_COUNT - 1, i0 + 1)
    f = s - i0
    # Smooth cubic blend between adjacent bones (plus small 2nd-neighbor support for silky arches)
    weights = {}
    if i0 == i1:
        weights[i0] = 1.0
    else:
        # Smoothstep blend keeps ends locked cleanly while mid-segments bend organically
        w1 = f * f * (3.0 - 2.0 * f)
        w0 = 1.0 - w1
        # Add mild Gaussian smoothing across neighbors except at extreme ring anchors
        if 0 < i0 and i1 < BONE_COUNT - 1:
            weights[i0 - 1] = 0.10 * w0
            weights[i0] = 0.90 * w0
            weights[i1] = 0.90 * w1
            weights[i1 + 1] = 0.10 * w1
        else:
            weights[i0] = w0
            weights[i1] = w1
    total_w = sum(weights.values())
    for bi, w in weights.items():
        if w > 1e-5:
            obj_body.vertex_groups[bone_names[bi]].add([v_idx], w / total_w, "REPLACE")

mod_body = obj_body.modifiers.new(name="Armature", type="ARMATURE")
mod_body.object = arm_obj


# -----------------------------------------------------------------------------
# 5. Build Glowing Orange-Amber Suction Rings at Both Ends (Skinned 100% to End Bones)
# -----------------------------------------------------------------------------
def build_suction_ring_object(name, z_center, bone_name, flip_z=False):
    """
    Creates a smooth glowing orange torus suction ring + inner glowing collar disc
    seated flush at z_center (0.0 for RingA, WORM_LENGTH for RingB), skinned 100%
    to its end bone so it remains perfectly rigid and flush against the grid floor.
    """
    bm = bmesh.new()
    sign = -1.0 if flip_z else 1.0

    # Outer luminous rounded torus ring (bottom sits cleanly at z_center)
    major_r = 0.86
    minor_r_rad = 0.21
    minor_r_z = 0.17
    major_segs = 32
    minor_segs = 14
    torus_z = z_center + sign * minor_r_z

    ring_loops = []
    for i in range(major_segs):
        a = (2.0 * math.pi * i) / float(major_segs)
        ca, sa = math.cos(a), math.sin(a)
        loop = []
        for j in range(minor_segs):
            b = (2.0 * math.pi * j) / float(minor_segs)
            cb, sb = math.cos(b), math.sin(b)
            rr = major_r + minor_r_rad * cb
            zz = torus_z + minor_r_z * sb
            loop.append(bm.verts.new((ca * rr, sa * rr, zz)))
        ring_loops.append(loop)

    for i in range(major_segs):
        i_next = (i + 1) % major_segs
        for j in range(minor_segs):
            j_next = (j + 1) % minor_segs
            f = bm.faces.new(
                (ring_loops[i][j], ring_loops[i_next][j], ring_loops[i_next][j_next], ring_loops[i][j_next])
            )
            f.material_index = 0

    # Inner glowing suction disc/lip capping the bottom of the ring cleanly
    disc_z0 = z_center + sign * 0.03
    disc_z1 = z_center + sign * 0.19
    disc_r = 0.72
    bot_v = []
    top_v = []
    for i in range(major_segs):
        a = (2.0 * math.pi * i) / float(major_segs)
        ca, sa = math.cos(a), math.sin(a)
        bot_v.append(bm.verts.new((ca * disc_r, sa * disc_r, disc_z0)))
        top_v.append(bm.verts.new((ca * disc_r, sa * disc_r, disc_z1)))
    for i in range(major_segs):
        j = (i + 1) % major_segs
        f = bm.faces.new((bot_v[i], bot_v[j], top_v[j], top_v[i]))
        f.material_index = 1
    f_bot = bm.faces.new(list(reversed(bot_v)) if not flip_z else bot_v)
    f_bot.material_index = 1
    f_top = bm.faces.new(top_v if not flip_z else list(reversed(top_v)))
    f_top.material_index = 1

    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    mesh = bpy.data.meshes.new(name)
    bm.to_mesh(mesh)
    bm.free()

    for poly in mesh.polygons:
        poly.use_smooth = True

    mesh.materials.append(mat_ring)
    mesh.materials.append(mat_disc)

    obj = bpy.data.objects.new(name, mesh)
    bpy.context.collection.objects.link(obj)
    obj.parent = arm_obj

    vg = obj.vertex_groups.new(name=bone_name)
    vg.add(list(range(len(mesh.vertices))), 1.0, "REPLACE")
    mod = obj.modifiers.new(name="Armature", type="ARMATURE")
    mod.object = arm_obj
    return obj


obj_ring_a = build_suction_ring_object("Worm_RingA", 0.0, bone_names[0], flip_z=False)
obj_ring_b = build_suction_ring_object("Worm_RingB", WORM_LENGTH, bone_names[-1], flip_z=True)


# -----------------------------------------------------------------------------
# 6. Export Self-Contained Embedded glTF
# -----------------------------------------------------------------------------
script_dir = os.path.dirname(os.path.abspath(__file__)) if "__file__" in globals() else os.path.join(os.getcwd(), "scripts")
output_dir = os.path.join(os.path.dirname(script_dir), "assets", "meshes")
os.makedirs(output_dir, exist_ok=True)
gltf_path = os.path.join(output_dir, "gridWorm.gltf")
bin_path = os.path.join(output_dir, "gridWorm.bin")

bpy.ops.export_scene.gltf(
    filepath=gltf_path,
    export_format="GLTF_SEPARATE",
    export_animations=False,
    export_skins=True,
    export_all_influences=False,
    export_def_bones=True,
    export_apply=False,  # Preserve Armature modifier for glTF skinning!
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
        "name": "Biological Slinky Grid Worm",
        "length": WORM_LENGTH,
        "boneCount": BONE_COUNT,
    }

    with open(gltf_path, "w", encoding="utf-8") as f_gltf:
        json.dump(gltf_json, f_gltf, indent=2)
    os.remove(bin_path)

    print(
        f"Exported self-contained Grid Worm glTF: {gltf_path} "
        f"({os.path.getsize(gltf_path)} bytes, skins={len(gltf_json.get('skins', []))}, "
        f"meshes={len(gltf_json.get('meshes', []))}, nodes={len(gltf_json.get('nodes', []))})"
    )
else:
    print("WARNING: expected .bin file was not generated!")
