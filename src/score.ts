/**
 * Reads a 0-10 score from an LLM reply: its first number, scaled to 0-1 and
 * capped at 1. Returns undefined when the reply has no number.
 */
export function parseScore(reply: string): number | undefined {
  const match = reply.match(/\d+(?:\.\d+)?/);
  return match ? Math.min(Number(match[0]) / 10, 1) : undefined;
}
