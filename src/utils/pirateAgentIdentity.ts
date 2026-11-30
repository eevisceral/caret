import { hashStringToUint32 } from "./hashStringToUint32";
import {
  FEMALE_NAMES_BY_LETTER,
  MALE_NAMES_BY_LETTER,
  PIRATE_EPITHET_PREFIXES,
} from "./pirateAgentNameTables";
import { THREAD_DISPLAY_TITLE_MAX } from "./threadItems.listOps";

/** Kenney map figure GIDs — see `docs/map-kenney-island-tile-spec.md`. */
export const PIRATE_MAP_GID_FEMALE = 126;
export const PIRATE_MAP_GID_MALE_REVIEW_POSE = 127;
export const PIRATE_MAP_GID_MALE_ALT = 128;

export type PirateAgentIdentityInput = {
  threadId: string;
  workspaceId: string;
  workspaceName: string;
};

/** First Latin letter A–Z from workspace display name, or `X` if none. */
export function letterKeyFromWorkspaceName(workspaceName: string): string {
  const trimmed = workspaceName.trim();
  if (!trimmed) {
    return "X";
  }
  const nfd = trimmed.normalize("NFD").replace(/\p{M}/gu, "");
  for (const ch of nfd) {
    const lower = ch.toLowerCase();
    if (lower >= "a" && lower <= "z") {
      return lower.toUpperCase();
    }
  }
  return "X";
}

/** ~1/3 female, ~2/3 male — matches one female / two male Kenney roster. */
export function pirateAgentIsFemale(input: PirateAgentIdentityInput): boolean {
  const h = hashStringToUint32(`pirate-gender|${input.workspaceId}|${input.threadId}`);
  return h % 3 === 0;
}

/** Idle sprite GID before review/skull overrides in `PirateUnitSprite`. */
export function pirateMapIdleGid(input: PirateAgentIdentityInput): number {
  if (pirateAgentIsFemale(input)) {
    return PIRATE_MAP_GID_FEMALE;
  }
  const h = hashStringToUint32(`pirate-male-idle|${input.workspaceId}|${input.threadId}`);
  return (h & 1) === 0 ? PIRATE_MAP_GID_MALE_REVIEW_POSE : PIRATE_MAP_GID_MALE_ALT;
}

function pickGivenName(input: PirateAgentIdentityInput, female: boolean): string {
  const key = letterKeyFromWorkspaceName(input.workspaceName);
  const pool = female ? FEMALE_NAMES_BY_LETTER[key] : MALE_NAMES_BY_LETTER[key];
  const names = pool ?? (female ? FEMALE_NAMES_BY_LETTER.X : MALE_NAMES_BY_LETTER.X);
  const h = hashStringToUint32(`pirate-name|${input.workspaceId}|${input.threadId}`);
  return names[h % names.length]!;
}

/** Title, rank, or epithet — always paired with the given name. */
function pickPrefix(input: PirateAgentIdentityInput): string {
  const h = hashStringToUint32(`pirate-prefix|${input.workspaceId}|${input.threadId}`);
  const n = PIRATE_EPITHET_PREFIXES.length;
  return PIRATE_EPITHET_PREFIXES[h % n]!;
}

function fitTitleMax(label: string): string {
  if (label.length <= THREAD_DISPLAY_TITLE_MAX) {
    return label;
  }
  return `${label.slice(0, THREAD_DISPLAY_TITLE_MAX - 1)}…`;
}

/** Deterministic short label when the CLI has no preview yet — always `prefix + given name`. */
export function pirateAgentFallbackLabel(input: PirateAgentIdentityInput): string {
  const female = pirateAgentIsFemale(input);
  const given = pickGivenName(input, female);
  const prefix = pickPrefix(input);
  return fitTitleMax(`${prefix} ${given}`);
}
