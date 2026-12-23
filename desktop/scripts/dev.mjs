// dev 실행 한 번으로 유령 화면까지 띄운다: ui(pet) 빌드 → desktop 빌드 → electron 실행.
//   node scripts/dev.mjs            개발용(실서버 연결, 개발 옵션 허용)
//   node scripts/dev.mjs --real     실사용(실제 도우미 + 실제 서버·엔진)
//   node scripts/dev.mjs --demo     가짜 분석기
// 서버 폴더(server/ 와 engine/ 이 있는 곳)는 GHOST_SERVER_ROOT 로 정한다.
// 지정돼 있지 않으면 통합 체크아웃(C:\dev\ghost-int)을 기본으로 쓴다.
import { spawn, spawnSync } from 'node:child_process'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const desktopRoot = path.dirname(path.dirname(fileURLToPath(import.meta.url)))
const repoRoot = path.dirname(desktopRoot)
const uiRoot = path.join(repoRoot, 'ui')
const flags = process.argv.slice(2)

if (!process.env.GHOST_SERVER_ROOT) process.env.GHOST_SERVER_ROOT = 'C:\\dev\\ghost-int'

const npm = process.platform === 'win32' ? 'npm.cmd' : 'npm'
function run(cmd, args, opts, label) {
  const r = spawnSync(cmd, args, { stdio: 'inherit', ...opts })
  if (r.error || r.status !== 0) {
    console.error(`[dev] 실패: ${label}${r.error ? ' (' + r.error.message + ')' : ''}`)
    process.exit(1)
  }
}

// 1) 유령 화면(ui/pet.html) 빌드 → ui/dist. 아직 설치 전이면 건너뛰고 네모 창으로 뜬다.
if (existsSync(path.join(uiRoot, 'node_modules'))) {
  // Windows 에서 Node 는 shell 없이 npm.cmd 를 실행하지 못한다(EINVAL). shell:true 로 돌린다.
  run(npm, ['run', 'build'], { cwd: uiRoot, shell: true }, 'ui 유령 화면 빌드(vite)')
  // Electron 은 file:// 로 연다. Vite 가 넣는 crossorigin 은 file:// 에서 모듈을 막을 수 있어 지운다.
  const petOut = path.join(uiRoot, 'dist', 'pet.html')
  if (existsSync(petOut)) writeFileSync(petOut, readFileSync(petOut, 'utf8').replaceAll(' crossorigin', ''))
} else {
  console.warn('[dev] ui/node_modules 가 없어 유령 화면을 건너뜁니다. `npm --prefix ui install` 후 다시 실행하면 유령이 뜹니다. (지금은 네모 창)')
}

// 2) desktop 빌드(main·preload·renderer·UIA 도우미)
run(process.execPath, [path.join(desktopRoot, 'scripts', 'build.mjs')], { cwd: desktopRoot }, 'desktop 빌드')

// 3) electron 실행
const electronCli = path.join(desktopRoot, 'node_modules', 'electron', 'cli.js')
const child = spawn(process.execPath, [electronCli, '.', ...flags], { cwd: desktopRoot, stdio: 'inherit', env: process.env })
child.on('exit', (code) => process.exit(code ?? 0))
