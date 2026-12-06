/-!
# Foldkit Formal Specification

Mechanized Lean 4 proofs for two core Foldkit invariants:

1. **The Elm Architecture runtime (`packages/foldkit/src/runtime/`, `src/update/`)**:
   * Pure `update` and FIFO `drain` determinism (identical initial state + message sequence
     always produce identical Model, emitted Commands, and processed log).
   * Compositional batching (`drain_append_homomorphism`): splitting a drain across time-budget
     slices produces the exact same state and command sequence as a single drain.
   * Monoid laws for `Update.combine` (associativity and left/right identity for both Model
     transitions and Command ordering).
   * Submodel composition purity (`Update.foldChild`): missing child (`none`) leaves the parent
     Model unchanged with empty Commands; present child updates via a lawful lens and lifts
     every child Command in exact order.

2. **Node HTTP Host Handler Readiness Ordering (`packages/node/src/node.ts`, PR #2)**:
   * Guards commit `c3a9a6fdebec` ("fix(node): prepare the request handler before the host
     listens (#2)"):
   * Proves the pre-#2 sequence (`openPortWithoutHandler` before `prepareHandler`) admits a
     stalled first request on an open port (`buggy_startup_order_regression_witness`).
   * Proves the fixed `Layer.unwrap(Effect.map(makeHandler, ...))` ordering preserves
     `PortOpenImpliesHandlerReady` inductively across all safe host transitions, so the first
     (and every subsequent) HTTP request on an open port is ALWAYS answered and NEVER stalls
     (`first_request_on_open_port_never_stalls`, `safe_trace_zero_stalls`).
-/

namespace Foldkit.Formal

-- ══════════════════════════════════════════════════════════════════════════════
-- Part 1: Elm Architecture Determinism, Purity, and Update Composition
-- ══════════════════════════════════════════════════════════════════════════════

/-- Pure output of an Elm-architecture `update` or `init` step (`Update.Return<Model, Message>`). -/
structure UpdateResult (M C : Type) where
  model : M
  commands : List C := []
  deriving DecidableEq, Repr

/-- A pure Foldkit Elm-architecture program (`init` and `update` are total pure functions). -/
structure Program (M Msg Cmd : Type) where
  init : UpdateResult M Cmd
  update : M → Msg → UpdateResult M Cmd

/-- Observable runtime state across a synchronous FIFO message drain. -/
structure RuntimeState (M Msg Cmd : Type) where
  model : M
  emittedCommands : List Cmd
  processedMessages : List Msg
  deriving DecidableEq, Repr

/-- Boot a `RuntimeState` from `Program.init`. -/
def boot {M Msg Cmd : Type} (prog : Program M Msg Cmd) : RuntimeState M Msg Cmd :=
  { model := prog.init.model
    emittedCommands := prog.init.commands
    processedMessages := [] }

/-- Process a single Message purely, appending its Commands and recording the Message. -/
def stepOne {M Msg Cmd : Type} (prog : Program M Msg Cmd)
    (st : RuntimeState M Msg Cmd) (msg : Msg) : RuntimeState M Msg Cmd :=
  let res := prog.update st.model msg
  { model := res.model
    emittedCommands := st.emittedCommands ++ res.commands
    processedMessages := st.processedMessages ++ [msg] }

/-- Drain a FIFO list of Messages in strict arrival order. -/
def drain {M Msg Cmd : Type} (prog : Program M Msg Cmd)
    (st : RuntimeState M Msg Cmd) (msgs : List Msg) : RuntimeState M Msg Cmd :=
  msgs.foldl (stepOne prog) st

/-- **Determinism of `update`**: equal models and equal messages always yield equal results. -/
theorem update_deterministic {M Msg Cmd : Type} (prog : Program M Msg Cmd)
    {m₁ m₂ : M} {msg₁ msg₂ : Msg} (hm : m₁ = m₂) (hmsg : msg₁ = msg₂) :
    prog.update m₁ msg₁ = prog.update m₂ msg₂ := by
  subst hm; subst hmsg; rfl

/-- **Determinism of `drain`**: equal starting states and equal message sequences always yield
    equal final Models, emitted Commands, and processed Message logs. -/
theorem drain_deterministic {M Msg Cmd : Type} (prog : Program M Msg Cmd)
    {st₁ st₂ : RuntimeState M Msg Cmd} {xs ys : List Msg}
    (hst : st₁ = st₂) (hxs : xs = ys) :
    drain prog st₁ xs = drain prog st₂ ys := by
  subst hst; subst hxs; rfl

/-- **Compositional batching (drain budget invariance)**:
    Draining `xs ++ ys` in one pass produces the EXACT same Model, Command trace, and processed
    Message log as draining `xs` in one budget slice and `ys` in the next slice. -/
theorem drain_append_homomorphism {M Msg Cmd : Type} (prog : Program M Msg Cmd)
    (st : RuntimeState M Msg Cmd) (xs ys : List Msg) :
    drain prog st (xs ++ ys) = drain prog (drain prog st xs) ys := by
  unfold drain
  exact List.foldl_append

/-- **FIFO arrival ordering**: draining `msgs` appends `msgs` in exact arrival order to
    `processedMessages`. -/
theorem drain_preserves_arrival_order {M Msg Cmd : Type} (prog : Program M Msg Cmd)
    (st : RuntimeState M Msg Cmd) (msgs : List Msg) :
    (drain prog st msgs).processedMessages = st.processedMessages ++ msgs := by
  induction msgs generalizing st with
  | nil =>
      simp [drain]
  | cons hd tl ih =>
      simp only [drain, List.foldl_cons] at ih ⊢
      rw [ih (stepOne prog st hd)]
      simp [stepOne, List.append_assoc]

/-- **Command monotonicity (append-only command log)**:
    Draining any sequence of Messages preserves every previously emitted Command prefix
    in exact order and only appends newly emitted Commands. -/
theorem drain_commands_append_only {M Msg Cmd : Type} (prog : Program M Msg Cmd)
    (st : RuntimeState M Msg Cmd) (msgs : List Msg) :
    ∃ added : List Cmd, (drain prog st msgs).emittedCommands = st.emittedCommands ++ added := by
  induction msgs generalizing st with
  | nil =>
      exact ⟨[], by simp [drain]⟩
  | cons hd tl ih =>
      simp only [drain, List.foldl_cons]
      rcases ih (stepOne prog st hd) with ⟨rest, hrest⟩
      refine ⟨(prog.update st.model hd).commands ++ rest, ?_⟩
      simpa [drain, stepOne, List.append_assoc] using hrest

/-- **Model-transition purity (history independence)**:
    The next Model after draining `msgs` depends ONLY on `st.model` and `msgs`,
    never on prior emitted Commands or prior processed Message history. -/
theorem model_transition_purity {M Msg Cmd : Type} (prog : Program M Msg Cmd)
    (st₁ st₂ : RuntimeState M Msg Cmd) (msgs : List Msg)
    (hModel : st₁.model = st₂.model) :
    (drain prog st₁ msgs).model = (drain prog st₂ msgs).model := by
  induction msgs generalizing st₁ st₂ with
  | nil =>
      simpa [drain] using hModel
  | cons hd tl ih =>
      simp only [drain, List.foldl_cons]
      apply ih
      simp [stepOne, hModel]

-- ── `Update.combine` Monoid Laws (`packages/foldkit/src/update/`) ──────────────

/-- An `Update.Step<Model, Message>`: transforms a Model and emits Commands. -/
abbrev UpdateStep (M C : Type) := M → UpdateResult M C

/-- Identity step: leaves Model unchanged and emits no Commands (`{ model }`). -/
def pureStep {M C : Type} : UpdateStep M C := fun m => { model := m, commands := [] }

/-- Sequential composition of two update steps (`Update.combine`):
    passes the first step's Model into the second and concatenates emitted Commands in order. -/
def combineSteps {M C : Type} (first second : UpdateStep M C) : UpdateStep M C :=
  fun m =>
    let r₁ := first m
    let r₂ := second r₁.model
    { model := r₂.model, commands := r₁.commands ++ r₂.commands }

theorem combineSteps_identity_left {M C : Type} (s : UpdateStep M C) (m : M) :
    combineSteps pureStep s m = s m := by
  simp [combineSteps, pureStep]

theorem combineSteps_identity_right {M C : Type} (s : UpdateStep M C) (m : M) :
    combineSteps s pureStep m = s m := by
  simp [combineSteps, pureStep]

theorem combineSteps_assoc {M C : Type} (s₁ s₂ s₃ : UpdateStep M C) (m : M) :
    combineSteps (combineSteps s₁ s₂) s₃ m = combineSteps s₁ (combineSteps s₂ s₃) m := by
  simp [combineSteps, List.append_assoc]

-- ── `Update.foldChild` Submodel Lens Composition ───────────────────────────────

/-- Partial lens into an optional child Submodel (`read` returning `Option`, `write` updating
    parent), matching `Update.foldChild` / `Update.foldChildAt` in `AGENTS.md`. -/
structure ChildLens (P Ch : Type) where
  read : P → Option Ch
  write : P → Ch → P

/-- Lift a child Submodel step into a parent step (`Update.foldChild`).
    When `read parent = none`, the parent Model is unchanged and no Commands are emitted. -/
def foldChildStep {P Ch ChildCmd ParentCmd : Type}
    (lens : ChildLens P Ch)
    (childStep : UpdateStep Ch ChildCmd)
    (liftCmd : ChildCmd → ParentCmd) : UpdateStep P ParentCmd :=
  fun parent =>
    match lens.read parent with
    | none => { model := parent, commands := [] }
    | some child =>
        let res := childStep child
        { model := lens.write parent res.model
          commands := res.commands.map liftCmd }

/-- When `read` returns `none`, `foldChild` leaves the parent Model unchanged and emits `[]`. -/
theorem foldChildStep_none_unchanged {P Ch ChildCmd ParentCmd : Type}
    (lens : ChildLens P Ch) (childStep : UpdateStep Ch ChildCmd)
    (liftCmd : ChildCmd → ParentCmd) (parent : P)
    (hNone : lens.read parent = none) :
    foldChildStep lens childStep liftCmd parent = { model := parent, commands := [] } := by
  simp [foldChildStep, hNone]

/-- When `read` returns `some child` and `lens` satisfies the get-put lens law
    (`read (write p c) = some c`), the lifted step updates the child state faithfully and maps
    every child Command in exact order. -/
theorem foldChildStep_some_faithful {P Ch ChildCmd ParentCmd : Type}
    (lens : ChildLens P Ch)
    (hGetPut : ∀ p c, lens.read (lens.write p c) = some c)
    (childStep : UpdateStep Ch ChildCmd)
    (liftCmd : ChildCmd → ParentCmd)
    (parent : P) (child : Ch) (hSome : lens.read parent = some child) :
    let out := foldChildStep lens childStep liftCmd parent
    lens.read out.model = some (childStep child).model
      ∧ out.commands = (childStep child).commands.map liftCmd := by
  simp [foldChildStep, hSome, hGetPut]

/-- `foldChild` distributes over `Update.combine` for any lawful lens (`get-put` + `put-put`):
    combining two child steps then lifting equals lifting each child step and combining. -/
theorem foldChildStep_combine_homomorphism {P Ch ChildCmd ParentCmd : Type}
    (lens : ChildLens P Ch)
    (hGetPut : ∀ p c, lens.read (lens.write p c) = some c)
    (hPutPut : ∀ p c₁ c₂, lens.write (lens.write p c₁) c₂ = lens.write p c₂)
    (s₁ s₂ : UpdateStep Ch ChildCmd)
    (liftCmd : ChildCmd → ParentCmd)
    (parent : P) :
    foldChildStep lens (combineSteps s₁ s₂) liftCmd parent
      = combineSteps
          (foldChildStep lens s₁ liftCmd)
          (foldChildStep lens s₂ liftCmd)
          parent := by
  cases hRead : lens.read parent with
  | none =>
      simp [foldChildStep, combineSteps, hRead]
  | some child =>
      simp [foldChildStep, combineSteps, hRead, hGetPut, hPutPut, List.map_append]

-- ══════════════════════════════════════════════════════════════════════════════
-- Part 2: Node HTTP Host Handler Readiness Ordering (PR #2 Guard)
-- ══════════════════════════════════════════════════════════════════════════════

/-- Observable Node HTTP host state (`packages/node/src/node.ts:serverLayer`). -/
structure HostState where
  /-- True once `makeHandler` has loaded `foldkit.build.json`, the Fetch bundle, and static files. -/
  handlerReady : Bool := false
  /-- True once `NodeHttpServer.layerServer` has bound and opened the TCP listening port. -/
  portOpen : Bool := false
  /-- True once `HttpServer.serve(handler)` has attached the request listener to the server. -/
  listenerAttached : Bool := false
  /-- Total HTTP requests answered cleanly. -/
  answeredCount : Nat := 0
  /-- Total HTTP requests accepted on an open port without an attached handler (hung/timed out). -/
  stalledCount : Nat := 0
  deriving DecidableEq, Repr

/-- Outcome of an HTTP client attempting to connect and send a request. -/
inductive RequestOutcome where
  | connectionRefused
  | answered
  | stalled
  deriving DecidableEq, Repr

/-- Client request handling semantics matching Node's `http.Server`:
    * Closed port → `connectionRefused` (client retries until listening).
    * Open port with prepared handler and attached listener → `answered`.
    * Open port without prepared handler or attached listener → `stalled` (client hangs!). -/
def classifyRequest (s : HostState) : RequestOutcome :=
  if !s.portOpen then
    .connectionRefused
  else if s.handlerReady && s.listenerAttached then
    .answered
  else
    .stalled

def handleClientRequest (s : HostState) : HostState × RequestOutcome :=
  match classifyRequest s with
  | .connectionRefused => (s, .connectionRefused)
  | .answered => ({ s with answeredCount := s.answeredCount + 1 }, .answered)
  | .stalled => ({ s with stalledCount := s.stalledCount + 1 }, .stalled)

/-- Buggy pre-#2 step: opens the TCP listening socket BEFORE `makeHandler` resolves and attaches
    the request listener (`NodeHttpServer.layer` provided around `Layer.unwrap(makeHandler)`). -/
def openPortBeforeHandler (s : HostState) : HostState :=
  { s with portOpen := true }

/-- Step 1 of fixed #2 `serverLayer`: `makeHandler(options, port)` completes first while the
    listening port is still closed. -/
def prepareHandler (s : HostState) : HostState :=
  { s with handlerReady := true }

/-- Step 2 of fixed #2 `serverLayer`: `HttpServer.serve(handler)` provided with
    `NodeHttpServer.layerServer` opens the listening port ONLY after `handlerReady = true`,
    attaching the prepared listener before accepting connections. -/
def listenWithPreparedHandler (s : HostState) : HostState :=
  if s.handlerReady then
    { s with portOpen := true, listenerAttached := true }
  else
    s

/-- Graceful shutdown (`Fiber.interrupt` closes the HTTP server). -/
def shutdownHost (s : HostState) : HostState :=
  { s with portOpen := false, listenerAttached := false }

/-- **Safety invariant guarding PR #2**:
    Whenever the TCP port is open (the only readiness signal a client has),
    the request handler MUST already be prepared AND attached as the listener. -/
def PortOpenImpliesHandlerReady (s : HostState) : Prop :=
  s.portOpen = true → s.handlerReady = true ∧ s.listenerAttached = true

/-- **Pre-#2 Regression Witness**:
    If the host opens the port before `makeHandler` finishes (`openPortBeforeHandler`), the
    very first client request arriving after `waitForOpenPort` sees an open port and STALLS
    (`RequestOutcome.stalled`, `stalledCount = 1`). -/
theorem buggy_startup_order_regression_witness :
    let s0 : HostState := {}
    let sOpen := openPortBeforeHandler s0
    let (sAfter, outcome) := handleClientRequest sOpen
    sOpen.portOpen = true
      ∧ outcome = RequestOutcome.stalled
      ∧ sAfter.stalledCount = 1
      ∧ ¬PortOpenImpliesHandlerReady sOpen := by
  refine ⟨rfl, rfl, rfl, ?_⟩
  intro h
  have ⟨hReady, _⟩ := h rfl
  contradiction

/-- Safe actions allowed by the fixed #2 `serverLayer` architecture. -/
inductive SafeHostAction where
  | prepareHandler
  | listenWithPreparedHandler
  | clientRequest
  | shutdown
  deriving DecidableEq, Repr

def applySafeAction (s : HostState) (a : SafeHostAction) : HostState :=
  match a with
  | .prepareHandler => prepareHandler s
  | .listenWithPreparedHandler => listenWithPreparedHandler s
  | .clientRequest => (handleClientRequest s).1
  | .shutdown => shutdownHost s

def runSafeTrace (s : HostState) (actions : List SafeHostAction) : HostState :=
  actions.foldl applySafeAction s

theorem readiness_invariant_init : PortOpenImpliesHandlerReady {} := by
  intro h; cases h

theorem readiness_invariant_prepareHandler (s : HostState)
    (hInv : PortOpenImpliesHandlerReady s) :
    PortOpenImpliesHandlerReady (prepareHandler s) := by
  intro hOpen
  have ⟨_, hAtt⟩ := hInv hOpen
  exact ⟨rfl, hAtt⟩

theorem readiness_invariant_listenWithPreparedHandler (s : HostState)
    (hInv : PortOpenImpliesHandlerReady s) :
    PortOpenImpliesHandlerReady (listenWithPreparedHandler s) := by
  unfold listenWithPreparedHandler
  cases hReady : s.handlerReady with
  | false =>
      simpa using hInv
  | true =>
      intro _
      simp

theorem readiness_invariant_clientRequest (s : HostState)
    (hInv : PortOpenImpliesHandlerReady s) :
    PortOpenImpliesHandlerReady (handleClientRequest s).1 := by
  unfold handleClientRequest classifyRequest
  cases hOpen : s.portOpen with
  | false =>
      simpa [hOpen] using hInv
  | true =>
      have ⟨hReady, hAtt⟩ := hInv hOpen
      simp [hReady, hAtt, PortOpenImpliesHandlerReady]

theorem readiness_invariant_shutdown (s : HostState) :
    PortOpenImpliesHandlerReady (shutdownHost s) := by
  intro h; simp [shutdownHost] at h

/-- **Main Safety Theorem (First Request Never Stalls)**:
    Under `PortOpenImpliesHandlerReady`, whenever the listening port is open, an incoming
    HTTP request ALWAYS receives `RequestOutcome.answered` (never `.stalled`), increments
    `answeredCount`, and leaves `stalledCount` unchanged. -/
theorem first_request_on_open_port_never_stalls (s : HostState)
    (hInv : PortOpenImpliesHandlerReady s)
    (hOpen : s.portOpen = true) :
    let (s', outcome) := handleClientRequest s
    outcome = RequestOutcome.answered
      ∧ s'.answeredCount = s.answeredCount + 1
      ∧ s'.stalledCount = s.stalledCount := by
  have ⟨hReady, hAtt⟩ := hInv hOpen
  simp [handleClientRequest, classifyRequest, hOpen, hReady, hAtt]

/-- **Inductive Zero-Stall Trace Theorem**:
    Starting from a stopped host (`{}`), EVERY arbitrary interleaving of `prepareHandler`,
    `listenWithPreparedHandler`, `clientRequest`, and `shutdown` preserves
    `PortOpenImpliesHandlerReady` AND guarantees `stalledCount = 0` at every reachable state! -/
theorem safe_trace_zero_stalls (actions : List SafeHostAction) :
    let final := runSafeTrace {} actions
    PortOpenImpliesHandlerReady final ∧ final.stalledCount = 0 := by
  suffices ∀ (s : HostState),
      PortOpenImpliesHandlerReady s → s.stalledCount = 0 →
      PortOpenImpliesHandlerReady (runSafeTrace s actions)
        ∧ (runSafeTrace s actions).stalledCount = 0 by
    exact this {} readiness_invariant_init rfl
  induction actions with
  | nil =>
      intro s hInv hZero
      exact ⟨hInv, hZero⟩
  | cons a rest ih =>
      intro s hInv hZero
      simp only [runSafeTrace, List.foldl_cons]
      apply ih
      · cases a with
        | prepareHandler => exact readiness_invariant_prepareHandler s hInv
        | listenWithPreparedHandler => exact readiness_invariant_listenWithPreparedHandler s hInv
        | clientRequest => exact readiness_invariant_clientRequest s hInv
        | shutdown => exact readiness_invariant_shutdown s
      · cases a with
        | prepareHandler => exact hZero
        | listenWithPreparedHandler =>
            unfold applySafeAction listenWithPreparedHandler
            cases s.handlerReady <;> simpa using hZero
        | clientRequest =>
            unfold applySafeAction handleClientRequest classifyRequest
            cases hOpen : s.portOpen with
            | false => simpa [hOpen] using hZero
            | true =>
                have ⟨hReady, hAtt⟩ := hInv hOpen
                simpa [hOpen, hReady, hAtt] using hZero
        | shutdown => exact hZero

/-- **Liveness Theorem (Fixed Startup Sequence Reaches Ready & Answers First Request)**:
    Executing the fixed #2 startup (`prepareHandler` → `listenWithPreparedHandler`) from `{}`
    opens the port, answers the first client request immediately, and has `stalledCount = 0`. -/
theorem fixed_startup_answers_first_request :
    let sReady := runSafeTrace {} [.prepareHandler, .listenWithPreparedHandler]
    let (sAfter, outcome) := handleClientRequest sReady
    sReady.portOpen = true
      ∧ outcome = RequestOutcome.answered
      ∧ sAfter.answeredCount = 1
      ∧ sAfter.stalledCount = 0 := by
  decide

end Foldkit.Formal
