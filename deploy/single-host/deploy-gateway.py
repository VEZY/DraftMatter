#!/usr/bin/python3 -IB
"""Fixed, root-owned entry point for the restricted deployment SSH key."""

import os
from pathlib import Path
import re
import signal
import sys

TOOLS = Path(__file__).resolve().parent
sys.path.insert(0, str(TOOLS))
from download_release import VERSION


def upgrade_command(stream):
    request = stream.readline(109).decode("ascii")
    match = re.fullmatch(r"(check|deploy) ([^\s]{1,100})\n", request)
    if not match or stream.read(1) or not VERSION.fullmatch(match[2]):
        raise ValueError("Expected one check or deploy request for an exact DraftMatter server version.")
    command = ["/usr/bin/python3", "-I", "-B", str(TOOLS / "upgrade.py"), match[2], "--no-downgrade"]
    if match[1] == "check":
        command.append("--check")
    return command


def main():
    if os.geteuid() != 0 or len(sys.argv) != 1:
        raise ValueError("Run the installed deployment gateway as root with no arguments.")
    signal.alarm(10)
    command = upgrade_command(sys.stdin.buffer)
    signal.alarm(0)
    os.chdir("/")
    os.execve(command[0], command, {})


if __name__ == "__main__":
    try:
        main()
    except (OSError, ValueError) as error:
        sys.exit(f"DraftMatter deployment gateway: {error}")
