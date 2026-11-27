"""Cross-platform Blender 5.3 Environment Director builder.

Constructs complete multi-layered 3D environments (world shader dome/HDRI,
procedural architecture/laboratory/chamber/microscopic/space geometry,
subject-aware camera-aligned depth layers, and 3-point + environmental lighting)
for 9:16 YouTube Shorts without accidental black voids.
"""

from __future__ import annotations

import math
import os
from typing import Dict, List, Optional, Tuple

import bpy
from mathutils import Matrix, Vector

from .materials import hex_to_rgba
from .timeline import SceneTiming


def _ensure_collection(name: str, parent: Optional[bpy.types.Collection] = None) -> bpy.types.Collection:
    col = bpy.data.collections.get(name)
    if col is None:
        col = bpy.data.collections.new(name)
        target_parent = parent if parent is not None else bpy.context.scene.collection
        target_parent.children.link(col)
    return col


def _make_material(
    name: str,
    color_hex: str,
    roughness: float = 0.45,
    metallic: float = 0.15,
    emissive_hex: Optional[str] = None,
    emissive_strength: float = 0.0,
) -> bpy.types.Material:
    mat = bpy.data.materials.new(name=name)
    mat.use_nodes = True
    nt = mat.node_tree
    bsdf = nt.nodes.get("Principled BSDF")
    if bsdf is not None:
        rgba = hex_to_rgba(color_hex)
        bsdf.inputs["Base Color"].default_value = rgba
        bsdf.inputs["Roughness"].default_value = max(0.05, min(1.0, float(roughness)))
        bsdf.inputs["Metallic"].default_value = max(0.0, min(1.0, float(metallic)))
        if emissive_hex and emissive_strength > 0.0:
            em_rgba = hex_to_rgba(emissive_hex)
            if "Emission Color" in bsdf.inputs:
                bsdf.inputs["Emission Color"].default_value = em_rgba
            if "Emission Strength" in bsdf.inputs:
                bsdf.inputs["Emission Strength"].default_value = float(emissive_strength)
    return mat


def _lift_linear_color(rgba: Tuple[float, float, float, float], min_floor: float) -> Tuple[float, float, float, float]:
    """Prevent dark sRGB hex colors from collapsing to near-zero black in linear space."""
    r, g, b, a = rgba
    lum = 0.2126 * r + 0.7152 * g + 0.0722 * b
    if lum < min_floor:
        scale = min_floor / max(lum, 1e-4)
        r = min(0.85, max(r * scale, min_floor * 0.7))
        g = min(0.85, max(g * scale, min_floor * 0.85))
        b = min(0.95, max(b * scale, min_floor * 1.1))
    return (r, g, b, a)


