"""Port selection for loopback test services."""
import errno
import os
import secrets
import socket
import sys


def requested_port(name: str) -> int:
    value = os.environ.get(name)
    if value is None:
        return 0
    port = int(value)
    if not 1 <= port <= 65535:
        raise ValueError(f"invalid loopback port: {name}")
    return port


def configured_port(name: str) -> int:
    """Node requires a positive PORT before launch. Keep macOS listeners outside its client port range."""
    port = requested_port(name)
    with socket.socket() as listener:
        if port or sys.platform != "darwin":
            listener.bind(("127.0.0.1", port))
            return listener.getsockname()[1]
        for _ in range(8):
            candidate = 20000 + secrets.randbelow(10000)
            try:
                listener.bind(("127.0.0.1", candidate))
            except OSError as error:
                if error.errno != errno.EADDRINUSE:
                    raise
            else:
                return candidate
    raise OSError(errno.EADDRINUSE, "No available loopback test port")
