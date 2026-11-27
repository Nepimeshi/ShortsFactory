import React, { useState } from "react";
import {
  type AcpRuntimeInfo,
  type AnimationBlueprintDocument,
  type AppSettings,
  type AssetDiscoveryReport,
  type AssetLibraryDashboardState,
  type AssetLibraryProgressEvent,
  type AssetRegistryDocument,
  type AssetSearchRequest,
  type AssetSearchResponse,
  type AutomationConfig,
  type AutomationDashboardState,
  type BlenderComputeInfo,
  type BlenderGpuHealthState,
  type BlenderJobState,
  type BlenderProjectStatus,
  type BlueprintValidationReport,
  type ChannelBrandingConfig,
  type ContentGenerationProgress,
  type DashboardSummary,
  type EnvironmentStatus,
  type IdeaItem,
  type InspectionJobState,
  type InspectionRepairActionType,
  type LocalAssetRecord,
  type LogEntry,
  type NarrationScript,
  type NavSection,
  type PermissionLogEntry,
  type ProductionJobRecord,
  type ProjectContentBundle,
  type ProjectDirectoryEntry,
  type ProjectInspectionSummary,
  type ProjectRecord,
  type PublishingPackageDocument,
  type RemoteAssetCandidate,
  type SavedVoiceSettings,
  type SessionRecord,
  type StoryboardDocument,
  type SubtitleCue,
  type ThumbnailConcept,
  type ThumbnailGenerationConfig,
  type ThumbnailProgress,
  type ThumbnailProjectStatus,
  type TopicHistoryStatus,
  type TtsGenerationProgress,
  type TtsProjectStatus,
  type TtsProviderCredentialStatus,
  type TtsProviderId,
  type TtsVoiceInfo,
  type VideoAssemblyConfig,
  type VideoAssemblyJobState,
  type VideoAssemblyReport,
  type VideoProjectStatus,
  type VisualStyleBible,
  type VisualStylePreset,
  type YoutubeAutomationConfig,
  type YoutubeDashboardState,
  type YoutubeMetadataDocument,
  type YoutubeUploadDraft,
  type YoutubeUploadRequest
} from "../../shared/domainTypes.js";
import type { BlenderExecutionOptions } from "../../shared/ipcTypes.js";
import { AnimationBlueprintView } from "./AnimationBlueprintView.js";
import { AnimationInspectionView } from "./AnimationInspectionView.js";
import { AssetLibraryView } from "./AssetLibraryView.js";
import { AutomationStudioView } from "./AutomationStudioView.js";
import { DiagnosticsView } from "./DiagnosticsView.js";
import { EnvironmentEditorView } from "./EnvironmentEditorView.js";
import { YouTubeStudioView } from "./YouTubeStudioView.js";
import { FolderIcon } from "./Icons.js";
import { IdeaGeneratorView } from "./IdeaGeneratorView.js";
import { RenderQueueView } from "./RenderQueueView.js";
import { ResearchScriptsView } from "./ResearchScriptsView.js";
import { SceneBuilderView } from "./SceneBuilderView.js";
import { StoryboardView } from "./StoryboardView.js";
import { ThumbnailStudioView } from "./ThumbnailStudioView.js";
import { VideoAssemblyView } from "./VideoAssemblyView.js";
import { VoiceStudioView } from "./VoiceStudioView.js";

