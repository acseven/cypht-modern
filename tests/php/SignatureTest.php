<?php
use PHPUnit\Framework\TestCase;

/**
 * Signatures. Uses Cypht's real purify_html_sig from the lab checkout, so what's tested is the
 * exact sanitiser classic Cypht uses.
 */
final class SignatureTest extends TestCase {
    private static $purify = null;

    public static function setUpBeforeClass(): void {
        $lib = '/srv/lab/cypht/vendor/ezyang/htmlpurifier/library/HTMLPurifier.auto.php';
        if (!is_file($lib)) { return; }
        require_once $lib;
        if (!function_exists('hm_exists')) { function hm_exists($f) { return function_exists($f); } }
        if (!function_exists('purify_html_sig')) { require_once '/srv/lab/cypht/modules/profiles/functions.php'; }
        self::$purify = 'purify_html_sig';
    }
    private function purify(): callable {
        if (!self::$purify) { $this->markTestSkipped('lab Cypht checkout not present'); }
        return self::$purify;
    }

    public function testKindDetection(): void {
        $this->assertSame('html', modern_sig_kind('Alex<br>Studio'));
        $this->assertSame('html', modern_sig_kind('<p style="color:red">x</p>'));
        $this->assertSame('text', modern_sig_kind("Alex\nStudio"));
        $this->assertSame('text', modern_sig_kind('a < b > c'));
        $this->assertSame('text', modern_sig_kind('&lt;b&gt; typed'));
        $this->assertSame('text', modern_sig_kind('<script>x</script>'), 'not on the allow-list: treated as text, so it is shown, never run');
    }

    public function testTextSignatureIsEscapedForTheClient(): void {
        $v = modern_sig_views("Alex M.\r\n-- \r\n<img src=x onerror=alert(1)> & co\n", $this->purify());
        $this->assertSame('text', $v['sig_kind']);
        $this->assertSame("Alex M.\n-- \n<img src=x onerror=alert(1)> & co", $v['sig_text']);
        $this->assertStringNotContainsString('<img', $v['sig_html']);
        $this->assertSame("Alex M.<br>\n-- <br>\n&lt;img src=x onerror=alert(1)&gt; &amp; co", $v['sig_html']);
    }

    public function testHtmlSignatureGoesThroughCyphtsPurifier(): void {
        $v = modern_sig_views('<b>Alex</b><br><a href="https://studio.example" onclick="x()">site</a><img src=x onerror=y()><a href="javascript:alert(1)">j</a>', $this->purify());
        $this->assertSame('html', $v['sig_kind']);
        $this->assertStringContainsString('<b>Alex</b>', $v['sig_html']);
        $this->assertStringContainsString('href="https://studio.example"', $v['sig_html']);
        foreach (['onclick', 'onerror', '<img', 'javascript:'] as $bad) { $this->assertStringNotContainsString($bad, $v['sig_html'], $bad); }
        $this->assertSame("Alex\nsitej", $v['sig_text']);
    }

    public function testHtmlToTextKeepsLines(): void {
        $this->assertSame("Alex\nStudio, Ltd\n\n- one\n- two", modern_html_to_text('<p>Alex<br />Studio, Ltd</p><p></p><ul><li>one</li><li>two</li></ul>'));
        $this->assertSame('R&D <team>', modern_html_to_text('R&amp;D &lt;team&gt;'));
    }

    public function testEmpty(): void {
        $this->assertSame(['sig_kind' => 'text', 'sig_html' => '', 'sig_text' => ''], modern_sig_views("  \n ", $this->purify()));
        $this->assertSame('', modern_sig_views('<p> </p>', $this->purify())['sig_text']);
        $this->assertSame('', modern_sig_views(null)['sig_html']);
    }

    public function testStorageTextModeIsWhatClassicCyphtExpects(): void {
        $stored = modern_sig_for_storage("Alex\r\n<Studio> & co\n\n", false, $this->purify());
        $this->assertSame("Alex\n&lt;Studio&gt; & co", $stored, 'newlines kept, only < and > as entities');
        // What Cypht's own Sign button does in plain mode: parse with innerHTML, take textContent.
        $this->assertSame("Alex\n<Studio> & co", html_entity_decode($stored, ENT_QUOTES | ENT_HTML5));
        $this->assertSame('text', modern_sig_kind($stored), 'reads back as text');
        $this->assertSame("Alex\n<Studio> & co", modern_sig_views($stored)['sig_text'], 'round trip');
        $this->assertSame("ab", modern_sig_for_storage("a\x00\x07b", false));
        $this->assertNull(modern_sig_for_storage(str_repeat('a', 10001), false));
        $this->assertNull(modern_sig_for_storage("\xff\xfe", false));
        $this->assertNull(modern_sig_for_storage(['x'], false));
    }

    public function testStorageHtmlModeUsesCyphtsPurifier(): void {
        $p = $this->purify();
        $stored = modern_sig_for_storage('<b>Alex</b><br><span style="color:#2f55b5">Studio</span><img src=x onerror=y()>', true, $p);
        $this->assertSame($p('<b>Alex</b><br><span style="color:#2f55b5">Studio</span><img src=x onerror=y()>'), $stored, 'byte-identical to what Cypht stores');
        $this->assertStringNotContainsString('onerror', $stored);
        $this->assertSame('html', modern_sig_kind($stored));
        $this->assertSame('', modern_sig_for_storage('<p><br></p>', true, $p), 'an empty editor clears the signature');
        $this->assertSame('', modern_sig_for_storage('<b>x</b>', true, null), 'no purifier: never store unsanitised HTML');
    }

    public function testSignatureArguments(): void {
        $ok = ['modern_profile' => '6763a1b2c3d4e', 'modern_format' => 'text', 'modern_sig' => 'x'];
        $this->assertTrue(modern_valid_args($ok, 'ajax_modern_signature'));
        $this->assertTrue(modern_valid_args(['modern_sig' => ''] + $ok, 'ajax_modern_signature'), 'empty clears it');
        foreach ([['modern_profile' => '../x'], ['modern_format' => 'rtf'], ['modern_sig' => null], ['modern_sig' => str_repeat('a', 40001)], ['modern_profile' => null]] as $bad) {
            $this->assertFalse(modern_valid_args($bad + $ok, 'ajax_modern_signature'), json_encode(array_keys($bad)));
        }
    }

    public function testIdentitiesCarryViewsNotRawSignatures(): void {
        $out = modern_identities([['id' => 's1', 'name' => 'S']], [['smtp_id' => 's1', 'id' => 'p1', 'name' => 'A', 'address' => 'a@x', 'sig' => '<img src=x onerror=y()>hi']], fn () => null, $this->purify());
        $this->assertSame('p1', $out[0]['profile_id']);
        $this->assertArrayNotHasKey('signature', $out[0]);
        $this->assertSame('text', $out[0]['sig_kind'], 'not an allow-listed tag: shown as text');
        $this->assertStringNotContainsString('<img', $out[0]['sig_html'], 'sig_html is always safe markup');
    }
}
