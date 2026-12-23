/* eslint-disable @typescript-eslint/no-explicit-any */

/**
 * What a candidate's browser may see. Public routes read with the service role,
 * so everything they return has to be named here. Grading criteria, invited
 * email addresses, owner ids, AI settings and follow-up prompts stay on the server.
 */
const INTERVIEW_FIELDS = [
  "id", "title", "description", "mode", "allowModeSwitch", "aiName", "aiTone",
  "followUpDepth", "language", "isActive", "timeLimitMinutes", "publicSlug",
  "requireInvite", "videoMode", "chatEnabled", "voiceEnabled", "videoEnabled",
  "antiCheatingEnabled",
] as const;

const QUESTION_FIELDS = [
  "id", "order", "text", "description", "type", "options", "starterCode",
  "timeLimitSeconds", "isRequired", "allowFileUpload", "allowedFileTypes",
] as const;

const SESSION_FIELDS = [
  "id", "interviewId", "status", "currentQuestionId", "modeUsed", "startedAt",
  "completedAt", "lastActivityAt", "totalDurationSeconds",
] as const;

const CANDIDATE_FIELDS = ["id", "name", "email", "sessionId"] as const;

function pick(row: any, fields: readonly string[]): any {
  return Object.fromEntries(
    fields.filter((field) => row[field] !== undefined).map((field) => [field, row[field]]),
  );
}

export function toPublicInterview(interview: any): any {
  return {
    ...pick(interview, INTERVIEW_FIELDS),
    // The voice relay gets its instructions through the browser, so voice needs it.
    objective: interview.voiceEnabled ? (interview.objective ?? null) : null,
    questions: [...(interview.questions ?? [])]
      .sort((a: any, b: any) => a.order - b.order)
      .map((question: any) => pick(question, QUESTION_FIELDS)),
  };
}

export function toPublicSession(session: any): any {
  return { ...pick(session, SESSION_FIELDS), messages: session.messages ?? [] };
}

export function toPublicCandidate(candidate: any): any {
  return {
    ...pick(candidate, CANDIDATE_FIELDS),
    session: candidate.session ? toPublicSession(candidate.session) : null,
    interview: toPublicInterview(candidate.interview),
  };
}
