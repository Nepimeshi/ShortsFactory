"""Main Blender 5.3 scene generator and headless render runner."""

from __future__ import annotations

import argparse
import json
import os
import sys
from pathlib import Path
from typing import Dict, List, Optional

import bpy

# Ensure parent repo root is importable when Blender invokes this script directly
REPO_ROOT = str(Path(__file__).resolve().parent.parent)
if REPO_ROOT not in sys.path:
    sys.path.insert(0, REPO_ROOT)

from blender_engine.animator import (
    apply_blueprint_animations,
    apply_scene_animations,
    keyframe_scene_visibility,
)
from blender_engine.asset_importer import import_external_asset_into_scene
from blender_engine.camera_system import build_camera_system, validate_camera_framing
from blender_engine.environment_builder import (
    build_environments_for_scenes,
    setup_environment_world,
)
from blender_engine.geometry_registry import BuiltObjectArtifact, UnsupportedGeometryError, build_object_from_spec
from blender_engine.lighting import build_scene_lights, setup_studio_world
from blender_engine.timeline import validate_and_build_timings


def emit_progress(stage: str, message: str, current: int = 0, total: int = 0) -> None:
    payload = {
        "stage": stage,
        "message": message,
        "current": current,
        "total": total,
    }
    print(f"SF_PROGRESS:{json.dumps(payload)}", flush=True)


def select_cycles_gpu_devices(devices) -> list:
    """Prefer discrete GPU devices and exclude integrated APU/CPU HIP devices when discrete exists."""
    non_cpu = [d for d in devices if d.type != "CPU"]
    if not non_cpu:
        return []
    discrete = [
        d
        for d in non_cpu
        if not any(
            marker in d.name.lower()
            for marker in ("processor", "ryzen", "apu", "radeon(tm) graphics", "uhd graphics")
        )
    ]
    return discrete if discrete else non_cpu


def clear_default_scene() -> None:
    bpy.ops.wm.read_factory_settings(use_empty=True)


def ensure_collection(name: str, parent: Optional[bpy.types.Collection] = None) -> bpy.types.Collection:
    col = bpy.data.collections.get(name)
    if col is None:
        col = bpy.data.collections.new(name)
        target_parent = parent if parent is not None else bpy.context.scene.collection
        target_parent.children.link(col)
    return col


