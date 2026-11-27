"""Modular procedural 3D geometry registry for Shorts Factory."""

from __future__ import annotations

import math
import random
import re
from dataclasses import dataclass, field
from typing import Callable, Dict, List, Optional, Tuple

import bmesh
import bpy

from .materials import create_material, hex_to_rgba


class UnsupportedGeometryError(Exception):
    """Raised when an object's geometryType has no registered Blender builder."""


@dataclass
class BuiltObjectArtifact:
    name: str
    geometry_type: str
    builder_family: str
    root_object: bpy.types.Object
    all_objects: List[bpy.types.Object] = field(default_factory=list)
    sub_parts: Dict[str, bpy.types.Object] = field(default_factory=dict)
    curves: List[bpy.types.Object] = field(default_factory=list)
    boolean_cutter: Optional[bpy.types.Object] = None
    primary_material: Optional[bpy.types.Material] = None


def _smooth_shade(obj: bpy.types.Object) -> None:
    if obj.type != "MESH":
        return
    for poly in obj.data.polygons:
        poly.use_smooth = True


def _link_obj(obj: bpy.types.Object, collection: bpy.types.Collection) -> None:
    if obj.name not in collection.objects:
        collection.objects.link(obj)


def _create_empty_root(
    name: str,
    position: Tuple[float, float, float],
    collection: bpy.types.Collection,
) -> bpy.types.Object:
    empty = bpy.data.objects.new(name, None)
    empty.empty_display_type = "PLAIN_AXES"
    empty.empty_display_size = 0.08
    empty.location = position
    _link_obj(empty, collection)
    return empty


def _make_mesh_object(
    name: str,
    bm: bmesh.types.BMesh,
    location: Tuple[float, float, float],
    mat: Optional[bpy.types.Material],
    collection: bpy.types.Collection,
    smooth: bool = True,
) -> bpy.types.Object:
    mesh = bpy.data.meshes.new(f"{name}_Mesh")
    bm.to_mesh(mesh)
    bm.free()
    obj = bpy.data.objects.new(name, mesh)
    obj.location = location
    if mat is not None:
        obj.data.materials.append(mat)
    if smooth:
        _smooth_shade(obj)
    _link_obj(obj, collection)
    return obj


def _extract_unit_count(geometry_type: str, default_count: int) -> int:
    m = re.search(r"(\d+)[\s_-]*units?", geometry_type, re.IGNORECASE)
    if m:
        return max(1, min(200, int(m.group(1))))
    return default_count


def _extract_quoted_text(material_desc: str, fallback: str) -> str:
    m = re.search(r"'([^']{2,40})'", material_desc)
    if m:
        return m.group(1)
    return fallback.replace("_", " ").upper()[:24]


# ---------------------------------------------------------------------------
# Procedural Geometry Builders
# ---------------------------------------------------------------------------


def build_beveled_box(
    spec: dict, collection: bpy.types.Collection, mat: bpy.types.Material
) -> BuiltObjectArtifact:
    name = spec["name"]
    pos = tuple(spec["positionMeters"])
    sx, sy, sz = [max(0.01, float(v)) for v in spec["dimensionsMeters"]]

    bm = bmesh.new()
    bmesh.ops.create_cube(bm, size=1.0)
    bmesh.ops.scale(bm, vec=(sx, sy, sz * 0.86), verts=bm.verts)
    body = _make_mesh_object(name, bm, pos, mat, collection)

    bev = body.modifiers.new(name="Bevel", type="BEVEL")
    bev.width = min(sx, sy, sz) * 0.08
    bev.segments = 3

    parts = [body]
    if "handle" in spec["geometryType"].lower():
        bm_h = bmesh.new()
        bmesh.ops.create_cube(bm_h, size=1.0)
        bmesh.ops.scale(bm_h, vec=(sx * 0.45, sy * 0.25, sz * 0.14), verts=bm_h.verts)
        handle = _make_mesh_object(f"{name}_handle", bm_h, (0, 0, sz * 0.5), mat, collection)
        handle.parent = body
        hbev = handle.modifiers.new(name="Bevel", type="BEVEL")
        hbev.width = min(sx, sy, sz) * 0.04
        hbev.segments = 2
        parts.append(handle)

    return BuiltObjectArtifact(
        name=name,
        geometry_type=spec["geometryType"],
        builder_family="beveled_box",
        root_object=body,
        all_objects=parts,
        primary_material=mat,
    )


