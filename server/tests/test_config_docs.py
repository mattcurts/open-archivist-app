import re
from pathlib import Path

import yaml

REPO_ROOT = Path(__file__).resolve().parents[2]
APP_DIR = REPO_ROOT / "server" / "app"

ENV_VAR_PATTERN = re.compile(r"os\.(?:environ\.get|getenv)\(\s*[\"']([A-Z_][A-Z0-9_]*)[\"']")


def _env_vars_read_by_code() -> set[str]:
    names = set()
    for path in APP_DIR.rglob("*.py"):
        names.update(ENV_VAR_PATTERN.findall(path.read_text()))
    return names


def _env_vars_in_example() -> set[str]:
    text = (REPO_ROOT / ".env.example").read_text()
    return {
        line.split("=", 1)[0].strip()
        for line in text.splitlines()
        if line.strip() and not line.strip().startswith("#")
    }


def _env_vars_documented_in_config() -> set[str]:
    text = (REPO_ROOT / "docs" / "CONFIG.md").read_text()
    return set(re.findall(r"^## `([A-Z_][A-Z0-9_]*)`", text, re.MULTILINE))


def test_every_env_var_read_by_code_is_documented():
    code_vars = _env_vars_read_by_code()
    assert code_vars, "expected at least one os.environ.get/getenv call in server/app/"
    assert code_vars <= _env_vars_in_example()
    assert code_vars <= _env_vars_documented_in_config()


def test_env_example_has_no_undocumented_vars():
    assert _env_vars_in_example() <= _env_vars_documented_in_config()


def test_compose_sets_every_env_var_for_api_and_worker():
    # The in-code defaults point at localhost, which inside a container is the
    # container itself, so a variable left out here breaks the deployment.
    services = yaml.safe_load((REPO_ROOT / "docker-compose.yml").read_text())["services"]
    for name in ("api", "worker"):
        assert _env_vars_read_by_code() <= set(services[name]["environment"]), name
