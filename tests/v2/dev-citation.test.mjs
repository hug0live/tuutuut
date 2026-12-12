import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { engine } from './audit-lib.mjs'
const { readBoard } = await engine(undefined, true)
for (const [city, ref, area, id] of [
  ['tbm', 'TBM:StopPoint:4585', 'TBM:StopArea:TCDELM1', 4],
  ['t2c', 'T2C:StopPoint:UCACA', 'T2C:StopArea:UCAC', 101],
]) {
  const { event } = JSON.parse(readFileSync(new URL('./fixtures/' + city + '-quai.json', import.meta.url)))
  const read = (e) => readBoard(JSON.stringify(e), ref, area, id)
  test(city + ' tableau autonome et refus des trames incompatibles', () => {
    assert.deepEqual(read(event), event.stopDepartures.departures)
    for (const patch of [
      { type: 'delta' },
      { partial: true },
      { stopAlerts: { ref, items: [{}] } },
      { at: 'invalid' },
      { stopDepartures: { ...event.stopDepartures, direction: 'arrivals' } },
    ])
      assert.throws(() => read({ ...event, ...patch }))
    assert.throws(() => readBoard(JSON.stringify(event), ref, area, id + 1))
  })
}
