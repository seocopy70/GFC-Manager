# GFC2 CSS / JavaScript 영역별 구조 정리

- 기준 브랜치: `feature/gfc2-account-and-nav`
- 기준 커밋: `4bf83254867a709addbbcd5b6ba8cb31c53eca17`
- 상태: 구조 분리 및 정적 회귀 테스트 보강 완료 / 브라우저 계산 스타일 검증은 별도
- 원칙: 기존 CSS 규칙의 선언 순서와 내용은 유지하고 파일 경계만 분리한다.

## 확인한 근본 원인

기존 `styles.css` 한 파일에 877줄, 약 74KB의 규칙이 누적되어 있었다. 정적 분석 기준 약 903개 규칙, 32개 미디어쿼리, 36개의 `!important`가 있고, 여러 선택자가 반복 정의된다. 예를 들어 `.content-card` 11회, `.main` 10회, `.topbar` 9회, `.contract-edit-modal[open]` 7회다.

반복 규칙은 반응형·상태별 override 때문에 일부 의도적일 수 있다. 따라서 같은 선택자라는 이유만으로 합치거나 선언을 제거하면 cascade 결과가 달라질 수 있다. 이번 분리는 **원본 선언을 재작성하지 않고 기존 순서를 그대로 보존하는 방식**으로 수행한다.

## 영역별 파일 구조

1. `00-foundation-dashboard.css` — 기본 레이아웃, 내비게이션, 대시보드
2. `10-dialogs-and-contract-editor.css` — 공통 모달, 고객 입력, 계약 편집
3. `20-customer-list.css` — 고객 목록과 목록 조작
4. `30-contract-list.css` — 계약 목록, 상태 표현, 목록 상호작용
5. `40-workspace-responsive.css` — 공통 워크스페이스와 모달 반응형 레이아웃
6. `50-row-limit-and-semantics.css` — 행 수 제한, 스크롤, 의미별 강조

`styles.css`는 진입점으로 남겨 두고 6개 모듈을 기존 선언 순서대로 import한다. import 순서는 cascade에 영향을 주므로 알파벳순 재정렬을 금지한다.

## JavaScript / CSS 책임 분리

- CSS가 `overflow-x/y`, display, flex/grid, breakpoint 등 레이아웃 정책을 소유한다.
- JavaScript는 목록 데이터에 따라 필요한 경우에만 `max-height`를 계산한다.
- `resetRowLimit()`로 고객·계약 데스크톱/모바일 목록의 동적 높이 초기화를 한 곳으로 모았다.
- `applyRowLimit()`는 실제 행 수가 설정값을 초과할 때만 높이를 제한한다. 남은 행은 CSS의 세로 스크롤 정책에 따라 접근한다.
- 열 너비 조절과 대시보드 진행 막대처럼 데이터/사용자 입력에 따라 값이 달라지는 inline style은 유지한다.

## 검증

- 회귀 테스트는 진입점의 import 목록을 읽어 실제 모듈 파일들을 원래 순서대로 결합한 뒤 기존 화면 회귀 검사를 수행한다.
- 모듈 파일 누락, 중복 import, import 순서 변경을 검사한다.
- CSS 문자열 테스트는 선언이 이동한 뒤에도 전체 결합 CSS를 대상으로 실행한다.
- CI PASS는 해당 커밋의 GitHub Actions 결과를 확인한 경우에만 기록한다.
- 실제 브라우저의 computed style, PC/모바일 화면 동작은 별도 브라우저 검증 전까지 OPEN이다.

## 남은 정리 원칙

이 단계에서는 의도된 override 가능성이 있는 반복 선택자를 자동 병합하지 않는다. 다음 시각 회귀 검증에서 실제 computed style과 사용되지 않는 규칙을 확인한 뒤, 고객 목록 → 계약 목록 → 모달 → 대시보드 순서로 선언 통합을 진행한다. 확인되지 않은 시각적 동일성을 주장하지 않는다.

## CI execution note

The stylesheet regression test now resolves the six ordered imports from the entry point and reads each module before running the pre-existing assertions. This keeps test coverage aligned with the browser's stylesheet loading order.


## 후속 복구 — 2026-12-17

- 실제 배포 후 고객 데이터 API와 DOM 렌더링은 정상(고객 행 30개)인데 화면 표시가 깨지는 현상이 확인되었다.
- CSS 6개 파일은 각각 HTTP 200이었으나, 분리 구조는 기존 단일 CSS 대비 import 로딩/캐시/경계 관리 복잡성을 추가했고 브라우저 시각 검증도 거치지 않았다.
- 원인 확인 전 사용자에게 추가 DevTools 측정을 반복 요청하지 않고, 가장 보수적인 복구로 6개 모듈을 원래 순서대로 단일 `styles.css`에 다시 결합했다. CSS 블록 균형도 확인했다.
- `index.html`의 CSS와 앱 JS는 `/gfc2/assets/...` 절대경로로 고정하고 버전 쿼리를 붙여 북마크 직접 진입 시 상대경로 및 구 캐시 의존성을 줄였다. `<base href="/gfc2/">`는 앱 내부 상대 API 요청과 라우팅 호환을 위해 유지한다.
- 회귀 테스트는 import 모듈을 조합하던 방식에서 실제 배포 진입점인 단일 `styles.css`를 직접 검사하도록 변경했다.
- 이 조치는 화면 정상화를 위한 구조 복구이며, 브라우저 실화면 검증은 배포 후 수행해야 한다. CSS 선언을 병합/재작성하지 않았고 모듈 파일은 삭제하지 않았다.
