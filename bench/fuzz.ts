// Deterministic property/fuzz test suite for smithersai/foldkit (zero external dependencies):
//   1. Elm-architecture message sequences (450+ traces): update determinism, compositional
//      drain batching, FIFO ordering, Update.combine associativity, Update.foldChild lens laws
//   2. Bidirectional Route parser & printer (400+ inputs): print/parse round-trips & malformed URL resilience
//   3. SSR & Node host request handling (450+ inputs): same-origin enforcement & credential refusal
//      in resolveRequestUrl, classifyRequest, resolvesToIndexHtml, isHostSettledMethod, acceptsHtml,
//      varyWith, and renderToString HTML/XSS escaping safety
//
// Usage:
//   pnpm run test:fuzz
//   node bench/fuzz.ts --seed=1337 --iterations=400
import { Effect, Option, Schema, pipe } from 'effect'
import { Command, Route, Struct, Update } from 'foldkit'
import * as Server from 'foldkit/experimental/server'
import type { Document, HtmlBuilder } from 'foldkit/html'
import { defineMessageUnion } from 'foldkit/message'
import assert from 'node:assert/strict'

type Rng = Readonly<{
  nextU32: () => number
  int: (max: number) => number
  bool: (probability?: number) => boolean
  pick: <T>(items: ReadonlyArray<T>) => T
  pickOptional: <T>(items: ReadonlyArray<T | undefined>) => T | undefined
  alnum: (length: number) => string
}>

const makeRng = (seed: number): Rng => {
  let state = seed >>> 0 || 1
  const nextU32 = (): number => {
    let x = state
    x ^= x << 13
    x ^= x >>> 17
    x ^= x << 5
    state = x >>> 0
    return state
  }
  const int = (max: number): number => (max <= 0 ? 0 : nextU32() % max)
  const bool = (probability = 0.5): boolean =>
    nextU32() / 0xffffffff < probability
  const pick = <T>(items: ReadonlyArray<T>): T => {
    const item = items[int(items.length)]
    if (item === undefined) {
      throw new Error('pick called on empty array')
    }
    return item
  }
  const pickOptional = <T>(
    items: ReadonlyArray<T | undefined>,
  ): T | undefined => items[int(items.length)]
  const alphabet =
    'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789'
  const alnum = (length: number): string => {
    let out = ''
    for (let i = 0; i < length; i++) {
      out += alphabet[int(alphabet.length)] ?? 'a'
    }
    return out
  }
  return { nextU32, int, bool, pick, pickOptional, alnum }
}

const parseArg = (prefix: string, fallback: number): number => {
  const hit = process.argv.slice(2).find(arg => arg.startsWith(prefix))
  if (hit === undefined) {
    return fallback
  }
  const parsed = Number(hit.slice(prefix.length))
  return Number.isFinite(parsed) && parsed > 0 ? Math.floor(parsed) : fallback
}

// ── Target 1: Elm-Architecture Message Sequences & Composition Laws ───────────
const ChildModel = Schema.Struct({
  count: Schema.Number,
  note: Schema.String,
})
type ChildModel = typeof ChildModel.Type

const ChildMessage = defineMessageUnion({
  AddedChildDelta: { delta: Schema.Number },
  UpdatedChildNote: { note: Schema.String },
  CompletedChildEffect: {},
})
type ChildMessage = typeof ChildMessage.Type

const EmitChildEffect = Command.define(
  'EmitChildEffect',
  ChildMessage.CompletedChildEffect,
)

const ParentModel = Schema.Struct({
  total: Schema.Number,
  maybeChild: Schema.Option(ChildModel),
  processed: Schema.Array(Schema.String),
})
type ParentModel = typeof ParentModel.Type

const Child = {
  Model: ChildModel,
  Message: ChildMessage,
}

const ParentMessage = defineMessageUnion({
  AddedTotal: { delta: Schema.Number },
  ResetTotal: {},
  ToggledChild: { isPresent: Schema.Boolean },
  ForwardedChildMessage: { message: Child.Message },
  CompletedParentEffect: {},
})
type ParentMessage = typeof ParentMessage.Type

const EmitParentEffect = Command.define(
  'EmitParentEffect',
  ParentMessage.CompletedParentEffect,
)

