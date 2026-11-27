"""Cross-platform Blender 5.3 Character Rig, Retargeting, NLA Sequencing & Ground Contact engine.

Works identically on Linux and Windows using CPU-only Blender Python APIs.
"""

from __future__ import annotations

import math
import re
from typing import Dict, List, Optional, Tuple

import bpy
from mathutils import Vector


# Canonical humanoid bone patterns (Mixamo, Rigify, generic humanoid, Gobkit)
_HUMANOID_BONE_PATTERNS: Dict[str, List[re.Pattern]] = {
    "hips": [re.compile(r"(^|[:._-])(hips?|pelvis|root_?hip|cog)($|[:._-])", re.I)],
    "spine": [re.compile(r"(^|[:._-])(spine|spine1|spine_01|torso|waist)($|[:._-])", re.I)],
    "chest": [re.compile(r"(^|[:._-])(chest|spine2|spine_02|upper_?chest|ribcage)($|[:._-])", re.I)],
    "neck": [re.compile(r"(^|[:._-])(neck|neck_01)($|[:._-])", re.I)],
    "head": [re.compile(r"(^|[:._-])(head|skull)($|[:._-])", re.I)],
    "leftUpperArm": [re.compile(r"(left|l[._-]).*(upper_?arm|arm|shoulder_?upper|bicep)", re.I), re.compile(r"(upper_?arm|arm)[._-]?l$", re.I)],
    "leftLowerArm": [re.compile(r"(left|l[._-]).*(fore_?arm|lower_?arm|elbow)", re.I), re.compile(r"(fore_?arm|lower_?arm)[._-]?l$", re.I)],
    "leftHand": [re.compile(r"(left|l[._-]).*(hand|wrist)", re.I), re.compile(r"(hand|wrist)[._-]?l$", re.I)],
    "rightUpperArm": [re.compile(r"(right|r[._-]).*(upper_?arm|arm|shoulder_?upper|bicep)", re.I), re.compile(r"(upper_?arm|arm)[._-]?r$", re.I)],
    "rightLowerArm": [re.compile(r"(right|r[._-]).*(fore_?arm|lower_?arm|elbow)", re.I), re.compile(r"(fore_?arm|lower_?arm)[._-]?r$", re.I)],
    "rightHand": [re.compile(r"(right|r[._-]).*(hand|wrist)", re.I), re.compile(r"(hand|wrist)[._-]?r$", re.I)],
    "leftUpperLeg": [re.compile(r"(left|l[._-]).*(up_?leg|upper_?leg|thigh)", re.I), re.compile(r"(thigh|up_?leg|upper_?leg)[._-]?l$", re.I)],
    "leftLowerLeg": [re.compile(r"(left|l[._-]).*(leg|lower_?leg|shin|calf|knee)", re.I), re.compile(r"(shin|calf|lower_?leg)[._-]?l$", re.I)],
    "leftFoot": [re.compile(r"(left|l[._-]).*(foot|ankle)", re.I), re.compile(r"(foot|ankle)[._-]?l$", re.I)],
    "rightUpperLeg": [re.compile(r"(right|r[._-]).*(up_?leg|upper_?leg|thigh)", re.I), re.compile(r"(thigh|up_?leg|upper_?leg)[._-]?r$", re.I)],
    "rightLowerLeg": [re.compile(r"(right|r[._-]).*(leg|lower_?leg|shin|calf|knee)", re.I), re.compile(r"(shin|calf|lower_?leg)[._-]?r$", re.I)],
    "rightFoot": [re.compile(r"(right|r[._-]).*(foot|ankle)", re.I), re.compile(r"(foot|ankle)[._-]?r$", re.I)],
}


def map_action_name_to_canonical(raw_name: str) -> str:
    s = raw_name.lower()
    if re.search(r"(idle|breathe|wait|rest)", s):
        return "idle"
    if re.search(r"(walk|stroll|march|patrol)", s):
        return "walking"
    if re.search(r"(run|sprint|jog|dash)", s):
        return "running"
    if re.search(r"(talk|speak|explain|chat|present)", s):
        return "talking"
    if re.search(r"(point|aim|gesture|indicate)", s):
        return "pointing"
    if re.search(r"(wave|greet|hello|salute)", s):
        return "waving"
    if re.search(r"(sit|seated)", s):
        return "sitting"
    if re.search(r"(stand|rise)", s):
        return "standing"
    if re.search(r"(pick|grab|lift|carry)", s):
        return "picking_up"
    if re.search(r"(work|type|build|repair|operate)", s):
        return "working"
    if re.search(r"(react|surprise|hit|hurt|nod|cheer)", s):
        return "reacting"
    if re.search(r"(turn|rotate|pivot)", s):
        return "turning"
    if re.search(r"(jump|hop|leap)", s):
        return "jumping"
    if re.search(r"(fall|drop|dead|die|death)", s):
        return "falling"
    if re.search(r"(dance|groove)", s):
        return "dancing"
    if re.search(r"(attack|fight|punch|kick|slash|strike)", s):
        return "fighting"
    return "other"


