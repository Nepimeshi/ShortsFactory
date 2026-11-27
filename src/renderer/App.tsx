import React, { useCallback, useEffect, useMemo, useState } from "react";
import type {
  AcpRuntimeInfo,
  AnimationBlueprintDocument,
  AppSettings,
  AssetLibraryDashboardState,
  AssetLibraryProgressEvent,
  AssetRegistryDocument,
  AutomationConfig,
  AutomationDashboardState,
  BlenderComputeInfo,
  BlenderGpuHealthState,
  BlenderJobState,
  BlenderProjectStatus,
  ChannelBrandingConfig,
  ChatMessage,
  ContentGenerationProgress,
  DashboardSummary,
  EnvironmentStatus,
  IdeaItem,
  InspectionJobState,
  LogEntry,
  NarrationScript,
  NavSection,
  PendingPermissionRequest,
  PermissionDecision,
  PermissionLogEntry,
  PlanEntryRecord,
  ProductionJobRecord,
  ProjectContentBundle,
  ProjectDirectoryEntry,
  ProjectInspectionSummary,
  ProjectRecord,
  SavedVoiceSettings,
  SessionRecord,
  StoryboardDocument,
  SubtitleCue,
  ThumbnailGenerationConfig,
  ThumbnailProgress,
  ThumbnailProjectStatus,
  ToolCallRecord,
  TopicHistoryStatus,
  TtsGenerationProgress,
  TtsProjectStatus,
  TtsProviderCredentialStatus,
  TtsProviderId,
  VideoAssemblyConfig,
  VideoAssemblyJobState,
  VideoProjectStatus,
  VisualStyleBible,
  VisualStylePreset,
  YoutubeAutomationConfig,
  YoutubeDashboardState,
  YoutubeMetadataDocument,
  YoutubeUploadRequest
} from "../shared/domainTypes.js";
import type { BlenderExecutionOptions, CreateProjectInput } from "../shared/ipcTypes.js";
import { AcpStudioPanel } from "./components/AcpStudioPanel.js";
import {
  AutomationIcon,
  CubeIcon,
  DashboardIcon,
  DiagnosticsIcon,
  DocumentIcon,
  FilmIcon,
  ImageIcon,
  MicIcon,
  QueueIcon,
  SettingsIcon,
  SparkIcon,
  StoryboardIcon,
  TerminalIcon,
  UploadIcon
} from "./components/Icons.js";
import { NewProjectModal } from "./components/NewProjectModal.js";
import { PermissionModal } from "./components/PermissionModal.js";
import { SectionContent } from "./components/SectionViews.js";

const NAV_ITEMS: Array<{
  id: NavSection;
  label: string;
  phase?: string;
  icon: React.FC<{ size?: number }>;
}> = [
  { id: "dashboard", label: "Dashboard", icon: DashboardIcon },
  { id: "idea-generator", label: "Idea Generator", phase: "P2", icon: SparkIcon },
  { id: "research-scripts", label: "Research & Scripts", phase: "P2", icon: DocumentIcon },
  { id: "storyboard", label: "Storyboard", phase: "P2", icon: StoryboardIcon },
  { id: "animation-blueprint", label: "Animation Director", phase: "DIR", icon: FilmIcon },
  { id: "environment-director", label: "Environment Director", phase: "ENV", icon: ImageIcon },
  { id: "asset-library", label: "3D Asset Library", phase: "FREE", icon: CubeIcon },
  { id: "scene-builder", label: "3D Scene Builder", phase: "P3", icon: CubeIcon },
  { id: "animation-inspection", label: "Animation QC", phase: "QC", icon: DiagnosticsIcon },
  { id: "voice-studio", label: "Voice Studio", phase: "P4", icon: MicIcon },
  { id: "video-assembly", label: "Video Assembly", phase: "P5", icon: FilmIcon },
  { id: "thumbnail-studio", label: "Thumbnail Studio", phase: "P6", icon: ImageIcon },
  { id: "automation-studio", label: "Automation Studio", phase: "P7", icon: AutomationIcon },
  { id: "render-queue", label: "Render Queue", phase: "P3/5", icon: QueueIcon },
  { id: "publishing", label: "Publishing", phase: "P8", icon: UploadIcon },
  { id: "diagnostics", label: "Diagnostics", phase: "QA", icon: DiagnosticsIcon },
  { id: "settings", label: "Settings", icon: SettingsIcon }
];

