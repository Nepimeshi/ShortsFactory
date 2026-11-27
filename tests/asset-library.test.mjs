import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { AssetLibraryService } from "../dist-electron/main/main/assets/assetLibraryService.js";
import { evaluateAssetLicense } from "../dist-electron/main/main/assets/licenseFilter.js";
import {
  FreeAssetProvidersClient,
  POLYHAVEN_USER_AGENT
} from "../dist-electron/main/main/assets/providers.js";
import {
  safeDownloadFile,
  safeExtractZipArchive
} from "../dist-electron/main/main/assets/safeDownloader.js";
import { BlenderService } from "../dist-electron/main/main/blender/blenderService.js";
import { ShortsDatabase } from "../dist-electron/main/main/db/database.js";
import { AppLogger } from "../dist-electron/main/main/logging/logger.js";
import { ProjectManager } from "../dist-electron/main/main/projects/projectManager.js";

function createTestGlb(outPath) {
  const py = `
import bpy, sys
bpy.ops.wm.read_factory_settings(use_empty=True)
bpy.ops.mesh.primitive_cube_add(size=1.2, location=(0, 0, 0.6))
cube = bpy.context.active_object
cube.name = "MicroscopeBody"
mat = bpy.data.materials.new(name="BrushedSteel")
mat.use_nodes = True
cube.data.materials.append(mat)
bpy.ops.export_scene.gltf(filepath=sys.argv[-1], export_format='GLB')
`;
  execFileSync("/usr/bin/blender", ["--background", "--factory-startup", "--python-expr", py, "--", outPath], {
    stdio: "ignore"
  });
  return fs.readFileSync(outPath);
}

function createTestEnv(prefix = "sf-assets-") {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  const projectsRoot = path.join(tmpRoot, "projects");
  const userDataDir = path.join(tmpRoot, "userdata");
  const dbPath = path.join(tmpRoot, "test.sqlite");
  const settings = {
    agyBinaryPath: "/home/misagh/.local/bin/agy",
    projectsRootDir: projectsRoot,
    blenderBinaryPath: "/usr/bin/blender",
    ffmpegBinaryPath: "ffmpeg",
    defaultCategory: "Science",
    disableGpuHip: true,
    assetAllowCcBy: false,
    assetDailyUsageTarget: 2
  };
  const logger = new AppLogger();
  const db = new ShortsDatabase(dbPath, settings);
  const pm = new ProjectManager(db, logger, () => db.getSettings().projectsRootDir);
  return { tmpRoot, projectsRoot, userDataDir, db, pm, logger };
}

function jsonResponse(data, status = 200, extraHeaders = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "content-type": "application/json", ...extraHeaders }
  });
}

test("License filter enforces CC0 default, rejects paid/unknown/NC, and generates CC-BY attribution when enabled", () => {
  const cc0 = evaluateAssetLicense({
    rawLicense: "CC0-1.0",
    commercialUse: true,
    attributionRequired: false,
    isFree: true,
    author: "Poly Haven",
    title: "Brass Microscope",
    sourceUrl: "https://polyhaven.com/a/microscope",
    allowCcBy: false
  });
  assert.equal(cc0.allowed, true);
  assert.equal(cc0.type, "CC0");
  assert.equal(cc0.attributionRequired, false);

  const paid = evaluateAssetLicense({
    rawLicense: "CC0-1.0",
    commercialUse: true,
    attributionRequired: false,
    isFree: false,
    title: "Paid Asset",
    sourceUrl: "https://example.com/paid",
    allowCcBy: true
  });
  assert.equal(paid.allowed, false);

  const unknown = evaluateAssetLicense({
    rawLicense: "",
    isFree: true,
    title: "No License",
    sourceUrl: "https://example.com/unknown",
    allowCcBy: true
  });
  assert.equal(unknown.allowed, false);
  assert.equal(unknown.type, "UNKNOWN");

  const nc = evaluateAssetLicense({
    rawLicense: "CC-BY-NC-4.0",
    isFree: true,
    title: "Non Commercial",
    sourceUrl: "https://example.com/nc",
    allowCcBy: true
  });
  assert.equal(nc.allowed, false);

  const ccByBlocked = evaluateAssetLicense({
    rawLicense: "CC-BY-4.0",
    commercialUse: true,
    attributionRequired: true,
    isFree: true,
    author: "Jane Maker",
    title: "Lab Microscope",
    sourceUrl: "https://3d.shep.bot/asset/lab-microscope",
    allowCcBy: false
  });
  assert.equal(ccByBlocked.allowed, false);
  assert.equal(ccByBlocked.type, "CC-BY");

  const ccByAllowed = evaluateAssetLicense({
    rawLicense: "CC-BY-4.0",
    commercialUse: true,
    attributionRequired: true,
    isFree: true,
    author: "Jane Maker",
    title: "Lab Microscope",
    sourceUrl: "https://3d.shep.bot/asset/lab-microscope",
    allowCcBy: true
  });
  assert.equal(ccByAllowed.allowed, true);
  assert.equal(ccByAllowed.attributionRequired, true);
  assert.ok(ccByAllowed.attributionText?.includes("Jane Maker"));
  assert.ok(ccByAllowed.attributionText?.includes("CC-BY-4.0"));
});