def inspect_armature_skeleton(armature_obj: Optional[bpy.types.Object]) -> Optional[dict]:
    """Inspects an Armature object and builds canonical humanoid bone mapping + rig family."""
    if armature_obj is None or armature_obj.type != "ARMATURE" or armature_obj.data is None:
        return None

    bone_names = [b.name for b in armature_obj.data.bones]
    lower_joined = " ".join(b.lower() for b in bone_names)

    rig_family = "unknown"
    if "mixamorig" in lower_joined:
        rig_family = "mixamo"
    elif "def-spine" in lower_joined or "org-spine" in lower_joined:
        rig_family = "rigify"
    elif any(k in lower_joined for k in ("tail", "paw", "hoof", "muzzle")) and "hand" not in lower_joined:
        rig_family = "quadruped"

    mapping: Dict[str, str] = {}
    used_bones = set()
    for canonical, patterns in _HUMANOID_BONE_PATTERNS.items():
        for bname in bone_names:
            if bname in used_bones:
                continue
            if any(p.search(bname) for p in patterns):
                mapping[canonical] = bname
                used_bones.add(bname)
                break

    confidence = round(len(mapping) / max(1, len(_HUMANOID_BONE_PATTERNS)), 3)
    if rig_family == "unknown":
        if confidence >= 0.45:
            rig_family = "humanoid_generic"
        elif len(bone_names) >= 3:
            rig_family = "gobkit_armature"

    return {
        "armatureName": armature_obj.name,
        "boneCount": len(bone_names),
        "boneNames": bone_names[:120],
        "rigFamily": rig_family,
        "humanoidMapping": mapping,
        "mappingConfidence": confidence,
    }


def _get_action_fcurves(action: bpy.types.Action) -> list:
    """Blender 5.x layered-action compatible F-curve accessor."""
    if hasattr(action, "fcurves") and action.fcurves is not None:
        try:
            return list(action.fcurves)
        except Exception:
            pass
    curves = []
    try:
        for layer in getattr(action, "layers", []):
            for strip in getattr(layer, "strips", []):
                for bag in getattr(strip, "channelbags", []):
                    curves.extend(list(bag.fcurves))
    except Exception:
        pass
    return curves


def extract_embedded_animations(fps: float = 24.0) -> List[dict]:
    """Extracts all named Blender Actions present in the current scene."""
    clips: List[dict] = []
    for action in bpy.data.actions:
        if action.users == 0 and len(_get_action_fcurves(action)) == 0:
            continue
        f_start, f_end = action.frame_range
        start_f = int(round(f_start))
        end_f = max(start_f, int(round(f_end)))
        fcurves = _get_action_fcurves(action)
        has_root_motion = any(
            fc.data_path == "location" or ('pose.bones["' in fc.data_path and fc.data_path.endswith('"].location'))
            for fc in fcurves
        )
        clips.append(
            {
                "name": action.name,
                "canonicalAction": map_action_name_to_canonical(action.name),
                "startFrame": start_f,
                "endFrame": end_f,
                "fps": int(round(fps)),
                "durationSeconds": round((end_f - start_f + 1) / max(1.0, fps), 3),
                "hasRootMotion": bool(has_root_motion),
                "source": "embedded",
            }
        )
    return clips