interface SectionProps {
  section: NavSection;
  acp: AcpRuntimeInfo;
  environment: EnvironmentStatus;
  dashboard: DashboardSummary;
  projects: ProjectRecord[];
  activeProject: ProjectRecord | null;
  projectBundle: ProjectContentBundle | null;
  projectStructure: ProjectDirectoryEntry[];
  sessions: SessionRecord[];
  ideas: IdeaItem[];
  contentProgress: ContentGenerationProgress | null;
  settings: AppSettings;
  logs: LogEntry[];
  permissionLogs: PermissionLogEntry[];
  onOpenNewProjectModal: () => void;
  onOpenProject: (projectId: string) => Promise<void>;
  onConnectAcp: () => Promise<void>;
  onDisconnectAcp: () => Promise<void>;
  onReconnectAcp: () => Promise<void>;
  onCreateSessionForProject: () => Promise<void>;
  onProbeEnvironment: () => Promise<void>;
  onUpdateSettings: (partial: Partial<AppSettings>) => Promise<void>;
  onNavigate: (section: NavSection) => void;
  onOpenStudioDrawer: () => void;
  onGenerateIdeas: (input: {
    category: string;
    count: number;
    targetDurationSeconds: number;
    focusPrompt?: string;
  }) => Promise<void>;
  onDevelopIdea: (ideaId: string) => Promise<void>;
  onRunResearch: (projectId: string) => Promise<void>;
  onGenerateScript: (input: {
    projectId: string;
    targetDurationSeconds: number;
    toneNotes?: string;
  }) => Promise<void>;
  onSaveScript: (projectId: string, script: NarrationScript) => Promise<void>;
  onGenerateStoryboard: (projectId: string) => Promise<void>;
  onSaveStoryboard: (projectId: string, storyboard: StoryboardDocument) => Promise<void>;
  onBuildPackage: (projectId: string) => Promise<void>;
  visualStylePresets: VisualStylePreset[];
  onGenerateBlueprint: (input: {
    projectId: string;
    stylePresetId?: string | null;
    useAi?: boolean;
  }) => Promise<AnimationBlueprintDocument>;
  onSaveBlueprint: (
    projectId: string,
    blueprint: AnimationBlueprintDocument
  ) => Promise<AnimationBlueprintDocument>;
  onApproveBlueprint: (projectId: string) => Promise<AnimationBlueprintDocument>;
  onValidateBlueprint: (projectId: string) => Promise<BlueprintValidationReport>;
  onSaveStyleBible: (
    projectId: string,
    styleBible: VisualStyleBible
  ) => Promise<VisualStyleBible>;
  onSaveStylePreset: (preset: VisualStylePreset) => Promise<VisualStylePreset[]>;
  onDeleteStylePreset: (presetId: string) => Promise<VisualStylePreset[]>;
  onSaveAssetRegistry: (
    projectId: string,
    registry: AssetRegistryDocument
  ) => Promise<AssetRegistryDocument>;
  blenderCompute: BlenderComputeInfo | null;
  blenderGpuHealth: BlenderGpuHealthState | null;
  blenderStatus: BlenderProjectStatus | null;
  blenderJob: BlenderJobState;
  productionJobs: ProductionJobRecord[];
  onProbeBlenderCompute: () => Promise<void>;
  onRunBlenderGpuPreflight: (options?: {
    backend?: "OPTIX" | "CUDA" | "HIP";
    selectedDeviceIds?: string[];
  }) => Promise<void>;
  onGenerateBlenderScenes: (options: BlenderExecutionOptions) => Promise<void>;
  onRenderBlenderPreviews: (options: BlenderExecutionOptions) => Promise<void>;
  onRenderBlenderAnimation: (options: BlenderExecutionOptions) => Promise<void>;
  onCancelBlenderJob: () => Promise<void>;
  ttsCredentials: TtsProviderCredentialStatus[];
  ttsStatus: TtsProjectStatus | null;
  ttsProgress: TtsGenerationProgress | null;
  onSaveTtsCredential: (input: {
    providerId: TtsProviderId;
    secret: string;
    sessionOnly?: boolean;
  }) => Promise<void>;
  onClearTtsCredential: (providerId: TtsProviderId) => Promise<void>;
  onTestTtsConnection: (
    providerId: TtsProviderId
  ) => Promise<{ ok: boolean; providerId: TtsProviderId; message: string }>;
  onListTtsVoices: (providerId: TtsProviderId) => Promise<TtsVoiceInfo[]>;
  onSaveTtsVoiceSettings: (
    projectId: string,
    settings: SavedVoiceSettings
  ) => Promise<SavedVoiceSettings>;
  onGenerateTtsNarration: (input: {
    projectId: string;
    settings: SavedVoiceSettings;
    mode?: "continuous_full" | "scene_by_scene";
    autoFit?: boolean;
    toleranceSeconds?: number;
    maxRegenerations?: number;
  }) => Promise<void>;
  onRegenerateTtsScene: (input: {
    projectId: string;
    sceneNumber: number;
    settings: SavedVoiceSettings;
  }) => Promise<void>;
  onConvertTtsWav: (projectId: string) => Promise<void>;
  onSaveTtsSubtitles: (projectId: string, cues: SubtitleCue[]) => Promise<void>;
  onRegenerateTtsSubtitles: (projectId: string) => Promise<void>;
  onReadTtsAudioBytes: (
    projectId: string,
    relativeAudioPath: string
  ) => Promise<{ mimeType: string; base64: string }>;
  onRevealTtsAudioFile: (projectId: string, relativeAudioPath: string) => Promise<void>;
  onCancelTtsGeneration: () => Promise<void>;
  videoStatus: VideoProjectStatus | null;
  videoJob: VideoAssemblyJobState;
  onRefreshVideoStatus: (projectId: string) => Promise<void>;
  onSaveVideoConfig: (projectId: string, config: VideoAssemblyConfig) => Promise<VideoAssemblyConfig>;
  onImportVideoAudioAsset: (input: { projectId: string; kind: "music" | "sfx" }) => Promise<void>;
  onRemoveVideoAudioAsset: (input: { projectId: string; relativePath: string }) => Promise<void>;
  onAssembleFinalVideo: (config: VideoAssemblyConfig) => Promise<VideoAssemblyReport>;
  onCancelVideoAssembly: () => Promise<void>;
  onOpenVideoOutputFolder: (projectId: string) => Promise<void>;
  onRevealVideoOutputFile: (projectId: string, relativePath: string) => Promise<void>;
  thumbnailStatus: ThumbnailProjectStatus | null;
  thumbnailProgress: ThumbnailProgress | null;
  onRefreshThumbnailStatus: (projectId: string) => Promise<void>;
  onSaveChannelBranding: (branding: ChannelBrandingConfig) => Promise<ChannelBrandingConfig>;
  onImportChannelLogo: () => Promise<ChannelBrandingConfig>;
  onGenerateThumbnailConcepts: (projectId: string) => Promise<ThumbnailConcept[]>;
  onGenerateThumbnails: (config: ThumbnailGenerationConfig) => Promise<ThumbnailProjectStatus>;
  onImportManualThumbnail: (projectId: string) => Promise<ThumbnailProjectStatus>;
  onSelectFinalThumbnail: (input: {
    projectId: string;
    variationIndex: number;
  }) => Promise<ThumbnailProjectStatus>;
  onCancelThumbnailGeneration: () => Promise<void>;
  onOpenThumbnailFolder: (projectId: string) => Promise<void>;
  onRevealThumbnailFile: (projectId: string, relativePath: string) => Promise<void>;
  onGenerateYoutubeMetadata: (input: {
    projectId: string;
    field?: "all" | "titles" | "description" | "hashtags" | "tags" | "pinnedComment" | "promotionalDescription";
    existingDraft?: YoutubeMetadataDocument | null;
  }) => Promise<ThumbnailProjectStatus>;
  onSaveYoutubeMetadata: (
    projectId: string,
    metadata: YoutubeMetadataDocument
  ) => Promise<ThumbnailProjectStatus>;
  onRestoreMetadataVersion: (
    projectId: string,
    versionId: string
  ) => Promise<ThumbnailProjectStatus>;
  onSavePublishingPackage: (projectId: string) => Promise<PublishingPackageDocument>;
  automationState: AutomationDashboardState | null;
  onRefreshAutomation: () => Promise<void>;
  onSaveAutomationConfig: (config: AutomationConfig) => Promise<void>;
  onStartAutomation: () => Promise<void>;
  onPauseAutomation: () => Promise<void>;
  onResumeAutomation: () => Promise<void>;
  onStopAutomation: () => Promise<void>;
  onGenerateOneAutomated: (input?: {
    topicPrompt?: string;
    category?: string;
  }) => Promise<void>;
  onGenerateBatchAutomated: (input: {
    count: number;
    category?: string;
    focusPrompt?: string;
  }) => Promise<void>;
  onApproveAutomationJob: (jobId: string) => Promise<void>;
  onRetryAutomationJob: (jobId: string) => Promise<void>;
  onRetryAllFailedAutomationJobs: () => Promise<void>;
  onCancelAutomationJob: (jobId: string) => Promise<void>;
  onRunAutomationRecoveryCheck: () => Promise<void>;
  onUpdateTopicHistoryStatus: (input: {
    topicId: string;
    status: TopicHistoryStatus;
    notes?: string;
  }) => Promise<void>;
  onListTtsVoicesForAutomation: (providerId: TtsProviderId) => Promise<TtsVoiceInfo[]>;
  youtubeState: YoutubeDashboardState | null;
  onRefreshYoutube: () => Promise<void>;
  onImportYoutubeOAuthClient: (input: {
    jsonContent?: string;
    sessionOnly?: boolean;
  }) => Promise<void>;
  onClearYoutubeOAuthClient: () => Promise<void>;
  onConnectYoutubeAccount: () => Promise<void>;
  onDisconnectYoutubeAccount: () => Promise<void>;
  onRefreshYoutubeAccount: () => Promise<void>;
  onPrepareYoutubeUploadDraft: (projectId: string) => Promise<YoutubeUploadDraft>;
  onEnqueueYoutubeUpload: (input: YoutubeUploadRequest) => Promise<void>;
  onRetryYoutubeUpload: (jobId: string) => Promise<void>;
  onRemoveYoutubeUpload: (jobId: string) => Promise<void>;
  onRefreshYoutubeUploadStatus: (jobId: string) => Promise<void>;
  onSaveYoutubeAutomationConfig: (config: YoutubeAutomationConfig) => Promise<void>;
  assetLibraryState: AssetLibraryDashboardState | null;
  assetProgress: AssetLibraryProgressEvent | null;
  onRefreshAssetLibrary: () => Promise<void>;
  onSearchRemoteAssets: (request: AssetSearchRequest) => Promise<AssetSearchResponse>;
  onDownloadAsset: (input: {
    candidate: RemoteAssetCandidate;
    projectId?: string | null;
    preferredFormat?: string;
    allowCcBy?: boolean;
  }) => Promise<LocalAssetRecord>;
  onDiscoverAssetsForProject: (input: {
    projectId: string;
    allowCcBy?: boolean;
  }) => Promise<AssetDiscoveryReport>;
  onReuseAssetInProject: (input: {
    localAssetId: string;
    projectId: string;
    persistentAssetId?: string | null;
  }) => Promise<LocalAssetRecord>;
  onToggleAssetFavorite: (localAssetId: string) => Promise<LocalAssetRecord>;
  onRemoveLocalAsset: (localAssetId: string) => Promise<void>;
  onRetryAssetValidation: (localAssetId: string) => Promise<LocalAssetRecord>;
  onOpenAssetFolder: (localAssetId: string) => Promise<void>;
  onOpenExternalUrl: (url: string) => Promise<void>;
  inspectionSummary: ProjectInspectionSummary | null;
  inspectionJobState: InspectionJobState;
  onRefreshInspectionSummary: (projectId: string) => Promise<void>;
  onRunProjectInspection: (input: {
    projectId: string;
    autoRepair?: boolean;
    renderPreviews?: boolean;
  }) => Promise<ProjectInspectionSummary>;
  onRunShotInspection: (input: {
    projectId: string;
    shotId: string;
    renderPreviews?: boolean;
  }) => Promise<ProjectInspectionSummary>;
  onApplyInspectionRepair: (input: {
    projectId: string;
    shotId: string;
    actionType?: InspectionRepairActionType;
    targetObject?: string | null;
  }) => Promise<ProjectInspectionSummary>;
  onRejectInspectionRepair: (input: {
    projectId: string;
    shotId: string;
  }) => Promise<ProjectInspectionSummary>;
  onApproveInspectionShot: (input: {
    projectId: string;
    shotId: string;
    approved: boolean;
  }) => Promise<ProjectInspectionSummary>;
  onApproveAllInspectionShots: (projectId: string) => Promise<ProjectInspectionSummary>;
  onMarkInspectionIssueIntentional: (input: {
    projectId: string;
    shotId: string;
    issueId: string;
    reason: string;
  }) => Promise<ProjectInspectionSummary>;
  onCancelInspectionJob: () => Promise<void>;
  onOpenProjectBlend: (projectId: string) => Promise<void>;
  onReadInspectionImage: (filePath: string) => Promise<string | null>;
}

