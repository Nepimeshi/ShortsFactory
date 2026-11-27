import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";

import { AssetLibraryService } from "../dist-electron/main/main/assets/assetLibraryService.js";
import {
  FreeAssetProvidersClient,
  mapAnimationNameToAction
} from "../dist-electron/main/main/assets/providers.js";
import { ShortsDatabase } from "../dist-electron/main/main/db/database.js";
import { AppLogger } from "../dist-electron/main/main/logging/logger.js";
import { ProjectManager } from "../dist-electron/main/main/projects/projectManager.js";

function hasBinary(bin) {
  try {
    execFileSync(bin, ["--version"], { stdio: "ignore", timeout: 4000 });
    return true;
  } catch {
    return false;
  }
}

test("Canonical action mapper supports all 16 core character actions", () => {
  assert.equal(mapAnimationNameToAction("Idle_Breathing"), "idle");
  assert.equal(mapAnimationNameToAction("Walk_Forward"), "walking");
  assert.equal(mapAnimationNameToAction("Sprint_Run"), "running");
  assert.equal(mapAnimationNameToAction("Talk_Explain"), "talking");
  assert.equal(mapAnimationNameToAction("Point_Gesture"), "pointing");
  assert.equal(mapAnimationNameToAction("Wave_Hello"), "waving");
  assert.equal(mapAnimationNameToAction("Sit_Chair"), "sitting");
  assert.equal(mapAnimationNameToAction("Stand_Up"), "standing");
  assert.equal(mapAnimationNameToAction("Pick_Up_Object"), "picking_up");
  assert.equal(mapAnimationNameToAction("Work_Operate"), "working");
  assert.equal(mapAnimationNameToAction("React_Surprise"), "reacting");
  assert.equal(mapAnimationNameToAction("Turn_Left"), "turning");
  assert.equal(mapAnimationNameToAction("Jump_Up"), "jumping");
  assert.equal(mapAnimationNameToAction("Dead_Collapse"), "falling");
  assert.equal(mapAnimationNameToAction("Dance_Loop"), "dancing");
  assert.equal(mapAnimationNameToAction("Attack_Slash"), "fighting");
});

test("Unified providers search Gobkit packs[].models[] and 3D Valley CC0 API with rigged/animated/action filters", async () => {
  const mockFetch = async (url, init) => {
    const u = String(url);
    if (u.includes("gobkit.com/api/free")) {
      return {
        ok: true,
        status: 200,
        headers: new Headers(),
        json: async () => ({
          packs: [
            {
              id: "scientist-pack",
              name: "Lab Scientist Pack",
              kind: "characters",
              rigged: true,
              fps: 24,
              license: "CC0 1.0 (public domain)",
              models: [
                {
                  id: "sci-01",
                  name: "Lab Technician",
                  format: "glb",
                  url: "https://gobkit.com/freebies/sci/sci-01.glb",
                  rigged: true,
                  fps: 24,
                  animations: [
                    { name: "idle", from: 0, to: 29 },
                    { name: "walk", from: 30, to: 59 },
                    { name: "talk", from: 60, to: 119 }
                  ]
                },
                {
                  id: "crate-01",
                  name: "Static Crate",
                  format: "glb",
                  url: "https://gobkit.com/freebies/props/crate-01.glb",
                  rigged: false,
                  animations: []
                }
              ]
            }
          ]
        })
      };
    }
    if (u.includes("3dvalley.com/api/v1/assets")) {
      assert.equal(init?.headers?.Authorization, "Bearer 3dv_test_key");
      return {
        ok: true,
        status: 200,
        headers: new Headers(),
        json: async () => ({
          data: [
            {
              id: "3dv-hero-01",
              name: "Engineer Avatar",
              license: "CC0",
              is_free: true,
              rigged: true,
              animated: true,
              animations: [{ name: "pointing", from: 0, to: 45, fps: 30 }],
              download_url: "https://cdn.3dvalley.com/3dv-hero-01.glb",
              tags: ["engineer", "character"]
            }
          ]
        })
      };
    }
    return { ok: false, status: 404, headers: new Headers(), json: async () => ({}) };
  };

  const client = new FreeAssetProvidersClient({
    fetchFn: mockFetch,
    threeDValleyApiKey: "3dv_test_key"
  });

  const res = await client.searchAllProviders({
    query: "character",
    providers: ["gobkit", "3dvalley"],
    riggedOnly: true,
    animatedOnly: true
  });

  assert.equal(res.results.length, 2);
  const gob = res.results.find((r) => r.provider === "gobkit");
  assert.ok(gob);
  assert.equal(gob.formats[0].url, "https://gobkit.com/freebies/sci/sci-01.glb");
  assert.equal(gob.animations?.length, 3);
  assert.equal(gob.animations?.[1].startFrame, 30);
  assert.equal(gob.animations?.[1].endFrame, 59);
  assert.equal(gob.assetType, "character_animated");

  // Action query filter selects only matching action
  const talkRes = await client.searchAllProviders({
    query: "",
    providers: ["gobkit", "3dvalley"],
    actionQuery: "talking"
  });
  assert.equal(talkRes.results.length, 1);
  assert.equal(talkRes.results[0].providerAssetId, "sci-01");
});

