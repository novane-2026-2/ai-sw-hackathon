// Select one controller before registering Electron IPC or starting any service.
if (process.argv.includes('--workspace') || process.argv.includes('--ghost-test') || process.env.GHOST_SMOKE === '1') {
  require('./main.js')
} else {
  require('./main/main.js')
}
