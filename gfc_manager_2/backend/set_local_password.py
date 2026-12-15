#!/usr/bin/env python3
"""Set/reset a local GFC2 account password without touching legacy GFC auth."""
import argparse
import getpass
import os
import psycopg2
from werkzeug.security import generate_password_hash

def main():
    parser=argparse.ArgumentParser()
    parser.add_argument("--username",required=True)
    args=parser.parse_args()
    p1=getpass.getpass("New GFC2 password (minimum 12 characters): ")
    p2=getpass.getpass("Confirm password: ")
    if len(p1)<12: raise SystemExit("Password must contain at least 12 characters.")
    if p1!=p2: raise SystemExit("Passwords do not match.")
    dsn=os.getenv("GFC2_DATABASE_URL","")
    if not dsn: raise SystemExit("GFC2_DATABASE_URL is required.")
    conn=psycopg2.connect(dsn,connect_timeout=8)
    try:
        with conn:
            with conn.cursor() as cur:
                cur.execute("""UPDATE auth.users SET password_hash=%s,updated_at=now()
                    WHERE lower(username)=lower(%s) OR lower(email)=lower(%s) RETURNING username,email""",
                    (generate_password_hash(p1),args.username,args.username))
                row=cur.fetchone()
                if not row: raise SystemExit("GFC2 account not found. Run bootstrap_local_data.py first.")
        print(f"Password updated for {row[0]} ({row[1]}).")
    finally: conn.close()

if __name__=="__main__": main()
