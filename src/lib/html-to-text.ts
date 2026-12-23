import { Parser } from "htmlparser2";

const SKIPPED = new Set([
  "head", "title", "script", "style", "noscript", "svg", "img", "video", "audio",
  "iframe", "nav", "footer", "header",
]);

const MAX_DEPTH = 1_000;
class TooDeepError extends Error {}

/**
 * Readable text of a page: its main part when it marks one, else the whole body.
 * Works on the stream of tags without building a tree. Reading stops at a depth
 * no real page has, because the parser slows down badly on deeper ones.
 */
export function htmlToText(html: string): string {
  const text = { main: "", article: "", role: "", body: "" };
  const depth = { main: 0, article: 0, role: 0, skipped: 0 };
  const open: Array<Array<keyof typeof depth>> = [];

  const parser = new Parser({
    onopentag(name, attributes) {
      const marks: Array<keyof typeof depth> = [];
      if (name === "main" || name === "article") marks.push(name);
      if (attributes.role === "main") marks.push("role");
      if (SKIPPED.has(name)) marks.push("skipped");
      for (const mark of marks) depth[mark]++;
      open.push(marks);
      if (open.length > MAX_DEPTH) throw new TooDeepError();
    },
    ontext(chunk) {
      if (depth.skipped) return;
      text.body += chunk;
      if (depth.main) text.main += chunk;
      if (depth.article) text.article += chunk;
      if (depth.role) text.role += chunk;
    },
    onclosetag() {
      for (const mark of open.pop() ?? []) depth[mark]--;
    },
  }, { decodeEntities: true });
  try {
    parser.end(html);
  } catch (error) {
    if (!(error instanceof TooDeepError)) throw error;
  }

  return (text.main || text.article || text.role || text.body)
    .replace(/[ \t]+/g, " ")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}
