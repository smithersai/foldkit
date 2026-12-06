// Reproducible benchmark harness for smithersai/foldkit:
//   1. Elm-architecture update + Update.combine + Update.foldChild throughput
//   2. Bidirectional Route parser & printer throughput (foldkit/route)
//   3. Server-side HTML rendering throughput (foldkit/experimental/server renderToString)
//   4. Node/SSR host request URL resolution, classification & Accept negotiation throughput
//
// Usage:
//   pnpm run bench                 # full run (warmup + measured samples, p50/p95/p99/ops/sec)
//   pnpm run bench:smoke           # fast CI smoke run
//   node bench/run.ts --json
import { Effect, Option, Schema, pipe } from 'effect'
import { Command, Route, Struct, Update, Url } from 'foldkit'
import * as Server from 'foldkit/experimental/server'
import type { Document, HtmlBuilder } from 'foldkit/html'
import { defineMessageUnion } from 'foldkit/message'
import { performance } from 'node:perf_hooks'

type BenchResult = Readonly<{
  name: string
  unit: 'us' | 'ms'
  iterations: number
  warmup: number
  minMs: number
  p50Ms: number
  p95Ms: number
  p99Ms: number
  meanMs: number
  opsPerSec: number
}>

const percentile = (sorted: ReadonlyArray<number>, target: number): number => {
  if (sorted.length === 0) {
    return 0
  }
  const index = Math.min(
    sorted.length - 1,
    Math.max(0, Math.ceil((target / 100) * sorted.length) - 1),
  )
  return sorted[index] ?? 0
}

const measure = (
  name: string,
  fn: () => unknown,
  options: Readonly<{ warmup: number; iterations: number; unit?: 'us' | 'ms' }>,
): BenchResult => {
  let sink = 0
  for (let i = 0; i < options.warmup; i++) {
    const out = fn()
    if (out !== undefined) {
      sink ^= 1
    }
  }

  const samples: Array<number> = []
  for (let i = 0; i < options.iterations; i++) {
    const start = performance.now()
    const out = fn()
    const elapsed = performance.now() - start
    samples.push(elapsed)
    if (out !== undefined) {
      sink ^= i & 1
    }
  }
  if (sink === -999_999) {
    console.log(sink)
  }

  const sorted = [...samples].sort((left, right) => left - right)
  const totalMs = sorted.reduce((acc, value) => acc + value, 0)
  const meanMs = totalMs / sorted.length
  const p50Ms = percentile(sorted, 50)
  const p95Ms = percentile(sorted, 95)
  const p99Ms = percentile(sorted, 99)
  const opsPerSec = meanMs > 0 ? 1000 / meanMs : Number.POSITIVE_INFINITY

  return {
    name,
    unit: options.unit ?? (p50Ms < 1 ? 'us' : 'ms'),
    iterations: options.iterations,
    warmup: options.warmup,
    minMs: sorted[0] ?? 0,
    p50Ms,
    p95Ms,
    p99Ms,
    meanMs,
    opsPerSec,
  }
}

// ── Workload 1: Elm-architecture update + Update.combine + Update.foldChild ───
const ChildModel = Schema.Struct({
  value: Schema.Number,
  label: Schema.String,
})
type ChildModel = typeof ChildModel.Type

const ChildMessage = defineMessageUnion({
  IncrementedChild: { delta: Schema.Number },
  RenamedChild: { label: Schema.String },
})
type ChildMessage = typeof ChildMessage.Type

const ParentModel = Schema.Struct({
  count: Schema.Number,
  maybeChild: Schema.Option(ChildModel),
  historyCount: Schema.Number,
})
type ParentModel = typeof ParentModel.Type

const Child = {
  Model: ChildModel,
  Message: ChildMessage,
}

const ParentMessage = defineMessageUnion({
  IncrementedParent: { delta: Schema.Number },
  ResetParent: {},
  ForwardedChildMessage: { message: Child.Message },
  RecordedSync: {},
})
type ParentMessage = typeof ParentMessage.Type

const NotifySync = Command.define('NotifySync', ParentMessage.RecordedSync)

const childUpdate = (
  model: ChildModel,
  message: ChildMessage,
): Update.Return<ChildModel, ChildMessage> =>
  ChildMessage.match<Update.Return<ChildModel, ChildMessage>>(message, {
    IncrementedChild: ({ delta }) => ({
      model: Struct.modifyFields(model, { value: current => current + delta }),
    }),
    RenamedChild: ({ label }) => ({
      model: Struct.modifyFields(model, { label: () => label }),
    }),
  })

const foldChild = Update.foldChild({
  update: childUpdate,
  read: (model: ParentModel) => model.maybeChild,
  write: (model: ParentModel, nextChild: ChildModel) =>
    Struct.modifyFields(model, {
      maybeChild: () => Option.some(nextChild),
    }),
  toParentMessage: (message: ChildMessage) =>
    ParentMessage.ForwardedChildMessage({ message }),
})

