// SPDX-License-Identifier: GPL-3.0-or-later
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';

export const alertDefaults = {'loss-alerts': true, 'loss-flash': true, 'loss-sound': false, 'loss-notify': true};

export function playQuack(onError) {
    try {
        const dir = Gio.File.new_for_uri(import.meta.url).get_parent();
        const custom = dir.get_child('quack-local.mp3');
        const file = custom.query_exists(null) ? custom : dir.get_child('quack.wav');
        const player = GLib.find_program_in_path('gst-play-1.0');
        if (!player) throw Error('Install gst-play-1.0 to play sounds.');
        const proc = Gio.Subprocess.new([player, '--no-interactive', '--quiet', file.get_uri()],
            Gio.SubprocessFlags.STDOUT_SILENCE | Gio.SubprocessFlags.STDERR_SILENCE);
        proc.wait_check_async(null, (p, result) => {
            try { p.wait_check_finish(result); }
            catch { onError('Could not play the quack. Check GStreamer audio support.'); }
        });
    } catch (e) { onError(e.message); }
}
