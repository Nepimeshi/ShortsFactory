"""Reusable animation compiler mapping scene-relative frames to global Blender timeline."""

from __future__ import annotations

import math
import random
import re
from typing import Dict, List, Tuple

import bpy

from .geometry_registry import BuiltObjectArtifact
from .materials import get_principled_bsdf, hex_to_rgba
from .timeline import SceneTiming, extract_clause_frame_range


def _set_channel_interpolation(datablock: bpy.types.ID, interp: str) -> None:
    ad = getattr(datablock, "animation_data", None)
    if ad is None or ad.action is None or ad.action_slot is None:
        return
    try:
        from bpy_extras import anim_utils
        bag = anim_utils.action_get_channelbag_for_slot(ad.action, ad.action_slot)
        if bag is None:
            return
        for fc in bag.fcurves:
            for kp in fc.keyframe_points:
                kp.interpolation = interp
    except Exception:
        pass


def keyframe_scene_visibility(
    artifacts_by_name: Dict[str, BuiltObjectArtifact],
    object_specs: List[dict],
    timings: Dict[int, SceneTiming],
    total_frames: int,
) -> None:
    """Isolate every object so it is visible/rendered ONLY during its assigned scenes."""
    for spec in object_specs:
        art = artifacts_by_name.get(spec["name"])
        if art is None:
            continue
        assigned = {int(n) for n in spec.get("sceneNumbers", [])}
        # Environment backdrops stay visible if in scene 1 (studio background)
        if spec.get("role") == "environment" and 1 in assigned:
            assigned = set(timings.keys())

        for obj in art.all_objects:
            if obj == art.boolean_cutter:
                continue

            for snum, timing in sorted(timings.items()):
                visible = snum in assigned
                hide_val = not visible
                obj.hide_viewport = hide_val
                obj.hide_render = hide_val
                obj.keyframe_insert(data_path="hide_viewport", frame=timing.start_frame)
                obj.keyframe_insert(data_path="hide_render", frame=timing.start_frame)

                if timing.end_frame > timing.start_frame:
                    obj.keyframe_insert(data_path="hide_viewport", frame=timing.end_frame)
                    obj.keyframe_insert(data_path="hide_render", frame=timing.end_frame)

            _set_channel_interpolation(obj, "CONSTANT")


_COORD_RE = re.compile(
    r"\[\s*(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)\s*\]"
)


def _animate_boolean_cutaway(
    art: BuiltObjectArtifact, f1: int, f2: int, deg1: float, deg2: float
) -> None:
    if art.boolean_cutter is None:
        return
    cutter = art.boolean_cutter
    cutter.rotation_euler = (0.0, 0.0, math.radians(deg1))
    cutter.keyframe_insert(data_path="rotation_euler", frame=f1)
    cutter.rotation_euler = (0.0, 0.0, math.radians(deg2))
    cutter.keyframe_insert(data_path="rotation_euler", frame=f2)


def _animate_material_alpha(
    art: BuiltObjectArtifact, f1: int, f2: int, a1: float, a2: float
) -> None:
    bsdf = get_principled_bsdf(art.primary_material)
    if bsdf is None:
        return
    sock = bsdf.inputs.get("Alpha")
    if sock is None:
        return
    sock.default_value = a1
    sock.keyframe_insert(data_path="default_value", frame=f1)
    sock.default_value = a2
    sock.keyframe_insert(data_path="default_value", frame=f2)


def _animate_emission_values(
    art: BuiltObjectArtifact, f1: int, f2: int, values: List[float]
) -> None:
    bsdf = get_principled_bsdf(art.primary_material)
    if bsdf is None:
        return
    sock = bsdf.inputs.get("Emission Strength")
    if sock is None:
        return
    if len(values) == 2:
        sock.default_value = values[0]
        sock.keyframe_insert(data_path="default_value", frame=f1)
        sock.default_value = values[1]
        sock.keyframe_insert(data_path="default_value", frame=f2)
    elif len(values) >= 3:
        mid = (f1 + f2) // 2
        sock.default_value = values[0]
        sock.keyframe_insert(data_path="default_value", frame=f1)
        sock.default_value = values[1]
        sock.keyframe_insert(data_path="default_value", frame=mid)
        sock.default_value = values[2]
        sock.keyframe_insert(data_path="default_value", frame=f2)


