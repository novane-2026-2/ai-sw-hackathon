// desktop 빌드: TypeScript(main·preload·renderer) → dist, 화면 자원 복사, Windows 에서는 UIA 도우미 빌드.
import { spawnSync } from 'node:child_process'
import { cpSync, mkdirSync, rmSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)))
const tsc = path.join(root, 'node_modules', 'typescript', 'bin', 'tsc')
const skipHelper = process.argv.includes('--skip-helper')

function run(cmd, args, label) {
  const r = spawnSync(cmd, args, { cwd: root, stdio: 'inherit' })
  if (r.error || r.status !== 0) {
    console.error(`[build] 실패: ${label}${r.error ? ' (' + r.error.message + ')' : ''}`)
    process.exit(1)
  }
}

rmSync(path.join(root, 'dist'), { recursive: true, force: true })
run(process.execPath, [tsc, '-p', 'tsconfig.json'], 'tsc main/preload/test')
run(process.execPath, [tsc, '-p', 'tsconfig.renderer.json'], 'tsc renderer')
const out = path.join(root, 'dist', 'ui', 'renderer')
mkdirSync(out, { recursive: true })
for (const f of ['overlay.html', 'overlay.css']) cpSync(path.join(root, 'src', 'renderer', f), path.join(out, f))

if (process.platform === 'win32' && !skipHelper) {
  run('dotnet', ['build', path.join(root, 'uia-helper'), '-c', 'Release', '-nologo', '-v', 'q'], 'UIA 도우미(dotnet build)')
} else {
  console.log('[build] UIA 도우미 빌드 생략(Windows 전용 또는 --skip-helper)')
}
console.log('[build] 완료')
