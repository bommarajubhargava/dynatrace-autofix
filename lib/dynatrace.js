/**
 * Parses a Dynatrace webhook payload and extracts the information needed to
 * locate and fix the offending C# file.
 *
 * Dynatrace webhook payloads vary between versions and integrations. This
 * module tries several known locations before giving up.
 */

export function parseDynatraceAlert(payload) {
  if (!payload || typeof payload !== 'object') {
    throw new Error('Payload is empty or not an object');
  }

  const result = {
    problemId: payload.ProblemId ?? payload.problemId ?? payload.id ?? 'UNKNOWN',
    problemUrl: payload.ProblemURL ?? payload.problemUrl ?? payload.problemDetailsURL ?? null,
    exceptionType: null,
    filePath: null,
    lineNumber: null,
    stackTrace: null,
  };

  // 1. Top-level override fields (custom integration may inject these)
  if (payload.exceptionType) result.exceptionType = payload.exceptionType;
  if (payload.filePath)      result.filePath      = payload.filePath;
  if (payload.lineNumber)    result.lineNumber    = Number(payload.lineNumber);
  if (payload.stackTrace)    result.stackTrace    = payload.stackTrace;

  // 2. Parse from a raw stack trace string found in the payload
  const rawTrace = extractStackTrace(payload);
  if (rawTrace) {
    result.stackTrace ??= rawTrace;
    const parsed = parseStackTrace(rawTrace);
    result.exceptionType ??= parsed.exceptionType;
    result.filePath      ??= parsed.filePath;
    result.lineNumber    ??= parsed.lineNumber;
  }

  // 3. Parse from Events / Properties arrays (Dynatrace v2 format)
  if (!result.filePath || !result.exceptionType) {
    const fromEvents = extractFromEvents(payload);
    result.exceptionType ??= fromEvents.exceptionType;
    result.filePath      ??= fromEvents.filePath;
    result.lineNumber    ??= fromEvents.lineNumber;
    result.stackTrace    ??= fromEvents.stackTrace;
  }

  if (!result.filePath) {
    throw new Error(
      'Could not extract a .cs file path from the Dynatrace payload. ' +
      'Ensure the stack trace includes "in <path>.cs:line <n>" frames.'
    );
  }

  result.exceptionType ??= 'UnknownException';
  result.lineNumber    ??= 0;

  return result;
}

// ---------------------------------------------------------------------------
// Internal helpers
// ---------------------------------------------------------------------------

function extractStackTrace(payload) {
  if (typeof payload.stackTrace === 'string') return payload.stackTrace;
  if (typeof payload.StackTrace === 'string') return payload.StackTrace;

  // ProblemDetailsText sometimes embeds the trace after a label
  if (typeof payload.ProblemDetailsText === 'string') {
    const m = payload.ProblemDetailsText.match(/stack\s+trace[:\s]+([\s\S]+?)(?:\n{2,}|$)/i);
    if (m) return m[1].trim();
  }

  return null;
}

function extractFromEvents(payload) {
  const result = { exceptionType: null, filePath: null, lineNumber: null, stackTrace: null };
  const events = payload.Events ?? payload.events ?? [];

  for (const event of events) {
    const props = event.Properties ?? event.properties ?? event.eventProperties ?? {};

    result.exceptionType ??= props.exceptionType ?? props.ExceptionType ?? null;

    const trace = props.stackTrace ?? props.StackTrace ?? null;
    if (trace) {
      result.stackTrace ??= trace;
      const parsed = parseStackTrace(trace);
      result.filePath      ??= parsed.filePath;
      result.lineNumber    ??= parsed.lineNumber;
      result.exceptionType ??= parsed.exceptionType;
    }

    const frame = props.stackFrame ?? props.StackFrame ?? null;
    if (frame) {
      const parsed = parseStackFrame(frame);
      result.filePath  ??= parsed.filePath;
      result.lineNumber ??= parsed.lineNumber;
    }
  }

  return result;
}

/**
 * Parses a .NET stack trace string.
 *
 * Recognises the standard CLR format:
 *   System.NullReferenceException: Object reference not set ...
 *      at MyNs.MyClass.MyMethod() in /src/MyClass.cs:line 42
 */
export function parseStackTrace(stackTrace) {
  const result = { exceptionType: null, filePath: null, lineNumber: null };

  if (!stackTrace || typeof stackTrace !== 'string') return result;

  // Exception type — first token ending with "Exception" on the first line
  const exMatch = stackTrace.match(/^([A-Za-z][\w.]*Exception\w*)/m);
  if (exMatch) result.exceptionType = exMatch[1];

  // File path + line — take the first .cs frame (innermost in a typical trace)
  const frames = [...stackTrace.matchAll(/\bin (.+?\.cs):line (\d+)/gi)];
  if (frames.length > 0) {
    result.filePath   = frames[0][1].trim();
    result.lineNumber = parseInt(frames[0][2], 10);
  }

  return result;
}

function parseStackFrame(frame) {
  const m = frame.match(/in (.+?\.cs):line (\d+)/i);
  return m
    ? { filePath: m[1].trim(), lineNumber: parseInt(m[2], 10) }
    : { filePath: null, lineNumber: null };
}
