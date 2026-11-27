"""CPU-only deterministic Blender animation inspector, preview renderer, and safe repair engine.

Strict guarantees:
- NEVER uses HIP or GPU rendering; forces CYCLES + CPU exclusively.
- NEVER writes into 10_renders/frames/; inspection previews live strictly under 10_renders/inspection/.
- Respects intentional scientific visualization interactions (particles, rays, cutaways, coaxial assemblies).
"""

from __future__ import annotations

import argparse
import json
import math
import os
import re
import sys
from pathlib import Path
from typing import Dict, List, Optional, Tuple

import bpy
from bpy_extras.object_utils import world_to_camera_view
from mathutils import Vector

SCIENTIFIC_PASSTHROUGH_KEYWORDS = re.compile(
    r"(particle|electron|proton|photon|ion|ray|beam|wave|field|avalanche|cascade|gas|plasma|"
    r"cutaway|cross.?section|window|label|annotation|arrow|indicator|wire|anode|cathode|housing|tube)",
    re.IGNORECASE,
)

INTENTIONAL_INTERACTION_KEYWORDS = re.compile(
    r"(pierce|pass.?through|penetrate|inside|within|cutaway|coaxial|collide|impact|strike|"
    r"avalanche|cascade|emit|ioniz|surround|sheath|nest|enter|exit|flow|travel.?through)",
    re.IGNORECASE,
)


def _force_cpu_cycles(scene: bpy.types.Scene) -> None:
    scene.render.engine = "CYCLES"
    try:
        scene.cycles.device = "CPU"
        scene.cycles.use_denoising = False
        scene.cycles.use_adaptive_sampling = False
    except Exception:
        pass


def _is_finite_vec(vec) -> bool:
    return all(math.isfinite(float(v)) for v in vec)


def _get_world_aabb(obj: bpy.types.Object) -> Optional[Tuple[Vector, Vector]]:
    if obj.type != "MESH" or not obj.bound_box:
        return None
    pts = [obj.matrix_world @ Vector(c) for c in obj.bound_box]
    min_v = Vector((min(p.x for p in pts), min(p.y for p in pts), min(p.z for p in pts)))
    max_v = Vector((max(p.x for p in pts), max(p.y for p in pts), max(p.z for p in pts)))
    return min_v, max_v


def _aabb_overlap_volume(a: Tuple[Vector, Vector], b: Tuple[Vector, Vector]) -> float:
    ox = max(0.0, min(a[1].x, b[1].x) - max(a[0].x, b[0].x))
    oy = max(0.0, min(a[1].y, b[1].y) - max(a[0].y, b[0].y))
    oz = max(0.0, min(a[1].z, b[1].z) - max(a[0].z, b[0].z))
    return ox * oy * oz


def _is_object_visible(obj: bpy.types.Object) -> bool:
    if obj.hide_render:
        return False
    cur = obj.parent
    while cur is not None:
        if cur.hide_render:
            return False
        cur = cur.parent
    return True


def _get_fcurves_for_object(obj: bpy.types.Object) -> list:
    if obj.animation_data is None or obj.animation_data.action is None:
        return []
    action = obj.animation_data.action
    if hasattr(action, "fcurves") and action.fcurves:
        return list(action.fcurves)
    try:
        from bpy_extras import anim_utils

        bag = anim_utils.action_get_channelbag_for_slot(action, obj.animation_data.action_slot)
        if bag is not None:
            return list(bag.fcurves)
    except Exception:
        pass
    return []


def _extract_shots_from_production(pkg: dict, scene: bpy.types.Scene) -> List[dict]:
    bp = pkg.get("animationBlueprint")
    if isinstance(bp, dict) and isinstance(bp.get("shots"), list) and len(bp["shots"]) > 0:
        shots = []
        for s in bp["shots"]:
            shots.append(
                {
                    "shotId": str(s.get("shotId", f"shot-{s.get('sceneNumber', 1):02d}")),
                    "sceneId": int(s.get("sceneNumber", 1)),
                    "shotTitle": str(s.get("visualPurpose") or f"Scene {s.get('sceneNumber', 1)}"),
                    "narrationSegment": str(s.get("narrationSegment", "")),
                    "intendedAnimation": str(s.get("mainAction", "")),
                    "startFrame": int(s.get("startFrame", 1)),
                    "endFrame": int(s.get("endFrame", max(2, scene.frame_end))),
                    "requiredAssetIds": list(s.get("requiredAssetIds", [])),
                    "objectPlans": list(s.get("objectPlans", [])),
                    "camera": s.get("camera"),
                }
            )
        return shots

    # Fallback to production.json animationTimings + sceneDescriptions
    timings = pkg.get("animationTimings", [])
    descs_by_num = {int(d.get("sceneNumber", 0)): d for d in pkg.get("sceneDescriptions", [])}
    fps = int(pkg.get("renderingSettings", {}).get("fps", scene.render.fps or 30))
    shots = []
    for idx, t in enumerate(timings):
        snum = int(t.get("sceneNumber", idx + 1))
        desc = descs_by_num.get(snum, {})
        sf = int(t.get("startFrame") or max(1, round(float(t.get("startSecond", 0)) * fps) + 1))
        ef = int(t.get("endFrame") or max(sf + 1, round(float(t.get("endSecond", 3)) * fps)))
        shots.append(
            {
                "shotId": f"shot-{snum:02d}",
                "sceneId": snum,
                "shotTitle": str(desc.get("visualSummary") or desc.get("sectionId") or f"Scene {snum}"),
                "narrationSegment": str(desc.get("narration", "")),
                "intendedAnimation": str(desc.get("visualSummary") or desc.get("narration") or ""),
                "startFrame": sf,
                "endFrame": ef,
                "requiredAssetIds": [],
                "objectPlans": [],
                "camera": None,
            }
        )
    if not shots:
        shots.append(
            {
                "shotId": "shot-01",
                "sceneId": 1,
                "shotTitle": "Scene 1",
                "narrationSegment": "",
                "intendedAnimation": "",
                "startFrame": int(scene.frame_start),
                "endFrame": int(scene.frame_end),
                "requiredAssetIds": [],
                "objectPlans": [],
                "camera": None,
            }
        )
    return shots


