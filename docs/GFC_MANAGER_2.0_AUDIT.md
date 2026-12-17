# GFC Manager 2.0 — 초기 코드 감사

- 기준일: 2026-12-14 (KST)
- 상태: 초기 정적 코드 감사 / 운영 DB 직접 조회 미수행
- 주 개발 레포: `seocopy70/GFC-Manager`
- 개발 브랜치: `feature/gfc-manager-2.0`
- 참고 레포: `seocopy70/mydb`

## 1. GitHub 기준 상태

| 항목 | 확인 결과 | 상태 |
|---|---|---|
| GFC-Manager 기본 브랜치 | `main` | PASS |
| GFC-Manager main 기준 커밋 | `6597ad330d090fa68aede8a61edca90b79f5a41d` | PASS |
| 개발 브랜치 | `feature/gfc-manager-2.0`를 main에서 생성 | PASS |
| mydb 기본 브랜치 | `main` | PASS |
| mydb main 기준 커밋 | `aac7cf7ee912966bb73206bb0cff0fc785f03b27` | PASS |
| 운영 서버 / 운영 DB 직접 조회 | 이 감사에서는 수행하지 않음 | OPEN |

## 2. 인증 구조 감사

### GFC-Manager

정적 코드에서 확인한 내용:

- Flask API의 `public.app_users` + `public.app_sessions` 기반 이메일/아이디·비밀번호 로그인.
- 비밀번호는 bcrypt 검증.
- 브라우저에는 HttpOnly 세션 쿠키(`gfc_session` 기본값)를 발급하고 DB에는 토큰 해시를 저장.
- 변경 요청은 Origin 및 CSRF 토큰 검사를 거침.
- `current_user()`가 세션에서 사용자 ID, username, email을 조회.
- 계약 목록/등록/수정/삭제는 `user_id = g.user["id"]` 조건을 사용.
- 프로필은 `profiles.id = g.user["id"]`로 분리.
- 관리자 API는 이메일 기반 ADMIN_EMAIL 검사.

판정: **GFC 계약 데이터는 코드 수준에서 사용자별 필터링이 구현되어 있음(PASS-STATIC).** 다만 실제 운영 DB의 모든 계약에 유효한 사용자 ID가 들어 있는지, FK/권한/RLS 등 DB 방어선이 있는지는 별도 확인 필요(OPEN).

주의:
- 관리자 계정은 별도 관리자 API로 계정 목록과 계약 건수를 볼 수 있음. 이는 계정 관리 권한이지 다른 사용자의 업무 데이터 열람 권한과 동일시하면 안 됨.
- 관리자 계정 삭제 API는 계약·세션·프로필·초대코드를 영구 삭제하는 구조이므로 통합 개발 중 호출 금지.

### mydb

정적 코드에서 확인한 내용:

- `backend/app/auth.py`의 인증은 이메일/사용자 계정이 아니라 **앱 전체에 공유되는 단일 비밀번호** 방식.
- `AuthSession`에는 토큰 해시, 생성 시각, 마지막 사용 시각만 있고 사용자 ID가 없음.
- `backend/app/main.py`의 미들웨어는 API 로그인 여부만 검사하며 요청 사용자 컨텍스트를 만들지 않음.
- `Customer`, `Contract`, `Memo`, `CustomField`, `CustomFieldValue`, `AppSetting` 모델에 사용자 소유자 컬럼/관계가 없음.
- 고객·계약·메모·사용자 정의 필드·통계·엑셀 내보내기 API가 전역 데이터를 조회/수정하는 구조.
- 고객 ID 또는 계약 ID를 직접 지정하는 API에서도 사용자 소유권 검사가 없음.

판정: **현재 GitHub main 코드만으로는 다중 사용자 데이터 격리가 구현되어 있지 않음(FAIL-CLOSED).** mydb의 인증은 사용자별 로그인 세션이 아니므로 GFC 인증과 단순 병합할 수 없음.

## 3. 소유권 및 DB 감사에서 확인된 위험

- mydb GitHub main의 SQLAlchemy 모델에는 `owner_id`가 없음.
- 가이드라인에서 설명한 통합 DB의 `customers.owner_id` 및 관리자 UUID 일괄 지정 상태는 GitHub main 소스와 일치하지 않음.
- 따라서 운영 DB에서 실제 컬럼/행 소유권이 추가된 시점과 방법, 기존 32명 고객의 소유권 근거를 확인해야 함.
- GFC 코드에는 계약 `user_id` 필터가 있으나, 운영 DB에서 `gfc.app_users`, `gfc.profiles`, `gfc.contracts`의 실제 사용자 관계와 미연결/고아 계약 수를 읽기 전용으로 대조해야 함.
- mydb 운영 인수인계 문서는 2026-11-09 기준 단일 사용자 앱이라고 명시되어 있어 현재 통합 DB 상태의 근거로 대신 사용할 수 없음.

## 4. 개발 방향 — 구현 전 고정해야 할 원칙

1. 인증 주체는 GFC의 사용자 UUID를 기준으로 통합하는 방안을 우선 검토하되, 실제 DB의 사용자 매핑 결과 확인 전 확정하지 않는다.
2. 모든 요청에서 검증된 세션의 사용자 UUID를 서버 측 컨텍스트로 제공한다. 클라이언트가 보낸 owner_id는 신뢰하지 않는다.
3. customers, memos, customer contracts, custom field values, audit logs, settings 등 모든 업무 데이터의 소유권을 명시적으로 정의한다.
4. 고객과 GFC 계약을 연결할 때 고객 소유자와 계약 소유자가 동일한지 DB 트랜잭션 안에서 확인한다.
5. 기존 mydb 단일 비밀번호 인증과 GFC 계정 인증을 병행하거나 자동으로 연결하지 않는다. 이메일/사용자 UUID 매핑과 계정 복구 절차를 설계한다.
6. 관리자 기능과 타 사용자 업무 데이터 열람 권한을 분리한다.
7. 개발 DB 복제본이 준비되기 전에는 마이그레이션 SQL을 운영 DB에 실행하지 않는다.

## 5. 다음 감사 작업

| 작업 | 상태 |
|---|---|
| GFC 운영 DB 사용자 3명·프로필·계약 연결 읽기 전용 감사 | OPEN |
| 통합 DB customers 32명 owner_id 분포 및 관리자 UUID 지정 근거 확인 | OPEN |
| 통합 DB 실제 테이블/VIEW/제약조건/권한 확인 | OPEN |
| mydb 전체 API의 소유권 누락 목록화 | OPEN |
| 개발 DB 복제본 확보 및 접속 검증 | OPEN |
| 인증 통합 설계 및 자동화 테스트 | OPEN |

## 6. 안전 범위

이번 변경은 개발 브랜치에 감사 문서만 추가한다. 운영 브랜치, 운영 서비스, 운영 DB, 운영 환경변수 및 배포 설정은 변경하지 않는다. 실제 DB 감사는 별도 개발 DB 또는 운영 DB의 읽기 전용 연결이 확보된 뒤 수행한다.
