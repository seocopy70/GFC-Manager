-- [DB 통합 후 참고] 테이블은 gfc 스키마(gfc.*)로 이전되었고 권한은 mydb 저장소의 db/unify/02_unify.sql 이 포괄 부여합니다.
-- 아래 public.* 문장은 통합 전(gfc_manager_db) 환경용입니다.
-- 관리자 "가입 계정 삭제" 기능에 필요한 권한 (DB 서버에서 postgres 계정으로 1회 실행)
-- 이미 권한이 있어도 실행해도 무방합니다.
GRANT SELECT, DELETE ON public.app_users, public.app_sessions, public.profiles, public.contracts, public.invites TO gfc_app;