def _animate_cluster_motion(
    art: BuiltObjectArtifact,
    timing: SceneTiming,
    radial_inward: bool = False,
    radial_outward: bool = False,
) -> None:
    rng = random.Random((hash(art.name) + timing.scene_number) & 0xFFFFFFFF)
    children = [o for o in art.all_objects if o != art.root_object]
    f1, f2 = timing.start_frame, timing.end_frame
    f_mid = timing.midpoint_frame

    for child in children:
        start_loc = tuple(child.location)
        child.keyframe_insert(data_path="location", frame=f1)
        if radial_inward:
            child.location = (start_loc[0] * 0.45, start_loc[1] * 0.45, start_loc[2])
            child.keyframe_insert(data_path="location", frame=f_mid)
            child.location = (start_loc[0] * 0.08, start_loc[1] * 0.08, start_loc[2])
            child.keyframe_insert(data_path="location", frame=f2)
        elif radial_outward:
            child.location = (start_loc[0] * 1.45, start_loc[1] * 1.45, start_loc[2])
            child.keyframe_insert(data_path="location", frame=f2)
        else:
            dx = rng.uniform(-0.04, 0.04)
            dy = rng.uniform(-0.04, 0.04)
            dz = rng.uniform(-0.05, 0.05)
            child.location = (start_loc[0] + dx, start_loc[1] + dy, start_loc[2] + dz)
            child.keyframe_insert(data_path="location", frame=f_mid)
            child.location = (start_loc[0] - dx * 0.5, start_loc[1] + dy * 0.5, start_loc[2] + dz * 1.3)
            child.keyframe_insert(data_path="location", frame=f2)