def check_rig_compatibility(
    source_skeleton: dict,
    target_skeleton: dict,
) -> dict:
    """Evaluates whether an animation from source_skeleton can be safely applied/retargeted to target_skeleton."""
    src_bones = set(source_skeleton.get("boneNames") or [])
    tgt_bones = set(target_skeleton.get("boneNames") or [])
    if not src_bones or not tgt_bones:
        return {"compatible": False, "mode": "incompatible", "confidence": 0.0, "boneMap": {}, "reason": "Empty skeleton."}

    # 1. Exact bone name match
    direct_overlap = src_bones & tgt_bones
    direct_ratio = len(direct_overlap) / max(1, min(len(src_bones), len(tgt_bones)))
    if direct_ratio >= 0.7:
        return {
            "compatible": True,
            "mode": "direct",
            "confidence": round(direct_ratio, 3),
            "boneMap": {b: b for b in sorted(direct_overlap)},
            "reason": f"Direct skeleton match ({len(direct_overlap)} matching bones).",
        }

    # 2. Canonical humanoid bone mapping retarget
    src_map = source_skeleton.get("humanoidMapping") or {}
    tgt_map = target_skeleton.get("humanoidMapping") or {}
    bone_map: Dict[str, str] = {}
    for canonical, src_b in src_map.items():
        if canonical in tgt_map:
            bone_map[src_b] = tgt_map[canonical]

    retarget_conf = round(len(bone_map) / max(1, min(len(src_map), len(tgt_map), 10)), 3) if bone_map else 0.0
    if len(bone_map) >= 6 and retarget_conf >= 0.65:
        return {
            "compatible": True,
            "mode": "retarget",
            "confidence": retarget_conf,
            "boneMap": bone_map,
            "reason": f"Safe humanoid retargeting mapped {len(bone_map)} core bones.",
        }

    return {
        "compatible": False,
        "mode": "incompatible",
        "confidence": retarget_conf,
        "boneMap": bone_map,
        "reason": f"Incompatible rigs ({source_skeleton.get('rigFamily')} -> {target_skeleton.get('rigFamily')}, only {len(bone_map)} mapped bones); rejected safely.",
    }


def retarget_action_to_armature(
    source_action: bpy.types.Action,
    source_skeleton: dict,
    target_armature: bpy.types.Object,
) -> Tuple[Optional[bpy.types.Action], dict]:
    """Safely retargets a compatible Action onto target_armature by remapping pose bone F-curve paths."""
    target_skeleton = inspect_armature_skeleton(target_armature)
    if target_skeleton is None:
        return None, {"compatible": False, "reason": "Target object is not a valid Armature."}

    compat = check_rig_compatibility(source_skeleton, target_skeleton)
    if not compat["compatible"]:
        return None, compat

    new_action = source_action.copy()
    new_action.name = f"{source_action.name}_retargeted_{target_armature.name}"
    bone_map: Dict[str, str] = compat["boneMap"]

    if compat["mode"] == "retarget":
        bone_re = re.compile(r'pose\.bones\["([^"]+)"\]')
        for fc in _get_action_fcurves(new_action):
            m = bone_re.search(fc.data_path)
            if m:
                src_b = m.group(1)
                if src_b in bone_map:
                    fc.data_path = fc.data_path.replace(
                        f'pose.bones["{src_b}"]',
                        f'pose.bones["{bone_map[src_b]}"]',
                    )

    return new_action, compat


def snap_character_to_ground(
    root_obj: bpy.types.Object,
    mesh_objects: List[bpy.types.Object],
    ground_z: float = 0.0,
) -> float:
    """Computes world min-Z of character meshes and shifts root_obj so feet rest cleanly on ground_z."""
    bpy.context.view_layer.update()
    min_z = float("inf")
    for obj in mesh_objects:
        if obj.type != "MESH" or not obj.bound_box:
            continue
        for corner in obj.bound_box:
            wz = (obj.matrix_world @ Vector(corner)).z
            if wz < min_z:
                min_z = wz
    if not math.isfinite(min_z):
        return 0.0
    delta_z = float(ground_z) - min_z
    root_obj.location.z += delta_z
    bpy.context.view_layer.update()
    return round(delta_z, 4)