test("Providers search, Poly Haven User-Agent, caching, provider failures, and HTTP 429 rate limiting", async () => {
  const calls = [];
  let shepCalls = 0;

  const mockFetch = async (url, init) => {
    const u = String(url);
    const ua = init?.headers?.["User-Agent"] ?? "";
    calls.push({ url: u, ua });

    if (u.startsWith("https://3d.shep.bot/v1/search")) {
      shepCalls += 1;
      if (shepCalls === 1) {
        return jsonResponse({ error: "Too many requests" }, 429, { "retry-after": "30" });
      }
      return jsonResponse({ results: [] });
    }
    if (u.startsWith("https://api.polyhaven.com/assets")) {
      assert.equal(ua, POLYHAVEN_USER_AGENT);
      return jsonResponse({
        VintageMicroscope: {
          name: "Vintage Microscope",
          categories: ["science", "props"],
          tags: ["microscope", "optics", "lab"],
          authors: { "Alex Artist": "All" },
          polycount: 14200,
          dimensions: [220, 180, 380],
          description: "Brass optical laboratory microscope"
        }
      });
    }
    if (u === "https://grab3d.com/api/v1/models.json") {
      return jsonResponse({
        api: "grab3d",
        version: 1,
        license: "CC0-1.0",
        count: 1,
        models: [
          {
            slug: "lab-microscope",
            name: { en: "Lab Microscope" },
            summary: "High-detail laboratory microscope with optical lenses",
            category: "science",
            categoryName: "Science",
            tier: "high-detail",
            tags: ["microscope", "science", "laboratory"],
            license: "CC0-1.0",
            specs: {
              triangles: 28000,
              dimensionsMeters: [0.25, 0.2, 0.4],
              maps: ["baseColor", "roughness", "metallic"]
            },
            media: { thumbnailSmall: "https://grab3d.com/m/lab-microscope/thumb.webp" },
            files: [
              {
                format: "glb",
                variant: "full",
                file: "lab-microscope.glb",
                bytes: 2048,
                url: "https://grab3d.com/dl/lab-microscope/lab-microscope.glb"
              }
            ]
          }
        ]
      });
    }
    return new Response("Not found", { status: 404 });
  };

  const client = new FreeAssetProvidersClient({
    fetchFn: mockFetch,
    minIntervalMs: { shep3d: 0, polyhaven: 0, grab3d: 0 }
  });

  const res1 = await client.searchAllProviders({ query: "microscope", allowCcBy: false });
  assert.equal(res1.results.length, 2, "Expected Poly Haven + Grab3D results despite shep3d 429");
  const shepStatus = res1.providers.find((p) => p.provider === "shep3d");
  assert.equal(shepStatus?.status, "rate_limited");
  assert.equal(res1.providers.find((p) => p.provider === "polyhaven")?.status, "ok");
  assert.equal(res1.providers.find((p) => p.provider === "grab3d")?.status, "ok");

  // Second identical search hits cache for polyhaven & grab3d without re-fetching
  const callCountAfterFirst = calls.length;
  const res2 = await client.searchAllProviders({
    query: "microscope",
    providers: ["polyhaven", "grab3d"],
    allowCcBy: false
  });
  assert.equal(res2.cached, true);
  assert.equal(calls.length, callCountAfterFirst, "Cached search must not issue extra HTTP requests");
});

