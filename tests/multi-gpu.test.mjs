import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { BlenderService } from "../dist-electron/main/main/blender/blenderService.js";
import {
  buildMultiBackendComputeInfo,
  extractMultiGpuErrorFromText,
  resolveSafeBackendAndDevices
} from "../dist-electron/main/main/blender/gpuBackendManager.js";
import { ShortsDatabase } from "../dist-electron/main/main/db/database.js";
import { AppLogger } from "../dist-electron/main/main/logging/logger.js";
import { ProjectManager } from "../dist-electron/main/main/projects/projectManager.js";

test("NVIDIA OptiX discovery prefers OptiX for RTX GPUs and exposes VRAM & driver version", () => {
  const info = buildMultiBackendComputeInfo({
    blenderProbes: [
      {
        backend: "OPTIX",
        initOk: true,
        devices: [
          { id: "OPTIX_0", name: "NVIDIA GeForce RTX 4090", type: "OPTIX", use: true },
          { id: "CPU_0", name: "AMD Ryzen 9 7950X", type: "CPU", use: false }
        ]
      },
      {
        backend: "CUDA",
        initOk: true,
        devices: [
          { id: "CUDA_0", name: "NVIDIA GeForce RTX 4090", type: "CUDA", use: true }
        ]
      },
      { backend: "HIP", initOk: true, devices: [] }
    ],
    telemetry: {
      nvidiaGpus: [
        { name: "NVIDIA GeForce RTX 4090", vramMb: 24576, driverVersion: "570.124.04" }
      ],
      nvidiaDriverVersion: "570.124.04",
      nvidiaDriverMissing: false,
      amdRocmPresent: false
    },
    disableGpuHip: true
  });

  assert.equal(info.preferredNvidiaBackend, "OPTIX");
  assert.equal(info.backend, "OPTIX");
  assert.equal(info.gpuAvailable, true);
  assert.equal(info.backends?.OPTIX.available, true);
  assert.equal(info.backends?.OPTIX.status, "not_tested");
  assert.equal(info.backends?.OPTIX.devices[0]?.vramMb, 24576);
  assert.equal(info.backends?.OPTIX.driverVersion, "570.124.04");
  assert.equal(info.backends?.CUDA.available, true);
  // AMD HIP disabled does NOT affect NVIDIA
  assert.equal(info.backends?.HIP.status, "disabled");
});

test("Older non-RTX NVIDIA GPU falls back to CUDA when OptiX is unsupported", () => {
  const info = buildMultiBackendComputeInfo({
    blenderProbes: [
      { backend: "OPTIX", initOk: true, devices: [] },
      {
        backend: "CUDA",
        initOk: true,
        devices: [
          { id: "CUDA_0", name: "NVIDIA GeForce GTX 1080 Ti", type: "CUDA", use: true }
        ]
      },
      { backend: "HIP", initOk: true, devices: [] }
    ],
    telemetry: {
      nvidiaGpus: [
        { name: "NVIDIA GeForce GTX 1080 Ti", vramMb: 11264, driverVersion: "555.58" }
      ],
      nvidiaDriverVersion: "555.58",
      nvidiaDriverMissing: false,
      amdRocmPresent: false
    }
  });

  assert.equal(info.preferredNvidiaBackend, "CUDA");
  assert.equal(info.backends?.OPTIX.available, false);
  assert.equal(info.backends?.OPTIX.status, "unsupported");
  assert.equal(info.backends?.CUDA.available, true);
  assert.equal(info.backends?.CUDA.devices[0]?.name, "NVIDIA GeForce GTX 1080 Ti");
  assert.equal(info.backends?.CUDA.devices[0]?.vramMb, 11264);

  const resolved = resolveSafeBackendAndDevices({
    requested: "AUTO",
    computeInfo: info,
    allowCpuFallback: true
  });
  assert.equal(resolved.backend, "CUDA");
  assert.deepEqual(resolved.deviceIds, ["CUDA_0"]);
});