def setup_environment_world(
    environment_blueprint: Optional[dict] = None,
    style_bible: Optional[dict] = None,
    primary_shot_env: Optional[dict] = None,
) -> dict:
    """Configure a real Blender World node graph (gradient dome and/or HDRI) and film transparency.

    Never leaves the World background at pure black unless explicitly requested as a transparent render.
    """
    scene = bpy.context.scene
    if scene.world is None:
        scene.world = bpy.data.worlds.new("ShortsEnvironmentWorld")
    world = scene.world
    world.use_nodes = True
    nt = world.node_tree
    nt.nodes.clear()

    shot = primary_shot_env
    if shot is None and isinstance(environment_blueprint, dict):
        shots = environment_blueprint.get("shots") or []
        if shots and isinstance(shots[0], dict):
            shot = shots[0]

    ws = (shot or {}).get("worldShader") or {}
    intentional_dark = bool((shot or {}).get("intentionalDarkScene", False))
    transparent_bg = bool((shot or {}).get("transparentBackground", False))

    # Explicit film transparency control: ONLY transparent when intentionally requested
    scene.render.film_transparent = transparent_bg
    scene.render.image_settings.color_mode = "RGBA" if transparent_bg else "RGB"

    zenith_hex = str(ws.get("zenithHex") or "#1c2d45")
    horizon_hex = str(ws.get("horizonHex") or "#304a6e")
    nadir_hex = str(ws.get("nadirHex") or "#152030")
    strength = float(ws.get("strength") or 1.25)
    hdri_path = ws.get("hdriPath")

    # Calibrate linear luminance floor so even dark technical/space scenes have rich visible depth
    min_floor = 0.025 if intentional_dark else 0.055
    zenith_rgba = _lift_linear_color(hex_to_rgba(zenith_hex), min_floor * 0.9)
    horizon_rgba = _lift_linear_color(hex_to_rgba(horizon_hex), min_floor * 1.45)
    nadir_rgba = _lift_linear_color(hex_to_rgba(nadir_hex), min_floor * 0.75)

    out_node = nt.nodes.new("ShaderNodeOutputWorld")
    out_node.location = (620, 0)

    tex_coord = nt.nodes.new("ShaderNodeTexCoord")
    tex_coord.location = (-600, 0)

    sep_xyz = nt.nodes.new("ShaderNodeSeparateXYZ")
    sep_xyz.location = (-380, 80)
    nt.links.new(tex_coord.outputs["Generated"], sep_xyz.inputs["Vector"])

    ramp = nt.nodes.new("ShaderNodeValToRGB")
    ramp.location = (-160, 120)
    ramp.color_ramp.interpolation = "B_SPLINE"
    e0 = ramp.color_ramp.elements[0]
    e0.position = 0.0
    e0.color = nadir_rgba
    e1 = ramp.color_ramp.elements[1]
    e1.position = 0.52
    e1.color = horizon_rgba
    e2 = ramp.color_ramp.elements.new(1.0)
    e2.color = zenith_rgba
    nt.links.new(sep_xyz.outputs["Z"], ramp.inputs["Fac"])

    bg_gradient = nt.nodes.new("ShaderNodeBackground")
    bg_gradient.name = "Background"
    bg_gradient.location = (180, 120)
    bg_gradient.inputs["Strength"].default_value = max(0.55, min(2.5, strength))
    nt.links.new(ramp.outputs["Color"], bg_gradient.inputs["Color"])

    hdri_loaded = False
    if isinstance(hdri_path, str) and hdri_path.strip() and os.path.isfile(hdri_path.strip()):
        try:
            env_tex = nt.nodes.new("ShaderNodeTexEnvironment")
            env_tex.location = (-160, -160)
            env_tex.image = bpy.data.images.load(hdri_path.strip(), check_existing=True)
            nt.links.new(tex_coord.outputs["Generated"], env_tex.inputs["Vector"])

            bg_hdri = nt.nodes.new("ShaderNodeBackground")
            bg_hdri.name = "HDRIBackground"
            bg_hdri.location = (180, -160)
            bg_hdri.inputs["Strength"].default_value = max(0.4, min(2.0, strength))
            nt.links.new(env_tex.outputs["Color"], bg_hdri.inputs["Color"])

            light_path = nt.nodes.new("ShaderNodeLightPath")
            light_path.location = (180, 320)

            mix_shader = nt.nodes.new("ShaderNodeMixShader")
            mix_shader.location = (420, 40)
            nt.links.new(light_path.outputs["Is Camera Ray"], mix_shader.inputs["Fac"])
            nt.links.new(bg_hdri.outputs["Background"], mix_shader.inputs[1])
            nt.links.new(bg_gradient.outputs["Background"], mix_shader.inputs[2])
            nt.links.new(mix_shader.outputs["Shader"], out_node.inputs["Surface"])
            hdri_loaded = True
        except Exception:
            hdri_loaded = False

    if not hdri_loaded:
        nt.links.new(bg_gradient.outputs["Background"], out_node.inputs["Surface"])

    # Exposure / contrast look from style_bible or environment styleParams
    if isinstance(style_bible, dict):
        ce = style_bible.get("contrastAndExposure") or {}
        exposure = ce.get("exposure")
        if isinstance(exposure, (int, float)):
            try:
                scene.view_settings.exposure = max(-1.5, min(1.5, float(exposure)))
            except Exception:
                pass

    return {
        "worldName": world.name,
        "mode": "hdri+gradient_dome" if hdri_loaded else str(ws.get("mode") or "gradient_dome"),
        "hdriLoaded": hdri_loaded,
        "filmTransparent": transparent_bg,
        "strength": bg_gradient.inputs["Strength"].default_value,
        "zenithHex": zenith_hex,
        "horizonHex": horizon_hex,
        "nadirHex": nadir_hex,
    }