def build_hollow_cylinder_cutaway(
    spec: dict, collection: bpy.types.Collection, mat: bpy.types.Material
) -> BuiltObjectArtifact:
    name = spec["name"]
    pos = tuple(spec["positionMeters"])
    sx, sy, sz = [max(0.01, float(v)) for v in spec["dimensionsMeters"]]
    radius = max(sx, sy) * 0.5
    thickness = max(0.008, radius * 0.08)

    # Outer hollow shell created via cylinder + Solidify (no caps)
    bm = bmesh.new()
    bmesh.ops.create_cone(
        bm,
        cap_ends=False,
        cap_tris=False,
        segments=48,
        radius1=radius,
        radius2=radius,
        depth=sz,
    )
    shell = _make_mesh_object(name, bm, pos, mat, collection)
    solid = shell.modifiers.new(name="WallThickness", type="SOLIDIFY")
    solid.thickness = thickness
    solid.offset = -1.0

    # Boolean wedge cutter spanning -Y front sector so cutaway opens toward camera
    wedge_r = radius * 1.35
    bm_w = bmesh.new()
    v_center_b = bm_w.verts.new((0.0, 0.0, -sz * 0.55))
    v_center_t = bm_w.verts.new((0.0, 0.0, sz * 0.55))
    steps = 16
    start_ang = math.radians(-160.0)
    end_ang = math.radians(-20.0)
    ring_b = []
    ring_t = []
    for i in range(steps + 1):
        ang = start_ang + (end_ang - start_ang) * (i / steps)
        x = math.cos(ang) * wedge_r
        y = math.sin(ang) * wedge_r
        ring_b.append(bm_w.verts.new((x, y, -sz * 0.55)))
        ring_t.append(bm_w.verts.new((x, y, sz * 0.55)))
    for i in range(steps):
        bm_w.faces.new((v_center_b, ring_b[i + 1], ring_b[i]))
        bm_w.faces.new((v_center_t, ring_t[i], ring_t[i + 1]))
        bm_w.faces.new((ring_b[i], ring_b[i + 1], ring_t[i + 1], ring_t[i]))
    bm_w.faces.new((v_center_b, ring_b[0], ring_t[0], v_center_t))
    bm_w.faces.new((v_center_b, v_center_t, ring_t[-1], ring_b[-1]))
    bmesh.ops.recalc_face_normals(bm_w, faces=bm_w.faces)

    cutter = _make_mesh_object(f"{name}_CutawayWedge", bm_w, (0.0, 0.0, 0.0), None, collection, smooth=False)
    cutter.parent = shell
    cutter.display_type = "WIRE"
    cutter.hide_render = True
    cutter.hide_viewport = True

    bool_mod = shell.modifiers.new(name="CutawayBoolean", type="BOOLEAN")
    bool_mod.operation = "DIFFERENCE"
    bool_mod.solver = "FLOAT" if hasattr(bool_mod, "solver") else "FAST"
    bool_mod.object = cutter

    return BuiltObjectArtifact(
        name=name,
        geometry_type=spec["geometryType"],
        builder_family="hollow_cylinder_cutaway",
        root_object=shell,
        all_objects=[shell, cutter],
        boolean_cutter=cutter,
        primary_material=mat,
    )


def build_disc_membrane(
    spec: dict, collection: bpy.types.Collection, mat: bpy.types.Material
) -> BuiltObjectArtifact:
    name = spec["name"]
    pos = tuple(spec["positionMeters"])
    sx, sy, sz = [max(0.005, float(v)) for v in spec["dimensionsMeters"]]
    radius = max(sx, sy) * 0.5

    bm = bmesh.new()
    bmesh.ops.create_cone(
        bm, cap_ends=True, cap_tris=False, segments=48, radius1=radius, radius2=radius, depth=sz
    )
    disc = _make_mesh_object(name, bm, pos, mat, collection)
    parts = [disc]

    if "ring" in spec["geometryType"].lower() or "retainer" in spec["geometryType"].lower():
        ring_mat = create_material(f"{name}_RetainerMat", "brushed stainless steel metallic=0.9 roughness=0.25")
        bpy.ops.mesh.primitive_torus_add(
            major_radius=radius * 1.01,
            minor_radius=max(0.006, sz * 0.65),
            major_segments=48,
            minor_segments=16,
            location=(0, 0, 0),
        )
        ring = bpy.context.active_object
        ring.name = f"{name}_RetainerRing"
        for col in list(ring.users_collection):
            col.objects.unlink(ring)
        _link_obj(ring, collection)
        ring.data.materials.append(ring_mat)
        ring.parent = disc
        parts.append(ring)

    return BuiltObjectArtifact(
        name=name,
        geometry_type=spec["geometryType"],
        builder_family="disc_membrane",
        root_object=disc,
        all_objects=parts,
        primary_material=mat,
    )


def build_stepped_cylinder(
    spec: dict, collection: bpy.types.Collection, mat: bpy.types.Material
) -> BuiltObjectArtifact:
    name = spec["name"]
    pos = tuple(spec["positionMeters"])
    sx, sy, sz = [max(0.004, float(v)) for v in spec["dimensionsMeters"]]
    r_outer = max(sx, sy) * 0.5
    is_stepped = "stepped" in spec["geometryType"].lower() or "collar" in spec["geometryType"].lower()

    bm = bmesh.new()
    if is_stepped:
        bmesh.ops.create_cone(
            bm, cap_ends=True, cap_tris=False, segments=40,
            radius1=r_outer, radius2=r_outer, depth=sz * 0.55,
        )
        bm_top = bmesh.new()
        bmesh.ops.create_cone(
            bm_top, cap_ends=True, cap_tris=False, segments=40,
            radius1=r_outer * 0.82, radius2=r_outer * 0.82, depth=sz * 0.45,
        )
        bmesh.ops.translate(bm_top, vec=(0, 0, sz * 0.45), verts=bm_top.verts)
        mesh_tmp = bpy.data.meshes.new("_tmp_step")
        bm_top.to_mesh(mesh_tmp)
        bm_top.free()
        bm.from_mesh(mesh_tmp)
        bpy.data.meshes.remove(mesh_tmp)
    else:
        bmesh.ops.create_cone(
            bm, cap_ends=True, cap_tris=False, segments=32,
            radius1=r_outer, radius2=r_outer, depth=sz,
        )

    obj = _make_mesh_object(name, bm, pos, mat, collection)
    return BuiltObjectArtifact(
        name=name,
        geometry_type=spec["geometryType"],
        builder_family="stepped_cylinder",
        root_object=obj,
        all_objects=[obj],
        primary_material=mat,
    )


