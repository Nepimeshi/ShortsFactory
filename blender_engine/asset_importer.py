"""CPU-only 3D asset validator and Blender scene importer for Shorts Factory.

Supports GLB, glTF, FBX, OBJ, and BLEND files without using HIP or GPU rendering.
"""

from __future__ import annotations

import argparse
import json
import math
import os
import sys
from pathlib import Path
from typing import Dict, List, Optional, Tuple

import bpy
from mathutils import Vector

REPO_ROOT = str(Path(__file__).resolve().parent.parent)
if REPO_ROOT not in sys.path:
    sys.path.insert(0, REPO_ROOT)

from blender_engine.character_rig import (
    build_character_nla_sequence,
    extract_embedded_animations,
    inspect_armature_skeleton,
    snap_character_to_ground,
)
from blender_engine.geometry_registry import BuiltObjectArtifact


SUPPORTED_MODEL_EXTENSIONS = {".glb", ".gltf", ".fbx", ".obj", ".blend"}


def _import_file_into_scene(file_path: str) -> List[bpy.types.Object]:
    """Imports a supported 3D file into the current Blender scene and returns newly added objects."""
    path_obj = Path(file_path)
    if not path_obj.exists() or not path_obj.is_file():
        raise FileNotFoundError(f"Asset file not found: {file_path}")

    ext = path_obj.suffix.lower()
    if ext not in SUPPORTED_MODEL_EXTENSIONS:
        raise ValueError(f"Unsupported 3D asset format: {ext}")

    before_names = set(bpy.data.objects.keys())

    if ext in (".glb", ".gltf"):
        bpy.ops.import_scene.gltf(filepath=str(path_obj))
    elif ext == ".fbx":
        bpy.ops.import_scene.fbx(filepath=str(path_obj))
    elif ext == ".obj":
        if hasattr(bpy.ops.wm, "obj_import"):
            bpy.ops.wm.obj_import(filepath=str(path_obj))
        else:
            bpy.ops.import_scene.obj(filepath=str(path_obj))
    elif ext == ".blend":
        with bpy.data.libraries.load(str(path_obj), link=False) as (data_from, data_to):
            data_to.objects = list(data_from.objects)
        for obj in data_to.objects:
            if obj is not None:
                bpy.context.scene.collection.objects.link(obj)

    added = [bpy.data.objects[name] for name in bpy.data.objects.keys() if name not in before_names]
    return added


def _compute_world_bounds(
    objects: List[bpy.types.Object],
) -> Tuple[Vector, Vector]:
    bpy.context.view_layer.update()
    min_v = Vector((float("inf"), float("inf"), float("inf")))
    max_v = Vector((float("-inf"), float("-inf"), float("-inf")))
    found = False

    for obj in objects:
        if obj.type != "MESH" or not obj.bound_box:
            continue
        for corner in obj.bound_box:
            world_pt = obj.matrix_world @ Vector(corner)
            min_v.x = min(min_v.x, world_pt.x)
            min_v.y = min(min_v.y, world_pt.y)
            min_v.z = min(min_v.z, world_pt.z)
            max_v.x = max(max_v.x, world_pt.x)
            max_v.y = max(max_v.y, world_pt.y)
            max_v.z = max(max_v.z, world_pt.z)
            found = True

    if not found:
        return Vector((0.0, 0.0, 0.0)), Vector((0.0, 0.0, 0.0))
    return min_v, max_v


