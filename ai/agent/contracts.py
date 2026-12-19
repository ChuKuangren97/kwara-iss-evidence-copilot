"""Validate workflow inputs and outputs against docs/contracts/workflows.schema.json."""
import json
import pathlib
from functools import cache

from jsonschema import Draft202012Validator, FormatChecker
from referencing import Registry, Resource
from referencing.jsonschema import DRAFT202012

SCHEMA_PATH = pathlib.Path(__file__).resolve().parents[2] / "docs/contracts/workflows.schema.json"


class InvalidOutput(Exception):
    """Output broke the contract; the attempt fails as retryable `invalid_output`."""


@cache
def _schema() -> dict:
    return json.loads(SCHEMA_PATH.read_text(encoding="utf-8"))


def caveat() -> str:
    return _schema()["$defs"]["HistoricalIntelligenceOutput"]["properties"]["comparisons"]["items"]["properties"]["causation_caveat"]["const"]


def definition(name: str) -> dict:
    """A self-contained schema for one definition (for providers that take a JSON schema)."""
    return {**_schema()["$defs"][name], "$defs": _schema()["$defs"]}


# Keywords strict structured output may reject. validate() still enforces every one of them on the reply.
_NOT_STRICT = {"allOf", "if", "then", "else", "format", "minLength", "minItems"}


def strict_definition(name: str) -> dict:
    """definition() for strict providers: only the definitions it references, without the keywords above."""
    defs, used = _schema()["$defs"], {}

    def clean(node):
        if isinstance(node, list):
            return [clean(x) for x in node]
        if not isinstance(node, dict):
            return node
        ref = node.get("$ref", "").rsplit("/", 1)[-1]
        if ref and ref not in used:
            used[ref] = None
            used[ref] = clean(defs[ref])
        return {k: clean(v) for k, v in node.items() if k not in _NOT_STRICT}

    root = clean(defs[name])
    return {**root, "$defs": used}


def validate(name: str, instance: dict) -> None:
    registry = Registry().with_resource("urn:wf", Resource(contents=_schema(), specification=DRAFT202012))
    validator = Draft202012Validator({"$ref": f"urn:wf#/$defs/{name}"}, registry=registry, format_checker=FormatChecker())
    errors = sorted(validator.iter_errors(instance), key=lambda e: list(e.path))
    if errors:
        e = errors[0]
        raise InvalidOutput(f"{name} {'/'.join(map(str, e.path)) or '(root)'}: {e.message[:200]}")


def require_known(kind: str, used: set, known: set) -> None:
    unknown = {str(u) for u in used} - {str(k) for k in known}
    if unknown:
        raise InvalidOutput(f"Output references {len(unknown)} {kind} not in its input")