def build_wire_or_tube(
    spec: dict, collection: bpy.types.Collection, mat: bpy.types.Material
) -> BuiltObjectArtifact:
    name = spec["name"]
    pos = tuple(spec["positionMeters"])
    sx, sy, sz = [max(0.004, float(v)) for v in spec["dimensionsMeters"]]
    glower = spec["geometryType"].lower()

    if "bent" in glower or "bezier" in glower or "busbar" in spec["name"].lower():
        curve_data = bpy.data.curves.new(f"{name}_Curve", type="CURVE")
        curve_data.dimensions = "3D"
        curve_data.bevel_depth = max(0.006, min(sx, sy, sz) * 0.09)
        curve_data.bevel_resolution = 6
        spline = curve_data.splines.new("BEZIER")
        pts = [
            (-sx * 0.45, -sy * 0.25, -sz * 0.3),
            (-sx * 0.1, -sy * 0.35, -sz * 0.1),
            (sx * 0.2, sy * 0.1, sz * 0.15),
            (sx * 0.45, sy * 0.25, sz * 0.35),
        ]
        spline.bezier_points.add(len(pts) - 1)
        for i, p in enumerate(pts):
            bp = spline.bezier_points[i]
            bp.co = p
            bp.handle_left_type = "AUTO"
            bp.handle_right_type = "AUTO"
        obj = bpy.data.objects.new(name, curve_data)
        obj.location = pos
        obj.data.materials.append(mat)
        _link_obj(obj, collection)
        return BuiltObjectArtifact(
            name=name,
            geometry_type=spec["geometryType"],
            builder_family="wire_or_tube",
            root_object=obj,
            all_objects=[obj],
            curves=[obj],
            primary_material=mat,
        )

    return build_stepped_cylinder(spec, collection, mat)


def build_studio_environment(
    spec: dict, collection: bpy.types.Collection, mat: bpy.types.Material
) -> BuiltObjectArtifact:
    name = spec["name"]
    pos = tuple(spec["positionMeters"])
    sx, sy, sz = [max(1.0, float(v)) for v in spec["dimensionsMeters"]]

    bm = bmesh.new()
    # Floor + curved back wall (cyclorama)
    rows = 12
    w_half = sx * 0.5
    prev_pair = None
    for i in range(rows + 1):
        t = i / rows
        if t <= 0.5:
            u = t / 0.5
            y = -sy * 0.4 + u * (sy * 0.4)
            z = 0.0
        else:
            u = (t - 0.5) / 0.5
            ang = u * (math.pi * 0.5)
            y = math.sin(ang) * (sy * 0.25)
            z = (1.0 - math.cos(ang)) * (sz * 0.5)
        v1 = bm.verts.new((-w_half, y, z))
        v2 = bm.verts.new((w_half, y, z))
        if prev_pair is not None:
            bm.faces.new((prev_pair[0], prev_pair[1], v2, v1))
        prev_pair = (v1, v2)

    # Extend top backdrop wall
    top_v1 = bm.verts.new((-w_half, sy * 0.25, sz * 0.9))
    top_v2 = bm.verts.new((w_half, sy * 0.25, sz * 0.9))
    bm.faces.new((prev_pair[0], prev_pair[1], top_v2, top_v1))
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)

    obj = _make_mesh_object(name, bm, (pos[0], pos[1], 0.0), mat, collection)
    return BuiltObjectArtifact(
        name=name,
        geometry_type=spec["geometryType"],
        builder_family="studio_environment",
        root_object=obj,
        all_objects=[obj],
        primary_material=mat,
    )


def build_sphere_cluster(
    spec: dict, collection: bpy.types.Collection, mat: bpy.types.Material
) -> BuiltObjectArtifact:
    name = spec["name"]
    pos = tuple(spec["positionMeters"])
    sx, sy, sz = [max(0.01, float(v)) for v in spec["dimensionsMeters"]]
    count = _extract_unit_count(spec["geometryType"], 1 if "small_uv_sphere" in spec["geometryType"].lower() else 16)
    rng = random.Random(hash(name) & 0xFFFFFFFF)

    if count == 1:
        bm = bmesh.new()
        bmesh.ops.create_uvsphere(bm, u_segments=24, v_segments=16, radius=max(sx, sy, sz) * 0.5)
        obj = _make_mesh_object(name, bm, pos, mat, collection)
        return BuiltObjectArtifact(
            name=name,
            geometry_type=spec["geometryType"],
            builder_family="sphere_cluster",
            root_object=obj,
            all_objects=[obj],
            primary_material=mat,
        )

    root = _create_empty_root(name, pos, collection)
    unit_r = min(0.022, max(0.007, min(sx, sy) * 0.075))
    bm = bmesh.new()
    bmesh.ops.create_uvsphere(bm, u_segments=16, v_segments=12, radius=unit_r)
    shared_mesh = bpy.data.meshes.new(f"{name}_UnitSphereMesh")
    bm.to_mesh(shared_mesh)
    bm.free()
    shared_mesh.materials.append(mat)
    for poly in shared_mesh.polygons:
        poly.use_smooth = True

    parts = [root]
    rx, ry, rz = sx * 0.45, sy * 0.45, sz * 0.45
    for i in range(count):
        ang = rng.uniform(0.0, math.tau)
        rad = math.sqrt(rng.uniform(0.08, 1.0))
        lx = math.cos(ang) * rx * rad
        ly = math.sin(ang) * ry * rad
        lz = rng.uniform(-rz, rz)
        inst = bpy.data.objects.new(f"{name}_{i + 1:02d}", shared_mesh)
        inst.location = (lx, ly, lz)
        inst.parent = root
        _link_obj(inst, collection)
        parts.append(inst)

    return BuiltObjectArtifact(
        name=name,
        geometry_type=spec["geometryType"],
        builder_family="sphere_cluster",
        root_object=root,
        all_objects=parts,
        primary_material=mat,
    )