def apply_scene_animations(
    timings: Dict[int, SceneTiming],
    artifacts_by_name: Dict[str, BuiltObjectArtifact],
) -> List[str]:
    """Translate scene-relative animationInstructions into global Blender keyframes."""
    notes: List[str] = []

    for snum, timing in sorted(timings.items()):
        clauses = [c.strip() for c in re.split(r"[.;]\s+", timing.animation_instructions) if c.strip()]
        for clause in clauses:
            f1, f2 = extract_clause_frame_range(clause, timing)
            lower = clause.lower()

            matched = [
                art for name, art in artifacts_by_name.items() if name in clause
            ]

            if not matched:
                continue

            for art in matched:
                # 1. Boolean cutaway wedge rotation
                if art.boolean_cutter is not None and ("rotates" in lower or "wedge" in lower):
                    deg_m = re.search(r"(\d+(?:\.\d+)?)\s*deg\s+to\s+(\d+(?:\.\d+)?)\s*deg", lower)
                    d1, d2 = (float(deg_m.group(1)), float(deg_m.group(2))) if deg_m else (0.0, 140.0)
                    _animate_boolean_cutaway(art, f1, f2, d1, d2)

                # 2. Alpha fades
                alpha_m = re.search(r"(?:alpha|opacity)[^0-9]*([0-9]*\.?[0-9]+)\s*(?:->|to)\s*([0-9]*\.?[0-9]+)", lower)
                if alpha_m:
                    _animate_material_alpha(art, f1, f2, float(alpha_m.group(1)), float(alpha_m.group(2)))

                # 3. Emission intensity pulses / ramps
                em_m = re.search(
                    r"(?:pulse|emission|emissionstrength)[^0-9]*\(?([0-9]*\.?[0-9]+)\s*->\s*([0-9]*\.?[0-9]+)(?:\s*->\s*([0-9]*\.?[0-9]+))?\)?",
                    lower,
                )
                if em_m:
                    vals = [float(em_m.group(1)), float(em_m.group(2))]
                    if em_m.group(3):
                        vals.append(float(em_m.group(3)))
                    _animate_emission_values(art, f1, f2, vals)

                # 4. Color shift
                hexes = re.findall(r"#[0-9a-fA-F]{3,6}", clause)
                if hexes and ("shifts color" in lower or "turning" in lower or "color" in lower):
                    bsdf = get_principled_bsdf(art.primary_material)
                    if bsdf and bsdf.inputs.get("Base Color"):
                        bsdf.inputs["Base Color"].keyframe_insert(data_path="default_value", frame=max(timing.start_frame, f1 - 2))
                        bsdf.inputs["Base Color"].default_value = hex_to_rgba(hexes[-1])
                        bsdf.inputs["Base Color"].keyframe_insert(data_path="default_value", frame=f2)

                # 5. Curve reveal (Bevel Factor End)
                if art.curves and ("bevel factor" in lower or "draws" in lower or "shoot" in lower):
                    for cobj in art.curves:
                        cobj.data.bevel_factor_end = 0.0
                        cobj.data.keyframe_insert(data_path="bevel_factor_end", frame=f1)
                        cobj.data.bevel_factor_end = 1.0
                        cobj.data.keyframe_insert(data_path="bevel_factor_end", frame=f2)

                # 6. Scale animations (e.g. expanding rings)
                scale_m = re.search(r"scales?\s+from\s+([0-9]*\.?[0-9]+)m?\s+to\s+([0-9]*\.?[0-9]+)m?", lower)
                if scale_m:
                    s_start = max(0.05, float(scale_m.group(1)))
                    s_end = max(0.05, float(scale_m.group(2)))
                    ratio = s_end / s_start
                    art.root_object.scale = (1.0, 1.0, 1.0)
                    art.root_object.keyframe_insert(data_path="scale", frame=f1)
                    art.root_object.scale = (ratio, ratio, ratio)
                    art.root_object.keyframe_insert(data_path="scale", frame=f2)
                elif art.builder_family == "expanding_torus_ring" and "expand" in lower:
                    children = [o for o in art.all_objects if o != art.root_object] or [art.root_object]
                    for idx, ch in enumerate(children):
                        f_off = min(f2 - 2, f1 + idx * 10)
                        ch.scale = (0.2, 0.2, 0.2)
                        ch.keyframe_insert(data_path="scale", frame=f_off)
                        ch.scale = (3.2, 3.2, 3.2)
                        ch.keyframe_insert(data_path="scale", frame=f2)

                # 7. Coordinate travel / trajectory
                coords = _COORD_RE.findall(clause)
                if len(coords) >= 2 and ("travels" in lower or "from" in lower or "separates" in lower):
                    p1 = tuple(float(v) for v in coords[0])
                    p2 = tuple(float(v) for v in coords[-1])
                    art.root_object.location = p1
                    art.root_object.keyframe_insert(data_path="location", frame=f1)
                    art.root_object.location = p2
                    art.root_object.keyframe_insert(data_path="location", frame=f2)
                elif len(coords) == 1 and ("separates" in lower or "toward" in lower or "moves" in lower):
                    p2 = tuple(float(v) for v in coords[0])
                    art.root_object.keyframe_insert(data_path="location", frame=f1)
                    art.root_object.location = p2
                    art.root_object.keyframe_insert(data_path="location", frame=f2)

                # 8. Analog gauge needle deflection & recovery
                if art.builder_family == "analog_gauge" and "needle" in art.sub_parts:
                    needle = art.sub_parts["needle"]
                    deg_m = re.search(r"(\d+(?:\.\d+)?)\s*degrees?", lower)
                    angle = math.radians(float(deg_m.group(1))) if deg_m else math.radians(42.0)
                    base_rot = needle.rotation_euler[1]
                    needle.keyframe_insert(data_path="rotation_euler", frame=f1)
                    needle.rotation_euler = (0.0, base_rot - angle, 0.0)
                    needle.keyframe_insert(data_path="rotation_euler", frame=min(timing.end_frame, f1 + 20))
                    needle.keyframe_insert(data_path="rotation_euler", frame=min(timing.end_frame, f1 + 45))
                    needle.rotation_euler = (0.0, base_rot, 0.0)
                    needle.keyframe_insert(data_path="rotation_euler", frame=timing.end_frame)

                # 9. Speaker diaphragm kick
                if art.builder_family == "speaker_cone" and "diaphragm" in art.sub_parts:
                    dia = art.sub_parts["diaphragm"]
                    base_loc = tuple(dia.location)
                    dia.keyframe_insert(data_path="location", frame=f1)
                    dia.location = (base_loc[0], base_loc[1] - 0.02, base_loc[2])
                    dia.keyframe_insert(data_path="location", frame=min(timing.end_frame, f1 + 5))
                    dia.location = base_loc
                    dia.keyframe_insert(data_path="location", frame=min(timing.end_frame, f1 + 14))

                # 10. Multi-unit cluster Brownian / radial avalanche / expansion
                if art.builder_family in ("sphere_cluster", "dumbbell_cluster", "branching_structure"):
                    if len([o for o in art.all_objects if o != art.root_object]) > 1:
                        _animate_cluster_motion(
                            art,
                            timing,
                            radial_inward=("inward" in lower or "avalanche" in lower or "cascade" in lower),
                            radial_outward=("outward" in lower or "expands" in lower),
                        )

    notes.append(f"Compiled scene-relative animations across {len(timings)} scenes.")
    return notes


