// dev 실행 한 번으로 유령 화면까지 띄운다: ui(pet) 빌드 → desktop 빌드 → electron 실행.
//   node scripts/dev.mjs            개발용(실서버 연결, 개발 옵션 허용)
//   node scripts/dev.mjs --real     실사용(실제 도우미 + 실제 서버·엔진)
//   node scripts/dev.mjs --demo     가짜 분석기
// 서버 폴더(server/ 와 engine/ 이 있는 곳)는 GHOST_SERVER_ROOT 로 정한다.
import { spawn, spawnSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const desktopRoot = path.dirname(path.dirname(fileURLToPath(import.meta.url)))
const repoRoot = path.dirname(desktopRoot)
const uiRoot = path.join(repoRoot, 'ui')
const flags = process.argv.slice(2)

const buildEnv = Object.fromEntries(Object.entries(process.env).filter(([key]) =>
  !/^(GHOST_|OPENAI_|ELECTRON_RUN_AS_NODE|GEMINI_API_KEY|GOOGLE_API_KEY)/i.test(key)))

const npm = process.platform === 'win32' ? 'npm.cmd' : 'npm'
function run(cmd, args, opts, label) {
  const r = spawnSync(cmd, args, { stdio: 'inherit', env: buildEnv, ...opts })
  if (r.error || r.status !== 0) {
    console.error(`[dev] 실패: ${label}${r.error ? ' (' + r.error.message + ')' : ''}`)
    process.exit(1)
  }
}

// 1) Always use ui/pet.html for UIA. A missing build must not start the old test box.
if (!existsSync(path.join(uiRoot, 'node_modules'))) {
  console.error('먼저 저장소 루트에서 npm --prefix ui ci 를 실행해 주세요.')
  process.exit(1)
}
run(npm, ['run', 'build'], { cwd: uiRoot, shell: process.platform === 'win32' }, 'ui 유령 화면 빌드(vite)')

// 2) desktop 빌드(main·preload·renderer·UIA 도우미)
run(process.execPath, [path.join(desktopRoot, 'scripts', 'build.mjs')], { cwd: desktopRoot }, 'desktop 빌드')

// 3) electron 실행
const electronCli = path.join(desktopRoot, 'node_modules', 'electron', 'cli.js')
const child = spawn(process.execPath, [electronCli, '.', ...flags], {
  cwd: desktopRoot, stdio: 'inherit', env: flags.includes('--demo') ? buildEnv : process.env
})
child.on('exit', (code) => process.exit(code ?? 0))
