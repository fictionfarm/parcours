// The reviewed question bank, bundled with the app. Only items marked online are used.
import pointsFile from '../../../content/grammar/points.json'
import batch01 from '../../../content/grammar/batch-01.json'
import batch02 from '../../../content/grammar/batch-02.json'
import batch03 from '../../../content/grammar/batch-03.json'
import batch04 from '../../../content/grammar/batch-04.json'
import batch05 from '../../../content/grammar/batch-05.json'
import batch06 from '../../../content/grammar/batch-06.json'
import batch07 from '../../../content/grammar/batch-07.json'
import batch08 from '../../../content/grammar/batch-08.json'
import batch09 from '../../../content/grammar/batch-09.json'
import batch10 from '../../../content/grammar/batch-10.json'
import batch11 from '../../../content/grammar/batch-11.json'
import batch12 from '../../../content/grammar/batch-12.json'
import batch13 from '../../../content/grammar/batch-13.json'
import batch14 from '../../../content/grammar/batch-14.json'
import batch15 from '../../../content/grammar/batch-15.json'
import type { BankItem, GrammarPoint } from './types'
import { withGrammarTopic } from '@/learn/bundledTopics.mjs'

export const POINTS = pointsFile.points as GrammarPoint[]
const BATCHES = [batch01, batch02, batch03, batch04, batch05, batch06, batch07, batch08, batch09, batch10, batch11, batch12, batch13, batch14, batch15] as unknown as { batch: string; items: BankItem[] }[]

export const BANK: BankItem[] = BATCHES.flatMap((batch) => batch.items).filter((item) => item.status === 'online').map(withGrammarTopic)

export const ITEMS_BY_ID = new Map(BANK.map((item) => [item.id, item]))
export const POINTS_BY_KEY = new Map(POINTS.map((point) => [point.key, point]))
