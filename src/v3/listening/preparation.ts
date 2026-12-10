export { LISTENING_PREPARATION_SECONDS, listeningPreparationSeconds } from '@/learn/listeningPreparation.mjs'
export const LISTENING_PREPARATION_STAGES = {
  preparing: '读取原文', drafting: '起草题目', checking: '核对原文', filtering: '盲猜过滤', redrafting: '补充起草', saving: '保存题目',
}
export interface ListeningProgress { stage: keyof typeof LISTENING_PREPARATION_STAGES; reasoningEffort?: string; startedAt?: number; estimatedSeconds?: number }