def configure_render_settings(
    rendering_settings: dict,
    device_preference: str = "AUTO",
    engine_override: Optional[str] = None,
    samples_override: Optional[int] = None,
    res_scale: float = 1.0,
    enable_hiprt: Optional[bool] = None,
    selected_device_ids: Optional[List[str]] = None,
) -> dict:
    scene = bpy.context.scene
    requested_engine = (engine_override or rendering_settings.get("engine", "CYCLES")).upper()

    available_engines = {
        item.identifier for item in bpy.types.RenderSettings.bl_rna.properties["engine"].enum_items
    }
    if requested_engine == "CYCLES":
        scene.render.engine = "CYCLES"
    elif requested_engine in available_engines:
        scene.render.engine = requested_engine
    elif "BLENDER_EEVEE" in available_engines:
        scene.render.engine = "BLENDER_EEVEE"

    fps = int(rendering_settings.get("fps", 30))
    res_x = max(64, int(round(int(rendering_settings.get("resolutionX", 1080)) * res_scale)))
    res_y = max(64, int(round(int(rendering_settings.get("resolutionY", 1920)) * res_scale)))
    samples = int(samples_override or rendering_settings.get("samples", 64))

    scene.render.fps = fps
    scene.render.resolution_x = res_x
    scene.render.resolution_y = res_y
    scene.render.resolution_percentage = 100
    scene.render.use_persistent_data = False
    scene.render.image_settings.file_format = "PNG"
    if not scene.render.film_transparent:
        scene.render.image_settings.color_mode = "RGB"
    else:
        scene.render.image_settings.color_mode = "RGBA"

    # Color management
    desired_view = str(rendering_settings.get("colorManagement", "AgX"))
    try:
        available_views = {
            item.identifier
            for item in bpy.types.ColorManagedViewSettings.bl_rna.properties["view_transform"].enum_items
        }
        if desired_view in available_views:
            scene.view_settings.view_transform = desired_view
    except Exception:
        pass

    hiprt_flag = (
        bool(enable_hiprt)
        if enable_hiprt is not None
        else os.environ.get("SF_ENABLE_HIPRT", "0") == "1"
    )

    gpu_info = {
        "backend": "CPU",
        "deviceName": "CPU",
        "usedGpu": False,
        "hipRtEnabled": False,
        "detectedDevices": [],
    }

    if scene.render.engine == "CYCLES":
        scene.cycles.samples = samples
        scene.cycles.use_adaptive_sampling = True
        scene.cycles.use_denoising = True

        prefs = bpy.context.preferences.addons.get("cycles")
        if prefs and device_preference != "CPU":
            cprefs = prefs.preferences
            if device_preference in ("OPTIX", "CUDA", "HIP"):
                candidate_backends = (device_preference,)
            else:
                candidate_backends = ("OPTIX", "CUDA", "HIP", "ONEAPI")

            requested_id_set = {
                s.strip() for s in (selected_device_ids or []) if s and s.strip()
            }

            for backend in candidate_backends:
                try:
                    cprefs.compute_device_type = backend
                    if backend == "HIP" and hasattr(cprefs, "use_hiprt"):
                        cprefs.use_hiprt = hiprt_flag
                    cprefs.refresh_devices()
                    selected_gpus = select_cycles_gpu_devices(cprefs.devices)
                    if requested_id_set:
                        selected_gpus = [d for d in selected_gpus if d.id in requested_id_set]
                    if selected_gpus:
                        selected_ids = {d.id for d in selected_gpus}
                        for d in cprefs.devices:
                            d.use = d.id in selected_ids
                        scene.cycles.device = "GPU"
                        gpu_info = {
                            "backend": backend,
                            "deviceName": " + ".join(g.name for g in selected_gpus),
                            "usedGpu": True,
                            "hipRtEnabled": bool(getattr(cprefs, "use_hiprt", False)) if backend == "HIP" else False,
                            "detectedDevices": [
                                {"id": d.id, "name": d.name, "type": d.type, "use": bool(d.use)}
                                for d in cprefs.devices
                            ],
                        }
                        break
                except Exception:
                    continue

        if not gpu_info["usedGpu"]:
            scene.cycles.device = "CPU"

    return {
        "engine": scene.render.engine,
        "resolutionX": res_x,
        "resolutionY": res_y,
        "fps": fps,
        "samples": samples,
        "compute": gpu_info,
    }


