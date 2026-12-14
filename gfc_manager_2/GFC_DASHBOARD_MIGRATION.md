# GFC Manager 2.0 — 기존 GFC 대시보드 이식 인벤토리

기준일: 2026-12-15  
대상 브랜치: `feature/gfc-manager-2.0`  
상태: SOURCE-AUDIT / 구현 전 기준선

## 보호 범위

- 이 문서는 기존 GFC 원본을 읽어 조사한 결과이며 루트 `app.js`, `index.html` 및 운영 API/DB를 수정하지 않는다.
- 이식 코드는 `gfc_manager_2/` 아래에만 추가한다.
- 기존 GFC 계산 결과와 동일한 입력으로 비교하기 전까지 계산 로직 변경을 완료로 간주하지 않는다.

## 원본 대시보드 화면 구성 확인

원본 `index.html`의 메인 컨테이너에서 다음 순서와 요소를 확인했다.

1. 위촉 연월 선택: `#planner-join-date`, `#planner-tenure-badge`
2. Club 등급 선택/추정: `#select-club-tier`, `#club-tier-estimate`, `#btn-apply-club-estimate`
3. KPI 4종:
   - 계약 수 및 진성/자기 구분: `#kpi-total-count`, `#kpi-contract-breakdown`
   - 당월 총 수수료+프로모션+보너스: `#kpi-real-income`
   - 당월 자기계약 보험료 지출: `#kpi-self-expense`
   - 당월 최종 실수령 순손익: `#kpi-net-profit`
4. 현금흐름 차트:
   - 전체/자기계약 전용 전환: `#tab-all-flow`, `#tab-self-flow`
   - 12/24/36개월 기간: `#chart-range`
   - Chart.js canvas: `#cashflowChart`
5. 자기계약 안전선 분석 및 16회차 해지 손익 분석
6. 월별 상세 수입/지출/순손익 모달 진입점: `app.openDetailModal('income'|'expense'|'net')`

따라서 현재 GFC2 고객/계약 테이블을 메인 대시보드로 유지하지 않는다. 위 대시보드가 기본 진입 화면이고 고객·계약 테이블은 각각 별도 업무 메뉴로 이동한다.

## 원본 계산 엔진에서 확인한 규칙/기능

원본 `app.js`의 `GfcAdvancedEngine`에서 확인한 항목:

- 위촉 차월 계산 및 계약 등록 시점의 신인/시니어 수수료 체계 구분
- Club 등급별 TP 기준액 및 성과보너스율
- 정착수수료(1~11차월), 신인성과보너스(1~24차월), 신인 유지보너스
- 신계약수수료 및 계약관리 보너스 회차별 지급률
- 계약 유지/해지/실효 상태에 따른 지급 중단 및 환수
- 프로모션 지급 시점(대상 회차 납입 후 익월 지급)
- 건강상해 보너스, 신인 지원금 등 서로 다른 환수율표
- 16회차 해지 손익 계산 및 TP 문턱/Club 등급 변화 분석
- 계약별 월간 지급 스케줄과 기간별 현금흐름 집계

주의: 일부 보너스의 계약별 귀속 배분 방식은 원본 주석에서도 규정 문구에 명시되지 않은 추정 구현이라고 밝히고 있다. 해당 규칙은 임의로 단순화하지 않고 원본 결과를 기준으로 검증 대상으로 남긴다.

## GFC2 연결 구조

현재 GFC2에는 다음이 존재한다.

- CRM API/DB: `GFC2_DATABASE_URL`
- 기존 GFC 인증의 제한된 읽기 전용 연결: `GFC2_AUTH_DATABASE_URL`
- 기존 GFC 계약 원본 읽기 전용 연결: `GFC2_GFC_DATABASE_URL`
- `GET /api/contracts`: 로그인 사용자의 기존 계약 allowlist 조회
- 정적 앱: `gfc_manager_2/backend/static/`

현재 계약 API 응답 필드는 원본 계약 엔진의 camelCase 모델과 다르다. 대시보드 이식 시 명시적 어댑터에서 날짜, 숫자, 상태, 프로모션을 정규화해야 한다. 원본 DB 쓰기 권한을 추가하지 않는다.

## 구현 작업 단위

### Dashboard shell
- GFC2의 기본 진입 화면을 수지관리 대시보드로 변경
- 원본 KPI/차트/안전선/16회차 분석의 정보 구조 유지
- 고객관리/계약관리 메뉴는 별도 라우트 또는 뷰로 분리

### Calculation module
- 원본 `GfcAdvancedEngine`의 순수 계산 로직을 GFC2 전용 모듈로 이식
- 원본 `app.js`의 인증, 저장소, DOM 이벤트, 모달 코드와 계산 코드를 혼합 복사하지 않음
- 계산 엔진에 대한 고정 입력 fixture와 기대 출력 fixture를 확보
- 기존 GFC와 GFC2의 동일 입력 계산 결과를 비교

### Data adapter
- `GET /api/contracts` 응답을 계산 엔진 모델로 변환
- 사용자별 위촉일/Club 설정은 GFC2 설정 저장소에 분리 저장
- 계약자/피보험자/납부자 관계를 고객명 문자열만으로 자동 연결하지 않음

## 완료 판정

- [ ] 원본 대시보드의 주요 화면 요소와 정보 순서 복원
- [ ] KPI 및 그래프의 입력/출력 정의 추적
- [ ] 원본 계산 엔진 순수 함수 이식 및 구문 검사
- [ ] 동일 데이터의 원본/GFC2 계산 결과 일치
- [ ] 월별 상세 및 16회차 분석 결과 일치
- [ ] CRM/계약 업무 메뉴와 대시보드 분리
- [ ] 기존 운영 앱/DB 변경 없음 확인


## 구현 현황 업데이트 (2026-12-15)

- [LOCAL] `backend/static/js/financial-engine.js`에 원본 `GfcAdvancedEngine` 추출.
- [LOCAL] GFC2 기본 대시보드에 KPI, 12/24/36개월 현금흐름, 전체/자기계약 전환, 안전선, 16회차 손익 테이블 연결.
- [LOCAL] 기존 계약 API 모델을 원본 계산 엔진의 camelCase 입력 모델로 변환.
- [LOCAL] 위촉 연월/Club 등급 저장 및 복원.
- [PASS] 7개 baseline 계산 fixture 실행 통과 (V8): 위촉차월, 정착수수료, 신인성과보너스, 수수료율, 월간 수수료 지급시점, 자기계약 보험료, 집계 현금흐름.
- [OPEN] 원본 운영 앱과 동일 실데이터 비교는 아직 실행하지 않았음.
- [OPEN] 월별 상세 수입/지출 모달과 원본 대시보드의 세부 시각 구성은 아직 완전 복원되지 않음.
- [OPEN] 원본 계산 엔진 주석에 명시된 추정 배분 규칙은 규정/실제 지급 내역과 별도 확인 필요.