def _apply_fcurve_easing(
    obj: bpy.types.Object,
    f_start: int,
    f_end: int,
    interpolation: str,
    easing: str,
) -> None:
    ad = getattr(obj, "animation_data", None)
    if ad is None or ad.action is None or ad.action_slot is None:
        return
    try:
        from bpy_extras import anim_utils
        bag = anim_utils.action_get_channelbag_for_slot(ad.action, ad.action_slot)
        if bag is None:
            return
        interp_val = interpolation if interpolation in ("BEZIER", "LINEAR", "CONSTANT") else "BEZIER"
        if easing == "LINEAR":
            interp_val = "LINEAR"
        elif easing == "HOLD":
            interp_val = "CONSTANT"

        for fc in bag.fcurves:
            if fc.data_path in ("hide_viewport", "hide_render"):
                continue
            for kp in fc.keyframe_points:
                fx = round(kp.co.x)
                if f_start <= fx <= f_end:
                    kp.interpolation = interp_val
                    if interp_val == "BEZIER":
                        kp.handle_left_type = "AUTO_CLAMPED"
                        kp.handle_right_type = "AUTO_CLAMPED"
                    if easing in ("EASE_IN", "EASE_OUT", "EASE_IN_OUT"):
                        try:
                            kp.easing = easing
                        except Exception:
                            pass
    except Exception:
        pass


def _vecs_differ(a: Tuple[float, float, float], b: Tuple[float, float, float], eps: float = 1e-4) -> bool:
    return (
        abs(a[0] - b[0]) > eps
        or abs(a[1] - b[1]) > eps
        or abs(a[2] - b[2]) > eps
    )


def _add_windowed_constraint(
    obj: bpy.types.Object,
    constraint_type: str,
    target_obj: bpy.types.Object,
    name: str,
    f1: int,
    f2: int,
    total_frames: int,
) -> None:
    if constraint_type not in ("TRACK_TO", "COPY_LOCATION", "CHILD_OF"):
        return
    con = obj.constraints.new(type=constraint_type)
    con.name = name
    con.target = target_obj
    if constraint_type == "TRACK_TO":
        con.track_axis = "TRACK_NEGATIVE_Z"
        con.up_axis = "UP_Y"

    if f1 > 1:
        con.influence = 0.0
        con.keyframe_insert(data_path="influence", frame=f1 - 1)
    con.influence = 1.0
    con.keyframe_insert(data_path="influence", frame=f1)
    con.keyframe_insert(data_path="influence", frame=f2)
    if f2 < total_frames:
        con.influence = 0.0
        con.keyframe_insert(data_path="influence", frame=f2 + 1)


