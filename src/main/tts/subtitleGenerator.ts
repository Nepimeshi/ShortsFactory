import type {
  AlignmentDocument,
  NarrationScript,
  SceneAudioTiming,
  SceneSyncSummary,
  SubtitleCue,
  WordTiming
} from "../../shared/domainTypes.js";

export interface StoryboardTimingTarget {
  sceneNumber: number;
  durationSeconds: number;
  startSeconds?: number;
  endSeconds?: number;
}

const MAX_CHARS_PER_LINE = 36;
const MAX_LINES_PER_CUE = 2;
const MAX_WORDS_PER_CUE = 9;

export function formatSrtTimestamp(seconds: number): string {
  const safe = Math.max(0, seconds);
  const hrs = Math.floor(safe / 3600);
  const mins = Math.floor((safe % 3600) / 60);
  const secs = Math.floor(safe % 60);
  const ms = Math.round((safe - Math.floor(safe)) * 1000);
  const pad2 = (n: number) => String(n).padStart(2, "0");
  const pad3 = (n: number) => String(n).padStart(3, "0");
  return `${pad2(hrs)}:${pad2(mins)}:${pad2(secs)},${pad3(ms >= 1000 ? 999 : ms)}`;
}

export function formatVttTimestamp(seconds: number): string {
  return formatSrtTimestamp(seconds).replace(",", ".");
}

function wrapLinesForVerticalVideo(text: string): string {
  const words = text.trim().split(/\s+/).filter(Boolean);
  if (words.length === 0) return "";

  const lines: string[] = [];
  let current = "";
  for (const w of words) {
    const candidate = current ? `${current} ${w}` : w;
    if (candidate.length <= MAX_CHARS_PER_LINE) {
      current = candidate;
    } else {
      if (current) lines.push(current);
      current = w;
    }
  }
  if (current) lines.push(current);

  if (lines.length <= MAX_LINES_PER_CUE) {
    return lines.join("\n");
  }
  return [lines[0]!, lines.slice(1).join(" ")].join("\n");
}

export function buildSubtitlesFromWordTimings(
  words: WordTiming[],
  scenes: SceneAudioTiming[]
): SubtitleCue[] {
  const cues: SubtitleCue[] = [];
  let chunk: WordTiming[] = [];

  const flush = () => {
    if (chunk.length === 0) return;
    const rawText = chunk.map((w) => w.word).join(" ");
    const start = chunk[0]!.startSeconds;
    const end = Math.max(start + 0.15, chunk[chunk.length - 1]!.endSeconds);
    const matchingScene = scenes.find(
      (s) => start >= s.audioStartSeconds - 0.1 && start <= s.audioEndSeconds + 0.1
    );
    cues.push({
      index: cues.length + 1,
      startSeconds: Number(start.toFixed(3)),
      endSeconds: Number(end.toFixed(3)),
      text: wrapLinesForVerticalVideo(rawText),
      sceneNumber: matchingScene?.sceneNumber
    });
    chunk = [];
  };

  for (const w of words) {
    const candidateChars =
      chunk.reduce((acc, item) => acc + item.word.length + 1, 0) + w.word.length;
    if (
      chunk.length >= MAX_WORDS_PER_CUE ||
      candidateChars > MAX_CHARS_PER_LINE * MAX_LINES_PER_CUE
    ) {
      flush();
    }
    chunk.push(w);
    if (/[.!?]$/.test(w.word) && chunk.length >= 3) {
      flush();
    }
  }
  flush();
  return cues;
}

export function buildSubtitlesFromScenes(scenes: SceneAudioTiming[]): SubtitleCue[] {
  const cues: SubtitleCue[] = [];

  for (const scene of scenes) {
    const words = scene.narrationSegment.trim().split(/\s+/).filter(Boolean);
    if (words.length === 0) continue;

    const groups: string[][] = [];
    let current: string[] = [];
    for (const w of words) {
      const charCount = current.join(" ").length + 1 + w.length;
      if (
        current.length >= MAX_WORDS_PER_CUE ||
        charCount > MAX_CHARS_PER_LINE * MAX_LINES_PER_CUE
      ) {
        groups.push(current);
        current = [];
      }
      current.push(w);
      if (/[.!?]$/.test(w) && current.length >= 3) {
        groups.push(current);
        current = [];
      }
    }
    if (current.length > 0) groups.push(current);

    const totalChars = groups.reduce((acc, g) => acc + g.join(" ").length, 0) || 1;
    const span = Math.max(0.2, scene.audioEndSeconds - scene.audioStartSeconds);
    let cursor = scene.audioStartSeconds;

    for (const g of groups) {
      const gText = g.join(" ");
      const dur = (gText.length / totalChars) * span;
      const end = Math.min(scene.audioEndSeconds, cursor + dur);
      cues.push({
        index: cues.length + 1,
        startSeconds: Number(cursor.toFixed(3)),
        endSeconds: Number(Math.max(cursor + 0.15, end).toFixed(3)),
        text: wrapLinesForVerticalVideo(gText),
        sceneNumber: scene.sceneNumber
      });
      cursor = end;
    }
  }

  return cues;
}

