import socket, pytest
from cypht import Cypht

def _up(port):
    try:
        socket.create_connection(("127.0.0.1", port), timeout=1).close(); return True
    except OSError:
        return False

def pytest_collection_modifyitems(config, items):
    if not (_up(8080) and _up(143)):
        skip = pytest.mark.skip(reason="lab Cypht (8080) or Dovecot (143) not running; run lab/up.sh")
        for i in items: i.add_marker(skip)

@pytest.fixture(scope="session")
def lab():
    c = Cypht(); c.login("labuser", "labpass"); return c

def walk(c, path="combined_inbox", limit="50", extra=None):
    """All pages of a list, following next_cursor."""
    out, cur = [], ""
    for _ in range(50):
        d, _ = c.modern("ajax_modern_list", {"list_path": path, "modern_limit": limit, "modern_cursor": cur, **(extra or {})})
        assert "error" not in d, d
        out += d["messages"]
        cur = d["next_cursor"]
        if not cur:
            return out
    raise AssertionError("paging did not terminate")

@pytest.fixture(scope="session")
def inbox(lab):
    return walk(lab)

@pytest.fixture(scope="session")
def accounts(lab):
    data, _ = lab.modern("ajax_modern_accounts")
    return data["accounts"]
