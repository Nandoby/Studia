"""Parsing de documents pour Studia. Les parseurs PDF/PPTX arrivent avec STU-017."""

__version__ = "0.0.0"

SUPPORTED_KINDS = frozenset({"pdf", "pptx"})


def is_supported(kind: str) -> bool:
    return kind in SUPPORTED_KINDS