def generate_scene_from_production(args: argparse.Namespace) -> dict:
    prod_path = Path(args.production).resolve()
    if not prod_path.exists():
        raise FileNotFoundError(f"production.json not found at {prod_path}")

    with prod_path.open("r", encoding="utf-8") as f:
        pkg = json.load(f)

    if pkg.get("schemaVersion") != "2.0.0":
        raise ValueError(f"Unsupported production.json schemaVersion: {pkg.get('schemaVersion')}")

    emit_progress("init", "Initializing Blender scene from production.json", 1, 6)
    clear_default_scene()
    style_bible = pkg.get("visualStyleBible")
    asset_registry = pkg.get("assetRegistry")
    animation_blueprint = pkg.get("animationBlueprint")
    environment_blueprint = pkg.get("environmentBlueprint")
    world_report = setup_environment_world(
        environment_blueprint if isinstance(environment_blueprint, dict) else None,
        style_bible if isinstance(style_bible, dict) else None,
    )

    render_cfg = configure_render_settings(
        pkg.get("renderingSettings", {}),
        device_preference=args.device,
        engine_override=args.engine,
        samples_override=args.samples,
        res_scale=args.res_scale,
        enable_hiprt=args.hip_rt,
        selected_device_ids=[s for s in (args.device_ids or "").split(",") if s.strip()] or None,
    )

    fps = render_cfg["fps"]
    timings, max_frame, timing_warnings = validate_and_build_timings(
        pkg.get("animationTimings", []),
        pkg.get("sceneDescriptions", []),
        fps=fps,
    )

    scene = bpy.context.scene
    scene.frame_start = 1
    scene.frame_end = max_frame

    # Organize Collections
    emit_progress("collections", "Creating scene, camera, light, and shared collections", 2, 6)
    scene_collections: Dict[int, bpy.types.Collection] = {}
    for snum in sorted(timings.keys()):
        scene_collections[snum] = ensure_collection(f"Scene {snum}")
    cameras_col = ensure_collection("Cameras")
    lights_col = ensure_collection("Lights")
    shared_col = ensure_collection("Shared Assets")

    # Build Objects via Geometry Registry
    emit_progress("geometry", "Generating procedural 3D geometry and Principled BSDF materials", 3, 6)
    object_specs = pkg.get("objectSpecifications", [])
    artifacts_by_name: Dict[str, BuiltObjectArtifact] = {}
    unsupported_errors: List[str] = []

    asset_by_name: Dict[str, dict] = {}
    if isinstance(asset_registry, dict):
        for a in asset_registry.get("assets", []):
            if isinstance(a, dict) and a.get("objectName"):
                asset_by_name[str(a["objectName"])] = a

    for spec in object_specs:
        scene_nums = [int(n) for n in spec.get("sceneNumbers", [])]
        if len(scene_nums) > 1 or spec.get("role") == "environment":
            target_col = shared_col
        elif len(scene_nums) == 1 and scene_nums[0] in scene_collections:
            target_col = scene_collections[scene_nums[0]]
        else:
            target_col = shared_col

        try:
            reg_entry = asset_by_name.get(spec["name"])
            local_model_path = None
            if isinstance(reg_entry, dict) and reg_entry.get("localModelPath"):
                local_model_path = str(reg_entry.get("localModelPath"))
            elif spec.get("localModelPath"):
                local_model_path = str(spec.get("localModelPath"))

            art = None
            if local_model_path and os.path.isfile(local_model_path):
                try:
                    art = import_external_asset_into_scene(spec, local_model_path, target_col)
                except Exception as imp_exc:
                    print(
                        f"SF_WARN: External asset import failed for {spec['name']} ({local_model_path}): {imp_exc}; falling back to procedural geometry.",
                        flush=True,
                    )
                    art = None

            if art is None:
                art = build_object_from_spec(spec, target_col)

            if reg_entry:
                art.root_object["sf_asset_id"] = str(reg_entry.get("assetId", ""))
                orient = reg_entry.get("orientationEulerDeg")
                if isinstance(orient, list) and len(orient) == 3:
                    import math
                    art.root_object.rotation_euler = tuple(math.radians(float(v)) for v in orient)
            artifacts_by_name[spec["name"]] = art
        except UnsupportedGeometryError as exc:
            unsupported_errors.append(str(exc))

    if unsupported_errors:
        raise RuntimeError("Unsupported geometry types encountered:\n" + "\n".join(unsupported_errors))

    # Build Cameras & Lights
    emit_progress("cameras_lights", "Configuring 9:16 cameras and scene lighting", 4, 6)
    cam_specs = pkg.get("cameraInstructions", [])
    bp_shots = animation_blueprint.get("shots") if isinstance(animation_blueprint, dict) else None
    main_cam, _target, scene_cams = build_camera_system(
        cam_specs,
        timings,
        cameras_col,
        render_cfg["resolutionX"],
        render_cfg["resolutionY"],
        blueprint_shots=bp_shots,
    )

    lookat_by_scene = {
        int(c["sceneNumber"]): tuple(float(v) for v in c["lookAt"])
        for c in cam_specs
    }
    cam_pos_by_scene = {
        int(c["sceneNumber"]): tuple(float(v) for v in c["startPosition"])
        for c in cam_specs
    }

    # Build Environment Director geometry & cinematic lighting if configured
    env_report = build_environments_for_scenes(
        environment_blueprint if isinstance(environment_blueprint, dict) else None,
        timings,
        lookat_by_scene,
        cam_pos_by_scene,
        max_frame,
        lights_col,
    )

    # Apply Depth of Field from Environment Blueprint if enabled
    if isinstance(environment_blueprint, dict):
        env_style = environment_blueprint.get("styleParams") or {}
        if env_style.get("depthOfFieldEnabled"):
            main_cam.data.dof.use_dof = True
            main_cam.data.dof.focus_object = _target
            main_cam.data.dof.aperture_fstop = max(1.4, min(8.0, float(env_style.get("dofFStop", 3.2))))

    created_lights = []
    if not env_report.get("enabled"):
        for sdesc in pkg.get("sceneDescriptions", []):
            snum = int(sdesc["sceneNumber"])
            timing = timings.get(snum)
            if timing is None:
                continue
            look_at = lookat_by_scene.get(snum, (0.0, 0.0, 1.0))
            created_lights.extend(
                build_scene_lights(
                    snum,
                    str(sdesc.get("lighting", "")),
                    look_at,
                    timing,
                    max_frame,
                    lights_col,
                )
            )

    # Compile Animations & Scene Visibility
    emit_progress("animation", "Compiling scene-relative keyframes and visibility isolation", 5, 6)
    keyframe_scene_visibility(artifacts_by_name, object_specs, timings, max_frame)
    anim_notes = apply_scene_animations(timings, artifacts_by_name)
    if isinstance(animation_blueprint, dict):
        anim_notes.extend(
            apply_blueprint_animations(
                animation_blueprint,
                asset_registry if isinstance(asset_registry, dict) else None,
                timings,
                artifacts_by_name,
                max_frame,
            )
        )
    framing_report = validate_camera_framing(
        scene, main_cam, timings, artifacts_by_name, object_specs
    )

    # Save .blend project
    out_blend = Path(args.output_blend).resolve()
    out_blend.parent.mkdir(parents=True, exist_ok=True)
    bpy.ops.wm.save_as_mainfile(filepath=str(out_blend))

    report = {
        "schemaVersion": "3.0.0",
        "projectId": pkg.get("projectId"),
        "blendPath": str(out_blend),
        "frameRange": {"start": 1, "end": max_frame, "fps": fps},
        "renderConfig": render_cfg,
        "collections": [c.name for c in bpy.data.collections],
        "objectsBuilt": [
            {
                "name": art.name,
                "geometryType": art.geometry_type,
                "builderFamily": art.builder_family,
                "meshOrChildCount": len(art.all_objects),
            }
            for art in artifacts_by_name.values()
        ],
        "sceneCameras": [c.name for c in scene_cams],
        "lightsCreated": len(created_lights) + int(env_report.get("lightsCreated", 0)),
        "worldReport": world_report,
        "environmentReport": env_report,
        "timingWarnings": timing_warnings,
        "animationNotes": anim_notes,
        "framingReport": framing_report,
    }

    if args.report:
        report_path = Path(args.report).resolve()
        report_path.parent.mkdir(parents=True, exist_ok=True)
        with report_path.open("w", encoding="utf-8") as f:
            json.dump(report, f, indent=2)

    emit_progress("complete", f"Saved {out_blend.name} ({len(artifacts_by_name)} objects)", 6, 6)
    return report


