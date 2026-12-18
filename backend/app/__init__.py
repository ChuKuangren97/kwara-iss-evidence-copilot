import pathlib
import sys

# The ai/ package lives at the repository root, beside backend/ (docs/architecture.md); make it importable from any entry point.
sys.path.insert(0, str(pathlib.Path(__file__).resolve().parents[2]))
