"""Isolated CPU Blender thumbnail renderer that never mutates animation scene.blend."""

from __future__ import annotations

import argparse
import json
import math
import sys
from pathlib import Path
from typing import Optional, Tuple

import bpy
from mathutils import Vector

REPO_ROOT = str(Path(__file__).resolve().parent.parent)
if REPO_ROOT not in sys.path:
    sys.path.insert(0, REPO_ROOT)

from blender_engine.materials import hex_to_rgba
from blender_engine.scene_builder import clear_default_scene, configure_render_settings
from blender_engine.timeline import validate_and_build_timings


def _find_target_object_bounds(preferred_name: str) -> Tuple[Vector, float]:
    """Compute world-space center and bounding radius for the focal object or visible scene meshes."""
    candidates = []
    pref_lower = (preferred_name or "").lower().strip()

    for obj in bpy.context.scene.objects:
        if obj.type != "MESH" or obj.hide_render:
            continue
        if pref_lower and pref_lower in obj.name.lower():
            candidates.append(obj)

    if not candidates:
        candidates = [
            obj for obj in bpy.context.scene.objects
            if obj.type == "MESH" and not obj.hide_render and "backdrop" not in obj.name.lower()
        ]

    if not candidates:
        return Vector((0.0, 0.0, 0.8)), 1.4

    min_v = Vector((1e9, 1e9, 1e9))
    max_v = Vector((-1e9, -1e9, -1e9))
    for obj in candidates:
        for corner in obj.bound_box:
            wc = obj.matrix_world @ Vector(corner)
            min_v.x = min(min_v.x, wc.x)
            min_v.y = min(min_v.y, wc.y)
            min_v.z = min(min_v.z, wc.z)
            max_v.x = max(max_v.x, wc.x)
            max_v.y = max(max_v.y, wc.y)
            max_v.z = max(max_v.z, wc.z)

    center = (min_v + max_v) * 0.5
    radius = max(0.35, (max_v - min_v).length * 0.5)
    return center, radius


def _add_thumbnail_light(
    name: str,
    light_type: str,
    location: Vector,
    target: Vector,
    energy: float,
    color: Tuple[float, float, float],
    size: float,
    col: bpy.types.Collection,
) -> None:
    ldata = bpy.data.lights.new(name=name, type=light_type)
    ldata.energy = energy
    ldata.color = color
    if light_type == "AREA":
        ldata.size = size
    lobj = bpy.data.objects.new(name=name, object_data=ldata)
    lobj.location = location
    direction = target - location
    if direction.length > 1e-4:
        lobj.rotation_euler = direction.to_track_quat("-Z", "Y").to_euler()
    col.objects.link(lobj)


def _setup_lighting_rig(
    center: Vector,
    radius: float,
    preset: str,
    accent_hex: str,
    col: bpy.types.Collection,
) -> None:
    # Muting existing scene lights lightly isn't destructive because scene.blend is never saved back
    accent_rgb = hex_to_rgba(accent_hex)[:3]
    dist = max(2.2, radius * 2.2)

    if preset == "neon_science":
        key_col = (0.88, 0.96, 1.0)
        rim_col = accent_rgb
        back_col = (0.12, 0.45, 1.0)
        key_e, rim_e = 420.0, 520.0
    elif preset == "warm_amber":
        key_col = (1.0, 0.88, 0.72)
        rim_col = (1.0, 0.52, 0.14)
        back_col = accent_rgb
        key_e, rim_e = 460.0, 480.0
    elif preset == "studio_high_key":
        key_col = (1.0, 1.0, 1.0)
        rim_col = (0.85, 0.92, 1.0)
        back_col = accent_rgb
        key_e, rim_e = 620.0, 360.0
    else:  # dramatic_rim
        key_col = (0.95, 0.97, 1.0)
        rim_col = accent_rgb
        back_col = (0.18, 0.55, 1.0)
        key_e, rim_e = 480.0, 620.0

    _add_thumbnail_light(
        "SF_Thumb_Key",
        "AREA",
        center + Vector((-dist * 0.85, -dist * 0.9, dist * 0.75)),
        center,
        key_e,
        key_col,
        radius * 1.4,
        col,
    )
    _add_thumbnail_light(
        "SF_Thumb_Rim",
        "AREA",
        center + Vector((dist * 0.95, dist * 0.8, dist * 0.45)),
        center,
        rim_e,
        rim_col,
        radius * 1.1,
        col,
    )
    _add_thumbnail_light(
        "SF_Thumb_BackSep",
        "POINT",
        center + Vector((0.0, dist * 1.1, dist * 0.25)),
        center,
        240.0,
        back_col,
        0.5,
        col,
    )


