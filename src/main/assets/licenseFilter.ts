import type { AssetLicenseInfo, AssetLicenseType } from "../../shared/domainTypes.js";

export interface EvaluateLicenseInput {
  rawLicense?: string | null;
  commercialUse?: boolean | null;
  attributionRequired?: boolean | null;
  isFree?: boolean | null;
  author?: string | null;
  title: string;
  sourceUrl: string;
  licenseUrl?: string | null;
  allowCcBy: boolean;
}

/**
 * Strictly evaluates an asset's license before download.
 * - Never assumes an asset is free just because it appeared in search results.
 * - Rejects paid, unknown, non-commercial, or incompatible licenses.
 * - Default mode (allowCcBy=false): allows only CC0 / Public Domain with commercial use and no attribution.
 * - Attribution mode (allowCcBy=true): additionally allows CC-BY and generates a formatted attribution record.
 */
export function evaluateAssetLicense(input: EvaluateLicenseInput): AssetLicenseInfo {
  const rawName = (input.rawLicense ?? "").trim();
  const norm = rawName.toLowerCase();
  const author = input.author?.trim() || null;
  const licenseUrl = input.licenseUrl?.trim() || null;

  if (input.isFree !== true) {
    return {
      type: "INCOMPATIBLE",
      rawName: rawName || "Paid / Unverified Free Status",
      commercialUse: false,
      attributionRequired: true,
      allowed: false,
      reason: "Asset is not explicitly verified as free (paid assets are never downloaded).",
      author,
      licenseUrl,
      attributionText: null
    };
  }

  if (!rawName) {
    return {
      type: "UNKNOWN",
      rawName: "Unknown",
      commercialUse: false,
      attributionRequired: true,
      allowed: false,
      reason: "License is missing or unknown; skipped for safety.",
      author,
      licenseUrl,
      attributionText: null
    };
  }

  // Reject NonCommercial / NoDerivatives / Editorial / Proprietary explicitly
  if (
    /\b(nc|non-?commercial|nd|no-?deriv|editorial|proprietary|all rights reserved|standard license|paid|rf-?no-?redist)/i.test(
      norm
    ) ||
    input.commercialUse === false
  ) {
    return {
      type: "INCOMPATIBLE",
      rawName,
      commercialUse: false,
      attributionRequired: true,
      allowed: false,
      reason: `License "${rawName}" does not allow unrestricted commercial reuse.`,
      author,
      licenseUrl,
      attributionText: null
    };
  }

  // Detect CC0 / Public Domain
  if (
    /\bcc0\b|cc-0|creative commons zero|public domain|\bpd\b|\bwtfpl\b/i.test(norm) &&
    input.attributionRequired !== true
  ) {
    return {
      type: norm.includes("cc0") || norm.includes("cc-0") || norm.includes("zero")
        ? "CC0"
        : "PUBLIC_DOMAIN",
      rawName,
      commercialUse: true,
      attributionRequired: false,
      allowed: true,
      reason: "Verified CC0 / Public Domain license (commercial use allowed, no attribution required).",
      author,
      licenseUrl,
      attributionText: null
    };
  }

  // Detect CC-BY (excluding NC/ND already rejected above; also reject SA unless explicitly compatible — keep CC-BY clean)
  if (/\bcc[\s-]*by\b/i.test(norm) && !/\bsa\b|share-?alike/i.test(norm)) {
    const type: AssetLicenseType = "CC-BY";
    const creditAuthor = author || "Original Creator";
    const attributionText = `"${input.title}" by ${creditAuthor} (${input.sourceUrl}) — Licensed under ${rawName}.`;
    if (!input.allowCcBy) {
      return {
        type,
        rawName,
        commercialUse: true,
        attributionRequired: true,
        allowed: false,
        reason: `License "${rawName}" requires attribution; enable CC BY support in Settings to download.`,
        author,
        licenseUrl,
        attributionText
      };
    }
    return {
      type,
      rawName,
      commercialUse: true,
      attributionRequired: true,
      allowed: true,
      reason: `Allowed under CC BY attribution mode; attribution record generated automatically.`,
      author,
      licenseUrl,
      attributionText
    };
  }

  // Anything else (royalty-free with unclear terms, ShareAlike, custom site license, etc.) is rejected
  return {
    type: "INCOMPATIBLE",
    rawName,
    commercialUse: Boolean(input.commercialUse),
    attributionRequired: input.attributionRequired !== false,
    allowed: false,
    reason: `License "${rawName}" is not CC0 or compatible CC BY.`,
    author,
    licenseUrl,
    attributionText: null
  };
}