def validate_asset_file_cpu(file_path: str) -> dict:
    """Validates an external 3D model on CPU inside a clean empty Blender scene."""
    errors: List[str] = []
    warnings: List[str] = []

    bpy.ops.wm.read_factory_settings(use_empty=True)
    # Explicitly force CPU-only evaluation (never touch HIP/GPU)
    try:
        bpy.context.scene.render.engine = "CYCLES"
        bpy.context.scene.cycles.device = "CPU"
    except Exception:
        pass

    file_integrity_ok = False
    added: List[bpy.types.Object] = []
    try:
        added = _import_file_into_scene(file_path)
        file_integrity_ok = True
    except Exception as exc:
        errors.append(f"Import failed: {exc}")

    meshes = [o for o in added if o.type == "MESH" and o.data is not None]
    mesh_count = len(meshes)
    polygon_count = sum(len(o.data.polygons) for o in meshes)

    if file_integrity_ok and mesh_count == 0:
        errors.append("Imported file contains zero mesh objects.")
    if file_integrity_ok and polygon_count == 0:
        errors.append("Imported meshes contain zero polygons.")

    material_names_set = set()
    for obj in meshes:
        for slot in obj.material_slots:
            if slot.material is not None:
                material_names_set.add(slot.material.name)
    material_names = sorted(material_names_set)
    if file_integrity_ok and mesh_count > 0 and len(material_names) == 0:
        warnings.append("Model has no assigned materials; fallback studio material may be applied.")

    missing_textures: List[str] = []
    base_dir = Path(file_path).resolve().parent
    for img in bpy.data.images:
        if img.packed_file is not None:
            continue
        if img.source != "FILE":
            continue
        raw_path = bpy.path.abspath(img.filepath)
        if not raw_path:
            continue
        resolved = Path(raw_path)
        if not resolved.is_absolute():
            resolved = (base_dir / resolved).resolve()
        if not resolved.exists():
            missing_textures.append(img.filepath)

    if missing_textures:
        warnings.append(f"{len(missing_textures)} referenced texture file(s) missing on disk.")

    min_v, max_v = _compute_world_bounds(meshes)
    dims = max_v - min_v
    dimensions_meters = [
        round(max(0.0, float(dims.x)), 4),
        round(max(0.0, float(dims.y)), 4),
        round(max(0.0, float(dims.z)), 4),
    ]
    center = (min_v + max_v) * 0.5
    origin_meters = [
        round(float(center.x), 4),
        round(float(center.y), 4),
        round(float(center.z), 4),
    ]

    if file_integrity_ok and max(dimensions_meters) <= 1e-6:
        errors.append("Model has degenerate zero bounding-box dimensions.")

    if polygon_count > 450_000:
        warnings.append(
            f"High polygon count ({polygon_count:,}); consider light variant or decimation for faster CPU renders."
        )

    armatures = [o for o in added if o.type == "ARMATURE"]
    primary_armature = armatures[0] if armatures else None
    skeleton_meta = inspect_armature_skeleton(primary_armature)
    embedded_anims = extract_embedded_animations(fps=float(bpy.context.scene.render.fps or 24))

    return {
        "valid": len(errors) == 0 and file_integrity_ok,
        "engine": "CPU",
        "fileIntegrityOk": file_integrity_ok,
        "meshCount": mesh_count,
        "polygonCount": int(polygon_count),
        "materialCount": len(material_names),
        "materialNames": material_names,
        "missingTextures": missing_textures,
        "dimensionsMeters": dimensions_meters,
        "originMeters": origin_meters,
        "orientationEulerDeg": [0.0, 0.0, 0.0],
        "optimized": False,
        "rigged": primary_armature is not None and (skeleton_meta or {}).get("boneCount", 0) > 0,
        "animated": len(embedded_anims) > 0,
        "skeleton": skeleton_meta,
        "animations": embedded_anims,
        "errors": errors,
        "warnings": warnings,
    }