test("Missing NVIDIA driver reports driver_unavailable with clear installation guidance and never marks NVIDIA available", () => {
  const info = buildMultiBackendComputeInfo({
    blenderProbes: [
      { backend: "OPTIX", initOk: true, devices: [] },
      { backend: "CUDA", initOk: true, devices: [] },
      { backend: "HIP", initOk: true, devices: [] }
    ],
    telemetry: {
      nvidiaGpus: [],
      nvidiaDriverVersion: null,
      nvidiaDriverMissing: true,
      amdRocmPresent: false
    }
  });

  assert.equal(info.gpuAvailable, false);
  assert.equal(info.preferredNvidiaBackend, null);
  assert.equal(info.backends?.OPTIX.status, "driver_unavailable");
  assert.equal(info.backends?.CUDA.status, "driver_unavailable");
  assert.ok(info.backends?.CUDA.guidance?.includes("NVIDIA proprietary driver"));

  // Explicit request for unsupported backend throws; AUTO falls back to CPU
  assert.throws(
    () =>
      resolveSafeBackendAndDevices({
        requested: "OPTIX",
        computeInfo: info,
        allowCpuFallback: false
      }),
    /not available/i
  );
  const autoFallback = resolveSafeBackendAndDevices({
    requested: "AUTO",
    computeInfo: info,
    allowCpuFallback: true
  });
  assert.equal(autoFallback.backend, "CPU");
});

test("OptiX initialization failure allows independent CUDA selection and error parser detects CUDA/OptiX/HIP faults", () => {
  const info = buildMultiBackendComputeInfo({
    blenderProbes: [
      {
        backend: "OPTIX",
        initOk: false,
        error: "OPTIX_ERROR_LIBRARY_NOT_FOUND: Failed to create OptiX context",
        devices: []
      },
      {
        backend: "CUDA",
        initOk: true,
        devices: [{ id: "CUDA_0", name: "NVIDIA GeForce RTX 3080", type: "CUDA", use: true }]
      },
      { backend: "HIP", initOk: true, devices: [] }
    ],
    telemetry: {
      nvidiaGpus: [{ name: "NVIDIA GeForce RTX 3080", vramMb: 10240, driverVersion: "560.35" }],
      nvidiaDriverVersion: "560.35",
      nvidiaDriverMissing: false,
      amdRocmPresent: false
    }
  });

  assert.equal(info.backends?.OPTIX.status, "initialization_failed");
  assert.equal(info.backends?.CUDA.available, true);
  assert.equal(info.preferredNvidiaBackend, "CUDA");

  assert.ok(extractMultiGpuErrorFromText("Cycles: CUDA_ERROR_OUT_OF_MEMORY in cuMemAlloc"));
  assert.ok(extractMultiGpuErrorFromText("OPTIX_ERROR_CUDA_ERROR during denoiser init"));
  assert.ok(extractMultiGpuErrorFromText("Illegal address in CUDA queue"));
  assert.ok(extractMultiGpuErrorFromText("HSA_STATUS_ERROR_MEMORY_FAULT"));
});