def build_dumbbell_cluster(
    spec: dict, collection: bpy.types.Collection, mat: bpy.types.Material
) -> BuiltObjectArtifact:
    name = spec["name"]
    pos = tuple(spec["positionMeters"])
    sx, sy, sz = [max(0.02, float(v)) for v in spec["dimensionsMeters"]]
    count = _extract_unit_count(spec["geometryType"], 6)
    rng = random.Random((hash(name) + 17) & 0xFFFFFFFF)

    root = _create_empty_root(name, pos, collection)
    r_atom = 0.011
    bm = bmesh.new()
    bmesh.ops.create_uvsphere(bm, u_segments=14, v_segments=10, radius=r_atom)
    bmesh.ops.translate(bm, vec=(-r_atom * 0.85, 0, 0), verts=bm.verts)
    bm2 = bmesh.new()
    bmesh.ops.create_uvsphere(bm2, u_segments=14, v_segments=10, radius=r_atom)
    bmesh.ops.translate(bm2, vec=(r_atom * 0.85, 0, 0), verts=bm2.verts)
    tmp_mesh = bpy.data.meshes.new("_tmp_db")
    bm2.to_mesh(tmp_mesh)
    bm2.free()
    bm.from_mesh(tmp_mesh)
    bpy.data.meshes.remove(tmp_mesh)

    shared_mesh = bpy.data.meshes.new(f"{name}_DumbbellMesh")
    bm.to_mesh(shared_mesh)
    bm.free()
    shared_mesh.materials.append(mat)
    for poly in shared_mesh.polygons:
        poly.use_smooth = True

    parts = [root]
    for i in range(count):
        ang = rng.uniform(0.0, math.tau)
        rad = rng.uniform(0.15, 0.45)
        inst = bpy.data.objects.new(f"{name}_{i + 1:02d}", shared_mesh)
        inst.location = (
            math.cos(ang) * sx * rad,
            math.sin(ang) * sy * rad,
            rng.uniform(-sz * 0.42, sz * 0.42),
        )
        inst.rotation_euler = (
            rng.uniform(0, math.pi),
            rng.uniform(0, math.pi),
            rng.uniform(0, math.pi),
        )
        inst.parent = root
        _link_obj(inst, collection)
        parts.append(inst)

    return BuiltObjectArtifact(
        name=name,
        geometry_type=spec["geometryType"],
        builder_family="dumbbell_cluster",
        root_object=root,
        all_objects=parts,
        primary_material=mat,
    )


def build_atom_with_shell(
    spec: dict, collection: bpy.types.Collection, mat: bpy.types.Material
) -> BuiltObjectArtifact:
    name = spec["name"]
    pos = tuple(spec["positionMeters"])
    sx, sy, sz = [max(0.01, float(v)) for v in spec["dimensionsMeters"]]
    r = max(sx, sy, sz) * 0.5

    bm = bmesh.new()
    bmesh.ops.create_uvsphere(bm, u_segments=28, v_segments=18, radius=r * 0.62)
    core = _make_mesh_object(name, bm, pos, mat, collection)

    shell_mat = create_material(f"{name}_ShellMat", "glowing cyan orbital emissionStrength=2.2 emissionColor=#6ce0ff")
    bpy.ops.mesh.primitive_torus_add(
        major_radius=r * 1.15,
        minor_radius=max(0.002, r * 0.07),
        major_segments=36,
        minor_segments=12,
        location=(0, 0, 0),
    )
    ring = bpy.context.active_object
    ring.name = f"{name}_ElectronShell"
    for col in list(ring.users_collection):
        col.objects.unlink(ring)
    _link_obj(ring, collection)
    ring.data.materials.append(shell_mat)
    ring.rotation_euler = (math.radians(65), math.radians(20), 0)
    ring.parent = core

    return BuiltObjectArtifact(
        name=name,
        geometry_type=spec["geometryType"],
        builder_family="atom_with_shell",
        root_object=core,
        all_objects=[core, ring],
        sub_parts={"shell": ring},
        primary_material=mat,
    )


def build_particle_with_trail(
    spec: dict, collection: bpy.types.Collection, mat: bpy.types.Material
) -> BuiltObjectArtifact:
    name = spec["name"]
    pos = tuple(spec["positionMeters"])
    sx, sy, sz = [max(0.01, float(v)) for v in spec["dimensionsMeters"]]
    head_r = min(sx, sy) * 0.5

    bm = bmesh.new()
    bmesh.ops.create_icosphere(bm, subdivisions=2, radius=head_r)
    head = _make_mesh_object(name, bm, pos, mat, collection)

    curve_data = bpy.data.curves.new(f"{name}_TrailCurve", type="CURVE")
    curve_data.dimensions = "3D"
    curve_data.bevel_depth = head_r * 0.45
    curve_data.bevel_resolution = 4
    spline = curve_data.splines.new("BEZIER")
    spline.bezier_points.add(2)
    pts = [(0.0, 0.0, 0.0), (-0.01, 0.0, sz * 0.45), (-0.02, 0.0, sz)]
    radii = [1.0, 0.55, 0.05]
    for i, (pt, rad) in enumerate(zip(pts, radii)):
        bp = spline.bezier_points[i]
        bp.co = pt
        bp.radius = rad
        bp.handle_left_type = "AUTO"
        bp.handle_right_type = "AUTO"

    trail = bpy.data.objects.new(f"{name}_Trail", curve_data)
    trail.data.materials.append(mat)
    trail.parent = head
    _link_obj(trail, collection)

    return BuiltObjectArtifact(
        name=name,
        geometry_type=spec["geometryType"],
        builder_family="particle_with_trail",
        root_object=head,
        all_objects=[head, trail],
        curves=[trail],
        primary_material=mat,
    )


