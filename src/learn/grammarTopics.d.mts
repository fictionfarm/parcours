export const TOPIC_KEY: RegExp
export interface TopicTable { schemaVersion: number; reviewedBy: string; reviewedAt: string; fixtureOnly?: boolean; topics: { key: string; level: string; labelZh: string; labelFr: string }[] }
export interface TopicMap { schemaVersion: number; reviewedBy: string; reviewedAt: string; fixtureOnly?: boolean; source: string; bookId?: string; mappings: { familyId: string; topic: string | null; reason?: string }[] }
export function validateTopics(value: unknown): Set<string>
export function validateTopicMap(value: unknown, options: { topics: unknown; source: string; bookId?: string; familyIds: string[]; hashes?: Record<string, string>; allowFixture?: boolean }): Map<string, string | null>
