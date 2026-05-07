const BASE = 'https://api.github.com';

function headers() {
  return {
    Authorization: `Bearer ${process.env.GITHUB_TOKEN}`,
    Accept: 'application/vnd.github+json',
    'X-GitHub-Api-Version': '2022-11-28',
    'Content-Type': 'application/json',
  };
}

async function gh(method, path, body = null) {
  const res = await fetch(`${BASE}${path}`, {
    method,
    headers: headers(),
    ...(body ? { body: JSON.stringify(body) } : {}),
  });

  // 204 No Content has no body
  if (res.status === 204) return null;

  const data = await res.json();

  if (!res.ok) {
    const msg = data?.message ?? JSON.stringify(data);
    throw new Error(`GitHub ${method} ${path} → ${res.status}: ${msg}`);
  }

  return data;
}

function normalizePath(filePath) {
  // GitHub Contents API does not accept a leading slash
  return filePath.startsWith('/') ? filePath.slice(1) : filePath;
}

// ---------------------------------------------------------------------------
// Public API
// ---------------------------------------------------------------------------

/**
 * Fetches a file from the configured repo on the base branch.
 * Returns { content: string, sha: string }
 */
export async function fetchFile(filePath) {
  const { GITHUB_OWNER: owner, GITHUB_REPO: repo, GITHUB_BASE_BRANCH: branch = 'main' } = process.env;
  const path = normalizePath(filePath);

  const data = await gh('GET', `/repos/${owner}/${repo}/contents/${path}?ref=${branch}`);

  if (data.type !== 'file') {
    throw new Error(`${filePath} is not a file (type: ${data.type})`);
  }

  // GitHub returns content as base64 with embedded newlines — strip them
  const content = Buffer.from(data.content.replace(/\n/g, ''), 'base64').toString('utf-8');

  return { content, sha: data.sha };
}

/**
 * Creates a new branch pointing at the HEAD of the base branch.
 */
export async function createBranch(branchName) {
  const { GITHUB_OWNER: owner, GITHUB_REPO: repo, GITHUB_BASE_BRANCH: base = 'main' } = process.env;

  const ref = await gh('GET', `/repos/${owner}/${repo}/git/ref/heads/${base}`);
  const sha = ref.object.sha;

  await gh('POST', `/repos/${owner}/${repo}/git/refs`, {
    ref: `refs/heads/${branchName}`,
    sha,
  });
}

/**
 * Creates or updates a file on the given branch with the provided content.
 */
export async function commitFix({ branchName, filePath, content, sha, message }) {
  const { GITHUB_OWNER: owner, GITHUB_REPO: repo } = process.env;
  const path = normalizePath(filePath);

  await gh('PUT', `/repos/${owner}/${repo}/contents/${path}`, {
    message,
    content: Buffer.from(content, 'utf-8').toString('base64'),
    sha,
    branch: branchName,
  });
}

/**
 * Opens a pull request from branchName → base branch.
 * Returns the full PR object from the GitHub API.
 */
export async function openPR({ branchName, title, body }) {
  const { GITHUB_OWNER: owner, GITHUB_REPO: repo, GITHUB_BASE_BRANCH: base = 'main' } = process.env;

  return gh('POST', `/repos/${owner}/${repo}/pulls`, {
    title,
    body,
    head: branchName,
    base,
    draft: false,
  });
}

/**
 * Adds labels to a PR (by issue number). Creates labels that don't exist yet.
 */
export async function addLabels(issueNumber, labels) {
  const { GITHUB_OWNER: owner, GITHUB_REPO: repo } = process.env;

  await Promise.all(labels.map((name) => ensureLabel(owner, repo, name)));

  await gh('POST', `/repos/${owner}/${repo}/issues/${issueNumber}/labels`, { labels });
}

// ---------------------------------------------------------------------------
// Internal helpers
// ---------------------------------------------------------------------------

const LABEL_DEFS = {
  'needs-human-review': { color: 'e11d48', description: 'AutoFix could not apply a fix automatically' },
  'low-confidence':     { color: 'f97316', description: 'AutoFix applied a low-confidence fix — review carefully' },
};

async function ensureLabel(owner, repo, name) {
  try {
    await gh('GET', `/repos/${owner}/${repo}/labels/${encodeURIComponent(name)}`);
  } catch {
    const def = LABEL_DEFS[name] ?? { color: 'cccccc', description: name };
    // Swallow conflict errors in case of a race between parallel runs
    await gh('POST', `/repos/${owner}/${repo}/labels`, { name, ...def }).catch(() => {});
  }
}