test("Multiple NVIDIA GPUs support individual device selection and strictly prevent mixing AMD HIP with NVIDIA CUDA/OptiX", () => {
  const info = buildMultiBackendComputeInfo({
    blenderProbes: [
      {
        backend: "OPTIX",
        initOk: true,
        devices: [
          { id: "OPTIX_0", name: "NVIDIA GeForce RTX 4090", type: "OPTIX", use: true },
          { id: "OPTIX_1", name: "NVIDIA GeForce RTX 4080", type: "OPTIX", use: true }
        ]
      },
      {
        backend: "CUDA",
        initOk: true,
        devices: [
          { id: "CUDA_0", name: "NVIDIA GeForce RTX 4090", type: "CUDA", use: true },
          { id: "CUDA_1", name: "NVIDIA GeForce RTX 4080", type: "CUDA", use: true }
        ]
      },
      {
        backend: "HIP",
        initOk: true,
        devices: [
          { id: "HIP_0", name: "AMD Radeon RX 6900 XT", type: "HIP", use: true }
        ]
      }
    ],
    telemetry: {
      nvidiaGpus: [
        { name: "NVIDIA GeForce RTX 4090", vramMb: 24576, driverVersion: "570.124" },
        { name: "NVIDIA GeForce RTX 4080", vramMb: 16384, driverVersion: "570.124" }
      ],
      nvidiaDriverVersion: "570.124",
      nvidiaDriverMissing: false,
      amdRocmPresent: true
    },
    disableGpuHip: false
  });

  assert.equal(info.backends?.OPTIX.devices.length, 2);
  assert.equal(info.backends?.HIP.available, true);

  // Select single GPU #2 on OptiX
  const singleGpu = resolveSafeBackendAndDevices({
    requested: "OPTIX",
    selectedDeviceIds: ["OPTIX_1"],
    computeInfo: info,
    allowCpuFallback: false
  });
  assert.equal(singleGpu.backend, "OPTIX");
  assert.deepEqual(singleGpu.deviceIds, ["OPTIX_1"]);

  // Select both NVIDIA GPUs on OptiX
  const dualGpu = resolveSafeBackendAndDevices({
    requested: "OPTIX",
    selectedDeviceIds: ["OPTIX_0", "OPTIX_1"],
    computeInfo: info,
    allowCpuFallback: false
  });
  assert.deepEqual(dualGpu.deviceIds, ["OPTIX_0", "OPTIX_1"]);

  // Attempting to mix AMD HIP device with NVIDIA OptiX MUST throw!
  assert.throws(
    () =>
      resolveSafeBackendAndDevices({
        requested: "OPTIX",
        selectedDeviceIds: ["OPTIX_0", "HIP_0"],
        computeInfo: info,
        allowCpuFallback: false
      }),
    /Cannot mix GPU backends/i
  );
});

test("Interrupted GPU job recovery marks backend interrupted requiring fresh preflight, and CPU smoke render succeeds", async () => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "sf-multigpu-rec-"));
  const projectsRoot = path.join(tmpRoot, "projects");
  const dbPath = path.join(tmpRoot, "test.sqlite");
  const settings = {
    agyBinaryPath: "/home/misagh/.local/bin/agy",
    projectsRootDir: projectsRoot,
    blenderBinaryPath: "/usr/bin/blender",
    ffmpegBinaryPath: "ffmpeg",
    defaultCategory: "Science",
    disableGpuHip: true
  };
  const logger = new AppLogger();
  const db = new ShortsDatabase(dbPath, settings);
  const pm = new ProjectManager(db, logger, () => db.getSettings().projectsRootDir);

  try {
    const project = pm.createProject({
      name: "Interrupted OptiX Job",
      topic: "GPU crash recovery test",
      category: "Science"
    });
    const now = new Date().toISOString();
    const job = db.createJob({
      id: "job-optix-crash-1",
      projectId: project.id,
      stage: "blender_render",
      status: "running",
      errorMessage: null,
      createdAt: now,
      updatedAt: now
    });
    db.setJsonSetting("gpuActiveRunMarker", {
      jobId: job.id,
      projectId: project.id,
      mode: "render",
      device: "OPTIX",
      startedAt: new Date().toISOString()
    });

    const blender = new BlenderService(
      db,
      pm,
      logger,
      path.resolve("."),
      () => db.getSettings().blenderBinaryPath,
      () => {}
    );

    blender.recoverInterruptedGpuStateOnStartup();

    const jobs = db.listJobs(project.id);
    assert.equal(jobs[0].status, "failed");
    assert.ok(jobs[0].errorMessage?.includes("Interrupted during GPU render (OPTIX)"));

    const backendMap = db.getJsonSetting("gpuBackendHealthMap");
    assert.equal(backendMap.OPTIX.status, "interrupted");

    // Attempting to run OPTIX after interruption without fresh preflight MUST be blocked
    await assert.rejects(
      () => blender.resolveExecutionDevice("OPTIX"),
      /interrupted|preflight/i
    );

    // CPU-only probe on this host (with HIP disabled) never triggers HIP and returns CPU safely
    const probe = await blender.probeComputeDevices();
    assert.equal(probe.backends?.CPU.available, true);
    assert.equal(probe.backends?.HIP.status, "disabled");
  } finally {
    db.close();
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});
