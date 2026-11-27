import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import type { ProjectDirectoryEntry, ProjectRecord } from "../../shared/domainTypes.js";
import type { CreateProjectInput, UpdateProjectInput } from "../../shared/ipcTypes.js";
import type { ShortsDatabase } from "../db/database.js";
import type { AppLogger } from "../logging/logger.js";

export const PROJECT_SUBDIRECTORIES = [
  "01_research",
  "02_idea",
  "03_script",
  "04_storyboard",
  "05_scene_plans",
  "06_assets",
  "07_blender",
  "08_audio",
  "09_metadata",
  "10_renders",
  "11_video",
  "12_thumbnail",
  "logs"
] as const;

export function slugifyProjectName(name: string): string {
  const cleaned = name
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 48);
  return cleaned.length > 0 ? cleaned : "short-project";
}

export class ProjectManager {
  constructor(
    private readonly db: ShortsDatabase,
    private readonly logger: AppLogger,
    private readonly getProjectsRootDir: () => string
  ) {}

  listProjects(): ProjectRecord[] {
    return this.db.listProjects();
  }

  getProject(id: string): ProjectRecord | null {
    return this.db.getProject(id);
  }

  createProject(input: CreateProjectInput): ProjectRecord {
    const name = input.name.trim();
    const topic = input.topic.trim();
    const category = input.category.trim();
    const notes = (input.notes ?? "").trim();

    if (!name) {
      throw new Error("Project name is required.");
    }
    if (!topic) {
      throw new Error("Project topic is required.");
    }

    const id = crypto.randomUUID();
    const shortId = id.slice(0, 8);
    const slug = `${slugifyProjectName(name)}-${shortId}`;
    const projectsRoot = path.resolve(this.getProjectsRootDir());
    const workspacePath = path.join(projectsRoot, slug);
    const now = new Date().toISOString();

    fs.mkdirSync(workspacePath, { recursive: true });
    for (const sub of PROJECT_SUBDIRECTORIES) {
      fs.mkdirSync(path.join(workspacePath, sub), { recursive: true });
    }

    const record: ProjectRecord = {
      id,
      name,
      slug,
      topic,
      category: category || "Interesting Facts",
      status: "draft",
      workspacePath,
      acpSessionId: null,
      modelId: null,
      notes,
      createdAt: now,
      updatedAt: now
    };

    const manifestPath = path.join(workspacePath, "project.json");
    fs.writeFileSync(manifestPath, JSON.stringify(record, null, 2), "utf8");

    this.db.createProject(record);
    this.logger.info("projects", `Created project "${name}"`, {
      id,
      workspacePath
    });

    return record;
  }

  updateProject(input: UpdateProjectInput): ProjectRecord {
    const updated = this.db.updateProject(input);
    if (!updated) {
      throw new Error(`Project not found: ${input.id}`);
    }

    if (fs.existsSync(updated.workspacePath)) {
      const manifestPath = path.join(updated.workspacePath, "project.json");
      try {
        fs.writeFileSync(manifestPath, JSON.stringify(updated, null, 2), "utf8");
      } catch (error) {
        this.logger.warn("projects", "Failed to sync project.json manifest", error);
      }
    }

    return updated;
  }

  ensureProjectDirectories(project: ProjectRecord): void {
    fs.mkdirSync(project.workspacePath, { recursive: true });
    for (const sub of PROJECT_SUBDIRECTORIES) {
      fs.mkdirSync(path.join(project.workspacePath, sub), { recursive: true });
    }
  }

  getProjectStructure(projectId: string): ProjectDirectoryEntry[] {
    const project = this.db.getProject(projectId);
    if (!project) {
      throw new Error(`Project not found: ${projectId}`);
    }

    if (!fs.existsSync(project.workspacePath)) {
      return [];
    }

    const entries = fs.readdirSync(project.workspacePath, { withFileTypes: true });
    const sorted = entries.sort((a, b) => {
      if (a.isDirectory() !== b.isDirectory()) return a.isDirectory() ? -1 : 1;
      return a.name.localeCompare(b.name);
    });

    return sorted.map((entry) => {
      const fullPath = path.join(project.workspacePath, entry.name);
      let fileCount = 0;
      if (entry.isDirectory()) {
        try {
          fileCount = fs.readdirSync(fullPath).length;
        } catch {
          fileCount = 0;
        }
      }
      return {
        name: entry.name,
        relativePath: entry.name,
        isDirectory: entry.isDirectory(),
        fileCount
      };
    });
  }
}
