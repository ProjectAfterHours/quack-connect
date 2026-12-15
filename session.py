# SPDX-License-Identifier: GPL-3.0-or-later
"""Watch only the OpenSSH child of this terminal. Never log terminal data."""
import os
import re
import signal
import subprocess
import sys

# OpenSSH exit 255 alone also covers authentication and configuration errors.
# Restrict alerts to interactive client-loop transport failures.
LOSS = re.compile(
    rb"^(?:Connection to .+ closed by remote host\.|Timeout, server .+ not responding\."
    rb"|Read from remote host .+: .+|client_loop: (?:send disconnect|ssh_packet_write_poll): .+)$",
    re.MULTILINE,
)


def run(argv, notify):
    child = subprocess.Popen(argv, stderr=subprocess.PIPE, bufsize=0)
    # The terminal sends Ctrl+C to the foreground process group, including SSH.
    signal.signal(signal.SIGINT, signal.SIG_IGN)
    tail = b""
    with child.stderr as stream:
        while chunk := stream.read(8192):
            sys.stderr.buffer.write(chunk)
            sys.stderr.buffer.flush()
            tail = (tail + chunk)[-8192:]
    code = child.wait()
    if code == 255 and LOSS.search(tail.replace(b"\r", b"")):
        notify()
    return code if code >= 0 else 128 - code


def lost():
    try:
        subprocess.run(['/usr/bin/gdbus', 'emit', '--session', '--dest', sys.argv[1],
                        '--object-path', '/org/projectafterhours/QuackConnect',
                        '--signal', 'org.projectafterhours.QuackConnect.Lost', sys.argv[2]],
                       timeout=2, stderr=subprocess.DEVNULL)
    except (OSError, subprocess.TimeoutExpired):
        pass


if __name__ == '__main__':
    sys.exit(run(['/usr/bin/ssh', *sys.argv[3:]], lost))