const parentUpdate = (
  model: ParentModel,
  message: ParentMessage,
): Update.Return<ParentModel, ParentMessage> =>
  ParentMessage.match<Update.Return<ParentModel, ParentMessage>>(message, {
    IncrementedParent: ({ delta }) =>
      Update.combine(model, [
        stepModel => ({
          model: Struct.modifyFields(stepModel, {
            count: current => current + delta,
          }),
          commands: [NotifySync(Effect.succeed(ParentMessage.RecordedSync()))],
        }),
        stepModel => ({
          model: Struct.modifyFields(stepModel, {
            historyCount: current => current + 1,
          }),
        }),
      ]),
    ResetParent: () => ({
      model: Struct.modifyFields(model, { count: () => 0 }),
    }),
    ForwardedChildMessage: ({ message: childMessage }) =>
      foldChild(model, childMessage),
    RecordedSync: () => ({
      model: Struct.modifyFields(model, {
        historyCount: current => current + 1,
      }),
    }),
  })

const BENCH_MESSAGES: ReadonlyArray<ParentMessage> = [
  ParentMessage.IncrementedParent({ delta: 3 }),
  ParentMessage.ForwardedChildMessage({
    message: ChildMessage.IncrementedChild({ delta: 2 }),
  }),
  ParentMessage.ForwardedChildMessage({
    message: ChildMessage.RenamedChild({ label: 'active' }),
  }),
  ParentMessage.IncrementedParent({ delta: 5 }),
  ParentMessage.ResetParent(),
  ParentMessage.IncrementedParent({ delta: 1 }),
  ParentMessage.RecordedSync(),
  ParentMessage.ForwardedChildMessage({
    message: ChildMessage.IncrementedChild({ delta: 7 }),
  }),
]

const runElmBatch = (): number => {
  let model: ParentModel = {
    count: 0,
    maybeChild: Option.some({ value: 1, label: 'init' }),
    historyCount: 0,
  }
  let commandCount = 0
  for (let round = 0; round < 10; round++) {
    for (const message of BENCH_MESSAGES) {
      const result = parentUpdate(model, message)
      model = result.model
      commandCount += (result.commands ?? []).length
    }
  }
  return model.count + model.historyCount + commandCount
}

// ── Workload 2: Bidirectional Route parser & printer ──────────────────────────
const AppRoute = Route.defineRouteUnion({
  Home: {},
  Person: { personId: Schema.Number },
  Article: { slug: Schema.String, page: Schema.Option(Schema.Number) },
  NotFound: { path: Schema.String },
})

const homeRouter = pipe(Route.root, Route.mapTo(AppRoute.Home))
const personRouter = pipe(
  Route.literal('people'),
  Route.slash(Route.int('personId')),
  Route.mapTo(AppRoute.Person),
)
const articleRouter = pipe(
  Route.literal('articles'),
  Route.slash(Route.string('slug')),
  Route.query(
    Schema.Struct({ page: Schema.OptionFromOptional(Schema.NumberFromString) }),
  ),
  Route.mapTo(AppRoute.Article),
)
const routeParser = Route.oneOf(homeRouter, personRouter, articleRouter)
const parseBenchUrl = Route.parseUrlWithFallback(routeParser, AppRoute.NotFound)

const BENCH_URLS: ReadonlyArray<Url.Url> = [
  {
    protocol: 'https:',
    host: 'foldkit.dev',
    port: Option.none(),
    pathname: '/',
    search: Option.none(),
    hash: Option.none(),
  },
  {
    protocol: 'https:',
    host: 'foldkit.dev',
    port: Option.none(),
    pathname: '/people/42',
    search: Option.none(),
    hash: Option.none(),
  },
  {
    protocol: 'https:',
    host: 'foldkit.dev',
    port: Option.none(),
    pathname: '/articles/elm-architecture',
    search: Option.some('page=3'),
    hash: Option.none(),
  },
  {
    protocol: 'https:',
    host: 'foldkit.dev',
    port: Option.none(),
    pathname: '/unknown/fallback',
    search: Option.none(),
    hash: Option.none(),
  },
]

const runRouteBatch = (): number => {
  let matched = 0
  for (const url of BENCH_URLS) {
    const route = parseBenchUrl(url)
    if (route._tag !== 'NotFound') {
      matched++
    }
  }
  const builtPerson = personRouter.build({ personId: 42 })
  const builtArticle = articleRouter.build({
    slug: 'elm-architecture',
    page: Option.some(3),
  })
  return matched + builtPerson.length + builtArticle.length
}

// ── Workload 3: Server-side HTML rendering (renderToString) ───────────────────
const SsrModel = Schema.Struct({
  title: Schema.String,
  items: Schema.Array(Schema.String),
})
type SsrModel = typeof SsrModel.Type

