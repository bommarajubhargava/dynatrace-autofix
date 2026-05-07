const BASE = 'https://api.github.com';

function headers() {
  return {
    Authorization: `Bearer ${process.env.GITHUB_TOKEN?.trim()}`,
    Accept: 'application/vnd.github+json',
    'X-GitHub-Api-Version': '2022-11-28',
  };
}

export default async function handler(req, res) {
  res.setHeader('Access-Control-Allow-Origin', '*');

  if (req.method === 'OPTIONS') return res.status(200).end();
  if (req.method !== 'GET') return res.status(405).json({ error: 'Method not allowed' });

  const { GITHUB_OWNER: owner, GITHUB_REPO: repo } = process.env;

  try {
    const response = await fetch(
      `${BASE}/repos/${owner}/${repo}/pulls?state=all&per_page=50&sort=created&direction=desc`,
      { headers: headers() }
    );

    if (!response.ok) {
      const err = await response.json();
      return res.status(500).json({ error: err.message });
    }

    const pulls = await response.json();

    const autofixPRs = pulls
      .filter(pr => pr.head.ref.startsWith('autofix/'))
      .map(pr => {
        const parsed = parsePRBody(pr.body ?? '');
        return {
          prNumber:     pr.number,
          prUrl:        pr.html_url,
          title:        pr.title,
          branch:       pr.head.ref,
          state:        pr.merged_at ? 'merged' : pr.state,
          createdAt:    pr.created_at,
          mergedAt:     pr.merged_at ?? null,
          problemId:    parsed.problemId,
          exception:    parsed.exception,
          file:         parsed.file,
          line:         parsed.line,
          rootCause:    parsed.rootCause,
          fixDesc:      parsed.fixDesc,
          confidence:   parsed.confidence,
          fixApplied:   parsed.fixApplied,
          dynatraceUrl: parsed.dynatraceUrl,
        };
      });

    res.status(200).json({ total: autofixPRs.length, fixes: autofixPRs });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
}

function parsePRBody(body) {
  const get = (label) => {
    const re = new RegExp(`\\*\\*${label}\\*\\*\\s*\\|\\s*(.+)`);
    const m = body.match(re);
    return m ? m[1].replace(/`/g, '').trim() : null;
  };

  const fixAppliedRaw = get('Fix Applied') ?? '';

  return {
    problemId:    get('Problem ID'),
    exception:    get('Exception'),
    file:         get('File'),
    line:         get('Line'),
    rootCause:    get('Root Cause'),
    fixDesc:      get('Fix Description'),
    confidence:   get('Confidence')?.replace(/[🟢🟡🔴⚪]\s*/u, '').trim() ?? null,
    fixApplied:   fixAppliedRaw.includes('Yes'),
    dynatraceUrl: (body.match(/\[View alert\]\(([^)]+)\)/) ?? [])[1] ?? null,
  };
}
