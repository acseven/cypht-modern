<?php
use PHPUnit\Framework\TestCase;

final class SettingsHubTest extends TestCase {
    public function testAccountStyleAccepted(): void {
        $r = modern_parse_settings(json_encode(['account_style' => ['6b27ea936335d' => ['mono' => 'st', 'color' => 'teal'], 'abc' => ['color' => 'rose'], 'x' => []]]));
        $this->assertSame(['6b27ea936335d' => ['mono' => 'ST', 'color' => 'teal'], 'abc' => ['color' => 'rose']], $r['account_style']);
        $this->assertSame([], modern_parse_settings('{"account_style":{}}')['account_style']);
        $this->assertSame(['a' => ['mono' => 'ÉÇ']], modern_parse_settings(json_encode(['account_style' => ['a' => ['mono' => 'éç']]]))['account_style']);
    }

    public function testAccountStyleRefused(): void {
        $bad = [
            ['a' => ['color' => '#ff0000']],                 // colours are palette names, never CSS
            ['a' => ['color' => 'red;background:url(x)']],
            ['a' => ['mono' => 'ABC']],
            ['a' => ['mono' => '<b']],
            ['a' => ['mono' => '']],
            ['a' => ['mono' => 'A', 'extra' => 1]],
            ['a b' => ['mono' => 'A']],
            ['a' => 'teal'],
            [['mono' => 'A']],                               // a list, not a map
        ];
        foreach ($bad as $b) { $this->assertNull(modern_parse_settings(json_encode(['account_style' => $b])), json_encode($b)); }
        $many = [];
        for ($i = 0; $i < 101; $i++) { $many["a$i"] = ['mono' => 'A']; }
        $this->assertNull(modern_parse_settings(json_encode(['account_style' => $many])));
    }

    public function testPagesFollowEnabledModules(): void {
        $this->assertSame(['servers', 'settings', 'profiles', 'folders', 'contacts', 'save'],
            modern_pages(['core', 'imap', 'smtp', 'profiles', 'imap_folders', 'contacts', 'api_json']));
        $this->assertSame([], modern_pages(null));
        $this->assertContains('block_list', modern_pages(['sievefilters']));
        $this->assertContains('pgp', modern_pages(['pgp']));
        $this->assertContains('recover_settings', modern_pages(['recover_settings']));
    }

    public function testServerInfoNeverCarriesSecrets(): void {
        $info = modern_server_info(['server' => 'imap.example', 'port' => '993', 'tls' => true, 'user' => 'me@example', 'pass' => 'secret',
                                    'auth' => 'xoauth2', 'refresh_token' => 'r', 'expiration' => 1]);
        $this->assertSame(['host' => 'imap.example', 'port' => 993, 'tls' => true, 'user' => 'me@example', 'oauth' => true], $info);
        $this->assertStringNotContainsString('secret', json_encode($info));
        $this->assertNull(modern_server_info('x'));
    }

    public function testTestPageArguments(): void {
        $this->assertTrue(modern_valid_args(['imap_server_id' => '6b27ea936335d'], 'ajax_modern_test'));
        foreach ([[], ['imap_server_id' => ''], ['imap_server_id' => '../x'], ['imap_server_id' => ['a']]] as $b) {
            $this->assertFalse(modern_valid_args($b, 'ajax_modern_test'), json_encode($b));
        }
    }
}
