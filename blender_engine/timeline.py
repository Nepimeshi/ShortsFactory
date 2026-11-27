"""Timeline conversion, FPS validation, and scene-relative frame helpers."""

from __future__ import annotations

import re
from dataclasses import dataclass
from typing import Dict, List, Tuple


@dataclass
class SceneTiming:
    scene_number: int
    start_second: float
    end_second: float
    start_frame: int
    end_frame: int
    animation_instructions: str

    @property
    def duration_frames(self) -> int:
        return max(1, self.end_frame - self.start_frame + 1)

    @property
    def midpoint_frame(self) -> int:
        return (self.start_frame + self.end_frame) // 2


def validate_and_build_timings(
    animation_timings: List[dict],
    scene_descriptions: List[dict],
    fps: int,
) -> Tuple[Dict[int, SceneTiming], int, List[str]]:
    """Validate scene durations against fps and return per-scene timing map."""
    warnings: List[str] = []
    desc_by_num = {int(s["sceneNumber"]): s for s in scene_descriptions}
    timings: Dict[int, SceneTiming] = {}
    max_frame = 1

    for item in sorted(animation_timings, key=lambda x: int(x["sceneNumber"])):
        snum = int(item["sceneNumber"])
        start_sec = float(item["startSecond"])
        end_sec = float(item["endSecond"])
        start_frame = int(item["startFrame"])
        end_frame = int(item["endFrame"])
        instructions = str(item.get("animationInstructions", ""))

        if end_frame < start_frame:
            raise ValueError(
                f"Scene {snum} has invalid global frame range: {start_frame}..{end_frame}"
            )

        expected_frames = max(1, round((end_sec - start_sec) * fps))
        actual_frames = end_frame - start_frame + 1
        if abs(expected_frames - actual_frames) > 2:
            warnings.append(
                f"Scene {snum} duration ({end_sec - start_sec}s @ {fps}fps = {expected_frames}f) "
                f"differs slightly from frame range ({actual_frames}f)."
            )

        if snum in desc_by_num:
            desc_dur = float(desc_by_num[snum].get("durationSeconds", end_sec - start_sec))
            if abs(desc_dur - (end_sec - start_sec)) > 0.25:
                warnings.append(
                    f"Scene {snum} sceneDescription duration ({desc_dur}s) differs from "
                    f"animationTimings ({end_sec - start_sec}s)."
                )

        timings[snum] = SceneTiming(
            scene_number=snum,
            start_second=start_sec,
            end_second=end_sec,
            start_frame=start_frame,
            end_frame=end_frame,
            animation_instructions=instructions,
        )
        max_frame = max(max_frame, end_frame)

    return timings, max_frame, warnings


def scene_frame_to_global(local_frame: int, timing: SceneTiming) -> int:
    """Convert a 1-based scene-relative frame number into a clamped global frame."""
    if local_frame <= 1:
        return timing.start_frame
    global_f = timing.start_frame + (local_frame - 1)
    return max(timing.start_frame, min(timing.end_frame, global_f))


_RANGE_RE = re.compile(
    r"frames?\s+(\d+)\s*[–\-to]+\s*(\d+)", re.IGNORECASE
)
_SINGLE_RE = re.compile(r"(?:at\s+|on\s+)frame\s+(\d+)", re.IGNORECASE)


def extract_clause_frame_range(
    clause: str, timing: SceneTiming
) -> Tuple[int, int]:
    """Extract scene-relative frame span from an animation clause and convert to global frames."""
    m_range = _RANGE_RE.search(clause)
    if m_range:
        f1 = scene_frame_to_global(int(m_range.group(1)), timing)
        f2 = scene_frame_to_global(int(m_range.group(2)), timing)
        if f2 < f1:
            f1, f2 = f2, f1
        return f1, max(f1 + 1, f2) if f2 == f1 and timing.duration_frames > 1 else f2

    m_single = _SINGLE_RE.search(clause)
    if m_single:
        f = scene_frame_to_global(int(m_single.group(1)), timing)
        return f, min(timing.end_frame, f + 6)

    return timing.start_frame, timing.end_frame
