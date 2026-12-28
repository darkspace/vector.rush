#!/usr/bin/env python3
"""
generate_holocycle.py
Generates the pure neon holographic hubless superbike ("Holo Cycle") 3D model
for vector.rush in Blender and exports it as a self-contained embedded glTF at:
  assets/meshes/holocycle.gltf

Coordinate system:
  Blender: Front = -Y, Rear = +Y, Up = +Z, Ground = Z=0.0
  glTF (Y-up export): Front = +Z, Rear = -Z, Up = +Y, Ground = Y=0.0
  Dimensions match prototype.gltf: Length ~8.06 units, Height ~3.76 units, Width ~2.04 units.

Named sub-nodes (pivoted cleanly at their local rotation axes):
  - Holo_WheelFront (rotates around local X at front hubless wheel center)
  - Holo_WheelRear  (rotates around local X at rear hubless wheel center)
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

# -----------------------------------------------------------------------------
# 2. Key Dimensions (Blender coords: Front = -Y, Rear = +Y, Up = +Z, Ground = 0)
# -----------------------------------------------------------------------------
FRONT_WHEEL_Y = -2.74
FRONT_WHEEL_R = 1.27
FRONT_WHEEL_INNER_R = 0.80
FRONT_WHEEL_W = 0.80

REAR_WHEEL_Y = 2.68
REAR_WHEEL_R = 1.35
REAR_WHEEL_INNER_R = 0.85
REAR_WHEEL_W = 1.06


# -----------------------------------------------------------------------------
# 3. Materials (Named for Three.js custom GLSL holographic shader binding,
#    plus additive Fresnel holographic Cycles shaders for Blender preview renders)
# -----------------------------------------------------------------------------
def create_holo_material(
    name,
    color_rgb=(0.06, 0.82, 1.0),
    edge_rgb=(0.76, 0.98, 1.0),
    base_emit=0.06,
    fresnel_emit=1.6,
    fresnel_pow=2.4,
    use_hex=False,
    hex_u=24.0,
    hex_v=5.0,
):
    mat = bpy.data.materials.new(name)
    if hasattr(mat, "use_nodes") and not mat.use_nodes:
        mat.use_nodes = True
    nt = mat.node_tree
    nt.nodes.clear()

    out = nt.nodes.new("ShaderNodeOutputMaterial")
    out.location = (620, 0)

    lw = nt.nodes.new("ShaderNodeLayerWeight")
    lw.location = (-400, 120)
    lw.inputs["Blend"].default_value = 0.34

    power = nt.nodes.new("ShaderNodeMath")
    power.operation = "POWER"
    power.location = (-200, 120)
    power.inputs[1].default_value = fresnel_pow
    nt.links.new(lw.outputs["Facing"], power.inputs[0])

    mix_col = nt.nodes.new("ShaderNodeMix")
    mix_col.data_type = "RGBA"
    mix_col.location = (0, 200)
    mix_col.inputs["A"].default_value = (*color_rgb, 1.0)
    mix_col.inputs["B"].default_value = (*edge_rgb, 1.0)
    nt.links.new(power.outputs["Value"], mix_col.inputs["Factor"])

    mul_s = nt.nodes.new("ShaderNodeMath")
    mul_s.operation = "MULTIPLY"
    mul_s.location = (-40, 20)
    mul_s.inputs[1].default_value = fresnel_emit
    nt.links.new(power.outputs["Value"], mul_s.inputs[0])

    add_s = nt.nodes.new("ShaderNodeMath")
    add_s.operation = "ADD"
    add_s.location = (120, 20)
    add_s.inputs[1].default_value = base_emit
    nt.links.new(mul_s.outputs["Value"], add_s.inputs[0])

    emit = nt.nodes.new("ShaderNodeEmission")
    emit.location = (300, 120)
    nt.links.new(mix_col.outputs["Result"], emit.inputs["Color"])

    if use_hex:
        texcoord = nt.nodes.new("ShaderNodeTexCoord")
        texcoord.location = (-740, -220)
        mapping = nt.nodes.new("ShaderNodeMapping")
        mapping.location = (-560, -220)
        mapping.inputs["Scale"].default_value = (hex_u, hex_v * 1.732, 1.0)
        nt.links.new(texcoord.outputs["UV"], mapping.inputs["Vector"])

        vor = nt.nodes.new("ShaderNodeTexVoronoi")
        vor.location = (-360, -220)
        vor.feature = "DISTANCE_TO_EDGE"
        vor.inputs["Randomness"].default_value = 0.05
        vor.inputs["Scale"].default_value = 1.0
        nt.links.new(mapping.outputs["Vector"], vor.inputs["Vector"])

        ramp = nt.nodes.new("ShaderNodeValToRGB")
        ramp.location = (-140, -220)
        ramp.color_ramp.elements[0].position = 0.0
        ramp.color_ramp.elements[0].color = (1.0, 1.0, 1.0, 1.0)
        ramp.color_ramp.elements[1].position = 0.12
        ramp.color_ramp.elements[1].color = (0.04, 0.04, 0.04, 1.0)
        nt.links.new(vor.outputs["Distance"], ramp.inputs["Fac"])

        hex_mul = nt.nodes.new("ShaderNodeMath")
        hex_mul.operation = "MULTIPLY"
        hex_mul.location = (100, -140)
        hex_mul.inputs[1].default_value = 1.65
        nt.links.new(ramp.outputs["Color"], hex_mul.inputs[0])

        hex_add = nt.nodes.new("ShaderNodeMath")
        hex_add.operation = "ADD"
        hex_add.location = (220, -40)
        nt.links.new(add_s.outputs["Value"], hex_add.inputs[0])
        nt.links.new(hex_mul.outputs["Value"], hex_add.inputs[1])
        nt.links.new(hex_add.outputs["Value"], emit.inputs["Strength"])
    else:
        nt.links.new(add_s.outputs["Value"], emit.inputs["Strength"])

    transp = nt.nodes.new("ShaderNodeBsdfTransparent")
    transp.location = (300, -120)

    add_shader = nt.nodes.new("ShaderNodeAddShader")
    add_shader.location = (460, 0)
    nt.links.new(transp.outputs["BSDF"], add_shader.inputs[0])
    nt.links.new(emit.outputs["Emission"], add_shader.inputs[1])
    nt.links.new(add_shader.outputs["Shader"], out.inputs["Surface"])
    return mat


mat_shell = create_holo_material(
    "Mat_HoloShell",
    color_rgb=(0.05, 0.78, 1.0),
    edge_rgb=(0.74, 0.97, 1.0),
    base_emit=0.04,
    fresnel_emit=1.35,
    fresnel_pow=2.5,
)
mat_ribbon = create_holo_material(
    "Mat_HoloRibbon",
    color_rgb=(0.07, 0.85, 1.0),
    edge_rgb=(0.82, 0.98, 1.0),
    base_emit=0.06,
    fresnel_emit=1.75,
    fresnel_pow=2.2,
)
mat_windscreen = create_holo_material(
    "Mat_HoloWindscreen",
    color_rgb=(0.08, 0.84, 1.0),
    edge_rgb=(0.84, 0.99, 1.0),
    base_emit=0.05,
    fresnel_emit=1.55,
    fresnel_pow=2.1,
)
mat_membrane = create_holo_material(
    "Mat_HoloMembrane",
    color_rgb=(0.04, 0.72, 0.98),
    edge_rgb=(0.50, 0.94, 1.0),
    base_emit=0.015,
    fresnel_emit=0.55,
    fresnel_pow=2.8,
)
mat_tire_front = create_holo_material(
    "Mat_HoloTireFront",
    color_rgb=(0.06, 0.78, 1.0),
    edge_rgb=(0.76, 0.97, 1.0),
    base_emit=0.03,
    fresnel_emit=1.10,
    fresnel_pow=2.4,
    use_hex=True,
    hex_u=24.0,
    hex_v=4.0,
)
mat_tire_rear = create_holo_material(
    "Mat_HoloTireRear",
    color_rgb=(0.06, 0.78, 1.0),
    edge_rgb=(0.76, 0.97, 1.0),
    base_emit=0.03,
    fresnel_emit=1.10,
    fresnel_pow=2.4,
    use_hex=True,
    hex_u=24.0,
    hex_v=5.0,
)
mat_rim_ring = create_holo_material(
    "Mat_HoloRimRing",
    color_rgb=(0.18, 0.92, 1.0),
    edge_rgb=(0.95, 1.0, 1.0),
    base_emit=0.45,
    fresnel_emit=2.60,
    fresnel_pow=1.7,
)
mat_headlight = create_holo_material(
    "Mat_HoloHeadlight",
    color_rgb=(0.62, 0.98, 1.0),
    edge_rgb=(1.0, 1.0, 1.0),
    base_emit=2.80,
    fresnel_emit=2.50,
    fresnel_pow=1.2,
)
mat_taillight = create_holo_material(
    "Mat_HoloTailLight",
    color_rgb=(0.45, 0.95, 1.0),
    edge_rgb=(0.98, 1.0, 1.0),
    base_emit=1.80,
    fresnel_emit=1.80,
    fresnel_pow=1.4,
)
mat_brakelight = create_holo_material(
    "Mat_HoloBrakeLight",
    color_rgb=(0.35, 0.92, 1.0),
    edge_rgb=(0.95, 1.0, 1.0),
    base_emit=0.90,
    fresnel_emit=1.20,
    fresnel_pow=1.5,
)


# -----------------------------------------------------------------------------
# 4. Geometry Helpers (Catmull-Rom Splines, Sculpted Blade Lofts, Arch Shells)
# -----------------------------------------------------------------------------
def catmull_rom(p0, p1, p2, p3, t):
    t2 = t * t
    t3 = t2 * t
    return 0.5 * (
        (2.0 * p1)
        + (-p0 + p2) * t
        + (2.0 * p0 - 5.0 * p1 + 4.0 * p2 - p3) * t2
        + (-p0 + 3.0 * p1 - 3.0 * p2 + p3) * t3
    )


def sample_spline_vec(pts, subdiv_per_seg=6):
    n = len(pts)
    if n < 2:
        return list(pts)
    ext = [pts[0] + (pts[0] - pts[1])] + list(pts) + [pts[-1] + (pts[-1] - pts[-2])]
    out = []
    for i in range(n - 1):
        p0, p1, p2, p3 = ext[i], ext[i + 1], ext[i + 2], ext[i + 3]
        steps = subdiv_per_seg if i < n - 2 else subdiv_per_seg + 1
        for s in range(steps):
            t = s / float(subdiv_per_seg)
            out.append(catmull_rom(p0, p1, p2, p3, t))
    return out


def sample_spline_tuples(rows, subdiv_per_seg=5):
    n = len(rows)
    dims = len(rows[0])
    out = []
    for i in range(n - 1):
        r0 = rows[max(0, i - 1)]
        r1 = rows[i]
        r2 = rows[i + 1]
        r3 = rows[min(n - 1, i + 2)]
        steps = subdiv_per_seg if i < n - 2 else subdiv_per_seg + 1
        for s in range(steps):
            t = s / float(subdiv_per_seg)
            t2 = t * t
            t3 = t2 * t
            vals = []
            for d in range(dims):
                v = 0.5 * (
                    2.0 * r1[d]
                    + (-r0[d] + r2[d]) * t
                    + (2.0 * r0[d] - 5.0 * r1[d] + 4.0 * r2[d] - r3[d]) * t2
                    + (-r0[d] + 3.0 * r1[d] - 3.0 * r2[d] + r3[d]) * t3
                )
                vals.append(v)
            out.append(tuple(vals))
    return out


def finalize_mesh(name, bm, mat, location=(0.0, 0.0, 0.0), parent=None, subsurf=0):
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    mesh = bpy.data.meshes.new(name)
    bm.to_mesh(mesh)
    bm.free()

    for poly in mesh.polygons:
        poly.use_smooth = True

    obj = bpy.data.objects.new(name, mesh)
    obj.location = location
    if mat is not None:
        obj.data.materials.append(mat)
    bpy.context.collection.objects.link(obj)
    if parent is not None:
        obj.parent = parent

    if subsurf > 0:
        mod = obj.modifiers.new("Subsurf", "SUBSURF")
        mod.levels = subsurf
        mod.render_levels = subsurf

    return obj


def build_loft_ribbon(
    name,
    stations,
    mat,
    subdiv_seg=5,
    ring_pts=12,
    closed_ends=True,
    mirror_x=False,
    subsurf=0,
):
    """
    Creates an organic flowing sculpted aerodynamic blade/ribbon from stations:
      each station = (x, y, z, rx, rz, roll_rad, sq_exp)
    Using flat/tapered cross-sections (small rx, wider rz) produces sleek sculptural
    fairing ribbons rather than round pipes.
    """
    samples = sample_spline_tuples(stations, subdiv_per_seg=subdiv_seg)
    sides = [1.0, -1.0] if mirror_x else [1.0]
    bm = bmesh.new()
    uv_layer = bm.loops.layers.uv.new("UVMap")

    n_s = len(samples)
    for side in sides:
        centers = [Vector((s[0] * side, s[1], s[2])) for s in samples]
        rings = []
        for idx, s in enumerate(samples):
            c = centers[idx]
            rx = max(0.006, s[3])
            rz = max(0.006, s[4])
            roll = s[5] * side
            sq = max(0.45, min(1.4, s[6]))

            if idx == 0:
                tang = (centers[1] - centers[0]).normalized()
            elif idx == n_s - 1:
                tang = (centers[-1] - centers[-2]).normalized()
            else:
                tang = (centers[idx + 1] - centers[idx - 1]).normalized()

            ref_up = Vector((0.0, 0.0, 1.0))
            if abs(tang.dot(ref_up)) > 0.94:
                ref_up = Vector((0.0, 1.0, 0.0))
            right = tang.cross(ref_up).normalized()
            if right.x * side < 0.0:
                right = -right
            up = right.cross(tang).normalized()
            if up.z < -0.5:
                up = -up

            cr, sr = math.cos(roll), math.sin(roll)
            r_axis = right * cr + up * sr
            u_axis = -right * sr + up * cr

            ring = []
            for k in range(ring_pts):
                ang = (2.0 * math.pi * k) / ring_pts
                ca = math.cos(ang)
                sa = math.sin(ang)
                sx = math.copysign(abs(ca) ** sq, ca) * rx
                sz = math.copysign(abs(sa) ** sq, sa) * rz
                pos = c + r_axis * sx + u_axis * sz
                ring.append(bm.verts.new(pos))
            rings.append(ring)

        for i in range(n_s - 1):
            u0 = i / float(n_s - 1)
            u1 = (i + 1) / float(n_s - 1)
            for k in range(ring_pts):
                k2 = (k + 1) % ring_pts
                v0 = k / float(ring_pts)
                v1 = (k + 1) / float(ring_pts)
                try:
                    f = bm.faces.new((rings[i][k], rings[i + 1][k], rings[i + 1][k2], rings[i][k2]))
                    f.loops[0][uv_layer].uv = (u0, v0)
                    f.loops[1][uv_layer].uv = (u1, v0)
                    f.loops[2][uv_layer].uv = (u1, v1)
                    f.loops[3][uv_layer].uv = (u0, v1)
                except ValueError:
                    pass

        if closed_ends:
            for end_idx, flip in ((0, True), (n_s - 1, False)):
                center_v = bm.verts.new(centers[end_idx])
                ring = rings[end_idx]
                for k in range(ring_pts):
                    k2 = (k + 1) % ring_pts
                    verts = (center_v, ring[k2], ring[k]) if flip else (center_v, ring[k], ring[k2])
                    try:
                        bm.faces.new(verts)
                    except ValueError:
                        pass

    return finalize_mesh(name, bm, mat, subsurf=subsurf)


def build_symmetric_canopy_shell(name, profiles, mat, subdiv_y=4, u_steps=18, thickness=0.0, subsurf=0):
    """
    Builds a smooth symmetric arched shell along Y from cross-section profiles:
      (y, z_top, half_w, z_side, side_bulge, crown_arch, tuck_in_x, z_lip)
    """
    samples = sample_spline_tuples(profiles, subdiv_per_seg=subdiv_y)
    bm = bmesh.new()
    uv_layer = bm.loops.layers.uv.new("UVMap")
    n_s = len(samples)

    def eval_arch_point(p, s_norm, inset=0.0):
        y, z_top, hw, z_side, bulge, crown, tuck_x, z_lip = p
        a = abs(s_norm)
        sign = 1.0 if s_norm >= 0.0 else -1.0

        if a <= 0.62:
            t = a / 0.62
            x_mag = hw * (math.sin(t * math.pi * 0.5) ** (1.0 / max(0.4, bulge)))
            z_val = z_top - (z_top - z_side) * (t ** max(1.1, crown))
        else:
            t = (a - 0.62) / 0.38
            s_t = t * t * (3.0 - 2.0 * t)
            x_mag = hw + (tuck_x - hw) * s_t
            z_val = z_side + (z_lip - z_side) * t

        x_val = sign * max(0.0, x_mag - inset * (0.35 + 0.65 * a))
        z_val = z_val - inset * (1.0 - 0.4 * a)
        return Vector((x_val, y, z_val))

    outer_rows = []
    for p in samples:
        row = []
        for j in range(u_steps + 1):
            s_norm = -1.0 + 2.0 * (j / float(u_steps))
            row.append(bm.verts.new(eval_arch_point(p, s_norm, 0.0)))
        outer_rows.append(row)

    for i in range(n_s - 1):
        v0 = i / float(n_s - 1)
        v1 = (i + 1) / float(n_s - 1)
        for j in range(u_steps):
            u0 = j / float(u_steps)
            u1 = (j + 1) / float(u_steps)
            try:
                f = bm.faces.new((outer_rows[i][j], outer_rows[i][j + 1], outer_rows[i + 1][j + 1], outer_rows[i + 1][j]))
                f.loops[0][uv_layer].uv = (u0, v0)
                f.loops[1][uv_layer].uv = (u1, v0)
                f.loops[2][uv_layer].uv = (u1, v1)
                f.loops[3][uv_layer].uv = (u0, v1)
            except ValueError:
                pass

    if thickness > 0.001:
        inner_rows = []
        for p in samples:
            row = []
            for j in range(u_steps + 1):
                s_norm = -1.0 + 2.0 * (j / float(u_steps))
                row.append(bm.verts.new(eval_arch_point(p, s_norm, thickness)))
            inner_rows.append(row)

        for i in range(n_s - 1):
            for j in range(u_steps):
                try:
                    bm.faces.new((inner_rows[i][j + 1], inner_rows[i][j], inner_rows[i + 1][j], inner_rows[i + 1][j + 1]))
                except ValueError:
                    pass
        for i in range(n_s - 1):
            try:
                bm.faces.new((outer_rows[i][0], outer_rows[i + 1][0], inner_rows[i + 1][0], inner_rows[i][0]))
                bm.faces.new((outer_rows[i + 1][u_steps], outer_rows[i][u_steps], inner_rows[i][u_steps], inner_rows[i + 1][u_steps]))
            except ValueError:
                pass

    return finalize_mesh(name, bm, mat, subsurf=subsurf)


def build_swept_surface(name, upper_curve, lower_curve, mat, subdiv=5, v_steps=7, bow_amount=0.06):
    """Builds a smooth, curved, single-skin organic fairing sheet between two 3D spline rails (mirrored ±X)."""
    u_pts = sample_spline_vec([Vector(p) for p in upper_curve], subdiv_per_seg=subdiv)
    l_pts = sample_spline_vec([Vector(p) for p in lower_curve], subdiv_per_seg=subdiv)
    n = min(len(u_pts), len(l_pts))
    bm = bmesh.new()
    uv_layer = bm.loops.layers.uv.new("UVMap")

    for side in (1.0, -1.0):
        grid = []
        for i in range(n):
            p_top = Vector((u_pts[i].x * side, u_pts[i].y, u_pts[i].z))
            p_bot = Vector((l_pts[i].x * side, l_pts[i].y, l_pts[i].z))
            col = []
            for j in range(v_steps + 1):
                t = j / float(v_steps)
                pos = p_top.lerp(p_bot, t)
                # Taper bow near endpoints so surface pinches cleanly into tip/corners
                u_frac = i / float(max(1, n - 1))
                end_fade = math.sin(u_frac * math.pi) ** 0.5
                pos.x += math.sin(t * math.pi) * bow_amount * end_fade * side
                col.append(bm.verts.new(pos))
            grid.append(col)

        for i in range(n - 1):
            u0 = i / float(n - 1)
            u1 = (i + 1) / float(n - 1)
            for j in range(v_steps):
                v0 = j / float(v_steps)
                v1 = (j + 1) / float(v_steps)
                try:
                    f = bm.faces.new((grid[i][j], grid[i + 1][j], grid[i + 1][j + 1], grid[i][j + 1]))
                    f.loops[0][uv_layer].uv = (u0, v0)
                    f.loops[1][uv_layer].uv = (u1, v0)
                    f.loops[2][uv_layer].uv = (u1, v1)
                    f.loops[3][uv_layer].uv = (u0, v1)
                except ValueError:
                    pass

    return finalize_mesh(name, bm, mat, subsurf=0)


# -----------------------------------------------------------------------------
# 5. Build Hubless Honeycomb Wheels (Front & Rear, pivoted at axle centers)
# -----------------------------------------------------------------------------
def build_hubless_wheel(name, center_y, outer_r, inner_r, width, mat_tire, mat_rim):
    pivot = bpy.data.objects.new(name, None)
    pivot.location = (0.0, center_y, outer_r)
    bpy.context.collection.objects.link(pivot)

    bm = bmesh.new()
    uv_layer = bm.loops.layers.uv.new("UVMap")

    n_theta = 64
    n_phi = 24

    half_w = width * 0.5
    r_mid = 0.5 * (outer_r + inner_r)
    r_rad = 0.5 * (outer_r - inner_r)

    profile_pts = []
    for j in range(n_phi):
        phi = (2.0 * math.pi * j) / n_phi
        cp = math.cos(phi)
        sp = math.sin(phi)
        if cp >= 0.0:
            r_off = (cp ** 0.80) * r_rad
            x_off = math.copysign(abs(sp) ** 0.72, sp) * half_w
        else:
            r_off = -(abs(cp) ** 0.76) * r_rad
            x_off = math.copysign(abs(sp) ** 0.78, sp) * (half_w * 0.88)
        profile_pts.append((x_off, r_mid + r_off))

    v_coords = [0.0]
    total_perim = 0.0
    for j in range(n_phi):
        x0, r0 = profile_pts[j]
        x1, r1 = profile_pts[(j + 1) % n_phi]
        total_perim += math.hypot(x1 - x0, r1 - r0)
        v_coords.append(total_perim)
    v_coords = [vc / total_perim for vc in v_coords]

    rings = []
    for i in range(n_theta):
        theta = (2.0 * math.pi * i) / n_theta
        ct, st = math.cos(theta), math.sin(theta)
        rings.append([bm.verts.new((x_off, r_loc * ct, r_loc * st)) for (x_off, r_loc) in profile_pts])

    for i in range(n_theta):
        i2 = (i + 1) % n_theta
        u0 = i / float(n_theta)
        u1 = (i + 1) / float(n_theta)
        for j in range(n_phi):
            j2 = (j + 1) % n_phi
            f = bm.faces.new((rings[i][j], rings[i2][j], rings[i2][j2], rings[i][j2]))
            f.loops[0][uv_layer].uv = (u0, v_coords[j])
            f.loops[1][uv_layer].uv = (u1, v_coords[j])
            f.loops[2][uv_layer].uv = (u1, v_coords[j + 1])
            f.loops[3][uv_layer].uv = (u0, v_coords[j + 1])

    finalize_mesh(f"{name}_Tire", bm, mat_tire, parent=pivot)

    # Slim concentric glowing hubless neon rings (side-edge framed so front/rear stay crisp!)
    bm_r = bmesh.new()
    uv_r = bm_r.loops.layers.uv.new("UVMap")

    def add_slim_ring(radius, tube_w, tube_r, x_offset=0.0, segs=56):
        hw = tube_w * 0.5
        hr = tube_r * 0.5
        c_pts = [
            (x_offset - hw, radius),
            (x_offset - hw * 0.7, radius + hr * 0.7),
            (x_offset, radius + hr),
            (x_offset + hw * 0.7, radius + hr * 0.7),
            (x_offset + hw, radius),
            (x_offset + hw * 0.7, radius - hr * 0.7),
            (x_offset, radius - hr),
            (x_offset - hw * 0.7, radius - hr * 0.7),
        ]
        n_c = len(c_pts)
        r_rings = []
        for i in range(segs):
            th = (2.0 * math.pi * i) / segs
            ct, st = math.cos(th), math.sin(th)
            r_rings.append([bm_r.verts.new((px, pr * ct, pr * st)) for (px, pr) in c_pts])
        for i in range(segs):
            i2 = (i + 1) % segs
            for j in range(n_c):
                j2 = (j + 1) % n_c
                f = bm_r.faces.new((r_rings[i][j], r_rings[i2][j], r_rings[i2][j2], r_rings[i][j2]))
                for loop in f.loops:
                    loop[uv_r].uv = (i / float(segs), j / float(n_c))

    # Concentric twin luminous rings on BOTH left & right faces of the hubless wheel bore
    for sgn in (-1.0, 1.0):
        # Bright primary inner-rim neon ring (defines the glowing open hole!)
        add_slim_ring(inner_r + 0.015, 0.055, 0.055, x_offset=sgn * (half_w * 0.74))
        # Subtle inner lip ring just inside the bore for double-concentric halo
        add_slim_ring(inner_r - 0.065, 0.032, 0.032, x_offset=sgn * (half_w * 0.56))
        # Outer sidewall concentric ring separating inner rim from honeycomb tread
        add_slim_ring(inner_r + 0.125, 0.038, 0.038, x_offset=sgn * (half_w * 0.88))

    finalize_mesh(f"{name}_NeonRings", bm_r, mat_rim, parent=pivot)
    return pivot


wheel_front = build_hubless_wheel(
    "Holo_WheelFront", FRONT_WHEEL_Y, FRONT_WHEEL_R, FRONT_WHEEL_INNER_R, FRONT_WHEEL_W, mat_tire_front, mat_rim_ring
)
wheel_rear = build_hubless_wheel(
    "Holo_WheelRear", REAR_WHEEL_Y, REAR_WHEEL_R, REAR_WHEEL_INNER_R, REAR_WHEEL_W, mat_tire_rear, mat_rim_ring
)


# -----------------------------------------------------------------------------
# 6. Main Upper Dorsal Monocoque (Beak -> Tank Hump -> Saddle -> Sharp Razor Tail)
# -----------------------------------------------------------------------------
# (y, z_top, half_w, z_side, side_bulge, crown_arch, tuck_in_x, z_lip)
dorsal_profiles = [
    # Sharp downward-angled nose beak hovering cleanly above front tire
    (-2.98, 2.58, 0.05, 2.56, 1.0, 1.4, 0.02, 2.54),
    (-2.72, 2.74, 0.40, 2.60, 1.1, 1.5, 0.24, 2.52),
    (-2.26, 2.94, 0.72, 2.70, 1.2, 1.6, 0.50, 2.50),
    # Cockpit valley behind nose before sweeping up into sculpted tank
    (-1.66, 2.98, 0.84, 2.74, 1.2, 1.65, 0.62, 2.48),
    (-1.05, 3.24, 0.86, 2.84, 1.2, 1.60, 0.58, 2.48),
    # Muscular arched tank hump (matches side & top views!)
    (-0.26, 3.48, 0.80, 2.96, 1.18, 1.55, 0.48, 2.54),
    ( 0.34, 3.30, 0.60, 2.82, 1.15, 1.55, 0.36, 2.46),
    # Low scooped narrow saddle waist (creates sleek hourglass top-view silhouette!)
    ( 0.90, 2.82, 0.42, 2.52, 1.10, 1.50, 0.28, 2.34),
    ( 1.38, 2.66, 0.40, 2.46, 1.10, 1.45, 0.26, 2.30),
    # Sweeping sharp upswept superbike tail cowl above rear wheel
    ( 1.88, 2.94, 0.56, 2.68, 1.18, 1.50, 0.36, 2.52),
    ( 2.36, 3.26, 0.62, 2.94, 1.20, 1.55, 0.40, 2.78),
    ( 2.78, 3.44, 0.44, 3.18, 1.12, 1.45, 0.26, 3.04),
    # Razor-pointed tail tip
    ( 3.12, 3.50, 0.16, 3.38, 1.05, 1.35, 0.08, 3.30),
    ( 3.32, 3.51, 0.02, 3.48, 1.00, 1.30, 0.01, 3.46),
]
build_symmetric_canopy_shell(
    "Holo_DorsalMonocoque", dorsal_profiles, mat_shell, subdiv_y=4, u_steps=20, thickness=0.0, subsurf=1
)

# Concave vaulted tail under-arch (forms the clean teardrop dome above rear tire in Rear view!)
tail_under_profiles = [
    (1.70, 2.44, 0.40, 2.50, 1.0, 1.3, 0.42, 2.56),
    (2.18, 2.76, 0.50, 2.84, 1.1, 1.4, 0.54, 2.92),
    (2.64, 3.04, 0.38, 3.14, 1.1, 1.4, 0.42, 3.20),
    (3.02, 3.30, 0.16, 3.36, 1.0, 1.3, 0.18, 3.40),
    (3.28, 3.47, 0.02, 3.49, 1.0, 1.3, 0.02, 3.50),
]
build_symmetric_canopy_shell(
    "Holo_TailUnderDome", tail_under_profiles, mat_shell, subdiv_y=3, u_steps=14, thickness=0.0, subsurf=1
)


# -----------------------------------------------------------------------------
# 7. Sleek Low-Rake Translucent Windscreen & Integrated Nose Hood (Front + Side)
# -----------------------------------------------------------------------------
# Streamlined superbike double-bubble windscreen sweeping smoothly from beak to z=3.74
windscreen_profiles = [
    (-2.88, 2.64, 0.16, 2.60, 1.0, 1.4, 0.12, 2.56),
    (-2.46, 2.94, 0.50, 2.76, 1.1, 1.5, 0.44, 2.68),
    (-1.98, 3.30, 0.64, 3.00, 1.15, 1.55, 0.58, 2.84),
    (-1.54, 3.58, 0.58, 3.24, 1.15, 1.55, 0.50, 3.06),
    (-1.22, 3.73, 0.34, 3.50, 1.08, 1.50, 0.26, 3.36),
    (-1.06, 3.74, 0.08, 3.64, 1.00, 1.40, 0.05, 3.58),
]
build_symmetric_canopy_shell(
    "Holo_Windscreen", windscreen_profiles, mat_windscreen, subdiv_y=4, u_steps=16, thickness=0.0, subsurf=1
)

# Sleek integrated upper fairing brow moldings hugging the windscreen edge flush (Front view silhouette)
brow_arch_stations = [
    (0.14, -2.90, 2.61, 0.032, 0.028,  0.0, 0.75),
    (0.46, -2.48, 2.84, 0.055, 0.042, -0.45, 0.72),
    (0.62, -1.98, 3.12, 0.058, 0.046, -0.55, 0.72),
    (0.54, -1.52, 3.42, 0.048, 0.042, -0.40, 0.74),
    (0.34, -1.20, 3.64, 0.028, 0.028, -0.25, 0.78),
]
build_loft_ribbon("Holo_BrowArches", brow_arch_stations, mat_ribbon, subdiv_seg=5, ring_pts=10, mirror_x=True)


# -----------------------------------------------------------------------------
# 8. Sweeping Crescent Front Fairing Blades (Frames Front Tire cleanly in Front
#    View as "( )" while sweeping BEHIND the front tire in Side View!)
# -----------------------------------------------------------------------------
front_cowl_stations = [
    (0.56, -2.54, 2.78, 0.068, 0.055, -0.40, 0.72),
    (0.86, -2.02, 2.66, 0.085, 0.095, -0.25, 0.74),
    (0.92, -1.62, 2.26, 0.080, 0.115,  0.05, 0.72),
    (0.82, -1.44, 1.66, 0.072, 0.110,  0.25, 0.72),
    (0.66, -1.36, 1.12, 0.068, 0.092,  0.35, 0.74),
    (0.50, -1.12, 0.74, 0.055, 0.068,  0.45, 0.78),
]
build_loft_ribbon("Holo_FrontWheelCowls", front_cowl_stations, mat_ribbon, subdiv_seg=5, ring_pts=12, mirror_x=True)

# Organic curved inner front hubless wheel mount arc (hugs rear arc of front wheel seamlessly)
front_fork_stations = [
    (0.58, -1.78, 2.54, 0.040, 0.062,  0.12, 0.75),
    (0.54, -1.62, 2.02, 0.042, 0.068,  0.10, 0.75),
    (0.50, -1.68, 1.48, 0.038, 0.062,  0.05, 0.78),
    (0.46, -1.94, 1.06, 0.034, 0.050,  0.00, 0.80),
]
build_loft_ribbon("Holo_FrontForkBlades", front_fork_stations, mat_ribbon, subdiv_seg=4, ring_pts=10, mirror_x=True)


# -----------------------------------------------------------------------------
# 9. Signature Organic Intersecting X-Frame Sculpted Ribbons (Left & Right!)
#    Flat, fluidly tapering aerodynamic blades matching the reference side view!
# -----------------------------------------------------------------------------
# Ribbon 1: Upper-Front Nose Cheek -> Sweeping Diagonal across X-Node -> Lower Rear Hubless Rim
ribbon_front_to_rear_low = [
    (0.24, -2.88, 2.60, 0.052, 0.045, -0.25, 0.72),
    (0.76, -2.30, 2.66, 0.085, 0.090, -0.35, 0.70),
    (0.88, -1.50, 2.48, 0.082, 0.120, -0.20, 0.70),
    (0.76, -0.56, 2.18, 0.072, 0.105, -0.10, 0.72),
    # Central sculptural X-crossing at (y=+0.42, z=1.62)
    (0.60,  0.42, 1.62, 0.066, 0.092,  0.05, 0.74),
    (0.60,  1.16, 1.24, 0.064, 0.084,  0.10, 0.75),
    # Sweeps smoothly into lower-front arc of rear hubless wheel ring
    (0.58,  1.82, 1.06, 0.054, 0.074,  0.12, 0.78),
    (0.56,  2.06, 1.05, 0.034, 0.050,  0.12, 0.82),
]
build_loft_ribbon("Holo_XFrame_UpperDiag", ribbon_front_to_rear_low, mat_ribbon, subdiv_seg=5, ring_pts=12, mirror_x=True)

# Ribbon 2: Lower Front Belly Arch -> Sweeps Up through X-Node -> Rear Tail Subframe Stay
ribbon_belly_to_tail = [
    (0.68, -1.62, 2.02, 0.075, 0.11,  0.22, 0.72),
    (0.62, -1.42, 1.18, 0.075, 0.10,  0.32, 0.72),
    (0.50, -0.98, 0.74, 0.085, 0.078,  0.38, 0.75),
    (0.48, -0.36, 0.78, 0.078, 0.085,  0.22, 0.75),
    (0.56,  0.10, 1.22, 0.072, 0.095,  0.08, 0.74),
    # Crosses cleanly through central X-node
    (0.58,  0.46, 1.66, 0.070, 0.10, -0.05, 0.74),
    (0.56,  1.14, 2.26, 0.068, 0.095, -0.18, 0.74),
    (0.58,  1.90, 2.78, 0.070, 0.088, -0.25, 0.74),
    (0.52,  2.48, 3.12, 0.058, 0.072, -0.30, 0.76),
    (0.20,  3.04, 3.42, 0.035, 0.042, -0.20, 0.80),
]
build_loft_ribbon("Holo_XFrame_LowerToTail", ribbon_belly_to_tail, mat_ribbon, subdiv_seg=5, ring_pts=12, mirror_x=True)

# Ribbon 3: Sleek Continuous Under-Belly Keel -> Lower Rear Swingarm Cradle
ribbon_lower_keel = [
    (0.50, -1.46, 0.90, 0.068, 0.062,  0.25, 0.76),
    (0.44, -0.96, 0.66, 0.085, 0.065,  0.18, 0.76),
    (0.42, -0.16, 0.64, 0.085, 0.065,  0.10, 0.76),
    (0.48,  0.72, 0.80, 0.075, 0.068,  0.08, 0.76),
    (0.54,  1.46, 0.98, 0.065, 0.068,  0.10, 0.78),
    (0.56,  1.92, 1.10, 0.045, 0.058,  0.10, 0.82),
]
build_loft_ribbon("Holo_LowerBellyKeel", ribbon_lower_keel, mat_ribbon, subdiv_seg=5, ring_pts=10, mirror_x=True)

# Ribbon 4: Upper Sculpted Tank-to-Hip Aero Flank Contour (Hourglass Top-View Lines!)
ribbon_aero_flank = [
    (0.70, -2.30, 2.74, 0.070, 0.072, -0.32, 0.74),
    (0.96, -1.56, 2.86, 0.085, 0.100, -0.24, 0.72),
    (0.90, -0.68, 3.00, 0.078, 0.095, -0.15, 0.74),
    (0.70,  0.20, 2.88, 0.065, 0.082, -0.10, 0.76),
    (0.48,  1.00, 2.54, 0.058, 0.072, -0.12, 0.78),
    (0.64,  1.84, 2.82, 0.072, 0.085, -0.22, 0.74),
    (0.66,  2.36, 3.08, 0.065, 0.075, -0.28, 0.76),
    (0.36,  2.90, 3.36, 0.040, 0.048, -0.20, 0.80),
]
build_loft_ribbon("Holo_AeroFlankRibbons", ribbon_aero_flank, mat_ribbon, subdiv_seg=5, ring_pts=10, mirror_x=True)

# Subtle gossamer curved belly floor sheet connecting the left & right lower keels
belly_pan_profiles = [
    (-1.26, 0.74, 0.42, 0.80, 1.0, 1.3, 0.46, 0.86),
    (-0.72, 0.64, 0.42, 0.70, 1.0, 1.3, 0.45, 0.76),
    (-0.08, 0.63, 0.40, 0.68, 1.0, 1.3, 0.43, 0.74),
    ( 0.56, 0.76, 0.34, 0.80, 1.0, 1.3, 0.38, 0.86),
    ( 1.02, 0.90, 0.22, 0.94, 1.0, 1.3, 0.24, 0.98),
]
build_symmetric_canopy_shell(
    "Holo_BellyPanWeb", belly_pan_profiles, mat_membrane, subdiv_y=3, u_steps=12, thickness=0.0, subsurf=0
)


# -----------------------------------------------------------------------------
# 10. Gossamer Tapered Front Side Fairing Membrane (Pinches cleanly to a curved
#     point along the sweeping ribbons — ZERO vertical cutoff edge!)
# -----------------------------------------------------------------------------
build_swept_surface(
    "Holo_FrontFairingMembrane",
    upper_curve=[
        (0.68, -2.38, 2.68),
        (0.86, -1.86, 2.54),
        (0.78, -1.18, 2.34),
        (0.66, -0.45, 2.02),
        (0.58,  0.18, 1.68),
    ],
    lower_curve=[
        (0.64, -2.32, 2.60),
        (0.76, -1.62, 1.90),
        (0.60, -1.26, 1.02),
        (0.50, -0.58, 0.82),
        (0.56,  0.14, 1.56),
    ],
    mat=mat_membrane,
    subdiv=4,
    v_steps=6,
    bow_amount=0.06,
)


# -----------------------------------------------------------------------------
# 11. Cockpit Clip-On Handlebars (Subtle Holographic Steering Bars Inside Hood)
# -----------------------------------------------------------------------------
handlebar_stations = [
    (0.05, -1.46, 3.16, 0.032, 0.030, 0.0, 0.85),
    (0.30, -1.36, 3.18, 0.030, 0.028, 0.0, 0.85),
    (0.58, -1.16, 3.12, 0.030, 0.028, 0.0, 0.85),
    (0.70, -1.02, 3.06, 0.032, 0.030, 0.0, 0.85),
]
build_loft_ribbon("Holo_Handlebars", handlebar_stations, mat_ribbon, subdiv_seg=4, ring_pts=8, mirror_x=True)


# -----------------------------------------------------------------------------
# 12. Twin Fierce Squinting V-Headlights (Front View Signature!)
# -----------------------------------------------------------------------------
headlight_stations = [
    (0.16, -2.84, 2.62, 0.026, 0.022,  0.0, 0.72),
    (0.42, -2.66, 2.74, 0.036, 0.028, -0.25, 0.68),
    (0.72, -2.38, 2.90, 0.028, 0.024, -0.35, 0.72),
    (0.82, -2.22, 2.96, 0.014, 0.012, -0.35, 0.80),
]
build_loft_ribbon("Holo_Headlights", headlight_stations, mat_headlight, subdiv_seg=4, ring_pts=8, mirror_x=True)


# -----------------------------------------------------------------------------
# 13. Twin Small Recessed Teardrop Tail / Brake Vents (Rear View Signature!)
#     Tucked neatly inside the vaulted tail dome facing rearward (zero side poke-out)
# -----------------------------------------------------------------------------
taillight_stations = [
    (0.18, 2.64, 3.12, 0.042, 0.034,  0.30, 0.75),
    (0.22, 2.76, 3.20, 0.050, 0.040,  0.25, 0.75),
    (0.24, 2.84, 3.25, 0.026, 0.020,  0.20, 0.80),
]
build_loft_ribbon("Holo_TailLights", taillight_stations, mat_taillight, subdiv_seg=3, ring_pts=8, mirror_x=True)

brakelight_stations = [
    (0.16, 2.70, 3.16, 0.032, 0.026,  0.28, 0.75),
    (0.20, 2.82, 3.24, 0.038, 0.030,  0.22, 0.75),
    (0.22, 2.88, 3.28, 0.020, 0.016,  0.18, 0.80),
]
build_loft_ribbon("Holo_BrakeLights", brakelight_stations, mat_brakelight, subdiv_seg=3, ring_pts=8, mirror_x=True)


# -----------------------------------------------------------------------------
# 14. Evaluate Bounding Box & Verify Ground Contact (Z_min = 0.0)
# -----------------------------------------------------------------------------
bpy.context.view_layer.update()
depsgraph = bpy.context.evaluated_depsgraph_get()
min_co = [1e9, 1e9, 1e9]
max_co = [-1e9, -1e9, -1e9]
total_tris = 0

for obj in bpy.data.objects:
    if obj.type != "MESH":
        continue
    eval_obj = obj.evaluated_get(depsgraph)
    mesh = eval_obj.to_mesh()
    mesh.calc_loop_triangles()
    total_tris += len(mesh.loop_triangles)
    for v in mesh.vertices:
        w = eval_obj.matrix_world @ v.co
        for idx in range(3):
            if w[idx] < min_co[idx]:
                min_co[idx] = w[idx]
            if w[idx] > max_co[idx]:
                max_co[idx] = w[idx]
    eval_obj.to_mesh_clear()

print(
    f"[HoloCycle] Dimensions (Blender X,Y,Z): "
    f"W={max_co[0]-min_co[0]:.3f}, L={max_co[1]-min_co[1]:.3f}, H={max_co[2]-min_co[2]:.3f} | "
    f"Z=[{min_co[2]:.3f}, {max_co[2]:.3f}] | Tris={total_tris}"
)

# -----------------------------------------------------------------------------
# 15. Export Self-Contained Embedded glTF (assets/meshes/holocycle.gltf)
# -----------------------------------------------------------------------------
script_dir = os.path.dirname(os.path.abspath(__file__))
project_root = os.path.dirname(script_dir)
output_dir = os.path.join(project_root, "assets", "meshes")
os.makedirs(output_dir, exist_ok=True)
gltf_path = os.path.join(output_dir, "holocycle.gltf")
bin_path = os.path.join(output_dir, "holocycle.bin")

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
        "name": "Holo Cycle",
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
# 16. Optional Orthographic + Hero Preview Renders (--render-preview <dir>)
# -----------------------------------------------------------------------------
if "--render-preview" in sys.argv:
    idx = sys.argv.index("--render-preview")
    preview_dir = sys.argv[idx + 1] if idx + 1 < len(sys.argv) else "/tmp"
    os.makedirs(preview_dir, exist_ok=True)

    scene = bpy.context.scene
    scene.render.engine = "CYCLES"
    scene.cycles.device = "CPU"
    scene.cycles.samples = 16
    scene.cycles.max_bounces = 8
    scene.cycles.transparent_max_bounces = 16
    scene.cycles.use_denoising = False
    scene.render.resolution_x = 720
    scene.render.resolution_y = 440
    scene.render.image_settings.file_format = "PNG"

    world = bpy.data.worlds.new("HoloPreviewWorld")
    scene.world = world
    if hasattr(world, "use_nodes") and not world.use_nodes:
        world.use_nodes = True
    bg = world.node_tree.nodes.get("Background")
    if bg:
        bg.inputs["Color"].default_value = (0.0, 0.0, 0.0, 1.0)
        bg.inputs["Strength"].default_value = 0.0

    cam_data = bpy.data.cameras.new("PreviewCam")
    cam_obj = bpy.data.objects.new("PreviewCam", cam_data)
    bpy.context.collection.objects.link(cam_obj)
    scene.camera = cam_obj

    views = [
        ("side",  "ORTHO", Vector((10.0,  0.0, 1.90)), Vector((0.0,  0.0, 1.90)), 9.6),
        ("top",   "ORTHO", Vector(( 0.0,  0.0, 10.0)), Vector((0.0,  0.0, 1.50)), 9.6),
        ("front", "ORTHO", Vector(( 0.0, -10.0, 1.92)), Vector((0.0,  0.0, 1.92)), 7.2),
        ("rear",  "ORTHO", Vector(( 0.0,  10.0, 1.92)), Vector((0.0,  0.0, 1.92)), 7.2),
        ("hero",  "PERSP", Vector(( 6.8, -6.2, 3.15)), Vector((0.0, -0.1, 1.75)), 38.0),
    ]
    for vname, ctype, loc, target, scale_or_lens in views:
        cam_data.type = ctype
        if ctype == "ORTHO":
            cam_data.ortho_scale = scale_or_lens
        else:
            cam_data.lens = scale_or_lens
        cam_obj.location = loc
        direction = target - loc
        if vname == "top":
            # Horizontal layout matching the reference top view (nose right, rear left)
            cam_obj.rotation_euler = direction.to_track_quat("-Z", "X").to_euler()
            cam_obj.rotation_euler.z += math.pi * 0.5
        else:
            cam_obj.rotation_euler = direction.to_track_quat("-Z", "Y").to_euler()
        scene.render.filepath = os.path.join(preview_dir, f"holo_{vname}.png")
        bpy.ops.render.render(write_still=True)
        print(f"Rendered preview: {scene.render.filepath}")

print("Holo Cycle generation completed successfully!")
