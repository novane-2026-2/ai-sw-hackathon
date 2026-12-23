/** 터미널에 따라 작업 폴더가 `c:\` 로 시작하지만 Chromium 은 `file:///C:/` 로 알려 준다. 드라이브 문자만 맞춘다. */
export function sameDrive(url: string): string {
  return url.replace(/^file:\/\/\/[a-z]:/, (m) => m.slice(0, -2) + m.slice(-2).toUpperCase())
}
