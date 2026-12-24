<?php
use PHPUnit\Framework\TestCase;

final class ShortcutsTest extends TestCase {
    private function sc(array $m) { return modern_parse_settings(json_encode(['shortcuts' => $m ?: new stdClass()])); }
    private function hl($rules) { return modern_parse_settings(json_encode(['highlights' => $rules])); }

    public function testShortcutsAcceptedAndDefaultsDropped(): void {
        $this->assertSame(['shortcuts' => ['archive' => 'q', 'trash' => 'd']], $this->sc(['archive' => 'q', 'trash' => 'd']));
        $this->assertSame(['shortcuts' => []], $this->sc([]));
        $this->assertSame(['shortcuts' => []], $this->sc(['archive' => 'e']));          // same as default: nothing to store
        $this->assertSame(['shortcuts' => ['archive' => 'Shift+e']], $this->sc(['archive' => 'Shift+e']));
        $this->assertSame(['shortcuts' => ['undo' => 'Mod+k', 'palette' => 'Mod+z']], $this->sc(['undo' => 'Mod+k', 'palette' => 'Mod+z']));  // a swap, both land on each other's old key
    }

    public function testShortcutsRefused(): void {
        $bad = [
            ['nope' => 'q'],                         // unknown action
            ['archive' => 'ab'],                     // shape
            ['archive' => ''],
            ['archive' => 'E'],
            ['archive' => 1],
            ['archive' => ['q']],
            ['archive' => 'Space'],
            ['archive' => 'Ctrl+q'],
            ['archive' => 'j'],                      // default of Next
            ['archive' => 'ArrowDown'],              // fixed second key of Next
            ['trash' => 'ArrowUp'],
            ['next' => 'Delete'],
            ['archive' => 'q', 'trash' => 'q'],      // two actions, one key
            ['reply' => 'Mod+z'],                    // default of Undo
            ['archive' => 'Escape'],
            ['archive' => 'Alt+q'],
        ];
        foreach ($bad as $b) { $this->assertNull($this->sc($b), json_encode($b)); }
        $this->assertNull(modern_parse_settings('{"shortcuts":["q"]}'));          // a list, not a map
        $this->assertNull(modern_parse_settings('{"shortcuts":"q"}'));
        $this->assertNull(modern_parse_settings('{"shortcuts":{"0":"q"}}'));
    }

    public function testBrowserReservedKeysRefused(): void {
        foreach (['w', 't', 'n', 'q', 'l', 'r', 'p', 's', 'f', 'd', '1', '9', 'c', 'v'] as $l) {
            foreach (["Mod+$l", "Mod+Shift+$l"] as $k) { $this->assertNull($this->sc(['archive' => $k]), $k); }
        }
        foreach (['Mod+Enter', 'Mod+Delete', 'Mod+ArrowUp', 'Mod+#', 'Mod+Alt+z', 'Alt+ArrowUp', 'Alt+1'] as $k) { $this->assertNull($this->sc(['archive' => $k]), $k); }
        $this->assertNotNull($this->sc(['archive' => 'Mod+z', 'undo' => 'Mod+k', 'palette' => 'Mod+a', 'selectAll' => 'e']));   // z a k stay allowed
        $this->assertSame('reserved', modern_shortcut_key_error('Mod+w'));
        $this->assertSame('shape', modern_shortcut_key_error('www'));
        $this->assertNull(modern_shortcut_key_error('q'));
    }

    public function testEnterBelongsToOpenAndEscapeIsFixed(): void {
        foreach (['Enter', 'Shift+Enter'] as $k) {
            $this->assertNull($this->sc(['archive' => $k]), $k);
            $this->assertSame('reserved', modern_shortcut_key_error($k, 'archive'));
        }
        $this->assertNotNull($this->sc(['open' => 'Shift+Enter']));   // Open may take either form
        $this->assertSame(['shortcuts' => []], $this->sc(['open' => 'Enter']));   // its default is dropped
        foreach (['Escape', 'Shift+Escape', 'Mod+Escape'] as $k) { $this->assertNull($this->sc(['archive' => $k]), $k); }
    }

