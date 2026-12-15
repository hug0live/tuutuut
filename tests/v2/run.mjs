import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { pathToFileURL } from 'node:url'
import { cases, checks, cities, read, capture, lab } from './lab.mjs'
import './observations.mjs'
import './catalogues.mjs'
import './probes.mjs'
import { vectors, execute, positive } from './contracts.mjs'
import './bus-tracker.mjs'

process.env.TZ = 'Europe/Paris'
const matrix = read('matrice.json')
const ids = matrix.map((r) => r.Test)
assert.equal(ids.length, 120)
assert.equal(new Set(ids).size, 120)
assert.equal(new Set(matrix.slice(0, 80).map((r) => r.Audit)).size, 24)
assert.deepEqual(
  ids.slice(80),
  Array.from({ length: 40 }, (_, i) => 'B' + String(i + 1).padStart(2, '0')),
)
const args = process.argv.slice(2)
const selected = args.filter((x) => ids.includes(x))
for (const arg of args)
  assert(ids.includes(arg) || ['--json', '--markdown'].includes(arg), 'Argument inconnu ' + arg)
for (const [file, hash] of Object.entries(read('empreintes.json'))) {
  const bytes = readFileSync(new URL(file, import.meta.url))
  assert.equal(createHash('sha256').update(bytes).digest('hex'), hash, file)
}

const browserIds =
  'Q01.1 Q01.2 Q01.3 Q02.1 Q03.1 Q04.1 Q04.2 Q05.1 Q05.2 Q05.3 Q16.1 Q16.2 Q17.1 Q17.2 Q17.3 Q18.1 Q18.2 Q23.1 Q23.2 Q24.2 B39'.split(
    ' ',
  )
const wanted = (id) => !selected.length || selected.includes(id)
const registered = new Set([...cases.keys(), ...browserIds, ...vectors.keys()])
assert.deepEqual(registered, new Set(ids), 'couverture de la matrice')
assert(browserIds.every((id) => !cases.has(id)))
let browser = {}
if (browserIds.some(wanted)) {
  browser = JSON.parse(
    execFileSync('python3', ['-B', 'tests/v2/launch.py'], { encoding: 'utf8', timeout: 180000 }),
  )
  assert.deepEqual(new Set(Object.keys(browser)), new Set(browserIds))
}

const driver = process.env.TUUTUUT_V2_DRIVER
  ? await import(pathToFileURL(process.env.TUUTUUT_V2_DRIVER))
  : await import('./driver.mjs')
if (driver) {
  const ctrl = checks()
  await execute(
    driver,
    cities.map((city) => ({ city, events: positive })),
    ctrl.equal,
  )
  assert.deepEqual(ctrl.failures, [], 'témoin positif R14')
}

