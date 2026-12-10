export interface SpeakingRuleSeed { prompt: string; answer: string; accept?: string[]; why?: string }
export interface SpeakingRule { label: string; zh: string; seeds: SpeakingRuleSeed[] }
export declare const SPEAKING_RULES: Record<'inf-after-verb' | 'aux-etre' | 'pc-imp' | 'tense-concord' | 'relative-pronoun' | 'ceux-celui' | 'elision' | 'verb-preposition', SpeakingRule>
export declare const SPEAKING_RULE_IDS: string[]
export interface SpeakingFinding { ruleId: string; kind: 'error' | 'suggestion'; start: number; original: string; revised: string; source: 'rule' }
export interface SuspectFinding { ruleId: string; start: number; heard: string; alternative: string }
export interface AcceptedIssue { segmentIndex: number; original: string; revised: string; kind: 'error' | 'suggestion'; ruleId?: string; noteZh?: string; source: 'codex' }
export declare function phoneticKey(word: string): string
export declare function isHomophoneOnly(original: string, revised: string): boolean
export declare function detectSpeakingErrors(text: string): SpeakingFinding[]
export declare function findSuspectSpots(text: string): SuspectFinding[]
export declare function acceptModelIssue(issue: unknown, segments: string[]): AcceptedIssue | undefined