export const App: React.FC = () => {
  const [loading, setLoading] = useState(true);
  const [section, setSection] = useState<NavSection>("dashboard");
  const [studioOpen, setStudioOpen] = useState(true);
  const [showNewProjectModal, setShowNewProjectModal] = useState(false);

  const [acp, setAcp] = useState<AcpRuntimeInfo | null>(null);
  const [environment, setEnvironment] = useState<EnvironmentStatus | null>(null);
  const [settings, setSettings] = useState<AppSettings | null>(null);
  const [projects, setProjects] = useState<ProjectRecord[]>([]);
  const [activeProjectId, setActiveProjectId] = useState<string | null>(null);
  const [projectBundle, setProjectBundle] = useState<ProjectContentBundle | null>(null);
  const [projectStructure, setProjectStructure] = useState<ProjectDirectoryEntry[]>([]);
  const [ideas, setIdeas] = useState<IdeaItem[]>([]);
  const [visualStylePresets, setVisualStylePresets] = useState<VisualStylePreset[]>([]);
  const [contentProgress, setContentProgress] = useState<ContentGenerationProgress | null>(null);
  const [blenderCompute, setBlenderCompute] = useState<BlenderComputeInfo | null>(null);
  const [blenderGpuHealth, setBlenderGpuHealth] = useState<BlenderGpuHealthState | null>(null);
  const [blenderStatus, setBlenderStatus] = useState<BlenderProjectStatus | null>(null);
  const [blenderJob, setBlenderJob] = useState<BlenderJobState>({
    jobId: null,
    projectId: null,
    mode: null,
    status: "idle",
    stage: "",
    message: "Idle",
    current: 0,
    total: 0,
    currentFrame: null,
    logTail: [],
    error: null,
    startedAt: null,
    finishedAt: null
  });
  const [productionJobs, setProductionJobs] = useState<ProductionJobRecord[]>([]);
  const [ttsCredentials, setTtsCredentials] = useState<TtsProviderCredentialStatus[]>([]);
  const [ttsStatus, setTtsStatus] = useState<TtsProjectStatus | null>(null);
  const [ttsProgress, setTtsProgress] = useState<TtsGenerationProgress | null>(null);
  const [videoStatus, setVideoStatus] = useState<VideoProjectStatus | null>(null);
  const [thumbnailStatus, setThumbnailStatus] = useState<ThumbnailProjectStatus | null>(null);
  const [thumbnailProgress, setThumbnailProgress] = useState<ThumbnailProgress | null>(null);
  const [automationState, setAutomationState] = useState<AutomationDashboardState | null>(null);
  const [youtubeState, setYoutubeState] = useState<YoutubeDashboardState | null>(null);
  const [assetLibraryState, setAssetLibraryState] = useState<AssetLibraryDashboardState | null>(null);
  const [assetProgress, setAssetProgress] = useState<AssetLibraryProgressEvent | null>(null);
  const [inspectionSummary, setInspectionSummary] = useState<ProjectInspectionSummary | null>(null);
  const [inspectionJobState, setInspectionJobState] = useState<InspectionJobState>({
    jobId: null,
    projectId: null,
    status: "idle",
    stage: "",
    currentShotId: null,
    percent: 0,
    message: "Idle",
    error: null,
    startedAt: null,
    finishedAt: null
  });
  const [videoJob, setVideoJob] = useState<VideoAssemblyJobState>({
    jobId: null,
    projectId: null,
    status: "idle",
    stage: "",
    message: "Idle",
    progressPercent: 0,
    currentSeconds: 0,
    totalSeconds: 0,
    logTail: [],
    error: null,
    startedAt: null,
    finishedAt: null
  });
  const [sessions, setSessions] = useState<SessionRecord[]>([]);
  const [activeSessionId, setActiveSessionId] = useState<string | null>(null);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [activeToolCalls, setActiveToolCalls] = useState<ToolCallRecord[]>([]);
  const [activePlan, setActivePlan] = useState<PlanEntryRecord[]>([]);
  const [dashboard, setDashboard] = useState<DashboardSummary>({
    activeJobs: 0,
    completedVideos: 0,
    failedJobs: 0,
    totalProjects: 0
  });
  const [logs, setLogs] = useState<LogEntry[]>([]);
  const [permissionLogs, setPermissionLogs] = useState<PermissionLogEntry[]>([]);
  const [pendingPermissions, setPendingPermissions] = useState<PendingPermissionRequest[]>([]);

  const activeProject = useMemo(
    () => projects.find((p) => p.id === activeProjectId) ?? null,
    [projects, activeProjectId]
  );

  const refreshMetadata = useCallback(async () => {
    const [projs, sessList, pLogs, pJobs] = await Promise.all([
      window.shortsFactory.listProjects(),
      window.shortsFactory.listSessions(),
      window.shortsFactory.listPermissionLogs(50),
      window.shortsFactory.listProductionJobs()
    ]);
    setProjects(projs);
    setSessions(sessList);
    setPermissionLogs(pLogs);
    setProductionJobs(pJobs);
    setDashboard((prev) => ({
      ...prev,
      totalProjects: projs.length,
      activeJobs: pJobs.filter((j) => j.status === "running" || j.status === "queued").length,
      failedJobs: pJobs.filter((j) => j.status === "failed").length
    }));
  }, []);

  useEffect(() => {
    let mounted = true;
    window.shortsFactory
      .getInitialState()
      .then((state) => {
        if (!mounted) return;
        setAcp(state.acp);
        setEnvironment(state.environment);
        setSettings(state.settings);
        setProjects(state.projects);
        setActiveProjectId(state.activeProjectId);
        setSessions(state.sessions);
        setDashboard(state.dashboard);
        setLogs(state.logs);
        setPermissionLogs(state.permissionLogs);
        setPendingPermissions(state.pendingPermissions);
        setIdeas(state.ideas);
        setTtsCredentials(state.ttsCredentials);
        setLoading(false);
        void window.shortsFactory.listProductionJobs().then(setProductionJobs);
        void window.shortsFactory.getBlenderJobState().then(setBlenderJob);
        void window.shortsFactory.probeBlenderCompute().then(setBlenderCompute);
        void window.shortsFactory.getBlenderGpuHealth().then(setBlenderGpuHealth);
        void window.shortsFactory.getVideoJobState().then(setVideoJob);
        void window.shortsFactory.getAutomationState().then(setAutomationState);
        void window.shortsFactory.getYoutubeState().then(setYoutubeState);
        void window.shortsFactory.listVisualStylePresets().then(setVisualStylePresets);
        void window.shortsFactory.getAssetLibraryState().then(setAssetLibraryState);
        void window.shortsFactory.getInspectionJobState().then(setInspectionJobState);
      })
      .catch((err) => {
        console.error("Failed to load initial state:", err);
        setLoading(false);
      });

    const unsubs = [
      window.shortsFactory.onAcpStatus((info) => {
        setAcp(info);
        if (info.activeSessionId) {
          setActiveSessionId(info.activeSessionId);
        }
      }),
      window.shortsFactory.onStreamChunk((evt) => {
        setMessages((prev) => {
          const idx = prev.findIndex((m) => m.id === evt.messageId);
          if (idx >= 0) {
            const next = [...prev];
            const existing = next[idx]!;
            next[idx] = {
              ...existing,
              content: existing.content + evt.text,
              isStreaming: true
            };
            return next;
          }
          const role =
            evt.kind === "agent_thought_chunk"
              ? "thought"
              : evt.kind === "user_message_chunk"
                ? "user"
                : "assistant";
          return [
            ...prev,
            {
              id: evt.messageId,
              sessionId: evt.sessionId,
              role,
              content: evt.text,
              isStreaming: true,
              createdAt: new Date().toISOString()
            }
          ];
        });
      }),
      window.shortsFactory.onToolCall((evt) => {
        setActiveToolCalls((prev) => {
          const idx = prev.findIndex((t) => t.toolCallId === evt.toolCall.toolCallId);
          if (idx >= 0) {
            const next = [...prev];
            next[idx] = evt.toolCall;
            return next;
          }
          return [...prev, evt.toolCall];
        });
      }),
      window.shortsFactory.onPlan((evt) => {
        setActivePlan(evt.entries);
      }),
      window.shortsFactory.onPromptComplete((evt) => {
        setActiveToolCalls([]);
        void window.shortsFactory.getSessionMessages(evt.sessionId).then((saved) => {
          setMessages(saved);
        });
      }),
      window.shortsFactory.onPermissionRequest((req) => {
        setPendingPermissions((prev) => [...prev, req]);
      }),
      window.shortsFactory.onPermissionResolved(({ requestId }) => {
        setPendingPermissions((prev) => prev.filter((r) => r.requestId !== requestId));
        void window.shortsFactory.listPermissionLogs(50).then(setPermissionLogs);
      }),
      window.shortsFactory.onLogAppended((entry) => {
        setLogs((prev) => [entry, ...prev].slice(0, 200));
      }),
      window.shortsFactory.onContentProgress((progress) => {
        setContentProgress(progress);
      }),
      window.shortsFactory.onBlenderProgress((state) => {
        setBlenderJob(state);
        if (state.status !== "running") {
          void refreshMetadata();
          if (state.projectId) {
            void window.shortsFactory
              .getBlenderProjectStatus(state.projectId)
              .then(setBlenderStatus);
          }
        }
      }),
      window.shortsFactory.onTtsProgress((progress) => {
        setTtsProgress(progress);
        if (progress.status !== "running" && progress.projectId) {
          void window.shortsFactory
            .getTtsProjectStatus(progress.projectId)
            .then(setTtsStatus);
        }
      }),
      window.shortsFactory.onVideoProgress((state) => {
        setVideoJob(state);
        if (state.status !== "running") {
          void refreshMetadata();
          if (state.projectId) {
            void window.shortsFactory
              .getVideoProjectStatus(state.projectId)
              .then(setVideoStatus);
          }
        }
      }),
      window.shortsFactory.onThumbnailProgress((progress) => {
        setThumbnailProgress(progress);
        if (progress.status !== "running" && progress.projectId) {
          void window.shortsFactory
            .getThumbnailProjectStatus(progress.projectId)
            .then(setThumbnailStatus);
        }
      }),
      window.shortsFactory.onAutomationProgress(() => {
        void window.shortsFactory.getAutomationState().then(setAutomationState);
        void window.shortsFactory.getYoutubeState().then(setYoutubeState);
        void refreshMetadata();
      }),
      window.shortsFactory.onYoutubeProgress(() => {
        void window.shortsFactory.getYoutubeState().then(setYoutubeState);
      }),
      window.shortsFactory.onAssetProgress((evt) => {
        setAssetProgress(evt);
        if (evt.status !== "running") {
          void window.shortsFactory.getAssetLibraryState().then(setAssetLibraryState);
        }
      }),
      window.shortsFactory.onInspectionProgress((state) => {
        setInspectionJobState(state);
        if (state.status !== "running" && state.projectId) {
          void window.shortsFactory.getInspectionSummary(state.projectId).then(setInspectionSummary);
        }
      })
    ];

    return () => {
      mounted = false;
      for (const unsub of unsubs) {
        unsub();
      }
    };
  }, []);

  const handleOpenProject = async (projectId: string) => {
    const res = await window.shortsFactory.openProject(projectId);
    setActiveProjectId(res.project.id);
    setProjectStructure(res.structure);
    setProjectBundle(res.bundle);
    const [bStatus, tStatus, vStatus, thStatus] = await Promise.all([
      window.shortsFactory.getBlenderProjectStatus(res.project.id),
      window.shortsFactory.getTtsProjectStatus(res.project.id),
      window.shortsFactory.getVideoProjectStatus(res.project.id),
      window.shortsFactory.getThumbnailProjectStatus(res.project.id)
    ]);
    setBlenderStatus(bStatus);
    setTtsStatus(tStatus);
    setVideoStatus(vStatus);
    setThumbnailStatus(thStatus);
    await refreshMetadata();
    if (res.project.acpSessionId) {
      await handleSelectSession(res.project.acpSessionId);
    }
  };

  const refreshActiveProjectBundle = async (projectId: string) => {
    const [bundle, structure, bStatus, tStatus, vStatus, thStatus] = await Promise.all([
      window.shortsFactory.getProjectBundle(projectId),
      window.shortsFactory.getProjectStructure(projectId),
      window.shortsFactory.getBlenderProjectStatus(projectId),
      window.shortsFactory.getTtsProjectStatus(projectId),
      window.shortsFactory.getVideoProjectStatus(projectId),
      window.shortsFactory.getThumbnailProjectStatus(projectId)
    ]);
    setProjectBundle(bundle);
    setProjectStructure(structure);
    setBlenderStatus(bStatus);
    setTtsStatus(tStatus);
    setVideoStatus(vStatus);
    setThumbnailStatus(thStatus);
    await refreshMetadata();
  };

  const handleGenerateIdeas = async (input: {
    category: string;
    count: number;
    targetDurationSeconds: number;
    focusPrompt?: string;
  }) => {
    await window.shortsFactory.generateIdeas(input);
    const updated = await window.shortsFactory.listIdeas();
    setIdeas(updated);
    await refreshMetadata();
  };

  const handleDevelopIdea = async (ideaId: string) => {
    const res = await window.shortsFactory.developIdeaToProject(ideaId);
    setActiveProjectId(res.project.id);
    setProjectStructure(res.structure);
    setProjectBundle(res.bundle);
    const updatedIdeas = await window.shortsFactory.listIdeas();
    setIdeas(updatedIdeas);
    await refreshMetadata();
    setSection("research-scripts");
  };

  const handleCreateProject = async (input: CreateProjectInput, startSession: boolean) => {
    const project = await window.shortsFactory.createProject(input);
    const opened = await window.shortsFactory.openProject(project.id);
    setActiveProjectId(opened.project.id);
    setProjectStructure(opened.structure);
    setProjectBundle(opened.bundle);
    await refreshMetadata();

    if (startSession) {
      const created = await window.shortsFactory.createSession({
        projectId: project.id,
        cwd: project.workspacePath,
        title: project.name
      });
      setAcp(created.acp);
      setActiveSessionId(created.session.id);
      setMessages([]);
      setStudioOpen(true);
      await refreshMetadata();
    }
  };

  const handleCreateSession = async () => {
    const res = await window.shortsFactory.createSession({
      projectId: activeProject?.id ?? null,
      cwd: activeProject?.workspacePath,
      title: activeProject ? `${activeProject.name}` : "Studio Session"
    });
    setAcp(res.acp);
    setActiveSessionId(res.session.id);
    setMessages([]);
    setActiveToolCalls([]);
    setActivePlan([]);
    await refreshMetadata();
  };

  const handleSelectSession = async (sessionId: string) => {
    const res = await window.shortsFactory.selectSession(sessionId);
    setActiveSessionId(sessionId);
    setMessages(res.messages);
    setAcp(res.acp);
    setActiveToolCalls([]);
  };

  const handleSendPrompt = async (text: string) => {
    if (!activeSessionId) return;
    const optimisticUser: ChatMessage = {
      id: `local-user-${Date.now()}`,
      sessionId: activeSessionId,
      role: "user",
      content: text,
      createdAt: new Date().toISOString()
    };
    setMessages((prev) => [...prev, optimisticUser]);
    setActiveToolCalls([]);
    setActivePlan([]);
    await window.shortsFactory.sendPrompt({ sessionId: activeSessionId, text });
  };

  const handlePermissionDecision = async (decision: PermissionDecision) => {
    await window.shortsFactory.respondPermission(decision);
  };

  const quickPrompts = useMemo(() => {
    const topicHint = activeProject
      ? `"${activeProject.topic}" (${activeProject.category})`
      : "how an everyday mechanical system works";
    return [
      {
        label: "Brainstorm 3 Hooks",
        prompt: `Suggest 3 engaging 45-second YouTube Shorts hooks and visual 3D concepts about ${topicHint}.`
      },
      {
        label: "Draft Narration Script",
        prompt: `Write a concise, factually accurate 45-second educational narration script about ${topicHint}, broken into 5 visual beats.`
      }
    ];
  }, [activeProject]);

  if (loading || !acp || !environment || !settings) {
    return (
      <div style={{ padding: 40, color: "var(--text-secondary)" }}>
        Initializing SHORTS FACTORY...
      </div>
    );
  }

  return (
    <div className="app-shell">
      <aside className="sidebar">
        <div className="sidebar-brand">
          <div className="brand-title">SHORTS FACTORY</div>
          <div className="brand-subtitle">3D Educational Studio • v1.0.0</div>
        </div>

        <nav className="sidebar-nav">
          {NAV_ITEMS.map((item) => {
            const Icon = item.icon;
            return (
              <button
                key={item.id}
                type="button"
                className={`nav-item ${section === item.id ? "active" : ""}`}
                onClick={() => setSection(item.id)}
              >
                <span className="nav-item-left">
                  <Icon size={16} />
                  <span className="nav-item-label">{item.label}</span>
                </span>
                {item.phase && <span className="phase-tag">{item.phase}</span>}
              </button>
            );
          })}
        </nav>

        <div className="sidebar-footer">
          <div>
            Blender:{" "}
            <strong style={{ color: environment.blender.installed ? "var(--status-ok)" : "var(--status-err)" }}>
              {environment.blender.installed ? environment.blender.version : "Missing"}
            </strong>
          </div>
          <div>
            FFmpeg:{" "}
            <strong style={{ color: environment.ffmpeg.installed ? "var(--status-ok)" : "var(--status-err)" }}>
              {environment.ffmpeg.installed ? "Ready" : "Missing"}
            </strong>
          </div>
          <div>Node {environment.nodeVersion}</div>
        </div>
      </aside>

      <div className="workspace-area">
        <header className="topbar">
          <div className="topbar-left">
            <span
              className={`status-pill ${
                acp.status === "connected"
                  ? "status-ok"
                  : acp.status === "connecting"
                    ? "status-warn"
                    : acp.status === "error"
                      ? "status-err"
                      : "status-idle"
              }`}
            >
              <span className="status-dot" />
              ACP: {acp.status}
            </span>

            {activeProject ? (
              <span className="badge badge-accent">Project: {activeProject.name}</span>
            ) : (
              <span className="badge">No project selected</span>
            )}

            {acp.currentModelId && <span className="badge mono">{acp.currentModelId}</span>}
          </div>

          <div className="topbar-right">
            {pendingPermissions.length > 0 && (
              <span className="badge badge-warn">
                {pendingPermissions.length} Permission Pending
              </span>
            )}
            <button
              type="button"
              className="btn btn-sm"
              onClick={() => setStudioOpen((v) => !v)}
            >
              <TerminalIcon size={14} />
              {studioOpen ? "Hide AI Studio" : "Show AI Studio"}
            </button>
          </div>
        </header>

        <div className={`content-body ${studioOpen ? "with-studio-drawer" : ""}`}>
          <main className="main-scroll">
            <SectionContent
              section={section}
              acp={acp}
              environment={environment}
              dashboard={dashboard}
              projects={projects}
              activeProject={activeProject}
              projectBundle={projectBundle}
              projectStructure={projectStructure}
              sessions={sessions}
              ideas={ideas}
              contentProgress={contentProgress}
              settings={settings}
              logs={logs}
              permissionLogs={permissionLogs}
              onOpenNewProjectModal={() => setShowNewProjectModal(true)}
              onOpenProject={handleOpenProject}
              onConnectAcp={async () => {
                setAcp(await window.shortsFactory.connectAcp());
              }}
              onDisconnectAcp={async () => {
                setAcp(await window.shortsFactory.disconnectAcp());
              }}
              onReconnectAcp={async () => {
                setAcp(await window.shortsFactory.reconnectAcp());
              }}
              onCreateSessionForProject={handleCreateSession}
              onProbeEnvironment={async () => {
                setEnvironment(await window.shortsFactory.probeEnvironment());
              }}
              onUpdateSettings={async (partial) => {
                setSettings(await window.shortsFactory.updateSettings(partial));
                setBlenderGpuHealth(await window.shortsFactory.getBlenderGpuHealth());
                setBlenderCompute(await window.shortsFactory.probeBlenderCompute());
              }}
              onNavigate={setSection}
              onOpenStudioDrawer={() => setStudioOpen(true)}
              onGenerateIdeas={handleGenerateIdeas}
              onDevelopIdea={handleDevelopIdea}
              onRunResearch={async (projectId) => {
                await window.shortsFactory.runResearch(projectId);
                await refreshActiveProjectBundle(projectId);
              }}
              onGenerateScript={async (input) => {
                await window.shortsFactory.generateScript(input);
                await refreshActiveProjectBundle(input.projectId);
              }}
              onSaveScript={async (projectId, script: NarrationScript) => {
                await window.shortsFactory.saveScript(projectId, script);
                await refreshActiveProjectBundle(projectId);
              }}
              onGenerateStoryboard={async (projectId) => {
                await window.shortsFactory.generateStoryboard(projectId);
                await refreshActiveProjectBundle(projectId);
              }}
              onSaveStoryboard={async (projectId, storyboard: StoryboardDocument) => {
                await window.shortsFactory.saveStoryboard(projectId, storyboard);
                await refreshActiveProjectBundle(projectId);
              }}
              onBuildPackage={async (projectId) => {
                await window.shortsFactory.buildProductionPackage(projectId);
                await refreshActiveProjectBundle(projectId);
              }}
              visualStylePresets={visualStylePresets}
              onGenerateBlueprint={async (input) => {
                const res = await window.shortsFactory.generateAnimationBlueprint(input);
                await refreshActiveProjectBundle(input.projectId);
                return res.blueprint;
              }}
              onSaveBlueprint={async (projectId: string, blueprint: AnimationBlueprintDocument) => {
                const bp = await window.shortsFactory.saveAnimationBlueprint(projectId, blueprint);
                await refreshActiveProjectBundle(projectId);
                return bp;
              }}
              onApproveBlueprint={async (projectId: string) => {
                const bp = await window.shortsFactory.approveAnimationBlueprint(projectId, true);
                await refreshActiveProjectBundle(projectId);
                return bp;
              }}
              onValidateBlueprint={async (projectId: string) => {
                return window.shortsFactory.validateAnimationBlueprint(projectId);
              }}
              onSaveStyleBible={async (projectId: string, styleBible: VisualStyleBible) => {
                const saved = await window.shortsFactory.saveVisualStyleBible(projectId, styleBible);
                await refreshActiveProjectBundle(projectId);
                return saved;
              }}
              onSaveStylePreset={async (preset: VisualStylePreset) => {
                const list = await window.shortsFactory.saveVisualStylePreset(preset);
                setVisualStylePresets(list);
                return list;
              }}
              onDeleteStylePreset={async (presetId: string) => {
                const list = await window.shortsFactory.deleteVisualStylePreset(presetId);
                setVisualStylePresets(list);
                return list;
              }}
              onSaveAssetRegistry={async (projectId: string, registry: AssetRegistryDocument) => {
                const saved = await window.shortsFactory.saveAssetRegistry(projectId, registry);
                await refreshActiveProjectBundle(projectId);
                return saved;
              }}
              blenderCompute={blenderCompute}
              blenderGpuHealth={blenderGpuHealth}
              blenderStatus={blenderStatus}
              blenderJob={blenderJob}
              productionJobs={productionJobs}
              onProbeBlenderCompute={async () => {
                const info = await window.shortsFactory.probeBlenderCompute();
                setBlenderCompute(info);
                if (info.gpuHealth) {
                  setBlenderGpuHealth(info.gpuHealth);
                } else {
                  setBlenderGpuHealth(await window.shortsFactory.getBlenderGpuHealth());
                }
              }}
              onRunBlenderGpuPreflight={async (options) => {
                try {
                  setBlenderGpuHealth(await window.shortsFactory.runBlenderGpuPreflight(options));
                  setBlenderCompute(await window.shortsFactory.probeBlenderCompute());
                } catch (err) {
                  setBlenderGpuHealth(await window.shortsFactory.getBlenderGpuHealth());
                  throw err;
                }
              }}
              onGenerateBlenderScenes={async (options: BlenderExecutionOptions) => {
                try {
                  setBlenderStatus(await window.shortsFactory.generateBlenderScenes(options));
                  await refreshActiveProjectBundle(options.projectId);
                } finally {
                  setBlenderGpuHealth(await window.shortsFactory.getBlenderGpuHealth());
                }
              }}
              onRenderBlenderPreviews={async (options: BlenderExecutionOptions) => {
                try {
                  setBlenderStatus(await window.shortsFactory.renderBlenderPreviews(options));
                  await refreshActiveProjectBundle(options.projectId);
                } finally {
                  setBlenderGpuHealth(await window.shortsFactory.getBlenderGpuHealth());
                }
              }}
              onRenderBlenderAnimation={async (options: BlenderExecutionOptions) => {
                try {
                  setBlenderStatus(await window.shortsFactory.renderBlenderAnimation(options));
                  await refreshActiveProjectBundle(options.projectId);
                } finally {
                  setBlenderGpuHealth(await window.shortsFactory.getBlenderGpuHealth());
                }
              }}
              onCancelBlenderJob={async () => {
                await window.shortsFactory.cancelBlenderJob();
              }}
              ttsCredentials={ttsCredentials}
              ttsStatus={ttsStatus}
              ttsProgress={ttsProgress}
              onSaveTtsCredential={async (input) => {
                await window.shortsFactory.saveTtsCredential(input);
                setTtsCredentials(await window.shortsFactory.listTtsCredentials());
              }}
              onClearTtsCredential={async (providerId: TtsProviderId) => {
                await window.shortsFactory.clearTtsCredential(providerId);
                setTtsCredentials(await window.shortsFactory.listTtsCredentials());
              }}
              onTestTtsConnection={async (providerId: TtsProviderId) => {
                return window.shortsFactory.testTtsConnection(providerId);
              }}
              onListTtsVoices={async (providerId: TtsProviderId) => {
                return window.shortsFactory.listTtsVoices(providerId);
              }}
              onSaveTtsVoiceSettings={async (projectId: string, voiceCfg: SavedVoiceSettings) => {
                const saved = await window.shortsFactory.saveTtsVoiceSettings(projectId, voiceCfg);
                setTtsStatus(await window.shortsFactory.getTtsProjectStatus(projectId));
                return saved;
              }}
              onGenerateTtsNarration={async (input) => {
                const updated = await window.shortsFactory.generateTtsNarration(input);
                setTtsStatus(updated);
                await refreshActiveProjectBundle(input.projectId);
              }}
              onRegenerateTtsScene={async (input) => {
                const updated = await window.shortsFactory.regenerateTtsScene(input);
                setTtsStatus(updated);
                await refreshActiveProjectBundle(input.projectId);
              }}
              onConvertTtsWav={async (projectId: string) => {
                const updated = await window.shortsFactory.convertTtsNarrationToWav(projectId);
                setTtsStatus(updated);
              }}
              onSaveTtsSubtitles={async (projectId: string, cues: SubtitleCue[]) => {
                const updated = await window.shortsFactory.saveTtsSubtitles(projectId, cues);
                setTtsStatus(updated);
              }}
              onRegenerateTtsSubtitles={async (projectId: string) => {
                const updated = await window.shortsFactory.regenerateTtsSubtitles(projectId);
                setTtsStatus(updated);
              }}
              onReadTtsAudioBytes={async (projectId: string, relativeAudioPath: string) => {
                return window.shortsFactory.readTtsAudioBytes(projectId, relativeAudioPath);
              }}
              onRevealTtsAudioFile={async (projectId: string, relativeAudioPath: string) => {
                await window.shortsFactory.revealTtsAudioFile(projectId, relativeAudioPath);
              }}
              onCancelTtsGeneration={async () => {
                await window.shortsFactory.cancelTtsGeneration();
              }}
              videoStatus={videoStatus}
              videoJob={videoJob}
              onRefreshVideoStatus={async (projectId: string) => {
                setVideoStatus(await window.shortsFactory.getVideoProjectStatus(projectId));
              }}
              onSaveVideoConfig={async (projectId: string, config: VideoAssemblyConfig) => {
                const saved = await window.shortsFactory.saveVideoAssemblyConfig(projectId, config);
                setVideoStatus(await window.shortsFactory.getVideoProjectStatus(projectId));
                return saved;
              }}
              onImportVideoAudioAsset={async (input: { projectId: string; kind: "music" | "sfx" }) => {
                const updated = await window.shortsFactory.importVideoAudioAsset(input);
                setVideoStatus(updated);
              }}
              onRemoveVideoAudioAsset={async (input: { projectId: string; relativePath: string }) => {
                const updated = await window.shortsFactory.removeVideoAudioAsset(input);
                setVideoStatus(updated);
              }}
              onAssembleFinalVideo={async (config: VideoAssemblyConfig) => {
                const report = await window.shortsFactory.assembleFinalVideo(config);
                await refreshActiveProjectBundle(config.projectId);
                return report;
              }}
              onCancelVideoAssembly={async () => {
                await window.shortsFactory.cancelVideoAssembly();
              }}
              onOpenVideoOutputFolder={async (projectId: string) => {
                await window.shortsFactory.openVideoOutputFolder(projectId);
              }}
              onRevealVideoOutputFile={async (projectId: string, relativePath: string) => {
                await window.shortsFactory.revealVideoOutputFile(projectId, relativePath);
              }}
              thumbnailStatus={thumbnailStatus}
              thumbnailProgress={thumbnailProgress}
              onRefreshThumbnailStatus={async (projectId: string) => {
                setThumbnailStatus(await window.shortsFactory.getThumbnailProjectStatus(projectId));
              }}
              onSaveChannelBranding={async (branding: ChannelBrandingConfig) => {
                const saved = await window.shortsFactory.saveChannelBranding(branding);
                if (activeProjectId) {
                  setThumbnailStatus(await window.shortsFactory.getThumbnailProjectStatus(activeProjectId));
                }
                return saved;
              }}
              onImportChannelLogo={async () => {
                const updated = await window.shortsFactory.importChannelBrandingLogo();
                if (activeProjectId) {
                  setThumbnailStatus(await window.shortsFactory.getThumbnailProjectStatus(activeProjectId));
                }
                return updated;
              }}
              onGenerateThumbnailConcepts={async (projectId: string) => {
                const concepts = await window.shortsFactory.generateThumbnailConcepts(projectId);
                setThumbnailStatus(await window.shortsFactory.getThumbnailProjectStatus(projectId));
                return concepts;
              }}
              onGenerateThumbnails={async (config: ThumbnailGenerationConfig) => {
                const updated = await window.shortsFactory.generateThumbnails(config);
                setThumbnailStatus(updated);
                return updated;
              }}
              onImportManualThumbnail={async (projectId: string) => {
                const updated = await window.shortsFactory.importManualThumbnailSource({ projectId });
                setThumbnailStatus(updated);
                return updated;
              }}
              onSelectFinalThumbnail={async (input: { projectId: string; variationIndex: number }) => {
                const updated = await window.shortsFactory.selectFinalThumbnail(input);
                setThumbnailStatus(updated);
                return updated;
              }}
              onCancelThumbnailGeneration={async () => {
                await window.shortsFactory.cancelThumbnailGeneration();
              }}
              onOpenThumbnailFolder={async (projectId: string) => {
                await window.shortsFactory.openThumbnailFolder(projectId);
              }}
              onRevealThumbnailFile={async (projectId: string, relativePath: string) => {
                await window.shortsFactory.revealThumbnailFile(projectId, relativePath);
              }}
              onGenerateYoutubeMetadata={async (input) => {
                const updated = await window.shortsFactory.generateYoutubeMetadata(input);
                setThumbnailStatus(updated);
                return updated;
              }}
              onSaveYoutubeMetadata={async (projectId: string, metadata: YoutubeMetadataDocument) => {
                const updated = await window.shortsFactory.saveYoutubeMetadata(projectId, metadata);
                setThumbnailStatus(updated);
                return updated;
              }}
              onRestoreMetadataVersion={async (projectId: string, versionId: string) => {
                const updated = await window.shortsFactory.restoreMetadataVersion(projectId, versionId);
                setThumbnailStatus(updated);
                return updated;
              }}
              onSavePublishingPackage={async (projectId: string) => {
                const pkg = await window.shortsFactory.savePublishingPackage(projectId);
                setThumbnailStatus(await window.shortsFactory.getThumbnailProjectStatus(projectId));
                return pkg;
              }}
              automationState={automationState}
              onRefreshAutomation={async () => {
                setAutomationState(await window.shortsFactory.getAutomationState());
              }}
              onSaveAutomationConfig={async (cfg: AutomationConfig) => {
                setAutomationState(await window.shortsFactory.saveAutomationConfig(cfg));
              }}
              onStartAutomation={async () => {
                setAutomationState(await window.shortsFactory.startAutomation());
              }}
              onPauseAutomation={async () => {
                setAutomationState(await window.shortsFactory.pauseAutomation());
              }}
              onResumeAutomation={async () => {
                setAutomationState(await window.shortsFactory.resumeAutomation());
              }}
              onStopAutomation={async () => {
                setAutomationState(await window.shortsFactory.stopAutomation());
              }}
              onGenerateOneAutomated={async (input) => {
                await window.shortsFactory.generateOneAutomatedVideo(input);
                setAutomationState(await window.shortsFactory.getAutomationState());
              }}
              onGenerateBatchAutomated={async (input) => {
                await window.shortsFactory.generateBatchAutomatedVideos(input);
                setAutomationState(await window.shortsFactory.getAutomationState());
              }}
              onApproveAutomationJob={async (jobId: string) => {
                setAutomationState(await window.shortsFactory.approveAutomationJob(jobId));
              }}
              onRetryAutomationJob={async (jobId: string) => {
                setAutomationState(await window.shortsFactory.retryAutomationJob(jobId));
              }}
              onRetryAllFailedAutomationJobs={async () => {
                setAutomationState(await window.shortsFactory.retryAllFailedAutomationJobs());
              }}
              onCancelAutomationJob={async (jobId: string) => {
                setAutomationState(await window.shortsFactory.cancelAutomationJob(jobId));
              }}
              onRunAutomationRecoveryCheck={async () => {
                setAutomationState(await window.shortsFactory.runAutomationRecoveryCheck());
              }}
              onUpdateTopicHistoryStatus={async (input: {
                topicId: string;
                status: TopicHistoryStatus;
                notes?: string;
              }) => {
                await window.shortsFactory.updateTopicHistoryStatus(input);
                setAutomationState(await window.shortsFactory.getAutomationState());
              }}
              onListTtsVoicesForAutomation={async (providerId: TtsProviderId) => {
                return window.shortsFactory.listTtsVoices(providerId);
              }}
              youtubeState={youtubeState}
              onRefreshYoutube={async () => {
                setYoutubeState(await window.shortsFactory.getYoutubeState());
              }}
              onImportYoutubeOAuthClient={async (input) => {
                setYoutubeState(await window.shortsFactory.importYoutubeOAuthClient(input));
              }}
              onClearYoutubeOAuthClient={async () => {
                setYoutubeState(await window.shortsFactory.clearYoutubeOAuthClient());
              }}
              onConnectYoutubeAccount={async () => {
                setYoutubeState(await window.shortsFactory.connectYoutubeAccount());
              }}
              onDisconnectYoutubeAccount={async () => {
                setYoutubeState(await window.shortsFactory.disconnectYoutubeAccount());
              }}
              onRefreshYoutubeAccount={async () => {
                setYoutubeState(await window.shortsFactory.refreshYoutubeAccount());
              }}
              onPrepareYoutubeUploadDraft={async (projectId: string) => {
                return window.shortsFactory.prepareYoutubeUploadDraft(projectId);
              }}
              onEnqueueYoutubeUpload={async (input: YoutubeUploadRequest) => {
                await window.shortsFactory.enqueueYoutubeUpload(input);
                setYoutubeState(await window.shortsFactory.getYoutubeState());
              }}
              onRetryYoutubeUpload={async (jobId: string) => {
                setYoutubeState(await window.shortsFactory.retryYoutubeUpload(jobId));
              }}
              onRemoveYoutubeUpload={async (jobId: string) => {
                setYoutubeState(await window.shortsFactory.removeYoutubeUpload(jobId));
              }}
              onRefreshYoutubeUploadStatus={async (jobId: string) => {
                setYoutubeState(await window.shortsFactory.refreshYoutubeUploadStatus(jobId));
              }}
              onSaveYoutubeAutomationConfig={async (cfg: YoutubeAutomationConfig) => {
                setYoutubeState(await window.shortsFactory.saveYoutubeAutomationConfig(cfg));
              }}
              assetLibraryState={assetLibraryState}
              assetProgress={assetProgress}
              onRefreshAssetLibrary={async () => {
                setAssetLibraryState(await window.shortsFactory.getAssetLibraryState());
              }}
              onSearchRemoteAssets={async (req) => {
                return window.shortsFactory.searchRemoteAssets(req);
              }}
              onDownloadAsset={async (input) => {
                const rec = await window.shortsFactory.downloadAndValidateAsset(input);
                setAssetLibraryState(await window.shortsFactory.getAssetLibraryState());
                return rec;
              }}
              onDiscoverAssetsForProject={async (input) => {
                const rep = await window.shortsFactory.discoverAssetsForProject(input);
                setAssetLibraryState(await window.shortsFactory.getAssetLibraryState());
                await refreshActiveProjectBundle(input.projectId);
                return rep;
              }}
              onReuseAssetInProject={async (input) => {
                const rec = await window.shortsFactory.reuseLocalAssetInProject(input);
                setAssetLibraryState(await window.shortsFactory.getAssetLibraryState());
                if (activeProjectId) {
                  await refreshActiveProjectBundle(activeProjectId);
                }
                return rec;
              }}
              onToggleAssetFavorite={async (localAssetId: string) => {
                const rec = await window.shortsFactory.toggleAssetFavorite(localAssetId);
                setAssetLibraryState(await window.shortsFactory.getAssetLibraryState());
                return rec;
              }}
              onRemoveLocalAsset={async (localAssetId: string) => {
                setAssetLibraryState(await window.shortsFactory.removeLocalAsset(localAssetId));
              }}
              onRetryAssetValidation={async (localAssetId: string) => {
                const rec = await window.shortsFactory.retryLocalAssetValidation(localAssetId);
                setAssetLibraryState(await window.shortsFactory.getAssetLibraryState());
                return rec;
              }}
              onOpenAssetFolder={async (localAssetId: string) => {
                await window.shortsFactory.openLocalAssetFolder(localAssetId);
              }}
              onOpenExternalUrl={async (url: string) => {
                await window.shortsFactory.openSafeExternalUrl(url);
              }}
              inspectionSummary={inspectionSummary}
              inspectionJobState={inspectionJobState}
              onRefreshInspectionSummary={async (projectId: string) => {
                setInspectionSummary(await window.shortsFactory.getInspectionSummary(projectId));
              }}
              onRunProjectInspection={async (input) => {
                const res = await window.shortsFactory.runProjectInspection(input);
                setInspectionSummary(res);
                return res;
              }}
              onRunShotInspection={async (input) => {
                const res = await window.shortsFactory.runShotInspection(input);
                setInspectionSummary(res);
                return res;
              }}
              onApplyInspectionRepair={async (input) => {
                const res = await window.shortsFactory.applyShotRepair(input);
                setInspectionSummary(res);
                return res;
              }}
              onRejectInspectionRepair={async (input) => {
                const res = await window.shortsFactory.rejectShotRepair(input);
                setInspectionSummary(res);
                return res;
              }}
              onApproveInspectionShot={async (input) => {
                const res = await window.shortsFactory.approveInspectionShot(input);
                setInspectionSummary(res);
                return res;
              }}
              onApproveAllInspectionShots={async (projectId: string) => {
                const res = await window.shortsFactory.approveAllInspectionShots(projectId);
                setInspectionSummary(res);
                return res;
              }}
              onMarkInspectionIssueIntentional={async (input) => {
                const res = await window.shortsFactory.markInspectionIssueIntentional(input);
                setInspectionSummary(res);
                return res;
              }}
              onCancelInspectionJob={async () => {
                await window.shortsFactory.cancelInspectionJob();
              }}
              onOpenProjectBlend={async (projectId: string) => {
                await window.shortsFactory.openProjectBlendInBlender(projectId);
              }}
              onReadInspectionImage={async (filePath: string) => {
                return window.shortsFactory.readInspectionImageDataUrl(filePath);
              }}
            />
          </main>

          {studioOpen && (
            <aside className="studio-drawer">
              <AcpStudioPanel
                acp={acp}
                activeProject={activeProject}
                sessions={sessions}
                activeSessionId={activeSessionId}
                messages={messages}
                activeToolCalls={activeToolCalls}
                activePlan={activePlan}
                onConnect={async () => {
                  setAcp(await window.shortsFactory.connectAcp());
                }}
                onDisconnect={async () => {
                  setAcp(await window.shortsFactory.disconnectAcp());
                }}
                onReconnect={async () => {
                  setAcp(await window.shortsFactory.reconnectAcp());
                }}
                onCreateSession={handleCreateSession}
                onSelectSession={handleSelectSession}
                onSendPrompt={handleSendPrompt}
                onCancelTurn={async () => {
                  if (activeSessionId) {
                    await window.shortsFactory.cancelTurn(activeSessionId);
                  }
                }}
                onSetConfigOption={async (configId, value) => {
                  if (activeSessionId) {
                    setAcp(
                      await window.shortsFactory.setSessionConfigOption({
                        sessionId: activeSessionId,
                        configId,
                        value
                      })
                    );
                  }
                }}
                onSetMode={async (modeId) => {
                  if (activeSessionId) {
                    setAcp(
                      await window.shortsFactory.setSessionMode({
                        sessionId: activeSessionId,
                        modeId
                      })
                    );
                  }
                }}
                quickPrompts={quickPrompts}
              />
            </aside>
          )}
        </div>
      </div>

      {showNewProjectModal && (
        <NewProjectModal
          defaultCategory={settings.defaultCategory}
          onClose={() => setShowNewProjectModal(false)}
          onCreate={handleCreateProject}
        />
      )}

      {pendingPermissions[0] && (
        <PermissionModal
          request={pendingPermissions[0]}
          queueCount={pendingPermissions.length}
          onDecide={handlePermissionDecision}
        />
      )}
    </div>
  );
};