def render_isolated_thumbnail(args: argparse.Namespace) -> None:
    blend_path = Path(args.blend).resolve() if args.blend else None
    if blend_path and blend_path.exists():
        bpy.ops.wm.open_mainfile(filepath=str(blend_path))
    else:
        clear_default_scene()
        bpy.ops.mesh.primitive_ico_sphere_add(subdivisions=3, radius=0.7, location=(0.0, 0.0, 0.8))

    with Path(args.production).resolve().open("r", encoding="utf-8") as f:
        pkg = json.load(f)

    # Force CPU rendering for safety and hardware independence during thumbnails
    configure_render_settings(
        pkg.get("renderingSettings", {}),
        device_preference="CPU",
        engine_override="CYCLES",
        samples_override=args.samples,
        res_scale=1.0,
    )

    scene = bpy.context.scene
    scene.render.resolution_x = args.width
    scene.render.resolution_y = args.height
    scene.render.resolution_percentage = 100
    scene.render.use_persistent_data = False
    scene.render.image_settings.file_format = "PNG"
    scene.render.image_settings.color_mode = "RGBA"

    timings, _, _ = validate_and_build_timings(
        pkg.get("animationTimings", []),
        pkg.get("sceneDescriptions", []),
        fps=int(pkg.get("renderingSettings", {}).get("fps", 30)),
    )
    if args.scene_number in timings:
        scene.frame_set(timings[args.scene_number].midpoint_frame)
    else:
        scene.frame_set(max(1, (scene.frame_start + scene.frame_end) // 2))

    thumb_col = bpy.data.collections.get("SF_Thumbnail_Isolated")
    if thumb_col is None:
        thumb_col = bpy.data.collections.new("SF_Thumbnail_Isolated")
        scene.collection.children.link(thumb_col)

    center, radius = _find_target_object_bounds(args.subject_name)
    _setup_lighting_rig(center, radius, args.lighting_preset, args.accent_color, thumb_col)

    # Create isolated thumbnail camera across distinct creative variation compositions
    cam_data = bpy.data.cameras.new(name=f"SF_ThumbCam_V{args.variation}")
    cam_data.dof.use_dof = True
    cam_data.dof.aperture_fstop = max(1.4, float(args.dof_fstop))

    var_idx = int(args.variation)
    d = max(1.6, radius * 2.35)
    if var_idx == 2:
        # Elevated 3/4 diagonal angle with wider focal framing
        cam_loc = center + Vector((d * 0.78, -d * 0.92, d * 0.48))
        cam_data.lens = 38.0
        target_offset = Vector((0.0, 0.0, -radius * 0.12))
    elif var_idx == 3:
        # Tight dramatic macro angle highlighting focal detail in lower half (space for header text)
        cam_loc = center + Vector((-d * 0.45, -d * 0.76, d * 0.15))
        cam_data.lens = 55.0
        target_offset = Vector((0.0, 0.0, radius * 0.18))
    else:
        # Variation 1: Hero low-angle subject push with top text headroom
        cam_loc = center + Vector((-d * 0.32, -d * 1.02, -d * 0.08))
        cam_data.lens = 45.0
        target_offset = Vector((0.0, 0.0, radius * 0.14))

    look_target = center + target_offset
    cam_data.dof.focus_distance = max(0.3, (look_target - cam_loc).length)

    cam_obj = bpy.data.objects.new(name=f"SF_ThumbCam_Obj_{var_idx}", object_data=cam_data)
    cam_obj.location = cam_loc
    cam_obj.rotation_euler = (look_target - cam_loc).to_track_quat("-Z", "Y").to_euler()
    thumb_col.objects.link(cam_obj)
    scene.camera = cam_obj

    out_path = Path(args.output).resolve()
    out_path.parent.mkdir(parents=True, exist_ok=True)
    scene.render.filepath = str(out_path)
    print(f"SF_THUMB_PROGRESS:Rendering variation {var_idx} ({args.width}x{args.height}) via CPU", flush=True)
    bpy.ops.render.render(write_still=True)

    # Deliberately do NOT save scene.blend so original animation remains completely untouched
    print(f"SF_THUMB_DONE:{out_path}", flush=True)


def parse_args() -> argparse.Namespace:
    argv = sys.argv
    args_tail = argv[argv.index("--") + 1 :] if "--" in argv else []
    p = argparse.ArgumentParser(description="Isolated Shorts Factory Thumbnail Renderer")
    p.add_argument("--production", required=True)
    p.add_argument("--blend", default="")
    p.add_argument("--output", required=True)
    p.add_argument("--width", type=int, default=1080)
    p.add_argument("--height", type=int, default=1920)
    p.add_argument("--samples", type=int, default=16)
    p.add_argument("--variation", type=int, default=1)
    p.add_argument("--scene-number", type=int, default=1)
    p.add_argument("--subject-name", default="")
    p.add_argument("--lighting-preset", default="dramatic_rim")
    p.add_argument("--accent-color", default="#38BDF8")
    p.add_argument("--dof-fstop", type=float, default=2.8)
    return p.parse_args(args_tail)


if __name__ == "__main__":
    render_isolated_thumbnail(parse_args())
