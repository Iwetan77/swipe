import { renameSync, writeFileSync } from 'node:fs'

/** Replace a file in one step, so another script reading it at that moment never sees half of it. */
export function writeWhole(file: string, text: string) {
  const draft = `${file}.${process.pid}.tmp`
  writeFileSync(draft, text)
  renameSync(draft, file)
}