def build_character_nla_sequence(
    armature_obj: bpy.types.Object,
    root_obj: bpy.types.Object,
    sequence_steps: List[dict],
    manifest_animations: Optional[List[dict]] = None,
) -> dict:
    """Organizes character animation clips into Blender NLA strips with smooth blending, looping, and root motion.

    Supports both multi-action GLB/FBX files AND single-timeline manifest-range models (e.g. Gobkit).
    """
    if armature_obj is None or armature_obj.type != "ARMATURE":
        return {"applied": False, "stripsCreated": 0, "notes": "No armature found."}

    if armature_obj.animation_data is None:
        armature_obj.animation_data_create()

    base_action = armature_obj.animation_data.action
    if base_action is None and len(bpy.data.actions) > 0:
        base_action = bpy.data.actions[0]

    manifest_by_name = {
        str(a.get("name", "")).lower(): a
        for a in (manifest_animations or [])
        if isinstance(a, dict) and a.get("name")
    }
    actions_by_name = {a.name.lower(): a for a in bpy.data.actions}

    # Clear active action so NLA tracks drive evaluation cleanly
    armature_obj.animation_data.action = None
    track = armature_obj.animation_data.nla_tracks.new()
    track.name = f"{armature_obj.name}_Performance"

    strips_created = 0
    clip_names_used: List[str] = []

    for idx, step in enumerate(sequence_steps):
        if not isinstance(step, dict):
            continue
        req_clip = str(step.get("clipName") or step.get("action") or "idle").strip().lower()
        start_f = int(step.get("startFrame", 1))
        end_f = max(start_f + 1, int(step.get("endFrame", start_f + 30)))
        blend_f = max(0, min(12, int(step.get("blendFrames", 6))))
        loop = bool(step.get("loop", True))

        chosen_action = None
        action_start = None
        action_end = None

        # 1. Exact or canonical match in embedded Blender actions
        if req_clip in actions_by_name:
            chosen_action = actions_by_name[req_clip]
        else:
            for aname, act in actions_by_name.items():
                if req_clip in aname or map_action_name_to_canonical(aname) == map_action_name_to_canonical(req_clip):
                    chosen_action = act
                    break

        # 2. Manifest frame-range match (e.g. Gobkit idle: 0..29, attack: 30..59)
        if base_action is not None and manifest_by_name:
            m_entry = manifest_by_name.get(req_clip)
            if m_entry is None:
                for mname, mval in manifest_by_name.items():
                    if req_clip in mname or map_action_name_to_canonical(mname) == map_action_name_to_canonical(req_clip):
                        m_entry = mval
                        break
            if m_entry is not None:
                chosen_action = base_action
                action_start = float(m_entry.get("startFrame", m_entry.get("from", 0)))
                action_end = float(m_entry.get("endFrame", m_entry.get("to", 29)))

        if chosen_action is None:
            chosen_action = base_action
        if chosen_action is None:
            continue

        try:
            strip = track.strips.new(
                name=f"Step_{idx + 1}_{req_clip}",
                start=start_f,
                action=chosen_action,
            )
            if action_start is not None and action_end is not None and action_end > action_start:
                strip.action_frame_start = action_start
                strip.action_frame_end = action_end
            clip_len = max(1.0, strip.action_frame_end - strip.action_frame_start)
            target_len = max(1.0, float(end_f - start_f))
            if loop and target_len > clip_len:
                strip.repeat = target_len / clip_len
            else:
                strip.frame_end = float(end_f)
            strip.blend_in = float(blend_f)
            strip.blend_out = float(blend_f)
            strip.extrapolation = "HOLD"
            strips_created += 1
            clip_names_used.append(f"{req_clip} ({start_f}-{end_f})")
        except Exception:
            continue

        # Optional root-motion forward displacement along character's facing axis
        move_dist = float(step.get("moveDistanceMeters") or 0.0)
        if abs(move_dist) > 1e-4:
            root_obj.keyframe_insert(data_path="location", frame=start_f)
            root_obj.location.y += move_dist
            root_obj.keyframe_insert(data_path="location", frame=end_f)

    return {
        "applied": strips_created > 0,
        "stripsCreated": strips_created,
        "clips": clip_names_used,
    }


def inspect_character_rig_quality(
    armature_obj: Optional[bpy.types.Object],
    mesh_objects: List[bpy.types.Object],
    ground_z: float = 0.0,
) -> dict:
    """Deterministic CPU character QC: checks broken rigs, floating/sinking feet, and scale."""
    issues: List[dict] = []
    skeleton = inspect_armature_skeleton(armature_obj)
    if armature_obj is not None and (skeleton is None or skeleton["boneCount"] == 0):
        issues.append({"code": "BROKEN_RIG", "severity": "critical", "message": "Armature contains 0 bones."})

    bpy.context.view_layer.update()
    min_z = float("inf")
    max_z = float("-inf")
    for obj in mesh_objects:
        if obj.type != "MESH" or not obj.bound_box:
            continue
        for corner in obj.bound_box:
            wz = (obj.matrix_world @ Vector(corner)).z
            min_z = min(min_z, wz)
            max_z = max(max_z, wz)

    height = (max_z - min_z) if (math.isfinite(min_z) and math.isfinite(max_z)) else 0.0
    foot_offset = (min_z - ground_z) if math.isfinite(min_z) else 0.0
    if math.isfinite(min_z):
        if foot_offset > 0.12:
            issues.append({"code": "FLOATING_CHARACTER", "severity": "warning", "message": f"Character feet float {foot_offset:.2f}m above ground."})
        elif foot_offset < -0.12:
            issues.append({"code": "SINKING_FEET", "severity": "warning", "message": f"Character feet sink {abs(foot_offset):.2f}m below ground."})
    if height > 0 and (height < 0.05 or height > 12.0):
        issues.append({"code": "UNUSUAL_CHARACTER_SCALE", "severity": "warning", "message": f"Unusual character height ({height:.2f}m)."})

    return {
        "valid": not any(i["severity"] == "critical" for i in issues),
        "skeleton": skeleton,
        "heightMeters": round(height, 3),
        "footOffsetMeters": round(foot_offset, 4),
        "issues": issues,
    }
