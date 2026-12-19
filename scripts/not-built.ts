/**
 * Placeholder for a gate whose feature isn't built yet. It fails on purpose, so a gate can never
 * pass before the code behind it exists.
 */
const name = process.argv[2] ?? 'this gate'
console.error(`${name}: not built yet`)
process.exit(1)