export function formatSrt(cues: SubtitleCue[]): string {
  return cues
    .map(
      (c, idx) =>
        `${idx + 1}\n${formatSrtTimestamp(c.startSeconds)} --> ${formatSrtTimestamp(
          c.endSeconds
        )}\n${c.text}`
    )
    .join("\n\n") + (cues.length > 0 ? "\n" : "");
}

export function formatVtt(cues: SubtitleCue[]): string {
  const body = cues
    .map(
      (c, idx) =>
        `${idx + 1}\n${formatVttTimestamp(c.startSeconds)} --> ${formatVttTimestamp(
          c.endSeconds
        )}\n${c.text}`
    )
    .join("\n\n");
  return `WEBVTT\n\n${body}${cues.length > 0 ? "\n" : ""}`;
}

export function mapWordTimingsToSections(
  script: NarrationScript,
  words: WordTiming[],
  totalDurationSeconds: number
): SceneAudioTiming[] {
  const results: SceneAudioTiming[] = [];
  let wordCursor = 0;

  for (let i = 0; i < script.sections.length; i++) {
    const sec = script.sections[i]!;
    const secWords = sec.narrationText.trim().split(/\s+/).filter(Boolean);
    const count = secWords.length;

    const sliceStartIdx = wordCursor;
    const sliceEndIdx =
      i === script.sections.length - 1
        ? words.length - 1
        : Math.min(words.length - 1, wordCursor + Math.max(1, count) - 1);

    const startSec =
      words[sliceStartIdx]?.startSeconds ??
      (results[i - 1]?.audioEndSeconds ?? 0);
    const endSec =
      i === script.sections.length - 1
        ? totalDurationSeconds
        : words[sliceEndIdx]?.endSeconds ?? startSec + sec.durationSeconds;

    wordCursor = Math.min(words.length, sliceEndIdx + 1);
    const actualDur = Math.max(0.05, Number((endSec - startSec).toFixed(3)));
    const delta = Number((actualDur - sec.durationSeconds).toFixed(3));

    results.push({
      sceneNumber: sec.sectionNumber,
      sectionId: sec.id,
      narrationSegment: sec.narrationText,
      storyboardDurationSeconds: sec.durationSeconds,
      audioStartSeconds: Number(startSec.toFixed(3)),
      audioEndSeconds: Number(endSec.toFixed(3)),
      actualAudioDurationSeconds: actualDur,
      deltaSeconds: delta,
      hasConflict: Math.abs(delta) > 0.75,
      alignmentStatus: words[sliceStartIdx] ? "word_aligned" : "unaligned",
      sceneAudioPath: null
    });
  }

  return results;
}

export function mapMarksToSections(
  script: NarrationScript,
  marks: Array<{ sectionId: string; timeSeconds: number }>,
  totalDurationSeconds: number
): SceneAudioTiming[] {
  const markMap = new Map(marks.map((m) => [m.sectionId, m.timeSeconds]));
  const results: SceneAudioTiming[] = [];

  for (let i = 0; i < script.sections.length; i++) {
    const sec = script.sections[i]!;
    const nextSec = script.sections[i + 1];
    const startSec = markMap.get(sec.id) ?? (i === 0 ? 0 : results[i - 1]!.audioEndSeconds);
    const endSec = nextSec
      ? markMap.get(nextSec.id) ?? totalDurationSeconds
      : totalDurationSeconds;

    const actualDur = Math.max(0.05, Number((endSec - startSec).toFixed(3)));
    const delta = Number((actualDur - sec.durationSeconds).toFixed(3));

    results.push({
      sceneNumber: sec.sectionNumber,
      sectionId: sec.id,
      narrationSegment: sec.narrationText,
      storyboardDurationSeconds: sec.durationSeconds,
      audioStartSeconds: Number(startSec.toFixed(3)),
      audioEndSeconds: Number(endSec.toFixed(3)),
      actualAudioDurationSeconds: actualDur,
      deltaSeconds: delta,
      hasConflict: Math.abs(delta) > 0.75,
      alignmentStatus: markMap.has(sec.id) ? "mark_aligned" : "unaligned",
      sceneAudioPath: null
    });
  }

  return results;
}