export const SectionContent: React.FC<SectionProps> = (props) => {
  switch (props.section) {
    case "dashboard":
      return <DashboardView {...props} />;
    case "idea-generator":
      return (
        <IdeaGeneratorView
          ideas={props.ideas}
          progress={props.contentProgress}
          onGenerateIdeas={props.onGenerateIdeas}
          onDevelopIdea={props.onDevelopIdea}
          onOpenProjectById={async (projectId) => {
            await props.onOpenProject(projectId);
            props.onNavigate("research-scripts");
          }}
        />
      );
    case "research-scripts":
      return (
        <ResearchScriptsView
          bundle={props.projectBundle}
          progress={props.contentProgress}
          onRunResearch={props.onRunResearch}
          onGenerateScript={props.onGenerateScript}
          onSaveScript={props.onSaveScript}
          onGoToIdeas={() => props.onNavigate("idea-generator")}
          onGoToStoryboard={() => props.onNavigate("storyboard")}
        />
      );
    case "storyboard":
      return (
        <StoryboardView
          bundle={props.projectBundle}
          progress={props.contentProgress}
          onGenerateStoryboard={props.onGenerateStoryboard}
          onSaveStoryboard={props.onSaveStoryboard}
          onBuildPackage={props.onBuildPackage}
          onGoToResearch={() => props.onNavigate("research-scripts")}
          onGoToBlueprint={() => props.onNavigate("animation-blueprint")}
        />
      );
    case "animation-blueprint":
      return (
        <AnimationBlueprintView
          bundle={props.projectBundle}
          progress={props.contentProgress}
          stylePresets={props.visualStylePresets}
          onGenerateBlueprint={props.onGenerateBlueprint}
          onSaveBlueprint={props.onSaveBlueprint}
          onApproveBlueprint={props.onApproveBlueprint}
          onValidateBlueprint={props.onValidateBlueprint}
          onSaveStyleBible={props.onSaveStyleBible}
          onSaveStylePreset={props.onSaveStylePreset}
          onDeleteStylePreset={props.onDeleteStylePreset}
          onSaveAssetRegistry={props.onSaveAssetRegistry}
          onGoToStoryboard={() => props.onNavigate("storyboard")}
          onGoToSceneBuilder={() => props.onNavigate("scene-builder")}
        />
      );
    case "environment-director":
      return (
        <EnvironmentEditorView
          activeProject={props.activeProject}
          projectBundle={props.projectBundle}
          onRefreshBundle={async () => {
            if (props.activeProject) {
              await props.onOpenProject(props.activeProject.id);
            }
          }}
          onGoToSceneBuilder={() => props.onNavigate("scene-builder")}
          onGoToAssetLibrary={() => props.onNavigate("asset-library")}
        />
      );
    case "asset-library":
      return (
        <AssetLibraryView
          activeProject={props.activeProject}
          projectBundle={props.projectBundle}
          state={props.assetLibraryState}
          progress={props.assetProgress}
          onRefreshState={props.onRefreshAssetLibrary}
          onSearchRemote={props.onSearchRemoteAssets}
          onDownloadAsset={props.onDownloadAsset}
          onDiscoverForProject={props.onDiscoverAssetsForProject}
          onReuseInProject={props.onReuseAssetInProject}
          onToggleFavorite={props.onToggleAssetFavorite}
          onRemoveAsset={props.onRemoveLocalAsset}
          onRetryValidation={props.onRetryAssetValidation}
          onOpenAssetFolder={props.onOpenAssetFolder}
          onOpenExternalUrl={props.onOpenExternalUrl}
        />
      );
    case "scene-builder":
      return (
        <SceneBuilderView
          activeProject={props.activeProject}
          projectBundle={props.projectBundle}
          environment={props.environment}
          settings={props.settings}
          computeInfo={props.blenderCompute}
          gpuHealth={props.blenderGpuHealth}
          blenderStatus={props.blenderStatus}
          jobState={props.blenderJob}
          onProbeCompute={props.onProbeBlenderCompute}
          onRunGpuPreflight={props.onRunBlenderGpuPreflight}
          onGenerateScenes={props.onGenerateBlenderScenes}
          onRenderPreviews={props.onRenderBlenderPreviews}
          onCancelJob={props.onCancelBlenderJob}
          onGoToStoryboard={() => props.onNavigate("storyboard")}
          onGoToBlueprint={() => props.onNavigate("animation-blueprint")}
          onGoToRenderQueue={() => props.onNavigate("render-queue")}
        />
      );
    case "animation-inspection":
      return (
        <AnimationInspectionView
          activeProject={props.activeProject}
          summary={props.inspectionSummary}
          jobState={props.inspectionJobState}
          onRefreshSummary={props.onRefreshInspectionSummary}
          onRunProjectInspection={props.onRunProjectInspection}
          onRunShotInspection={props.onRunShotInspection}
          onApplyRepair={props.onApplyInspectionRepair}
          onRejectRepair={props.onRejectInspectionRepair}
          onApproveShot={props.onApproveInspectionShot}
          onApproveAll={props.onApproveAllInspectionShots}
          onMarkIntentional={props.onMarkInspectionIssueIntentional}
          onCancelJob={props.onCancelInspectionJob}
          onOpenBlend={props.onOpenProjectBlend}
          onReadImageDataUrl={props.onReadInspectionImage}
          onGoToSceneBuilder={() => props.onNavigate("scene-builder")}
          onGoToRenderQueue={() => props.onNavigate("render-queue")}
        />
      );
    case "voice-studio":
      return (
        <VoiceStudioView
          bundle={props.projectBundle}
          ttsStatus={props.ttsStatus}
          credentials={props.ttsCredentials}
          ttsProgress={props.ttsProgress}
          autoFitByDefault={Boolean(props.settings.autoFitNarrationToStoryboard)}
          onToggleAutoFitDefault={async (enabled) => {
            await props.onUpdateSettings({ autoFitNarrationToStoryboard: enabled });
          }}
          onGoToSettings={() => props.onNavigate("settings")}
          onGoToScripts={() => props.onNavigate("research-scripts")}
          onGoToStoryboard={() => props.onNavigate("storyboard")}
          onTestConnection={props.onTestTtsConnection}
          onListVoices={props.onListTtsVoices}
          onSaveVoiceSettings={props.onSaveTtsVoiceSettings}
          onSaveScript={props.onSaveScript}
          onGenerateNarration={props.onGenerateTtsNarration}
          onRegenerateScene={props.onRegenerateTtsScene}
          onConvertToWav={props.onConvertTtsWav}
          onSaveSubtitles={props.onSaveTtsSubtitles}
          onRegenerateSubtitles={props.onRegenerateTtsSubtitles}
          onReadAudioBytes={props.onReadTtsAudioBytes}
          onRevealAudioFile={props.onRevealTtsAudioFile}
          onCancelGeneration={props.onCancelTtsGeneration}
        />
      );
    case "video-assembly":
      return (
        <VideoAssemblyView
          bundle={props.projectBundle}
          videoStatus={props.videoStatus}
          ttsStatus={props.ttsStatus}
          videoJob={props.videoJob}
          onRefreshStatus={props.onRefreshVideoStatus}
          onSaveConfig={props.onSaveVideoConfig}
          onImportAudioAsset={props.onImportVideoAudioAsset}
          onRemoveAudioAsset={props.onRemoveVideoAudioAsset}
          onAssembleFinal={props.onAssembleFinalVideo}
          onCancelAssembly={props.onCancelVideoAssembly}
          onOpenOutputFolder={props.onOpenVideoOutputFolder}
          onRevealOutputFile={props.onRevealVideoOutputFile}
          onGoToRenderQueue={() => props.onNavigate("render-queue")}
          onGoToVoiceStudio={() => props.onNavigate("voice-studio")}
        />
      );
    case "thumbnail-studio":
      return (
        <ThumbnailStudioView
          bundle={props.projectBundle}
          thumbnailStatus={props.thumbnailStatus}
          thumbnailProgress={props.thumbnailProgress}
          onRefreshStatus={props.onRefreshThumbnailStatus}
          onSaveBranding={props.onSaveChannelBranding}
          onImportLogo={props.onImportChannelLogo}
          onGenerateConcepts={props.onGenerateThumbnailConcepts}
          onGenerateThumbnails={props.onGenerateThumbnails}
          onImportManualImage={props.onImportManualThumbnail}
          onSelectFinalThumbnail={props.onSelectFinalThumbnail}
          onCancelGeneration={props.onCancelThumbnailGeneration}
          onOpenFolder={props.onOpenThumbnailFolder}
          onRevealFile={props.onRevealThumbnailFile}
          onGenerateMetadata={props.onGenerateYoutubeMetadata}
          onSaveMetadata={props.onSaveYoutubeMetadata}
          onRestoreMetadataVersion={props.onRestoreMetadataVersion}
          onSavePublishingPackage={props.onSavePublishingPackage}
        />
      );
    case "automation-studio":
      return (
        <AutomationStudioView
          state={props.automationState}
          onRefresh={props.onRefreshAutomation}
          onSaveConfig={props.onSaveAutomationConfig}
          onStartAutomation={props.onStartAutomation}
          onPauseAutomation={props.onPauseAutomation}
          onResumeAutomation={props.onResumeAutomation}
          onStopAutomation={props.onStopAutomation}
          onGenerateOne={props.onGenerateOneAutomated}
          onGenerateBatch={props.onGenerateBatchAutomated}
          onApproveJob={props.onApproveAutomationJob}
          onRetryJob={props.onRetryAutomationJob}
          onRetryAllFailed={props.onRetryAllFailedAutomationJobs}
          onCancelJob={props.onCancelAutomationJob}
          onRunRecoveryCheck={props.onRunAutomationRecoveryCheck}
          onUpdateTopicStatus={props.onUpdateTopicHistoryStatus}
          onOpenProject={async (projectId) => {
            await props.onOpenProject(projectId);
            props.onNavigate("research-scripts");
          }}
          onNavigateToPublishing={async (projectId) => {
            await props.onOpenProject(projectId);
            props.onNavigate("thumbnail-studio");
          }}
          onListVoices={props.onListTtsVoicesForAutomation}
        />
      );
    case "render-queue":
      return (
        <RenderQueueView
          activeProject={props.activeProject}
          environment={props.environment}
          settings={props.settings}
          computeInfo={props.blenderCompute}
          gpuHealth={props.blenderGpuHealth}
          blenderStatus={props.blenderStatus}
          jobState={props.blenderJob}
          videoStatus={props.videoStatus}
          videoJob={props.videoJob}
          productionJobs={props.productionJobs}
          onRunGpuPreflight={props.onRunBlenderGpuPreflight}
          onRenderAnimation={props.onRenderBlenderAnimation}
          onCancelJob={props.onCancelBlenderJob}
          onCancelVideoAssembly={props.onCancelVideoAssembly}
          onGoToSceneBuilder={() => props.onNavigate("scene-builder")}
          onGoToVideoAssembly={() => props.onNavigate("video-assembly")}
        />
      );
    case "publishing":
      return (
        <YouTubeStudioView
          state={props.youtubeState}
          activeProject={props.activeProject}
          onRefresh={props.onRefreshYoutube}
          onImportOAuthClient={props.onImportYoutubeOAuthClient}
          onClearOAuthClient={props.onClearYoutubeOAuthClient}
          onConnectAccount={props.onConnectYoutubeAccount}
          onDisconnectAccount={props.onDisconnectYoutubeAccount}
          onRefreshAccount={props.onRefreshYoutubeAccount}
          onPrepareDraft={props.onPrepareYoutubeUploadDraft}
          onEnqueueUpload={props.onEnqueueYoutubeUpload}
          onRetryUpload={props.onRetryYoutubeUpload}
          onRemoveUpload={props.onRemoveYoutubeUpload}
          onRefreshUploadStatus={props.onRefreshYoutubeUploadStatus}
          onSaveAutomationConfig={props.onSaveYoutubeAutomationConfig}
        />
      );
    case "diagnostics":
      return (
        <DiagnosticsView
          activeProject={props.activeProject}
          onProbeEnvironment={props.onProbeEnvironment}
        />
      );
    case "settings":
      return <SettingsView {...props} />;
  }
};

