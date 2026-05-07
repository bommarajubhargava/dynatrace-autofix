import { parseDynatraceAlert } from '../lib/dynatrace.js';
import { fetchFile, createBranch, commitFix, openPR, addLabels } from '../lib/github.js';
import { getFixFromClaude } from '../lib/claude.js';

const log = (msg, problemId = 'UNKNOWN', data = {}) =>
  console.log(JSON.stringify({ timestamp: new Date().toISOString(), problemId, message: msg, ...data }));

export default async function handler(req, res) {
  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Method not allowed' });
  }

  const token = req.headers['x-dynatrace-token'] || req.query.token;
  if (token !== process.env.DYNATRACE_WEBHOOK_TOKEN?.trim()) {
    return res.status(401).json({ error: 'Unauthorized' });
  }

  const payload = req.body;
  const problemId = payload?.ProblemId || payload?.problemId || `UNKNOWN-${Date.now()}`;

  log('Webhook received', problemId, { state: payload?.State });

  // Respond 200 immediately — Dynatrace won't wait for the fix to complete.
  // Vercel keeps the function alive until this async handler resolves (up to maxDuration).
  res.status(200).json({ received: true, problemId });

  try {
    await processAutoFix(payload, problemId);
  } catch (err) {
    log('Fatal error in processAutoFix', problemId, { error: err.message, stack: err.stack });
  }
}

async function processAutoFix(payload, problemId) {
  log('Parsing Dynatrace alert', problemId);

  let alertData;
  try {
    alertData = parseDynatraceAlert(payload);
  } catch (err) {
    log('Failed to parse alert — aborting', problemId, { error: err.message });
    return;
  }

  const { exceptionType, filePath, lineNumber, stackTrace, problemUrl } = alertData;
  log('Alert parsed', problemId, { exceptionType, filePath, lineNumber });

  let fileContent, fileSha;
  try {
    const fileData = await fetchFile(filePath);
    fileContent = fileData.content;
    fileSha = fileData.sha;
    log('File fetched from GitHub', problemId, { filePath, bytes: fileContent.length });
  } catch (err) {
    log('Failed to fetch file from GitHub — aborting', problemId, { error: err.message, filePath });
    return;
  }

  log('Sending to Claude for analysis', problemId);
  let claudeResult;
  try {
    claudeResult = await getFixFromClaude({ exceptionType, filePath, lineNumber, stackTrace, fileContent });
    log('Claude responded', problemId, {
      fixApplied: claudeResult.fixApplied,
      confidence: claudeResult.confidence,
      rootCause: claudeResult.rootCause,
    });
  } catch (err) {
    log('Claude API failed — will open PR with original file and needs-human-review label', problemId, { error: err.message });
    claudeResult = {
      fixApplied: false,
      rootCause: `Claude API error: ${err.message}`,
      fixDescription: 'Manual review required',
      fixedCode: fileContent,
      confidence: 'low',
    };
  }

  const timestamp = Date.now();
  const branchName = `autofix/${problemId}-${timestamp}`;
  const fileName = filePath.split('/').pop();

  try {
    log('Creating branch', problemId, { branchName });
    await createBranch(branchName);

    log('Committing fix', problemId, { filePath });
    await commitFix({
      branchName,
      filePath,
      content: claudeResult.fixedCode || fileContent,
      sha: fileSha,
      message: `[AutoFix] ${exceptionType} in ${fileName} (${problemId})`,
    });

    log('Opening PR', problemId);
    const pr = await openPR({
      branchName,
      title: `[AutoFix] ${exceptionType} in ${fileName}`,
      body: buildPRBody({ problemId, exceptionType, filePath, lineNumber, claudeResult, problemUrl }),
    });

    log('PR opened', problemId, { prNumber: pr.number, prUrl: pr.html_url });

    const labels = [];
    if (!claudeResult.fixApplied) labels.push('needs-human-review');
    if (claudeResult.confidence === 'low') labels.push('low-confidence');

    if (labels.length > 0) {
      await addLabels(pr.number, labels);
      log('Labels added', problemId, { labels });
    }

    log('AutoFix pipeline complete', problemId, { prUrl: pr.html_url });
  } catch (err) {
    log('Failed during branch/commit/PR stage', problemId, { error: err.message, stack: err.stack });
  }
}

function buildPRBody({ problemId, exceptionType, filePath, lineNumber, claudeResult, problemUrl }) {
  const fixIcon = claudeResult.fixApplied ? '✅' : '❌';
  const confIcon = { high: '🟢', medium: '🟡', low: '🔴' }[claudeResult.confidence] ?? '⚪';

  const warnings = [
    !claudeResult.fixApplied && '> ⚠️ **AutoFix could not apply a fix. Human review required.**',
    claudeResult.confidence === 'low' && '> ⚠️ **Low-confidence fix — review carefully before merging.**',
  ]
    .filter(Boolean)
    .join('\n\n');

  return `## 🤖 Automated Bug Fix

### Alert Details
| Field | Value |
|-------|-------|
| **Problem ID** | \`${problemId}\` |
| **Exception** | \`${exceptionType}\` |
| **File** | \`${filePath}\` |
| **Line** | ${lineNumber} |
| **Dynatrace URL** | ${problemUrl ? `[View alert](${problemUrl})` : 'N/A'} |

### Fix Summary
| Field | Value |
|-------|-------|
| **Fix Applied** | ${fixIcon} ${claudeResult.fixApplied ? 'Yes' : 'No'} |
| **Root Cause** | ${claudeResult.rootCause || 'Unknown'} |
| **Fix Description** | ${claudeResult.fixDescription || 'N/A'} |
| **Confidence** | ${confIcon} ${claudeResult.confidence || 'unknown'} |

${warnings}

---
*Generated by the Dynatrace AutoFix bot. Never auto-merged — always requires human approval.*`;
}
