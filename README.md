# কৃষি ভিশন | Agri-Vision

**Real-time Gemini Live video and voice crop advisor built for Bangladeshi farmers — zero login required.**

Farmers open the app, point their phone camera at a rice, tomato, potato, brinjal, chili, mango, or jute plant, and speak naturally in **Bangla (বাংলা)** (or English) to get instant spoken guidance, structured diagnosis cards, organic/local remedies, and Upazila Agriculture Office / Krishi Call Center (`16123`) referral when needed.

---

## Download Mobile App (Android APK)

[![Download Agri-Vision APK](https://img.shields.io/badge/Download_Android_App-agri--vision.apk-15803D?style=for-the-badge&logo=android&logoColor=white)](https://github.com/ampfibi1/agri-vision/releases/latest/download/agri-vision.apk)

**Direct Mobile Download:** [Download `agri-vision.apk` (Latest Android Release)](https://github.com/ampfibi1/agri-vision/releases/latest/download/agri-vision.apk)

### Install on Your Phone in 3 Steps
1. Tap the **Download Android App (`agri-vision.apk`)** button above (from [GitHub Releases](https://github.com/ampfibi1/agri-vision/releases/latest)).
2. Open the downloaded `agri-vision.apk` file and allow installation from your browser if prompted.
3. Open **Agri-Vision**, allow **Camera** and **Microphone** permissions, and tap **ভিডিও ও কথা শুরু করুন** — no account or login needed.

---

## Core Capabilities

- **Zero-Login Farmer Experience**: Launches directly into the live crop camera and Bangla voice interface.
- **Real-Time Live Video & Voice (`gemini-4-live`)**: Streams 1 FPS crop video frames and 16 kHz PCM microphone audio over Gemini Multimodal Live WebSockets (`BidiGenerateContent`) with instant Bangla spoken responses and live captions.
- **Snap & Diagnose Advisory Cards (`gemini-3.8-flash`)**: Generates a structured **রোগ নির্ণয় পত্র** containing crop identification, severity level, observed symptoms, immediate steps for today, organic & locally available Bangladesh remedies, prevention tips, and one-tap **Krishi Call Center (`16123`)** call support.
- **Bangladeshi Crop Presets & Offline History**: Quick crop focus for ধান (Rice), টমেটো (Tomato), আলু (Potato), বেগুন (Brinjal), মরিচ (Chili), লাউ ও শসা (Gourd/Cucumber), আম (Mango), and পাট (Jute), plus local scan history stored on-device.

---

## Architecture & Tech Stack

| Layer | Technology | Purpose |
| :--- | :--- | :--- |
| **Mobile & Web UI** | React 19, Vite, TypeScript, Tailwind CSS, Capacitor 7 | Bangla-first camera, AudioWorklet voice capture, PWA, and Android APK wrapper |
| **AI Live Streaming** | `@google/genai` ≥ 3.2 (`gemini-4-live`) | Bidirectional audio + video through the server's `/api/live` WebSocket proxy, with server-side tool calls |
| **Snapshot Diagnosis** | `@google/genai` (`gemini-3.8-flash` + fallback) | Structured JSON diagnosis cards and low-bandwidth text/image Q&A |
| **Backend Relay** | Node.js, Express 4 | Keeps `GEMINI_API_KEY` off the public repo, mints ephemeral tokens, serves static web build |
| **APK Build & CI** | GitHub Actions (`release-apk.yml`, `ci.yml`) | Runs tests, builds Vite + Capacitor Android project, and publishes `agri-vision.apk` to Releases |

---

## Live Advisor: Proxy, Verified Knowledge & Vision Tools

The live voice/camera session now runs through the server (`ws /api/live`), so the Gemini key, the knowledge base and the vision model never touch the phone.

| Piece | Where | What it does |
| :--- | :--- | :--- |
| Live proxy | `server/src/live_api/` | Relays 16 kHz mic audio and 1 FPS camera frames to `gemini-4-live` (`@google/genai` ≥ 3.2, `v1beta`), streams 24 kHz speech + captions back, relays barge-in, and auto-resumes the session on dropped rural connections. |
| Verified knowledge (RAG) | `server/src/rag/`, `server/data/rag/` | `query_agricultural_knowledge_base` tool: hybrid keyword + embedding search over verified manuals. When a manual covers the disease, the assistant quotes it and names the source. When none does, it gives the commonly used medicine and dose, clearly labelled as general guidance, with "follow the label dose", mask/gloves and 16123 reminders. |
| Doctor-style vision exam | `server/src/vision_tools/` | `diagnose_crop_disease` examines one close-up leaf per call on a fresh full-resolution still. Unclear leaves are retaken. The disease is confirmed only after 5 leaves (up to 6) agree on at least 2/3 with average confidence ≥ 0.75; then the treatment lookup runs. Mixed results after 6 leaves refer the farmer to an officer. Uses Gemini vision unless `VISION_MODEL_URL` points to a dedicated classifier. |

**Adding verified manuals:** see [`server/data/rag/README.md`](server/data/rag/README.md), then run `npm run rag:ingest`. Verified manual text always takes priority over the assistant's general guidance.

**Secret check:** `npm run check:secrets` (also runs in CI) fails if an API key appears in source or the client bundle.

---

## Git Branching Workflow

This repository follows a structured branching model:
- `main` — Production-ready code; triggers automated Android APK builds & GitHub Releases.
- `develop` — Integration branch where reviewed feature branches merge (`--no-ff`).
- `feat/backend-gemini-live` — Express API (`/api/health`, `/api/live-token`, `/api/diagnose`, `/api/ask`) and automated tests.
- `feat/bangla-live-ui` — React/Vite Bangla UI, AudioWorklet PCM streamer, live captions, and history.
- `feat/android-capacitor-release` — Capacitor Android native project, media permissions, Docker/Render config, and GitHub Actions APK pipeline.
- `docs/readme-download-guide` — Exhibition documentation and one-click APK download link.

---

## Running Locally & At Exhibitions

### 1. Configure Environment
```bash
cp .env.example .env
```
Add your Google Gemini API key from [Google AI Studio](https://aistudio.google.com/apikey) inside `.env`:
```env
GEMINI_API_KEY=your_gemini_api_key_here
PORT=3001
```

### 2. Install Dependencies
Requires Node.js 22 or newer (`@google/genai` 3.x needs it).
```bash
npm --prefix server install
npm --prefix client install
```

### 3. Boot Backend & Frontend
```bash
npm run dev
```
- Frontend dev server: `http://localhost:5173`
- Backend API server: `http://localhost:3001`

### 4. Production Single-Server Boot (serves built UI + API)
```bash
npm run build
npm --prefix server start
```

### 5. Automated Android APK Releases on GitHub
Push to `main` (or trigger **Actions -> Build & Release Android APK**). Configure the GitHub Repository Secret under **Settings -> Secrets and variables -> Actions**:
- `VITE_API_BASE_URL` — URL of your deployed `server/` (for example via `render.yaml` or `Dockerfile`), so downloaded APKs connect automatically with zero setup while keeping `GEMINI_API_KEY` strictly on the backend.
- `ANDROID_KEYSTORE_BASE64` — a permanent signing key, so phones can install a new APK over the old one. Create it once, keep a private backup, and paste the base64 text of the file into the secret:
  ```bash
  keytool -genkeypair -keystore debug.keystore -storepass android -keypass android -alias androiddebugkey -keyalg RSA -keysize 2048 -validity 10000 -dname "CN=Agri-Vision"
  base64 -w0 debug.keystore
  ```
  Without it, users must uninstall the old app before installing each new version.
- Exhibitors can also tap the gear icon in the top-right header of the app to point an already-installed APK to a local laptop server (`http://<laptop-ip>:3001`) if needed.

---

## Rights & Attribution

**Agri-Vision (কৃষি ভিশন)** — All rights reserved © **Abdullah Al Tamjid** (APK Creator & Owner).
