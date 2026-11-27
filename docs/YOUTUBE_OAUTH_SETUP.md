# Shorts Factory — YouTube Integration & Optional Auto-Publishing Guide

Shorts Factory uses the official **Google OAuth 2.0 Desktop Application Flow** and **YouTube Data API v3** (`videos.insert`, `videos.list`, `thumbnails.set`). Connecting a YouTube account is strictly optional—manual video creation and Phase 7 autonomous video generation continue working offline/locally without any YouTube connection.

---

## 1. Create a Google Cloud Project

1. Open the Google Cloud Console: <https://console.cloud.google.com/>
2. Click the project selector dropdown in the top bar and select **New Project**.
3. Name the project (for example, `Shorts Factory Desktop`) and click **Create**.
4. Make sure the new project is selected in the top project switcher.

## 2. Enable YouTube Data API v3

1. In the left navigation menu, open **APIs & Services -> Library**.
2. Search for **YouTube Data API v3**.
3. Open **YouTube Data API v3** and click **Enable**.

## 3. Create Desktop OAuth Credentials

1. Go to **APIs & Services -> OAuth consent screen**.
   - Choose **External** (or **Internal** if using Google Workspace) and click **Create**.
   - Fill in App Name (`Shorts Factory`), User Support Email, and Developer Contact Email.
   - Click **Add or Remove Scopes** and add:
     - `https://www.googleapis.com/auth/youtube.upload`
     - `https://www.googleapis.com/auth/youtube.readonly`
   - Under **Test users**, add the Google email address that owns your YouTube channel (required while the OAuth app is in **Testing** mode).
2. Go to **APIs & Services -> Credentials**.
3. Click **+ Create Credentials -> OAuth client ID**.
4. Under **Application type**, select **Desktop app** (NOT *Web application*).
5. Click **Create**, then click **Download JSON** to save `client_secret_*.json` to disk.

## 4. Import Credentials into Shorts Factory

1. Launch Shorts Factory and open the **Publishing (P8)** tab.
2. Open the **Account** subtab.
3. Click **Choose OAuth JSON File...** (or paste the `{"installed": ...}` JSON directly) and click **Import**.
4. Credentials and future OAuth tokens are encrypted locally using OS `safeStorage` (never stored in plain SQLite columns, logs, or renderer state).

## 5. Connect a YouTube Channel

1. In **Publishing -> Account**, click **Connect YouTube in Browser**.
2. Shorts Factory opens your system default browser using Google's official Desktop loopback flow (`http://127.0.0.1:<ephemeral_port>/oauth2callback`) with `state` validation and S256 PKCE.
3. Authorize access for your channel. Once you see **"YouTube Connected"**, close the browser tab.
4. Your channel title, handle, subscriber count, and connection status appear in the Account panel. Click **Disconnect** at any time to revoke and remove stored tokens.

## 6. Upload a Video Manually

1. Open **Publishing -> Uploads & Queue**.
2. Select a completed project containing an assembled MP4 in `11_video/`.
3. Review or edit Title, Description, Tags, Category, and JPEG/PNG Thumbnail (auto-populated from Phase 6 `publishing_package.json` / `09_metadata/metadata.json`).
4. Explicitly choose Visibility (**Private**, **Unlisted**, or **Public** — **Private** is the default for new installations).
5. Confirm visibility and click **Upload to YouTube**.
6. Shorts Factory initiates a resumable upload session (`uploadType=resumable`), streams video chunks with progress tracking, waits until YouTube reports `processingStatus = "succeeded"`, and then applies your custom thumbnail via `thumbnails.set`. Local video and thumbnail files are never deleted after upload.

## 7. Enable Optional Automatic Uploads

1. Open **Publishing -> Automation Preferences**.
2. By default, **Automatically upload completed videos to YouTube**, **Automatically publish immediately**, and **Automatically schedule uploads** are all **disabled**.
3. Only if desired, explicitly check **Automatically upload completed videos to YouTube**, choose **Default Privacy Setting** (`Private` recommended), and click **Save YouTube Automation Settings**.
4. Enabling Phase 7 production automation **never** enables YouTube uploading or public publishing on its own.

## 8. Configure Scheduled Publishing (`publishAt`)

1. **Manual Scheduling**: In **Uploads & Queue**, check **Schedule publish date & time**, set Visibility to **Private** (required by the YouTube Data API whenever `publishAt` is present), and pick a future local date/time. Shorts Factory converts your local time to UTC ISO-8601 and lets YouTube handle the scheduled reveal after processing completes.
2. **Automatic Scheduling**: In **Automation Preferences**, enable **Automatically upload completed videos to YouTube** and **Automatically schedule uploads using preferred days & time**, choose active weekdays and preferred local time, and click **Save YouTube Automation Settings**.