test("Unified local library rejects incompatible rigs and matches compatible humanoid skeletons", () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "sf-rig-compat-"));
  try {
    const db = new ShortsDatabase(path.join(tmpDir, "db.sqlite"), {
      agyBinaryPath: "agy",
      projectsRootDir: path.join(tmpDir, "projects"),
      blenderBinaryPath: "blender",
      ffmpegBinaryPath: "ffmpeg",
      defaultCategory: "Science"
    });
    const logger = new AppLogger(path.join(tmpDir, "logs"));
    const pm = new ProjectManager(db, logger, () => db.getSettings().projectsRootDir);
    const svc = new AssetLibraryService({
      db,
      projectManager: pm,
      logger,
      workspaceRoot: path.resolve(import.meta.dirname, ".."),
      userDataDir: path.join(tmpDir, "userdata"),
      getBlenderBinaryPath: () => "blender",
      getProjectsRootDir: () => db.getSettings().projectsRootDir
    });

    const baseLicense = {
      type: "CC0",
      rawName: "CC0 1.0",
      commercialUse: true,
      attributionRequired: false,
      allowed: true,
      reason: "CC0",
      author: null,
      licenseUrl: null,
      attributionText: null
    };
    const now = new Date().toISOString();

    const charA = db.upsertLocalAsset({
      id: "char-mixamo-1",
      provider: "mixamo_local",
      providerName: "Local Mixamo Import",
      providerAssetId: "hero_a",
      projectId: null,
      name: "Scientist Rig",
      description: "Mixamo humanoid",
      category: "characters",
      assetType: "character_rigged",
      tags: ["character", "rigged"],
      sourceUrl: "local://a",
      author: null,
      license: baseLicense,
      directoryPath: tmpDir,
      filePath: path.join(tmpDir, "a.glb"),
      originalFilePath: path.join(tmpDir, "a.glb"),
      supportingTextures: [],
      thumbnailPath: null,
      metadataPath: path.join(tmpDir, "meta.json"),
      fileSizeBytes: 1000,
      dimensionsMeters: [0.6, 0.4, 1.75],
      polygonCount: 4000,
      materials: [],
      rigged: true,
      animated: false,
      skeleton: {
        armatureName: "Armature",
        boneCount: 16,
        boneNames: ["mixamorig:Hips", "mixamorig:Spine", "mixamorig:Chest", "mixamorig:Neck", "mixamorig:Head", "mixamorig:LeftArm", "mixamorig:RightArm", "mixamorig:LeftUpLeg", "mixamorig:RightUpLeg"],
        rigFamily: "mixamo",
        humanoidMapping: {
          hips: "mixamorig:Hips",
          spine: "mixamorig:Spine",
          chest: "mixamorig:Chest",
          neck: "mixamorig:Neck",
          head: "mixamorig:Head",
          leftUpperArm: "mixamorig:LeftArm",
          rightUpperArm: "mixamorig:RightArm",
          leftUpperLeg: "mixamorig:LeftUpLeg",
          rightUpperLeg: "mixamorig:RightUpLeg"
        },
        mappingConfidence: 0.7
      },
      animations: [],
      importStatus: "validated",
      validationReport: null,
      favorite: false,
      usedInProjectIds: [],
      createdAt: now,
      updatedAt: now
    });

    // Compatible humanoid animation clip (different naming -> safe retarget)
    db.upsertLocalAsset({
      ...charA,
      id: "anim-humanoid-walk",
      providerAssetId: "walk_clip",
      name: "Walk Cycle",
      assetType: "animation_clip",
      animated: true,
      skeleton: {
        armatureName: "Rig",
        boneCount: 16,
        boneNames: ["Pelvis", "Spine", "Chest", "Neck", "Head", "UpperArm_L", "UpperArm_R", "Thigh_L", "Thigh_R"],
        rigFamily: "humanoid_generic",
        humanoidMapping: {
          hips: "Pelvis",
          spine: "Spine",
          chest: "Chest",
          neck: "Neck",
          head: "Head",
          leftUpperArm: "UpperArm_L",
          rightUpperArm: "UpperArm_R",
          leftUpperLeg: "Thigh_L",
          rightUpperLeg: "Thigh_R"
        },
        mappingConfidence: 0.7
      },
      animations: [
        { name: "Walk_Forward", canonicalAction: "walking", startFrame: 1, endFrame: 30, fps: 30, durationSeconds: 1.0, hasRootMotion: true, source: "standalone_clip" }
      ]
    });

    // Incompatible quadruped rig (only 1 mapped bone -> MUST BE REJECTED!)
    db.upsertLocalAsset({
      ...charA,
      id: "anim-dog-run",
      providerAssetId: "dog_run",
      name: "Quadruped Run",
      assetType: "animation_clip",
      animated: true,
      skeleton: {
        armatureName: "DogRig",
        boneCount: 8,
        boneNames: ["Root", "Tail1", "Tail2", "PawFL", "PawFR", "PawBL", "PawBR", "Muzzle"],
        rigFamily: "quadruped",
        humanoidMapping: { hips: "Root" },
        mappingConfidence: 0.06
      },
      animations: [
        { name: "Walk_Quadruped", canonicalAction: "walking", startFrame: 1, endFrame: 24, fps: 24, durationSeconds: 1.0, hasRootMotion: true, source: "standalone_clip" }
      ]
    });

    const matches = svc.findCompatibleAnimationsForCharacter(charA.id, "walking");
    assert.equal(matches.length, 1, "Incompatible quadruped clip must be rejected");
    assert.equal(matches[0].asset.id, "anim-humanoid-walk");
    assert.equal(matches[0].mode, "retarget");
    assert.ok(matches[0].confidence >= 0.65);

    db.close();
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("Blender character_rig.py checks rig compatibility, retargets safely, builds NLA strips, and snaps feet to ground", (t) => {
  const blenderBin = process.platform === "win32" ? "blender.exe" : "blender";
  if (!hasBinary(blenderBin)) {
    t.skip("Blender not installed");
    return;
  }
  const repoRoot = path.resolve(import.meta.dirname, "..").replace(/\\/g, "/");
  const out = execFileSync(
    blenderBin,
    [
      "--background",
      "--python-exit-code",
      "1",
      "--python-expr",
      `
import sys, json, bpy
sys.path.insert(0, "${repoRoot}")
from blender_engine.character_rig import (
    inspect_armature_skeleton,
    check_rig_compatibility,
    snap_character_to_ground,
    build_character_nla_sequence,
    inspect_character_rig_quality,
)
bpy.ops.wm.read_factory_settings(use_empty=True)
bpy.ops.object.armature_add(location=(0, 0, 1.0))
arm = bpy.context.active_object
bpy.ops.object.mode_set(mode="EDIT")
eb = arm.data.edit_bones
eb[0].name = "Hips"
for bn in ["Spine", "Chest", "Neck", "Head", "UpperArm_L", "UpperArm_R", "Thigh_L", "Thigh_R"]:
    b = eb.new(bn)
    b.head = (0, 0, 0.2)
    b.tail = (0, 0, 0.4)
bpy.ops.object.mode_set(mode="OBJECT")

bpy.ops.mesh.primitive_cube_add(size=1.0, location=(0, 0, 1.5))
mesh = bpy.context.active_object
mesh.parent = arm

skel = inspect_armature_skeleton(arm)
delta = snap_character_to_ground(arm, [mesh], ground_z=0.0)
qc = inspect_character_rig_quality(arm, [mesh], ground_z=0.0)

# Create dummy action and build 2-step NLA sequence
act = bpy.data.actions.new("BaseAnim")
arm.animation_data_create()
arm.animation_data.action = act
arm.location = (0, 0, arm.location.z)
arm.keyframe_insert("location", frame=1)
arm.keyframe_insert("location", frame=60)
nla = build_character_nla_sequence(
    arm,
    arm,
    [
        {"action": "idle", "clipName": "idle", "startFrame": 1, "endFrame": 30, "blendFrames": 5},
        {"action": "fighting", "clipName": "attack", "startFrame": 31, "endFrame": 60, "blendFrames": 5},
    ],
    manifest_animations=[
        {"name": "idle", "from": 0, "to": 29},
        {"name": "attack", "from": 30, "to": 59},
    ],
)
print("CHAR_RIG_TEST:" + json.dumps({"skel": skel, "delta": delta, "qc": qc, "nla": nla}))
`
    ],
    { encoding: "utf8", timeout: 30000 }
  );

  const line = out.split(/\r?\n/).find((l) => l.startsWith("CHAR_RIG_TEST:"));
  assert.ok(line, "Expected CHAR_RIG_TEST output from Blender");
  const parsed = JSON.parse(line.slice("CHAR_RIG_TEST:".length));
  assert.equal(parsed.skel.boneCount, 9);
  assert.equal(parsed.skel.rigFamily, "humanoid_generic");
  assert.equal(parsed.qc.valid, true);
  assert.ok(Math.abs(parsed.qc.footOffsetMeters) < 0.01, `Feet should rest on ground_z=0 (got ${parsed.qc.footOffsetMeters})`);
  assert.equal(parsed.nla.applied, true);
  assert.equal(parsed.nla.stripsCreated, 2);
});