const childUpdate = (
  model: ChildModel,
  message: ChildMessage,
): Update.Return<ChildModel, ChildMessage> =>
  ChildMessage.match<Update.Return<ChildModel, ChildMessage>>(message, {
    AddedChildDelta: ({ delta }) => ({
      model: Struct.modifyFields(model, { count: current => current + delta }),
      commands: [
        EmitChildEffect(Effect.succeed(ChildMessage.CompletedChildEffect())),
      ],
    }),
    UpdatedChildNote: ({ note }) => ({
      model: Struct.modifyFields(model, { note: () => note }),
    }),
    CompletedChildEffect: () => ({ model }),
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
): Update.Return<ParentModel, ParentMessage> => {
  const recordStep: Update.Step<ParentModel, ParentMessage> = stepModel => ({
    model: Struct.modifyFields(stepModel, {
      processed: current => [...current, message._tag],
    }),
  })
  const mainStep: Update.Step<ParentModel, ParentMessage> = stepModel =>
    ParentMessage.match<Update.Return<ParentModel, ParentMessage>>(message, {
      AddedTotal: ({ delta }) => ({
        model: Struct.modifyFields(stepModel, {
          total: current => current + delta,
        }),
        commands: [
          EmitParentEffect(
            Effect.succeed(ParentMessage.CompletedParentEffect()),
          ),
        ],
      }),
      ResetTotal: () => ({
        model: Struct.modifyFields(stepModel, { total: () => 0 }),
      }),
      ToggledChild: ({ isPresent }) => ({
        model: Struct.modifyFields(stepModel, {
          maybeChild: () =>
            isPresent ? Option.some({ count: 0, note: 'boot' }) : Option.none(),
        }),
      }),
      ForwardedChildMessage: ({ message: childMessage }) =>
        foldChild(stepModel, childMessage),
      CompletedParentEffect: () => ({ model: stepModel }),
    })
  return Update.combine(model, [mainStep, recordStep])
}

type DrainOutcome = Readonly<{
  model: ParentModel
  commandNames: ReadonlyArray<string>
}>

const drainMessages = (
  start: ParentModel,
  messages: ReadonlyArray<ParentMessage>,
): DrainOutcome => {
  let model = start
  const commandNames: Array<string> = []
  for (const message of messages) {
    const next = parentUpdate(model, message)
    model = next.model
    for (const command of next.commands ?? []) {
      commandNames.push(command.name)
    }
  }
  return { model, commandNames }
}

const fuzzElmSequences = (rng: Rng, count: number): number => {
  const initial: ParentModel = {
    total: 0,
    maybeChild: Option.none(),
    processed: [],
  }

  for (let i = 0; i < count; i++) {
    const length = 5 + rng.int(35)
    const messages: Array<ParentMessage> = []
    for (let step = 0; step < length; step++) {
      const kind = rng.int(6)
      if (kind === 0) {
        messages.push(ParentMessage.AddedTotal({ delta: rng.int(21) - 10 }))
      } else if (kind === 1) {
        messages.push(ParentMessage.ResetTotal())
      } else if (kind === 2) {
        messages.push(ParentMessage.ToggledChild({ isPresent: rng.bool() }))
      } else if (kind === 3) {
        messages.push(
          ParentMessage.ForwardedChildMessage({
            message: ChildMessage.AddedChildDelta({ delta: rng.int(11) - 5 }),
          }),
        )
      } else if (kind === 4) {
        messages.push(
          ParentMessage.ForwardedChildMessage({
            message: ChildMessage.UpdatedChildNote({ note: rng.alnum(8) }),
          }),
        )
      } else {
        messages.push(ParentMessage.CompletedParentEffect())
      }
    }

    // 1. Determinism: two drains of the same sequence yield identical Model + Commands.
    const runA = drainMessages(initial, messages)
    const runB = drainMessages(initial, messages)
    assert.deepStrictEqual(
      runA,
      runB,
      `drain not deterministic on iter ${String(i)}`,
    )

    // 2. Compositional batching: drain(xs ++ ys) === drain(drain(xs), ys).
    const splitAt = rng.int(messages.length + 1)
    const partA = drainMessages(initial, messages.slice(0, splitAt))
    const partB = drainMessages(partA.model, messages.slice(splitAt))
    assert.deepStrictEqual(
      partB.model,
      runA.model,
      `split drain model diverged on iter ${String(i)}`,
    )
    assert.deepStrictEqual(
      [...partA.commandNames, ...partB.commandNames],
      runA.commandNames,
      `split drain commands diverged on iter ${String(i)}`,
    )

    // 3. FIFO arrival order invariant.
    assert.deepStrictEqual(
      runA.model.processed,
      messages.map(message => message._tag),
      `FIFO message ordering violated on iter ${String(i)}`,
    )

    // 4. foldChild with Option.none leaves parent Model unchanged and emits no Commands.
    const noneModel: ParentModel = {
      total: rng.int(100),
      maybeChild: Option.none(),
      processed: [],
    }
    const noneResult = foldChild(
      noneModel,
      ChildMessage.AddedChildDelta({ delta: 5 }),
    )
    assert.deepStrictEqual(noneResult.model, noneModel)
    assert.strictEqual((noneResult.commands ?? []).length, 0)

    // 5. Update.combine associativity across 3 steps.
    const d1 = rng.int(9) - 4
    const d2 = rng.int(9) - 4
    const d3 = rng.int(9) - 4
    const s1: Update.Step<ParentModel, ParentMessage> = m => ({
      model: Struct.modifyFields(m, { total: v => v + d1 }),
      commands: [
        EmitParentEffect(Effect.succeed(ParentMessage.CompletedParentEffect())),
      ],
    })
    const s2: Update.Step<ParentModel, ParentMessage> = m => ({
      model: Struct.modifyFields(m, { total: v => v * 2 + d2 }),
    })
    const s3: Update.Step<ParentModel, ParentMessage> = m => ({
      model: Struct.modifyFields(m, { total: v => v + d3 }),
      commands: [
        EmitParentEffect(Effect.succeed(ParentMessage.CompletedParentEffect())),
      ],
    })
    const leftAssoc = Update.combine(initial, [
      m => Update.combine(m, [s1, s2]),
      s3,
    ])
    const rightAssoc = Update.combine(initial, [
      s1,
      m => Update.combine(m, [s2, s3]),
    ])
    assert.deepStrictEqual(leftAssoc.model, rightAssoc.model)
    assert.deepStrictEqual(
      (leftAssoc.commands ?? []).map(cmd => cmd.name),
      (rightAssoc.commands ?? []).map(cmd => cmd.name),
    )
  }
  return count
}

// ── Target 2: Bidirectional Route Parser & Adversarial URL Fuzzing ────────────
const fuzzRoutes = (rng: Rng, count: number): number => {
  const AppRoute = Route.defineRouteUnion({
    Home: {},
    User: { userId: Schema.Number },
    Post: { slug: Schema.String, draft: Schema.Option(Schema.String) },
    NotFound: { path: Schema.String },
  })

  const homeRouter = pipe(Route.root, Route.mapTo(AppRoute.Home))
  const userRouter = pipe(
    Route.literal('users'),
    Route.slash(Route.int('userId')),
    Route.mapTo(AppRoute.User),
  )
  const postRouter = pipe(
    Route.literal('posts'),
    Route.slash(Route.string('slug')),
    Route.query(
      Schema.Struct({ draft: Schema.OptionFromOptional(Schema.String) }),
    ),
    Route.mapTo(AppRoute.Post),
  )
  const parser = Route.oneOf(homeRouter, userRouter, postRouter)
  const parseUrl = Route.parseUrlWithFallback(parser, AppRoute.NotFound)

  for (let i = 0; i < count; i++) {
    const mode = rng.int(4)
    if (mode === 0) {
      const userId = rng.int(100_000) - 50_000
      const built = userRouter.build({ userId })
      const parsed = parseUrl({
        protocol: 'https:',
        host: 'foldkit.dev',
        port: Option.none(),
        pathname: built,
        search: Option.none(),
        hash: Option.none(),
      })
      assert.deepStrictEqual(
        parsed,
        AppRoute.User({ userId }),
        `User route round-trip failed for ${built}`,
      )
    } else if (mode === 1) {
      const slug = `${rng.alnum(1 + rng.int(16))}-${rng.alnum(4)}`
      const maybeDraft = rng.bool()
        ? Option.some(rng.alnum(1 + rng.int(10)))
        : Option.none()
      const built = postRouter.build({ slug, draft: maybeDraft })
      const urlObj = new URL(built, 'https://foldkit.dev')
      const parsed = parseUrl({
        protocol: urlObj.protocol,
        host: urlObj.host,
        port: Option.none(),
        pathname: urlObj.pathname,
        search:
          urlObj.search === ''
            ? Option.none()
            : Option.some(urlObj.search.slice(1)),
        hash: Option.none(),
      })
      assert.deepStrictEqual(
        parsed,
        AppRoute.Post({ slug, draft: maybeDraft }),
        `Post route round-trip failed for ${built}`,
      )
    } else if (mode === 2) {
      const built = homeRouter.build({})
      const parsed = parseUrl({
        protocol: 'https:',
        host: 'foldkit.dev',
        port: Option.none(),
        pathname: built,
        search: Option.none(),
        hash: Option.none(),
      })
      assert.deepStrictEqual(parsed, AppRoute.Home())
    } else {
      // Adversarial arbitrary paths must never throw.
      const weirdSegments = [
        '',
        'users',
        'posts',
        '3.14',
        'NaN',
        'Infinity',
        '%E0%A4%A',
        '..',
        '.',
        rng.alnum(12),
      ]
      const pathname = `/${rng.pick(weirdSegments)}/${rng.pick(weirdSegments)}`
      const parsed = parseUrl({
        protocol: 'https:',
        host: 'foldkit.dev',
        port: Option.none(),
        pathname,
        search: rng.bool()
          ? Option.some(`draft=${rng.alnum(5)}&x=%ZZ`)
          : Option.none(),
        hash: Option.none(),
      })
      assert.ok(typeof parsed._tag === 'string')
    }
  }
  return count
}

// ── Target 3: SSR & Node Request Classification / URL Resolution / XSS Fuzzing ─
const fuzzSsrAndHost = (rng: Rng, count: number): number => {
  const origin = 'https://app.foldkit.dev'

  const SsrModel = Schema.Struct({
    heading: Schema.String,
    attrValue: Schema.String,
  })
  type SsrModel = typeof SsrModel.Type
  const SsrMessage = defineMessageUnion({
    ClickedHeading: {},
  })
  type SsrMessage = typeof SsrMessage.Type

  const methods = [
    'GET',
    'HEAD',
    'POST',
    'PUT',
    'DELETE',
    'PATCH',
    'OPTIONS',
    'CONNECT',
    'TRACE',
    'TRACK',
    'trace',
    'connect',
    'CUSTOM',
  ]
  const acceptHeaders = [
    undefined,
    '',
    '*/*',
    'text/html',
    'text/html;q=0, */*;q=1',
    'application/json, text/plain;q=0.5',
    'text/html;profile="a,b;q=0", application/xml',
    'text/*;q=0.8, text/html;q=0',
    'text/html;q=notanumber',
  ]
  const fetchDests = [
    undefined,
    'document',
    'script',
    'style',
    'image',
    'empty',
    'font',
    'iframe',
  ]
  const adversarialPayloads = [
    '<script>alert(1)</script>',
    '"><img src=x onerror=alert(1)>',
    "' onclick='alert(1)'",
    '&amp; <> "\' </script><script>x()</script>',
    'normal text with unicode 🚀 é ñ',
  ]

  for (let i = 0; i < count; i++) {
    // 1. Same-origin & credential-refusal invariant for resolveRequestUrl.
    const crossOriginTargets = [
      `//evil-${rng.alnum(5)}.example/path`,
      `https://evil-${rng.alnum(5)}.example/path`,
      `http://app.foldkit.dev/downgrade`,
      `https://user:pass@app.foldkit.dev/creds`,
      `javascript:alert(1)`,
    ]
    const badTarget = rng.pick(crossOriginTargets)
    assert.strictEqual(
      Server.resolveRequestUrl(badTarget, origin),
      undefined,
      `resolveRequestUrl accepted unsafe target: ${badTarget}`,
    )

    const safeTarget = `/${rng.alnum(1 + rng.int(10))}?k=${rng.alnum(6)}`
    const resolved = Server.resolveRequestUrl(safeTarget, origin)
    assert.ok(resolved !== undefined, `safe target rejected: ${safeTarget}`)
    const parsedUrl = new URL(resolved)
    assert.strictEqual(parsedUrl.origin, origin)
    assert.strictEqual(parsedUrl.username, '')
    assert.strictEqual(parsedUrl.password, '')

    // 2. Host method settlement invariant.
    const method = rng.pick(methods)
    const isSettled = Server.isHostSettledMethod(method)
    const upper = method.toUpperCase()
    assert.strictEqual(
      isSettled,
      upper === 'CONNECT' || upper === 'TRACE' || upper === 'TRACK',
    )

    // 3. Request classification, index.html normalization, Accept & Vary safety.
    const rawPath = rng.pick([
      '/',
      '/index.html',
      '/foo/../index.html',
      '/%2findex.html',
      '/assets/main%2Ejs',
      '/app/page\0evil',
      '/%E0%A4%A',
      `/${rng.alnum(8)}.wasm`,
      `/${rng.alnum(8)}`,
    ])
    const classification = Server.classifyRequest(
      rawPath,
      rng.pickOptional(fetchDests),
    )
    assert.ok(
      classification === 'PathAsset' ||
        classification === 'DestinationAsset' ||
        classification === 'Page',
    )
    const isIndex = Server.resolvesToIndexHtml(rawPath)
    if (rawPath.includes('\0')) {
      assert.strictEqual(
        isIndex,
        false,
        'null byte path must not resolve to index.html',
      )
    }
    const acceptHeader = rng.pickOptional(acceptHeaders)
    const accepts = Server.acceptsHtml(acceptHeader)
    assert.strictEqual(typeof accepts, 'boolean')
    const vary = Server.varyWithAccept(
      rng.bool() ? 'Accept-Encoding' : undefined,
    )
    assert.ok(vary.toLowerCase().includes('accept'))

    // 4. SSR renderToString escaping invariant on adversarial text & attributes.
    if (i % 5 === 0) {
      const heading = `${rng.pick(adversarialPayloads)} ${rng.alnum(6)}`
      const attrValue = `${rng.pick(adversarialPayloads)} ${rng.alnum(6)}`
      const rendered = Effect.runSync(
        Server.renderToString(
          {
            Model: SsrModel,
            init: () => ({ model: { heading, attrValue } }),
            update: (model: SsrModel, _msg: SsrMessage) => ({ model }),
            view: (model: SsrModel, h: HtmlBuilder<SsrMessage>): Document => ({
              title: model.heading,
              body: h.div(
                [h.Attribute('data-fuzz', model.attrValue)],
                [h.p([], [model.heading])],
              ),
            }),
          },
          { isHydratable: false },
        ),
      )
      assert.ok(
        !rendered.html.includes('<script>'),
        `unescaped <script> tag in SSR output: ${rendered.html}`,
      )
      assert.ok(
        !rendered.html.includes('<img '),
        `unescaped <img> tag in SSR output: ${rendered.html}`,
      )
      assert.ok(
        !rendered.html.includes('"><img'),
        `attribute breakout in SSR output: ${rendered.html}`,
      )
    }
  }
  return count
}

const main = (): void => {
  const seed = parseArg('--seed=', 20261206)
  const perTarget = parseArg('--iterations=', 400)
  const rng = makeRng(seed)

  const elmCount = fuzzElmSequences(rng, perTarget + 50)
  console.log(
    `[fuzz:elm-architecture] ${String(elmCount)} randomized message traces passed (determinism, batching, FIFO, combine, foldChild)`,
  )

  const routeCount = fuzzRoutes(rng, perTarget)
  console.log(
    `[fuzz:route-parser]     ${String(routeCount)} randomized route round-trips & malformed URLs passed`,
  )

  const ssrCount = fuzzSsrAndHost(rng, perTarget + 50)
  console.log(
    `[fuzz:ssr-node-host]    ${String(ssrCount)} randomized SSR/host requests & XSS escaping inputs passed`,
  )

  const total = elmCount + routeCount + ssrCount
  console.log(
    `ALL FUZZ TARGETS PASSED: ${String(total)} randomized inputs (seed=${String(seed)})`,
  )
}

main()
