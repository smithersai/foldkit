import { Flow } from "@smthrs/flow"
import { Node } from "@smthrs/plan"
import { CiJob } from "@smthrs/sandbox"
import { Schema } from "effect"

const promptCheck = CiJob.make("gardening-prompt", {
  steps: [
    {
      name: "verify-prompt",
      run: "test -s .smithers/prompts/gardening.md && head -n 5 .smithers/prompts/gardening.md",
    },
    {
      name: "verify-factory-and-home-json",
      run: "python3 -B -c 'import json, os; f=json.load(open(\".smithers/factory.json\")); h=json.load(open(\".smithers/home.json\")); assert f.get(\"apiVersion\")==1 and isinstance(f.get(\"on\"), list) and \"github\" in f and isinstance(h, dict); assert all(os.path.exists(fl[\"path\"]) for fl in f.get(\"flows\", []))'",
    },
  ],
})

const foldkitChecks = CiJob.make("foldkit-build-and-tests", {
  steps: [
    {
      name: "install",
      run: "pnpm install --frozen-lockfile --ignore-scripts",
      timeoutSeconds: 300,
    },
    {
      name: "build-foldkit",
      run: "pnpm --filter foldkit build",
      timeoutSeconds: 300,
    },
    {
      name: "test-foldkit-node",
      run: "pnpm --filter @foldkit/node typecheck && pnpm --filter @foldkit/node test",
      timeoutSeconds: 300,
    },
    {
      name: "test-foldkit-update-routing",
      run: "pnpm --filter foldkit exec vitest run src/runtime/messageProcessing.test.ts src/route/parser.test.ts",
      timeoutSeconds: 300,
    },
  ],
})

export default Flow.make("gardening", {
  description: "Daily smithersai/foldkit gardening: prompt & manifest parity, foldkit build, @foldkit/node typecheck/tests, and update/routing tests.",
  capabilities: ["sandbox:job"],
  modelInvocable: true,
  payload: {
    run: Schema.String,
    repo: Schema.String,
    sha: Schema.String,
    ref: Schema.String,
    event: Schema.String,
  },
  success: Schema.Struct({
    promptCheck: CiJob.Result,
    foldkitChecks: CiJob.Result,
  }),
  body: (run) =>
    Node.all({
      promptCheck: promptCheck.call(run),
      foldkitChecks: foldkitChecks.call(run),
    }),
})
