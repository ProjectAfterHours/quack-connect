#!/usr/bin/env gjs
// SPDX-License-Identifier: GPL-3.0-or-later
// ssh runs this as SSH_ASKPASS while Quack talks to a terminal server, and reads the router
// password from its output. Preferences passes the password in the environment of that one
// ssh process only, for one action; it is never written to disk.
print(imports.gi.GLib.getenv('QUACK_ROUTER_PASSWORD') ?? '');