const SsrMessage = defineMessageUnion({
  SelectedItem: { index: Schema.Number },
})
type SsrMessage = typeof SsrMessage.Type

const ssrConfig = {
  Model: SsrModel,
  init: () => ({
    model: {
      title: 'Foldkit SSR Benchmark',
      items: Array.from({ length: 24 }, (_, idx) => `Row item #${String(idx)}`),
    },
  }),
  update: (model: SsrModel, _message: SsrMessage) => ({ model }),
  view: (model: SsrModel, h: HtmlBuilder<SsrMessage>): Document => ({
    title: model.title,
    body: h.main(
      [h.Class('container')],
      [
        h.h1([], [model.title]),
        h.ul(
          [],
          model.items.map((item, idx) =>
            h.li(
              [h.Key(String(idx))],
              [
                h.button(
                  [h.OnClick(SsrMessage.SelectedItem({ index: idx }))],
                  [item],
                ),
              ],
            ),
          ),
        ),
      ],
    ),
  }),
}

const runSsrRender = (): number => {
  const rendered = Effect.runSync(
    Server.renderToString(ssrConfig, { buildId: 'foldkit-bench' }),
  )
  return rendered.html.length
}

// ── Workload 4: Node/SSR host request pipeline ────────────────────────────────
const HOST_ORIGIN = 'https://app.foldkit.dev'
const HOST_TARGETS: ReadonlyArray<readonly [string, string, string]> = [
  [
    '/articles/getting-started?page=2',
    'text/html,application/xhtml+xml;q=0.9',
    'document',
  ],
  ['/assets/app-abc123.js', '*/*', 'script'],
  ['/index.html', 'text/html', 'document'],
  ['//evil.example/steal', 'text/html', 'document'],
  ['/foo/../bar/./index.html', 'application/json, text/html;q=0', 'empty'],
]

const runHostRequestPipeline = (): number => {
  let score = 0
  for (const [target, accept, dest] of HOST_TARGETS) {
    const resolved = Server.resolveRequestUrl(target, HOST_ORIGIN)
    if (resolved !== undefined) {
      score += resolved.length
      if (Server.resolvesToIndexHtml(resolved)) {
        score += 1
      }
      if (Server.classifyRequest(resolved, dest) === 'Page') {
        score += 2
      }
    }
    if (Server.acceptsHtml(accept)) {
      score += 4
    }
    score += Server.varyWithAccept('Accept-Encoding').length
  }
  return score
}

// ── Execute Benchmarks ────────────────────────────────────────────────────────
const main = (): void => {
  const flags = new Set(process.argv.slice(2))
  const isSmoke = flags.has('--smoke')
  const isJson = flags.has('--json')

  const results: ReadonlyArray<BenchResult> = [
    measure('elm.update+combine+foldChild (80 messages/op)', runElmBatch, {
      warmup: isSmoke ? 20 : 100,
      iterations: isSmoke ? 100 : 1000,
      unit: 'us',
    }),
    measure('route.parseUrlWithFallback + build (4 URLs/op)', runRouteBatch, {
      warmup: isSmoke ? 20 : 100,
      iterations: isSmoke ? 100 : 1000,
      unit: 'us',
    }),
    measure('server.renderToString (24-item SSR view)', runSsrRender, {
      warmup: isSmoke ? 5 : 30,
      iterations: isSmoke ? 30 : 250,
      unit: 'us',
    }),
    measure(
      'server.hostPipeline (resolve+classify+acceptsHtml)',
      runHostRequestPipeline,
      {
        warmup: isSmoke ? 20 : 100,
        iterations: isSmoke ? 100 : 1000,
        unit: 'us',
      },
    ),
  ]

  if (isJson) {
    console.log(
      JSON.stringify(
        { mode: isSmoke ? 'smoke' : 'full', node: process.version, results },
        null,
        2,
      ),
    )
    return
  }

  const fmt = (ms: number, unit: 'us' | 'ms'): string =>
    unit === 'us' ? `${(ms * 1000).toFixed(1)} µs` : `${ms.toFixed(2)} ms`

  console.log(
    `smithersai/foldkit benchmarks (${isSmoke ? 'smoke' : 'full'}, node ${process.version})`,
  )
  console.log('─'.repeat(102))
  console.log(
    `${'Benchmark'.padEnd(54)} ${'p50'.padStart(10)} ${'p95'.padStart(10)} ${'p99'.padStart(10)} ${'ops/s'.padStart(12)}`,
  )
  console.log('─'.repeat(102))
  for (const result of results) {
    console.log(
      `${result.name.padEnd(54)} ${fmt(result.p50Ms, result.unit).padStart(10)} ${fmt(result.p95Ms, result.unit).padStart(10)} ${fmt(result.p99Ms, result.unit).padStart(10)} ${result.opsPerSec.toFixed(1).padStart(12)}`,
    )
  }
  console.log('─'.repeat(102))
}

main()