def import_external_asset_into_scene(
    spec: dict,
    local_model_path: str,
    collection: bpy.types.Collection,
    fallback_mat: Optional[bpy.types.Material] = None,
) -> BuiltObjectArtifact:
    """Imports a validated external 3D asset into the target scene collection.

    - Parents imported objects under a clean Empty root named `spec['name']`.
    - Centers and scales UNIFORMLY (preserving aspect ratio, never distorting proportions)
      to fit `spec['dimensionsMeters']` and moves to `spec['positionMeters']`.
    - Returns a standard BuiltObjectArtifact so Animation Director keyframes work identically.
    """
    added = _import_file_into_scene(local_model_path)
    meshes = [o for o in added if o.type == "MESH" and o.data is not None]
    if not meshes:
        for obj in added:
            bpy.data.objects.remove(obj, do_unlink=True)
        raise ValueError(f"Imported model contained no meshes: {local_model_path}")

    # Move all imported objects exclusively into the scene's collection
    for obj in added:
        for col in list(obj.users_collection):
            col.objects.unlink(obj)
        collection.objects.link(obj)
        if obj.type == "MESH" and fallback_mat is not None and len(obj.material_slots) == 0:
            obj.data.materials.append(fallback_mat)

    min_v, max_v = _compute_world_bounds(meshes)
    dims = max_v - min_v
    center = (min_v + max_v) * 0.5

    name = str(spec["name"])
    target_pos = tuple(float(v) for v in spec.get("positionMeters", [0.0, 0.0, 0.0]))
    target_dims = [max(0.01, float(v)) for v in spec.get("dimensionsMeters", [1.0, 1.0, 1.0])]

    root = bpy.data.objects.new(name, None)
    root.empty_display_type = "PLAIN_AXES"
    root.empty_display_size = 0.08
    root.location = (0.0, 0.0, 0.0)
    collection.objects.link(root)

    # Parent top-level imported objects to root and center around origin
    top_level = [o for o in added if o.parent is None or o.parent not in added]
    for obj in top_level:
        obj.location = obj.location - center
        obj.parent = root

    # Uniform scale factor (preserves proportions — never distorts aspect ratio!)
    max_src = max(float(dims.x), float(dims.y), float(dims.z), 1e-6)
    max_tgt = max(target_dims)
    uniform_scale = max_tgt / max_src
    if math.isfinite(uniform_scale) and uniform_scale > 1e-4:
        root.scale = (uniform_scale, uniform_scale, uniform_scale)

    root.location = target_pos
    root["sf_external_model_path"] = str(local_model_path)

    # If this imported asset has an Armature (rigged/animated character), apply ground contact & NLA sequence
    armatures = [o for o in added if o.type == "ARMATURE"]
    if armatures:
        primary_arm = armatures[0]
        root["sf_is_character"] = True
        root["sf_armature_name"] = primary_arm.name
        if spec.get("groundZ") is not None:
            snap_character_to_ground(root, meshes, float(spec["groundZ"]))
        seq = spec.get("characterSequence")
        if isinstance(seq, list) and len(seq) > 0:
            build_character_nla_sequence(
                primary_arm,
                root,
                seq,
                manifest_animations=spec.get("manifestAnimations"),
            )

    primary_mat = None
    for m in meshes:
        if m.material_slots and m.material_slots[0].material is not None:
            primary_mat = m.material_slots[0].material
            break

    return BuiltObjectArtifact(
        name=name,
        geometry_type=f"imported:{Path(local_model_path).suffix.lstrip('.').lower()}",
        builder_family="external_asset",
        root_object=root,
        all_objects=[root] + added,
        sub_parts={o.name: o for o in meshes},
        primary_material=primary_mat or fallback_mat,
    )


def main(argv: List[str]) -> int:
    parser = argparse.ArgumentParser(description="CPU-only Blender 3D Asset Validator")
    parser.add_argument("--input", required=True, help="Path to 3D model file")
    parser.add_argument("--report", required=True, help="Output JSON report path")
    args = parser.parse_args(argv)

    report = validate_asset_file_cpu(args.input)
    report_path = Path(args.report)
    report_path.parent.mkdir(parents=True, exist_ok=True)
    report_path.write_text(json.dumps(report, indent=2), encoding="utf-8")
    print(f"SF_ASSET_VALIDATION:{json.dumps(report)}", flush=True)
    return 0 if report["valid"] else 2


if __name__ == "__main__":
    if "--" in sys.argv:
        cli_args = sys.argv[sys.argv.index("--") + 1 :]
    else:
        cli_args = []
    raise SystemExit(main(cli_args))