export function enrichScenesWithStoryboardComparison(
  scenes: SceneAudioTiming[],
  storyboardTargets: StoryboardTimingTarget[] | undefined,
  totalAudioDurationSeconds: number,
  totalTargetDurationSeconds: number,
  toleranceSeconds = 1.0
): { scenes: SceneAudioTiming[]; sceneSyncSummary: SceneSyncSummary } {
  const targetByScene = new Map<number, StoryboardTimingTarget>();
  let sbCursor = 0;

  if (storyboardTargets && storyboardTargets.length > 0) {
    for (const item of storyboardTargets) {
      const dur = Math.max(0.1, item.durationSeconds);
      const start =
        typeof item.startSeconds === "number" ? item.startSeconds : Number(sbCursor.toFixed(3));
      const end =
        typeof item.endSeconds === "number" ? item.endSeconds : Number((start + dur).toFixed(3));
      targetByScene.set(item.sceneNumber, {
        sceneNumber: item.sceneNumber,
        durationSeconds: Number(dur.toFixed(3)),
        startSeconds: Number(start.toFixed(3)),
        endSeconds: Number(end.toFixed(3))
      });
      sbCursor = end;
    }
  } else {
    for (const sc of scenes) {
      const start = Number(sbCursor.toFixed(3));
      const end = Number((start + sc.storyboardDurationSeconds).toFixed(3));
      targetByScene.set(sc.sceneNumber, {
        sceneNumber: sc.sceneNumber,
        durationSeconds: sc.storyboardDurationSeconds,
        startSeconds: start,
        endSeconds: end
      });
      sbCursor = end;
    }
  }

  let maxDrift = 0;
  let mismatchedScenesCount = 0;
  const timingNotes: string[] = [];

  const enriched = scenes.map((sc) => {
    const sb = targetByScene.get(sc.sceneNumber);
    const sbDur = sb?.durationSeconds ?? sc.storyboardDurationSeconds;
    const sbStart = sb?.startSeconds ?? 0;
    const sbEnd = sb?.endSeconds ?? sbStart + sbDur;
    const startOffset = Number((sc.audioStartSeconds - sbStart).toFixed(3));
    const delta = Number((sc.actualAudioDurationSeconds - sbDur).toFixed(3));
    const driftAbs = Math.abs(startOffset);
    if (driftAbs > maxDrift) {
      maxDrift = driftAbs;
    }
    const hasConflict = Math.abs(delta) > 0.75 || driftAbs > 1.0;
    if (hasConflict) {
      mismatchedScenesCount++;
      timingNotes.push(
        `Scene ${sc.sceneNumber}: speech ${sc.audioStartSeconds.toFixed(2)}s–${sc.audioEndSeconds.toFixed(2)}s (${sc.actualAudioDurationSeconds.toFixed(2)}s) vs storyboard ${sbStart.toFixed(2)}s–${sbEnd.toFixed(2)}s (${sbDur.toFixed(2)}s), duration delta ${delta >= 0 ? "+" : ""}${delta.toFixed(2)}s, boundary drift ${startOffset >= 0 ? "+" : ""}${startOffset.toFixed(2)}s.`
      );
    }
    return {
      ...sc,
      storyboardDurationSeconds: sbDur,
      storyboardStartSeconds: sbStart,
      storyboardEndSeconds: sbEnd,
      startOffsetSeconds: startOffset,
      deltaSeconds: delta,
      hasConflict
    };
  });

  const totalWithinTol =
    Math.abs(totalAudioDurationSeconds - totalTargetDurationSeconds) <= toleranceSeconds;

  if (totalWithinTol && mismatchedScenesCount > 0) {
    timingNotes.unshift(
      `Total narration fits within ±${toleranceSeconds.toFixed(1)}s, but ${mismatchedScenesCount} scene boundary/duration difference(s) remain for Phase 5 FFmpeg assembly.`
    );
  } else if (mismatchedScenesCount === 0 && enriched.length > 0) {
    timingNotes.push(
      "All scene speech boundaries align cleanly with storyboard windows without altering Blender keyframes."
    );
  }

  return {
    scenes: enriched,
    sceneSyncSummary: {
      mismatchedScenesCount,
      maxBoundaryDriftSeconds: Number(maxDrift.toFixed(3)),
      totalDurationWithinTolerance: totalWithinTol,
      toleranceSeconds,
      originalBlenderTimelinePreserved: true,
      phase5AssemblyReady: totalWithinTol && enriched.length > 0,
      timingNotes
    }
  };
}

export function generateSubtitlesForAlignment(alignment: AlignmentDocument): {
  cues: SubtitleCue[];
  srt: string;
  vtt: string;
} {
  const cues =
    alignment.words.length > 0 && alignment.timingPrecision === "word_exact"
      ? buildSubtitlesFromWordTimings(alignment.words, alignment.scenes)
      : buildSubtitlesFromScenes(alignment.scenes);

  return {
    cues,
    srt: formatSrt(cues),
    vtt: formatVtt(cues)
  };
}
