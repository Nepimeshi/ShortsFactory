import type {
  YoutubeAutomationConfig,
  YoutubePrivacyStatus
} from "../../shared/domainTypes.js";

export const YOUTUBE_OAUTH_AUTH_URL = "https://accounts.google.com/o/oauth2/v2/auth";
export const YOUTUBE_OAUTH_TOKEN_URL = "https://oauth2.googleapis.com/token";
export const YOUTUBE_OAUTH_REVOKE_URL = "https://oauth2.googleapis.com/revoke";
export const YOUTUBE_API_BASE_URL = "https://www.googleapis.com/youtube/v3";
export const YOUTUBE_UPLOAD_BASE_URL = "https://www.googleapis.com/upload/youtube/v3";

export const YOUTUBE_REQUIRED_SCOPES = [
  "https://www.googleapis.com/auth/youtube.upload",
  "https://www.googleapis.com/auth/youtube.readonly"
] as const;

export const YOUTUBE_CATEGORIES: ReadonlyArray<{ id: string; label: string }> = [
  { id: "27", label: "Education (27)" },
  { id: "28", label: "Science & Technology (28)" },
  { id: "24", label: "Entertainment (24)" },
  { id: "22", label: "People & Blogs (22)" },
  { id: "26", label: "Howto & Style (26)" },
  { id: "1", label: "Film & Animation (1)" }
];

export interface YoutubeOAuthClientCredentials {
  clientId: string;
  clientSecret: string | null;
  projectId: string | null;
  redirectUris: string[];
}

export interface YoutubeOAuthTokens {
  accessToken: string;
  refreshToken: string | null;
  expiresAt: string;
  scope: string;
  tokenType: string;
}

export function createDefaultYoutubeAutomationConfig(): YoutubeAutomationConfig {
  return {
    autoUploadCompletedVideos: false,
    autoPublishImmediately: false,
    autoScheduleUploads: false,
    defaultPrivacyStatus: "private",
    defaultCategoryId: "27",
    preferredPublishingDays: [1, 3, 5],
    preferredPublishingTime: "15:00",
    defaultMadeForKids: false
  };
}

export function normalizeYoutubePrivacy(
  value: unknown,
  fallback: YoutubePrivacyStatus = "private"
): YoutubePrivacyStatus {
  if (value === "private" || value === "unlisted" || value === "public") {
    return value;
  }
  return fallback;
}
