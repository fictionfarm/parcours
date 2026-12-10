import topics from '../../content/grammar/topics.json' with { type: 'json' }
import mapping from '../../content/grammar/topic-map.json' with { type: 'json' }
import points from '../../content/grammar/points.json' with { type: 'json' }
import { validateTopicMap } from './grammarTopics.mjs'

// Placeholder data is test-only. Claude replaces it with the reviewed complete table.
const entries = mapping.fixtureOnly || topics.fixtureOnly ? new Map()
  : validateTopicMap(mapping, { topics, source: 'grammar', familyIds: points.points.map((p) => p.key) })
export const withGrammarTopic = (item) => ({ ...item, ...(entries.get(item.point) ? { grammarTopic: entries.get(item.point) } : {}) })
