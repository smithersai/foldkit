import { readFileSync, writeFileSync } from 'node:fs'

const version = '0.0.15'
const source =
  'https://raw.githubusercontent.com/smithersai/vibelang/21ea99419129c76bb219dac6757f6efee3bca6cb/docs/tools/lint-code-assignments.json'
const input = process.argv[2]
const response = input ? undefined : await fetch(source)
if (response && !response.ok) {
  throw new Error(
    'Cannot read the pinned VibeLang lint catalog: ' + response.status,
  )
}
const rules = input
  ? JSON.parse(readFileSync(input, 'utf8'))
  : await response.json()
writeFileSync(
  new URL('../.vibelang/effect-lint-codes.json', import.meta.url),
  JSON.stringify({ version, source, rules }, null, 2) + '\n',
)