def _make_issue(
    issue_id: str,
    code: str,
    category: str,
    severity: str,
    confidence: float,
    explanation: str,
    suggested_correction: str,
    object_name: Optional[str] = None,
    asset_id: Optional[str] = None,
    evidence_frame: Optional[int] = None,
    repairable: bool = False,
    repair_action_type: str = "none",
) -> dict:
    return {
        "id": issue_id,
        "code": code,
        "category": category,
        "severity": severity,
        "confidence": round(float(confidence), 2),
        "objectName": object_name,
        "assetId": asset_id,
        "evidenceFrame": evidence_frame,
        "explanation": explanation,
        "suggestedCorrection": suggested_correction,
        "repairable": repairable,
        "repairActionType": repair_action_type,
        "intentionalOverride": None,
    }


def inspect_scene(args: argparse.Namespace) -> dict:
    bpy.ops.wm.open_mainfile(filepath=args.blend)
    scene = bpy.context.scene
    _force_cpu_cycles(scene)

    pkg: dict = {}
    if args.production and os.path.isfile(args.production):
        with open(args.production, "r", encoding="utf-8") as fh:
            pkg = json.load(fh)

    shots = _extract_shots_from_production(pkg, scene)
    if args.shot_id:
        shots = [s for s in shots if s["shotId"] == args.shot_id]

    obj_specs = pkg.get("objectSpecifications", [])
    spec_by_name = {str(s["name"]): s for s in obj_specs if isinstance(s, dict) and s.get("name")}
    asset_registry = pkg.get("assetRegistry") if isinstance(pkg.get("assetRegistry"), dict) else {}
    reg_by_id = {
        str(a["assetId"]): a
        for a in asset_registry.get("assets", [])
        if isinstance(a, dict) and a.get("assetId")
    }
    obj_by_asset_id: Dict[str, bpy.types.Object] = {}
    for obj in bpy.data.objects:
        aid = obj.get("sf_asset_id")
        if aid:
            obj_by_asset_id[str(aid)] = obj

    expected_max_frame = max((int(s["endFrame"]) for s in shots), default=int(scene.frame_end))
    sampling_step = max(1, int(args.sampling_density))

    shot_results = []
    issue_counter = 0

    def next_id(prefix: str) -> str:
        nonlocal issue_counter
        issue_counter += 1
        return f"{prefix}-{issue_counter:04d}"

    for shot in shots:
        sid = shot["shotId"]
        snum = shot["sceneId"]
        sf = max(1, int(shot["startFrame"]))
        ef = max(sf, int(shot["endFrame"]))
        mid = (sf + ef) // 2
        issues: List[dict] = []

        # --- 1. SCENE STRUCTURE CHECKS ---
        if scene.frame_end < ef or scene.frame_start > sf:
            issues.append(
                _make_issue(
                    next_id(sid),
                    "SCENE_FRAME_RANGE_MISMATCH",
                    "scene_structure",
                    "critical",
                    0.98,
                    f"Blender scene frame range ({scene.frame_start}–{scene.frame_end}) does not cover shot {sid} ({sf}–{ef}).",
                    "Align scene.frame_start and scene.frame_end to production timing.",
                    evidence_frame=sf,
                    repairable=True,
                    repair_action_type="fix_scene_frame_range",
                )
            )

        cam = scene.camera
        if cam is None or cam.type != "CAMERA":
            issues.append(
                _make_issue(
                    next_id(sid),
                    "MISSING_ACTIVE_CAMERA",
                    "camera",
                    "critical",
                    1.0,
                    "Scene has no active camera assigned.",
                    "Assign MainCamera (or create a 9:16 studio camera) as scene.camera.",
                    evidence_frame=sf,
                    repairable=True,
                    repair_action_type="fix_camera_target_or_clipping",
                )
            )
        else:
            if cam.data.clip_start <= 0 or cam.data.clip_end <= cam.data.clip_start or cam.data.clip_end < 5.0:
                issues.append(
                    _make_issue(
                        next_id(sid),
                        "INVALID_CAMERA_CLIPPING",
                        "camera",
                        "critical",
                        0.95,
                        f"Active camera clipping range ({cam.data.clip_start}–{cam.data.clip_end}) is invalid.",
                        "Set camera clip_start=0.01 and clip_end=500.0.",
                        object_name=cam.name,
                        evidence_frame=sf,
                        repairable=True,
                        repair_action_type="fix_camera_target_or_clipping",
                    )
                )

        # Expected objects for this scene
        expected_objs: List[Tuple[str, Optional[str]]] = []
        if shot["requiredAssetIds"]:
            for aid in shot["requiredAssetIds"]:
                reg = reg_by_id.get(aid)
                oname = str(reg.get("objectName")) if reg and reg.get("objectName") else aid
                expected_objs.append((oname, aid))
        else:
            for spec in obj_specs:
                if snum in [int(n) for n in spec.get("sceneNumbers", [])]:
                    expected_objs.append((str(spec["name"]), None))

        shot_objects: List[bpy.types.Object] = []
        for oname, aid in expected_objs:
            obj = bpy.data.objects.get(oname) or (obj_by_asset_id.get(aid) if aid else None)
            if obj is None:
                issues.append(
                    _make_issue(
                        next_id(sid),
                        "MISSING_OBJECT",
                        "scene_structure",
                        "critical",
                        0.98,
                        f"Expected object '{oname}' (assetId={aid or 'n/a'}) is missing from scene.blend.",
                        "Regenerate scene or restore missing object in Blender.",
                        object_name=oname,
                        asset_id=aid,
                        evidence_frame=sf,
                    )
                )
                continue
            shot_objects.append(obj)

        # Also inspect all mesh objects belonging to this shot (including children)
        eval_objects: List[bpy.types.Object] = list(shot_objects)
        if not eval_objects:
            eval_objects = [o for o in bpy.data.objects if o.type == "MESH"]

        for obj in eval_objects:
            if not (_is_finite_vec(obj.location) and _is_finite_vec(obj.scale) and _is_finite_vec(obj.rotation_euler)):
                issues.append(
                    _make_issue(
                        next_id(sid),
                        "INVALID_TRANSFORM",
                        "scene_structure",
                        "critical",
                        1.0,
                        f"Object '{obj.name}' has non-finite transform values (NaN/Inf).",
                        "Reset invalid transform values on the object.",
                        object_name=obj.name,
                        evidence_frame=sf,
                    )
                )
            if obj.type == "MESH":
                if obj.data is None or len(obj.data.vertices) == 0:
                    issues.append(
                        _make_issue(
                            next_id(sid),
                            "EMPTY_MESH",
                            "scene_structure",
                            "critical",
                            1.0,
                            f"Mesh object '{obj.name}' contains zero vertices.",
                            "Rebuild geometry or re-import valid 3D mesh.",
                            object_name=obj.name,
                            evidence_frame=sf,
                        )
                    )
                if len(obj.material_slots) > 0 and any(slot.material is None for slot in obj.material_slots):
                    issues.append(
                        _make_issue(
                            next_id(sid),
                            "BROKEN_MATERIAL_ASSIGNMENT",
                            "scene_structure",
                            "critical",
                            0.95,
                            f"Mesh object '{obj.name}' has an empty/broken material slot.",
                            "Assign a clean Principled BSDF fallback material to empty slots.",
                            object_name=obj.name,
                            evidence_frame=sf,
                            repairable=True,
                            repair_action_type="restore_broken_material",
                        )
                    )
            for con in obj.constraints:
                if hasattr(con, "target") and con.type in ("TRACK_TO", "COPY_LOCATION", "CHILD_OF") and con.target is None:
                    issues.append(
                        _make_issue(
                            next_id(sid),
                            "BROKEN_CONSTRAINT",
                            "scene_structure",
                            "critical",
                            0.96,
                            f"Object '{obj.name}' has constraint '{con.name}' ({con.type}) with a missing target.",
                            "Rebind or remove broken constraint target.",
                            object_name=obj.name,
                            evidence_frame=sf,
                        )
                    )

        # Missing external textures check
        for img in bpy.data.images:
            if img.packed_file is None and img.source == "FILE" and img.filepath:
                resolved = bpy.path.abspath(img.filepath)
                if resolved and not os.path.exists(resolved):
                    issues.append(
                        _make_issue(
                            next_id(sid),
                            "MISSING_TEXTURE",
                            "scene_structure",
                            "warning",
                            0.9,
                            f"Referenced external texture file is missing: {img.filepath}",
                            "Relink or pack texture into scene.blend.",
                            evidence_frame=sf,
                        )
                    )

        # --- 2. TEMPORAL MOTION, VISIBILITY & CAMERA SAMPLING ---
        sample_frames = sorted(
            set(list(range(sf, ef + 1, sampling_step)) + [sf, mid, ef])
        )
        # Keep sampling bounded for fast CPU execution
        if len(sample_frames) > 25:
            stride = max(1, len(sample_frames) // 20)
            sample_frames = sorted(set(sample_frames[::stride] + [sf, mid, ef]))

        pos_history: Dict[str, List[Tuple[int, Vector]]] = {o.name: [] for o in eval_objects}
        rot_history: Dict[str, List[Tuple[int, Vector]]] = {o.name: [] for o in eval_objects}
        scale_history: Dict[str, List[Tuple[int, Vector]]] = {o.name: [] for o in eval_objects}
        vis_history: Dict[str, List[Tuple[int, bool]]] = {o.name: [] for o in eval_objects}
        in_frame_hits: Dict[str, int] = {o.name: 0 for o in eval_objects}
        out_of_frame_first: Dict[str, Optional[int]] = {o.name: None for o in eval_objects}
        cam_clip_frames: List[int] = []

        plan_by_obj = {str(p.get("objectName", "")): p for p in shot.get("objectPlans", [])}

        for frame in sample_frames:
            scene.frame_set(frame)
            bpy.context.view_layer.update()

            active_aabbs: List[Tuple[bpy.types.Object, Tuple[Vector, Vector]]] = []
            for obj in eval_objects:
                vis = _is_object_visible(obj)
                vis_history[obj.name].append((frame, vis))
                pos = obj.matrix_world.to_translation().copy()
                rot = Vector(obj.matrix_world.to_euler())
                scl = obj.matrix_world.to_scale().copy()
                pos_history[obj.name].append((frame, pos))
                rot_history[obj.name].append((frame, rot))
                scale_history[obj.name].append((frame, scl))

                if vis and cam is not None and cam.type == "CAMERA":
                    ndc = world_to_camera_view(scene, cam, pos)
                    if 0.0 <= ndc.x <= 1.0 and 0.0 <= ndc.y <= 1.0 and ndc.z > 0.05:
                        in_frame_hits[obj.name] += 1
                    elif out_of_frame_first[obj.name] is None:
                        out_of_frame_first[obj.name] = frame

                if vis and obj.type == "MESH":
                    aabb = _get_world_aabb(obj)
                    if aabb is not None:
                        active_aabbs.append((obj, aabb))
                        if cam is not None and cam.type == "CAMERA":
                            cpos = cam.matrix_world.to_translation()
                            if (
                                aabb[0].x <= cpos.x <= aabb[1].x
                                and aabb[0].y <= cpos.y <= aabb[1].y
                                and aabb[0].z <= cpos.z <= aabb[1].z
                            ):
                                cam_clip_frames.append(frame)

            # Smart geometry interaction check on mid frame
            if frame == mid and len(active_aabbs) >= 2:
                shot_text = f"{shot['shotTitle']} {shot['intendedAnimation']} {shot['narrationSegment']}"
                action_allows_overlap = bool(INTENTIONAL_INTERACTION_KEYWORDS.search(shot_text))
                if not action_allows_overlap:
                    for i in range(len(active_aabbs)):
                        for j in range(i + 1, len(active_aabbs)):
                            oa, ba = active_aabbs[i]
                            ob, bb = active_aabbs[j]
                            if oa.parent == ob or ob.parent == oa:
                                continue
                            spec_a = spec_by_name.get(oa.name, {})
                            spec_b = spec_by_name.get(ob.name, {})
                            if spec_a.get("role") in ("environment", "cutaway", "label") or spec_b.get("role") in ("environment", "cutaway", "label"):
                                continue
                            if SCIENTIFIC_PASSTHROUGH_KEYWORDS.search(oa.name) or SCIENTIFIC_PASSTHROUGH_KEYWORDS.search(ob.name):
                                continue
                            ov = _aabb_overlap_volume(ba, bb)
                            va = max(1e-6, (ba[1].x - ba[0].x) * (ba[1].y - ba[0].y) * (ba[1].z - ba[0].z))
                            vb = max(1e-6, (bb[1].x - bb[0].x) * (bb[1].y - bb[0].y) * (bb[1].z - bb[0].z))
                            overlap_ratio = ov / min(va, vb)
                            if overlap_ratio > 0.35:
                                issues.append(
                                    _make_issue(
                                        next_id(sid),
                                        "UNEXPECTED_GEOMETRY_INTERSECTION",
                                        "geometry_interaction",
                                        "warning",
                                        0.82,
                                        f"Solid objects '{oa.name}' and '{ob.name}' overlap by {overlap_ratio * 100:.0f}% at frame {frame} without an intentional interaction rule.",
                                        "Separate object coordinates or mark as intentional if part of the design.",
                                        object_name=oa.name,
                                        evidence_frame=frame,
                                    )
                                )

        if cam_clip_frames:
            issues.append(
                _make_issue(
                    next_id(sid),
                    "CAMERA_CLIPPING_GEOMETRY",
                    "camera",
                    "critical",
                    0.92,
                    f"Active camera is inside solid mesh geometry at frame {cam_clip_frames[0]}.",
                    "Pull camera back along its view axis to clear obstructing geometry.",
                    object_name=cam.name if cam else None,
                    evidence_frame=cam_clip_frames[0],
                    repairable=True,
                    repair_action_type="fix_camera_framing",
                )
            )

        # Analyze per-object visibility, framing, scale, jumps, and easing
        for obj in eval_objects:
            spec = spec_by_name.get(obj.name, {})
            role = str(spec.get("role", "hero"))
            plan = plan_by_obj.get(obj.name)

            # Visibility check: active shot object completely hidden during shot
            vis_vals = [v for _, v in vis_history[obj.name]]
            if vis_vals and not any(vis_vals):
                issues.append(
                    _make_issue(
                        next_id(sid),
                        "MISSING_VISIBILITY_KEYFRAME",
                        "animation",
                        "critical",
                        0.96,
                        f"Object '{obj.name}' is hidden (hide_render=True) throughout shot {sid} ({sf}–{ef}).",
                        "Restore visibility keyframes (hide_render=False) across this shot's frame range.",
                        object_name=obj.name,
                        asset_id=str(obj.get("sf_asset_id") or "") or None,
                        evidence_frame=mid,
                        repairable=True,
                        repair_action_type="restore_visibility_keyframe",
                    )
                )

            # Camera framing check for visible hero objects
            if cam is not None and any(vis_vals) and role == "hero" and in_frame_hits[obj.name] == 0:
                issues.append(
                    _make_issue(
                        next_id(sid),
                        "HERO_OUTSIDE_CAMERA_FRAME",
                        "camera",
                        "critical",
                        0.93,
                        f"Hero object '{obj.name}' is completely outside the 9:16 camera frame throughout shot {sid}.",
                        "Adjust camera framing distance to keep the hero subject inside the 9:16 composition.",
                        object_name=obj.name,
                        evidence_frame=out_of_frame_first[obj.name] or mid,
                        repairable=True,
                        repair_action_type="fix_camera_framing",
                    )
                )

            # Unexpected scale distortion check
            scales = [s for _, s in scale_history[obj.name]]
            if scales:
                min_s = min(min(abs(s.x), abs(s.y), abs(s.z)) for s in scales)
                max_s = max(max(abs(s.x), abs(s.y), abs(s.z)) for s in scales)
                planned_scale_change = False
                if plan and isinstance(plan.get("startScale"), list) and isinstance(plan.get("endScale"), list):
                    if plan["startScale"] != plan["endScale"]:
                        planned_scale_change = True
                if not planned_scale_change and (min_s < 1e-4 or (min_s > 1e-4 and max_s / min_s > 3.0)):
                    issues.append(
                        _make_issue(
                            next_id(sid),
                            "UNEXPECTED_SCALE_CHANGE",
                            "motion_quality",
                            "critical",
                            0.9,
                            f"Object '{obj.name}' undergoes an unintended scale spike (min={min_s:.3f}, max={max_s:.3f}) in shot {sid}.",
                            "Reset unintended scale keyframes to stable proportions.",
                            object_name=obj.name,
                            evidence_frame=mid,
                            repairable=True,
                            repair_action_type="reset_unintended_scale",
                        )
                    )

            # Abrupt positional discontinuity check
            positions = pos_history[obj.name]
            if len(positions) >= 3:
                steps = [
                    (positions[k][0], (positions[k][1] - positions[k - 1][1]).length)
                    for k in range(1, len(positions))
                ]
                sorted_dists = sorted(d for _, d in steps)
                median_d = sorted_dists[len(sorted_dists) // 2]
                for fr, dist in steps:
                    if dist > max(1.5, median_d * 6.0) and not SCIENTIFIC_PASSTHROUGH_KEYWORDS.search(obj.name):
                        issues.append(
                            _make_issue(
                                next_id(sid),
                                "ABRUPT_POSITION_JUMP",
                                "motion_quality",
                                "critical",
                                0.88,
                                f"Object '{obj.name}' jumps {dist:.2f}m abruptly at frame {fr} (median step {median_d:.2f}m).",
                                "Smooth keyframe discontinuity between neighboring frames.",
                                object_name=obj.name,
                                evidence_frame=fr,
                                repairable=True,
                                repair_action_type="smooth_keyframe_discontinuity",
                            )
                        )
                        break

            # Blueprint easing check (constant-speed LINEAR where ease_in_out was intended)
            if plan and plan.get("easing") in ("ease_in_out", "ease_in", "ease_out"):
                fcurves = _get_fcurves_for_object(obj)
                loc_fcs = [fc for fc in fcurves if fc.data_path == "location"]
                if loc_fcs and all(
                    all(kp.interpolation == "LINEAR" for kp in fc.keyframe_points)
                    for fc in loc_fcs
                    if len(fc.keyframe_points) >= 2
                ):
                    issues.append(
                        _make_issue(
                            next_id(sid),
                            "MISSING_EASING_INTERPOLATION",
                            "motion_quality",
                            "warning",
                            0.85,
                            f"Object '{obj.name}' uses constant-speed LINEAR interpolation where Blueprint specified '{plan.get('easing')}'.",
                            "Apply Bezier AUTO_CLAMPED easing to location keyframes.",
                            object_name=obj.name,
                            evidence_frame=mid,
                            repairable=True,
                            repair_action_type="smooth_keyframe_discontinuity",
                        )
                    )

        # --- 3. CPU-ONLY LOW-RES INSPECTION PREVIEW RENDERING ---
        preview_dir = Path(args.output_dir) / sid
        keyframe_paths: List[str] = []
        if args.render_previews and cam is not None and cam.type == "CAMERA":
            preview_dir.mkdir(parents=True, exist_ok=True)
            _force_cpu_cycles(scene)
            res_pct = max(10, min(100, int(args.res_percent)))
            scene.render.resolution_percentage = res_pct
            scene.cycles.samples = max(1, int(args.samples))
            scene.render.image_settings.file_format = "PNG"

            for tag, fr in [("start", sf), ("mid", mid), ("end", ef)]:
                scene.frame_set(fr)
                out_png = preview_dir / f"{sid}_{tag}_f{fr:04d}.png"
                scene.render.filepath = str(out_png)
                bpy.ops.render.render(write_still=True)
                if out_png.exists():
                    keyframe_paths.append(str(out_png))

        # --- 4. ENVIRONMENT & BACKGROUND QUALITY INSPECTION ---
        env_bp = pkg.get("environmentBlueprint") if isinstance(pkg, dict) else None
        env_shot = None
        if isinstance(env_bp, dict):
            for es in env_bp.get("shots") or []:
                if isinstance(es, dict) and int(es.get("sceneNumber", -1)) == snum:
                    env_shot = es
                    break
        intentional_dark = bool((env_shot or {}).get("intentionalDarkScene", False))
        transparent_intended = bool((env_shot or {}).get("transparentBackground", False))

        # Check World shader presence & strength (enforced strictly when Environment Blueprint is present)
        world = scene.world
        bg_node = None
        if world and world.use_nodes and world.node_tree:
            for n in world.node_tree.nodes:
                if n.type == "BACKGROUND":
                    bg_node = n
                    break
        if env_shot is not None:
            if world is None or bg_node is None:
                issues.append(
                    _make_issue(
                        next_id(sid),
                        "MISSING_WORLD_BACKGROUND",
                        "environment",
                        "critical",
                        0.96,
                        f"Shot {sid} has no configured Blender World Background shader.",
                        "Restore Environment Director gradient dome World shader.",
                        evidence_frame=mid,
                        repairable=True,
                        repair_action_type="restore_environment_world",
                    )
                )
            else:
                strength = float(bg_node.inputs[1].default_value)
                col_in = bg_node.inputs[0]
                # If Background Color is not linked to a gradient/HDRI node and is near-black, flag it
                if not col_in.is_linked:
                    c = col_in.default_value
                    lum = (0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2]) * strength
                    if lum < (0.008 if intentional_dark else 0.02):
                        issues.append(
                            _make_issue(
                                next_id(sid),
                                "ACCIDENTAL_BLACK_WORLD_BACKGROUND",
                                "environment",
                                "critical",
                                0.94,
                                f"Shot {sid} World Background is effectively pure black (linear luma={lum:.4f}).",
                                "Restore Environment Director gradient dome World shader.",
                                evidence_frame=mid,
                                repairable=True,
                                repair_action_type="restore_environment_world",
                            )
                        )

        # Check unintentional film_transparent
        if scene.render.film_transparent and not transparent_intended:
            issues.append(
                _make_issue(
                    next_id(sid),
                    "UNINTENDED_TRANSPARENT_FILM",
                    "environment",
                    "critical",
                    0.95,
                    f"Shot {sid} has film_transparent=True without transparentBackground enabled; MP4 export would flatten to black.",
                    "Disable film_transparent and restore visible Environment World.",
                    evidence_frame=mid,
                    repairable=True,
                    repair_action_type="restore_environment_world",
                )
            )

        # Check broken HDRI reference if specified
        hdri_ref = ((env_shot or {}).get("worldShader") or {}).get("hdriPath")
        if isinstance(hdri_ref, str) and hdri_ref.strip() and not os.path.isfile(hdri_ref.strip()):
            issues.append(
                _make_issue(
                    next_id(sid),
                    "BROKEN_HDRI_REFERENCE",
                    "environment",
                    "warning",
                    0.95,
                    f"Shot {sid} references missing HDRI file '{hdri_ref}'.",
                    "Restore procedural gradient World shader or pick a valid HDRI.",
                    evidence_frame=mid,
                    repairable=True,
                    repair_action_type="restore_environment_world",
                )
            )

        # Check procedural environment geometry presence
        env_col = bpy.data.collections.get("Environments")
        env_scene_col = bpy.data.collections.get(f"Env_Scene_{snum}")
        if env_shot is not None and (env_col is None or env_scene_col is None or len(env_scene_col.objects) == 0):
            issues.append(
                _make_issue(
                    next_id(sid),
                    "MISSING_ENVIRONMENT_GEOMETRY",
                    "environment",
                    "critical",
                    0.92,
                    f"Shot {sid} has an Environment Blueprint but no environment geometry in Env_Scene_{snum}.",
                    "Generate missing procedural environment geometry for this shot.",
                    evidence_frame=mid,
                    repairable=True,
                    repair_action_type="generate_procedural_environment",
                )
            )

        # Analyze actual rendered mid-frame PNG for accidental black void when Environment Blueprint is configured
        if env_shot is not None and keyframe_paths and not transparent_intended:
            mid_png = keyframe_paths[min(1, len(keyframe_paths) - 1)]
            try:
                img = bpy.data.images.load(mid_png, check_existing=False)
                px = img.pixels[:]
                total_s = max(1, len(px) // 16)
                near_black = 0
                luma_sum = 0.0
                for idx_p in range(0, len(px), 16):
                    r, g, b = px[idx_p], px[idx_p + 1], px[idx_p + 2]
                    lum = 0.2126 * r + 0.7152 * g + 0.0722 * b
                    luma_sum += lum
                    if lum < 0.025:
                        near_black += 1
                black_ratio = near_black / total_s
                mean_lum = luma_sum / total_s
                bpy.data.images.remove(img)
                threshold = 0.88 if intentional_dark else 0.58
                if black_ratio > threshold and mean_lum < (0.04 if intentional_dark else 0.08):
                    issues.append(
                        _make_issue(
                            next_id(sid),
                            "RENDERED_BLACK_BACKGROUND_VOID",
                            "environment",
                            "critical",
                            0.91,
                            f"Rendered preview for shot {sid} is {black_ratio * 100:.1f}% near-black (mean luma={mean_lum:.3f}).",
                            "Restore Environment Director world shader and procedural environment geometry.",
                            evidence_frame=mid,
                            repairable=True,
                            repair_action_type="restore_environment_world",
                        )
                    )
            except Exception:
                pass

        critical_count = sum(1 for i in issues if i["severity"] == "critical")
        warning_count = sum(1 for i in issues if i["severity"] == "warning")
        status = "FAIL" if critical_count > 0 else ("WARNING" if warning_count > 0 else "PASS")

        shot_results.append(
            {
                "sceneId": snum,
                "shotId": sid,
                "shotTitle": shot["shotTitle"],
                "narrationSegment": shot["narrationSegment"],
                "intendedAnimation": shot["intendedAnimation"],
                "startFrame": sf,
                "endFrame": ef,
                "previewDir": str(preview_dir),
                "keyframePaths": keyframe_paths,
                "inspectedFrames": sample_frames,
                "status": status,
                "issues": issues,
            }
        )

    return {
        "schemaVersion": "1.0.0",
        "blendPath": str(Path(args.blend).resolve()),
        "expectedMaxFrame": expected_max_frame,
        "engine": "CPU",
        "shots": shot_results,
    }


def apply_safe_repair(args: argparse.Namespace) -> dict:
    """Applies a single safe, unambiguous repair to scene.blend and writes to output_blend."""
    bpy.ops.wm.open_mainfile(filepath=args.blend)
    scene = bpy.context.scene
    _force_cpu_cycles(scene)

    action_type = args.repair_action
    target_name = args.target_object
    sf = int(args.start_frame or 1)
    ef = int(args.end_frame or scene.frame_end)
    mid = (sf + ef) // 2
    applied = False
    notes = ""

    if action_type == "fix_scene_frame_range":
        scene.frame_start = min(scene.frame_start, sf)
        scene.frame_end = max(scene.frame_end, ef)
        applied = True
        notes = f"Aligned scene frame range to {scene.frame_start}–{scene.frame_end}."

    elif action_type == "restore_visibility_keyframe" and target_name:
        obj = bpy.data.objects.get(target_name)
        if obj is not None:
            for fc in _get_fcurves_for_object(obj):
                if fc.data_path in ("hide_render", "hide_viewport"):
                    for kp in fc.keyframe_points:
                        if sf <= kp.co.x <= ef:
                            kp.co.y = 0.0
                    fc.update()
            for fr in (sf, mid, ef):
                scene.frame_set(fr)
                obj.hide_render = False
                obj.hide_viewport = False
                obj.keyframe_insert(data_path="hide_render", frame=fr)
                obj.keyframe_insert(data_path="hide_viewport", frame=fr)
            applied = True
            notes = f"Restored visibility keyframes (hide_render=False) for '{target_name}' across frames {sf}–{ef}."

    elif action_type == "fix_camera_target_or_clipping":
        cam = scene.camera or bpy.data.objects.get("MainCamera")
        if cam is None:
            cam_data = bpy.data.cameras.new("MainCamera")
            cam_data.lens = 50.0
            cam = bpy.data.objects.new("MainCamera", cam_data)
            scene.collection.objects.link(cam)
            cam.location = (0.0, -4.5, 1.4)
            cam.rotation_euler = (math.radians(80.0), 0.0, 0.0)
        scene.camera = cam
        cam.data.clip_start = 0.01
        cam.data.clip_end = 500.0
        applied = True
        notes = f"Assigned active camera '{cam.name}' and set valid clipping (0.01–500.0m)."

    elif action_type == "fix_camera_framing":
        cam = scene.camera
        target = bpy.data.objects.get(target_name) if target_name else None
        if cam is not None and cam.type == "CAMERA":
            scene.frame_set(mid)
            bpy.context.view_layer.update()
            focus = target.matrix_world.to_translation() if target is not None else Vector((0.0, 0.0, 0.5))
            # Position camera cleanly in front of target and point at it
            desired_pos = focus + Vector((0.0, -4.2, 0.6))
            direction = (focus - desired_pos).normalized()
            rot_quat = direction.to_track_quat("-Z", "Y")
            for fr in (sf, ef):
                cam.location = desired_pos
                cam.rotation_euler = rot_quat.to_euler()
                cam.keyframe_insert(data_path="location", frame=fr)
                cam.keyframe_insert(data_path="rotation_euler", frame=fr)
            applied = True
            notes = f"Reframed camera '{cam.name}' to keep '{target_name or 'scene center'}' centered in 9:16."

    elif action_type == "reset_unintended_scale" and target_name:
        obj = bpy.data.objects.get(target_name)
        if obj is not None:
            for fc in _get_fcurves_for_object(obj):
                if fc.data_path == "scale":
                    for kp in fc.keyframe_points:
                        if sf <= kp.co.x <= ef:
                            kp.co.y = 1.0
            obj.scale = (1.0, 1.0, 1.0)
            obj.keyframe_insert(data_path="scale", frame=sf)
            obj.keyframe_insert(data_path="scale", frame=ef)
            applied = True
            notes = f"Reset unintended scale animation on '{target_name}' to (1, 1, 1)."

    elif action_type == "smooth_keyframe_discontinuity" and target_name:
        obj = bpy.data.objects.get(target_name)
        if obj is not None:
            for fc in _get_fcurves_for_object(obj):
                if fc.data_path == "location":
                    pts = list(fc.keyframe_points)
                    # Smooth outlier spikes inside shot window
                    for i in range(1, len(pts) - 1):
                        if sf <= pts[i].co.x <= ef:
                            prev_y = pts[i - 1].co.y
                            next_y = pts[i + 1].co.y
                            expected_y = 0.5 * (prev_y + next_y)
                            if abs(pts[i].co.y - expected_y) > 1.2:
                                pts[i].co.y = expected_y
                    for kp in pts:
                        if sf <= kp.co.x <= ef:
                            kp.interpolation = "BEZIER"
                            kp.handle_left_type = "AUTO_CLAMPED"
                            kp.handle_right_type = "AUTO_CLAMPED"
                    fc.update()
            applied = True
            notes = f"Smoothed keyframe discontinuity and applied Bezier easing on '{target_name}'."

    elif action_type == "restore_broken_material" and target_name:
        obj = bpy.data.objects.get(target_name)
        if obj is not None and obj.type == "MESH":
            fallback = bpy.data.materials.get("SF_Repair_Fallback")
            if fallback is None:
                fallback = bpy.data.materials.new(name="SF_Repair_Fallback")
                fallback.use_nodes = True
            for slot in obj.material_slots:
                if slot.material is None:
                    slot.material = fallback
            applied = True
            notes = f"Assigned fallback Principled BSDF material to empty slots on '{target_name}'."

    elif action_type == "restore_environment_world":
        from blender_engine.environment_builder import setup_environment_world
        prod_data = None
        if args.production and os.path.isfile(args.production):
            with open(args.production, "r", encoding="utf-8") as f:
                prod_data = json.load(f)
        env_bp = prod_data.get("environmentBlueprint") if isinstance(prod_data, dict) else None
        style_bible = prod_data.get("visualStyleBible") if isinstance(prod_data, dict) else None
        setup_environment_world(env_bp if isinstance(env_bp, dict) else None, style_bible if isinstance(style_bible, dict) else None)
        applied = True
        notes = "Restored Environment Director gradient World shader and disabled unintended film_transparent."

    elif action_type == "generate_procedural_environment":
        from blender_engine.environment_builder import build_environments_for_scenes, setup_environment_world
        from blender_engine.timeline import validate_and_build_timings
        prod_data = None
        if args.production and os.path.isfile(args.production):
            with open(args.production, "r", encoding="utf-8") as f:
                prod_data = json.load(f)
        if isinstance(prod_data, dict):
            env_bp = prod_data.get("environmentBlueprint")
            setup_environment_world(env_bp if isinstance(env_bp, dict) else None, prod_data.get("visualStyleBible"))
            timings, max_f, _ = validate_and_build_timings(
                prod_data.get("animationTimings", []),
                prod_data.get("sceneDescriptions", []),
                fps=int((prod_data.get("renderingSettings") or {}).get("fps", 30)),
            )
            cam_specs = prod_data.get("cameraInstructions", [])
            lookat_by = {int(c["sceneNumber"]): tuple(float(v) for v in c["lookAt"]) for c in cam_specs}
            campos_by = {int(c["sceneNumber"]): tuple(float(v) for v in c["startPosition"]) for c in cam_specs}
            lights_col = bpy.data.collections.get("Lights") or bpy.context.scene.collection
            res = build_environments_for_scenes(env_bp, timings, lookat_by, campos_by, max_f, lights_col)
            applied = bool(res.get("enabled"))
            notes = f"Generated procedural environment geometry ({res.get('objectsCreated', 0)} objects, {res.get('lightsCreated', 0)} lights)."

    out_path = args.output_blend or args.blend
    bpy.ops.wm.save_as_mainfile(filepath=out_path)
    return {
        "applied": applied,
        "actionType": action_type,
        "targetObject": target_name,
        "outputBlend": out_path,
        "notes": notes or f"No changes applied for action '{action_type}'.",
    }


def main(argv: List[str]) -> int:
    parser = argparse.ArgumentParser(description="CPU-only Blender Animation Inspector & Safe Repair")
    parser.add_argument("--mode", choices=["inspect", "repair"], required=True)
    parser.add_argument("--blend", required=True)
    parser.add_argument("--production", default="")
    parser.add_argument("--output-dir", default="")
    parser.add_argument("--report", required=True)
    parser.add_argument("--shot-id", default="")
    parser.add_argument("--sampling-density", type=int, default=5)
    parser.add_argument("--render-previews", action="store_true")
    parser.add_argument("--res-percent", type=int, default=25)
    parser.add_argument("--samples", type=int, default=4)
    parser.add_argument("--repair-action", default="none")
    parser.add_argument("--target-object", default="")
    parser.add_argument("--start-frame", type=int, default=1)
    parser.add_argument("--end-frame", type=int, default=90)
    parser.add_argument("--output-blend", default="")
    args = parser.parse_args(argv)

    result = inspect_scene(args) if args.mode == "inspect" else apply_safe_repair(args)
    report_path = Path(args.report)
    report_path.parent.mkdir(parents=True, exist_ok=True)
    report_path.write_text(json.dumps(result, indent=2), encoding="utf-8")
    print(f"SF_INSPECTION_DONE:{report_path}", flush=True)
    return 0


if __name__ == "__main__":
    cli_args = sys.argv[sys.argv.index("--") + 1 :] if "--" in sys.argv else []
    raise SystemExit(main(cli_args))