def render_previews_from_blend(args: argparse.Namespace) -> None:
    blend_path = Path(args.blend).resolve()
    if not blend_path.exists():
        raise FileNotFoundError(f"Blend file not found: {blend_path}")
    bpy.ops.wm.open_mainfile(filepath=str(blend_path))

    with Path(args.production).resolve().open("r", encoding="utf-8") as f:
        pkg = json.load(f)

    render_cfg = configure_render_settings(
        pkg.get("renderingSettings", {}),
        device_preference=args.device,
        engine_override=args.engine,
        samples_override=args.samples or 12,
        res_scale=args.res_scale or 0.5,
        enable_hiprt=args.hip_rt,
    )

    out_dir = Path(args.output_dir).resolve()
    out_dir.mkdir(parents=True, exist_ok=True)

    timings, _, _ = validate_and_build_timings(
        pkg.get("animationTimings", []),
        pkg.get("sceneDescriptions", []),
        fps=render_cfg["fps"],
    )

    scene = bpy.context.scene
    target_scenes = (
        {args.scene_number: timings[args.scene_number]}
        if args.scene_number is not None and args.scene_number in timings
        else timings
    )
    total = len(target_scenes)
    manifest: List[dict] = []

    for idx, (snum, timing) in enumerate(sorted(target_scenes.items()), start=1):
        frame = timing.midpoint_frame
        out_file = out_dir / f"scene_{snum:02d}_frame_{frame:04d}.png"
        emit_progress("preview", f"Rendering Scene {snum} preview (frame {frame})", idx, total)
        scene.frame_set(frame)
        scene.render.filepath = str(out_file)
        bpy.ops.render.render(write_still=True)
        entry = {
            "sceneNumber": snum,
            "frame": frame,
            "path": str(out_file),
            "engine": render_cfg["engine"],
            "deviceUsed": (
                f"{render_cfg['compute']['backend']}: {render_cfg['compute']['deviceName']}"
                if render_cfg["compute"]["usedGpu"]
                else "CPU"
            ),
            "backend": render_cfg["compute"]["backend"],
            "deviceName": render_cfg["compute"]["deviceName"],
            "usedGpu": render_cfg["compute"]["usedGpu"],
        }
        manifest.append(entry)

    if args.scene_number is not None:
        result_file = out_dir / f"scene_{args.scene_number:02d}_result.json"
        with result_file.open("w", encoding="utf-8") as f:
            json.dump(manifest[0] if manifest else {}, f, indent=2)
    else:
        with (out_dir / "previews.json").open("w", encoding="utf-8") as f:
            json.dump(manifest, f, indent=2)

    emit_progress("complete", f"Rendered {total} scene preview(s)", total, total)


