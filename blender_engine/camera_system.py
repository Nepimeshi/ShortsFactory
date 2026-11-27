"""Camera rig builder, per-scene cameras, and 9:16 framing validation."""

from __future__ import annotations

from typing import Dict, List, Tuple

import bpy
from bpy_extras.object_utils import world_to_camera_view
from mathutils import Vector

from .geometry_registry import BuiltObjectArtifact
from .timeline import SceneTiming


def _set_interpolation(obj: bpy.types.Object, interp: str) -> None:
    if obj.animation_data is None or obj.animation_data.action is None:
        return
    try:
        from bpy_extras import anim_utils
        bag = anim_utils.action_get_channelbag_for_slot(
            obj.animation_data.action, obj.animation_data.action_slot
        )
        if bag is None:
            return
        for fc in bag.fcurves:
            for kp in fc.keyframe_points:
                kp.interpolation = interp
    except Exception:
        pass


def build_camera_system(
    camera_instructions: List[dict],
    timings: Dict[int, SceneTiming],
    cameras_collection: bpy.types.Collection,
    res_x: int,
    res_y: int,
    blueprint_shots: List[dict] | None = None,
) -> Tuple[bpy.types.Object, bpy.types.Object, List[bpy.types.Object]]:
    """Build animated MainCamera + CameraTarget plus named per-scene reference cameras."""
    target = bpy.data.objects.new("CameraTarget", None)
    target.empty_display_type = "SPHERE"
    target.empty_display_size = 0.05
    cameras_collection.objects.link(target)

    cam_data = bpy.data.cameras.new("MainCameraData")
    cam_data.sensor_fit = "AUTO"
    cam_data.clip_start = 0.02
    cam_data.clip_end = 100.0
    main_cam = bpy.data.objects.new("MainCamera", cam_data)
    cameras_collection.objects.link(main_cam)

    track = main_cam.constraints.new(type="TRACK_TO")
    track.target = target
    track.track_axis = "TRACK_NEGATIVE_Z"
    track.up_axis = "UP_Y"

    bp_cam_by_scene: Dict[int, dict] = {}
    for sh in blueprint_shots or []:
        if isinstance(sh, dict) and isinstance(sh.get("camera"), dict):
            bp_cam_by_scene[int(sh.get("sceneNumber", 0))] = sh["camera"]

    scene_cams: List[bpy.types.Object] = []
    sorted_cams = sorted(camera_instructions, key=lambda c: int(c["sceneNumber"]))
    easing_by_frame: Dict[int, str] = {}

    for idx, cspec in enumerate(sorted_cams):
        snum = int(cspec["sceneNumber"])
        timing = timings.get(snum)
        if timing is None:
            continue

        bp_cam = bp_cam_by_scene.get(snum)
        if bp_cam:
            start_pos = tuple(float(v) for v in bp_cam.get("startPositionMeters", cspec["startPosition"]))
            end_pos = tuple(float(v) for v in bp_cam.get("endPositionMeters", cspec["endPosition"]))
            look_at_start = tuple(float(v) for v in bp_cam.get("lookAtStartMeters", cspec["lookAt"]))
            look_at_end = tuple(float(v) for v in bp_cam.get("lookAtEndMeters", look_at_start))
            lens_start = float(bp_cam.get("lensMm", cspec.get("lensMm", 50.0)))
            lens_end = float(bp_cam.get("endLensMm", lens_start))
            easing_by_frame[timing.start_frame] = str(bp_cam.get("easing", "EASE_IN_OUT"))
        else:
            start_pos = tuple(float(v) for v in cspec["startPosition"])
            end_pos = tuple(float(v) for v in cspec["endPosition"])
            look_at_start = tuple(float(v) for v in cspec["lookAt"])
            look_at_end = look_at_start
            lens_start = float(cspec.get("lensMm", 50.0))
            lens_end = lens_start

        # Reference camera for this scene
        sc_data = bpy.data.cameras.new(f"Camera_Scene_{snum}_Data")
        sc_data.lens = lens_start
        sc_data.sensor_fit = cam_data.sensor_fit
        sc_cam = bpy.data.objects.new(f"Camera_Scene_{snum}", sc_data)
        sc_cam.location = start_pos
        direction = Vector(look_at_start) - Vector(start_pos)
        if direction.length > 1e-4:
            sc_cam.rotation_euler = direction.to_track_quat("-Z", "Y").to_euler()
        cameras_collection.objects.link(sc_cam)
        scene_cams.append(sc_cam)

        # Hold end of previous scene cleanly with CONSTANT jump at scene boundary
        if idx > 0 and timing.start_frame > 1:
            main_cam.keyframe_insert(data_path="location", frame=timing.start_frame - 1)
            target.keyframe_insert(data_path="location", frame=timing.start_frame - 1)
            cam_data.keyframe_insert(data_path="lens", frame=timing.start_frame - 1)

        main_cam.location = start_pos
        main_cam.keyframe_insert(data_path="location", frame=timing.start_frame)
        main_cam.location = end_pos
        main_cam.keyframe_insert(data_path="location", frame=timing.end_frame)

        target.location = look_at_start
        target.keyframe_insert(data_path="location", frame=timing.start_frame)
        target.location = look_at_end
        target.keyframe_insert(data_path="location", frame=timing.end_frame)

        cam_data.lens = lens_start
        cam_data.keyframe_insert(data_path="lens", frame=timing.start_frame)
        cam_data.lens = lens_end
        cam_data.keyframe_insert(data_path="lens", frame=timing.end_frame)

    # Set CONSTANT on boundary cuts and Blueprint-directed interpolation/easing inside scenes
    try:
        from bpy_extras import anim_utils
        start_frames = {t.start_frame for t in timings.values()}
        for datablock in (main_cam, target, cam_data):
            ad = getattr(datablock, "animation_data", None)
            if not ad or not ad.action:
                continue
            bag = anim_utils.action_get_channelbag_for_slot(ad.action, ad.action_slot)
            if not bag:
                continue
            for fc in bag.fcurves:
                for kp in fc.keyframe_points:
                    f_int = round(kp.co.x)
                    if (f_int + 1) in start_frames:
                        kp.interpolation = "CONSTANT"
                    else:
                        ease = easing_by_frame.get(f_int, "EASE_IN_OUT")
                        if ease == "LINEAR":
                            kp.interpolation = "LINEAR"
                        elif ease == "HOLD":
                            kp.interpolation = "CONSTANT"
                        else:
                            kp.interpolation = "BEZIER"
                            kp.handle_left_type = "AUTO_CLAMPED"
                            kp.handle_right_type = "AUTO_CLAMPED"
    except Exception:
        pass

    bpy.context.scene.camera = main_cam
    return main_cam, target, scene_cams