def _compute_camera_basis(
    cam_pos: Tuple[float, float, float],
    look_at: Tuple[float, float, float],
) -> Tuple[Vector, Vector, Vector, Vector, float]:
    """Compute orthonormal basis (right, forward, up) aligned from camera toward subject."""
    c = Vector(cam_pos)
    t = Vector(look_at)
    forward = t - c
    dist = forward.length
    if dist < 1e-3:
        forward = Vector((0.0, 1.0, 0.0))
        dist = 2.5
    else:
        forward.normalize()

    world_up = Vector((0.0, 0.0, 1.0))
    right = forward.cross(world_up)
    if right.length < 1e-3:
        right = Vector((1.0, 0.0, 0.0))
    else:
        right.normalize()
    up = right.cross(forward).normalized()
    return t, right, forward, up, dist


def _place_in_basis(
    origin: Vector,
    right: Vector,
    forward: Vector,
    up: Vector,
    local_xyz: Tuple[float, float, float],
) -> Vector:
    return origin + right * local_xyz[0] + forward * local_xyz[1] + up * local_xyz[2]


def _align_object_to_basis(
    obj: bpy.types.Object,
    right: Vector,
    forward: Vector,
    up: Vector,
    location: Vector,
) -> None:
    rot_mat = Matrix((right, forward, up)).transposed().to_4x4()
    obj.matrix_world = Matrix.Translation(location) @ rot_mat


def _create_box(
    name: str,
    size_xyz: Tuple[float, float, float],
    location: Vector,
    right: Vector,
    forward: Vector,
    up: Vector,
    mat: bpy.types.Material,
    col: bpy.types.Collection,
) -> bpy.types.Object:
    bpy.ops.mesh.primitive_cube_add(size=1.0, location=(0.0, 0.0, 0.0))
    obj = bpy.context.active_object
    obj.name = name
    obj.scale = size_xyz
    _align_object_to_basis(obj, right, forward, up, location)
    obj.data.materials.append(mat)
    for c in list(obj.users_collection):
        c.objects.unlink(obj)
    col.objects.link(obj)
    return obj


def _create_cylinder(
    name: str,
    radius: float,
    depth: float,
    location: Vector,
    right: Vector,
    forward: Vector,
    up: Vector,
    mat: bpy.types.Material,
    col: bpy.types.Collection,
    vertices: int = 24,
) -> bpy.types.Object:
    bpy.ops.mesh.primitive_cylinder_add(vertices=vertices, radius=radius, depth=depth, location=(0.0, 0.0, 0.0))
    obj = bpy.context.active_object
    obj.name = name
    _align_object_to_basis(obj, right, forward, up, location)
    obj.data.materials.append(mat)
    for c in list(obj.users_collection):
        c.objects.unlink(obj)
    col.objects.link(obj)
    return obj


def _create_sphere(
    name: str,
    radius: float,
    location: Vector,
    mat: bpy.types.Material,
    col: bpy.types.Collection,
) -> bpy.types.Object:
    bpy.ops.mesh.primitive_uv_sphere_add(segments=16, ring_count=10, radius=radius, location=location)
    obj = bpy.context.active_object
    obj.name = name
    obj.data.materials.append(mat)
    for c in list(obj.users_collection):
        c.objects.unlink(obj)
    col.objects.link(obj)
    return obj


def _create_torus(
    name: str,
    major_radius: float,
    minor_radius: float,
    location: Vector,
    right: Vector,
    forward: Vector,
    up: Vector,
    mat: bpy.types.Material,
    col: bpy.types.Collection,
) -> bpy.types.Object:
    bpy.ops.mesh.primitive_torus_add(
        major_segments=36,
        minor_segments=12,
        major_radius=major_radius,
        minor_radius=minor_radius,
        location=(0.0, 0.0, 0.0),
    )
    obj = bpy.context.active_object
    obj.name = name
    # Rotate torus so its face faces the camera along `forward`
    rot_mat = Matrix((right, up, -forward)).transposed().to_4x4()
    obj.matrix_world = Matrix.Translation(location) @ rot_mat
    obj.data.materials.append(mat)
    for c in list(obj.users_collection):
        c.objects.unlink(obj)
    col.objects.link(obj)
    return obj