def build_extruded_text_label(
    spec: dict, collection: bpy.types.Collection, mat: bpy.types.Material
) -> BuiltObjectArtifact:
    name = spec["name"]
    pos = tuple(spec["positionMeters"])
    sx, sy, sz = [max(0.01, float(v)) for v in spec["dimensionsMeters"]]
    label_text = _extract_quoted_text(spec.get("materialAppearance", ""), name)

    root = _create_empty_root(name, pos, collection)
    parts = [root]

    # Slate backing plate
    plate_mat = create_material(f"{name}_PlateMat", "dark translucent slate metallic=0.1 roughness=0.4 baseColor=#141922 alpha=0.88")
    bm = bmesh.new()
    bmesh.ops.create_cube(bm, size=1.0)
    bmesh.ops.scale(bm, vec=(sx, max(0.008, sy * 0.5), sz), verts=bm.verts)
    plate = _make_mesh_object(f"{name}_Plate", bm, (0, 0, 0), plate_mat, collection, smooth=False)
    plate.parent = root
    parts.append(plate)

    # Extruded 3D text facing -Y camera
    txt_data = bpy.data.curves.new(name=f"{name}_TextCurve", type="FONT")
    txt_data.body = label_text
    txt_data.align_x = "CENTER"
    txt_data.align_y = "CENTER"
    txt_data.extrude = 0.004
    txt_data.size = min(sz * 0.65, sx / max(4, len(label_text)) * 1.45)
    txt_obj = bpy.data.objects.new(f"{name}_Text", txt_data)
    txt_obj.location = (0.0, -max(0.008, sy * 0.35), 0.0)
    txt_obj.rotation_euler = (math.radians(90), 0.0, 0.0)
    txt_obj.data.materials.append(mat)
    txt_obj.parent = root
    _link_obj(txt_obj, collection)
    parts.append(txt_obj)

    curves: List[bpy.types.Object] = []
    if "leader" in spec["geometryType"].lower():
        cdata = bpy.data.curves.new(f"{name}_Leader", type="CURVE")
        cdata.dimensions = "3D"
        cdata.bevel_depth = 0.003
        spline = cdata.splines.new("BEZIER")
        spline.bezier_points.add(1)
        spline.bezier_points[0].co = (-sx * 0.5, 0.0, 0.0)
        spline.bezier_points[1].co = (-sx * 1.05, 0.06, 0.04)
        for bp in spline.bezier_points:
            bp.handle_left_type = "AUTO"
            bp.handle_right_type = "AUTO"
        leader = bpy.data.objects.new(f"{name}_LeaderLine", cdata)
        leader.data.materials.append(mat)
        leader.parent = root
        _link_obj(leader, collection)
        parts.append(leader)
        curves.append(leader)

    return BuiltObjectArtifact(
        name=name,
        geometry_type=spec["geometryType"],
        builder_family="extruded_text_label",
        root_object=root,
        all_objects=parts,
        sub_parts={"text": txt_obj, "plate": plate},
        curves=curves,
        primary_material=mat,
    )


def build_expanding_torus_ring(
    spec: dict, collection: bpy.types.Collection, mat: bpy.types.Material
) -> BuiltObjectArtifact:
    name = spec["name"]
    pos = tuple(spec["positionMeters"])
    sx, sy, sz = [max(0.004, float(v)) for v in spec["dimensionsMeters"]]
    count = _extract_unit_count(spec["geometryType"], 1)
    is_concentric = count > 1 or "concentric" in spec["geometryType"].lower()

    if not is_concentric:
        major_r = max(sx, sy) * 0.5
        minor_r = max(0.002, min(sz * 0.5, major_r * 0.2))
        bpy.ops.mesh.primitive_torus_add(
            major_radius=major_r,
            minor_radius=minor_r,
            major_segments=48,
            minor_segments=14,
            location=pos,
        )
        ring = bpy.context.active_object
        ring.name = name
        for col in list(ring.users_collection):
            col.objects.unlink(ring)
        _link_obj(ring, collection)
        ring.data.materials.append(mat)
        return BuiltObjectArtifact(
            name=name,
            geometry_type=spec["geometryType"],
            builder_family="expanding_torus_ring",
            root_object=ring,
            all_objects=[ring],
            primary_material=mat,
        )

    root = _create_empty_root(name, pos, collection)
    parts = [root]
    base_r = max(sx, sz) * 0.45
    for i in range(count):
        bpy.ops.mesh.primitive_torus_add(
            major_radius=base_r * (1.0 + i * 0.38),
            minor_radius=0.004,
            major_segments=48,
            minor_segments=12,
            location=(0.0, -i * 0.03, 0.0),
            rotation=(math.radians(90), 0.0, 0.0),
        )
        ring = bpy.context.active_object
        ring.name = f"{name}_{i + 1:02d}"
        for col in list(ring.users_collection):
            col.objects.unlink(ring)
        _link_obj(ring, collection)
        ring.data.materials.append(mat)
        ring.parent = root
        parts.append(ring)

    return BuiltObjectArtifact(
        name=name,
        geometry_type=spec["geometryType"],
        builder_family="expanding_torus_ring",
        root_object=root,
        all_objects=parts,
        primary_material=mat,
    )


def build_radial_arrows(
    spec: dict, collection: bpy.types.Collection, mat: bpy.types.Material
) -> BuiltObjectArtifact:
    name = spec["name"]
    pos = tuple(spec["positionMeters"])
    sx, sy, sz = [max(0.05, float(v)) for v in spec["dimensionsMeters"]]
    root = _create_empty_root(name, pos, collection)
    parts = [root]

    # Build shared arrow cone pointing along +X (then rotated inward toward axis)
    bm = bmesh.new()
    bmesh.ops.create_cone(
        bm, cap_ends=True, cap_tris=False, segments=12,
        radius1=0.004, radius2=0.004, depth=0.075,
    )
    bmesh.ops.rotate(bm, cent=(0, 0, 0), matrix=math.radians(90) and __import__("mathutils").Matrix.Rotation(math.radians(90), 3, "Y"), verts=bm.verts)
    bm_tip = bmesh.new()
    bmesh.ops.create_cone(
        bm_tip, cap_ends=True, cap_tris=False, segments=12,
        radius1=0.011, radius2=0.0005, depth=0.025,
    )
    bmesh.ops.rotate(bm_tip, cent=(0, 0, 0), matrix=__import__("mathutils").Matrix.Rotation(math.radians(90), 3, "Y"), verts=bm_tip.verts)
    bmesh.ops.translate(bm_tip, vec=(0.045, 0, 0), verts=bm_tip.verts)
    tmp_mesh = bpy.data.meshes.new("_tmp_arrow_tip")
    bm_tip.to_mesh(tmp_mesh)
    bm_tip.free()
    bm.from_mesh(tmp_mesh)
    bpy.data.meshes.remove(tmp_mesh)

    arrow_mesh = bpy.data.meshes.new(f"{name}_ArrowMesh")
    bm.to_mesh(arrow_mesh)
    bm.free()
    arrow_mesh.materials.append(mat)

    rings_z = [-sz * 0.35, 0.0, sz * 0.35]
    radial_tiers = [max(sx, sy) * 0.16, max(sx, sy) * 0.34]
    idx = 0
    for rz in rings_z:
        for rr in radial_tiers:
            for k in range(6):
                idx += 1
                ang = (k / 6.0) * math.tau
                aobj = bpy.data.objects.new(f"{name}_{idx:02d}", arrow_mesh)
                aobj.location = (math.cos(ang) * rr, math.sin(ang) * rr, rz)
                # Point inward toward Z axis
                aobj.rotation_euler = (0.0, 0.0, ang + math.pi)
                aobj.parent = root
                _link_obj(aobj, collection)
                parts.append(aobj)

    return BuiltObjectArtifact(
        name=name,
        geometry_type=spec["geometryType"],
        builder_family="radial_arrows",
        root_object=root,
        all_objects=parts,
        primary_material=mat,
    )


