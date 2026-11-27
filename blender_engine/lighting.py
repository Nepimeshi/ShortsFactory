"""Scene lighting parser and Blender light rig builder."""

from __future__ import annotations

import math
import re
from typing import List, Tuple

import bpy
from mathutils import Vector

from .materials import hex_to_rgba
from .timeline import SceneTiming


def kelvin_to_rgb(kelvin: float) -> Tuple[float, float, float]:
    """Convert color temperature (K) to approximate linear RGB."""
    temp = max(1000.0, min(12000.0, kelvin)) / 100.0
    if temp <= 66:
        r = 255.0
        g = 99.4708025861 * math.log(temp) - 161.1195681661
        b = 0.0 if temp <= 19 else 138.5177312231 * math.log(temp - 10.0) - 305.0447927307
    else:
        r = 329.698727446 * ((temp - 60.0) ** -0.1332047592)
        g = 288.1221695283 * ((temp - 60.0) ** -0.0755148492)
        b = 255.0

    def clamp_lin(v: float) -> float:
        s = max(0.0, min(255.0, v)) / 255.0
        return s / 12.92 if s <= 0.04045 else ((s + 0.055) / 1.055) ** 2.4

    return (clamp_lin(r), clamp_lin(g), clamp_lin(b))


def setup_studio_world(style_bible: dict | None = None) -> None:
    """Configure studio environment world lighting and exposure from Visual Style Bible."""
    scene = bpy.context.scene
    if scene.world is None:
        scene.world = bpy.data.worlds.new("ShortsStudioWorld")
    world = scene.world
    if world.node_tree is None:
        world.use_nodes = True
    nt = world.node_tree
    bg = nt.nodes.get("Background")

    bg_rgba = (0.015, 0.018, 0.025, 1.0)
    bg_strength = 0.45

    if isinstance(style_bible, dict):
        palette = style_bible.get("colorPalette") or {}
        bg_hex = palette.get("backgroundHex")
        if isinstance(bg_hex, str) and bg_hex.startswith("#"):
            c = hex_to_rgba(bg_hex)
            # Keep background physically plausible for studio lighting
            bg_rgba = (c[0] * 0.35, c[1] * 0.35, c[2] * 0.35, 1.0)
            luminance = 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2]
            bg_strength = 0.85 if luminance > 0.4 else 0.45

        ce = style_bible.get("contrastAndExposure") or {}
        exposure = ce.get("exposure")
        if isinstance(exposure, (int, float)):
            try:
                scene.view_settings.exposure = max(-2.0, min(2.0, float(exposure)))
            except Exception:
                pass
        contrast_look = str(ce.get("contrastLook") or "").strip()
        if contrast_look:
            try:
                available_looks = {
                    item.identifier
                    for item in bpy.types.ColorManagedViewSettings.bl_rna.properties["look"].enum_items
                }
                for candidate in (f"AgX - {contrast_look}", contrast_look):
                    if candidate in available_looks:
                        scene.view_settings.look = candidate
                        break
            except Exception:
                pass

    if bg is not None:
        bg.inputs["Color"].default_value = bg_rgba
        bg.inputs["Strength"].default_value = bg_strength


def _aim_light_at(light_obj: bpy.types.Object, target: Tuple[float, float, float]) -> None:
    direction = Vector(target) - light_obj.location
    if direction.length > 1e-4:
        light_obj.rotation_euler = direction.to_track_quat("-Z", "Y").to_euler()


def _create_light(
    name: str,
    light_type: str,
    location: Tuple[float, float, float],
    energy: float,
    color: Tuple[float, float, float],
    look_at: Tuple[float, float, float],
    collection: bpy.types.Collection,
    size: float = 1.2,
) -> bpy.types.Object:
    ldata = bpy.data.lights.new(name=name, type=light_type)
    ldata.energy = energy
    ldata.color = color
    if light_type == "AREA":
        ldata.size = size
    elif light_type == "POINT":
        ldata.shadow_soft_size = 0.12

    lobj = bpy.data.objects.new(name=name, object_data=ldata)
    lobj.location = location
    _aim_light_at(lobj, look_at)
    collection.objects.link(lobj)
    return lobj