def apply_blueprint_animations(
    blueprint: dict,
    asset_registry: dict | None,
    timings: Dict[int, SceneTiming],
    artifacts_by_name: Dict[str, BuiltObjectArtifact],
    total_frames: int,
) -> List[str]:
    """Apply deterministic Animation Blueprint keyframes, easing, and constraints."""
    notes: List[str] = []
    if not isinstance(blueprint, dict):
        return notes

    shots = blueprint.get("shots") or []
    if not shots:
        return notes

    asset_id_to_art: Dict[str, BuiltObjectArtifact] = {}
    for asset in (asset_registry or {}).get("assets", []):
        if isinstance(asset, dict):
            aid = str(asset.get("assetId", ""))
            oname = str(asset.get("objectName", ""))
            if aid and oname in artifacts_by_name:
                asset_id_to_art[aid] = artifacts_by_name[oname]

    applied_transforms = 0
    applied_constraints = 0

    for shot in sorted(shots, key=lambda s: int(s.get("sceneNumber", 0))):
        shot_id = str(shot.get("shotId", "shot"))
        for plan in shot.get("objectPlans") or []:
            if not isinstance(plan, dict):
                continue
            aid = str(plan.get("assetId", ""))
            oname = str(plan.get("objectName", ""))
            art = asset_id_to_art.get(aid) or artifacts_by_name.get(oname)
            if art is None:
                continue

            f1 = max(1, int(plan.get("startFrame", shot.get("startFrame", 1))))
            f2 = max(f1, int(plan.get("endFrame", shot.get("endFrame", f1))))
            interp = str(plan.get("interpolation", "BEZIER"))
            easing = str(plan.get("easing", "EASE_IN_OUT"))

            p_start = tuple(float(v) for v in plan.get("startPositionMeters", art.root_object.location))
            p_end = tuple(float(v) for v in plan.get("endPositionMeters", p_start))
            r_start = tuple(math.radians(float(v)) for v in plan.get("startRotationEulerDeg", [0, 0, 0]))
            r_end = tuple(math.radians(float(v)) for v in plan.get("endRotationEulerDeg", [0, 0, 0]))
            s_start = tuple(float(v) for v in plan.get("startScale", [1, 1, 1]))
            s_end = tuple(float(v) for v in plan.get("endScale", s_start))

            obj = art.root_object
            moved = False

            if _vecs_differ(p_start, p_end) or _vecs_differ(tuple(obj.location), p_start):
                obj.location = p_start
                obj.keyframe_insert(data_path="location", frame=f1)
                if f2 > f1:
                    obj.location = p_end
                    obj.keyframe_insert(data_path="location", frame=f2)
                moved = True

            if _vecs_differ(r_start, r_end) or _vecs_differ(tuple(obj.rotation_euler), r_start):
                obj.rotation_euler = r_start
                obj.keyframe_insert(data_path="rotation_euler", frame=f1)
                if f2 > f1:
                    obj.rotation_euler = r_end
                    obj.keyframe_insert(data_path="rotation_euler", frame=f2)
                moved = True

            if _vecs_differ(s_start, s_end) or _vecs_differ(tuple(obj.scale), s_start):
                obj.scale = s_start
                obj.keyframe_insert(data_path="scale", frame=f1)
                if f2 > f1:
                    obj.scale = s_end
                    obj.keyframe_insert(data_path="scale", frame=f2)
                moved = True

            if moved:
                _apply_fcurve_easing(obj, f1, f2, interp, easing)
                applied_transforms += 1

            # Windowed parent-child relationship via CHILD_OF constraint
            parent_id = plan.get("parentAssetId")
            if isinstance(parent_id, str) and parent_id in asset_id_to_art:
                parent_art = asset_id_to_art[parent_id]
                if parent_art.root_object != obj:
                    _add_windowed_constraint(
                        obj,
                        "CHILD_OF",
                        parent_art.root_object,
                        f"SF_Parent_{shot_id}_{parent_id}",
                        f1,
                        f2,
                        total_frames,
                    )
                    applied_constraints += 1

            # Explicit object constraint (TRACK_TO / COPY_LOCATION / CHILD_OF)
            ctype = str(plan.get("constraintType", "NONE"))
            ctarget_id = plan.get("constraintTargetAssetId")
            if (
                ctype in ("TRACK_TO", "COPY_LOCATION", "CHILD_OF")
                and isinstance(ctarget_id, str)
                and ctarget_id in asset_id_to_art
            ):
                target_art = asset_id_to_art[ctarget_id]
                if target_art.root_object != obj:
                    _add_windowed_constraint(
                        obj,
                        ctype,
                        target_art.root_object,
                        f"SF_{ctype}_{shot_id}_{ctarget_id}",
                        f1,
                        f2,
                        total_frames,
                    )
                    applied_constraints += 1

    notes.append(
        f"Applied AI Animation Director blueprint ({len(shots)} shots, {applied_transforms} keyed transforms, {applied_constraints} constraints)."
    )
    return notes