def build_beam_array(
    spec: dict, collection: bpy.types.Collection, mat: bpy.types.Material
) -> BuiltObjectArtifact:
    name = spec["name"]
    pos = tuple(spec["positionMeters"])
    sx, sy, sz = [max(0.02, float(v)) for v in spec["dimensionsMeters"]]
    count = _extract_unit_count(spec["geometryType"], 16)
    rng = random.Random((hash(name) + 33) & 0xFFFFFFFF)

    root = _create_empty_root(name, pos, collection)
    parts = [root]
    curves: List[bpy.types.Object] = []

    for i in range(count):
        ang = (i / count) * math.tau
        r = rng.uniform(0.015, max(sx, sy) * 0.45)
        x = math.cos(ang) * r
        y = math.sin(ang) * r
        z_start = rng.uniform(0.15, 0.3)
        z_end = sz * 0.48 if i % 2 == 0 else -sz * 0.48

        cdata = bpy.data.curves.new(f"{name}_Ray_{i + 1:02d}", type="CURVE")
        cdata.dimensions = "3D"
        cdata.bevel_depth = 0.0028
        cdata.bevel_resolution = 3
        spline = cdata.splines.new("BEZIER")
        spline.bezier_points.add(1)
        spline.bezier_points[0].co = (x * 0.4, y * 0.4, z_start)
        spline.bezier_points[1].co = (x, y, z_end)
        for bp in spline.bezier_points:
            bp.handle_left_type = "AUTO"
            bp.handle_right_type = "AUTO"

        ray_obj = bpy.data.objects.new(f"{name}_Ray_{i + 1:02d}", cdata)
        ray_obj.data.materials.append(mat)
        ray_obj.parent = root
        _link_obj(ray_obj, collection)
        parts.append(ray_obj)
        curves.append(ray_obj)

    return BuiltObjectArtifact(
        name=name,
        geometry_type=spec["geometryType"],
        builder_family="beam_array",
        root_object=root,
        all_objects=parts,
        curves=curves,
        primary_material=mat,
    )


def build_branching_structure(
    spec: dict, collection: bpy.types.Collection, mat: bpy.types.Material
) -> BuiltObjectArtifact:
    name = spec["name"]
    pos = tuple(spec["positionMeters"])
    sx, sy, sz = [max(0.02, float(v)) for v in spec["dimensionsMeters"]]
    rng = random.Random((hash(name) + 91) & 0xFFFFFFFF)

    root = _create_empty_root(name, pos, collection)
    parts = [root]
    curves: List[bpy.types.Object] = []

    branch_count = 18 if "full_wire" in name.lower() or "sheath" in spec["geometryType"].lower() else 10
    for i in range(branch_count):
        z0 = rng.uniform(-sz * 0.45, sz * 0.45)
        ang = rng.uniform(0.0, math.tau)
        r_outer = max(sx, sy) * rng.uniform(0.35, 0.5)

        cdata = bpy.data.curves.new(f"{name}_Branch_{i + 1:02d}", type="CURVE")
        cdata.dimensions = "3D"
        cdata.bevel_depth = 0.0025
        cdata.bevel_resolution = 3
        spline = cdata.splines.new("BEZIER")
        spline.bezier_points.add(2)
        spline.bezier_points[0].co = (math.cos(ang) * r_outer, math.sin(ang) * r_outer, z0)
        spline.bezier_points[1].co = (
            math.cos(ang + 0.6) * r_outer * 0.45,
            math.sin(ang + 0.6) * r_outer * 0.45,
            z0 + rng.uniform(-0.04, 0.04),
        )
        spline.bezier_points[2].co = (
            math.cos(ang + 1.1) * 0.008,
            math.sin(ang + 1.1) * 0.008,
            z0 + rng.uniform(-0.02, 0.02),
        )
        for bp in spline.bezier_points:
            bp.handle_left_type = "AUTO"
            bp.handle_right_type = "AUTO"

        bobj = bpy.data.objects.new(f"{name}_Branch_{i + 1:02d}", cdata)
        bobj.data.materials.append(mat)
        bobj.parent = root
        _link_obj(bobj, collection)
        parts.append(bobj)
        curves.append(bobj)

    # Add cascading electron particles along branches
    bm = bmesh.new()
    bmesh.ops.create_uvsphere(bm, u_segments=12, v_segments=8, radius=0.007)
    pmesh = bpy.data.meshes.new(f"{name}_ParticleMesh")
    bm.to_mesh(pmesh)
    bm.free()
    pmesh.materials.append(mat)

    for j in range(12):
        ang = (j / 12.0) * math.tau
        r = max(sx, sy) * rng.uniform(0.12, 0.4)
        pobj = bpy.data.objects.new(f"{name}_Particle_{j + 1:02d}", pmesh)
        pobj.location = (math.cos(ang) * r, math.sin(ang) * r, rng.uniform(-sz * 0.42, sz * 0.42))
        pobj.parent = root
        _link_obj(pobj, collection)
        parts.append(pobj)

    return BuiltObjectArtifact(
        name=name,
        geometry_type=spec["geometryType"],
        builder_family="branching_structure",
        root_object=root,
        all_objects=parts,
        curves=curves,
        primary_material=mat,
    )


