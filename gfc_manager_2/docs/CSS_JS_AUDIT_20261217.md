# GFC2 CSS / JavaScript 구조 진단 및 1차 정리

- 기준 브랜치: `feature/gfc2-account-and-nav`
- 기준 커밋: `d0587423a6a80207d4b8c959c97102f4de556079`
- 작업일: 2026-12-17
- 범위: `gfc_manager_2/backend/static/styles.css`, `app.js`, UI 회귀 테스트
- 상태: 1차 정리 완료 / 전체 CSS 중복 통합은 후속 작업(OPEN)

## 진단 결과

현재 정적 자산은 CSS 약 74KB, JavaScript 약 75KB다. CSS는 약 903개 규칙과 32개 미디어쿼리로 구성되어 있고, `!important`가 36회 사용된다. 동일 선택자 규칙이 여러 위치에 반복된다.

대표 중복 선택자:
- `.content-card`: 11회
- `.main`: 10회
- `.topbar`: 9회
- `.user-area`: 7회
- `.section-head`: 7회
- `.dashboard-kpis`: 7회
- `.contract-edit-modal[open]`: 7회
- `.section-head p`: 6회
- `.consultation`: 6회
- `.dashboard-kpi`: 6회

이는 단순 문법 오류가 아니라 화면을 수정할 때 기존 선언을 정리하지 않고 뒤쪽에 덮어쓰기 규칙을 추가해 온 누적형 스타일시트 구조다. 동일 선택자의 중복만으로 오류가 확정되는 것은 아니지만, PC/모바일 미디어쿼리와 결합하면 최종 적용값을 추적하기 어려워진다.

## 확인된 실제 충돌: 목록 세로 스크롤의 이중 소유권

고객·계약 데스크톱 목록 래퍼는 CSS에서 `overflow-y:hidden`으로 선언되어 있었지만, JavaScript의 `applyRowLimit()`가 같은 요소에 `style.overflowY="auto"`를 직접 지정했다. 즉, 스크롤 정책이 CSS와 JS 양쪽에 중복 정의되어 있었고, CSS 회귀 테스트는 CSS 선언 자체를 검사하기 때문에 불일치가 발생했다.

### 1차 수정

1. 데스크톱 고객·계약 목록 래퍼의 CSS를 `overflow-x:auto; overflow-y:auto`로 통일했다.
2. JavaScript는 선택된 행 수를 넘을 때만 높이(`maxHeight`)를 계산한다.
3. 스크롤 정책(`overflow`)은 CSS가 전담하도록 JS의 `style.overflowY` 변경을 제거했다.
4. 실제 행 수가 선택한 표시 수 이하이면 `maxHeight`를 지정하지 않아 불필요한 내부 스크롤 영역을 만들지 않도록 했다.
5. 컨테이너가 없을 때 안전하게 종료하도록 방어 코드를 추가했다.
6. 회귀 테스트에 CSS/JS 책임 분리와 행 수 이하일 때 높이 제한을 하지 않는 조건을 추가했다.

## 역할 분리 원칙

- CSS: overflow, display, flex/grid, breakpoint, 색상·타이포그래피 등 표현과 레이아웃 정책
- JavaScript: 데이터 렌더링, 실제 표시 행 측정, 필요한 경우의 동적 max-height, 사용자별 열 너비 등 데이터에 종속된 값
- 같은 속성의 기본 정책을 CSS와 JS가 동시에 소유하지 않는다. 예외적으로 JS가 동적 값을 지정할 때는 그 속성의 동적 소유권을 테스트로 고정한다.

## 후속 정리 계획 (OPEN)

이 커밋은 전체 스타일을 일괄 재작성하지 않는다. 현재 CSS에는 반복 선택자와 순서 의존 선언이 많아, 자동 병합은 미디어쿼리·특이성·중간 규칙의 cascade 결과를 바꿀 위험이 있다.

다음 단계는 브라우저 계산 스타일을 기준으로 영역별로 진행한다.
1. 고객/계약 목록과 툴바
2. 고객 상세·등록 모달
3. 계약 상세·수정 모달
4. 대시보드
5. 공통 반응형 규칙

각 영역에서 중복 선언을 통합한 뒤 PC/모바일 회귀 검증을 수행한다. 기존 화면 디자인과 기능을 보존하며, 검증되지 않은 시각적 동일성을 주장하지 않는다.
