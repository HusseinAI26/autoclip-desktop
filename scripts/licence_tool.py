#!/usr/bin/env python3
"""Seller tool for AutoClip licence keys (plan 8). Run it on YOUR computer only.

  python scripts/licence_tool.py init                 # once: makes your key pair
  python scripts/licence_tool.py sign --name "Ali" --email ali@example.com [--plan pro] [--days 365]

`init` writes the PUBLIC key to backend/assets/licence_public_key.txt (it ships inside the app) and
the PRIVATE key to licence_private_key.txt next to this script. Keep the private key secret and out
of git (it is in .gitignore): anyone with it can make valid keys. Rebuild the app after `init`.
"""
from __future__ import annotations

import argparse
import sys
import time
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
PRIVATE = Path(__file__).resolve().parent / 'licence_private_key.txt'


def main() -> int:
    from backend.services import licence
    parser = argparse.ArgumentParser()
    sub = parser.add_subparsers(dest='command', required=True)
    sub.add_parser('init')
    sign = sub.add_parser('sign')
    sign.add_argument('--name', required=True)
    sign.add_argument('--email', default='')
    sign.add_argument('--plan', default='standard')
    sign.add_argument('--seats', type=int, default=1)
    sign.add_argument('--days', type=int, default=0, help='0 = never expires')
    args = parser.parse_args()
    if args.command == 'init':
        if PRIVATE.exists():
            print(f'{PRIVATE} already exists; delete it first if you really want a new key pair.')
            return 1
        private, public = licence.new_key_pair()
        PRIVATE.write_text(private, encoding='utf-8')
        licence.PUBLIC_KEY_FILE.parent.mkdir(parents=True, exist_ok=True)
        licence.PUBLIC_KEY_FILE.write_text(public, encoding='utf-8')
        print(f'Private key: {PRIVATE} (keep it secret)\nPublic key:  {licence.PUBLIC_KEY_FILE} (ships in the app)')
        return 0
    private = PRIVATE.read_text(encoding='utf-8').strip()
    payload = {'name': args.name, 'email': args.email, 'plan': args.plan, 'seats': args.seats,
               'issued': int(time.time()), 'expires': int(time.time() + args.days * 86400) if args.days else None}
    print(licence.sign(private, payload))
    return 0


if __name__ == '__main__':
    raise SystemExit(main())
