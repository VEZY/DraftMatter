import base64
import importlib.util
import io
from pathlib import Path
import tempfile
import unittest

ROOT = Path(__file__).resolve().parents[1]


def load(name):
    spec = importlib.util.spec_from_file_location(name.replace("-", "_"), ROOT / (name + ".py"))
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


gateway = load("deploy-gateway")
installer = load("install-delegated")


class DeploymentGatewayTests(unittest.TestCase):
    def test_parses_only_the_two_release_operations(self):
        base = ["/usr/bin/python3", "-I", "-B", str(ROOT / "upgrade.py"), "0.1.0-alpha.11", "--no-downgrade"]
        self.assertEqual(gateway.upgrade_command(io.BytesIO(b"deploy 0.1.0-alpha.11\n")), base)
        self.assertEqual(gateway.upgrade_command(io.BytesIO(b"check 0.1.0-alpha.11\n")), [*base, "--check"])
        for request in (b"", b"check 0.1.0-alpha.11", b"check latest\n", b"deploy --help\n",
                        b"check 0.1.0-alpha.11 --check\n", b"deploy 0.1.0\ncheck 0.1.0\n",
                        b"deploy 0.1.0\r\n", b"check 0.1.0-rc." + b"1" * 102 + b"\n", b"check \xff\n"):
            with self.subTest(request=request), self.assertRaises(ValueError):
                gateway.upgrade_command(io.BytesIO(request))

    def test_key_is_forced_to_one_command_and_sudo_rule_accepts_no_arguments(self):
        raw = b"\0\0\0\x0bssh-ed25519\0\0\0\x20" + b"x" * 32
        public = b"ssh-ed25519 " + base64.b64encode(raw)
        prefix = f'restrict,command="/usr/bin/sudo -n -- {installer.GATEWAY}" '.encode()
        self.assertEqual(installer.authorized_key(public + b" user comment\n"), prefix + public + b"\n")
        self.assertEqual(installer.sudoers_rule(), f'draftmatter-release ALL=(root) NOPASSWD: NOSETENV: {installer.GATEWAY} ""\n'.encode())
        for invalid in (b"", b"ssh-ed25519 nonsense", public + b"\n" + public, b"restrict " + public):
            with self.subTest(invalid=invalid), self.assertRaises(ValueError):
                installer.authorized_key(invalid)

    def test_install_never_overwrites_a_different_managed_file_or_a_symlink(self):
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / "installed"
            installer.install_file(path, b"first", 0o644)
            installer.install_file(path, b"first", 0o644)
            with self.assertRaisesRegex(ValueError, 'differs'):
                installer.install_file(path, b"other", 0o644)
            self.assertEqual(path.read_bytes(), b"first")
            link = path.with_name("linked")
            link.symlink_to(path)
            with self.assertRaises(ValueError):
                installer.install_file(link, b"first", 0o644)
