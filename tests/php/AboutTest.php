<?php
use PHPUnit\Framework\TestCase;

final class AboutTest extends TestCase {
    public function testReleaseTags(): void {
        $this->assertSame('2.14.0', modern_release_tag('v2.14.0'));
        $this->assertSame('2.14.0', modern_release_tag(' 2.14.0 '));
        foreach ([null, '', 'v2.14', 'v2.15.0-rc1', '2.14.0; rm -rf', '<b>2.1.0</b>', '99999.1.1', ['2.1.0']] as $bad) {
            $this->assertNull(modern_release_tag($bad), var_export($bad, true));
        }
    }

    public function testLatestReleaseParsing(): void {
        $this->assertSame('2.15.0', modern_parse_latest_release('{"tag_name":"v2.15.0","html_url":"https://evil.example"}'));
        $this->assertNull(modern_parse_latest_release('{"tag_name":"v2.16.0","prerelease":true}'));
        $this->assertNull(modern_parse_latest_release('{"tag_name":"v2.16.0","draft":true}'));
        $this->assertNull(modern_parse_latest_release('not json'));
        $this->assertNull(modern_parse_latest_release('{"tag_name":"javascript:alert(1)"}'));
        $this->assertNull(modern_parse_latest_release(false));
    }

    public function testAboutShowsUpdateOnlyWhenNewer(): void {
        $a = modern_about('v2.14.0', '2.15.0', true);
        $this->assertSame('2.14.0', $a['cypht']);
        $this->assertSame(MODERN_VERSION, $a['module']);
        $this->assertSame(['version' => '2.15.0', 'url' => 'https://github.com/cypht-org/cypht/releases/tag/v2.15.0'], $a['update']);
        $this->assertNull(modern_about('2.15.0', '2.15.0', true)['update']);
        $this->assertNull(modern_about('2.16.0', '2.15.0', true)['update']);
        $this->assertNull(modern_about('2.9.0', '2.10.0', false)['update'], 'check turned off');
        $this->assertNull(modern_about(null, '2.10.0', true)['update'], 'unknown release');
        $this->assertSame('2.10.0', modern_about('2.9.0', '2.10.0', true)['update']['version'], 'numeric, not string, compare');
    }

    public function testModuleVersionScheme(): void {
        $this->assertMatchesRegularExpression('/^20\d\d\.(0[1-9]|1[0-2])\.\d+$/', MODERN_VERSION);
        $pkg = json_decode(file_get_contents(__DIR__ . '/../../client/package.json'), true);
        $this->assertSame(MODERN_VERSION, $pkg['version'], 'client and module versions in step');
    }

    public function testAboutPageNeedsNoArguments(): void {
        $this->assertTrue(modern_valid_args([], 'ajax_modern_about'));
    }
}
