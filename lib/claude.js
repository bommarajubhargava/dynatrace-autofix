import Anthropic from '@anthropic-ai/sdk';

const client = new Anthropic({ apiKey: process.env.ANTHROPIC_API_KEY });

const MODEL = 'claude-sonnet-4-6';

/**
 * Sends the buggy C# file and Dynatrace context to Claude and returns a
 * structured fix result.
 *
 * @returns {{
 *   fixApplied: boolean,
 *   rootCause: string,
 *   fixDescription: string,
 *   fixedCode: string,
 *   confidence: 'high'|'medium'|'low'
 * }}
 */
export async function getFixFromClaude({ exceptionType, filePath, lineNumber, stackTrace, fileContent }) {
  const prompt = buildPrompt({ exceptionType, filePath, lineNumber, stackTrace, fileContent });

  const response = await client.messages.create({
    model: MODEL,
    max_tokens: 8192,
    messages: [{ role: 'user', content: prompt }],
  });

  const text = response.content[0]?.text ?? '';

  return parseClaudeResponse(text, fileContent);
}

// ---------------------------------------------------------------------------
// Internal helpers
// ---------------------------------------------------------------------------

function buildPrompt({ exceptionType, filePath, lineNumber, stackTrace, fileContent }) {
  return `You are a senior C# .NET developer. A Dynatrace alert fired.
Exception: ${exceptionType} at ${filePath} line ${lineNumber}
Stack trace: ${stackTrace ?? 'not available'}
File content:
\`\`\`csharp
${fileContent}
\`\`\`
Fix the bug with minimal changes. Return ONLY this JSON, nothing else:
{
  "fixApplied": true,
  "rootCause": "one sentence",
  "fixDescription": "one sentence",
  "fixedCode": "complete fixed file content here",
  "confidence": "high"
}
Use false for fixApplied and "low" for confidence if you cannot determine a safe fix.`;
}

function parseClaudeResponse(text, originalFileContent) {
  // Claude sometimes wraps the JSON in a markdown code block — strip it
  const stripped = text.replace(/^```(?:json)?\s*/m, '').replace(/\s*```\s*$/m, '').trim();

  // Extract the outermost JSON object
  const match = stripped.match(/\{[\s\S]*\}/);
  if (!match) {
    throw new Error(`Claude did not return JSON. Response preview: ${text.slice(0, 200)}`);
  }

  let result;
  try {
    result = JSON.parse(match[0]);
  } catch (err) {
    throw new Error(`Claude returned malformed JSON: ${err.message}`);
  }

  // Normalise fields so callers can trust the shape
  return {
    fixApplied:      typeof result.fixApplied === 'boolean' ? result.fixApplied : false,
    rootCause:       typeof result.rootCause === 'string'   ? result.rootCause  : 'Unknown',
    fixDescription:  typeof result.fixDescription === 'string' ? result.fixDescription : 'No description',
    fixedCode:       typeof result.fixedCode === 'string' && result.fixedCode.trim()
                       ? result.fixedCode
                       : originalFileContent,
    confidence:      ['high', 'medium', 'low'].includes(result.confidence) ? result.confidence : 'low',
  };
}