def _keyframe_env_object_visibility(
    obj: bpy.types.Object,
    timing: SceneTiming,
    max_frame: int,
) -> None:
    if timing.start_frame > 1:
        obj.hide_render = True
        obj.hide_viewport = True
        obj.keyframe_insert(data_path="hide_render", frame=1)
        obj.keyframe_insert(data_path="hide_viewport", frame=1)
        obj.keyframe_insert(data_path="hide_render", frame=timing.start_frame - 1)
        obj.keyframe_insert(data_path="hide_viewport", frame=timing.start_frame - 1)

    obj.hide_render = False
    obj.hide_viewport = False
    obj.keyframe_insert(data_path="hide_render", frame=timing.start_frame)
    obj.keyframe_insert(data_path="hide_viewport", frame=timing.start_frame)
    obj.keyframe_insert(data_path="hide_render", frame=timing.end_frame)
    obj.keyframe_insert(data_path="hide_viewport", frame=timing.end_frame)

    if timing.end_frame < max_frame:
        obj.hide_render = True
        obj.hide_viewport = True
        obj.keyframe_insert(data_path="hide_render", frame=timing.end_frame + 1)
        obj.keyframe_insert(data_path="hide_viewport", frame=timing.end_frame + 1)


def _build_element_geometry(
    el: dict,
    scene_num: int,
    origin: Vector,
    right: Vector,
    forward: Vector,
    up: Vector,
    cam_dist: float,
    col: bpy.types.Collection,
) -> List[bpy.types.Object]:
    created: List[bpy.types.Object] = []
    kind = str(el.get("kind") or "back_wall_panels")
    name = str(el.get("name") or f"EnvS{scene_num}_{kind}")
    pos_raw = el.get("position") or [0.0, 3.0, 0.0]
    scl_raw = el.get("scale") or [2.0, 1.0, 2.0]
    color_hex = str(el.get("colorHex") or "#253447")
    emissive_hex = el.get("emissiveHex")
    emissive_strength = float(el.get("emissiveStrength") or 0.0)
    roughness = float(el.get("roughness") or 0.42)
    metallic = float(el.get("metallic") or 0.22)

    # Scale depth offsets proportionally to camera distance so macro & wide shots both frame cleanly
    unit = max(0.55, min(2.4, cam_dist * 0.55))
    lx = float(pos_raw[0]) * unit
    ly = float(pos_raw[1]) * unit
    lz = float(pos_raw[2]) * unit
    sx = float(scl_raw[0]) * unit
    sy = float(scl_raw[1]) * unit
    sz = float(scl_raw[2]) * unit

    # Guarantee background/midground never sit between camera and subject
    layer = str(el.get("layer") or "background")
    if layer != "foreground":
        ly = max(ly, unit * 0.45)

    base_mat = _make_material(f"{name}_Mat", color_hex, roughness=roughness, metallic=metallic)
    accent_mat = (
        _make_material(
            f"{name}_AccentMat",
            str(emissive_hex),
            roughness=0.2,
            metallic=0.1,
            emissive_hex=str(emissive_hex),
            emissive_strength=max(0.8, emissive_strength),
        )
        if emissive_hex
        else base_mat
    )

    if kind in ("lab_bench", "floor_plane"):
        # Floor/bench sits beneath the subject at z = -unit * 0.85
        loc = _place_in_basis(origin, right, forward, up, (0.0, unit * 1.4, -unit * 0.88))
        created.append(_create_box(name, (sx * 1.6, sy * 1.8, max(0.06, sz)), loc, right, forward, up, base_mat, col))
        if kind == "lab_bench":
            # Subtle front edge trim strip
            trim_loc = _place_in_basis(origin, right, forward, up, (0.0, unit * 0.5, -unit * 0.82))
            created.append(
                _create_box(
                    f"{name}_EdgeTrim",
                    (sx * 1.6, 0.05 * unit, 0.03 * unit),
                    trim_loc,
                    right,
                    forward,
                    up,
                    accent_mat,
                    col,
                )
            )

    elif kind == "back_wall_panels":
        wall_y = max(ly, unit * 3.2)
        loc = _place_in_basis(origin, right, forward, up, (0.0, wall_y, unit * 0.35))
        created.append(_create_box(name, (sx * 1.6, max(0.12, sy), sz * 1.6), loc, right, forward, up, base_mat, col))
        # Recessed architectural ribs + horizontal light cove so wall reads with real depth
        for idx, rx in enumerate((-0.38, 0.0, 0.38)):
            rib_loc = _place_in_basis(origin, right, forward, up, (rx * sx, wall_y - 0.12 * unit, unit * 0.35))
            created.append(
                _create_box(
                    f"{name}_Rib_{idx}",
                    (0.18 * unit, 0.12 * unit, sz * 1.45),
                    rib_loc,
                    right,
                    forward,
                    up,
                    _make_material(f"{name}_RibMat_{idx}", "#2f4259", roughness=0.35, metallic=0.4),
                    col,
                )
            )
        if emissive_hex:
            for idx, rz in enumerate((-0.45, 0.85)):
                strip_loc = _place_in_basis(origin, right, forward, up, (0.0, wall_y - 0.16 * unit, rz * unit))
                created.append(
                    _create_box(
                        f"{name}_LightStrip_{idx}",
                        (sx * 1.35, 0.04 * unit, 0.045 * unit),
                        strip_loc,
                        right,
                        forward,
                        up,
                        accent_mat,
                        col,
                    )
                )

    elif kind == "oscilloscope_console":
        loc = _place_in_basis(origin, right, forward, up, (lx, max(ly, unit * 2.0), -unit * 0.25))
        created.append(_create_box(name, (sx, sy, sz), loc, right, forward, up, base_mat, col))
        scr_loc = _place_in_basis(origin, right, forward, up, (lx, max(ly, unit * 2.0) - sy * 0.52, -unit * 0.15))
        created.append(_create_box(f"{name}_Screen", (sx * 0.72, 0.03 * unit, sz * 0.42), scr_loc, right, forward, up, accent_mat, col))

    elif kind == "equipment_rack":
        loc = _place_in_basis(origin, right, forward, up, (lx, max(ly, unit * 2.4), unit * 0.15))
        created.append(_create_box(name, (sx, sy, sz), loc, right, forward, up, base_mat, col))
        for i in range(3):
            led_loc = _place_in_basis(
                origin,
                right,
                forward,
                up,
                (lx, max(ly, unit * 2.4) - sy * 0.52, (-0.35 + i * 0.42) * unit),
            )
            created.append(_create_box(f"{name}_Module_{i}", (sx * 0.78, 0.04 * unit, 0.08 * unit), led_loc, right, forward, up, accent_mat, col))

    elif kind == "side_columns":
        col_y = max(ly, unit * 2.7)
        for side_idx, sign in enumerate((-1.0, 1.0)):
            loc = _place_in_basis(origin, right, forward, up, (sign * sx * 0.42, col_y, unit * 0.4))
            created.append(
                _create_cylinder(
                    f"{name}_{side_idx}",
                    radius=max(0.12, sy * 0.45),
                    depth=sz * 1.4,
                    location=loc,
                    right=right,
                    forward=forward,
                    up=up,
                    mat=base_mat,
                    col=col,
                )
            )

    elif kind == "overhead_truss":
        loc = _place_in_basis(origin, right, forward, up, (0.0, max(ly, unit * 1.8), unit * 1.85))
        created.append(_create_box(name, (sx * 1.2, sy, sz), loc, right, forward, up, base_mat, col))
        light_bar = _place_in_basis(origin, right, forward, up, (0.0, max(ly, unit * 1.8), unit * 1.72))
        created.append(_create_box(f"{name}_Diffuser", (sx * 0.9, sy * 0.5, 0.05 * unit), light_bar, right, forward, up, accent_mat, col))

    elif kind == "cyclorama_sweep":
        # Floor + curved vertical backdrop plane
        fl_loc = _place_in_basis(origin, right, forward, up, (0.0, unit * 1.5, -unit * 0.9))
        created.append(_create_box(f"{name}_Floor", (sx * 1.6, sy * 1.8, 0.08 * unit), fl_loc, right, forward, up, base_mat, col))
        bk_loc = _place_in_basis(origin, right, forward, up, (0.0, unit * 3.4, unit * 0.5))
        created.append(_create_box(f"{name}_Backdrop", (sx * 1.6, 0.12 * unit, sz * 1.8), bk_loc, right, forward, up, base_mat, col))

    elif kind == "field_ring":
        ring_y = max(ly, unit * 2.1)
        loc = _place_in_basis(origin, right, forward, up, (0.0, ring_y, unit * 0.1))
        created.append(
            _create_torus(
                name,
                major_radius=max(0.5, sx * 0.45),
                minor_radius=max(0.02, 0.03 * unit),
                location=loc,
                right=right,
                forward=forward,
                up=up,
                mat=accent_mat,
                col=col,
            )
        )

    elif kind == "conduit_ribs":
        for i in range(3):
            rib_y = max(ly, unit * 1.9) + i * 0.75 * unit
            loc = _place_in_basis(origin, right, forward, up, (0.0, rib_y, unit * 0.15))
            created.append(
                _create_torus(
                    f"{name}_Ring_{i}",
                    major_radius=max(0.85, (1.15 + i * 0.22) * unit),
                    minor_radius=0.045 * unit,
                    location=loc,
                    right=right,
                    forward=forward,
                    up=up,
                    mat=accent_mat if i == 1 else base_mat,
                    col=col,
                )
            )

    elif kind in ("bokeh_cluster", "starfield_cluster"):
        # Deterministic multi-depth luminous spheres/stars behind subject
        offsets = [
            (-0.95, 2.4, 0.85, 0.11),
            (0.9, 2.7, 0.55, 0.09),
            (-0.7, 3.1, -0.55, 0.13),
            (0.82, 3.3, -0.75, 0.10),
            (0.05, 3.8, 1.15, 0.08),
            (-1.1, 4.1, 0.1, 0.14),
            (1.15, 4.2, 0.95, 0.12),
            (0.2, 4.6, -1.0, 0.10),
        ]
        rad_scale = 0.35 if kind == "starfield_cluster" else 1.0
        for idx, (ox, oy, oz, rad) in enumerate(offsets):
            loc = _place_in_basis(origin, right, forward, up, (ox * unit * 1.25, oy * unit, oz * unit * 1.25))
            created.append(
                _create_sphere(
                    f"{name}_{idx}",
                    radius=max(0.015, rad * unit * rad_scale),
                    location=loc,
                    mat=accent_mat if idx % 2 == 0 else base_mat,
                    col=col,
                )
            )

    elif kind == "foreground_frame_prop":
        # Strictly placed at outer corner outside center silhouette and behind camera near-clip
        fg_y = -min(cam_dist * 0.32, unit * 0.55)
        loc = _place_in_basis(origin, right, forward, up, (-unit * 0.95, fg_y, -unit * 0.72))
        created.append(_create_sphere(name, radius=max(0.04, 0.09 * unit), location=loc, mat=accent_mat, col=col))

    return created


