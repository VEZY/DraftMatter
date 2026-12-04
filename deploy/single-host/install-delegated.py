#!/usr/bin/env python3
"""Install the restricted deployment account and its root-owned operator on the VPS."""

import base64
import binascii
import os
from pathlib import Path
import platform
import pwd
import subprocess
import sys
import tempfile

SOURCE = Path(__file__).resolve().parent
sys.path.insert(0, str(SOURCE))
from download_release import trusted

ACCOUNT = "draftmatter-release"
HOME = Path("/var/lib") / ACCOUNT
OPERATOR = Path("/usr/local/lib/draftmatter/deploy-operator")
SUDOERS = Path("/etc/sudoers.d/draftmatter-release")
GATEWAY = OPERATOR / "deploy-gateway.py"
HELPERS = (GATEWAY.name, "upgrade.py", "download_release.py", "upgrade_checks.py", "stage_update.py")


def authorized_key(source):
    lines = source.splitlines()
    parts = lines[0].split(maxsplit=2) if len(lines) == 1 else []
    if len(parts) < 2 or parts[0] != b"ssh-ed25519":
        raise ValueError("Provide one OpenSSH Ed25519 public key.")
    try:
        key = base64.b64decode(parts[1], validate=True)
    except binascii.Error as error:
        raise ValueError("Invalid Ed25519 public key.") from error
    prefix = b"\0\0\0\x0bssh-ed25519\0\0\0\x20"
    if len(key) != len(prefix) + 32 or not key.startswith(prefix):
        raise ValueError("Invalid Ed25519 public key.")
    command = f'restrict,command="/usr/bin/sudo -n -- {GATEWAY}" '.encode("ascii")
    return command + parts[0] + b" " + parts[1] + b"\n"


def sudoers_rule():
    return f'{ACCOUNT} ALL=(root) NOPASSWD: NOSETENV: {GATEWAY} ""\n'.encode("ascii")


def ensure_directory(path):
    for parent in reversed(path.parents):
        trusted(parent, directory=True)
    path.mkdir(mode=0o755, exist_ok=True)
    trusted(path, directory=True)


def install_file(path, content, mode, validate=None):
    if os.path.lexists(path):
        info = trusted(path)
        if info.st_mode & 0o777 != mode or path.read_bytes() != content:
            raise ValueError(f"Existing managed file differs: {path}. Review it before replacing it.")
        return
    # sudo ignores filenames containing a dot in sudoers.d.
    with tempfile.NamedTemporaryFile(dir=path.parent, prefix=".draftmatter-install-") as temporary:
        temporary.write(content)
        temporary.flush()
        os.fchmod(temporary.fileno(), mode)
        os.fsync(temporary.fileno())
        if validate:
            validate(temporary.name)
        os.link(temporary.name, path)


def main():
    if os.geteuid() != 0 or platform.system() != "Linux" or platform.machine() != "x86_64" or len(sys.argv) != 2:
        raise ValueError("On the Linux amd64 VPS, run this installer with sudo and one public key file.")
    with open(sys.argv[1], "rb") as key:
        source = key.read(1025)
    if len(source) > 1024:
        raise ValueError("Public key file exceeds the size limit.")
    public_key = authorized_key(source)
    tools = {name: (SOURCE / name).read_bytes() for name in HELPERS}
    ensure_directory(OPERATOR)
    ensure_directory(SUDOERS.parent)
    ensure_directory(HOME)
    ensure_directory(HOME / ".ssh")
    try:
        user = pwd.getpwnam(ACCOUNT)
    except KeyError:
        subprocess.run(["/usr/sbin/useradd", "--system", "--user-group", "--no-create-home",
                        "--home-dir", str(HOME), "--shell", "/bin/sh", ACCOUNT], check=True)
        user = pwd.getpwnam(ACCOUNT)
    if (user.pw_uid == 0 or user.pw_dir != str(HOME) or user.pw_shell != "/bin/sh"
            or set(os.getgrouplist(ACCOUNT, user.pw_gid)) != {user.pw_gid}):
        raise ValueError("Existing deployment account has unexpected attributes or group memberships.")
    status = subprocess.check_output(["/usr/bin/passwd", "-S", ACCOUNT], text=True, env={"LC_ALL": "C"}).split()
    if status[:2] != [ACCOUNT, "L"]:
        raise ValueError("The deployment account must have a locked password.")

    for name, content in tools.items():
        install_file(OPERATOR / name, content, 0o755 if name == GATEWAY.name else 0o644)
    install_file(SUDOERS, sudoers_rule(), 0o440,
                 lambda path: subprocess.run(["/usr/sbin/visudo", "-cf", path], check=True))
    install_file(HOME / ".ssh/authorized_keys", public_key, 0o644)
    print("Installed the restricted DraftMatter deployment account.")


if __name__ == "__main__":
    try:
        main()
    except (OSError, ValueError, subprocess.SubprocessError) as error:
        sys.exit(f"Delegated deployment setup stopped. {error}")