test("Safe downloader resumes interrupted .part downloads via HTTP Range 206 and blocks ZIP path traversal", async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "sf-dl-safe-"));
  try {
    const dest = path.join(tmpDir, "model.bin");
    const fullBytes = Buffer.from("0123456789ABCDEFGHIJ", "utf8");
    // Simulate interrupted download with first 10 bytes already in .part
    fs.writeFileSync(`${dest}.part`, fullBytes.subarray(0, 10));

    let receivedRange = null;
    const mockFetch = async (_url, init) => {
      receivedRange = init?.headers?.Range ?? null;
      assert.equal(receivedRange, "bytes=10-");
      return new Response(fullBytes.subarray(10), {
        status: 206,
        headers: { "content-length": String(fullBytes.length - 10) }
      });
    };

    const res = await safeDownloadFile({
      url: "https://example.com/model.bin",
      destPath: dest,
      fetchFn: mockFetch
    });
    assert.equal(res.resumed, true);
    assert.equal(res.bytes, fullBytes.length);
    assert.equal(fs.readFileSync(dest, "utf8"), fullBytes.toString("utf8"));
    assert.equal(fs.existsSync(`${dest}.part`), false, ".part temp file must be atomically renamed");

    // Create a malicious ZIP with path traversal (`../escape.txt`)
    const badZip = path.join(tmpDir, "malicious.zip");
    execFileSync(
      "python3",
      [
        "-c",
        `import zipfile, sys
with zipfile.ZipFile(sys.argv[1], "w") as zf:
    zf.writestr("../escape.txt", "pwned")`,
        badZip
      ],
      { stdio: "ignore" }
    );

    const extractDir = path.join(tmpDir, "extracted");
    assert.throws(
      () => safeExtractZipArchive({ zipPath: badZip, targetDir: extractDir }),
      /traversal|unsafe/i
    );
    assert.equal(fs.existsSync(path.join(tmpDir, "escape.txt")), false);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("End-to-end free asset download, CPU Blender GLB validation, deduplication, attribution, discovery fallback, and Blender Scene Builder import", async () => {
  const { tmpRoot, projectsRoot, userDataDir, db, pm, logger } = createTestEnv("sf-asset-e2e-");
  try {
    const sampleGlbPath = path.join(tmpRoot, "sample_microscope.glb");
    const glbBytes = createTestGlb(sampleGlbPath);
    const pngBytes = Buffer.from([
      0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44,
      0x52, 0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x01, 0x08, 0x02, 0x00, 0x00, 0x00, 0x90,
      0x77, 0x53, 0xde
    ]);

    let glbDownloadHits = 0;
    const mockFetch = async (url) => {
      const u = String(url);
      if (u.startsWith("https://3d.shep.bot/v1/search")) {
        return jsonResponse({
          results: [
            {
              id: "scenario:microscope-ccby",
              title: "Optical Lab Microscope",
              type: "model",
              description: "Optical laboratory microscope for educational science demos",
              url: "https://3d.shep.bot/asset/scenario:microscope-ccby",
              author: "Scenario Labs",
              license: { name: "CC-BY-4.0", commercialUse: true, attributionRequired: true },
              price: { free: true },
              formats: ["glb"],
              downloadable: true,
              tags: ["microscope", "science", "optics"],
              score: 0.92
            }
          ]
        });
      }
      if (u.startsWith("https://3d.shep.bot/v1/assets/") && !u.includes("/download")) {
        return jsonResponse({
          id: "scenario:microscope-ccby",
          license: { name: "CC-BY-4.0", commercialUse: true, attributionRequired: true },
          price: { free: true },
          files: [
            {
              format: "glb",
              name: "microscope-ccby.glb",
              size: glbBytes.length,
              url: "https://cdn.example.test/microscope-ccby.glb"
            }
          ]
        });
      }
      if (u.startsWith("https://api.polyhaven.com/assets")) {
        return jsonResponse({});
      }
      if (u === "https://grab3d.com/api/v1/models.json") {
        return jsonResponse({
          api: "grab3d",
          version: 1,
          license: "CC0-1.0",
          count: 1,
          models: [
            {
              slug: "optical-microscope",
              name: { en: "Optical Microscope" },
              summary: "Detailed optical laboratory microscope instrument",
              category: "science",
              categoryName: "Science",
              tier: "high-detail",
              tags: ["microscope", "optical", "science", "instrument"],
              license: "CC0-1.0",
              specs: {
                triangles: 1200,
                dimensionsMeters: [0.3, 0.3, 0.5],
                maps: ["baseColor", "roughness"]
              },
              media: { thumbnailSmall: "https://cdn.example.test/thumb.png" },
              files: [
                {
                  format: "glb",
                  variant: "full",
                  file: "optical-microscope.glb",
                  bytes: glbBytes.length,
                  url: "https://cdn.example.test/optical-microscope.glb"
                }
              ]
            }
          ]
        });
      }
      if (u.endsWith(".glb")) {
        glbDownloadHits += 1;
        return new Response(glbBytes, {
          status: 200,
          headers: { "content-length": String(glbBytes.length) }
        });
      }
      if (u.endsWith(".png")) {
        return new Response(pngBytes, { status: 200 });
      }
      return new Response("Not found", { status: 404 });
    };

    const service = new AssetLibraryService({
      db,
      projectManager: pm,
      logger,
      workspaceRoot: path.resolve("."),
      userDataDir,
      getBlenderBinaryPath: () => "/usr/bin/blender",
      getProjectsRootDir: () => projectsRoot,
      fetchFn: mockFetch,
      providerOptions: {
        minIntervalMs: { shep3d: 0, polyhaven: 0, grab3d: 0 }
      }
    });

    const projectA = pm.createProject({
      name: "Microscope Video A",
      topic: "How a microscope magnifies cells",
      category: "Science"
    });
    const projectB = pm.createProject({
      name: "Microscope Video B",
      topic: "Optics lab equipment",
      category: "Science"
    });

    // 1. Search CC0-only -> Grab3D microscope returned, CC-BY shep3d filtered out
    const searchCc0 = await service.searchRemoteAssets({ query: "microscope", allowCcBy: false });
    assert.equal(searchCc0.results.length, 1);
    assert.equal(searchCc0.results[0].provider, "grab3d");

    // 2. Download & CPU-validate into projects/{project-id}/assets/library/grab3d/optical-microscope/
    const localRec = await service.downloadAndValidateAsset({
      candidate: searchCc0.results[0],
      projectId: projectA.id
    });
    assert.equal(localRec.importStatus, "validated");
    assert.equal(localRec.validationReport?.valid, true);
    assert.equal(localRec.validationReport?.engine, "CPU");
    assert.ok(localRec.validationReport.meshCount >= 1);
    assert.ok(localRec.validationReport.polygonCount > 0);
    assert.ok(
      localRec.directoryPath.includes(path.join("assets", "library", "grab3d", "optical-microscope"))
    );
    assert.ok(fs.existsSync(localRec.metadataPath));
    assert.ok(fs.existsSync(localRec.originalFilePath));
    assert.equal(glbDownloadHits, 1);

    // 3. Duplicate prevention & reuse in Project B (0 extra HTTP downloads!)
    const reused = await service.downloadAndValidateAsset({
      candidate: searchCc0.results[0],
      projectId: projectB.id
    });
    assert.equal(reused.id, localRec.id);
    assert.equal(glbDownloadHits, 1, "Cached asset must NOT be downloaded a second time");
    assert.ok(reused.usedInProjectIds.includes(projectA.id));
    assert.ok(reused.usedInProjectIds.includes(projectB.id));

    // 4. CC-BY attribution mode generates ATTRIBUTION.txt & dashboard attribution record
    const searchCcBy = await service.searchRemoteAssets({
      query: "microscope",
      providers: ["shep3d"],
      allowCcBy: true
    });
    assert.equal(searchCcBy.results.length, 1);
    const ccByRec = await service.downloadAndValidateAsset({
      candidate: searchCcBy.results[0],
      projectId: projectA.id,
      allowCcBy: true
    });
    assert.equal(ccByRec.license.type, "CC-BY");
    assert.ok(fs.existsSync(path.join(ccByRec.directoryPath, "ATTRIBUTION.txt")));
    const dash = service.getDashboardState();
    assert.ok(dash.attributionRecords.some((a) => a.localAssetId === ccByRec.id));
    assert.ok(dash.todayAcquiredCount >= 2);

    // 5. Intelligent discovery: matching object reuses cached microscope; unrelated object falls back to procedural
    const registry = {
      schemaVersion: "1.0.0",
      projectId: projectB.id,
      assets: [
        {
          assetId: "asset_optical_microscope",
          objectName: "OpticalMicroscope",
          displayName: "Optical Microscope",
          role: "hero",
          geometryType: "beveled_box",
          description: "Optical laboratory microscope instrument",
          dimensionsMeters: [0.3, 0.3, 0.5],
          proportionsNote: "Benchtop scale",
          materialDefinition: "Brushed steel",
          referenceImagePath: null,
          originMeters: [0, 0, 0],
          orientationEulerDeg: [0, 0, 0],
          sceneNumbers: [1],
          continuityConstraints: []
        },
        {
          assetId: "asset_quantum_flux_ring",
          objectName: "QuantumFluxRing",
          displayName: "Quantum Flux Superconducting Toroid",
          role: "mechanism",
          geometryType: "torus_ring",
          description: "Abstract quantum field toroid diagram",
          dimensionsMeters: [0.8, 0.8, 0.2],
          proportionsNote: "Diagrammatic",
          materialDefinition: "Emissive cyan",
          referenceImagePath: null,
          originMeters: [0, 0, 1],
          orientationEulerDeg: [0, 0, 0],
          sceneNumbers: [1],
          continuityConstraints: []
        }
      ],
      updatedAt: new Date().toISOString()
    };
    db.saveProjectArtifact(projectB.id, "assetRegistry", registry);

    const discReport = await service.discoverAssetsForProject({ projectId: projectB.id });
    assert.equal(discReport.reusedCount, 1, "Microscope should reuse cached local asset");
    assert.equal(
      discReport.proceduralFallbackCount,
      1,
      "Unrelated quantum toroid must fall back to procedural geometry"
    );

    // 6. Blender Scene Builder automatically imports the external GLB into scene.blend on CPU
    const updatedBundle = db.getProjectContentBundle(projectB);
    const prodPkg = {
      schemaVersion: "2.0.0",
      generatedBy: "shorts-factory-test",
      projectId: projectB.id,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      videoMetadata: {
        title: "Optics Lab Equipment",
        topic: projectB.topic,
        category: projectB.category,
        aspectRatio: "9:16",
        targetDurationSeconds: 3,
        estimatedDurationSeconds: 3,
        tagsSuggested: ["science", "optics", "microscope"]
      },
      renderingSettings: {
        engine: "CYCLES",
        resolutionX: 1080,
        resolutionY: 1920,
        fps: 30,
        samples: 4,
        colorManagement: "AgX"
      },
      sceneDescriptions: [
        {
          sceneNumber: 1,
          sectionId: "hook",
          durationSeconds: 3,
          narration: "Look closely at this optical microscope.",
          lighting: "Clean studio lighting"
        }
      ],
      objectSpecifications: [
        {
          name: "OpticalMicroscope",
          role: "hero",
          geometryType: "beveled_box",
          dimensionsMeters: [0.3, 0.3, 0.5],
          positionMeters: [0, 0, 0.25],
          materialDescription: "Brushed steel",
          sceneNumbers: [1]
        }
      ],
      animationTimings: [
        {
          sceneNumber: 1,
          startSecond: 0,
          endSecond: 3,
          startFrame: 1,
          endFrame: 90,
          durationSeconds: 3,
          actions: [
            {
              objectName: "OpticalMicroscope",
              actionType: "rotate",
              startFrame: 1,
              endFrame: 90,
              description: "Gentle turntable rotation of the imported microscope"
            }
          ]
        }
      ],
      cameraInstructions: [
        {
          sceneNumber: 1,
          startPosition: [0, -2.0, 0.6],
          endPosition: [0, -1.6, 0.6],
          lookAt: [0, 0, 0.25],
          lensMm: 50,
          movement: "Slow push-in"
        }
      ],
      assetRegistry: updatedBundle.assetRegistry
    };
    fs.writeFileSync(
      path.join(projectB.workspacePath, "production.json"),
      JSON.stringify(prodPkg, null, 2),
      "utf8"
    );

    const blenderService = new BlenderService(
      db,
      pm,
      logger,
      path.resolve("."),
      () => "/usr/bin/blender",
      () => {}
    );
    const status = await blenderService.generateScenes({
      projectId: projectB.id,
      device: "CPU"
    });
    assert.equal(status.hasBlendFile, true);

    const inspectOut = execFileSync(
      "/usr/bin/blender",
      [
        "--background",
        status.blendPath,
        "--python-expr",
        `import bpy, json
root = bpy.data.objects.get("OpticalMicroscope")
print("IMPORT_CHECK:" + json.dumps({
    "found": root is not None,
    "assetId": root.get("sf_asset_id") if root else None,
    "externalPath": root.get("sf_external_model_path") if root else None,
    "childMeshes": len([o for o in bpy.data.objects if o.parent == root and o.type == "MESH"]) if root else 0
}))`
      ],
      { encoding: "utf8" }
    );
    const checkLine = inspectOut.split(/\r?\n/).find((l) => l.startsWith("IMPORT_CHECK:"));
    assert.ok(checkLine, `Expected IMPORT_CHECK output:\n${inspectOut}`);
    const check = JSON.parse(checkLine.slice("IMPORT_CHECK:".length));
    assert.equal(check.found, true);
    assert.equal(check.assetId, "asset_optical_microscope");
    assert.ok(check.externalPath && check.externalPath.endsWith(".glb"));
    assert.ok(check.childMeshes >= 1, "Expected imported GLB child mesh parented under root");
  } finally {
    db.close();
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});