def build_analog_gauge(
    spec: dict, collection: bpy.types.Collection, mat: bpy.types.Material
) -> BuiltObjectArtifact:
    name = spec["name"]
    pos = tuple(spec["positionMeters"])
    sx, sy, sz = [max(0.04, float(v)) for v in spec["dimensionsMeters"]]
    radius = max(sx, sz) * 0.5
    depth = max(0.03, sy)

    root = _create_empty_root(name, pos, collection)
    parts = [root]

    # Housing cylinder rotated to face -Y camera
    bm_bez = bmesh.new()
    bmesh.ops.create_cone(
        bm_bez, cap_ends=True, cap_tris=False, segments=48,
        radius1=radius, radius2=radius, depth=depth,
    )
    bezel = _make_mesh_object(f"{name}_Bezel", bm_bez, (0, 0, 0), mat, collection)
    bezel.rotation_euler = (math.radians(90), 0, 0)
    bezel.parent = root
    parts.append(bezel)

    # Dark dial face recessed slightly on -Y front
    face_mat = create_material(f"{name}_FaceMat", "matte dark dial face roughness=0.6 baseColor=#161b22")
    bm_face = bmesh.new()
    bmesh.ops.create_cone(
        bm_face, cap_ends=True, cap_tris=False, segments=48,
        radius1=radius * 0.88, radius2=radius * 0.88, depth=0.01,
    )
    face = _make_mesh_object(f"{name}_DialFace", bm_face, (0, -depth * 0.51, 0), face_mat, collection)
    face.rotation_euler = (math.radians(90), 0, 0)
    face.parent = root
    parts.append(face)

    # Pivoting needle around Y axis (visible on XZ plane from -Y camera)
    needle_mat = create_material(f"{name}_NeedleMat", "bright orange-red needle baseColor=#ff4d2e emissionColor=#ff4d2e emissionStrength=1.4")
    bm_n = bmesh.new()
    bmesh.ops.create_cube(bm_n, size=1.0)
    bmesh.ops.scale(bm_n, vec=(0.012, 0.01, radius * 0.72), verts=bm_n.verts)
    bmesh.ops.translate(bm_n, vec=(0.0, 0.0, radius * 0.3), verts=bm_n.verts)
    needle = _make_mesh_object(f"{name}_Needle", bm_n, (0, -depth * 0.55, 0), needle_mat, collection, smooth=False)
    needle.rotation_euler = (0.0, math.radians(-30), 0.0)
    needle.parent = root
    parts.append(needle)

    return BuiltObjectArtifact(
        name=name,
        geometry_type=spec["geometryType"],
        builder_family="analog_gauge",
        root_object=root,
        all_objects=parts,
        sub_parts={"needle": needle, "face": face, "bezel": bezel},
        primary_material=mat,
    )


def build_speaker_cone(
    spec: dict, collection: bpy.types.Collection, mat: bpy.types.Material
) -> BuiltObjectArtifact:
    name = spec["name"]
    pos = tuple(spec["positionMeters"])
    sx, sy, sz = [max(0.04, float(v)) for v in spec["dimensionsMeters"]]
    radius = max(sx, sz) * 0.5
    depth = max(0.03, sy)

    root = _create_empty_root(name, pos, collection)
    parts = [root]

    # Outer brushed steel grille ring
    ring_mat = create_material(f"{name}_GrilleMat", "brushed steel metallic=0.85 roughness=0.25 baseColor=#9aa4b0")
    bpy.ops.mesh.primitive_torus_add(
        major_radius=radius * 0.94,
        minor_radius=max(0.008, radius * 0.08),
        major_segments=48,
        minor_segments=16,
        location=(0, -depth * 0.45, 0),
        rotation=(math.radians(90), 0, 0),
    )
    grille = bpy.context.active_object
    grille.name = f"{name}_GrilleRing"
    for col in list(grille.users_collection):
        col.objects.unlink(grille)
    _link_obj(grille, collection)
    grille.data.materials.append(ring_mat)
    grille.parent = root
    parts.append(grille)

    # Conical diaphragm facing -Y camera
    bm_cone = bmesh.new()
    bmesh.ops.create_cone(
        bm_cone, cap_ends=True, cap_tris=False, segments=48,
        radius1=radius * 0.88, radius2=radius * 0.22, depth=depth * 0.75,
    )
    diaphragm = _make_mesh_object(f"{name}_Diaphragm", bm_cone, (0, 0, 0), mat, collection)
    diaphragm.rotation_euler = (math.radians(-90), 0, 0)
    diaphragm.parent = root
    parts.append(diaphragm)

    return BuiltObjectArtifact(
        name=name,
        geometry_type=spec["geometryType"],
        builder_family="speaker_cone",
        root_object=root,
        all_objects=parts,
        sub_parts={"diaphragm": diaphragm, "grille": grille},
        primary_material=mat,
    )