const results = []
for (const row of matrix.filter((r) => wanted(r.Test))) {
  const id = row.Test
  try {
  const legacy = cases.get(id),
    contract = vectors.get(id)
  const r = checks()
  if (legacy) await legacy.run(r.equal)
  if (legacy || browser[id]) assert((browser[id] ?? r).count > 0, id + ' sans assertion')
  const current = browser[id] ?? r
  if (id === 'Q18.1') {
    // Prouver l'origine et l'ordre des cartes au temps du lot, avant le poll UI.
    const l = lab('tbm')
    l.setLot(0)
    assert(capture.tbm.lots[0].data.some((row) => row.id === 9377))
    const catalog = await l.api.createCatalogApi('catalog', 'TBM').loadCatalog()
    const pattern = catalog.lineById.get('59').patterns.find((p) => p.id === '59:0:34d66347b5')
    const lineStops = pattern.stopIds.map((stopId, i) => ({ stopId, sequence: i + 1 }))
    const request = { ...l.request, lineStops, stopById: catalog.stopById, targetStopIds: new Set(['7337']) }
    const former = await l.api.historical.getVehicles(request)
    const historicalCards = await l.api.historical.getPassages(request, former)
    const old = historicalCards.find((x) => x.vehicleId === '9377')
    assert.equal(old.secondsAway, 109)
    assert.equal(old.sourceType, 'REALTIME')
    const stop = 'stop-group:7337'
    const vehicles = await l.adapter.getRealtimeVehicles('59', '0', stop)
    const cards = await l.adapter.getRealtimePassages(stop, [
      { lineId: '59', directionId: '0', anchorStopId: stop, vehicles },
    ])
    r.equal(
      '9377 sans preuve',
      vehicles.some((v) => v.vehicleId === '9377'),
      false,
    )
    r.equal(
      '9377 à 109 s',
      cards.some((x) => x.vehicleId === '9377' && x.sourceType === 'REALTIME'),
      false,
    )
    current.failures.push(...r.failures)
    current.count += r.count
  }
  // Exécuter également les oracles sans pilote. Une réponse vide doit échouer
  // sur chaque champ, même pour les oracles négatifs (zéro, false, null).
  const sensitivity = checks()
  if (contract) {
    await execute({ open: () => ({ step: () => ({}) }) }, contract.series, sensitivity.equal)
    assert(
      sensitivity.count > 0 && sensitivity.count === sensitivity.failures.length,
      id + ' oracle inopérant',
    )
  }
  const port = checks()
  if (contract && driver) {
    await execute(driver, contract.series, port.equal)
    assert.equal(port.count, sensitivity.count, id + ' contrat incomplet')
  }
  const failures = [...current.failures, ...port.failures]
  const missing = contract && !driver ? contract.capability : null
  const status = failures.length ? 'ÉCHEC' : missing ? 'FUTUR' : 'OK'
  const level = legacy?.level ?? (browser[id] ? 'Chromium' : 'Contrat')
  results.push({
    id,
    level,
    status,
    count: current.count + port.count,
    failures,
    missing,
    vectors: contract?.series.length ?? 0,
    contractChecks: sensitivity.count,
  })
  } catch (error) {
    results.push({id,level:'Exécution',status:'ÉCHEC',count:0,
      failures:[{label:'Exception',actual:String(error),expected:'aucune exception'}]})
  }
}
const totals = Object.fromEntries(
  ['OK', 'ÉCHEC', 'FUTUR'].map((k) => [k, results.filter((x) => x.status === k).length]),
)
const summary =
  results.length +
  ' scénarios · ' +
  totals.OK +
  ' réussis · ' +
  totals.ÉCHEC +
  ' en échec · ' +
  totals.FUTUR +
  ' à valider sur la future architecture'
const compact = (x) => JSON.stringify(x).replaceAll('|', '&#124;').replaceAll('\n', ' ').slice(0, 110)
const message = (r) => {
  const f = r.failures[0]
  return f
    ? f.label + ' → ' + compact(f.actual) + ' (attendu ' + compact(f.expected) + ')'
    : r.missing
      ? 'Interface requise pour ' + r.missing
      : 'Conforme sur le périmètre exécuté'
}
if (args.includes('--json')) console.log(JSON.stringify({ totals, results }, null, 2))
else if (args.includes('--markdown')) {
  console.log('# Résultats de la recette v2\n\n' + summary + '\n')
  console.log(
    'Recette issue de `130260a`. Voir le [protocole](README.md) et les [oracles complets](../../tests/v2/matrice.json). Le nombre de contrôles exclut les vérifications de fixtures. Seul le premier écart est reproduit ici. Le format JSON en donne la liste exhaustive.\n',
  )
  console.log('| ID | Niveau | État | Écarts / contrôles | Port | Observation |\n|---|---|---|---:|---|---|')
  for (const r of results)
    console.log(
      '| ' +
        [
          r.id,
          r.level,
          r.status,
          r.failures.length + ' / ' + r.count,
          r.missing ? r.missing + ' (' + r.contractChecks + ')' : '—',
          message(r),
        ].join(' | ') +
        ' |',
    )
} else {
  for (const r of results) console.log(r.id, r.level, r.status, message(r))
  console.log(summary)
}
if (totals.ÉCHEC || totals.FUTUR) process.exitCode = 1