def render_animation_from_blend(args: argparse.Namespace) -> None:
    blend_path = Path(args.blend).resolve()
    if not blend_path.exists():
        raise FileNotFoundError(f"Blend file not found: {blend_path}")
    bpy.ops.wm.open_mainfile(filepath=str(blend_path))

    with Path(args.production).resolve().open("r", encoding="utf-8") as f:
        pkg = json.load(f)

    render_cfg = configure_render_settings(
        pkg.get("renderingSettings", {}),
        device_preference=args.device,
        engine_override=args.engine,
        samples_override=args.samples,
        res_scale=args.res_scale or 1.0,
        enable_hiprt=args.hip_rt,
    )

    scene = bpy.context.scene
    start_f = args.start_frame if args.start_frame is not None else scene.frame_start
    end_f = args.end_frame if args.end_frame is not None else scene.frame_end
    if end_f < start_f:
        raise ValueError(f"Invalid render frame range: {start_f}..{end_f}")

    out_dir = Path(args.output_dir).resolve()
    out_dir.mkdir(parents=True, exist_ok=True)
    scene.frame_start = start_f
    scene.frame_end = end_f
    scene.render.filepath = str(out_dir / "frame_")

    total = end_f - start_f + 1
    rendered_frames = {"count": 0}

    def _on_frame_written(scn, _depsgraph=None):
        rendered_frames["count"] += 1
        emit_progress(
            "render",
            f"Rendered frame {scn.frame_current} ({rendered_frames['count']}/{total})",
            rendered_frames["count"],
            total,
        )

    bpy.app.handlers.render_write.append(_on_frame_written)
    try:
        emit_progress("render", f"Rendering frames {start_f}..{end_f} ({render_cfg['engine']})", 0, total)
        bpy.ops.render.render(animation=True)
    finally:
        if _on_frame_written in bpy.app.handlers.render_write:
            bpy.app.handlers.render_write.remove(_on_frame_written)
    emit_progress("complete", f"Rendered frames {start_f}..{end_f}", total, total)