def validate_camera_framing(
    scene: bpy.types.Scene,
    main_cam: bpy.types.Object,
    timings: Dict[int, SceneTiming],
    artifacts_by_name: Dict[str, BuiltObjectArtifact],
    object_specs: List[dict],
) -> List[dict]:
    """Check whether non-environment hero/prop objects project inside 9:16 camera frame."""
    report: List[dict] = []

    for snum, timing in sorted(timings.items()):
        scene.frame_set(timing.midpoint_frame)
        bpy.context.view_layer.update()

        in_frame_count = 0
        out_of_frame: List[str] = []

        for spec in object_specs:
            if snum not in [int(n) for n in spec.get("sceneNumbers", [])]:
                continue
            if spec.get("role") == "environment":
                continue

            art = artifacts_by_name.get(spec["name"])
            if art is None:
                continue

            center_world = art.root_object.matrix_world.translation
            ndc = world_to_camera_view(scene, main_cam, center_world)
            # Check NDC bounds with modest margin for large hero assemblies
            in_view = (-0.15 <= ndc.x <= 1.15) and (-0.15 <= ndc.y <= 1.15) and (ndc.z > 0.02)
            if in_view:
                in_frame_count += 1
            else:
                out_of_frame.append(
                    f"{spec['name']} (ndc=[{ndc.x:.2f}, {ndc.y:.2f}, z={ndc.z:.2f}])"
                )

        report.append({
            "sceneNumber": snum,
            "checkedFrame": timing.midpoint_frame,
            "objectsInView": in_frame_count,
            "outOfFrameWarnings": out_of_frame,
        })

    return report
