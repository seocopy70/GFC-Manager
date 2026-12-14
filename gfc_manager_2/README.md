# GFC Manager 2.0 — 독립 통합앱

이 디렉터리는 기존 GFC 앱과 분리된 통합앱 전용 구현 영역이다.

## 격리 원칙

- 기존 루트의 `backend/app.py`, `app.js`, `index.html`은 기존 GFC 앱 영역이다.
- 2.0 신규 기능은 이 디렉터리 아래에서만 구현한다.
- 기존 GFC 운영 브랜치, 운영 서비스, 운영 DB는 통합 완료 전까지 변경하지 않는다.
- 이 앱은 별도 프로세스·환경변수·개발 DB로 실행한다.
- 기존 GFC 계약 원본은 `gfc_manager_db.public.contracts`이며, mydb의 복제 계약 테이블을 두 번째 원본으로 이관하지 않는다.
- 주민등록번호는 2.0에서 수집·입력·조회·저장·검색하지 않는다.

## 현재 구조

```
gfc_manager_2/
  README.md
  backend/
    app.py
    requirements.txt
```

## 개발 백엔드 실행

별도 가상환경에서 실행한다.

```bash
cd gfc_manager_2/backend
python -m venv .venv
. .venv/bin/activate
pip install -r requirements.txt
GFC2_SECRET_KEY='development-only-change-this-key-32chars' flask --app app run
```

기본 실행은 DB에 연결하지 않는다. `/api/health`로 프로세스 상태만 확인한다. 실제 DB 연결·마이그레이션은 개발 DB의 스키마와 권한을 확인한 뒤 별도 구현한다.

## 구현 순서

1. 개발 DB 복제본에서 실제 스키마·제약조건을 확인하고 migration baseline 작성
2. GFC 인증·사용자 소유권을 독립 모듈로 구성
3. 고객 UUID, 연락처 이력, 상담 API 구현
4. GFC 계약 API를 단일 원본에 연결
5. 기존 수수료·프로모션·환수·수입예측 로직을 화면/계산 테스트와 함께 통합
6. 기존 앱과 병행 검증 후 별도 승인으로 전환

## 상태

- **PASS-REPO:** 기존 GFC API와 분리된 2.0 전용 경로 생성
- **PASS-REPO:** 독립 Flask 진입점 및 헬스체크 생성
- **OPEN-DB:** 개발 DB 연결 및 스키마 검증 전
- **NOT RUN:** 운영 DB 변경, 운영 배포, 컷오버