def _keyframe_light_active_window(
    light_obj: bpy.types.Object,
    base_energy: float,
    timing: SceneTiming,
    total_frames: int,
    ramp_up: bool = False,
    ramp_down: bool = False,
) -> None:
    ldata = light_obj.data
    # Turn off before scene
    if timing.start_frame > 1:
        ldata.energy = 0.0
        ldata.keyframe_insert(data_path="energy", frame=max(1, timing.start_frame - 1))

    if ramp_up:
        ldata.energy = 0.0
        ldata.keyframe_insert(data_path="energy", frame=timing.start_frame)
        ldata.energy = base_energy
        ldata.keyframe_insert(data_path="energy", frame=timing.midpoint_frame)
    else:
        ldata.energy = base_energy
        ldata.keyframe_insert(data_path="energy", frame=timing.start_frame)

    if ramp_down:
        ldata.energy = 0.0
        ldata.keyframe_insert(data_path="energy", frame=timing.end_frame)
    else:
        ldata.energy = base_energy
        ldata.keyframe_insert(data_path="energy", frame=timing.end_frame)

    if timing.end_frame < total_frames:
        ldata.energy = 0.0
        ldata.keyframe_insert(data_path="energy", frame=timing.end_frame + 1)


_COORD_RE = re.compile(
    r"\[\s*(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)\s*\]"
)
_WATT_RAMP_RE = re.compile(r"(\d+(?:\.\d+)?)\s*W\s*->\s*(\d+(?:\.\d+)?)\s*W", re.IGNORECASE)
_WATT_RE = re.compile(r"(\d+(?:\.\d+)?)\s*W", re.IGNORECASE)
_KELVIN_RE = re.compile(r"(\d{4})\s*K", re.IGNORECASE)
_HEX_RE = re.compile(r"#[0-9a-fA-F]{3,6}")


def build_scene_lights(
    scene_num: int,
    lighting_desc: str,
    look_at: Tuple[float, float, float],
    timing: SceneTiming,
    total_frames: int,
    lights_collection: bpy.types.Collection,
) -> List[bpy.types.Object]:
    """Parse lighting instructions and create scene-scoped lights."""
    created: List[bpy.types.Object] = []
    # Split clauses by comma only outside brackets
    clauses = re.split(r",\s*(?![^\[]*\])", lighting_desc or "")

    idx = 0
    for clause in clauses:
        coord_m = _COORD_RE.search(clause)
        if not coord_m:
            continue
        idx += 1
        pos = (float(coord_m.group(1)), float(coord_m.group(2)), float(coord_m.group(3)))
        lower = clause.lower()
        light_type = "POINT" if "point" in lower else "AREA"

        ramp_m = _WATT_RAMP_RE.search(clause)
        ramp_up = False
        ramp_down = False
        if ramp_m:
            w1, w2 = float(ramp_m.group(1)), float(ramp_m.group(2))
            energy = max(w1, w2)
            ramp_up = w2 > w1
            ramp_down = w2 < w1
        else:
            w_m = _WATT_RE.search(clause)
            energy = float(w_m.group(1)) if w_m else 250.0

        color = (0.95, 0.97, 1.0)
        hex_m = _HEX_RE.search(clause)
        kel_m = _KELVIN_RE.search(clause)
        if hex_m:
            rgba = hex_to_rgba(hex_m.group(0))
            color = (rgba[0], rgba[1], rgba[2])
        elif kel_m:
            color = kelvin_to_rgb(float(kel_m.group(1)))

        lobj = _create_light(
            name=f"S{scene_num}_Light_{idx}_{light_type}",
            light_type=light_type,
            location=pos,
            energy=energy,
            color=color,
            look_at=look_at,
            collection=lights_collection,
            size=1.3 if light_type == "AREA" else 0.2,
        )
        _keyframe_light_active_window(
            lobj, energy, timing, total_frames, ramp_up=ramp_up, ramp_down=ramp_down
        )
        created.append(lobj)

    # Always ensure studio fill fallback if lighting description had no explicit coords
    if not created:
        key = _create_light(
            name=f"S{scene_num}_StudioKey",
            light_type="AREA",
            location=(look_at[0] - 1.4, look_at[1] - 1.8, look_at[2] + 1.2),
            energy=420.0,
            color=kelvin_to_rgb(5600.0),
            look_at=look_at,
            collection=lights_collection,
            size=1.5,
        )
        rim = _create_light(
            name=f"S{scene_num}_StudioRim",
            light_type="AREA",
            location=(look_at[0] + 1.4, look_at[1] + 1.1, look_at[2] + 0.9),
            energy=260.0,
            color=kelvin_to_rgb(6500.0),
            look_at=look_at,
            collection=lights_collection,
            size=1.1,
        )
        for lobj, e in [(key, 420.0), (rim, 260.0)]:
            _keyframe_light_active_window(lobj, e, timing, total_frames)
            created.append(lobj)

    return created
