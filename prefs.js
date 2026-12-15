// SPDX-License-Identifier: GPL-3.0-or-later
import {ExtensionPreferences} from 'resource:///org/gnome/Shell/Extensions/js/extensions/prefs.js';
import {fill} from './prefs/editor.js';

export default class Preferences extends ExtensionPreferences {
    fillPreferencesWindow(window) {
        fill(window, this.getSettings());
    }
}