const DashboardView: React.FC<SectionProps> = ({
  acp,
  environment,
  dashboard,
  projects,
  activeProject,
  projectStructure,
  ttsCredentials,
  onOpenNewProjectModal,
  onOpenProject,
  onProbeEnvironment,
  onOpenStudioDrawer,
  onCreateSessionForProject
}) => {
  const [probing, setProbing] = useState(false);

  const handleProbe = async () => {
    setProbing(true);
    try {
      await onProbeEnvironment();
    } finally {
      setProbing(false);
    }
  };

  return (
    <div>
      <div className="page-header">
        <div>
          <h1 className="page-title">Production Studio Dashboard</h1>
          <p className="page-subtitle">
            Antigravity ACP runtime, local production toolchain, and project history.
          </p>
        </div>
        <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
          <button type="button" className="btn" onClick={() => void handleProbe()} disabled={probing}>
            {probing ? "Probing..." : "Re-check Toolchain"}
          </button>
          <button type="button" className="btn" onClick={onOpenStudioDrawer}>
            Open Antigravity Studio
          </button>
          <button type="button" className="btn btn-primary" onClick={onOpenNewProjectModal}>
            + Generate New Short
          </button>
        </div>
      </div>

      <div className="grid-cards">
        <div className="card">
          <div className="card-label">Antigravity ACP</div>
          <div className="metric-value" style={{ fontSize: 17 }}>
            <span
              className={`status-pill ${
                acp.status === "connected"
                  ? "status-ok"
                  : acp.status === "error"
                    ? "status-err"
                    : "status-idle"
              }`}
            >
              <span className="status-dot" />
              {acp.status.toUpperCase()}
            </span>
          </div>
          <div className="metric-sub mono">
            {acp.agentInfo
              ? `${acp.agentInfo.name} v${acp.agentInfo.version ?? "?"} (proto ${acp.protocolVersion})`
              : acp.agyPath}
          </div>
        </div>

        <div className="card">
          <div className="card-label">Active AI Session & Model</div>
          <div className="metric-value" style={{ fontSize: 15 }}>
            {acp.currentModelId ?? "No active session"}
          </div>
          <div className="metric-sub mono">
            {acp.activeSessionId
              ? `Session ${acp.activeSessionId.slice(0, 12)} • Mode: ${acp.currentModeId ?? "default"}`
              : "Start a session to inspect ACP runtime model & configOptions"}
          </div>
        </div>

        <div className="card">
          <div className="card-label">Blender 3D</div>
          <div className="metric-value" style={{ fontSize: 16 }}>
            <span className={`badge ${environment.blender.installed ? "badge-ok" : "badge-err"}`}>
              {environment.blender.installed ? "Installed" : "Unavailable"}
            </span>
          </div>
          <div className="metric-sub mono">
            {environment.blender.version ?? environment.blender.error ?? environment.blender.path}
          </div>
        </div>

        <div className="card">
          <div className="card-label">FFmpeg Assembly</div>
          <div className="metric-value" style={{ fontSize: 16 }}>
            <span className={`badge ${environment.ffmpeg.installed ? "badge-ok" : "badge-err"}`}>
              {environment.ffmpeg.installed ? "Installed" : "Unavailable"}
            </span>
          </div>
          <div className="metric-sub mono">
            {environment.ffmpeg.version ?? environment.ffmpeg.error ?? environment.ffmpeg.path}
          </div>
        </div>

        <div className="card">
          <div className="card-label">TTS Providers</div>
          <div className="metric-value" style={{ fontSize: 15 }}>
            {(() => {
              const configured = ttsCredentials.filter((c) => c.configured);
              if (configured.length === 0) {
                return <span className="badge badge-warn">Not Configured</span>;
              }
              return (
                <span className="badge badge-ok">
                  {configured.map((c) => c.displayName).join(" + ")}
                </span>
              );
            })()}
          </div>
          <div className="metric-sub">
            {ttsCredentials.some((c) => c.configured)
              ? `Secure backend: ${ttsCredentials[0]?.storageBackend ?? "ready"}`
              : "Configure ElevenLabs or Google Cloud TTS in Settings"}
          </div>
        </div>

        <div className="card">
          <div className="card-label">Production Jobs</div>
          <div className="metric-value">
            {dashboard.activeJobs} <span style={{ fontSize: 12, color: "var(--text-muted)" }}>active</span>
          </div>
          <div className="metric-sub">
            Completed videos: {dashboard.completedVideos} • Failed jobs: {dashboard.failedJobs}
          </div>
        </div>
      </div>

      {activeProject && (
        <div className="card" style={{ marginBottom: 18 }}>
          <div className="card-header">
            <div>
              <span className="card-label">Active Project</span>
              <h2 className="card-title" style={{ fontSize: 15, marginTop: 2 }}>
                {activeProject.name}
              </h2>
            </div>
            <div style={{ display: "flex", gap: 8 }}>
              <span className="badge badge-accent">{activeProject.category}</span>
              <button
                type="button"
                className="btn btn-sm btn-primary"
                onClick={() => void onCreateSessionForProject()}
              >
                New ACP Session in Project
              </button>
            </div>
          </div>
          <p style={{ margin: "0 0 8px", color: "var(--text-secondary)" }}>{activeProject.topic}</p>
          <div className="mono" style={{ fontSize: 11.5, color: "var(--text-muted)", marginBottom: 10 }}>
            {activeProject.workspacePath}
          </div>
          {projectStructure.length > 0 && (
            <div style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>
              {projectStructure
                .filter((e) => e.isDirectory)
                .map((dir) => (
                  <span key={dir.name} className="badge mono">
                    <FolderIcon size={12} /> {dir.name} ({dir.fileCount})
                  </span>
                ))}
            </div>
          )}
        </div>
      )}

      <div className="card">
        <div className="card-header">
          <h2 className="card-title">Recent Projects ({projects.length})</h2>
          <button type="button" className="btn btn-sm" onClick={onOpenNewProjectModal}>
            + New Project
          </button>
        </div>

        {projects.length === 0 ? (
          <div style={{ color: "var(--text-secondary)", padding: "10px 0" }}>
            No projects yet. Click <strong>+ Generate New Short</strong> to create a structured project
            workspace in SQLite and on disk.
          </div>
        ) : (
          <div className="project-list">
            {projects.map((p) => (
              <div
                key={p.id}
                className={`project-card ${activeProject?.id === p.id ? "active" : ""}`}
                onClick={() => void onOpenProject(p.id)}
              >
                <div style={{ display: "flex", justifyContent: "space-between", gap: 8 }}>
                  <strong style={{ fontSize: 13.5 }}>{p.name}</strong>
                  <span className="badge">{p.status}</span>
                </div>
                <div style={{ fontSize: 12, color: "var(--text-secondary)" }}>{p.topic}</div>
                <div style={{ display: "flex", justifyContent: "space-between", marginTop: "auto" }}>
                  <span className="badge badge-accent">{p.category}</span>
                  <span className="mono" style={{ fontSize: 11, color: "var(--text-muted)" }}>
                    {new Date(p.updatedAt).toLocaleDateString()}
                  </span>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
};

interface PhaseFoundationViewProps {
  title: string;
  phaseBadge: string;
  subtitle: string;
  activeProject: ProjectRecord | null;
  relevantDirs: string[];
  projectStructure: ProjectDirectoryEntry[];
  capabilities: string[];
  binaryCard?: {
    label: string;
    installed: boolean;
    version: string | null;
    path: string;
    error: string | null;
  };
  onOpenStudioDrawer: () => void;
  onOpenNewProjectModal: () => void;
}

const PhaseFoundationView: React.FC<PhaseFoundationViewProps> = ({
  title,
  phaseBadge,
  subtitle,
  activeProject,
  relevantDirs,
  projectStructure,
  capabilities,
  binaryCard,
  onOpenStudioDrawer,
  onOpenNewProjectModal
}) => {
  return (
    <div>
      <div className="page-header">
        <div>
          <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 4 }}>
            <h1 className="page-title">{title}</h1>
            <span className="badge badge-accent">{phaseBadge}</span>
          </div>
          <p className="page-subtitle">{subtitle}</p>
        </div>
        <div style={{ display: "flex", gap: 8 }}>
          <button type="button" className="btn" onClick={onOpenStudioDrawer}>
            Open Antigravity Studio
          </button>
          {!activeProject && (
            <button type="button" className="btn btn-primary" onClick={onOpenNewProjectModal}>
              + New Project
            </button>
          )}
        </div>
      </div>

      {binaryCard && (
        <div className="card" style={{ marginBottom: 14 }}>
          <div className="card-header">
            <span className="card-title">{binaryCard.label}</span>
            <span className={`badge ${binaryCard.installed ? "badge-ok" : "badge-err"}`}>
              {binaryCard.installed ? "Ready" : "Not Available"}
            </span>
          </div>
          <div className="mono" style={{ color: "var(--text-secondary)" }}>
            {binaryCard.version ?? binaryCard.error} ({binaryCard.path})
          </div>
        </div>
      )}

      <div className="card" style={{ marginBottom: 14 }}>
        <div className="card-header">
          <span className="card-title">Module Status & Roadmap</span>
        </div>
        <ul style={{ margin: 0, paddingLeft: 18, color: "var(--text-secondary)" }}>
          {capabilities.map((item, idx) => (
            <li key={idx} style={{ marginBottom: 6 }}>
              {item}
            </li>
          ))}
        </ul>
      </div>

      <div className="card">
        <div className="card-header">
          <span className="card-title">Project Asset Directories</span>
          {activeProject && <span className="mono badge">{activeProject.slug}</span>}
        </div>
        {!activeProject ? (
          <div style={{ color: "var(--text-muted)" }}>
            Select or create a project on the Dashboard to view its provisioned asset folders.
          </div>
        ) : (
          <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
            {relevantDirs.map((dirName) => {
              const info = projectStructure.find((e) => e.name === dirName);
              return (
                <div
                  key={dirName}
                  style={{
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "space-between",
                    padding: "8px 10px",
                    border: "1px solid var(--border-subtle)",
                    borderRadius: "var(--radius-sm)",
                    background: "var(--bg-input)"
                  }}
                >
                  <span className="mono">
                    {activeProject.workspacePath}/{dirName}
                  </span>
                  <span className="badge">{info ? `${info.fileCount} files` : "0 files"}</span>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
};

const SettingsView: React.FC<SectionProps> = ({
  acp,
  environment,
  settings,
  logs,
  permissionLogs,
  ttsCredentials,
  onUpdateSettings,
  onConnectAcp,
  onDisconnectAcp,
  onReconnectAcp,
  onSaveTtsCredential,
  onClearTtsCredential,
  onTestTtsConnection
}) => {
  const [form, setForm] = useState<AppSettings>(settings);
  React.useEffect(() => {
    setForm(settings);
  }, [settings]);
  const [saving, setSaving] = useState(false);
  const [saveMessage, setSaveMessage] = useState<string | null>(null);
  const [elevenKey, setElevenKey] = useState("");
  const [googleKey, setGoogleKey] = useState("");
  const [ttsCredMsg, setTtsCredMsg] = useState<Record<string, string>>({});

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setSaveMessage(null);
    try {
      await onUpdateSettings(form);
      setSaveMessage("Settings saved to SQLite.");
    } catch (err) {
      setSaveMessage(err instanceof Error ? err.message : String(err));
    } finally {
      setSaving(false);
    }
  };

  return (
    <div>
      <div className="page-header">
        <div>
          <h1 className="page-title">Settings & ACP Diagnostics</h1>
          <p className="page-subtitle">
            Executable paths, Antigravity ACP runtime model inspection, permission audit log, and logs.
          </p>
        </div>
      </div>

      <div className="grid-two">
        <form className="card" onSubmit={handleSave}>
          <div className="card-header">
            <h2 className="card-title">System Paths & Defaults</h2>
          </div>

          <div className="field-group">
            <label className="field-label">Antigravity CLI Executable (`agy` / `agy.exe`)</label>
            <div style={{ display: "flex", gap: 6 }}>
              <input
                className="input mono"
                style={{ flex: 1 }}
                value={form.agyBinaryPath}
                onChange={(e) => setForm({ ...form, agyBinaryPath: e.target.value })}
              />
              <button
                type="button"
                className="btn btn-sm"
                onClick={async () => {
                  const picked = await window.shortsFactory.browseSettingPath({
                    kind: "file",
                    title: "Select Antigravity CLI Executable (agy / agy.exe)",
                    defaultPath: form.agyBinaryPath
                  });
                  if (picked) setForm({ ...form, agyBinaryPath: picked });
                }}
              >
                Browse…
              </button>
            </div>
          </div>

          <div className="field-group">
            <label className="field-label">Projects Storage Root</label>
            <div style={{ display: "flex", gap: 6 }}>
              <input
                className="input mono"
                style={{ flex: 1 }}
                value={form.projectsRootDir}
                onChange={(e) => setForm({ ...form, projectsRootDir: e.target.value })}
              />
              <button
                type="button"
                className="btn btn-sm"
                onClick={async () => {
                  const picked = await window.shortsFactory.browseSettingPath({
                    kind: "directory",
                    title: "Select Projects Storage Directory",
                    defaultPath: form.projectsRootDir
                  });
                  if (picked) setForm({ ...form, projectsRootDir: picked });
                }}
              >
                Browse…
              </button>
            </div>
          </div>

          <div className="field-group">
            <label className="field-label">Blender Executable (`blender` / `blender.exe`)</label>
            <div style={{ display: "flex", gap: 6 }}>
              <input
                className="input mono"
                style={{ flex: 1 }}
                value={form.blenderBinaryPath}
                onChange={(e) => setForm({ ...form, blenderBinaryPath: e.target.value })}
              />
              <button
                type="button"
                className="btn btn-sm"
                onClick={async () => {
                  const picked = await window.shortsFactory.browseSettingPath({
                    kind: "file",
                    title: "Select Blender Executable (blender / blender.exe)",
                    defaultPath: form.blenderBinaryPath
                  });
                  if (picked) setForm({ ...form, blenderBinaryPath: picked });
                }}
              >
                Browse…
              </button>
            </div>
          </div>

          <div className="field-group">
            <label className="field-label">FFmpeg Executable (`ffmpeg` / `ffmpeg.exe`)</label>
            <div style={{ display: "flex", gap: 6 }}>
              <input
                className="input mono"
                style={{ flex: 1 }}
                value={form.ffmpegBinaryPath}
                onChange={(e) => setForm({ ...form, ffmpegBinaryPath: e.target.value })}
              />
              <button
                type="button"
                className="btn btn-sm"
                onClick={async () => {
                  const picked = await window.shortsFactory.browseSettingPath({
                    kind: "file",
                    title: "Select FFmpeg Executable (ffmpeg / ffmpeg.exe)",
                    defaultPath: form.ffmpegBinaryPath
                  });
                  if (picked) setForm({ ...form, ffmpegBinaryPath: picked });
                }}
              >
                Browse…
              </button>
            </div>
          </div>

          <label
            style={{
              display: "flex",
              alignItems: "center",
              gap: 8,
              cursor: "pointer",
              marginBottom: 10,
              fontSize: 12.5
            }}
          >
            <input
              type="checkbox"
              checked={Boolean(form.autoFitNarrationToStoryboard)}
              onChange={(e) =>
                setForm({ ...form, autoFitNarrationToStoryboard: e.target.checked })
              }
            />
            <span>Automatically fit narration to storyboard duration (Voice Studio default)</span>
          </label>

          <label
            style={{
              display: "flex",
              alignItems: "center",
              gap: 8,
              cursor: "pointer",
              marginBottom: 10,
              fontSize: 12.5
            }}
          >
            <input
              type="checkbox"
              checked={Boolean(form.disableGpuHip)}
              onChange={(e) => setForm({ ...form, disableGpuHip: e.target.checked })}
            />
            <span>Disable GPU/HIP rendering globally (enforce CPU-only Cycles rendering)</span>
          </label>

          <label
            style={{
              display: "flex",
              alignItems: "center",
              gap: 8,
              cursor: "pointer",
              marginBottom: 14,
              fontSize: 12.5,
              opacity: form.disableGpuHip ? 0.55 : 1
            }}
          >
            <input
              type="checkbox"
              disabled={Boolean(form.disableGpuHip)}
              checked={Boolean(form.enableHipRt) && !form.disableGpuHip}
              onChange={(e) => setForm({ ...form, enableHipRt: e.target.checked })}
            />
            <span>Enable experimental HIP RT hardware raytracing (default OFF for stability)</span>
          </label>

          <div
            style={{
              borderTop: "1px solid var(--border-subtle)",
              paddingTop: 12,
              marginBottom: 14
            }}
          >
            <div style={{ fontWeight: 600, fontSize: 12.5, marginBottom: 8 }}>
              Free 3D Asset Library Preferences (No Paid APIs / No Daily Cap)
            </div>
            <label
              style={{
                display: "flex",
                alignItems: "center",
                gap: 8,
                cursor: "pointer",
                marginBottom: 10,
                fontSize: 12.5
              }}
            >
              <input
                type="checkbox"
                checked={Boolean(form.assetAllowCcBy)}
                onChange={(e) => setForm({ ...form, assetAllowCcBy: e.target.checked })}
              />
              <span>
                Allow CC BY assets in addition to CC0 (automatically generates attribution records)
              </span>
            </label>
            <div className="field" style={{ maxWidth: 320 }}>
              <label className="field-label">
                Optional Daily Free Asset Target (not a cap or background job)
              </label>
              <input
                className="input mono"
                type="number"
                min={0}
                max={100}
                value={form.assetDailyUsageTarget ?? 2}
                onChange={(e) =>
                  setForm({
                    ...form,
                    assetDailyUsageTarget: Math.max(0, Number(e.target.value) || 0)
                  })
                }
              />
            </div>
          </div>

          <div
            style={{
              borderTop: "1px solid var(--border-subtle)",
              paddingTop: 12,
              marginBottom: 14
            }}
          >
            <div style={{ fontWeight: 600, fontSize: 12.5, marginBottom: 8 }}>
              Animation Inspection &amp; Quality Control (CPU-Only)
            </div>
            <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(170px, 1fr))", gap: 10, marginBottom: 10 }}>
              <div className="field">
                <label className="field-label">Preview Resolution (%)</label>
                <input
                  className="input mono"
                  type="number"
                  min={10}
                  max={100}
                  value={form.animationInspection?.previewResolutionPercent ?? 25}
                  onChange={(e) =>
                    setForm({
                      ...form,
                      animationInspection: {
                        previewResolutionPercent: Math.max(10, Math.min(100, Number(e.target.value) || 25)),
                        previewSamples: form.animationInspection?.previewSamples ?? 4,
                        samplingDensityFrames: form.animationInspection?.samplingDensityFrames ?? 5,
                        maxAutoRepairAttempts: form.animationInspection?.maxAutoRepairAttempts ?? 2,
                        strictness: form.animationInspection?.strictness ?? "standard",
                        autoRepairEnabled: form.animationInspection?.autoRepairEnabled ?? true,
                        manualApprovalRequired: form.animationInspection?.manualApprovalRequired ?? false,
                        visualAiEnabled: form.animationInspection?.visualAiEnabled ?? true,
                        generatePreviewClips: form.animationInspection?.generatePreviewClips ?? false
                      }
                    })
                  }
                />
              </div>
              <div className="field">
                <label className="field-label">Preview Samples (CPU)</label>
                <input
                  className="input mono"
                  type="number"
                  min={1}
                  max={64}
                  value={form.animationInspection?.previewSamples ?? 4}
                  onChange={(e) =>
                    setForm({
                      ...form,
                      animationInspection: {
                        previewResolutionPercent: form.animationInspection?.previewResolutionPercent ?? 25,
                        previewSamples: Math.max(1, Math.min(64, Number(e.target.value) || 4)),
                        samplingDensityFrames: form.animationInspection?.samplingDensityFrames ?? 5,
                        maxAutoRepairAttempts: form.animationInspection?.maxAutoRepairAttempts ?? 2,
                        strictness: form.animationInspection?.strictness ?? "standard",
                        autoRepairEnabled: form.animationInspection?.autoRepairEnabled ?? true,
                        manualApprovalRequired: form.animationInspection?.manualApprovalRequired ?? false,
                        visualAiEnabled: form.animationInspection?.visualAiEnabled ?? true,
                        generatePreviewClips: form.animationInspection?.generatePreviewClips ?? false
                      }
                    })
                  }
                />
              </div>
              <div className="field">
                <label className="field-label">Max Auto Repairs / Shot</label>
                <input
                  className="input mono"
                  type="number"
                  min={0}
                  max={5}
                  value={form.animationInspection?.maxAutoRepairAttempts ?? 2}
                  onChange={(e) =>
                    setForm({
                      ...form,
                      animationInspection: {
                        previewResolutionPercent: form.animationInspection?.previewResolutionPercent ?? 25,
                        previewSamples: form.animationInspection?.previewSamples ?? 4,
                        samplingDensityFrames: form.animationInspection?.samplingDensityFrames ?? 5,
                        maxAutoRepairAttempts: Math.max(0, Math.min(5, Number(e.target.value) || 0)),
                        strictness: form.animationInspection?.strictness ?? "standard",
                        autoRepairEnabled: form.animationInspection?.autoRepairEnabled ?? true,
                        manualApprovalRequired: form.animationInspection?.manualApprovalRequired ?? false,
                        visualAiEnabled: form.animationInspection?.visualAiEnabled ?? true,
                        generatePreviewClips: form.animationInspection?.generatePreviewClips ?? false
                      }
                    })
                  }
                />
              </div>
              <div className="field">
                <label className="field-label">Strictness</label>
                <select
                  className="select"
                  value={form.animationInspection?.strictness ?? "standard"}
                  onChange={(e) =>
                    setForm({
                      ...form,
                      animationInspection: {
                        previewResolutionPercent: form.animationInspection?.previewResolutionPercent ?? 25,
                        previewSamples: form.animationInspection?.previewSamples ?? 4,
                        samplingDensityFrames: form.animationInspection?.samplingDensityFrames ?? 5,
                        maxAutoRepairAttempts: form.animationInspection?.maxAutoRepairAttempts ?? 2,
                        strictness: e.target.value as "relaxed" | "standard" | "strict",
                        autoRepairEnabled: form.animationInspection?.autoRepairEnabled ?? true,
                        manualApprovalRequired: form.animationInspection?.manualApprovalRequired ?? false,
                        visualAiEnabled: form.animationInspection?.visualAiEnabled ?? true,
                        generatePreviewClips: form.animationInspection?.generatePreviewClips ?? false
                      }
                    })
                  }
                >
                  <option value="relaxed">Relaxed</option>
                  <option value="standard">Standard</option>
                  <option value="strict">Strict (Warnings fail)</option>
                </select>
              </div>
            </div>
            <div style={{ display: "flex", gap: 16, flexWrap: "wrap", fontSize: 12.5 }}>
              <label style={{ display: "flex", alignItems: "center", gap: 6, cursor: "pointer" }}>
                <input
                  type="checkbox"
                  checked={form.animationInspection?.autoRepairEnabled ?? true}
                  onChange={(e) =>
                    setForm({
                      ...form,
                      animationInspection: {
                        previewResolutionPercent: form.animationInspection?.previewResolutionPercent ?? 25,
                        previewSamples: form.animationInspection?.previewSamples ?? 4,
                        samplingDensityFrames: form.animationInspection?.samplingDensityFrames ?? 5,
                        maxAutoRepairAttempts: form.animationInspection?.maxAutoRepairAttempts ?? 2,
                        strictness: form.animationInspection?.strictness ?? "standard",
                        autoRepairEnabled: e.target.checked,
                        manualApprovalRequired: form.animationInspection?.manualApprovalRequired ?? false,
                        visualAiEnabled: form.animationInspection?.visualAiEnabled ?? true,
                        generatePreviewClips: form.animationInspection?.generatePreviewClips ?? false
                      }
                    })
                  }
                />
                <span>Enable automatic safe repairs</span>
              </label>
              <label style={{ display: "flex", alignItems: "center", gap: 6, cursor: "pointer" }}>
                <input
                  type="checkbox"
                  checked={form.animationInspection?.manualApprovalRequired ?? false}
                  onChange={(e) =>
                    setForm({
                      ...form,
                      animationInspection: {
                        previewResolutionPercent: form.animationInspection?.previewResolutionPercent ?? 25,
                        previewSamples: form.animationInspection?.previewSamples ?? 4,
                        samplingDensityFrames: form.animationInspection?.samplingDensityFrames ?? 5,
                        maxAutoRepairAttempts: form.animationInspection?.maxAutoRepairAttempts ?? 2,
                        strictness: form.animationInspection?.strictness ?? "standard",
                        autoRepairEnabled: form.animationInspection?.autoRepairEnabled ?? true,
                        manualApprovalRequired: e.target.checked,
                        visualAiEnabled: form.animationInspection?.visualAiEnabled ?? true,
                        generatePreviewClips: form.animationInspection?.generatePreviewClips ?? false
                      }
                    })
                  }
                />
                <span>Require manual shot approval before final render</span>
              </label>
              <label style={{ display: "flex", alignItems: "center", gap: 6, cursor: "pointer" }}>
                <input
                  type="checkbox"
                  checked={form.animationInspection?.visualAiEnabled ?? true}
                  onChange={(e) =>
                    setForm({
                      ...form,
                      animationInspection: {
                        previewResolutionPercent: form.animationInspection?.previewResolutionPercent ?? 25,
                        previewSamples: form.animationInspection?.previewSamples ?? 4,
                        samplingDensityFrames: form.animationInspection?.samplingDensityFrames ?? 5,
                        maxAutoRepairAttempts: form.animationInspection?.maxAutoRepairAttempts ?? 2,
                        strictness: form.animationInspection?.strictness ?? "standard",
                        autoRepairEnabled: form.animationInspection?.autoRepairEnabled ?? true,
                        manualApprovalRequired: form.animationInspection?.manualApprovalRequired ?? false,
                        visualAiEnabled: e.target.checked,
                        generatePreviewClips: form.animationInspection?.generatePreviewClips ?? false
                      }
                    })
                  }
                />
                <span>Enable Visual AI inspection when ACP supports images</span>
              </label>
            </div>
          </div>

          <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
            <button type="submit" className="btn btn-primary" disabled={saving}>
              {saving ? "Saving..." : "Save Settings"}
            </button>
            {saveMessage && (
              <span style={{ fontSize: 12, color: "var(--text-secondary)" }}>{saveMessage}</span>
            )}
          </div>
        </form>

        <div className="card">
          <div className="card-header">
            <h2 className="card-title">Antigravity ACP Runtime & Model Configuration</h2>
            <div style={{ display: "flex", gap: 6 }}>
              <button type="button" className="btn btn-sm" onClick={() => void onConnectAcp()}>
                Connect
              </button>
              <button type="button" className="btn btn-sm" onClick={() => void onReconnectAcp()}>
                Reconnect
              </button>
              <button type="button" className="btn btn-sm" onClick={() => void onDisconnectAcp()}>
                Disconnect
              </button>
            </div>
          </div>

          <div className="alert-banner" style={{ marginBottom: 10 }}>
            {acp.runtimeNotes}
          </div>

          <div style={{ display: "flex", flexDirection: "column", gap: 6, fontSize: 12.5 }}>
            <div>
              Status: <strong className="mono">{acp.status}</strong> (PID:{" "}
              <span className="mono">{acp.pid ?? "none"}</span>)
            </div>
            <div>
              Current Runtime Model:{" "}
              <strong className="mono">{acp.currentModelId ?? "Create a session to detect"}</strong>
            </div>
            <div>
              Available ACP Models:{" "}
              <span className="mono">
                {acp.availableModels.length > 0
                  ? acp.availableModels.map((m) => m.modelId).join(", ")
                  : "Pending session/new"}
              </span>
            </div>
            <div>
              Python Venv:{" "}
              <span className="mono">
                {environment.pythonVenv.version ?? environment.pythonVenv.error}
              </span>
            </div>
            <div>
              Security Policy:{" "}
              <span className="badge badge-ok">--dangerously-skip-permissions disabled</span>{" "}
              <span className="badge badge-ok">.gemini/.env isolated</span>
            </div>
          </div>
        </div>
      </div>

      <div className="card" style={{ marginBottom: 14 }}>
        <div className="card-header">
          <h2 className="card-title">TTS Provider Credentials (Secure Storage)</h2>
          <span className="badge mono">
            Backend: {ttsCredentials[0]?.storageBackend ?? "unknown"}
          </span>
        </div>
        <p style={{ margin: "0 0 12px", fontSize: 12, color: "var(--text-secondary)" }}>
          Credentials are stored encrypted via OS secure storage (Windows DPAPI on Windows, KWallet
          / Secret Service on Linux) or session memory when encryption is unavailable — never
          written to <code className="mono">production.json</code>, project folders, renderer state,
          or logs.
        </p>

        <div className="grid-two" style={{ marginBottom: 0 }}>
          {ttsCredentials.map((cred) => {
            const isEleven = cred.providerId === "elevenlabs";
            const inputVal = isEleven ? elevenKey : googleKey;
            const setInputVal = isEleven ? setElevenKey : setGoogleKey;
            return (
              <div
                key={cred.providerId}
                style={{
                  padding: 12,
                  border: "1px solid var(--border-subtle)",
                  borderRadius: "var(--radius-sm)",
                  background: "var(--bg-input)"
                }}
              >
                <div style={{ display: "flex", justifyContent: "space-between", marginBottom: 8 }}>
                  <strong>{cred.displayName}</strong>
                  <span className={`badge ${cred.configured ? "badge-ok" : "badge-warn"}`}>
                    {cred.configured ? `${cred.source}: ${cred.hint}` : "Not configured"}
                  </span>
                </div>

                {isEleven ? (
                  <input
                    type="password"
                    className="input mono"
                    placeholder="Enter ElevenLabs API key..."
                    value={inputVal}
                    onChange={(e) => setInputVal(e.target.value)}
                  />
                ) : (
                  <textarea
                    className="textarea mono"
                    rows={2}
                    placeholder="Enter Google Cloud TTS API key or paste Service Account JSON..."
                    value={inputVal}
                    onChange={(e) => setInputVal(e.target.value)}
                  />
                )}

                <div style={{ display: "flex", gap: 6, marginTop: 8, flexWrap: "wrap" }}>
                  <button
                    type="button"
                    className="btn btn-primary btn-sm"
                    disabled={!inputVal.trim()}
                    onClick={async () => {
                      try {
                        await onSaveTtsCredential({
                          providerId: cred.providerId,
                          secret: inputVal.trim(),
                          sessionOnly: !cred.persistentStorageAvailable
                        });
                        setInputVal("");
                        setTtsCredMsg((p) => ({
                          ...p,
                          [cred.providerId]: "Credential saved securely."
                        }));
                      } catch (err) {
                        setTtsCredMsg((p) => ({
                          ...p,
                          [cred.providerId]: err instanceof Error ? err.message : String(err)
                        }));
                      }
                    }}
                  >
                    {cred.persistentStorageAvailable ? "Save to Keychain" : "Save (Session Only)"}
                  </button>
                  <button
                    type="button"
                    className="btn btn-sm"
                    disabled={!cred.configured}
                    onClick={async () => {
                      try {
                        const res = await onTestTtsConnection(cred.providerId);
                        setTtsCredMsg((p) => ({ ...p, [cred.providerId]: res.message }));
                      } catch (err) {
                        setTtsCredMsg((p) => ({
                          ...p,
                          [cred.providerId]: err instanceof Error ? err.message : String(err)
                        }));
                      }
                    }}
                  >
                    Test Connection
                  </button>
                  <button
                    type="button"
                    className="btn btn-danger btn-sm"
                    disabled={!cred.configured}
                    onClick={async () => {
                      await onClearTtsCredential(cred.providerId);
                      setTtsCredMsg((p) => ({ ...p, [cred.providerId]: "Cleared." }));
                    }}
                  >
                    Clear
                  </button>
                </div>

                {ttsCredMsg[cred.providerId] && (
                  <div style={{ fontSize: 11.5, color: "var(--text-secondary)", marginTop: 6 }}>
                    {ttsCredMsg[cred.providerId]}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </div>

      <div className="card" style={{ marginBottom: 14 }}>
        <div className="card-header">
          <h2 className="card-title">Permission Approval Audit Log ({permissionLogs.length})</h2>
        </div>
        <div className="table-wrap">
          <table className="data-table">
            <thead>
              <tr>
                <th>Time</th>
                <th>Action</th>
                <th>Kind</th>
                <th>Decision</th>
                <th>Target Paths</th>
              </tr>
            </thead>
            <tbody>
              {permissionLogs.length === 0 ? (
                <tr>
                  <td colSpan={5} style={{ color: "var(--text-muted)" }}>
                    No permission requests recorded yet.
                  </td>
                </tr>
              ) : (
                permissionLogs.map((entry) => (
                  <tr key={entry.id}>
                    <td className="mono">{new Date(entry.createdAt).toLocaleTimeString()}</td>
                    <td>{entry.title}</td>
                    <td>
                      <span className="badge">{entry.kind ?? "other"}</span>
                    </td>
                    <td>
                      <span
                        className={`badge ${
                          entry.optionId === "allow" ? "badge-ok" : "badge-err"
                        }`}
                      >
                        {entry.decision}
                        {entry.optionId ? ` (${entry.optionId})` : ""}
                      </span>
                    </td>
                    <td className="mono">{entry.targetPaths.join(", ") || "-"}</td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>

      <div className="card">
        <div className="card-header">
          <h2 className="card-title">Application Logs ({logs.length})</h2>
        </div>
        <div className="diff-box" style={{ maxHeight: 260 }}>
          {logs.length === 0
            ? "No logs yet."
            : logs
                .map(
                  (l) =>
                    `[${l.createdAt}] [${l.level.toUpperCase()}] [${l.source}] ${l.message}${
                      l.details ? ` :: ${l.details}` : ""
                    }`
                )
                .join("\n")}
        </div>
      </div>
    </div>
  );
};
