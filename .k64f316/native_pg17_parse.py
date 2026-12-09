#!/usr/bin/env python3
"""K64-F3.16: pglast/PG17 AST + PLpgSQL parser only.

NO DATABASE CONNECTIONS OR SQL EXECUTION. This explicitly does NOT establish
production-grade authorization, function-owner privileges, or safe execution.
"""
from __future__ import annotations
import hashlib
import json
from pathlib import Path

ROOT = Path(__file__).resolve().parent
PINNED = {
    "K64_F315_REVIEW_ONLY_trusted_rpc.sql": "b05007c4ee1aa95a20bcfabb11c089912631ca3073dc4f161c512fa0f22e383b",
    "K64_F34_REVIEW_ONLY_candidate.sql": "aeba6f63cf931dd99684c5487ffb153702809e618d1ae5b8f598ffb178273a21",
}


def check_file(name: str, expected_hash: str):
    raw = (ROOT / name).read_bytes()
    if hashlib.sha256(raw).hexdigest() != expected_hash:
        raise RuntimeError(f"IMMUTABLE_SOURCE_SHA_MISMATCH:{name}")
    return raw


def main():
    # Import is a hard requirement; if missing, native grammar is NOT PASS.
    import pglast

    if int(pglast.get_postgresql_version()[0]) != 17 or not pglast.__version__.removeprefix("v").startswith("7."):
        raise RuntimeError("NATIVE_PG17_PARSER_VERSION_MISMATCH")
    pl_parser = getattr(pglast, "parse_plpgsql", None)
    if not callable(pl_parser):
        raise RuntimeError("NATIVE_PLPGSQL_PARSER_UNAVAILABLE")

    report = {"stage": "K64-F3.16", "parser": f"pglast {pglast.__version__}",
              "postgresql_grammar_major": 17, "sql_executed": 0,
              "supabase_connected": False, "release_gate": "NO_GO",
              "review_only": True, "files": {}}
    for name, expected_count in [
        ("K64_F315_REVIEW_ONLY_trusted_rpc.sql", 2),
        ("K64_F34_REVIEW_ONLY_candidate.sql", 8),
    ]:
        raw = check_file(name, PINNED[name])
        text = raw.decode("utf-8", errors="strict")
        statements = pglast.parse_sql(text)
        kinds = [type(node.stmt).__name__ for node in statements]
        if len(kinds) < 6 or kinds[:2] != ["TransactionStmt", "DoStmt"] or kinds[-1] != "TransactionStmt":
            raise RuntimeError("REVIEW_ONLY_FAIL_CLOSED_AST_ENVELOPE_MISSING:" + name)
        if name.startswith("K64_F315") and "K64_F315_REVIEW_ONLY_NO_SQL_AUTHORIZATION" not in text:
            raise RuntimeError("F315_FORCED_ABORT_TEXT_MISSING")
        if name.startswith("K64_F34") and "K64_F34_REVIEW_ONLY_NO_SQL_AUTHORIZATION" not in text:
            raise RuntimeError("F34_FORCED_ABORT_TEXT_MISSING")
        functions = [node for node in statements if type(node.stmt).__name__ == "CreateFunctionStmt"]
        if len(functions) != expected_count:
            raise RuntimeError(f"REVIEW_FUNCTION_COUNT_MISMATCH:{name}:expected{expected_count}:found{len(functions)}")
        for item in functions:
            offset, length = item.stmt_location, item.stmt_len
            if not isinstance(offset, int) or not isinstance(length, int) or offset < 0 or length <= 0:
                raise RuntimeError("INVALID_SQL_BYTE_RANGE")
            sql_fragment = raw[offset:offset + length].decode("utf-8", errors="strict")
            pl_parser(sql_fragment)
        report["files"][name] = {"sha256": PINNED[name], "sql_ast": "PASS",
                                   "statement_count": len(statements),
                                   "plpgsql_parse": "PASS", "functions_parsed": len(functions)}
    print(json.dumps(report, ensure_ascii=False, indent=2))


if __name__ == "__main__":
    main()
