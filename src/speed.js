/* 30초 스피드 판정 규칙 (2026-12-11 2차)
   판정은 실제 경과 시간(ms) 한 번으로만 하고, 화면에 쓰는 'N초'는 따로 만든다.
   둘을 한 파일에 두어 결과 화면·공유 텍스트·결과 이미지가 같은 규칙을 쓰게 한다. */

export const SPEED_LIMIT_MS = 30000;
export const SPEED_LIMIT_SEC = SPEED_LIMIT_MS / 1000;

/* 29,999ms · 30,000ms → 스피드, 30,001ms → 아님. 0ms(시간을 못 잰 경우)도 아님. */
export function isSpeedRun(ms) {
  const value = Number(ms);
  return Number.isFinite(value) && value > 0 && value <= SPEED_LIMIT_MS;
}

/* 표시용 초. 스피드는 내림(1~30초), 스피드가 아니면 올림(31초~)이라
   화면의 'N초'와 ⚡ 배지가 서로 어긋나지 않는다. */
export function displaySeconds(ms, speed) {
  const value = Number(ms);
  if (!Number.isFinite(value) || value <= 0) return 0;
  return speed
    ? Math.min(SPEED_LIMIT_SEC, Math.max(1, Math.floor(value / 1000)))
    : Math.max(SPEED_LIMIT_SEC + 1, Math.ceil(value / 1000));
}