def run_gpu_preflight(args: argparse.Namespace) -> None:
    """Render a minimal 64x64 1-sample sanity frame to verify HIP/GPU stability before real renders."""
    clear_default_scene()
    bpy.ops.mesh.primitive_cube_add(size=1.2, location=(0.0, 0.0, 0.0))
    bpy.ops.object.light_add(type="SUN", location=(2.0, -2.0, 4.0))
    bpy.ops.object.camera_add(location=(0.0, -3.5, 1.2), rotation=(1.35, 0.0, 0.0))
    scene = bpy.context.scene
    scene.camera = bpy.context.active_object

    render_cfg = configure_render_settings(
        {"engine": "CYCLES", "resolutionX": 64, "resolutionY": 64, "fps": 30, "samples": 1},
        device_preference=args.device,
        engine_override="CYCLES",
        samples_override=1,
        res_scale=1.0,
        enable_hiprt=args.hip_rt,
        selected_device_ids=[s for s in (args.device_ids or "").split(",") if s.strip()] or None,
    )
    scene.cycles.use_denoising = False
    scene.cycles.use_adaptive_sampling = False

    if not render_cfg["compute"].get("usedGpu"):
        raise RuntimeError(
            f"GPU preflight could not select a GPU compute device (compute={render_cfg['compute']})."
        )

    out_dir = Path(args.output_dir).resolve()
    out_dir.mkdir(parents=True, exist_ok=True)
    out_png = out_dir / "preflight_64x64.png"
    scene.render.filepath = str(out_png)
    bpy.ops.render.render(write_still=True)

    if not out_png.exists() or out_png.stat().st_size == 0:
        raise RuntimeError("GPU preflight render completed without writing preflight_64x64.png.")

    payload = {
        "ok": True,
        "path": str(out_png),
        "backend": render_cfg["compute"]["backend"],
        "deviceName": render_cfg["compute"]["deviceName"],
        "hipRtEnabled": render_cfg["compute"].get("hipRtEnabled", False),
        "usedGpu": True,
    }
    with (out_dir / "preflight_result.json").open("w", encoding="utf-8") as f:
        json.dump(payload, f, indent=2)
    print("SF_PREFLIGHT:" + json.dumps(payload), flush=True)


def parse_args() -> argparse.Namespace:
    argv = sys.argv
    if "--" in argv:
        argv = argv[argv.index("--") + 1 :]
    else:
        argv = []

    p = argparse.ArgumentParser(description="Shorts Factory Blender Engine")
    p.add_argument("--mode", choices=["generate", "preview", "render", "preflight"], required=True)
    p.add_argument("--production", default="")
    p.add_argument("--output-blend", default="")
    p.add_argument("--blend", default="")
    p.add_argument("--output-dir", default="")
    p.add_argument("--report", default="")
    p.add_argument("--device", choices=["AUTO", "GPU", "CPU", "OPTIX", "CUDA", "HIP"], default="AUTO")
    p.add_argument("--device-ids", default="")
    p.add_argument("--engine", default=None)
    p.add_argument("--samples", type=int, default=None)
    p.add_argument("--res-scale", type=float, default=1.0)
    p.add_argument("--start-frame", type=int, default=None)
    p.add_argument("--end-frame", type=int, default=None)
    p.add_argument("--scene-number", type=int, default=None)
    p.add_argument("--hip-rt", action="store_true", default=False)
    return p.parse_args(argv)


def main() -> None:
    args = parse_args()
    if args.mode == "generate":
        generate_scene_from_production(args)
    elif args.mode == "preview":
        render_previews_from_blend(args)
    elif args.mode == "render":
        render_animation_from_blend(args)
    elif args.mode == "preflight":
        run_gpu_preflight(args)


if __name__ == "__main__":
    main()
