#!/usr/bin/env python3
"""K64-F3.10: strict OFFLINE PG17 grammar gate. Never executes SQL or opens a database.

Inputs: two pinned, review-only source files. Supports pglast v7.x / PG17 ONLY.
Output is an audit report, NOT an SQL execution authorization.
"""
from __future__ import annotations
import argparse
import hashlib
import json
import sys
from pathlib import Path

PINNED = {
    "K64_F34_REVIEW_ONLY_candidate.sql": "aeba6f63cf931dd99684c5487ffb153702809e618d1ae5b8f598ffb178273a21",
    "K64_F38_REVIEW_ONLY_identity_delta.sql": "8f4ba03ba298dae9f4f23f459f15eae7248f209a71eee3f7c337ae9e9e216dea",
}
EXPECTED_F34_FUNCTIONS = 8


def expected_inputs(folder: Path) -> dict:
    reports = {}
    for name, sha in PINNED.items():
        p = folder / name
        if not p.is_file():
            reports[name] = {"expected_sha256": sha, "actual_sha256": None, "match": False, "error": "INPUT_MISSING"}
            continue
        content = p.read_bytes()
        actual = hashlib.sha256(content).hexdigest()
        reports[name] = {"expected_sha256": sha, "actual_sha256": actual, "match": actual == sha, "bytes": len(content)}
    return reports


def utf8_slice(data: bytes, offset: int, length: int) -> str:
    if not isinstance(offset, int) or not isinstance(length, int):
        raise ValueError("INVALID_BYTE_RANGE")
    if offset < 0 or length <= 0 or offset + length > len(data):
        raise ValueError("INVALID_BYTE_RANGE")
    return data[offset:offset + length].decode("utf-8", errors="strict")


def native_validate(folder: Path, pkg=None) -> dict:
    """The optional pkg arg is for local harness tests; never a substitute for real native validation."""
    result = {
        "phase": "K64-F3.10",
        "scope": "OFFLINE_READ_ONLY_AST_AND_PLPGSQL_GRAMMAR",
        "inputs": expected_inputs(folder),
        "sources_pinned": False,
        "parser": None,
        "postgres_grammar_major": None,
        "sql_ast_pass": False,
        "plpgsql_parse_pass": False,
        "f34_statement_count": 0,
        "f34_functions_found": 0,
        "f34_functions_parsed": 0,
        "f38_statement_count": 0,
        "blocker": None,
        "k64_f4": "NO_GO",
        "sql_execution_authorized": False,
        "database_connections": 0,
        "supabase_sql_executed": 0,
        "github_writes": 0,
        "production_data_writes": 0,
        "deployments": 0,
    }
    result["sources_pinned"] = all(i["match"] for i in result["inputs"].values())
    if not result["sources_pinned"]:
        result["blocker"] = "SOURCE_MISSING_OR_SHA_DRIFT"
        return result
    if pkg is None:
        try:
            import pglast as pkg
        except (OSError, ImportError) as exc:
            result["blocker"] = "NATIVE_PG17_PARSER_UNAVAILABLE"
            result["parser_import_error"] = type(exc).__name__
            return result
    try:
        result["parser"] = str(getattr(pkg, "__version__", "unknown"))
        major = int(pkg.get_postgresql_version()[0])
        result["postgres_grammar_major"] = major
        if major != 17:
            result["blocker"] = "POSTGRESQL_GRAMMAR_NOT_17"
            return result
        main_data = (folder / "K64_F34_REVIEW_ONLY_candidate.sql").read_bytes()
        delta_data = (folder / "K64_F38_REVIEW_ONLY_identity_delta.sql").read_bytes()
        main_text = main_data.decode("utf-8", errors="strict")
        delta_text = delta_data.decode("utf-8", errors="strict")
        stmts = pkg.parse_sql(main_text)
        delta_stmts = pkg.parse_sql(delta_text)
        result["f34_statement_count"] = len(stmts)
        result["f38_statement_count"] = len(delta_stmts)
        if len(stmts) < 20 or len(delta_stmts) != 3:
            result["blocker"] = "UNEXPECTED_SQL_STRUCTURE"
            return result
        kinds = [type(n.stmt).__name__ for n in stmts]
        delta_kinds = [type(n.stmt).__name__ for n in delta_stmts]
        if kinds[:2] != ["TransactionStmt", "DoStmt"] or kinds[-1] != "TransactionStmt":
            result["blocker"] = "F34_REVIEW_ONLY_STOP_ENVELOPE_MISSING"
            return result
        if delta_kinds != ["TransactionStmt", "DoStmt", "TransactionStmt"]:
            result["blocker"] = "F38_REVIEW_ONLY_STOP_ENVELOPE_MISSING"
            return result
        if "K64_F34_REVIEW_ONLY_NO_SQL_AUTHORIZATION" not in main_text or "K64_F38_NO_SQL_AUTHORIZATION_REVIEW_ONLY" not in delta_text:
            result["blocker"] = "FORCED_ABORT_TEXT_MISSING"
            return result
        result["sql_ast_pass"] = True
        function_stmts = [n for n in stmts if type(n.stmt).__name__ == "CreateFunctionStmt"]
        result["f34_functions_found"] = len(function_stmts)
        if len(function_stmts) != EXPECTED_F34_FUNCTIONS:
            result["blocker"] = "FUNCTION_COUNT_CHANGED"
            return result
        parser = getattr(pkg, "parse_plpgsql", None)
        if not callable(parser):
            result["blocker"] = "PLPGSQL_PARSER_MISSING"
            return result
        for node in function_stmts:
            sql_fragment = utf8_slice(main_data, node.stmt_location, node.stmt_len)
            parser(sql_fragment)
            result["f34_functions_parsed"] += 1
        result["plpgsql_parse_pass"] = True
        result["blocker"] = "RUNTIME_AUTH_RLS_ACL_AND_CAS_NOT_VERIFIED"
        # Native parser success authorizes NO database work. Continue separate review.
        return result
    except Exception as exc:
        result["blocker"] = "NATIVE_GRAMMAR_PARSE_ERROR"
        result["parse_exception_type"] = type(exc).__name__
        result["parse_error_preview"] = str(exc)[:300]
        return result


def main():
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument("--folder", type=Path, default=Path(__file__).resolve().parent)
    cli.add_argument("--result", type=Path, default=Path(__file__).resolve().parent / "K64_F310_gate_result.json")
    args = cli.parse_args()
    result = native_validate(args.folder)
    args.result.write_text(json.dumps(result, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
    print(json.dumps(result, indent=2, ensure_ascii=False))
    return 0 if result["sql_ast_pass"] and result["plpgsql_parse_pass"] else 2


if __name__ == "__main__":
    sys.exit(main())
