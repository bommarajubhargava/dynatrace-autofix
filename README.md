# Dynatrace AutoFix

A Vercel serverless webhook that:

1. Receives a Dynatrace alert
2. Fetches the offending C# file from GitHub
3. Asks Claude to fix the bug
4. Opens a Pull Request with the patched file
5. Triggers a GitHub Actions `.NET build + test` run on the PR

```
Dynatrace alert
      │
      ▼
POST /api/webhook   ──── 200 OK ────▶ Dynatrace (< 3 s)
      │
      ▼  (async, up to 60 s)
parseDynatraceAlert()
      │
      ▼
fetchFile()  ──── GitHub Contents API
      │
      ▼
getFixFromClaude()  ──── Claude claude-sonnet-4-6
      │
      ▼
createBranch() + commitFix() + openPR()  ──── GitHub REST API
      │
      ▼
GitHub Actions autofix.yml  ──── dotnet restore → build → test
```

---

## Prerequisites

| Tool | Version |
|------|---------|
| Node.js | 18+ |
| Vercel CLI | latest |
| .NET SDK | 8.0+ (in the target repo) |

---

## Setup

### 1. Clone and install

```bash
git clone https://github.com/YOUR_ORG/dynatrace-autofix.git
cd dynatrace-autofix
npm install
```

### 2. Configure environment variables

```bash
cp .env.example .env
# Edit .env with your actual values
```

| Variable | Description |
|----------|-------------|
| `ANTHROPIC_API_KEY` | From [console.anthropic.com](https://console.anthropic.com/settings/keys) |
| `GITHUB_TOKEN` | Fine-grained PAT — needs **Contents** (r/w), **Pull requests** (w), **Issues** (w) |
| `GITHUB_OWNER` | GitHub org or username that owns the target repo |
| `GITHUB_REPO` | Repository name (without the owner prefix) |
| `GITHUB_BASE_BRANCH` | Branch AutoFix PRs target (`main` or `master`) |
| `DYNATRACE_WEBHOOK_TOKEN` | A secret string you invent; you'll paste it into Dynatrace |

### 3. Deploy to Vercel

```bash
npx vercel --prod
```

Copy the deployment URL — you'll need it in step 4.

### 4. Add environment variables in Vercel

```bash
npx vercel env add ANTHROPIC_API_KEY
npx vercel env add GITHUB_TOKEN
npx vercel env add GITHUB_OWNER
npx vercel env add GITHUB_REPO
npx vercel env add GITHUB_BASE_BRANCH
npx vercel env add DYNATRACE_WEBHOOK_TOKEN
```

Or set them in the Vercel dashboard → Project → Settings → Environment Variables.

### 5. Configure the Dynatrace webhook

In Dynatrace: **Settings → Integrations → Problem notifications → Add notification → Custom integration**

| Field | Value |
|-------|-------|
| **Webhook URL** | `https://your-app.vercel.app/api/webhook` |
| **Header name** | `X-Dynatrace-Token` |
| **Header value** | The value you set for `DYNATRACE_WEBHOOK_TOKEN` |
| **Payload** | Dynatrace default JSON (ensure stack trace is included) |
| **State filter** | `OPEN` (or `OPEN,RESOLVED` if you want both) |

### 6. Add GitHub Actions labels (optional)

The workflow creates labels automatically on first use, but you can pre-create them:

```bash
gh label create "needs-human-review" --color "e11d48" --repo YOUR_ORG/YOUR_REPO
gh label create "low-confidence"     --color "f97316" --repo YOUR_ORG/YOUR_REPO
```

---

## Testing locally

### Start the dev server

```bash
npx vercel dev
```

### Send a test webhook

```bash
curl -X POST http://localhost:3000/api/webhook \
  -H "Content-Type: application/json" \
  -H "X-Dynatrace-Token: your-secret-token-here" \
  -d '{
    "ProblemId": "P-TEST-001",
    "State": "OPEN",
    "ProblemTitle": "NullReferenceException in UserService",
    "ProblemURL": "https://example.dynatrace.com/problems/P-TEST-001",
    "stackTrace": "System.NullReferenceException: Object reference not set to an instance of an object.\n   at MyApp.Services.UserService.GetUser(Int32 id) in src/Services/UserService.cs:line 42\n   at MyApp.Controllers.UserController.Get(Int32 id) in src/Controllers/UserController.cs:line 18"
  }'
```

Expected response (immediate):

```json
{ "received": true, "problemId": "P-TEST-001" }
```

Then watch the server logs — you'll see timestamped JSON lines for each pipeline step, and a PR will appear in your repository.

---

## How the async flow works

Vercel Node.js serverless functions stay alive until their async handler resolves. The webhook responds `200 OK` to Dynatrace in the first few milliseconds, then continues running `processAutoFix()` for up to 60 seconds (`maxDuration` in `vercel.json`).

If Claude or GitHub are unavailable, the pipeline always attempts to open a PR — at minimum with the original file and a `needs-human-review` label — so no alert is ever silently dropped.

---

## PR labels

| Label | When applied |
|-------|-------------|
| `needs-human-review` | Claude could not determine a safe fix (`fixApplied: false`) |
| `low-confidence` | Claude flagged the fix as uncertain (`confidence: "low"`) |

Auto-merge is **never** enabled. A human must always approve the PR.

---

## GitHub Actions

The workflow in [.github/workflows/autofix.yml](.github/workflows/autofix.yml) runs on every PR whose head branch starts with `autofix/`. It runs:

1. `dotnet restore`
2. `dotnet build --configuration Release`
3. `dotnet test --configuration Release`

Results are posted as a PR comment and test artifacts are retained for 14 days.
