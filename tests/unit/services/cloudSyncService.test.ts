import { once } from 'node:events'
import { EventEmitter } from 'node:events'
import { afterEach, expect, it } from 'vitest'
import { CloudSyncService } from '../../../src/server/services/cloudSyncService'

const service = new CloudSyncService()

afterEach(() => service.stop())

it('在途任务和重复入队只产出一份同步结果', async () => {
  const gate = new EventEmitter()
  const drained = once(gate, 'finished')
  const results: string[] = []
  const work = {
    target: 'original',
    id: 'first-image',
    strategy: 's3',
    run: async () => {
      await once(gate, 'release')
      results.push('first-image')
      gate.emit('finished')
    },
  } as const

  service.start()
  service.enqueue(work)
  service.enqueue(work)
  expect(service.getQueueStats()).toMatchObject({
    processingCount: 1,
    queueLength: 0,
    completedToday: 0,
  })
  gate.emit('release')
  await drained
  expect(results).toEqual(['first-image'])
})
