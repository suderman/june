export function harnessName(agent: string): string;
export function clankerVoices<Voice>(cast: Record<string, Voice>, slug: string, harness: string): { who: string; voice: Voice }[];
