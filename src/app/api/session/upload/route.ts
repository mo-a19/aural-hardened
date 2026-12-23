import { createLogger } from "@/lib/logger";
import {
  isUuid,
  limitByAddress,
  limitBySession,
  PayloadTooLargeError,
  readFormData,
} from "@/lib/request-guards";
import { supabaseAdmin } from "@/lib/supabase/admin";
import { NextResponse } from "next/server";

const log = createLogger("api/session/upload");

/**
 * Upload a file (audio recording or screenshot) to Supabase Storage.
 *
 * Expects multipart FormData with:
 *   - file: Blob/File
 *   - sessionId: string
 *   - type: "recording" | "screenshot"
 *   - filename: string (optional, used as the storage path suffix)
 */
const MB = 1024 * 1024;
/** A recording can still arrive for a while after the interview has ended. */
const UPLOAD_GRACE_MS = 60 * 60 * 1000;

const UPLOAD_RULES = {
  recording: {
    bucket: "recordings",
    maxBytes: 200 * MB,
    types: { "audio/webm": "webm", "video/webm": "webm", "audio/mp4": "m4a", "audio/x-m4a": "m4a", "video/mp4": "m4a" },
  },
  screenshot: { bucket: "screenshots", maxBytes: 10 * MB, types: { "image/jpeg": "jpg" } },
} as const;

export async function POST(req: Request) {
  const limited = limitByAddress(req, "upload", 120);
  if (limited) return limited;

  try {
    // Leave some room for the other form fields around the file.
    const formData = await readFormData(req, UPLOAD_RULES.recording.maxBytes + MB);
    const file = formData.get("file");
    const sessionId = formData.get("sessionId");
    const type = formData.get("type");
    const filename = formData.get("filename");

    if (!(file instanceof Blob) || !file.size || !isUuid(sessionId)) {
      return NextResponse.json(
        { error: "Missing required fields: file, sessionId, type" },
        { status: 400 },
      );
    }

    if (type !== "recording" && type !== "screenshot") {
      return NextResponse.json(
        { error: 'type must be "recording" or "screenshot"' },
        { status: 400 },
      );
    }

    const rules = UPLOAD_RULES[type];
    if (file.size > rules.maxBytes) throw new PayloadTooLargeError(rules.maxBytes);

    const contentType = (file.type || Object.keys(rules.types)[0]).split(";")[0].trim().toLowerCase();
    const extension = (rules.types as Record<string, string>)[contentType];
    if (!extension) {
      return NextResponse.json({ error: "This file type is not allowed" }, { status: 415 });
    }
    // Slashes and dots would let the name leave this session's folder.
    if (filename !== null && (typeof filename !== "string" || !/^[\w-]{1,120}\.(webm|m4a|mp4|jpg)$/.test(filename))) {
      return NextResponse.json({ error: "Invalid filename" }, { status: 400 });
    }

    const { data: session } = await supabaseAdmin
      .from("sessions")
      .select("id, status, completedAt")
      .eq("id", sessionId)
      .maybeSingle();
    if (!session) {
      return NextResponse.json({ error: "Session not found" }, { status: 404 });
    }
    const endedAt = session.completedAt ? new Date(session.completedAt as string).getTime() : 0;
    if (session.status !== "IN_PROGRESS" && Date.now() - endedAt > UPLOAD_GRACE_MS) {
      return NextResponse.json({ error: "Session is no longer active" }, { status: 409 });
    }
    const sessionLimited = limitBySession(sessionId, "upload", 60);
    if (sessionLimited) return sessionLimited;

    const bucket = rules.bucket;
    const storagePath = `${sessionId}/${filename ?? `${Date.now()}.${extension}`}`;

    const { error: uploadError } = await supabaseAdmin.storage
      .from(bucket)
      .upload(storagePath, Buffer.from(await file.arrayBuffer()), {
        contentType,
        upsert: false,
      });

    if (uploadError) {
      log.error("Storage error:", bucket, uploadError);
      return NextResponse.json({ error: "Upload failed" }, { status: 500 });
    }

    const { data: signedData, error: signedError } = await supabaseAdmin.storage
      .from(bucket)
      .createSignedUrl(storagePath, 60 * 60 * 24 * 365); // 1 year

    if (signedError || !signedData?.signedUrl) {
      log.error("Signed URL error:", bucket, signedError);
      return NextResponse.json(
        { error: "Failed to generate signed URL" },
        { status: 500 },
      );
    }

    return NextResponse.json({
      url: signedData.signedUrl,
      path: storagePath,
      bucket,
    });
  } catch (err) {
    if (err instanceof PayloadTooLargeError) {
      return NextResponse.json({ error: err.message }, { status: 413 });
    }
    log.error("Unexpected error:", err);
    return NextResponse.json(
      { error: "Upload failed" },
      { status: 500 },
    );
  }
}
