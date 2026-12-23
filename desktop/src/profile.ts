import type { Skill } from "./contract";

type Topic = Exclude<Skill, "none">;
type Counts = [progress: number, recentMisses: number, accepted: number, dismissed: number];
export type Profile = Partial<Record<Topic, Counts>>;

const topics = new Set<Topic>([
  "goal", "audience", "format", "constraints", "preserve", "concision", "context",
  "model", "mcp", "skills", "search", "automation",
]);

// A missing or malformed optional header must not break v1 statistics.
// Copy only known aggregate counters into the private pet channel.
export function parseProfile(header: string | null): Profile {
  if (!header || header.length > 1536) return {};
  try {
    const data: unknown = JSON.parse(header);
    if (!data || typeof data !== "object" || Array.isArray(data)) return {};
    const profile: Profile = {};
    for (const [key, counts] of Object.entries(data)) {
      if (!topics.has(key as Topic) || !Array.isArray(counts) || counts.length !== 4 ||
          !counts.every(n => Number.isSafeInteger(n) && n >= 0) || counts[0] > 8) return {};
      profile[key as Topic] = [counts[0], counts[1], counts[2], counts[3]];
    }
    return profile;
  } catch { return {}; }
}