def _aim_light_at(light_obj: bpy.types.Object, target: Vector) -> None:
    direction = target - light_obj.location
    if direction.length > 1e-4:
        light_obj.rotation_euler = direction.to_track_quat("-Z", "Y").to_euler()


def _keyframe_light_energy(
    light_obj: bpy.types.Object,
    energy: float,
    timing: SceneTiming,
    max_frame: int,
) -> None:
    ldata = light_obj.data
    if timing.start_frame > 1:
        ldata.energy = 0.0
        ldata.keyframe_insert(data_path="energy", frame=1)
        ldata.keyframe_insert(data_path="energy", frame=timing.start_frame - 1)
    ldata.energy = energy
    ldata.keyframe_insert(data_path="energy", frame=timing.start_frame)
    ldata.keyframe_insert(data_path="energy", frame=timing.end_frame)
    if timing.end_frame < max_frame:
        ldata.energy = 0.0
        ldata.keyframe_insert(data_path="energy", frame=timing.end_frame + 1)


def build_environments_for_scenes(
    environment_blueprint: Optional[dict],
    timings: Dict[int, SceneTiming],
    lookat_by_scene: Dict[int, Tuple[float, float, float]],
    cam_pos_by_scene: Dict[int, Tuple[float, float, float]],
    max_frame: int,
    lights_collection: bpy.types.Collection,
) -> dict:
    """Build per-scene procedural environments, continuity tags, and cinematic 3-point+env lighting."""
    if not isinstance(environment_blueprint, dict):
        return {"enabled": False, "scenesBuilt": 0, "objectsCreated": 0, "lightsCreated": 0}

    shots = environment_blueprint.get("shots") or []
    if not shots:
        return {"enabled": False, "scenesBuilt": 0, "objectsCreated": 0, "lightsCreated": 0}

    env_root_col = _ensure_collection("Environments")
    total_objs = 0
    total_lights = 0
    scenes_built = 0

    for shot in shots:
        if not isinstance(shot, dict):
            continue
        snum = int(shot.get("sceneNumber", 0))
        timing = timings.get(snum)
        if timing is None:
            continue

        look_at = lookat_by_scene.get(snum, (0.0, 0.0, 0.8))
        cam_pos = cam_pos_by_scene.get(snum, (look_at[0], look_at[1] - 2.6, look_at[2] + 0.35))
        origin, right, forward, up, cam_dist = _compute_camera_basis(cam_pos, look_at)

        env_col = _ensure_collection(f"Env_Scene_{snum}", parent=env_root_col)
        env_id = str(shot.get("environmentId") or f"env_scene_{snum}")

        for el in shot.get("environmentalGeometry") or []:
            if not isinstance(el, dict):
                continue
            objs = _build_element_geometry(el, snum, origin, right, forward, up, cam_dist, env_col)
            for obj in objs:
                obj["sf_env_id"] = env_id
                obj["sf_env_scene"] = snum
                obj["sf_env_layer"] = str(el.get("layer") or "background")
                _keyframe_env_object_visibility(obj, timing, max_frame)
                total_objs += 1

        # Build coordinated Key + Fill + Rim + Environmental lighting rig
        rig = shot.get("lightingRig") or {}
        light_specs = [
            ("Key", rig.get("keyLight")),
            ("Fill", rig.get("fillLight")),
            ("Rim", rig.get("rimLight")),
        ]
        for idx, env_l in enumerate(rig.get("environmentalLights") or []):
            light_specs.append((f"EnvWash_{idx + 1}", env_l))

        unit = max(0.7, min(2.2, cam_dist * 0.6))
        for role_label, spec in light_specs:
            if not isinstance(spec, dict):
                continue
            ltype = str(spec.get("type") or "AREA").upper()
            if ltype not in ("AREA", "SPOT", "SUN", "POINT"):
                ltype = "AREA"
            energy = float(spec.get("energy") or 260.0)
            color_rgba = hex_to_rgba(str(spec.get("colorHex") or "#ffffff"))
            offset = spec.get("offset") or [-1.5, -1.8, 1.8]
            lpos = _place_in_basis(
                origin,
                right,
                forward,
                up,
                (float(offset[0]) * unit, float(offset[1]) * unit, float(offset[2]) * unit),
            )
            ldata = bpy.data.lights.new(name=f"EnvS{snum}_{role_label}", type=ltype)
            ldata.energy = energy
            ldata.color = (color_rgba[0], color_rgba[1], color_rgba[2])
            if ltype == "AREA":
                ldata.size = float(spec.get("size") or 1.4) * unit
            elif ltype == "SPOT":
                ldata.spot_size = math.radians(52.0)
                ldata.spot_blend = 0.45
                ldata.shadow_soft_size = 0.25 * unit
            lobj = bpy.data.objects.new(name=f"EnvS{snum}_{role_label}", object_data=ldata)
            lobj.location = lpos
            lobj["sf_env_id"] = env_id
            lobj["sf_env_scene"] = snum
            _aim_light_at(lobj, origin)
            lights_collection.objects.link(lobj)
            _keyframe_light_energy(lobj, energy, timing, max_frame)
            total_lights += 1

        scenes_built += 1

    return {
        "enabled": True,
        "scenesBuilt": scenes_built,
        "objectsCreated": total_objs,
        "lightsCreated": total_lights,
    }
