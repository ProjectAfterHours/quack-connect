# SPDX-License-Identifier: GPL-3.0-or-later
import pathlib
import subprocess
import sys

helper = pathlib.Path(__file__).resolve().parents[1] / 'session.py'
program = """
import runpy, sys
watch = runpy.run_path(sys.argv[1])['run']
sys.exit(watch([sys.executable, '-c',
    'import sys;sys.stderr.write(sys.argv[1]);sys.exit(int(sys.argv[2]))',
    *sys.argv[2:]], lambda: print('lost')))
"""
for message, status, expected in [
    ('Connection to demo closed.\r\n', 0, False),
    ('Connection to demo closed.\r\n', 255, False),
    ('Permission denied (publickey).\n', 255, False),
    ('ssh: connect to host demo port 22: Connection refused\n', 255, False),
    ('Connection to demo closed by remote host.\r\n', 0, False),
    ('Connection to demo closed by remote host.\r\n', 255, True),
    ('Timeout, server demo not responding.\r\n', 255, True),
    ('Read from remote host demo: Connection reset by peer\nclient_loop: send disconnect: Broken pipe\n', 255, True),
]:
    result = subprocess.run([sys.executable, '-I', '-c', program, str(helper), message, str(status)],
                            capture_output=True, timeout=5)
    assert result.stderr == message.encode() and result.returncode == status
    assert result.stdout == (b'lost\n' if expected else b'')
print('SSH exit, failed login, error forwarding and single alert tests passed')