    // The cap of 40 sits before the loop; with only 21 actions, 41 entries are also refused as unknown actions, so this test
    // cannot fail without the cap. Kept because the spec names the cap.
    public function testShortcutCountMax(): void {
        $m = [];
        for ($i = 0; $i < 41; $i++) { $m["a$i"] = 'q'; }
        $this->assertNull($this->sc($m));
    }

    public function testDefaultsMatchTheClient(): void {
        $src = file_get_contents(__DIR__ . '/../../client/src/keyboard.ts');
        $this->assertSame(1, preg_match('/DEFAULT_KEYS[^{]*\{(.*?)\n\};/s', $src, $m));
        preg_match_all('/^\s*(\w+): "([^"]+)",?$/m', $m[1], $pairs);
        $this->assertSame(MODERN_SHORTCUT_DEFAULTS, array_combine($pairs[1], $pairs[2]));
        foreach (MODERN_SHORTCUT_DEFAULTS as $a => $k) { $this->assertNull(modern_shortcut_key_error($k, $a), $k); }
        $this->assertNotNull($this->sc([]));   // defaults never conflict with each other
    }

    public function testHighlightsAccepted(): void {
        $r = $this->hl([['match' => 'from', 'value' => '  billing ', 'style' => 'bold'], ['match' => 'tag', 'value' => 'Work', 'style' => 'tag']]);
        $this->assertSame([['match' => 'from', 'value' => 'billing', 'style' => 'bold'], ['match' => 'tag', 'value' => 'Work', 'style' => 'tag']], $r['highlights']);
        $this->assertSame([], $this->hl([])['highlights']);
        $this->assertNotNull($this->hl([['match' => 'to', 'value' => str_repeat('é', 200), 'style' => 'tag']]));
        $fifty = array_fill(0, 50, ['match' => 'from', 'value' => 'x', 'style' => 'bold']);
        $this->assertNotNull($this->hl($fifty));
    }

    public function testHighlightsRefuseBidiAndC1Controls(): void {
        foreach (["a\u{202E}b", "a\u{2066}b", "a\u{2069}b", "a\u{0085}b", "a\u{009F}b", "a\u{200B}b"] as $v) {
            $this->assertNull(modern_parse_highlights([['match' => 'from', 'value' => $v, 'style' => 'bold']]), bin2hex($v));
        }
    }

    public function testHighlightsRefused(): void {
        $ok = ['match' => 'from', 'value' => 'x', 'style' => 'bold'];
        $bad = [
            [array_merge($ok, ['style' => 'red'])],
            [array_merge($ok, ['style' => '#ff0000'])],       // never a colour
            [array_merge($ok, ['match' => 'subject'])],
            [array_merge($ok, ['value' => ''])],
            [array_merge($ok, ['value' => '   '])],
            [array_merge($ok, ['value' => str_repeat('a', 201)])],
            [array_merge($ok, ['value' => "a\nb"])],
            [array_merge($ok, ['value' => "a\x00b"])],
            [array_merge($ok, ['value' => "a\x7fb"])],
            [array_merge($ok, ['value' => 5])],
            [array_merge($ok, ['extra' => 1])],
            [['match' => 'from', 'value' => 'x']],            // style missing
            ['from'],
            ['a' => $ok],                                     // a map, not a list
        ];
        foreach ($bad as $b) { $this->assertNull($this->hl($b), json_encode($b)); }
        $this->assertNull($this->hl(array_fill(0, 51, $ok)));
        $this->assertNull(modern_parse_settings('{"highlights":"x"}'));
        $this->assertNull(modern_parse_settings("{\"highlights\":[{\"match\":\"from\",\"value\":\"\xff\",\"style\":\"bold\"}]}"));
    }

    public function testSettingsPageRefusesBadShortcutsAndHighlights(): void {
        $this->assertFalse(modern_valid_args(['modern_settings' => '{"shortcuts":{"archive":"Mod+w"}}'], 'ajax_modern_settings'));
        $this->assertFalse(modern_valid_args(['modern_settings' => '{"highlights":[{"match":"from","value":"x","style":"red"}]}'], 'ajax_modern_settings'));
        $this->assertTrue(modern_valid_args(['modern_settings' => '{"shortcuts":{"archive":"q"},"highlights":[]}'], 'ajax_modern_settings'));
    }
}