def build_mechanical_gear_assembly(
    spec: dict, collection: bpy.types.Collection, mat: bpy.types.Material
) -> BuiltObjectArtifact:
    name = spec["name"]
    pos = tuple(spec["positionMeters"])
    sx, sy, sz = [max(0.02, float(v)) for v in spec["dimensionsMeters"]]
    radius = max(sx, sy) * 0.5
    teeth = 16

    bm = bmesh.new()
    bmesh.ops.create_cone(
        bm, cap_ends=True, cap_tris=False, segments=teeth * 2,
        radius1=radius * 0.82, radius2=radius * 0.82, depth=sz,
    )
    gear = _make_mesh_object(name, bm, pos, mat, collection)
    parts = [gear]

    for t in range(teeth):
        ang = (t / teeth) * math.tau
        bm_t = bmesh.new()
        bmesh.ops.create_cube(bm_t, size=1.0)
        bmesh.ops.scale(bm_t, vec=(radius * 0.22, radius * 0.14, sz * 0.92), verts=bm_t.verts)
        tooth = _make_mesh_object(f"{name}_Tooth_{t + 1:02d}", bm_t, (math.cos(ang) * radius * 0.88, math.sin(ang) * radius * 0.88, 0), mat, collection, smooth=False)
        tooth.rotation_euler = (0, 0, ang)
        tooth.parent = gear
        parts.append(tooth)

    return BuiltObjectArtifact(
        name=name,
        geometry_type=spec["geometryType"],
        builder_family="mechanical_gear_assembly",
        root_object=gear,
        all_objects=parts,
        primary_material=mat,
    )


# ---------------------------------------------------------------------------
# Registry & Resolver
# ---------------------------------------------------------------------------

BuilderFn = Callable[[dict, bpy.types.Collection, bpy.types.Material], BuiltObjectArtifact]

GEOMETRY_FAMILY_BUILDERS: Dict[str, BuilderFn] = {
    "beveled_box": build_beveled_box,
    "hollow_cylinder_cutaway": build_hollow_cylinder_cutaway,
    "disc_membrane": build_disc_membrane,
    "stepped_cylinder": build_stepped_cylinder,
    "wire_or_tube": build_wire_or_tube,
    "studio_environment": build_studio_environment,
    "sphere_cluster": build_sphere_cluster,
    "dumbbell_cluster": build_dumbbell_cluster,
    "atom_with_shell": build_atom_with_shell,
    "particle_with_trail": build_particle_with_trail,
    "extruded_text_label": build_extruded_text_label,
    "expanding_torus_ring": build_expanding_torus_ring,
    "radial_arrows": build_radial_arrows,
    "beam_array": build_beam_array,
    "branching_structure": build_branching_structure,
    "analog_gauge": build_analog_gauge,
    "speaker_cone": build_speaker_cone,
    "mechanical_gear_assembly": build_mechanical_gear_assembly,
}


def resolve_geometry_family(geometry_type: str) -> Optional[str]:
    """Match a geometryType string to a registered procedural builder family, or None."""
    g = (geometry_type or "").strip().lower()
    if not g:
        return None

    if g in GEOMETRY_FAMILY_BUILDERS:
        return g

    # Order matters: more specific composite geometry patterns first
    rules = [
        ("hollow_cylinder_cutaway", ["boolean_wedge", "boolean_sliced", "sliced_", "cutaway", "hollow_cylind", "tub", "drum", "tumbler", "glass"]),
        ("particle_with_trail", ["bezier_trail", "motion_trail", "particle_trail"]),
        ("atom_with_shell", ["electron_shell", "orbital", "atom"]),
        ("dumbbell_cluster", ["dumbbell", "diatomic", "molecule"]),
        ("expanding_torus_ring", ["torus", "shock_ring", "wave_ring", "annulus", "ring"]),
        ("radial_arrows", ["radial_arrow", "field_cone", "vector_array", "arrow", "vector"]),
        ("beam_array", ["beam_array", "photon_ray", "laser_array"]),
        ("branching_structure", ["branching", "avalanche_tree", "dendrite", "lightning"]),
        ("analog_gauge", ["dial_housing", "pivoting_needle", "gauge", "meter"]),
        ("speaker_cone", ["diaphragm", "speaker", "cone_and_grill"]),
        ("extruded_text_label", ["3d_text", "text_panel", "callout", "extruded_text"]),
        ("studio_environment", ["cyclorama", "studio_backdrop", "studio_environment"]),
        ("mechanical_gear_assembly", ["gear", "ratchet", "cam_assembly"]),
        ("beveled_box", ["beveled_box", "box_and_handle", "housing", "chassis", "panel", "wall", "enclosure", "cabinet", "box", "block", "slab", "frame", "plate", "lid"]),
        ("disc_membrane", ["disc_membrane", "disc", "retainer_ring", "window_cap"]),
        ("wire_or_tube", ["bezier_tube", "wire", "busbar", "conductor", "tube", "spring", "strut", "damper", "pipe", "cable", "hose", "coil"]),
        ("stepped_cylinder", ["stepped_cylinder", "cylinder", "cylindrical", "collar", "shaft", "rod", "stage", "chuck", "bolt", "screw", "pin", "piston", "nozzle", "valve", "barrel"]),
        ("sphere_cluster", ["uv_sphere", "icosphere", "sphere_array", "sphere_cloud", "sphere_cluster", "sphere_mesh", "cluster", "clump", "cloth", "laundry", "droplet", "bead"]),
        ("mechanical_gear_assembly", ["rig", "assembly"]),
    ]

    for family, keywords in rules:
        if any(kw in g for kw in keywords):
            return family

    return None


def build_object_from_spec(
    spec: dict,
    collection: bpy.types.Collection,
) -> BuiltObjectArtifact:
    """Instantiate real Blender 3D geometry from an object specification."""
    geom_type = str(spec.get("geometryType", ""))
    family = resolve_geometry_family(geom_type)
    if family is None or family not in GEOMETRY_FAMILY_BUILDERS:
        raise UnsupportedGeometryError(
            f"Unsupported geometryType '{geom_type}' for object '{spec.get('name', '?')}'. "
            "No silent primitive fallback was substituted."
        )

    mat = create_material(
        name=f"{spec['name']}_Mat",
        description=str(spec.get("materialAppearance", "")),
    )
    return GEOMETRY_FAMILY_BUILDERS[family](spec, collection, mat)
