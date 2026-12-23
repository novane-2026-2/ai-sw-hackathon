// desktop 빌드: TypeScript(main·preload) → dist, pet·handoff 화면 자원 확인, Windows 에서는 UIA 도우미 빌드.
import { spawnSync } from 'node:child_process'
import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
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
// Vite's module links use CORS by default. Electron loads local pages over file:.
for (const page of ['index.html', 'pet.html', 'setup.html']) {
  const file = path.join(root, '..', 'ui', 'dist', page)
  if (existsSync(file)) writeFileSync(file, readFileSync(file, 'utf8').replaceAll(' crossorigin', ''))
}

if (process.platform === 'win32' && !skipHelper) {
  run('dotnet', ['build', path.join(root, 'uia-helper'), '-c', 'Release', '-nologo', '-v', 'q'], 'UIA 도우미(dotnet build)')
} else {
  console.log('[build] UIA 도우미 빌드 생략(Windows 전용 또는 --skip-helper)')
}
console.log('[build] 완료')
